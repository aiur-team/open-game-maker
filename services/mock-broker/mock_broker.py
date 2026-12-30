#!/usr/bin/env python3
"""Host-side image-mock broker for sandboxed workers (gm-image-mock skill), run as the ogm-mock-broker user unit.

Workers cannot hold provider keys (bwrap --clearenv). They drop .gm-mock/requests/<id>.json in their workspace;
this loop generates the image and writes it back. References must be workspace files that resolve into
any pack, assets-local/sets or assets-local/review (real-kit style refs, Kevin 2026-11-19), or the workspace. Image mocks
need 2+ pack/set refs or the game logo (kit_refs_missing). A request naming its game (`game`) may use only packs in that
game's asset scope, assets.scope.json in the game's folder (scope_refused, core #2382). Daily cap in images.

Host paths come from the environment (~/.config/ogm/env/mock-broker.env):
  MOCK_LIBRARY       the asset library (assets-local); packs are MOCK_LIBRARY/packs
  MOCK_WORKSPACES    glob of worker workspaces (default ~/.aiur/w/*/*/*)
  MOCK_EXTRA_WORKSPACES  colon-separated extra workspaces (the Executor's checkout)
  OGM_NEW_GAME_LOGO_WORKSPACE  private API queue for player-created game logos; never runs a paid bake-off
  MOCK_STATE_DIR     log and lock (default ~/.local/state/ogm/mock-broker); MOCK_LOG overrides the log file
  MOCK_SECRETS_ENV   file holding OPENROUTER_API_KEY / ELEVENLABS_API_KEY (default ~/.aiur/.env)
  OGM_COST_STOPS_FILE  what an admin paused, written by the API (default ~/.local/share/ogm/cost-stops.json)
  MOCK_CODEX_BIN, MOCK_CODEX_HOME  the signed-in Codex CLI used for images
  MOCK_IMAGE_MODEL   the Codex model, effort and API prices for every image (default ~/.config/ogm/image-model.json)
"""
import base64, glob, hashlib, importlib.util, json, os, re, subprocess, sys, time, urllib.request, datetime, threading

HOME = os.path.expanduser('~')
E = os.environ.get('MOCK_STATE_DIR') or os.path.join(HOME, '.local/state/ogm/mock-broker')
LOG = os.environ.get('MOCK_LOG') or os.path.join(E, 'mock-broker.log')
WS = os.environ.get('MOCK_WORKSPACES') or os.path.join(HOME, '.aiur/w/*/*/*')
# Executor mocks (2026-12-08: a bake-off request sat unseen 600 s)
WS_EXTRA = [w for w in os.environ.get('MOCK_EXTRA_WORKSPACES', '').split(':') if w]
LOGO_WORKSPACE = os.environ.get('OGM_NEW_GAME_LOGO_WORKSPACE')
if LOGO_WORKSPACE:
    LOGO_WORKSPACE = os.path.realpath(LOGO_WORKSPACE)
    WS_EXTRA.append(LOGO_WORKSPACE)
