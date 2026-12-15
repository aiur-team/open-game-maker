#!/usr/bin/env python3
"""Host-side image-mock broker for sandboxed workers (gm-image-mock skill).

Workers cannot hold the OpenRouter key (bwrap --clearenv). They drop .gm-mock/requests/<id>.json in their workspace;
this loop generates the image with OpenRouter and writes it back. References must be workspace files that resolve into
any pack, assets-local/sets or assets-local/review (real-kit style refs, Kevin 2026-11-19), or the workspace. Image mocks need 2+ pack/set refs or the game logo (kit_refs_missing). Daily cap in images; log at executor/mock-broker.log.
"""
import base64, glob, json, os, re, subprocess, sys, time, urllib.request, datetime

E = os.path.dirname(os.path.abspath(__file__))
LOG = os.path.join(E, 'mock-broker.log')
WS = '/home/orangekid/.aiur/w/its-everdred/*/*'
WS_EXTRA = ['/home/orangekid/games/open-game-maker-2000']  # Executor mocks (2026-12-08: a bake-off request sat unseen 600 s)
PACKS = '/home/orangekid/games/open-game-maker-2000/assets-local/packs'
MODEL = 'google/gemini-3.1-flash-image'
MODELS = {'google/gemini-3.1-flash-image', 'google/gemini-3-pro-image', 'google/gemini-nano-banana-2.1', 'google/gemini-nano-banana-3'}
# Kevin 2026-12-08: bake off Nano Banana 3 against Codex in every image mock; ~$0.05 each, capped per day.
BAKEOFF_MODEL = 'google/gemini-nano-banana-3'
BAKEOFF_CAP = int(os.environ.get('MOCK_BAKEOFF_DAILY_CAP', '40'))
CAP = int(os.environ.get('MOCK_DAILY_CAP', '400'))  # images are free through Codex now; 80 stalled seven creative tickets (2026-11-21)
FREE = {'CC0-1.0', 'CC-BY-4.0', 'MIT'}

def log(m):
    open(LOG, 'a').write(datetime.datetime.now(datetime.timezone.utc).strftime('%FT%TZ ') + m + '\n')

def key():
    for l in open('/home/orangekid/.aiur/.env'):
        m = re.match(r'\s*(?:export\s+)?OPENROUTER_API_KEY\s*=\s*"?([^"\n]*)"?', l)
        if m: return m[1]

def ref_ok(ws, rel):
    # Mocks must match the real kit (Kevin 2026-11-19: "upload the real assets and scenes ... to ensure direct matching of
    # style"; "ensure future agents and new game mocks actually use the asset packs during image gen"). So pack files
    # whose rights include style-reference, set showcase renders (assets-local/sets) and review evidence
    # (assets-local/review) are allowed as references. The rest of the private library (inspiration maps, serials, raw
    # drops) stays out.
    p = os.path.realpath(os.path.join(ws, rel))
    lib = os.path.realpath(os.path.dirname(PACKS))  # 12-02: packs is a symlink to /mnt/data/packs; resolve the library, not packs/..
    allowed = (ws, os.path.realpath(PACKS), os.path.join(lib, 'sets'), os.path.join(lib, 'review'))
    if not any(p.startswith(b + '/') for b in allowed):
        if '/assets-local/' in p: return None, 'reference from the private library (only packs/, sets/, review/): ' + rel
        return None, 'reference outside the workspace: ' + rel
    if '/assets-local/' in p and not re.search(r'/assets-local/(packs|sets|review)/', p):
        return None, 'reference from the private library (only packs/, sets/, review/): ' + rel
    pk = os.path.realpath(PACKS) + '/'
    if p.startswith(pk):
        slug = p[len(pk):].split('/')[0]
        if 'style-reference' not in pack_uses(slug):
            return None, ('refused: pack %s does not allow AI reference use (its usage rights lack style-reference; '
                          'some vendor licences ban use as AI/ML reference material). Attach another pack or a set: %s' % (slug, rel))
    if not p.lower().endswith(('.png', '.jpg', '.jpeg', '.webp')): return None, 'reference is not an image: ' + rel
    return p, None

def pack_uses(slug):
    # Effective rights recorded by intake: collection.card.json rights.uses (Kevin's decisions applied), else pack.json
    # usage_rights (current version, then top level). No record means no AI reference use (Leartes/Fab NoAI, 2026-11-24).
    d = os.path.join(PACKS, slug)
    try: return json.load(open(os.path.join(d, 'collection.card.json')))['rights']['uses']
    except (OSError, ValueError, KeyError, TypeError): pass
    try:
        m = json.load(open(os.path.join(d, 'pack.json')))
        ur = m.get('versions', {}).get(m.get('current'), {}).get('usage_rights') or m.get('usage_rights') or {}
        return ur.get('uses') or []
    except (OSError, ValueError, AttributeError): return []

