// One port for both browsers: Chromium's lines go to 9324, Safari's engine's to 9325 (serve.sh). Whoever listens there
// checks the secret path.
import { createServer } from 'node:http';
import { connect } from 'node:net';

createServer((_request, response) => response.writeHead(404).end())
  .on('upgrade', (request, line, head) => {
    const server = connect(request.headers['x-playwright-browser'] === 'chromium' ? 9324 : 9325, '127.0.0.1');
    const cut = () => (line.destroy(), server.destroy());
    for (const end of [line, server]) end.on('error', cut).on('close', cut);
    const { method, url, httpVersion, rawHeaders } = request;
    const headers = rawHeaders.map((part, i) => part + (i % 2 ? '\r\n' : ': ')).join('');
    server.write(`${method} ${url} HTTP/${httpVersion}\r\n${headers}\r\n`);
    server.write(head);
    line.pipe(server).pipe(line);
  })
  .listen(9323, '127.0.0.1');
