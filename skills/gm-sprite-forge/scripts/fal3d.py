"""Ledgered fal.ai client for the fal image-to-3D bake-off arms (host only; workers never hold the key).

The key is read in-process from ~/.config/ogm/env/fal.env (FAL_KEY=...); it is never printed, logged or passed on a
command line. Every call is booked in the ledger at OGM_FAL_LEDGER (default ~/.local/share/ogm/fal-ledger.json, the
path the API's Energy reads) before its result is fetched, and a call that would take the ledger total past
OGM_FAL_STOP_USD (default 9.00, the creator's cap) is refused before anything is sent. Use one ledger for every fal call
on the host, so the cap covers all of them. With OGM_BAKEOFF=<bake-off dir> set, a call is also refused before sending
when it would take that bake-off's booked spend past the `budget_usd` in its bakeoff.json (default 0; gm-bake-off).

  fal3d.py price <endpoint>...                      listed unit price per endpoint
  fal3d.py run <endpoint> <out_dir> <usd> key=value...   value @path.png uploads that file; JSON values are parsed
  fal3d.py fetch <app> <request_id> <out_dir>       download a result that was already paid for
  fal3d.py total
"""
import contextlib
import fcntl
import json
import os
import sys
import time
import urllib.error
import urllib.request

KEY_FILE = os.path.expanduser('~/.config/ogm/env/fal.env')
STOP_USD = float(os.environ.get('OGM_FAL_STOP_USD', '9.0'))


DEFAULT_LEDGER = os.path.expanduser('~/.local/share/ogm/fal-ledger.json')


def ledger_path():
    return os.environ.get('OGM_FAL_LEDGER') or DEFAULT_LEDGER


def not_stopped():
    """An admin can pause generated images on Settings > Budget; the API writes the file (core #3721)."""
    path = os.environ.get('OGM_COST_STOPS_FILE') or os.path.expanduser('~/.local/share/ogm/cost-stops.json')
    try:
        with open(path) as f:
            stopped = 'images' in json.load(f)['stopped']
    except FileNotFoundError:
        return
    except (OSError, ValueError, KeyError, TypeError):
        stopped = True  # no money is spent on a guess
    if stopped:
        raise SystemExit('STOP: generated images are paused by an admin')


def key():
    for line in open(KEY_FILE):
        k, _, v = line.strip().partition('=')
        if k.strip() in ('FAL_KEY', 'export FAL_KEY'):
            return v.strip().strip('"\'')
    raise SystemExit('FAL_KEY missing from ' + KEY_FILE)


def call(url, data=None):
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None,
                                 method='POST' if data is not None else 'GET',
                                 headers={'Authorization': f'Key {key()}', 'Content-Type': 'application/json'})
    try:
        return json.load(urllib.request.urlopen(req, timeout=180))
    except urllib.error.HTTPError as e:
        raise SystemExit(f'HTTP {e.code} from {url.split("?")[0]}: {e.read()[:600].decode(errors="replace")}')


def ledger():
    path = ledger_path()
    return json.load(open(path)) if os.path.exists(path) else {'stop_usd': STOP_USD, 'calls': []}


def total(lg):
    return round(sum(c['usd'] for c in lg['calls']), 4)


def write(lg):
    os.makedirs(os.path.dirname(ledger_path()) or '.', exist_ok=True)
    json.dump(lg, open(ledger_path(), 'w'), indent=2)


@contextlib.contextmanager
def ledger_lock():
    """One writer at a time across processes: parallel arms must not both pass a cap or overwrite each other's calls."""
    os.makedirs(os.path.dirname(ledger_path()) or '.', exist_ok=True)
    with open(ledger_path() + '.lock', 'a') as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def upload(path):
    """fal storage (CDN v3): initiate, then PUT the bytes; returns the public file URL. fal rejects data URIs."""
    ctype = {'.glb': 'model/gltf-binary', '.fbx': 'application/octet-stream'}.get(
        os.path.splitext(path)[1].lower(), 'image/png')  # a mesh or clip is sent as itself, not as an image
    init = call('https://rest.alpha.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3',
                {'content_type': ctype, 'file_name': os.path.basename(path)})
    req = urllib.request.Request(init['upload_url'], data=open(path, 'rb').read(), method='PUT',
                                 headers={'Content-Type': ctype})
    urllib.request.urlopen(req, timeout=180).read()
    return init['file_url']