PACKS = os.path.join(os.environ.get('MOCK_LIBRARY') or os.path.join(HOME, 'assets-local'), 'packs')
SECRETS = os.environ.get('MOCK_SECRETS_ENV') or os.path.join(HOME, '.aiur/.env')
MODEL = 'google/gemini-3.1-flash-image'
MODELS = {'google/gemini-3.1-flash-image', 'google/gemini-3-pro-image', 'google/gemini-nano-banana-2.1', 'google/gemini-nano-banana-3'}
# Kevin 2026-12-08: bake off Nano Banana 3 against Codex in every image mock; ~$0.05 each, capped per day.
BAKEOFF_MODEL = 'google/gemini-nano-banana-3'
BAKEOFF_CAP = int(os.environ.get('MOCK_BAKEOFF_DAILY_CAP', '40'))
BAKEOFF_PER_TICKET = int(os.environ.get('MOCK_BAKEOFF_PER_TICKET', '4'))  # per workspace (ticket) per UTC day; Kevin 2026-12-15: masters only
NO_BAKEOFF = re.compile(r'(?<![a-z])(sheets?|frames?|variants?|strips?|anim\w*|walk\w*|cycles?)(?![a-z])')  # id or out path
BAKEOFF_LOCK = threading.Lock(); BAKEOFF_PENDING = {}  # in-flight bake-offs per workspace, so parallel requests can't overrun a cap
COST_STOPS = os.environ.get('OGM_COST_STOPS_FILE') or os.path.join(HOME, '.local/share/ogm/cost-stops.json')
CAP = int(os.environ.get('MOCK_DAILY_CAP', '400'))  # images are free through Codex now; 80 stalled seven creative tickets (2026-11-21)
LOGO_MAX_AGE_SECONDS = 20 * 60
FREE = {'CC0-1.0', 'CC-BY-4.0', 'MIT'}

def not_stopped(provider):
    """Refuse while an admin has paused this provider on Admin > Resources (core #3721). A file that cannot be read refuses too."""
    try: stopped = json.load(open(COST_STOPS))['stopped']
    except FileNotFoundError: return  # nothing was ever paused
    except (OSError, ValueError, KeyError, TypeError): stopped = [provider]
    if provider in stopped: raise RuntimeError('paused by an admin (%s); try again once it is back on' % provider)

def log(m):
    open(LOG, 'a').write(datetime.datetime.now(datetime.timezone.utc).strftime('%FT%TZ ') + m + '\n')

def key():
    for l in open(SECRETS):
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

MAX_REFS, MAX_LOOK_REFS = 4, 6  # request-mock.py and gm-image-mock's broker.md state the same numbers

def requested_refs(req, most):  # refused, never cut: a dropped reference changes the picture unseen (core #4687)
    refs = req.get('refs', [])
    if len(refs) > most: raise RuntimeError('the broker sends at most %d references (got %d); pick the %d that matter' % (most, len(refs), most))
    return refs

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

def _scope_packs():
    # The one Python copy of resolveAssetScope (packages/contracts/src/asset-scope.ts) lives in the asset audit.
    return _load('ogm_asset_audit', os.path.join('..', '..', 'scripts', 'assets', 'audit.py')).scope_packs

def scope_file(ws, game):
    # The game's folder in a shared repository; else the workspace is that game's own, imported games under ogm/.
    named = os.path.join(ws, 'games', game)
    folders = [named] if os.path.isdir(named) else [os.path.join(ws, 'ogm'), ws]
    for folder in folders:
        f = os.path.join(folder, 'assets.scope.json')
        if os.path.isfile(f): return f
    return None

def scope_refused(ws, req, refs):
    # Kevin 2026-12-10 (#2382): a game's artists, styles, packs and sub-packs in scope are data, not a verbal directive.
    # Pack refs outside the named game's scope are refused; sets, review files and workspace files are not pack refs.
    # Resolved per pack (a pack admitted through a sub-pack passes whole), like the asset audit.
    game = req.get('game') or ''
    if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', game): return None
    f = scope_file(ws, game)
    if f is None: return None
    if (req.get('any_scope') or '').strip():
        log('scope-skip %s %s game=%s reason=%s' % (ws, req.get('id'), game, req['any_scope'].strip()[:200])); return None
    try:
        scope = json.load(open(f))
        catalog = json.load(open(os.path.join(os.path.dirname(PACKS), 'catalog.json')))
        entries = {p['id']: p for p in catalog.get('packs', []) if isinstance(p, dict) and 'id' in p}
        allowed = set(_scope_packs()(scope, entries))
    except (OSError, ValueError, AttributeError, TypeError) as e:
        log('scope-unread %s %s game=%s %s' % (ws, req.get('id'), game, str(e)[:200])); return None
    if not allowed:
        # An untagged catalog makes every scope empty (12-11); the asset audit raises that, mocks keep working.
        log('scope-empty %s %s game=%s' % (ws, req.get('id'), game)); return None
    pk = os.path.realpath(PACKS) + '/'
    out = sorted({p[len(pk):].split('/')[0] for p in refs if p.startswith(pk)} - allowed)
    if not out: return None
    return ('refused: pack %s is outside %s\'s asset scope (assets.scope.json). Attach packs from '
            '`gm assets search <words> --game %s`, or pass --any-scope "<reason>" when the mock must leave the scope.'
            % (', '.join(out), game, game))