def kit_refs_missing(refs):
    # Kevin 2026-11-21 (#8 town): "the agent did not upload any pack assets so the images don't look anything like the
    # actual in game assets. this should be enforced by process". Every image mock attaches the scene's real pack assets
    # (2+ under assets-local/packs or sets) or, for logo-derived screens (title, loading, end, thumbnail), the game's logo.
    kit = [p for p in refs if re.search(r'/assets-local/(packs|sets)/', p) or p.startswith(os.path.realpath(PACKS) + '/')]  # refs are realpaths (packs on /mnt/data)
    logo = [p for p in refs if re.search(r'/assets-local/review/[^/]+/', p) and 'logo' in os.path.basename(p).lower()]
    if len(kit) >= 2 or logo: return None
    return ('refused: attach the real pack assets for this scene (at least 2 --ref files under assets-local/packs/ or '
            'assets-local/sets/; found %d), or the game logo from assets-local/review/<slug>/ for a logo-derived screen. '
            'Mocks must match the game\'s pack style and camera so the prototype can rebuild them (gm-image-mock, lane:creative).' % len(kit))

def used_today():
    d = datetime.datetime.now(datetime.timezone.utc).strftime('%F')
    return sum(1 for l in open(LOG) if l.startswith(d) and ' ok ' in l) if os.path.exists(LOG) else 0

CODEX_HOME = '/home/orangekid/.aiur/accounts/codex/gamebuilder'
SIZES = {'9:16': '1024x1536', '2:3': '1024x1536', '16:9': '1536x1024', '3:2': '1536x1024', '1:1': '1024x1024'}

IMAGE_MODEL = os.path.expanduser('~/.config/ogm/image-model.json')  # one setting for every Codex image path (Kevin 2026-12-14)

def image_model():
    return json.load(open(IMAGE_MODEL))

def codex_usage(thread, im):
    """Tokens, API-equivalent USD (est.) and the Codex weekly window before/after, from the thread's rollout.
    The window is the whole account's (fleet included) and whole percents only, so a 0 delta means under 1%."""
    import glob as _glob
    f = (_glob.glob(os.path.join(CODEX_HOME, 'sessions', '*', '*', '*', '*%s*.jsonl' % thread)) or [None])[0]
    ev = []
    for l in open(f) if f else []:
        if '"token_count"' in l: ev.append(json.loads(l)['payload'])
    pct = [(e.get('rate_limits') or {}).get('primary', {}).get('used_percent') for e in ev]
    t = ((ev[-1].get('info') or {}).get('total_token_usage') or {}) if ev else {}
    price = im.get('api_usd_per_mtok', {}).get(im['model'])
    cached = t.get('cached_input_tokens', 0); fresh = t.get('input_tokens', 0) - cached; out = t.get('output_tokens', 0)
    usd = round((fresh * price[0] + cached * price[1] + out * price[2]) / 1e6, 4) if price and t else None
    return {'cost_usd_est': usd, 'cost_note': 'API-equivalent est., model tokens only (image tool tokens not reported)',
            'tokens': {'input': t.get('input_tokens'), 'cached': cached, 'output': out},
            'codex_week_pct': [pct[0] if pct else None, pct[-1] if pct else None]}

def generate(req, refs):
    """Free image generation through the signed-in Codex CLI (native image_gen, references attached).
    Kevin 2026-11-20: "use free codex for images" after the OpenRouter key ran out of credit (62x HTTP 402).
    Direct codex exec since 2026-12-08: the Sprite Forge wrapper got TOOL_UNAVAILABLE on codex 0.174 while plain exec works."""
    import subprocess, tempfile, glob as _glob
    d = tempfile.mkdtemp(prefix='mock-codex-', dir=os.path.expanduser('~/.cache'))
    prompt = (req['prompt'] + '\n\nThe attached images are the real assets and approved direction: keep them exactly. Aspect ratio '
              + req.get('aspect', '9:16') + ' (' + SIZES.get(req.get('aspect', '9:16'), '1024x1536') + '). Use your native image '
              'generation tool to make ONE image: the game screen only, no text outside the game UI, no watermark.')
    im = image_model()
    cmd = ['/home/orangekid/.nvm/versions/node/v24.14.0/bin/codex', 'exec', '--skip-git-repo-check', '--json', '-c', 'features.image_generation=true',
           '-m', im['model'], '-c', 'model_reasoning_effort="%s"' % im['effort'], '-c', 'web_search="disabled"']
    for r in refs[:8]: cmd += ['--image', r]
    cmd += ['-']
    env = dict(os.environ, CODEX_HOME=CODEX_HOME, PATH=os.path.dirname(cmd[0]) + ':' + os.environ.get('PATH', ''))
    res = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=900, env=env, cwd=d)
    m = re.search(r'"thread_id":"([^"]+)"', res.stdout)
    imgs = sorted(_glob.glob(os.path.join(CODEX_HOME, 'generated_images', m[1], '*.png'))) if m else []
    if res.returncode != 0 or not imgs:
        raise RuntimeError('codex image failed (exit %s): %s' % (res.returncode, (res.stderr or res.stdout)[-300:]))
    use = codex_usage(m[1], im)
    return open(imgs[-1], 'rb').read(), use.pop('cost_usd_est'), 'codex:%s/%s' % (im['model'], im['effort']), 'codex image_gen', use

