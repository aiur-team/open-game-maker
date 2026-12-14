"""Generate the OGM Glass design pass 2 artboards (core #1663): one request's workflow progress, its visual updates with
capture times, the ticket chat with a review embedded, and the three review scopes on Tasks (this conversation, one
game, all games by section). Every board carries the one menu orb with its progress ring.
usage: python3 tools/pass2.py prototypes/ogm-glass"""
import html, os, runpy, sys, tempfile

OUT = sys.argv[1]
# the review cards are the Tasks list's cards (#1914): reuse its builders, writing its own boards to a scratch folder
with tempfile.TemporaryDirectory() as scratch:
    argv, sys.argv = sys.argv, ['reviews-list.py', scratch]
    rl = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'reviews-list.py'))
    sys.argv = argv

svg, card, IMG, BACK, CLOCK = rl['svg'], rl['card'], rl['IMG'], rl['BACK'], rl['CLOCK']
GLOWS = '<div class="glows" aria-hidden="true"><i></i><i></i><i></i><i></i></div>'
CHECK = svg('M5 12.5l4.5 4.5L19 7.5', 16, 2.6)
EYE = svg('M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 18, 2, '<circle cx="12" cy="12" r="3"></circle>')
SPARK = svg('M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18', 18, 2)
PLAYI = svg('M8 5.5v13l10.5-6.5z', 18, 2)
BUILD = svg('M4 20h16M6 20V10l6-5 6 5v10M10 20v-5h4v5', 18, 2)
TEST = svg('M5 12.5l4.5 4.5L19 7.5', 18, 2.4)
PLUS = svg('M12 5v14M5 12h14', 18)
MIC = svg('M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21', 18, 2, '<rect x="9" y="3" width="6" height="11" rx="3"></rect>')
LIVE = svg('M4 12h1M8 8v8M12 5v14M16 8v8M20 12h-1', 18, 2.4)
CAM = svg('M4 8h3l2-3h6l2 3h3v11H4z', 13, 2.2, '<circle cx="12" cy="13" r="3.5"></circle>')
WAIT = svg('M12 7.5v4.8l3 1.8', 14, 2.4, '<circle cx="12" cy="12" r="8.5"></circle>')


def menu_orb(pct=55, need=1, working=3):
    return (f'<a class="orb" href="EditMenu.html" aria-label="Menu, {need} needs you, {working} agents working at {pct} percent" style="color:#f2ead6">'
            f'<span class="ring" aria-hidden="true" style="inset:-5px;background:conic-gradient(#d795e4 0 {pct}%,rgba(215,149,228,.18) {pct}% 100%);'
            '-webkit-mask:radial-gradient(closest-side,transparent calc(100% - 4px),#000 calc(100% - 3px));'
            'mask:radial-gradient(closest-side,transparent calc(100% - 4px),#000 calc(100% - 3px))"></span>'
            '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">'
            f'<path d="M4 7h16M4 12h16M4 17h16"></path></svg><span class="dot">{need}</span></a>')


def top(title, back='Activity.html', extra=''):
    return (f'<div class="top"><a class="orb" href="{back}" aria-label="Back">{BACK}</a>'
            f'<div class="sp p2-head"><h1 class="h2">{html.escape(title)}</h1>{extra}</div>{menu_orb()}</div>')


def page(name, title, body, css=('reviews-list.css',)):
    links = ''.join(f'<link rel="stylesheet" href="./{c}">\n' for c in ('glass.css', *css, 'pass2.css'))
    doc = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
{links}<link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&amp;family=Nunito:wght@600;700;800&amp;display=swap" rel="stylesheet">
</head>
<body>
<div class="g phone">{GLOWS}{body}</div>
<script src="fallback.js"></script>
</body>
</html>
'''
    open(os.path.join(OUT, name), 'w').write(doc)


# --- one request: stages, review gates, parallel lanes -------------------------------------------------------------
STAGES = [('Mock', SPARK, 'done', 'done'), ('Prototype', PLAYI, 'done', 'done'), ('Build', BUILD, 'now', 'next'),
          ('Check', TEST, 'todo', None)]


def track():
    gates, steps = [], []
    for name, icon, state, gate in STAGES:
        if gate == 'done':
            gates.append(f'<span class="gate ok" aria-label="{name} review approved">{CHECK}</span>')
        elif gate == 'next':
            gates.append(f'<span class="gate you" aria-label="{name} review next">{EYE}</span>')
        else:
            gates.append('<span class="gate none" aria-hidden="true"></span>')
        steps.append(f'<span class="st {state}"><span class="o">{CHECK if state == "done" else icon}</span><span class="l">{name}</span></span>')
    return ('<div class="track" role="list" aria-label="Stages">'
            f'<div class="gates">{"".join(gates)}</div><div class="steps"><i class="rail" aria-hidden="true"><b style="width:58%"></b></i>{"".join(steps)}</div></div>')


LANES = [('Road layout', 'work', 'Working', 72, ''), ('Tree clusters', 'work', 'Working', 40, ''),
         ('Camp props', 'wait', 'Waits on Road layout', 0, ' dash')]
lanes = ''.join(
    f'<div class="lane well"><div class="lh"><b>{n}</b><span class="pill {k}">{s}</span></div>'
    f'<div class="bar thin{d}"><b style="width:{p}%"></b></div></div>' for n, k, s, p, d in LANES)
page('WorkflowProgress.html', 'Workflow progress: one request, its stages, lanes and review gates',
     top('Forest road') +
     '<div class="p2-body">'
     '<div class="pane req"><div class="ask">Make the road bend wider near the camp</div>'
     '<div class="pr"><div class="bar"><b style="width:55%"></b></div><span class="num">55%</span></div>'
     f'<div class="eta">{WAIT}About 2 h</div></div>'
     f'<div class="pane stg">{track()}</div>'
     '<div class="sec"><div class="cap">Working now <span class="cnt">3</span></div>' + lanes + '</div>'
     f'<a class="pane tint gatecard" href="TasksScopeChat.html" style="--k:var(--orange)"><span class="orb sm you">{EYE}</span>'
     '<span class="grow"><b class="h3">Round 3</b><span class="s">After Build · about 40 min</span></span></a>'
     '</div>')

# --- visual updates, newest first, each with its capture time ---------------------------------------------------------
SHOTS = [('play-bg.jpg', '14:02', '3 min ago', 'Tree clusters', 'big'), ('land-bg.jpg', '13:41', '24 min ago', 'Road layout', ''),
         ('thumb-41.jpg', '13:10', '55 min ago', 'Road layout', ''), ('dusk.jpg', '12:36', '1 h ago', 'Prototype', '')]
shots = []
for src, t, ago, lane, size in SHOTS:
    shots.append(f'<figure class="vu {size}"><img src="{IMG}{src}" alt="{lane}, captured {t}">'
                 f'<figcaption><span class="age">{CAM}{t}</span><span class="ago">{ago}</span><span class="ln">{lane}</span></figcaption></figure>')
page('VisualUpdates.html', 'Visual updates: stills of one request, newest first, with capture time',
     top('Forest road') +
     '<div class="p2-body">'
     '<div class="seg" role="group" aria-label="Show"><button aria-pressed="true">This request</button><button aria-pressed="false">Dusk Helm</button></div>'
     f'{shots[0]}<div class="vu-grid">{"".join(shots[1:])}</div>'
     '</div>')

# --- ticket chat with the review embedded --------------------------------------------------------------------------
page('ChatReviews.html', 'Chat with an embedded review: the round opens in the conversation',
     top('Forest road', back='WorkflowProgress.html') +
     '<section class="xc p2-chat" aria-label="Forest road chat"><div class="thread" role="log">'
     '<div class="msg me">Make the bend wider near the camp</div>'
     f'<div class="step">{CHECK}Searched 2,117 map layouts for forest roads</div>'
     f'<div class="step">{CHECK}Built two bends from the approved forest set</div>'
     '<div class="rv pane strong"><div class="rv-hd"><span class="pill you">Round 3</span><b>Which bend reads better?</b></div>'
     f'<div class="rv-ab"><button class="choice" aria-pressed="false"><img src="{IMG}thumb-41.jpg" alt=""><span class="k">A</span></button>'
     f'<button class="choice" aria-pressed="true"><img src="{IMG}land-bg.jpg" alt=""><span class="k">B</span></button></div>'
     f'<div class="rv-ft"><span class="in">Add a note</span><button class="orb sm" type="button" aria-label="Dictate a note">{MIC}</button>'
     '<button class="btn warn sm" type="button">Send B</button></div></div>'
     '</div>'
     f'<div class="composer pane"><button class="orb sm" type="button" aria-label="Attach">{PLUS}</button><span class="in">Message the agent</span>'
     f'<button class="orb sm" type="button" aria-label="Dictate">{MIC}</button><a class="orb sm talk" href="VoiceLive.html" aria-label="Talk live">{LIVE}</a></div>'
     '</section>', css=('reviews-list.css', 'tasks.css'))

# --- the three review scopes --------------------------------------------------------------------------------------
SCOPES = [('TasksScopeChat.html', 'This chat'), ('TasksScopeGame.html', 'Dusk Helm'), ('TasksScopeAll.html', 'All games')]


def scope_seg(sel):
    return ('<div class="seg scope" role="group" aria-label="Reviews for">' +
            ''.join(f'<a href="{f}" class="sb" aria-pressed="{str(lbl == sel).lower()}">{lbl}</a>' for f, lbl in SCOPES) + '</div>')


def past(label, verdict, src, when):
    return (f'<div class="past well"><span class="th"><img src="{IMG}{src}" alt=""></span>'
            f'<span class="tx"><b>{label}</b><span class="meta"><span class="pill done">{verdict}</span><span class="s">{when}</span></span></span></div>')


def scope(name, sel, title, body, count):
    page(name, title, top('Tasks', back='TasksMenu.html', extra=f'<span class="cnt you" aria-label="{count} open">{count}</span>') +
         f'<div class="p2-body">{scope_seg(sel)}{body}</div>')


DH = 'Dusk Helm'
scope('TasksScopeChat.html', 'This chat', 'Reviews of one conversation: the open round and the rounds before it',
      '<div class="sec"><div class="cap">Forest road</div>'
      + card(DH, ('40', 'Round 3', 'Which bend reads better?', '5m', 'land-bg.jpg', 'img'), sel=True)
      + '</div><div class="sec"><div class="cap">Earlier rounds <span class="cnt">2</span></div>'
      + past('Which way should the road bend?', 'Picked B', 'dusk.jpg', 'Round 2 · 2d')
      + past('Road through the forest', 'Approved', 'thumb-41.jpg', 'Round 1 · 3d') + '</div>', 1)

scope('TasksScopeGame.html', 'Dusk Helm', 'Reviews of one game, by part of the game',
      '<div class="sec"><div class="cap">World <span class="cnt">2</span></div>'
      + card(DH, ('40', 'Round 3', 'Which bend reads better?', '5m', 'land-bg.jpg', 'img'))
      + card(DH, ('16', 'Round 1', 'Is the village square busy enough?', '3h', 'thumb-41.jpg', 'img'))
      + '</div><div class="sec"><div class="cap">Characters <span class="cnt">1</span></div>'
      + card(DH, ('22', 'Round 2', 'Does the knight read at a glance?', '1d', 'play-bg.jpg', 'clip'))
      + '</div><div class="sec"><div class="cap">Screens <span class="cnt">1</span></div>'
      + card(DH, ('41', 'Round 4', 'Glossier orbs or flatter orbs for the UI kit?', '2d', 'dusk.jpg', 'fb-ask'))
      + '</div>', 4)


def xcard(game, c):
    """a card with its game named in the meta line (the all-games view groups by section, not by game)"""
    h = card(game, c)
    return h.replace('<span class="meta">', f'<span class="meta"><span class="gm">{html.escape(game)}</span>', 1)


scope('TasksScopeAll.html', 'All games', 'Reviews across games, grouped by section',
      '<div class="sec"><div class="cap">Looks <span class="cnt">3</span></div>'
      + xcard(DH, ('40', 'Round 3', 'Which bend reads better?', '5m', 'land-bg.jpg', 'img'))
      + xcard('Blobs VS Blocks', ('1286', 'Round 2', 'Where should the character stand beside the board?', '3h', 'blobs.jpg', 'clip'))
      + xcard('Goblin Cellar', ('1667', 'Round 1', 'Which dungeon props should we add?', '1h', 'goblin.jpg', 'img'))
      + '</div><div class="sec"><div class="cap">Play <span class="cnt">2</span></div>'
      + xcard('Goblin Cellar', ('1189', 'Round 1', 'Do the scoreboard initials feel quick to enter?', '25m', 'list-goblin-thumb.png', 'img'))
      + xcard('Blobs VS Blocks', ('voice', '4 questions', 'Quick voice chat', '40m', 'blobs.jpg', 'fb-voice'))
      + '</div>', 5)
print('ok')
