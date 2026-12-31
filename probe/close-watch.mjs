/* close-watch.mjs <log> <dump dir>: follows a pw:browser log; a close still open after 3 s gets a process dump. */
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { createInterface } from 'node:readline';
const [log, out] = process.argv.slice(2);
const read = (f) => {
  try {
    return readFileSync(f, 'utf8').trim();
  } catch (e) {
    return e.code;
  }
};
const sh = (c) => {
  try {
    return execFileSync('bash', ['-c', c], { encoding: 'utf8', timeout: 25_000, maxBuffer: 3e7 });
  } catch (e) {
    return `${e.stdout ?? ''}${e.message}`;
  }
};
const fds = (pid) => {
  try {
    return readdirSync(`/proc/${pid}/fd`).map((n) => {
      try {
        return [n, readlinkSync(`/proc/${pid}/fd/${n}`)];
      } catch {
        return [n, '?'];
      }
    });
  } catch {
    return [];
  }
};
function dump(pid, why) {
  const file = `${out}/hang-${pid}-${Date.now()}.txt`;
  const put = (s) => appendFileSync(file, `${s}\n`);
  put(`${new Date().toISOString()} ${why}`);
  const pids = readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  const info = pids.map((p) => {
    const st = read(`/proc/${p}/stat`).split(') ').pop().split(' ');
    return {
      p,
      state: st[0],
      ppid: st[1],
      pgrp: st[2],
      cmd: read(`/proc/${p}/cmdline`).replaceAll('\0', ' ').slice(0, 160) || read(`/proc/${p}/comm`),
    };
  });
  const root = new Set([String(pid)]);
  for (let grew = true; grew;) {
    grew = false;
    for (const i of info)
      if (!root.has(i.p) && (root.has(i.ppid) || i.pgrp === String(pid))) {
        root.add(i.p);
        grew = true;
      }
  }
  /* node's ends of the browser's output: whoever else has them open keeps the close waiting */
  const pipes = stdio.get(String(pid)) ?? new Set();
  const holders = info.filter((i) => fds(i.p).some(([, l]) => pipes.has(l)));
  put(`stdio of ${pid}: ${[...pipes]}`);
  put(`holders:\n${holders.map((i) => `  ${i.p} ${i.state} pp=${i.ppid} pg=${i.pgrp} ${i.cmd}`).join('\n')}`);
  const mine = info.filter((i) => root.has(i.p) || holders.includes(i));
  for (const i of mine)
    put(
      `== ${i.p} ${i.state} pp=${i.ppid} pg=${i.pgrp} wchan=${read(`/proc/${i.p}/wchan`)} ${i.cmd}\n${sh(`for t in /proc/${i.p}/task/*; do echo "$(cat $t/comm) $(cut -d')' -f2 $t/stat | cut -c2) $(cat $t/wchan)"; done | sort | uniq -c`)}`,
    );
  put(sh('uptime; free -m; ps -eo pid,ppid,pgid,stat,etimes,pcpu,args --sort=-pcpu | cut -c1-170 | head -60'));
  for (const i of mine.filter((i) => /WebKit|WPE|MiniBrowser|gst/.test(i.cmd) && !/^\/bin\/(ba)?sh/.test(i.cmd)))
    put(
      `== gdb ${i.p} ${i.cmd}\n${sh(`sudo timeout 20 gdb -p ${i.p} -batch -nx -ex 'set pagination off' -ex 'thread apply all bt 40' 2>&1 | grep -v '^\\[New LWP\\|^warning' | head -400`)}`,
    );
  put(`${new Date().toISOString()} dump done; still open: ${open.has(pid)}`);
}
const open = new Map();
const stdio = new Map();
const tail = spawn('tail', ['-n', '+1', '-F', log], { stdio: ['ignore', 'pipe', 'ignore'] });
createInterface({ input: tail.stdout }).on('line', (line) => {
  const born = /pw:browser <launched> pid=(\d+)/.exec(line);
  if (born)
    stdio.set(
      born[1],
      new Set(
        fds(born[1])
          .filter(([n]) => n === '1' || n === '2')
          .map(([, l]) => l),
      ),
    );
  const m = /^(\S+Z) pw:browser \[pid=(\d+)\] <(gracefully close start|process did exit|forcefully close|kill)/.exec(
    line,
  );
  if (!m) return;
  if (m[3].startsWith('grace')) open.set(m[2], { at: Date.parse(m[1]) });
  else if (m[3].startsWith('process did')) {
    const o = open.get(m[2]);
    if (o) {
      appendFileSync(`${out}/closes.txt`, `${Date.parse(m[1]) - o.at}\n`);
      open.delete(m[2]);
    }
  }
});
setInterval(() => {
  for (const [pid, o] of open)
    for (const s of [3, 12])
      if (!o[s] && Date.now() - o.at > s * 1000) {
        o[s] = true;
        dump(pid, `close of ${pid} still open after ${s} s`);
      }
}, 250);