def generate_openrouter(req, refs):
    content = [{'type': 'text', 'text': req['prompt'] + '\n\nAspect ratio ' + req.get('aspect', '9:16') + '. One image, the game screen only, no text outside the game UI, no watermark.'}]
    for p in refs:
        mime = 'image/png' if p.lower().endswith('.png') else 'image/jpeg'
        content.append({'type': 'image_url', 'image_url': {'url': 'data:%s;base64,%s' % (mime, base64.b64encode(open(p, 'rb').read()).decode())}})
    model = req.get('model') or MODEL
    if model.startswith('openai/'): raise RuntimeError('OpenAI image models fail on OpenRouter today (Executor, 2026-11-07). Use google/gemini-nano-banana-2.1 as M3 and record the swap in the README.')
    if model not in MODELS: raise RuntimeError('model not allowed: ' + model + '; allowed: ' + ', '.join(sorted(MODELS)))
    body = {'model': model, 'modalities': ['image', 'text'], 'messages': [{'role': 'user', 'content': content}],
            'image_config': {'aspect_ratio': req.get('aspect', '9:16')}}
    r = urllib.request.Request('https://openrouter.ai/api/v1/chat/completions', json.dumps(body).encode(),
                               {'Authorization': 'Bearer ' + key(), 'Content-Type': 'application/json'})
    d = json.load(urllib.request.urlopen(r, timeout=240))
    imgs = d['choices'][0]['message'].get('images') or []
    if not imgs: raise RuntimeError('no image returned: ' + str(d['choices'][0]['message'].get('content'))[:200])
    return base64.b64decode(imgs[0]['image_url']['url'].split(',', 1)[1]), d.get('usage', {}).get('cost'), model, d['choices'][0]['message'].get('content')

VOICE_CHARS_PER_DAY = 4000

def eleven_key():
    for l in open('/home/orangekid/.aiur/.env'):
        m = re.match(r'\s*(?:export\s+)?ELEVENLABS_API_KEY\s*=\s*"?([^"\n]*)"?', l)
        if m: return m[1]

def voice_chars_today():
    d = datetime.datetime.now(datetime.timezone.utc).strftime('%F')
    return sum(int(m[1]) for l in open(LOG) if l.startswith(d) for m in [re.search(r' voice-ok .* chars=(\d+)', l)] if m) if os.path.exists(LOG) else 0

def voice(ws, req, done):
    text = req['prompt'].strip()[:300]; vid = re.sub(r'[^A-Za-z0-9]', '', req.get('voice_id', ''))
    if not vid: raise RuntimeError('voice_id required (list voices with --list-voices)')
    if voice_chars_today() + len(text) > VOICE_CHARS_PER_DAY: raise RuntimeError('daily voice sample cap reached; ask the Executor')
    vm = req.get('voice_model') or 'eleven_v3'
    if vm not in ('eleven_v3', 'eleven_multilingual_v2', 'eleven_flash_v2_5'): raise RuntimeError('voice model not allowed: ' + vm)
    body = {'text': text, 'model_id': vm}
    vs = {k: float(req[k]) for k in ('stability', 'style', 'similarity_boost') if req.get(k) not in (None, '')}
    if vs: body['voice_settings'] = vs
    r = urllib.request.Request('https://api.elevenlabs.io/v1/text-to-speech/' + vid, json.dumps(body).encode(),
                               {'xi-api-key': eleven_key(), 'Content-Type': 'application/json', 'Accept': 'audio/mpeg'})
    t0 = time.time(); mp3 = urllib.request.urlopen(r, timeout=120).read(); secs = round(time.time() - t0, 1)
    out = os.path.realpath(os.path.join(ws, req['out']))
    if not out.startswith(ws + '/'): raise RuntimeError('output outside the workspace')
    os.makedirs(out, exist_ok=True); name = re.sub(r'[^A-Za-z0-9_.-]', '_', req['id']) + '.mp3'
    open(os.path.join(out, name), 'wb').write(mp3)
    json.dump({'ok': True, 'file': name, 'voice_id': vid, 'chars': len(text), 'seconds': secs}, open(done, 'w'), indent=1)
    log('voice-ok %s %s voice=%s chars=%d' % (ws, req['id'], vid, len(text)))

