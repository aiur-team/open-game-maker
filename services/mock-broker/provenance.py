"""Asset provenance receipts for broker images (core #3218), in the shared `ogm.asset-provenance/1` shape (core #3214,
packages/contracts/src/asset-provenance.ts).

Each image the broker writes gets a receipt in its done reply, under `receipts[<file>]`: the actual tool and model, an
opaque report reference for the prompt (never its text), every reference as its pack's collection card, member file and
pin, and the output's SHA-256 as a blob identity (never a host path). A reference with no pack card (a set render,
review evidence, a workspace file, a creator upload) leaves the lineage unresolved, so the image stays a review option
until someone supplies that evidence. The Executor broker gets the same receipts through `attach_done`
(ops/patches/stage-mock-broker-receipts.py).
"""
import hashlib, json, os, re

SCHEMA = 'ogm.asset-provenance/1'
PRODUCER = {'type': 'tool', 'name': 'mock-broker'}
REPORT_ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,127}')
CARD_ID = re.compile(r't[12]:\S{1,297}')
# The approved broker-mock exception (skills/gm-sprite-forge/references/review-lane.md): `processing: local-only`
# still allows a style reference on the broker's own Codex route; any other route (the paid bake-off) refuses it.
EXCEPTION_ROUTES = {'codex'}


def sha256_file(path):
    with open(path, 'rb') as data:
        return hashlib.sha256(data.read()).hexdigest()


def _pack_record(packs, slug):
    try:
        with open(os.path.join(packs, slug, 'collection.card.json'), encoding='utf-8') as card:
            record = json.load(card)
        return record if isinstance(record, dict) else {}
    except (OSError, ValueError):
        return {}


def _pack_of(packs, path):
    root = os.path.realpath(packs) + '/'
    if not path.startswith(root): return None, None
    slug, _, member = path[len(root):].partition('/')
    return slug, member


def processing(packs, path):
    """A pack reference's processing grant (`any`, `local-only`, ...); None for a file outside the packs."""
    slug, _ = _pack_of(packs, path)
    if slug is None: return None
    rights = _pack_record(packs, slug).get('rights')
    value = rights.get('processing') if isinstance(rights, dict) else None
    if value is None:
        try:
            with open(os.path.join(packs, slug, 'pack.json'), encoding='utf-8') as meta:
                m = json.load(meta)
            usage = m.get('versions', {}).get(m.get('current'), {}).get('usage_rights') or m.get('usage_rights') or {}
            value = usage.get('processing')
        except (OSError, ValueError, AttributeError): pass
    return value if isinstance(value, str) else 'any'


def route_refused(route, packs, refs):
    """Check the actual processing route against each reference's grant before any bytes leave the host."""
    if route in EXCEPTION_ROUTES: return None
    local = sorted({os.path.basename(p) for p in refs if processing(packs, p) == 'local-only'})
    if local: return 'local-only reference on the %s route: %s' % (route, ', '.join(local))
    return None


def model_evidence(model):
    """The actual provider and model from the broker's model label; None is the typed absence (model unknown)."""
    if not isinstance(model, str) or not model: return None
    if model == 'codex-cli': return {'provider': 'codex'}
    if model.startswith('codex:'):
        name = model[len('codex:'):].rsplit('/', 1)[0]
        return {'provider': 'codex', 'name': name[:120]} if name else {'provider': 'codex'}
    if re.fullmatch(r'[a-z0-9-]+/[A-Za-z0-9._-]+', model): return {'provider': 'openrouter', 'name': model[:120]}
    return None


def _input(packs, path):
    slug, member = _pack_of(packs, path)
    if not slug or not member or not os.path.isfile(path): return None
    card_id = _pack_record(packs, slug).get('id')
    if not isinstance(card_id, str) or not CARD_ID.fullmatch(card_id): return None
    return {'role': 'reference', 'id': card_id, 'member': member, 'pin': sha256_file(path)}


def receipt(req, refs, packs, image, model=None, output_kind='texture'):
    """The receipt for one generated file. `refs` are the realpaths actually sent; `image` is the written file."""
    inputs = [_input(packs, p) for p in refs]
    digest = sha256_file(image)
    rid = str(req.get('id') or '')
    result = {
        'schema': SCHEMA,
        'kind': 'derivative' if req.get('edit') is True else 'generated',
        'producer': dict(PRODUCER),
        'ai_generated': True,
        'prompt': ({'status': 'recorded', 'ref': 'mock-report:' + rid} if REPORT_ID.fullmatch(rid)
                   else {'status': 'unavailable'}),
        'output': {'kind': output_kind, 'blob': 'sha256:' + digest, 'sha256': digest},
        'inputs': [i for i in inputs if i],
        'lineage': 'complete' if all(inputs) else 'unresolved',
    }
    evidence = model_evidence(model)
    if evidence: result['model'] = evidence
    return result


def receipts_for(req, refs, packs, out, files):
    """`files` is (name, model label, output kind) per image written in `out`; returns {name: receipt}."""
    return {name: receipt(req, refs, packs, os.path.join(out, name), model, kind)
            for name, model, kind in files if name and os.path.isfile(os.path.join(out, name))}


def attach_done(ws, f, packs):
    """Executor broker adapter: add receipts to a finished done reply in place (core #3218)."""
    with open(f + '.taken', encoding='utf-8') as request:
        req = json.load(request)
    done = os.path.join(ws, '.gm-mock', 'done', str(req['id']) + '.json')
    with open(done, encoding='utf-8') as reply:
        result = json.load(reply)
    if not result.get('ok') or not result.get('file') or 'receipts' in result: return
    out = os.path.realpath(os.path.join(ws, req['out']))
    if not out.startswith(ws + '/'): return
    # Every declared reference counts: listing one the broker dropped only adds restrictions.
    refs = [os.path.realpath(os.path.join(ws, r)) for r in req.get('refs') or []]
    bake = result.get('bakeoff') if isinstance(result.get('bakeoff'), dict) else {}
    files = [(result['file'], result.get('model'), 'texture'), (bake.get('file'), bake.get('model'), 'texture')]
    result['receipts'] = receipts_for(req, refs, packs, out, files)
    with open(done + '.tmp', 'w', encoding='utf-8') as reply:
        json.dump(result, reply, indent=1)
    os.replace(done + '.tmp', done)