def used_today():
    d = datetime.datetime.now(datetime.timezone.utc).strftime('%F')
    return sum(1 for l in open(LOG) if l.startswith(d) and ' ok ' in l) if os.path.exists(LOG) else 0

CODEX_HOME = os.environ.get('MOCK_CODEX_HOME') or os.path.join(HOME, '.aiur/accounts/codex/gamebuilder')
CODEX_BIN = os.environ.get('MOCK_CODEX_BIN') or 'codex'
IMAGE_MODEL = os.environ.get('MOCK_IMAGE_MODEL') or os.path.join(HOME, '.config/ogm/image-model.json')

def image_model():
    """Kevin 2026-12-14: mocks and image generation always use the most powerful model; one host file sets it."""
    with open(IMAGE_MODEL, encoding='utf-8') as f:
        return json.load(f)

def codex_usage(thread, im):
    """Tokens, API-equivalent USD (est.) and the Codex weekly window first/last, from the thread's rollout, so every
    bake-off arm can show a dollar cost. The window is the whole account's in whole percents: 0 means under 1%."""
    f = (glob.glob(os.path.join(CODEX_HOME, 'sessions', '*', '*', '*', '*%s*.jsonl' % thread)) or [None])[0]
    ev = []
    for l in open(f) if f else []:
        if '"token_count"' in l: ev.append(json.loads(l)['payload'])
    pct = [((e.get('rate_limits') or {}).get('primary') or {}).get('used_percent') for e in ev]
    t = ((ev[-1].get('info') or {}).get('total_token_usage') or {}) if ev else {}
    price = im.get('api_usd_per_mtok', {}).get(im['model'])
    cached = t.get('cached_input_tokens', 0); fresh = t.get('input_tokens', 0) - cached; out = t.get('output_tokens', 0)
    usd = round((fresh * price[0] + cached * price[1] + out * price[2]) / 1e6, 4) if price and t else None
    return {'cost_usd_est': usd, 'cost_note': 'API-equivalent est., model tokens only (image tool tokens not reported)',
            'tokens': {'input': t.get('input_tokens'), 'cached': cached, 'output': out},
            'codex_week_pct': [pct[0] if pct else None, pct[-1] if pct else None]}

CONTENT_RULE = 'Nothing sexually explicit in the picture.'  # IMAGE_CONTENT_RULE in packages/contracts/src/content-rule.ts

SIZES = {'9:16': '1024x1536', '2:3': '1024x1536', '16:9': '1536x1024', '3:2': '1536x1024', '1:1': '1024x1024'}