def list_voices(ws, req, done):
    r = urllib.request.Request('https://api.elevenlabs.io/v1/voices', headers={'xi-api-key': eleven_key()})
    vs = [{'voice_id': v['voice_id'], 'name': v['name'], 'labels': v.get('labels'), 'description': v.get('description'), 'preview_url': v.get('preview_url')} for v in json.load(urllib.request.urlopen(r, timeout=60))['voices']]
    out = os.path.realpath(os.path.join(ws, req['out'])); os.makedirs(out, exist_ok=True)
    json.dump(vs, open(os.path.join(out, 'voices.json'), 'w'), indent=1)
    json.dump({'ok': True, 'file': 'voices.json'}, open(done, 'w'))

LOOK_MODEL = 'sonnet'

def look(ws, req, done):
    refs = []
    for rel in req.get('refs', [])[:6]:
        p, err = ref_ok(ws, rel)
        if err: raise RuntimeError(err)
        refs.append(p)
    if not refs: raise RuntimeError('look needs at least one --ref image')
    q = req['prompt'].strip() or 'Describe exactly what this game screenshot shows.'
    # Kevin 2026-11-09: look checks run on the Claude CLI under the second login (~/.claude-2), not OpenRouter.
    msg = ('You are a strict visual QA reviewer for a game. Read these images in order with the Read tool: ' + ', '.join(refs) +
           '. Answer every question plainly and literally from what is visible. Name every defect (covered or cropped playfield, wrong shapes, placeholder or default UI, empty space, wrong camera angle). Never guess or flatter. Reply with the review only.\n\n' + q)
    env = dict(os.environ, CLAUDE_CONFIG_DIR=os.path.expanduser('~/.claude-2'))
    for v in ('ANTHROPIC_API_KEY', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'): env.pop(v, None)
    dirs = sorted({os.path.dirname(p) for p in refs})
    cmd = ['claude', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', '-p', msg, '--model', LOOK_MODEL, '--allowedTools', 'Read', '--output-format', 'json'] + sum([['--add-dir', d] for d in dirs], [])
    # The second login's session hooks can keep the CLI alive after it answers: take the JSON line, then stop it.
    # Claude Code's self-update relinks the binary, so `claude` is briefly missing: retry for up to a minute.
    for attempt in range(7):
        try:
            pr = subprocess.Popen(cmd, cwd=E, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True)
            break
        except FileNotFoundError:
            if attempt == 6: raise
            time.sleep(10)
    d, buf, t0 = None, b'', time.time()
    os.set_blocking(pr.stdout.fileno(), False)
    try:
        while d is None and time.time() - t0 < 600:  # the JSON has no trailing newline: parse the buffer as it grows
            chunk = pr.stdout.read() or b''
            if chunk:
                buf += chunk
                try: d = json.loads(buf.decode().strip())
                except ValueError: pass
            elif pr.poll() is not None: break
            else: time.sleep(1)
    finally:
        try: os.killpg(pr.pid, 15)
        except ProcessLookupError: pass
    if d is None: raise RuntimeError('claude look gave no answer')
    if d.get('is_error'): raise RuntimeError('claude look error: ' + str(d.get('result'))[:400])
    text = d.get('result') or ''
    d = {'usage': {'cost': d.get('total_cost_usd')}}
    out = os.path.realpath(os.path.join(ws, req['out']))
    if not out.startswith(ws + '/'): raise RuntimeError('output outside the workspace')
    os.makedirs(out, exist_ok=True); name = re.sub(r'[^A-Za-z0-9_.-]', '_', req['id']) + '.look.md'
    open(os.path.join(out, name), 'w').write(text)
    json.dump({'ok': True, 'file': name, 'model': LOOK_MODEL, 'cost_usd': d.get('usage', {}).get('cost'), 'text': text}, open(done, 'w'), indent=1)
    log('look-ok %s %s' % (ws, req['id']))

def bakeoff(ws, req, refs, out, name):
    """Same prompt and refs through Nano Banana 3, saved beside the Codex image as <name>-nb3.png (never blocks the mock)."""
    # Kevin 2026-12-09: keep the NB3 bake-off ("it was close"); MOCK_BAKEOFF=0 turns it off.
    if os.environ.get('MOCK_BAKEOFF', '1') == '0': return None
    n = sum(1 for l in open(LOG) if l.startswith(time.strftime('%Y-%m-%d', time.gmtime())) and ' bakeoff-ok ' in l) if os.path.exists(LOG) else 0
    if n >= BAKEOFF_CAP: return {'skipped': 'daily bake-off cap %d' % BAKEOFF_CAP}
    try:
        t0 = time.time(); png, cost, model, _ = generate_openrouter(dict(req, model=BAKEOFF_MODEL), refs)
        b = name[:-4] + '-nb3.png'; open(os.path.join(out, b), 'wb').write(png)
        json.dump({'ai_generated': True, 'model': model, 'cost_usd': cost, 'refs': req.get('refs', [])}, open(os.path.join(out, b + '.json'), 'w'), indent=1)
        log('bakeoff-ok %s %s model=%s cost=%s' % (ws, req['id'], model, cost))
        return {'file': b, 'model': model, 'cost_usd': cost, 'seconds': round(time.time() - t0, 1)}
    except Exception as e:
        log('bakeoff-fail %s %s %s' % (ws, req['id'], str(e)[:200])); return {'error': str(e)[:200]}

def handle(ws, f):
    req = json.load(open(f + '.taken')); rid = req['id']; done = os.path.join(ws, '.gm-mock', 'done', rid + '.json')
    try:
        if req.get('kind') == 'voice': return voice(ws, req, done)
        if req.get('kind') == 'look': return look(ws, req, done)
        if req.get('kind') == 'voices': return list_voices(ws, req, done)
        if used_today() >= CAP: raise RuntimeError('daily mock cap reached (%d); ask the Executor' % CAP)
        refs = []
        for rel in req.get('refs', [])[:4]:
            p, err = ref_ok(ws, rel)
            if err: raise RuntimeError(err)
            refs.append(p)
        err = kit_refs_missing(refs)
        if err: raise RuntimeError(err)
        out = os.path.realpath(os.path.join(ws, req['out']))
        if not out.startswith(ws + '/'): raise RuntimeError('output outside the workspace')
        t0 = time.time(); png, cost, model, said, use = generate(req, refs); secs = round(time.time() - t0, 1)
        os.makedirs(out, exist_ok=True); name = re.sub(r'[^A-Za-z0-9_.-]', '_', rid) + '.png'
        open(os.path.join(out, name), 'wb').write(png)
        result = {'ok': True, 'file': name, 'model': model, 'cost_usd': cost, 'seconds': secs, 'model_text': (said or '')[:500], 'refs': req.get('refs', []), **use}
        result['bakeoff'] = bakeoff(ws, req, refs, out, name)
        json.dump(result, open(done, 'w'), indent=1)
        log('ok %s %s model=%s cost=%s secs=%s tokens=%s week_pct=%s' % (ws, rid, model, cost, secs, json.dumps(use.get('tokens')), use.get('codex_week_pct')))
    except Exception as e:
        json.dump({'ok': False, 'error': str(e)[:500]}, open(done, 'w')); log('fail %s %s %s' % (ws, rid, str(e)[:200]))

if __name__ == '__main__':
    import fcntl  # one broker at a time: stale copies running old reference rules piled up (4 alive, 2026-11-19)
    _lock = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '.mock-broker.lock'), 'w')
    try: fcntl.flock(_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError: print('mock-broker already running'); raise SystemExit(0)
    once = '--once' in sys.argv
    # Parallel generations: one queue held 14 requests and workers gave up on 'broker timed out' (2026-11-21).
    from concurrent.futures import ThreadPoolExecutor
    pool = ThreadPoolExecutor(max_workers=int(os.environ.get('MOCK_PARALLEL', '3')))
    def run(ws, f):
        try: handle(ws, f)
        except Exception as e: log('error %s %s' % (f, e))
    while True:
        for f in glob.glob(WS + '/.gm-mock/requests/*.json') + [g for w in WS_EXTRA for g in glob.glob(w + '/.gm-mock/requests/*.json')]:
            ws = os.path.realpath(f.split('/.gm-mock/')[0])
            try: os.rename(f, f + '.taken')
            except OSError: continue
            if once: run(ws, f)
            else: pool.submit(run, ws, f)
        if once: break
        time.sleep(5)