def save(res, out):
    os.makedirs(out, exist_ok=True)
    saved = []

    def grab(o, name):
        if isinstance(o, dict) and isinstance(o.get('url'), str) and o['url'].startswith('http'):
            ext = os.path.splitext(o.get('file_name') or o['url'].split('?')[0])[1] or '.bin'
            p = os.path.join(out, (name or 'file') + ext)
            open(p, 'wb').write(urllib.request.urlopen(o['url'], timeout=120).read())
            saved.append(p)
        elif isinstance(o, dict):
            for k, v in o.items():
                grab(v, f'{name}_{k}' if name else k)
        elif isinstance(o, list):
            for i, v in enumerate(o):
                grab(v, f'{name}_{i}')
    grab(res, '')
    json.dump(res, open(os.path.join(out, 'result.json'), 'w'), indent=1)
    return saved


def body_from(kvs):
    body = {}
    for kv in kvs:
        k, v = kv.split('=', 1)
        try:
            v = json.loads(v)
        except ValueError:
            pass
        up = lambda x: upload(x[1:]) if isinstance(x, str) and x.startswith('@') else x  # noqa: E731
        body[k] = [up(x) for x in v] if isinstance(v, list) else up(v)
    return body


def build_job():
    """The build job this call serves, as gm finds it (GM_JOB, else .gm/context/job.json above the working directory),
    so Resources can show each game's and task's Gas (#3050). None outside a build."""
    job = os.environ.get('GM_JOB', '').strip()
    here = os.getcwd()
    while not job:
        try:
            job = str(json.load(open(os.path.join(here, '.gm', 'context', 'job.json'))).get('job_id') or '').strip()
            break
        except (OSError, ValueError, AttributeError):
            if os.path.dirname(here) == here:
                break
            here = os.path.dirname(here)
    return job or None


def bakeoff_budget():
    """(bake-off id, budget USD) for OGM_BAKEOFF, or None outside a bake-off."""
    path = os.environ.get('OGM_BAKEOFF')
    if not path:
        return None
    spec = os.path.join(path, 'bakeoff.json')
    if not os.path.exists(spec):
        raise SystemExit(f'STOP: {spec} is missing; a bake-off declares its budget_usd first')
    return os.path.realpath(path), float(json.load(open(spec)).get('budget_usd', 0))


def run(ep, out, kvs, usd):
    not_stopped()
    bake = bakeoff_budget()
    with ledger_lock():  # check and book under one lock, so a parallel arm sees this call before its own check
        lg = ledger()
        if total(lg) + usd > STOP_USD:
            raise SystemExit(f'STOP: {total(lg)} + {usd} would pass {STOP_USD} USD')
        if bake:
            spent = round(sum(c['usd'] for c in lg['calls'] if c.get('bakeoff') == bake[0]), 4)
            if round(spent + usd, 4) > bake[1]:
                raise SystemExit(f'STOP: bake-off spend {spent} + {usd} would pass its budget {bake[1]} USD')
        body = body_from(kvs)
        t0 = time.time()
        sub = call(f'https://queue.fal.run/{ep}', body)
        entry = {'endpoint': ep, 'usd': usd, 'request_id': sub.get('request_id'),
                 'when': time.strftime('%Y-%m-%dT%H:%M:%S'), 'params': kvs, 'out': out}
        job = build_job()
        if job:
            entry['job_id'] = job
        if bake:
            entry['bakeoff'] = bake[0]
        lg['stop_usd'] = STOP_USD  # the cap enforced here, which the Energy menu reads
        lg['calls'].append(entry)  # booked at submit: a failure after submit may still bill
        write(lg)
    while True:
        st = call(sub['status_url'])
        if st['status'] == 'COMPLETED':
            break
        if st['status'] not in ('IN_QUEUE', 'IN_PROGRESS'):
            raise SystemExit(f'fal status {st}')
        time.sleep(4)
    res = call(sub['response_url'])
    seconds = round(time.time() - t0)
    with ledger_lock():  # re-read: other calls were booked while this one ran
        lg = ledger()
        for booked in lg['calls']:
            if booked.get('request_id') == entry['request_id'] and booked.get('when') == entry['when']:
                booked['seconds'] = seconds
        write(lg)
    files = save(res, out)
    print(f'FAL_DONE {ep} usd={usd} total={total(lg)} seconds={seconds} files={files}')

if __name__ == '__main__':
    cmd, *a = sys.argv[1:]
    if cmd == 'price':
        for e in a:
            p = call('https://api.fal.ai/v1/models/pricing?endpoint_id=' + e).get('prices') or [{}]
            print(e, p[0].get('unit_price', 'unlisted (check the model page)'), p[0].get('currency', ''),
                  'per', p[0].get('unit', ''))
    elif cmd == 'run':
        run(a[0], a[1], a[3:], float(a[2]))
    elif cmd == 'fetch':
        print(save(call(f'https://queue.fal.run/{a[0]}/requests/{a[1]}'), a[2]))
    elif cmd == 'total':
        print(total(ledger()), 'USD of', STOP_USD)
    else:
        raise SystemExit(__doc__)