def generate(req, refs):
    """Free image generation through the signed-in Codex CLI (native image_gen, references attached).
    Kevin 2026-11-20: "use free codex for images" after the OpenRouter key ran out of credit (62x HTTP 402).
    Direct codex exec since 2026-12-08: the Sprite Forge wrapper got TOOL_UNAVAILABLE on codex 0.174 while plain exec works."""
    import subprocess, tempfile, glob as _glob
    d = tempfile.mkdtemp(prefix='mock-codex-', dir=os.path.expanduser('~/.cache'))
    prompt = (req['prompt'] + '\n\nThe attached images are the real assets and approved direction: keep them exactly. Aspect ratio '
              + req.get('aspect', '9:16') + ' (' + SIZES.get(req.get('aspect', '9:16'), '1024x1536') + '). Use your native image '
              'generation tool to make ONE image: the game screen only, no text outside the game UI, no watermark. ' + CONTENT_RULE)
    im = image_model()
    cmd = [CODEX_BIN, 'exec', '--skip-git-repo-check', '--json', '-c', 'features.image_generation=true',
           '-m', im['model'], '-c', 'model_reasoning_effort="%s"' % im['effort'], '-c', 'web_search="disabled"']
    for r in refs: cmd += ['--image', r]
    cmd += ['-']
    env = dict(os.environ, CODEX_HOME=CODEX_HOME, PATH=(os.path.dirname(CODEX_BIN) + ':' if os.path.dirname(CODEX_BIN) else '') + os.environ.get('PATH', ''))
    res = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=900, env=env, cwd=d)
    m = re.search(r'"thread_id":"([^"]+)"', res.stdout)
    imgs = sorted(_glob.glob(os.path.join(CODEX_HOME, 'generated_images', m[1], '*.png'))) if m else []
    if res.returncode != 0 or not imgs:
        raise RuntimeError('codex image failed (exit %s): %s' % (res.returncode, (res.stderr or res.stdout)[-300:]))
    use = codex_usage(m[1], im)
    return open(imgs[-1], 'rb').read(), use.pop('cost_usd_est'), 'codex:%s/%s' % (im['model'], im['effort']), 'codex image_gen', use

def verify_logo_reference_cards(sources):
    """Only use the reference cards whose exact contents the API authorized."""
    if not sources:
        raise RuntimeError('missing logo reference cards')
    packs = os.path.realpath(PACKS)
    for source in sources:
        path = source['path']
        file = os.path.realpath(os.path.join(packs, path.removeprefix('packs/')))
        if not path.startswith('packs/') or not file.startswith(packs + '/') or not file.endswith('.card.json'):
            raise RuntimeError('invalid logo reference card')
        with open(file, 'rb') as card:
            if hashlib.sha256(card.read()).hexdigest() != source['sha256']:
                raise RuntimeError('logo reference card changed while queued')

def _load(name, path):  # by path: the unit runs python3 -I, which leaves this directory off sys.path
    spec = importlib.util.spec_from_file_location(name, os.path.join(os.path.dirname(os.path.abspath(__file__)), path))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod

def _provenance():  # receipts in the shared asset-provenance shape (core #3218)
    return _load('ogm_mock_provenance', 'provenance.py')

def generate_logos(req, refs, timeout, publish):
    """Each option is its own image, published as it finishes (core #3049); returns no single image."""
    im = image_model()
    _load('ogm_logo_render', 'logo_render.py').render(req, refs, timeout, publish, codex_bin=CODEX_BIN, codex_home=CODEX_HOME,
                                                     model=im['model'], effort=req.get('effort') or im['effort'])
    return None, 0.0, 'codex-cli', 'codex image_gen'

def generate_openrouter(req, refs):
    content = [{'type': 'text', 'text': req['prompt'] + '\n\nAspect ratio ' + req.get('aspect', '9:16') + '. One image, the game screen only, no text outside the game UI, no watermark. ' + CONTENT_RULE}]
    for p in refs:
        mime = 'image/png' if p.lower().endswith('.png') else 'image/jpeg'
        content.append({'type': 'image_url', 'image_url': {'url': 'data:%s;base64,%s' % (mime, base64.b64encode(open(p, 'rb').read()).decode())}})
    model = req.get('model') or MODEL
    if model.startswith('openai/'): raise RuntimeError('OpenAI image models fail on OpenRouter today (Executor, 2026-11-07). Use google/gemini-nano-banana-2.1 as M3 and record the swap in the README.')
    if model not in MODELS: raise RuntimeError('model not allowed: ' + model + '; allowed: ' + ', '.join(sorted(MODELS)))
    body = {'model': model, 'modalities': ['image', 'text'], 'messages': [{'role': 'user', 'content': content}],
            'image_config': {'aspect_ratio': req.get('aspect', '9:16')}}
    not_stopped('openrouter')
    r = urllib.request.Request('https://openrouter.ai/api/v1/chat/completions', json.dumps(body).encode(),
                               {'Authorization': 'Bearer ' + key(), 'Content-Type': 'application/json'})
    d = json.load(urllib.request.urlopen(r, timeout=240))
    imgs = d['choices'][0]['message'].get('images') or []
    if not imgs: raise RuntimeError('no image returned: ' + str(d['choices'][0]['message'].get('content'))[:200])
    return base64.b64decode(imgs[0]['image_url']['url'].split(',', 1)[1]), d.get('usage', {}).get('cost'), model, d['choices'][0]['message'].get('content')

