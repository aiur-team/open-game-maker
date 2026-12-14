"""Generate the #1789 menus artboards: Claude Design .dc.html (canvas) and standalone HTML (export).

usage: gen.py <canvas project dir> <export dir>
"""
import json, os, sys

proj, out = sys.argv[1:3]
os.makedirs(proj, exist_ok=True)
os.makedirs(out, exist_ok=True)

BLOB = {
    'glass.css': '8b75dd427c4c21b3129a1737a171d8dd',
    'town-phone.jpg': '69e3a9be107112156ebaf2a88b5b9a35',
    'blobs.jpg': '6687239194031c4f28608aad64579448',
    'dusk.jpg': 'c7e5a9cffb6b2c8f1a75bc4e7714219b',
    'goblin.jpg': '9e2f234087a157606081a08d3e5b353e',
    'thumb-16.jpg': 'cd2ed0022c5929fcf8b56af6330b5bb3',
    'thumb-41.jpg': 'ce20f0f46af0c74fdd74253babfcb0bf',
    'land-bg.jpg': 'cd1475c6423c57b64b44bb034a9c03d1',
    'gm.webp': '3b000836df701c90296f8c584061b5b3',
    'logo.webp': '6d9079b42ef59a1a6c60332e9bb9ecaa',
    'minerals.svg': '04878ff9fee2ab217212b8029ff9a5f4',
}
COMMITTED = {'gm.webp', 'logo.webp', 'minerals.svg'}
PACK_REL = '../../assets-local/review/design-ogm-glass/img/'


def img(name, mode):
    if mode == 'canvas':
        return '/_blob/' + BLOB[name]
    return ('../ogm-glass/img/' if name in COMMITTED else PACK_REL) + name


FONTS = '<link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&amp;family=Nunito:wght@600;700;800&amp;display=swap" rel="stylesheet">'
BASE_CSS = 'body{margin:0;background:#0f0e16}a{color:#74c8ed}a:hover{color:#f2ead6}'

# Icons (inline stroke SVG, as on the Glass canvas)
I_MENU = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"></path></svg>'
I_SOUND = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10z"></path><path d="M16.5 9.5a3.5 3.5 0 0 1 0 5M19 7a7 7 0 0 1 0 10"></path></svg>'
I_X = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>'
I_BACK = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>'
I_PLUS = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>'
I_CHEV = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"></path></svg>'
# Reviews: stacked cards (review deck)
I_REVIEWS = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="13" height="14" rx="2.5"></rect><path d="M8 3.5h10.5A2.5 2.5 0 0 1 21 6v11"></path><path d="M6.5 14l2.5 2.5 4-5"></path></svg>'
I_ACTIVITY = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#d795e4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4"></path></svg>'
I_CATALOGUE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5"></rect><rect x="13" y="4" width="7" height="7" rx="1.5"></rect><rect x="4" y="13" width="7" height="7" rx="1.5"></rect><rect x="13" y="13" width="7" height="7" rx="1.5"></rect></svg>'
I_ASK = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"></path></svg>'
I_BUG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#ff9b8f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="8" width="10" height="12" rx="5"></rect><path d="M12 11v9M7 13H3M21 13h-4M7 18l-3 2M17 18l3 2M9.5 8a2.5 2.5 0 0 1 5 0"></path></svg>'
I_CREDITS = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"></path><path d="M5 17a3 3 0 0 1 3-3h11"></path></svg>'
I_SETTINGS = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"></path></svg>'
I_ADMIN = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"></path></svg>'
I_SIGNOUT = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l-4 4 4 4M6 12h10"></path></svg>'
I_MIC = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"></rect><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"></path></svg>'
I_GAS = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><defs><linearGradient id="gg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b7f171"></stop><stop offset=".55" stop-color="#46c46a"></stop><stop offset="1" stop-color="#1f8a52"></stop></linearGradient></defs><path d="M4 18.5 6.2 11l4-2.6 4.6 1.2 3.4 3.6.8 5.3-3.8 1.7H7.6z" fill="url(#gg)"></path></svg>'
I_SPEAKER = '<svg viewBox="0 0 256 256" fill="none" stroke="currentColor" stroke-width="20" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M40 100h36l52-44v144l-52-44H40ZM168 100a40 40 0 0 1 0 56M196 76a76 76 0 0 1 0 104"></path></svg>'

