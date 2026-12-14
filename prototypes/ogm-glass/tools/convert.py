"""Convert Claude Design .dc.html artboards into standalone HTML for prototypes/ogm-glass.

usage: convert.py <artifact project dir> <blob dir (files named as in BLOBS)> <out dir> <assets-local img dir>
"""
import json, re, shutil, sys, os

src, blobdir, out, localimg = sys.argv[1:5]

# id -> (file name, committed?, source, w, h)
BLOBS = {
    'ca8b9be18fa59294b3e74cfd443bd571': ('gm.webp', True, 'OGM "GM" mark (OGM brand)', 360, 216),
    '785888b192dcef005ebc56851857715f': ('logo.webp', True, 'Open Game Maker 2000 logo (OGM brand)', 1400, 788),
    '421ab7bed071bc03875f991901a85a9d': ('minerals.svg', True, 'Minerals resource icon (OGM UI)', 1254, 1254),
    'e5147135ad62940b7bf434a1751d9e01': ('blobs.jpg', False, 'Blobs VS Blocks cover (game art; provenance unconfirmed, treated as pack art)', 800, 450),
    '015ced2a867ab02cff12e6b0337e901e': ('dusk.jpg', False, 'Dusk Helm cover (SmallScaleInt)', 800, 600),
    'e28dd2481e084fa751a5f39338777dee': ('land-bg.jpg', False, 'Dusk Helm arena still (SmallScaleInt)', 1280, 720),
    'eb1b9a2257d5f7ad87968f7ded9d009e': ('play-bg.jpg', False, 'Dusk Helm play still (SmallScaleInt)', 390, 780),
    '0988d9ae610f53aed709898684a3d179': ('thumb-16.jpg', False, 'Dusk Helm village thumbnail (SmallScaleInt)', 240, 240),
    '068a857faa2d118b7f61d23597b2eb77': ('thumb-41.jpg', False, 'Dusk Helm field thumbnail (SmallScaleInt)', 240, 240),
    '91174c76f5bd618196a77231cbee15cd': ('town-phone.jpg', False, 'Title town render (pack art; provenance unconfirmed)', 780, 1688),
    '4b97203fbddf30a8b7b040de43d1d3a9': ('goblin.jpg', False, 'Goblin Cellar screenshot (KayKit dungeon)', 960, 463),
    'b8c69744b0a0c08ebde48453ca686fa4': ('spr-goblin.png', False, 'Goblin sprite (SmallScaleInt)', 160, 160),
    'ef0e33526863e3bc924eff67037970d1': ('spr-cave-goblin.png', False, 'Cave goblin sprite (SmallScaleInt)', 160, 160),
    '329ce084b832b1da27ac517bccbdabaf': ('spr-skeleton.png', False, 'Skeleton sprite (SmallScaleInt)', 160, 160),
    'd7b115952236e939a38ff0469d60f3aa': ('spr-boss.png', False, 'Boss sprite (SmallScaleInt)', 160, 160),
    '54e39352b082909ec95fef62e2e0fed8': ('spr-hero.png', False, 'Knight hero sprite (SmallScaleInt)', 160, 160),
    '939932aad2e4dee3b8fd4857c2fa5bb2': ('spr-archer.png', False, 'Archer sprite (SmallScaleInt)', 160, 160),
    '6fdb0a8de3a37e057847d2e5250f60ac': ('spr-wizard.png', False, 'Wizard sprite (SmallScaleInt)', 160, 160),
    # Catalogue page (core #1504): Quaternius and KayKit (CC0), chierit (CC-BY), Hivemind and Leartes (NoAI), CC3+ (reference only)
    '45339d8e6fae2fe702b53f6e8ef332df': ('cat-q-idle.png', False, 'Quaternius UAL Idle_Loop clip thumbnail (CC0)', 256, 256),
    '30c47695c6c0e09606663a63e8aa0457': ('cat-q-jog.png', False, 'Quaternius UAL Jog_Fwd_Loop clip thumbnail (CC0)', 256, 256),
    'bded2cce21880b8fca1eec514116ee6e': ('cat-q-sword.png', False, 'Quaternius UAL Sword_Attack clip thumbnail (CC0)', 256, 256),
    'e355474144cee7d6fea042ff5e13c6c8': ('cat-q-punch.png', False, 'Quaternius UAL Punch_Jab clip thumbnail (CC0)', 256, 256),
    '79d73b2694499a976c8c7402525f4563': ('cat-q-roll.png', False, 'Quaternius UAL Roll clip thumbnail (CC0)', 256, 256),
    '107957e1277344fd108c7ffdf5d72b75': ('cat-q-spell.png', False, 'Quaternius UAL Spell_Simple_Shoot clip thumbnail (CC0)', 256, 256),
    '73cef04252080589bd3191c2e0ba30d3': ('cat-q-walk.png', False, 'Quaternius UAL Walk_Loop clip thumbnail (CC0)', 256, 256),
    'e6ce523f294c690b207ce13860da6084': ('cat-q-death.png', False, 'Quaternius UAL Death01 clip thumbnail (CC0)', 256, 256),
    '3deabeb9ee13636dac88d72e40068950': ('cat-q-jump.png', False, 'Quaternius UAL Jump_Loop clip thumbnail (CC0)', 256, 256),
    '18cce8cf3fd691a44bc32317fe30343d': ('cat-q-swidle.png', False, 'Quaternius UAL Sword_Idle clip thumbnail (CC0)', 256, 256),
    '19c238bdc483cc6d33ebf629ea52d1cb': ('cat-m-knight.png', False, 'KayKit Adventurers knight thumbnail, background keyed out (CC0)', 512, 512),
    '414c4f3948406bbe5eab18b9b0c0714e': ('cat-m-mage.png', False, 'KayKit Adventurers mage thumbnail, background keyed out (CC0)', 512, 512),
    '681d5d5ffa1a92cedd9d64526f05c394': ('cat-m-barbarian.png', False, 'KayKit Adventurers barbarian thumbnail, background keyed out (CC0)', 512, 512),
    '590b7e852e9df4eb8c5d96fdc3c05cd6': ('cat-m-rogue.png', False, 'KayKit Adventurers rogue thumbnail, background keyed out (CC0)', 512, 512),
    'e9387d9cf525d7a6756d73a971ab3efa': ('cat-m-chest.png', False, 'KayKit Dungeon gold chest thumbnail, background keyed out (CC0)', 512, 512),
    'a19c62728c27b741a47bd9b33ab190c8': ('cat-map-hall.jpg', False, 'CC3+ Rothenburg town hall crop (ProFantasy, reference only)', 520, 600),
    'd8811104c4b6dc4e111ad5887bd7f984': ('cat-minotaur.png', False, 'chierit Minotaur idle frame (CC-BY-4.0)', 288, 160),
    '2660a83461c102a6160593ebec2e4fa7': ('cat-fx-fire.jpg', False, 'Hivemind fire VFX store preview, torches crop (NoAI)', 300, 300),
    '7a4471c850fe621d6db33ced3900e688': ('cat-m-village.jpg', False, 'Leartes Medieval Russian Village store preview (NoAI)', 480, 270),
    # Fonts step (core #1527)
    '3073236bd1cded2f97f9cd40b82df8ca': ('font-bg-kingdom.jpg', False, 'Hivemind Medieval Kingdom castle render, PC Unity HDRP (store pack, NoAI)', 1280, 720),
    # Approved and pending prototypes as stills (2026-12-08 library sync); they show pack art, so they stay local
    '2e53c5d671120f8b9e29b1de928ab512': ('ds-mf-01.png', False, 'menu family prototype still (core #2155)', 780, 1688),
    '686e600fb969349e2e72544147345276': ('ds-mf-02.png', False, 'menu family prototype still (core #2155)', 1688, 780),
    '00ca4dd3d584748a3dec1c9ec98d3276': ('ds-mf-03.png', False, 'menu family prototype still (core #2155)', 780, 1688),
    '5ffaa1553a6d17b01293854c40f1db2b': ('ds-mf-04.png', False, 'menu family prototype still (core #2155)', 780, 1688),
    '4f25e225d5537f0cb5790047fac6b5dc': ('ds-mf-05.png', False, 'menu family prototype still (core #2155)', 1688, 780),
    '1c5c7718bc25695bf56996a6beb4330d': ('ds-mf-06.png', False, 'menu family prototype still (core #2155)', 780, 1688),
    '0f94f2cf75253bcaf5fca335727984b1': ('ds-st-01.png', False, 'settings prototype still (core #2041)', 780, 1688),
    '6fad0c161a4b22e53d5138e9cc9d87f5': ('ds-st-02.png', False, 'settings prototype still (core #2041)', 1688, 780),
    'ba8e2ab40888e71576b44bc65c41d5ca': ('ds-st-03.png', False, 'settings prototype still (core #2041)', 780, 1688),
    '400c6f0061d1654a855d8840b8a20faa': ('ds-st-04.png', False, 'settings prototype still (core #2041)', 1688, 780),
    'ba55407e3f24fbadec15f3730dc85109': ('ds-st-05.png', False, 'settings prototype still (core #2041)', 780, 1688),
    'b72e7de80f0257f79c65968e2ad05c02': ('ds-st-06.png', False, 'settings prototype still (core #2041)', 780, 1688),
    '7e7268a3962f003aa9117f4f71b2d914': ('ds-st-07.png', False, 'settings prototype still (core #2041)', 780, 1688),
    'd4e7a498807747e5bfd3519fd6955306': ('ds-st-08.png', False, 'settings prototype still (core #2041)', 780, 1688),
    '618a306b5c935172a87f4bc65ac526ed': ('ds-st-09.png', False, 'settings prototype still (core #2041)', 1688, 780),
    '4612efeedd1ec4f4ef15bf234b55c942': ('ds-st-10.png', False, 'settings prototype still (core #2041)', 780, 1688),
    'b156c0760da994bb5fb1061127e1f422': ('ds-ct-01.png', False, 'catalogue prototype still (core #2157)', 780, 1688),
    'd1d017f16868631866941ce8ae61c633': ('ds-ct-02.png', False, 'catalogue prototype still (core #2157)', 780, 1688),
    '5e3391b4e131090a165286fafa42548a': ('ds-ct-03.png', False, 'catalogue prototype still (core #2157)', 780, 1688),
    '65dc8767d0887589bf4752bd2cdaa6e6': ('ds-ct-04.png', False, 'catalogue prototype still (core #2157)', 780, 1688),
    '14abae6b239fb758cf2a378678e4f25c': ('ds-ct-05.png', False, 'catalogue prototype still (core #2157)', 1688, 780),
    '200201f68bcd43cad3a9f241006ab2d9': ('ds-ct-06.png', False, 'catalogue prototype still (core #2157)', 780, 1688),
    '5f0152f04bfe0a700f9f0015658fd515': ('ds-ct-07.png', False, 'catalogue prototype still (core #2157)', 1688, 780),
    '745da305bcdf1ca594404a2177d94139': ('ds-ct-08.png', False, 'catalogue prototype still (core #2157)', 780, 1688),
    '3c74b48ff6b3b9e75ae9d50b01d4ff89': ('ds-us-01.png', False, 'usage prototype still (core #2158)', 780, 1688),
    '08c8663ef54f9da750d1339623ffbf80': ('ds-us-02.png', False, 'usage prototype still (core #2158)', 780, 1688),
    'a8fe9bd3f5386915ca034c622f1419d2': ('ds-us-03.png', False, 'usage prototype still (core #2158)', 780, 1688),
    '866684e4a6f9e3090e2689d784bfb339': ('ds-us-04.png', False, 'usage prototype still (core #2158)', 1688, 780),
    '640e94d16166b93196f3123d74d8a7c0': ('ds-us-05.png', False, 'usage prototype still (core #2158)', 780, 1688),
    '1c3bdda9c7c7f2703219b7cacb852a4b': ('ds-us-06.png', False, 'usage prototype still (core #2158)', 780, 1688),
    '4d43fd8e4b7c50a726748c6517c4f500': ('ds-us-07.png', False, 'usage prototype still (core #2158)', 1688, 780),
    '5ac3947e31745d09b424363a2c3e8ca6': ('ds-wf-01.png', False, 'workflow-in-chat prototype still (core #2159)', 780, 1688),
    '7de6c88fa33e79f6a5fa7019b4dc5a7f': ('ds-wf-02.png', False, 'workflow-in-chat prototype still (core #2159)', 780, 1688),
    'a2c7d4b8a11e6e3894dadb0af768ec40': ('ds-wf-03.png', False, 'workflow-in-chat prototype still (core #2159)', 780, 1688),
    '9c1bb015c67eafacca46ee2f7371c83c': ('ds-wf-04.png', False, 'workflow-in-chat prototype still (core #2159)', 780, 1688),
    '1f57cab2fd03299e7dd216531c86b54a': ('ds-wf-05.png', False, 'workflow-in-chat prototype still (core #2159)', 1688, 780),
}
# Fixes applied on top of the canvas. glass.css gained a global .pick (editor picks, 42x42) on 2026-11-27,
# which squashes the square A/B choice tiles these three chats approved on 2026-11-26; restore height:auto and block display.
PATCHES = {
    b: [('background:#000;aspect-ratio:1}', 'background:#000;aspect-ratio:1;height:auto;display:block}')]
    for b in ('AgentChat.dc.html', 'ChatA.dc.html', 'ChatB.dc.html')
}
LOCAL_REL = '../../assets-local/review/design-ogm-glass/img/'

