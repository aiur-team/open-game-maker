"""Generate the Tasks artboards (core #2191): game select, menu, Tasks with the admin-only Executor chat folded to one
bar, the chat opened, the non-admin list, landscape and the component preview.
usage: python3 tools/tasks.py prototypes/ogm-glass"""
import os, runpy, sys, tempfile

OUT = sys.argv[1]
# the task cards are the Reviews list's cards (#1914): reuse its builders, writing its own boards to a scratch folder
with tempfile.TemporaryDirectory() as scratch:
    argv, sys.argv = sys.argv, ['reviews-list.py', scratch]
    rl = runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'reviews-list.py'))
    sys.argv = argv

svg, group, GAMES, IMG, BACK = rl['svg'], rl['group'], rl['GAMES'], rl['IMG'], rl['BACK']
TOTAL = 8

UP = svg('M6 15l6-6 6 6', 18)
PLUS = svg('M12 5v14M5 12h14', 18)
MIC = svg('M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21', 18, 2, '<rect x="9" y="3" width="6" height="11" rx="3"></rect>')
LIVE = svg('M4 12h1M8 8v8M12 5v14M16 8v8M20 12h-1', 18, 2.4)
CHECK = svg('M5 12.5l4.5 4.5L19 7.5', 16, 2.4)
CHAT = svg('M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 20, 2)
GLOWS = '<div class="glows" aria-hidden="true"><i></i><i></i><i></i><i></i></div>'


def page(name, title, body, cls='g phone', size=''):
    html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<link rel="stylesheet" href="./glass.css">
<link rel="stylesheet" href="./reviews-list.css">
<link rel="stylesheet" href="./tasks.css">
<link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&amp;family=Nunito:wght@600;700;800&amp;display=swap" rel="stylesheet">
</head>
<body>
<div class="{cls}"{size}>{GLOWS}{body}</div>
<script src="fallback.js"></script>
</body>
</html>
'''
    open(os.path.join(OUT, name + '.html'), 'w').write(html)


def title(count=TOTAL):
    return f'<h1 class="h2">Tasks</h1><span class="cnt you" aria-label="{count} open">{count}</span>'


def top():
    return (f'<div class="top"><a class="orb" href="TasksMenu.html" aria-label="Back to menu">{BACK}</a>'
            f'<div class="sp rl-head">{title()}</div><span class="gap"></span></div>')


def cards():
    return ''.join(group(g, n, st) for g, n, st in GAMES)


def tasks(extra=''):
    return f'<section class="tl {extra}" aria-label="Tasks">{cards()}</section>'


CHAT_HEAD = '<header class="sec-hd"><h2 class="h3">Executor</h2></header>'


THREAD = (
    '<div class="msg me">How is the fleet doing?</div>'
    '<div class="msg a">Five agents working. Two reviews are waiting on you.</div>'
    '<div class="msg me">Put the Goblin Cellar boss first.</div>'
    f'<div class="step">{CHECK}Moved the boss to the front</div>'
    '<div class="msg a">Done. Its first playable should reach you today.</div>'
)
COMPOSER = (
    '<div class="composer pane">'
    f'<button class="orb sm" type="button" aria-label="Attach">{PLUS}</button>'
    '<span class="in">Message the Executor</span>'
    f'<button class="orb sm" type="button" aria-label="Dictate">{MIC}</button>'
    f'<a class="orb sm talk" href="VoiceLive.html" aria-label="Talk live">{LIVE}</a>'
    '</div>'
)


def chat(head, extra=''):
    return (f'<section class="xc pane strong {extra}" aria-label="Executor chat">{head}'
            f'<div class="thread" role="log">{THREAD}</div>{COMPOSER}</section>')


# 1. game select: the menu orb carries the open count (no sound orb, #2155)
def cover(name, img):
    return (f'<a class="cover" href="#" aria-label="{name}"><img src="{IMG}{img}" alt="">'
            f'<div class="shade"></div><div class="meta"><span class="name">{name}</span></div></a>')


MENU_ICON = svg('M4 7h16M4 12h16M4 17h16', 22, 2)
games = (
    '<div class="covers">' + cover('Blobs VS Blocks', 'blobs.jpg') + cover('Dusk Helm', 'dusk.jpg')
    + cover('Goblin Cellar', 'goblin.jpg') + cover('Restorebound', 'land-bg.jpg') + '</div>'
    '<div class="top"><img class="logo" src="img/gm.webp" alt="Open Game Maker"><div class="sp"></div>'
    f'<a class="orb" href="TasksMenu.html" aria-label="Menu, {TOTAL} tasks open">{MENU_ICON}<span class="dot">{TOTAL}</span></a></div>'
)
page('TasksGames', 'Tasks 1: game select', games)


# 2. the menu: Reviews is now Tasks
def place(label, d, extra='', color='currentColor', href='#'):
    icon = svg(d, 20, 2, extra).replace('stroke="currentColor"', f'stroke="{color}"')
    return f'<a class="row place" href="{href}">{icon}<span class="t grow">{label}</span></a>'


places = (
    place('Activity', 'M3 12h4l3-7 4 14 3-7h4', color='#d795e4')
    + place('Catalogue', 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z')
    + place('Ask', 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z')
    + place('Report a bug', 'M12 11v9M7 13H3M21 13h-4M7 18l-3 2M17 18l3 2M9.5 8a2.5 2.5 0 0 1 5 0',
            '<rect x="7" y="8" width="10" height="12" rx="5"></rect>', '#ff9b8f')
    + place('Settings', 'M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1',
            '<circle cx="12" cy="12" r="3"></circle>')
    + place('Admin', 'M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z')
    + place('Sign out', 'M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l-4 4 4 4M6 12h10')
)
TASKS_ICON = svg('M8 3.5h10.5A2.5 2.5 0 0 1 21 6v11M6.5 14l2.5 2.5 4-5', 24, 2, '<rect x="3" y="7" width="13" height="14" rx="2.5"></rect>')
menu = (
    games + '<div class="scrim"></div><div class="sheet pane strong menu" role="dialog" aria-label="Menu">'
    '<div class="menu-hd"><a class="res" href="#" aria-label="Minerals 62 percent, Gas 40 percent">'
    '<img src="img/minerals.svg" alt="">62<span class="sep"></span><svg viewBox="0 0 24 24" aria-hidden="true">'
    '<path d="M4 18.5 6.2 11l4-2.6 4.6 1.2 3.4 3.6.8 5.3-3.8 1.7H7.6z" fill="#46c46a"></path></svg>40</a>'
    f'<a class="orb" href="TasksGames.html" aria-label="Close menu">{svg("M6 6l12 12M18 6 6 18", 20)}</a></div>'
    f'<div class="menu-body"><a class="row tk" href="Tasks.html" aria-label="Tasks, {TOTAL} open"><span class="ic">{TASKS_ICON}</span>'
    f'<span class="t grow">Tasks</span><span class="n">{TOTAL}</span>{svg("M9 5l7 7-7 7", 20)}</a>'
    f'<div class="places">{places}</div></div></div>'
)
page('TasksMenu', 'Tasks 2: menu, Reviews renamed Tasks', menu)

# 3. admin: the list, with the chat folded to one bar under it (Kevin's pick, layout E)
FOLD = (f'<a class="xc pane strong fold" href="TasksChat.html" aria-label="Open the Executor chat">'
        f'<span class="orb sm talk">{CHAT}</span><span class="grow"><b class="h3">Executor</b>'
        f'<span class="last">Done. Its first playable should reach you today.</span></span>{UP}</a>')
page('Tasks', 'Tasks 3: admin, list and folded Executor chat', top() + tasks('fold') + FOLD)
page('TasksChat', 'Tasks 4: admin, Executor chat open',
     f'<div class="top"><a class="orb" href="Tasks.html" aria-label="Back to tasks">{BACK}</a>'
     '<div class="sp rl-head"><h1 class="h2">Executor</h1></div><span class="gap"></span></div>' + chat('', 'full'))
page('TasksPlayer', 'Tasks 5: not an admin, list only', top() + tasks())

page('TasksLandscape', 'Tasks: admin, phone landscape',
     top() + tasks('left') + chat(CHAT_HEAD, 'right'),
     cls='g land', size=' style="width:844px;height:390px"')

page('TasksKit', 'Tasks components',
     f'<div class="kit"><span class="cap">Executor bar</span>{FOLD.replace("xc pane strong fold", "xc pane strong fold static")}'
     '<span class="cap">Executor chat</span>' + chat(CHAT_HEAD, 'static tall') + '</div>')
print('ok')
