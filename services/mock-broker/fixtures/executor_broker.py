"""Small Executor-style broker fixture, before the asset-scope check."""

import glob
import json
import os
import subprocess
import sys

PACKS = os.path.join(os.environ['MOCK_LIBRARY'], 'packs')
LOG = os.environ['MOCK_LOG']


def log(message):
    with open(LOG, 'a') as output:
        output.write(message + '\n')


def ref_ok(ws, rel):
    return os.path.realpath(os.path.join(ws, rel)), None


def kit_refs_missing(refs):
    return None if len(refs) >= 2 else 'missing kit references'


def generate(req, refs):
    if subprocess.run([os.environ['MOCK_CODEX_BIN']], check=False).returncode:
        raise RuntimeError('codex image failed')
    return b'\x89PNG\r\n\x1a\nfixture', 0.0, 'codex:test-model/low', ''


def handle(ws, f):
    req = json.load(open(f + '.taken')); rid = req['id']; done = os.path.join(ws, '.gm-mock', 'done', rid + '.json')
    try:
        refs = []
        for rel in req.get('refs', [])[:4]:
            p, err = ref_ok(ws, rel)
            if err: raise RuntimeError(err)
            refs.append(p)
        err = kit_refs_missing(refs)
        if err: raise RuntimeError(err)
        out = os.path.realpath(os.path.join(ws, req['out']))
        if not out.startswith(ws + '/'): raise RuntimeError('output outside the workspace')
        png, cost, model, _ = generate(req, refs)
        name = rid + '.png'
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, name), 'wb') as image:
            image.write(png)
        with open(done, 'w') as output:
            json.dump({'ok': True, 'file': name, 'model': model, 'cost_usd': cost, 'refs': req.get('refs', [])}, output)
        log('ok %s' % rid)
    except Exception as e:
        with open(done, 'w') as output:
            json.dump({'ok': False, 'error': str(e)[:500]}, output)
        log('fail %s %s' % (rid, e))


if __name__ == '__main__':
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    workspaces = glob.glob(os.environ['MOCK_WORKSPACES']) + os.environ['MOCK_EXTRA_WORKSPACES'].split(':')
    for workspace in filter(None, workspaces):
        for request in glob.glob(os.path.join(workspace, '.gm-mock/requests/*.json')):
            os.rename(request, request + '.taken')
            handle(os.path.realpath(workspace), request)