VOICE_CHARS_PER_DAY = 4000

def eleven_key():
    for l in open(SECRETS):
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
    for rel in requested_refs(req, MAX_LOOK_REFS):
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
    if os.environ.get('MOCK_BAKEOFF', '1') == '0': return None  # Kevin 2026-12-09: keep the NB3 bake-off ("it was close")
    skip = 'request opt-out' if req.get('bakeoff') is False else None  # true forces one for a sheet/frame (--bakeoff on|off)
    if not skip and req.get('bakeoff') is not True and NO_BAKEOFF.search((req['id'] + ' ' + req.get('out', '')).lower()): skip = 'frame/variant'
    skip = skip or _provenance().route_refused('openrouter', PACKS, refs)  # before any bytes leave (core #3218)
    with BAKEOFF_LOCK:
        day = [l for l in open(LOG) if l.startswith(time.strftime('%Y-%m-%d', time.gmtime()))] if os.path.exists(LOG) else []
        if not skip and sum(' bakeoff-ok ' in l for l in day) + sum(BAKEOFF_PENDING.values()) >= BAKEOFF_CAP: skip = 'daily bake-off cap %d' % BAKEOFF_CAP
        mine = sum(' bakeoff-ok %s ' % ws in l or ' bakeoff-fail %s ' % ws in l for l in day) + BAKEOFF_PENDING.get(ws, 0)  # a failed call may still bill
        if not skip and mine >= BAKEOFF_PER_TICKET: skip = 'per-ticket bake-off cap %d/day reached' % BAKEOFF_PER_TICKET
        if not skip: BAKEOFF_PENDING[ws] = BAKEOFF_PENDING.get(ws, 0) + 1
    if skip: log('bakeoff-skip %s %s %s' % (ws, req['id'], skip)); return {'skipped': skip}
    try:
        t0 = time.time(); png, cost, model, _ = generate_openrouter(dict(req, model=BAKEOFF_MODEL), refs)
        b = name[:-4] + '-nb3.png'; open(os.path.join(out, b), 'wb').write(png)
        json.dump({'ai_generated': True, 'model': model, 'cost_usd': cost, 'refs': req.get('refs', [])}, open(os.path.join(out, b + '.json'), 'w'), indent=1)
        log('bakeoff-ok %s %s model=%s cost=%s' % (ws, req['id'], model, cost))
        return {'file': b, 'model': model, 'cost_usd': cost, 'seconds': round(time.time() - t0, 1)}
    except Exception as e:
        log('bakeoff-fail %s %s %s' % (ws, req['id'], str(e)[:200])); return {'error': str(e)[:200]}
    finally:
        with BAKEOFF_LOCK: BAKEOFF_PENDING[ws] -= 1

def write_receipt(done, result):
    with open(done + '.tmp', 'w', encoding='utf-8') as receipt:
        json.dump(result, receipt, indent=1)
    os.replace(done + '.tmp', done)

def publish(out, name, data):  # whole files only: the API reads each logo as soon as it appears
    with open(os.path.join(out, name + '.tmp'), 'wb') as image: image.write(data)
    os.replace(os.path.join(out, name + '.tmp'), os.path.join(out, name))

