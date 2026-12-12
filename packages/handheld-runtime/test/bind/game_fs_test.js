const { fs, sys } = ogm;
const root = sys.env('OGM_ROOT');
const app = sys.env('OGM_APP');
const run = sys.env('OGM_RUN');

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function expectDenied(operation, message) {
  try {
    operation();
  } catch (error) {
    check(error instanceof RangeError, message);
    return;
  }
  throw new Error(message);
}

check(fs.readText(`${root}/data/profiles.json`) === '[]', 'read profiles');
check(fs.readText(`${root}/runtime/0.4.0/etc/profile.json`) === '{}', 'read pad profile');
check(fs.readText(`${run}/session.json`) === '{}', 'read selected game session');
check(fs.readText(`${run}/clock-source`) === 'http-date', 'read clock source');
const gameData = `${root}/data/g_01JF0000000000000000000000`;
fs.mkdirp(`${gameData}/saves/prf_01JF0000000000000000000000`);
const save = `${gameData}/saves/prf_01JF0000000000000000000000/auto.json`;
fs.writeAtomic(save, '{}', { backup: true });
fs.append(`${gameData}/scores.jsonl`, '{}\n');
fs.writeAtomic(`${root}/data/seq`, '16');
fs.writeAtomic(`${root}/data/last-session.json`, '{"ticks":1}');
fs.append(`${run}/faults.log`, 'fixture\n');
check(fs.readText(save) === '{}', 'preserve save access');
check(fs.readText(`${gameData}/scores.jsonl`) === '{}\n', 'preserve score access');
check(fs.readText(`${root}/data/seq`) === '16', 'preserve sequence access');
check(fs.readText(`${run}/faults.log`) === 'fixture\n', 'preserve fault logging');

expectDenied(() => fs.readText(`${root}/data/credential.json`), 'credential access denied');
expectDenied(() => fs.readText(`${root}/data/last-session.json`), 'session statistics are write-only');
expectDenied(() => fs.readText(`${run}/net/auth.hdr`), 'auth header access denied');
expectDenied(() => fs.remove(`${root}/data`, { recursive: true }), 'private data parent protected');
expectDenied(() => fs.rename(save, `${root}/runtime/current`), 'runtime pointer protected');
expectDenied(() => fs.writeAtomic(`${app}/launch.sh`, 'fixture'), 'launcher protected');
expectDenied(() => fs.writeAtomic(`${run}/clock-source`, 'fixture'), 'clock provenance protected');