OPEN = 6  # open reviews in every frame

# Styles shared by every artboard, on top of glass.css
CSS = """
.g .tap-sound{position:absolute;left:50%;translate:-50% -50%;display:inline-flex;align-items:center;gap:12px;min-height:60px;padding:0 26px 0 8px;border-radius:var(--r-pill);
  font:700 22px/1 var(--display);letter-spacing:.005em;color:var(--ink);text-shadow:0 1px 2px rgba(0,0,0,.5);white-space:nowrap;
  border:1px solid rgba(255,255,255,.38);background:var(--gloss),rgba(24,22,32,.62);-webkit-backdrop-filter:blur(14px) saturate(1.35);backdrop-filter:blur(14px) saturate(1.35);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 12px 30px rgba(0,0,0,.38)}
.tap-sound .wave{position:relative;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;color:var(--dark);
  background:var(--gloss),var(--blue);border:1px solid rgba(255,255,255,.55);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 6px 16px -6px var(--blue)}
.tap-sound svg{width:24px;height:24px}
.covers{position:absolute;display:grid;gap:14px;align-content:start}
.covers .cover{display:block;aspect-ratio:16/9}
/* Reviews row: the menu's one needs-you entry, orange like Needs you on the Glass edit menu */
.rv{border-color:rgba(255,145,51,.55);background:linear-gradient(180deg,rgba(255,145,51,.16),rgba(255,145,51,.06));min-height:68px}
.rv .ic{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;color:var(--dark);background:var(--gloss),var(--orange);border:1px solid rgba(255,255,255,.55);flex:none}
.rv .t{font-size:20px}
.rv .n{min-width:28px;height:28px;padding:0 9px;border-radius:14px;display:grid;place-items:center;font:800 15px/1 var(--body);background:var(--orange);color:var(--dark)}
.place{min-height:52px}.place .t{font-size:16px}
.places{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
/* Reviews list */
.ri{padding:8px}
.ri img.th{width:60px;height:60px;border-radius:14px;object-fit:cover;flex:none}
.ri .vo{width:60px;height:60px;border-radius:14px;display:grid;place-items:center;flex:none;background:rgba(15,14,22,.45);color:var(--orange)}
.ri.sel{box-shadow:0 0 0 2px var(--orange);border-color:transparent}
.choice{position:relative;display:block;width:100%;border-radius:20px;overflow:hidden;padding:0;border:0;background:#000}
.choice img{width:100%;height:100%;object-fit:cover;display:block}
.choice .k{position:absolute;left:12px;top:12px;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;font:700 18px var(--display);color:var(--dark);background:var(--gloss),var(--ink)}
.choice[aria-pressed="true"]{box-shadow:0 0 0 3px var(--orange),0 16px 40px -12px var(--orange)}
.choice[aria-pressed="true"] .k{background:var(--gloss),var(--orange)}
"""


def top_games(mode, phone=True, menu_open=False):
    logo_h = 40 if phone else 44
    return (
        f'<div class="top">'
        f'<img class="logo" src="{img("gm.webp", mode)}" alt="Open Game Maker 2000" style="height:{logo_h}px">'
        f'<div class="sp"></div>'
        f'<button class="orb" type="button" aria-label="Sound on">{I_SOUND}</button>'
        f'<a class="orb" href="{"Games" if menu_open else "Menu"}{"Phone" if phone else "Tablet"}.dc.html" aria-label="Menu, {OPEN} reviews open" aria-expanded="{str(menu_open).lower()}">{I_MENU}<span class="dot">{OPEN}</span></a>'
        f'</div>'
    )


def cover(mode, name, title, extra=''):
    return (f'<a class="cover" href="#" aria-label="{title}"{extra}><img src="{img(name, mode)}" alt="">'
            f'<div class="shade"></div><div class="meta"><span class="name">{title}</span></div></a>')


GAMES = [('blobs.jpg', 'Blobs VS Blocks'), ('dusk.jpg', 'Dusk Helm'), ('goblin.jpg', 'Goblin Cellar'), ('land-bg.jpg', 'Restorebound')]