LOGO_UPLOADS = ('.png', '-base.png', '-logo.png')  # the creator's image, the image it edits, a background's logo

def remove_logo_claim(claim):  # and that request's uploads (core #3049)
    rid = os.path.basename(claim).split('.', 1)[0]
    uploads = os.path.join(os.path.dirname(os.path.dirname(claim)), 'uploads')
    for path in [claim] + [os.path.join(uploads, rid + suffix) for suffix in LOGO_UPLOADS]:
        try: os.unlink(path)
        except FileNotFoundError: pass
        except OSError as error: log('logo claim cleanup failed: errno=%s' % error.errno)

def handle(ws, f):
    claim = f + '.taken'
    with open(claim, encoding='utf-8') as request:
        req = json.load(request)
    rid = req['id']
    logo = req.get('kind') == 'new-game-logo'
    # The web queue is private, and only accepts this single free operation.
    if logo or ws == LOGO_WORKSPACE:
        if (not logo or ws != LOGO_WORKSPACE or not re.fullmatch(r'[0-9a-f-]{36}', rid) or os.path.basename(f) != rid + '.json'
                or req.get('effort') not in (None, 'low', 'medium', 'high', 'xhigh', 'max')):  # per-request effort, core #3049
            raise RuntimeError('invalid New Game logo queue request')
    done = os.path.join(ws, '.gm-mock', 'done', rid + '.json')
    try:
        if logo:
            expires_ms = req.get('expiresAt')
            deadline = (os.path.getmtime(claim) + LOGO_MAX_AGE_SECONDS
                        if expires_ms is None else expires_ms / 1000)
            if deadline <= time.time():
                raise RuntimeError('queued logo request expired')
        if req.get('kind') != 'voices': not_stopped({'voice': 'elevenlabs', 'look': 'agents'}.get(req.get('kind'), 'images'))
        if req.get('kind') == 'voice': return voice(ws, req, done)
        if req.get('kind') == 'look': return look(ws, req, done)
        if req.get('kind') == 'voices': return list_voices(ws, req, done)
        if used_today() >= CAP: raise RuntimeError('daily mock cap reached (%d); ask the Executor' % CAP)
        refs = []
        for rel in requested_refs(req, MAX_REFS):
            p, err = ref_ok(ws, rel)
            if err: raise RuntimeError(err)
            if logo and p != rel: raise RuntimeError('logo reference path changed while queued')
            refs.append(p)
        if logo:  # Rights-checked pack art, plus this request's creator image and the logo it edits (core #3049).
            own = {os.path.join(ws, '.gm-mock', 'uploads', rid + suffix) for suffix in LOGO_UPLOADS}
            if any(p not in own and not p.startswith(os.path.realpath(PACKS) + '/') for p in refs):
                raise RuntimeError('logo references must be rights-checked pack artwork or the creator upload')
            if any(p not in own for p in refs): verify_logo_reference_cards(req.get('referenceCards'))
        err = scope_refused(ws, req, refs) or (None if logo else kit_refs_missing(refs))
        if err: raise RuntimeError(err)
        out = os.path.realpath(os.path.join(ws, req['out']))
        if not out.startswith(ws + '/'): raise RuntimeError('output outside the workspace')
        t0 = time.time()
        os.makedirs(out, exist_ok=True); name = re.sub(r'[^A-Za-z0-9_.-]', '_', rid) + '.png'
        published = []
        if logo:
            remaining = deadline - t0
            if remaining <= 0:
                raise RuntimeError('queued logo request expired')
            def publish_option(i, data):
                publish(out, '%s-%d.png' % (rid, i), data); published.append('%s-%d.png' % (rid, i))
            png, cost, model, said, *use = generate_logos(req, refs, min(900, remaining), publish_option)
        else:
            png, cost, model, said, *use = generate(req, refs)
        secs = round(time.time() - t0, 1)
        if png: open(os.path.join(out, name), 'wb').write(png)
        result = {'ok': True, 'file': name if png else None, 'model': model, 'cost_usd': cost, 'seconds': secs, 'model_text': (said or '')[:500], 'refs': req.get('refs', [])}
        result.update(use[0] if use else {})
        files = [(name if png else None, model, 'texture')]
        if logo:
            im = image_model(); label = 'codex:%s/%s' % (im['model'], req.get('effort') or im['effort'])
            files = [(n, label, 'texture' if req.get('plate') else 'ui') for n in published]
        else:
            result['bakeoff'] = bakeoff(ws, req, refs, out, name)
            files.append(((result['bakeoff'] or {}).get('file'), (result['bakeoff'] or {}).get('model'), 'texture'))
        try: result['receipts'] = _provenance().receipts_for(req, refs, PACKS, out, files)
        except Exception as e: log('receipt-fail %s %s %s' % (ws, rid, type(e).__name__))  # no receipt: never a cleared asset
        write_receipt(done, result)
        log('ok %s %s model=%s cost=%s secs=%s tokens=%s week_pct=%s' % (ws, rid, model, cost, secs,
            json.dumps(result.get('tokens')), result.get('codex_week_pct')))
    except Exception as e:
        write_receipt(done, {'ok': False, 'error': str(e)[:500]})
        reason = type(e).__name__ if logo else str(e)[:200]
        log('fail %s %s %s' % (ws, rid, reason))
    # Keep only the receipt and generated image after the logo render finishes.
    if logo:
        remove_logo_claim(claim)

