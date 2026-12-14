// This process runs inside the QA daemon's private PID, filesystem and network namespaces.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readlinkSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, createConnection } from 'node:net';
import { assertDaemonIsolation } from './daemon-boundary.js';
import { enableLoopback } from './daemon-network.js';

process.umask(0o077);
enableLoopback();
// Fail closed if the actual namespace can see a host-only file, reach the API host listener, or shares host IPC.
const { hostPath, hostPort, hostIpc } = JSON.parse(readFileSync('/work/probe.json', 'utf8')) as {
  hostPath: string;
  hostPort: number;
  hostIpc: string;
};
unlinkSync('/work/probe.json');
if (!hostPath || !Number.isInteger(hostPort) || hostPort <= 0 || hostPort > 65535 || !hostIpc)
  throw new Error('qa_daemon_isolation_probe_invalid');
const hostNetworkBlocked = await new Promise<boolean>((resolve) => {
  const probe = createConnection({ host: '127.0.0.1', port: hostPort });
  const finish = (blocked: boolean) => {
    probe.destroy();
    resolve(blocked);
  };
  probe.setTimeout(1_000, () => finish(true));
  probe.on('error', () => finish(true));
  probe.on('connect', () => finish(false));
});
const isolation = {
  hostFileHidden: !existsSync(hostPath),
  hostNetworkBlocked,
  ipc: readlinkSync('/proc/self/ns/ipc'),
};
assertDaemonIsolation(isolation, hostIpc);
writeFileSync('/output/isolation.tmp', JSON.stringify(isolation));
renameSync('/output/isolation.tmp', '/output/isolation.json');
const git = (args: string[]) => {
  const result = spawnSync('/usr/bin/git', ['-C', '/work/project', ...args], { stdio: 'ignore' });
  if (result.status !== 0) throw new Error('qa_git_setup_failed');
};
git(['init', '-q', '-b', 'main']);
git(['add', 'README.md']);
git(['-c', 'user.name=QA', '-c', 'user.email=qa@example.test', 'commit', '-q', '-m', 'Initial QA fixture']);

const expression =
  'Aiur.CLI.main(["--i-understand-that-this-will-be-running-without-the-usual-guardrails", "--headless", "/work/config.yaml"])';
const secrets = JSON.parse(readFileSync('/work/secrets.json', 'utf8')) as { token: string; supervisor: string };
unlinkSync('/work/secrets.json');
const daemon = spawn('/aiur/bin/aiur', ['eval', expression], {
  stdio: 'inherit',
  env: {
    HOME: '/work/home',
    TMPDIR: '/work',
    PATH: '/work/bin:/usr/bin:/bin',
    LANG: 'C.UTF-8',
    AIUR_BG_STATE_DIR: '/work/state',
    AIUR_INSTANCE_KEY: 'qa-review',
    AIUR_UPGRADE_CHECK_DISABLED: '1',
    ERL_FLAGS: '+S 2:2 +A 2',
    RELEASE_COOKIE: secrets.token,
    AIUR_SUPERVISOR_TOKEN: secrets.supervisor,
  },
});
const bridge = createServer((outside) => {
  const inside = createConnection({ host: '127.0.0.1', port: 42181 });
  outside.on('error', () => inside.destroy());
  inside.on('error', () => outside.destroy());
  outside.pipe(inside).pipe(outside);
});
bridge.listen('/output/daemon.sock');
daemon.on('exit', (code) => {
  bridge.close();
  process.exit(code ?? 1);
});
process.on('SIGTERM', () => daemon.kill('SIGTERM'));