def games_body(mode, phone, menu_open=False):
    if phone:
        grid = f'<div class="covers" style="left:14px;right:14px;top:76px;grid-template-columns:1fr">' + ''.join(cover(mode, *g) for g in GAMES) + '</div>'
        fab = f'<a class="orb new" href="#" aria-label="New game" style="position:absolute;right:16px;bottom:24px;width:64px;height:64px">{I_PLUS}</a>'
    else:
        grid = f'<div class="covers" style="left:24px;right:24px;top:90px;grid-template-columns:repeat(3,minmax(0,1fr))">' + ''.join(cover(mode, *g) for g in GAMES) + '</div>'
        fab = f'<a class="orb new" href="#" aria-label="New game" style="position:absolute;right:24px;bottom:24px;width:64px;height:64px">{I_PLUS}</a>'
    top = top_games(mode, phone, menu_open)
    if not phone:
        top = top.replace('class="top"', 'class="top" style="height:90px;padding:20px 24px 0 24px"', 1)
    return f'<div class="glows" aria-hidden="true"><i></i><i></i><i></i><i></i></div>{grid}{fab}{top}'


def menu_sheet(mode, phone):
    res = (f'<a class="res" href="#" aria-label="Minerals 62 percent, Gas 40 percent"><img src="{img("minerals.svg", mode)}" alt="">62'
           f'<span class="sep"></span>{I_GAS.replace("20", "22", 2)}40</a>')
    head = (f'<div style="display:flex;align-items:center;gap:10px;padding:14px 14px 4px 16px">{res}<div class="sp" style="flex:1"></div>'
            f'<a class="orb" href="Games{"Phone" if phone else "Tablet"}.dc.html" aria-label="Close menu">{I_X}</a></div>')
    reviews = (f'<a class="row rv" href="Reviews{"Phone" if phone else "Tablet"}.dc.html" aria-label="Reviews, {OPEN} open">'
               f'<span class="ic">{I_REVIEWS}</span><span class="t grow">Reviews</span><span class="n">{OPEN}</span>'
               f'<span style="color:var(--muted)">{I_CHEV}</span></a>')
    rows = [(I_ACTIVITY, 'Activity'), (I_CATALOGUE, 'Catalogue'), (I_ASK, 'Ask'), (I_BUG, 'Report a bug'),
            (I_CREDITS, 'Credits'), (I_SETTINGS, 'Settings'), (I_ADMIN, 'Admin'), (I_SIGNOUT, 'Sign out')]
    places = '<div class="places">' + ''.join(
        f'<a class="row place" href="#">{ic}<span class="t grow">{t}</span></a>' for ic, t in rows) + '</div>'
    body = f'<div style="display:flex;flex-direction:column;gap:12px;padding:10px 14px 16px">{reviews}{places}</div>'
    if phone:
        style = 'top:10px;bottom:auto;z-index:7'
    else:
        style = 'left:auto;right:24px;top:24px;bottom:auto;width:560px;z-index:7'
    return f'<div class="scrim" style="z-index:6"></div><div class="sheet pane strong" style="{style}" role="dialog" aria-label="Menu">{head}{body}</div>'


REVIEWS = [
    ('Blobs VS Blocks', [('img', 'blobs.jpg', 'Anime battle HUD', 'Round 2'),
                          ('img', 'blobs.jpg', 'Blob faces', 'Pick 1 of 3'),
                          ('voice', None, 'Quick voice chat', '4 questions')]),
    ('Dusk Helm', [('img', 'thumb-16.jpg', 'UI kit · liquid orbs', 'Round 4'),
                   ('img', 'thumb-41.jpg', 'Forest road', 'Round 1')]),
    ('Open Game Maker', [('img', 'gm.webp', 'Menus: reviews in the menu', 'Prototype')]),
]


