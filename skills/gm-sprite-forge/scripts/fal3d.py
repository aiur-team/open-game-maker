"""Ledgered fal.ai client for the fal image-to-3D bake-off arms (host only; workers never hold the key).

The key is read in-process from ~/.config/ogm/env/fal.env (FAL_KEY=...); it is never printed, logged or passed on a
command line. Every call is booked in the ledger at OGM_FAL_LEDGER (default ~/.local/share/ogm/fal-ledger.json, the
path the API's Energy reads) before its result is fetched, and a call that would take the ledger total past
OGM_FAL_STOP_USD (default 9.00, the creator's cap) is refused before anything is sent. Use one ledger for every fal call
on the host, so the cap covers all of them.

  fal3d.py price <endpoint>...                      listed unit price per endpoint
  fal3d.py run [--job-id <build job>] <endpoint> <out_dir> <usd> key=value...
                                                     value @path.png uploads that file; JSON values are parsed
  fal3d.py fetch <app> <request_id> <out_dir>       download a result that was already paid for
  fal3d.py total

Gas is attributed to --job-id, GM_JOB or the build workspace's .gm/context/job.json, in that order.
Requests without an OGM build job still count against the shared cap.
"""
import argparse
import fcntl
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from stat import S_IMODE
from tempfile import NamedTemporaryFile

KEY_FILE = os.path.expanduser('~/.config/ogm/env/fal.env')
STOP_USD = float(os.environ.get('OGM_FAL_STOP_USD', '9.0'))


DEFAULT_LEDGER = os.path.expanduser('~/.local/share/ogm/fal-ledger.json')


def ledger_path():
    return os.environ.get('OGM_FAL_LEDGER') or DEFAULT_LEDGER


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


def ledger(path=None):
    try:
        with open(path if path is not None else ledger_path(), encoding='utf-8') as file:
            return json.load(file)
    except FileNotFoundError:
        return {'stop_usd': STOP_USD, 'calls': []}


def total(lg):
    return round(sum(c['usd'] for c in lg['calls']), 4)


def write(lg, path):
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            if path.exists():
                os.fchmod(file.fileno(), S_IMODE(path.stat().st_mode))
            json.dump(lg, file, indent=2)
            file.flush()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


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


def run(ep, out, kvs, usd, job_id=None):
    path = Path(ledger_path()).resolve()
    lock_path = path.with_name(f'{path.name}.lock')
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    # Read, cap-check and submit under one lock. Readers see the prior ledger until the new booking is complete.
    with lock_path.open('a', encoding='utf-8') as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        lg = ledger(path)
        if total(lg) + usd > STOP_USD:
            raise SystemExit(f'STOP: {total(lg)} + {usd} would pass {STOP_USD} USD')
        body = body_from(kvs)
        t0 = time.time()
        sub = call(f'https://queue.fal.run/{ep}', body)
        entry = {'endpoint': ep, 'usd': usd, 'request_id': sub.get('request_id'),
                 'when': time.strftime('%Y-%m-%dT%H:%M:%S'), 'params': kvs, 'out': out}
        if job_id is not None:
            entry['job_id'] = job_id
        lg['stop_usd'] = STOP_USD  # the cap enforced here, which the Energy menu reads
        lg['calls'].append(entry)  # booked at submit: a failure after submit may still bill
        write(lg, path)
    while True:
        st = call(sub['status_url'])
        if st['status'] == 'COMPLETED':
            break
        if st['status'] not in ('IN_QUEUE', 'IN_PROGRESS'):
            raise SystemExit(f'fal status {st}')
        time.sleep(4)
    res = call(sub['response_url'])
    seconds = round(time.time() - t0)
    files = save(res, out)
    print(f'FAL_DONE {ep} usd={usd} total={total(ledger(path))} seconds={seconds} files={files}')


def workspace_job_id():
    try:
        result = subprocess.run(['git', 'rev-parse', '--show-toplevel'], capture_output=True, text=True, check=False)
    except FileNotFoundError:
        return None
    if result.returncode != 0:
        return None
    context = Path(result.stdout.rstrip('\n')) / '.gm' / 'context' / 'job.json'
    try:
        with context.open(encoding='utf-8') as file:
            payload = json.load(file)
    except FileNotFoundError:
        return None
    if not isinstance(payload, dict) or not isinstance(payload.get('job_id'), str):
        raise ValueError('build context needs a job_id')
    return payload['job_id'].strip()


def run_command(args):
    parser = argparse.ArgumentParser(prog='fal3d.py run')
    parser.add_argument('--job-id')
    parser.add_argument('endpoint')
    parser.add_argument('output')
    parser.add_argument('usd', type=float)
    parser.add_argument('params', nargs='*', metavar='key=value')
    parsed = parser.parse_intermixed_args(args)
    try:
        job_id = (
            parsed.job_id.strip()
            if parsed.job_id is not None
            else os.environ.get('GM_JOB', '').strip() or workspace_job_id()
        )
    except (OSError, ValueError):
        parser.error('could not read the OGM workspace job ID')
    if job_id is not None and not re.fullmatch(r'j_[a-f0-9-]{36}', job_id):
        parser.error('job ID must be an OGM build job ID')
    run(parsed.endpoint, parsed.output, parsed.params, parsed.usd, job_id)


if __name__ == '__main__':
    cmd, *a = sys.argv[1:]
    if cmd == 'price':
        for e in a:
            p = call('https://api.fal.ai/v1/models/pricing?endpoint_id=' + e).get('prices') or [{}]
            print(e, p[0].get('unit_price', 'unlisted (check the model page)'), p[0].get('currency', ''),
                  'per', p[0].get('unit', ''))
    elif cmd == 'run':
        run_command(a)
    elif cmd == 'fetch':
        print(save(call(f'https://queue.fal.run/{a[0]}/requests/{a[1]}'), a[2]))
    elif cmd == 'total':
        print(total(ledger()), 'USD of', STOP_USD)
    else:
        raise SystemExit(__doc__)
