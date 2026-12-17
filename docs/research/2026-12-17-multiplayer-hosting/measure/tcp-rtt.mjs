// Median TCP connect time (about one network round trip) to each host. usage: node tcp-rtt.mjs host[:port] ...
import net from 'node:net';
for (const target of process.argv.slice(2)) {
  const [host, port = '443'] = target.split(':'); const xs = [];
  for (let i = 0; i < 7; i++) xs.push(await new Promise((res) => { const t = performance.now();
    const s = net.connect(Number(port), host, () => { res(performance.now() - t); s.destroy(); });
    s.setTimeout(5000, () => { s.destroy(); res(NaN); }); s.on('error', () => res(NaN)); }));
  xs.sort((a, b) => a - b); console.log(`${target}\tmin ${xs[0].toFixed(1)}\tp50 ${xs[3].toFixed(1)}`);
}