def review_list(mode, sel=None):
    out = []
    i = 0
    for game, items in REVIEWS:
        rows = []
        for kind, im, t, s in items:
            thumb = (f'<img class="th" src="{img(im, mode)}" alt="">' if kind == 'img'
                     else f'<span class="vo">{I_MIC}</span>')
            cls = 'row ri sel' if i == sel else 'row ri'
            rows.append(f'<a class="{cls}" href="#" aria-label="{t}, {game}, {s}">{thumb}'
                        f'<div class="grow"><div class="t">{t}</div><div class="s">{s}</div></div>'
                        f'<span class="btn warn sm">Review</span></a>')
            i += 1
        out.append(f'<div class="sec"><div class="cap">{game} <span class="cnt">{len(items)}</span></div>{"".join(rows)}</div>')
    return ''.join(out)


def reviews_top(phone):
    return (f'<div class="top"{"" if phone else " style=\"height:90px;padding:20px 24px 0 24px\""}>'
            f'<a class="orb" href="Menu{"Phone" if phone else "Tablet"}.dc.html" aria-label="Back to menu">{I_BACK}</a>'
            f'<div class="sp" style="display:flex;align-items:center;justify-content:center;gap:8px;padding-top:12px">'
            f'<h1 class="h2">Reviews</h1><span class="cnt">{OPEN}</span></div>'
            f'<span style="width:48px;flex:none"></span></div>')


def review_detail(mode):
    return (
        '<div class="pane" style="position:absolute;left:484px;right:24px;top:90px;bottom:24px;display:flex;flex-direction:column;gap:14px;padding:18px">'
        '<div style="display:flex;align-items:center;gap:10px"><div style="flex:1"><div class="h3">UI kit · liquid orbs</div><div class="sub" style="font-size:13px">Dusk Helm · Round 4</div></div>'
        f'<a class="orb sm" href="#" aria-label="Open conversation">{I_ASK}</a></div>'
        '<h2 class="h2" style="text-align:center">Glossier orbs or flatter orbs?</h2>'
        '<div style="flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:14px">'
        f'<button class="choice" type="button" aria-pressed="false" aria-label="A, glossier orbs"><img src="{img("land-bg.jpg", mode)}" alt=""><span class="k">A</span></button>'
        f'<button class="choice" type="button" aria-pressed="true" aria-label="B, flatter orbs"><img src="{img("land-bg.jpg", mode)}" alt="" style="filter:brightness(.85) saturate(.9)"><span class="k">B</span></button>'
        '</div>'
        '<div style="display:flex;gap:10px;align-items:flex-end">'
        '<div class="composer pane" style="flex:1"><span class="in">Add a note</span>'
        '<label class="check"><input type="checkbox"><span class="box" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg></span>Re-review</label>'
        f'<button class="orb sm" type="button" aria-label="Dictate">{I_MIC.replace("22", "18")}</button></div>'
        '<button class="btn ghost" type="button" style="width:120px">Skip</button><button class="btn warn" type="button" style="width:180px">Send B</button>'
        '</div></div>'
    )


PHONE = (390, 844)
TABLET = (1180, 820)


def frame(mode, name, w, h, body):
    return name, w, h, f'<div class="g" style="width:{w}px;height:{h}px">{body}</div>'


def title(mode, phone):
    w, h = PHONE if phone else TABLET
    bg = f'<img src="{img("town-phone.jpg", mode)}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover">'
    shade = '<div aria-hidden="true" style="position:absolute;inset:0;background:linear-gradient(to bottom,rgba(15,14,22,0) 55%,rgba(15,14,22,.55) 100%)"></div>'
    if phone:
        logo = f'<img src="{img("logo.webp", mode)}" alt="Open Game Maker 2000" style="position:absolute;top:40px;left:50%;translate:-50% 0;width:300px;height:auto;filter:drop-shadow(0 10px 24px rgba(0,0,0,.35))">'
        pill = f'<button class="tap-sound" type="button" style="top:50%"><span class="wave" aria-hidden="true">{I_SPEAKER}</span>Tap for sound</button>'
        start = '<div style="position:absolute;left:24px;right:24px;bottom:40px"><a class="btn go lg block" href="GamesPhone.dc.html">Start</a></div>'
    else:
        logo = f'<img src="{img("logo.webp", mode)}" alt="Open Game Maker 2000" style="position:absolute;top:48px;left:50%;translate:-50% 0;width:520px;height:auto;filter:drop-shadow(0 10px 24px rgba(0,0,0,.35))">'
        pill = f'<button class="tap-sound" type="button" style="top:500px"><span class="wave" aria-hidden="true">{I_SPEAKER}</span>Tap for sound</button>'
        start = '<div style="position:absolute;left:50%;translate:-50% 0;width:420px;bottom:48px"><a class="btn go lg block" href="GamesTablet.dc.html">Start</a></div>'
    return bg + shade + logo + pill + start


