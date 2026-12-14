"""Generate the Tasks list artboards (core #1914): ReviewsList, ReviewsListSwipe, ReviewsListUndo, ReviewsListDesktop.
usage: python3 tools/reviews-list.py prototypes/ogm-glass"""
import html, os, sys

OUT = sys.argv[1]
IMG = '../../assets-local/review/design-ogm-glass/img/'
GM = 'img/gm.webp'

def svg(d, size=18, sw=2.2, extra=''):
    return (f'<svg viewBox="0 0 24 24" width="{size}" height="{size}" fill="none" stroke="currentColor" stroke-width="{sw}" '
            f'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{extra}<path d="{d}"></path></svg>')

BACK = svg('M15 5l-7 7 7 7', 20)
X = svg('M6 6l12 12M18 6 6 18', 18)
XBIG = svg('M6 6l12 12M18 6 6 18', 22, 2.4)
CLOCK = svg('M12 7.5v4.8l3 1.8', 13, 2.4, '<circle cx="12" cy="12" r="8.5"></circle>')
MIC = svg('M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21', 18, 2, '<rect x="9" y="3" width="6" height="11" rx="3"></rect>')
ASK = svg('M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 18, 2)
PLAY = '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"></path></svg>'
UNDO = svg('M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11', 18, 2.2)
CHAT = ASK
CHECK = svg('M5 12.5l4.5 4.5L19 7.5', 14, 3)

# (game, ticket, round label, question, wait, thumb, kind) kind: img | clip | fb-ask | fb-voice
GAMES = [
    ('Blobs VS Blocks', 4, [
        [('1286', 'Round 2', 'Where should the character stand beside the board, and does the stump placement look right next to it?', '3h', 'blobs.jpg', 'clip'),
         ('1286', 'Round 1', 'Does the character feel the right size next to the board?', '1d', 'blobs.jpg', 'img')],
        [('1369', 'Round 1', 'Does the battle HUD read at a glance?', '5h', 'play-bg.jpg', 'img')],
        [('voice', '4 questions', 'Quick voice chat', '40m', 'blobs.jpg', 'fb-voice')],
    ]),
    ('Dusk Helm', 2, [
        [('41', 'Round 4', 'Glossier orbs or flatter orbs for the UI kit?', '2d', 'thumb-16.jpg', 'img')],
        [('40', 'Pick 1 of 2', 'Which way should the forest road bend?', '2d', 'dusk.jpg', 'fb-ask')],
    ]),
    ('Goblin Cellar', 1, [
        [('1189', 'Round 1', 'Do the scoreboard initials feel quick to enter?', '25m', 'list-goblin-thumb.png', 'img')],
    ]),
    ('Open Game Maker', 1, [
        [('1789', 'Prototype', 'Do reviews belong in the menu?', '1d', None, 'gm')],
    ]),
]

def thumb(src, kind):
    if kind == 'gm':
        return f'<span class="th"><img src="{GM}" alt=""></span>'
    if kind.startswith('fb'):
        icon = MIC if kind == 'fb-voice' else ASK
        return f'<span class="th fb"><img src="{IMG}{src}" alt=""><span class="ic"><span>{icon}</span></span></span>'
    k = f'<span class="k">{PLAY}</span>' if kind == 'clip' else ''
    return f'<span class="th"><img src="{IMG}{src}" alt="">{k}</span>'

def card(game, c, sel=False):
    ticket, rnd, q, wait, src, kind = c
    who = 'voice chat' if ticket == 'voice' else f'ticket {ticket}'
    label = f'{q} {game}, {rnd}, {who}, waiting {wait}'
    return (f'<article class="rc{" sel" if sel else ""}">'
            f'<button class="rc-open" type="button" aria-label="{html.escape(label)}">{thumb(src, kind)}'
            f'<span class="tx"><span class="q">{html.escape(q)}</span>'
            f'<span class="meta"><span class="age">{CLOCK}{wait}</span><span class="s">{html.escape(rnd)}</span></span></span></button>'
            f'<button class="rx" type="button" aria-label="Dismiss: {html.escape(q)}">{X}</button></article>')

def group(game, count, stacks, swipe=None, hide=(), sel=None):
    out = [f'<div class="sec" aria-label="{html.escape(game)}"><div class="cap">{html.escape(game)} <span class="cnt">{count}</span></div>']
    for stack in stacks:
        cards = []
        for c in stack:
            if c[2] in hide:
                continue
            h = card(game, c, sel == c[2])
            if swipe == c[2]:
                h = f'<div class="sw"><span class="well-x" aria-hidden="true"><span>{XBIG}</span></span>{h}</div>'
            cards.append(h)
        if not cards:
            continue
        out.append(f'<div class="stk">{"".join(cards)}</div>' if len(cards) > 1 else cards[0])
    out.append('</div>')
    return ''.join(out)

def head(title):
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<link rel="stylesheet" href="./glass.css">
<link rel="stylesheet" href="./reviews-list.css">
<link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&amp;family=Nunito:wght@600;700;800&amp;display=swap" rel="stylesheet">
</head>
<body>
'''

TAIL = '<script src="fallback.js"></script>\n</body>\n</html>\n'

def top(total, wide=False):
    style = ' style="height:90px;padding:20px 32px 0 32px"' if wide else ''
    return (f'<div class="top"{style}><a class="orb" href="#" aria-label="Back to menu">{BACK}</a>'
            f'<div class="sp rl-head"><h1 class="h2">Tasks</h1><span class="cnt you" aria-label="{total} open">{total}</span></div>'
            f'<span style="width:48px;flex:none"></span></div>')

def phone(name, title, total, swipe=None, hide=(), toast=None):
    body = [head(title), '<div class="g phone"><div class="glows" aria-hidden="true"><i></i><i></i><i></i><i></i></div>', top(total), '<div class="rl">']
    body += [group(g, n - sum(1 for s in st for c in s if c[2] in hide), st, swipe, hide) for g, n, st in GAMES]
    body.append('</div>')
    if toast:
        q, src = toast
        body.append(f'<div class="toast pane strong" role="status"><span class="th"><img src="{IMG}{src}" alt=""></span>'
                    f'<span class="t">Dismissed</span><button class="undo" type="button" aria-label="Undo dismiss: {html.escape(q)}">{UNDO}Undo</button>'
                    f'<span class="left" aria-hidden="true"><b></b></span></div>')
    body.append('</div>\n' + TAIL)
    open(os.path.join(OUT, name), 'w').write(''.join(body))

phone('ReviewsList.html', 'Tasks list: one card per round, wait pill, dismiss', 8)
phone('ReviewsListSwipe.html', 'Tasks list: swiping a card away', 8, swipe='Glossier orbs or flatter orbs for the UI kit?')
phone('ReviewsListUndo.html', 'Tasks list: dismissed, with undo', 7, hide=('Glossier orbs or flatter orbs for the UI kit?',),
      toast=('Glossier orbs or flatter orbs for the UI kit?', 'thumb-16.jpg'))

# desktop 1440x900: list left, the opened review right (the sheet #1915/#1916 change, unchanged here)
SEL = 'Glossier orbs or flatter orbs for the UI kit?'
d = [head('Tasks list · desktop'), '<div class="g wide" style="width:1440px;height:900px"><div class="glows" aria-hidden="true"><i></i><i></i><i></i><i></i></div>', top(8, True), '<div class="rl">']
d += [group(g, n, st, sel=SEL) for g, n, st in GAMES]
d.append('</div>')
d.append(f'''<div class="pane" style="position:absolute;left:576px;right:32px;top:96px;bottom:32px;display:flex;flex-direction:column;gap:16px;padding:20px"><div style="display:flex;align-items:center;gap:10px"><div style="flex:1"><div class="h3">Dusk Helm</div><div class="sub" style="font-size:13px">Round 4</div></div><a class="orb sm" href="TicketChat.html" aria-label="Open conversation">{CHAT}</a></div><h2 class="h2" style="text-align:center">{SEL}</h2><div style="flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:14px"><button class="choice" type="button" aria-pressed="false" aria-label="A, glossier orbs"><img src="{IMG}land-bg.jpg" alt=""><span class="k">A</span></button><button class="choice" type="button" aria-pressed="true" aria-label="B, flatter orbs"><img src="{IMG}land-bg.jpg" alt="" style="filter:brightness(.85) saturate(.9)"><span class="k">B</span></button></div><div style="display:flex;gap:10px;align-items:flex-end"><div class="composer pane" style="flex:1"><span class="in">Add a note</span><label class="check"><input type="checkbox"><span class="box" aria-hidden="true">{CHECK}</span>Re-review</label><button class="orb sm" type="button" aria-label="Dictate">{MIC}</button></div><button class="btn ghost" type="button" style="width:120px">Skip</button><button class="btn warn" type="button" style="width:180px">Send B</button></div></div>''')
d.append('</div>\n' + TAIL)
open(os.path.join(OUT, 'ReviewsListDesktop.html'), 'w').write(''.join(d))
print('ok')
