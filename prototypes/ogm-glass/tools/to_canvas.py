"""Turn exported boards made outside the canvas ("ahead of canvas") back into Claude Design .dc.html files, the inverse
of convert.py, so they can be carried to the canvas (core #1663).
usage: to_canvas.py <prototype dir> <out project dir> <board.html>...
Each board needs its entry (size, page, title) in the prototype dir's canvas.json first.
Images: OGM's own art and pack art already on the canvas become their /_blob/ ids (BLOBS in convert.py); any other
assets-local image becomes local/<name>, which the caller uploads as a project file and convert.py maps back.
Prints the local/ image names the boards need."""
import ast, json, os, re, sys

src, out, boards = sys.argv[1], sys.argv[2], sys.argv[3:]
tree = ast.parse(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'convert.py')).read())
blobs = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign) and getattr(n.targets[0], 'id', None) == 'BLOBS')
by_name = {v[0]: k for k, v in blobs.items()}
LOCAL = '../../assets-local/review/design-ogm-glass/img/'
canvas = json.load(open(os.path.join(src, 'canvas.json')))
os.makedirs(out, exist_ok=True)
local = set()


def img(m):
    attr, path = m.group(1), m.group(2)
    name = path.rsplit('/', 1)[1]
    if name in by_name:
        return f'{attr}"/_blob/{by_name[name]}"'
    assert path.startswith(LOCAL), path
    local.add(name)
    return f'{attr}"local/{name}"'


for board in boards:
    html = open(os.path.join(src, board)).read()
    head = re.search(r'<head>(.*?)</head>', html, re.S).group(1)
    body = re.search(r'<body>(.*?)</body>', html, re.S).group(1)
    title = re.search(r'<title>(.*?)</title>', head, re.S).group(1)
    sheets = re.findall(r'<link rel="stylesheet" href="\./[\w-]+\.css">', head)
    rest = head
    for x in sheets + [f'<title>{title}</title>']:
        rest = rest.replace(x, '')
    rest = re.sub(r'<meta charset="utf-8">', '', rest).strip()
    body = body.replace('<script src="fallback.js"></script>', '')
    assert '<script' not in body, (board, 'page scripts do not run on the canvas')
    body = re.sub(r'href="([A-Za-z0-9]+)\.html"', r'href="\1.dc.html"', body)
    body = re.sub(r'(src=)"((?:\.\./\.\./assets-local/review/design-ogm-glass/img|img)/[\w.-]+)"', img, body)
    url = re.compile(r'(url\()["\']?((?:\.\./\.\./assets-local/review/design-ogm-glass/img|img)/[\w.-]+)["\']?(?=\))')
    rest, body = (url.sub(lambda m: img(m).replace('url("', 'url(').rstrip('"'), x) for x in (rest, body))
    assert 'assets-local' not in rest + body, (board, 'an image path was not mapped')
    size = canvas['boards'][board.replace('.html', '.dc.html')]
    doc = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
           f'<title>{title}</title>\n<script src="./support.js"></script>\n' + '\n'.join(sheets) + '\n</head>\n<body>\n<x-dc>\n'
           f'<helmet>\n{rest}\n</helmet>\n{body.strip()}\n</x-dc>\n'
           '<script type="text/x-dc" data-dc-script data-props=\'{"$preview":{"width":' + str(size['w']) + ',"height":' + str(size['h']) + '}}\'>\n'
           'class Component extends DCLogic {\nrenderVals() { return {}; }\n}\n</script>\n</body>\n</html>\n')
    open(os.path.join(out, board.replace('.html', '.dc.html')), 'w').write(doc)
print(json.dumps(sorted(local)))