def build(mode):
    frames = []
    for phone in (True, False):
        dev = 'Phone' if phone else 'Tablet'
        w, h = PHONE if phone else TABLET
        frames.append(frame(mode, f'Title{dev}', w, h, title(mode, phone)))
        frames.append(frame(mode, f'Games{dev}', w, h, games_body(mode, phone)))
        frames.append(frame(mode, f'Menu{dev}', w, h, games_body(mode, phone, True) + menu_sheet(mode, phone)))
        if phone:
            rv = ('<div class="glows" aria-hidden="true"><i></i><i></i><i></i><i></i></div>' + reviews_top(True) +
                  f'<div style="position:absolute;left:14px;right:14px;top:84px;bottom:0;display:flex;flex-direction:column;gap:18px;overflow:hidden">{review_list(mode)}</div>')
        else:
            rv = ('<div class="glows" aria-hidden="true"><i></i><i></i><i></i><i></i></div>' + reviews_top(False) +
                  f'<div style="position:absolute;left:24px;width:440px;top:96px;bottom:0;display:flex;flex-direction:column;gap:18px;overflow:hidden">{review_list(mode, sel=3)}</div>' +
                  review_detail(mode))
        frames.append(frame(mode, f'Reviews{dev}', w, h, rv))
    return frames


TITLES = {
    'TitlePhone': 'Title, iPhone: no menu button',
    'GamesPhone': 'Games, iPhone: sound + menu (6 open), no hammer',
    'MenuPhone': 'Menu open, iPhone: Reviews row first',
    'ReviewsPhone': 'Reviews, iPhone: every open review by game',
    'TitleTablet': 'Title, iPad landscape: no menu button',
    'GamesTablet': 'Games, iPad landscape: sound + menu (6 open), no hammer',
    'MenuTablet': 'Menu open, iPad landscape: Reviews row first',
    'ReviewsTablet': 'Reviews, iPad landscape: list + open review',
}

# Canvas
canvas_frames = build('canvas')
for name, w, h, body in canvas_frames:
    html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{TITLES[name]}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="/_blob/{BLOB['glass.css']}">
</head>
<body>
<x-dc>
<helmet>
{FONTS}
<style>
{BASE_CSS}
{CSS}
</style>
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
class Component extends DCLogic {{
renderVals() {{
return {{}};
}}
}}
</script>
</body>
</html>
'''
    open(os.path.join(proj, name + '.dc.html'), 'w').write(html)

boards, order = {}, []
x = 0
for row, dev in enumerate(('Phone', 'Tablet')):
    x = 0
    y = 0 if row == 0 else 844 + 120 + 120
    for kind in ('Title', 'Games', 'Menu', 'Reviews'):
        n = f'{kind}{dev}'
        w, h = PHONE if dev == 'Phone' else TABLET
        boards[n + '.dc.html'] = {'x': x, 'y': y, 'w': w, 'h': h, 'title': TITLES[n]}
        order.append(n + '.dc.html')
        x += w + 80
canvas = {'v': 3, 'createdOnFiles': {'v': 1, 'at': '2026-12-02T18:45:00Z'}, 'title': 'OGM menus: reviews in the hamburger (#1789)',
          'launch': {'view': 'canvas'}, 'pages': [], 'boards': boards, 'order': order, 'notes': {}, 'designSystems': []}
open(os.path.join(proj, 'canvas.json'), 'w').write(json.dumps(canvas, indent=1))

# Export: standalone HTML
for name, w, h, body in build('export'):
    body = body.replace('.dc.html', '.html')
    html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{TITLES[name]}</title>
<link rel="stylesheet" href="../ogm-glass/glass.css">
{FONTS}
<style>
{BASE_CSS}
{CSS}
</style>
</head>
<body>
{body}
</body>
</html>
'''
    open(os.path.join(out, name + '.html'), 'w').write(html)
print('ok', len(canvas_frames))