def requeue_orphans():
    """Requests a previous broker took in the last hour but never answered (stopped by a deploy restart) go back in the
    queue; older ones were given up on by their worker (request-mock.py waits 600 s by default)."""
    for t in glob.glob(WS + '/.gm-mock/requests/*.json.taken') + [g for w in WS_EXTRA for g in glob.glob(w + '/.gm-mock/requests/*.json.taken')]:
        rid = os.path.basename(t)[:-len('.json.taken')]
        workspace = os.path.realpath(t.split('/.gm-mock/')[0])
        if os.path.exists(os.path.join(workspace, '.gm-mock', 'done', rid + '.json')):
            if workspace == LOGO_WORKSPACE:
                remove_logo_claim(t)
            continue
        try:
            if time.time() - os.path.getmtime(t) > 3600:
                if workspace == LOGO_WORKSPACE:
                    remove_logo_claim(t)
                continue
        except OSError: continue
        try: os.rename(t, t[:-len('.taken')]); log('requeued %s' % t)
        except OSError: pass

if __name__ == '__main__':
    import fcntl  # one broker at a time: stale copies running old reference rules piled up (4 alive, 2026-11-19)
    os.makedirs(E, exist_ok=True)
    _lock = open(os.path.join(E, '.mock-broker.lock'), 'w')
    try: fcntl.flock(_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError: print('mock-broker already running'); raise SystemExit(0)
    once = '--once' in sys.argv
    requeue_orphans()
    # Parallel generations: one queue held 14 requests and workers gave up on 'broker timed out' (2026-11-21).
    from concurrent.futures import ThreadPoolExecutor
    pool = ThreadPoolExecutor(max_workers=int(os.environ.get('MOCK_PARALLEL', '3')))
    logos = ThreadPoolExecutor(max_workers=1)
    def run(ws, f):
        try: handle(ws, f)
        except Exception as e: log('error %s %s' % (f, e))
    while True:
        for f in glob.glob(WS + '/.gm-mock/requests/*.json') + [g for w in WS_EXTRA for g in glob.glob(w + '/.gm-mock/requests/*.json')]:
            ws = os.path.realpath(f.split('/.gm-mock/')[0])
            try: os.rename(f, f + '.taken')
            except OSError: continue
            if once: run(ws, f)
            elif ws == LOGO_WORKSPACE: logos.submit(run, ws, f)
            else: pool.submit(run, ws, f)
        if once: break
        time.sleep(5)
