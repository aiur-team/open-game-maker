// Serves the page and writes what it reports to results/<id>.<mid|done>.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
mkdirSync('results', { recursive: true });
createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (part) => (body += part));
    req.on('end', () => {
      const name = `${url.searchParams.get('id').replace(/[^\w.-]/g, '_')}${url.pathname.replace('/', '.')}.json`;
      writeFileSync(`results/${name}`, body);
      console.log(name, body);
      res.end();
    });
  } else {
    res.setHeader('content-type', 'text/html');
    res.setHeader('cache-control', 'no-store');
    res.end(readFileSync(url.pathname === '/ticket.html' ? 'ticket.html' : 'page.html'));
  }
}).listen(3663, '127.0.0.1');