canvas = json.load(open(os.path.join(src, 'canvas.json')))
os.makedirs(os.path.join(out, 'img'), exist_ok=True)
os.makedirs(localimg, exist_ok=True)
for bid, (name, commit, *_rest) in BLOBS.items():
    shutil.copyfile(os.path.join(blobdir, name), os.path.join(out, 'img', name) if commit else os.path.join(localimg, name))
for css in sorted(f for f in os.listdir(src) if f.endswith('.css')):
    shutil.copyfile(os.path.join(src, css), os.path.join(out, css))
# images carried from exports that have no blob id are project files under local/ (tools/to_canvas.py); pack art,
# so they go to the gitignored image folder like the blobs that are not committed
LOCAL_FILES = sorted(os.listdir(os.path.join(src, 'local'))) if os.path.isdir(os.path.join(src, 'local')) else []
for f in LOCAL_FILES:
    shutil.copyfile(os.path.join(src, 'local', f), os.path.join(localimg, f))
shutil.copyfile(os.path.join(src, 'canvas.json'), os.path.join(out, 'canvas.json'))

manifest = []
blob_re = re.compile(r'/_blob/([0-9a-f]{32})')
for board in canvas['boards']:
    html = open(os.path.join(src, board)).read()
    name = board.replace('.dc.html', '')
    for old, new in PATCHES.get(board, []):
        assert html.count(old) == 1, (board, old)
        html = html.replace(old, new)
    helmet = re.search(r'<helmet>\n?(.*?)</helmet>\n?', html, re.S)
    assert helmet, board
    html = html.replace(helmet.group(0), '')
    html = html.replace('<script src="./support.js"></script>\n', '')
    html = re.sub(r'<x-dc>\n?|</x-dc>\n?', '', html)
    html = re.sub(r'<script type="text/x-dc"[^>]*>.*?</script>\n?', '', html, flags=re.S)
    html = html.replace('</head>', helmet.group(1).rstrip('\n') + '\n</head>', 1)
    html = re.sub(r'href="([A-Za-z]+)\.dc\.html"', r'href="\1.html"', html)
    used_pack = set()

    def sub(m):
        f, commit, source, w, h = BLOBS[m.group(1)]
        if commit:
            return 'img/' + f
        used_pack.add(f)
        return LOCAL_REL + f

    html = blob_re.sub(sub, html)

    def sub_local(m):
        used_pack.add(m.group(1))
        return LOCAL_REL + m.group(1)

    html = re.sub(r'(?<=["(])local/([\w.-]+)', sub_local, html)
    assert '_blob' not in html and '"local/' not in html and 'x-dc' not in html and 'support.js' not in html, board
    if used_pack:
        html = html.replace('</body>', '<script src="fallback.js"></script>\n</body>', 1)
    for f in sorted(used_pack):
        src_ = next((v for v in BLOBS.values() if v[0] == f), (f, False, 'game art carried from an export (local/ project file)', None, None))
        manifest.append({'artboard': name + '.html', 'path': 'assets-local/review/design-ogm-glass/img/' + f,
                         'source': src_[2], 'width': src_[3], 'height': src_[4]})
    open(os.path.join(out, name + '.html'), 'w').write(html)

json.dump({'note_local_root': 'paths are relative to the repo root; assets-local/ is gitignored and lives on the host',
           'images': manifest}, open(os.path.join(out, 'assets.json'), 'w'), indent=1)
sizes = {v[0]: [v[3], v[4]] for v in BLOBS.values() if not v[1]}
print(len(canvas['boards']), 'artboards;', len(manifest), 'pack refs')
print(json.dumps(sizes))
