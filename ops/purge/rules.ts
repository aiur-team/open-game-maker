// Every folder agents create: who owns it, how long it may lie idle, and what is left alone (#4760).
// A folder in the cache that no rule and no tool name covers is reported as NORULE and never deleted.
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** `rebuiltBy` names the program that makes the folder's own files again from the pushed commit it holds. */
export type Rule = { id: string; owner: string; idleDays: number; at: string[]; rebuiltBy?: string };

/** `at` is a path under the home folder; `*` stands for one name. The first rule that matches a folder counts. */
export const RULES: Rule[] = [
  { id: 'image-jobs', owner: 'image mock broker', idleDays: 1, at: ['.cache/mock-codex-*'] },
  {
    id: 'publish-staging',
    owner: 'gm publish',
    idleDays: 2,
    at: ['.local/state/ogm/publish/*'],
    rebuiltBy: 'gm publish --sha <its commit>',
  },
  { id: 'agent-work', owner: 'coordinator agents', idleDays: 7, at: ['.cache/ogm-work/gc/*', '.cache/ogm-work/*'] },
  {
    id: 'lane',
    owner: 'lane agents',
    idleDays: 7,
    at: [
      ...['fix', 'conflicts', 'og-clean', 'ogm-wt', 'merge-lane', 'bakeoff'].map((d) => `.cache/${d}/*`),
      ...['ogm-*', 'og-*', 'og[0-9]*', 'blobs-*', 'loki-*', 'rb-*', 'hs[0-9]*', 'gh-*'].map((d) => `.cache/${d}`),
      ...['*-wt', 'wt-*', 'p0-*', 'p1505', 'hotfix-*', 'design-*'].map((d) => `.cache/${d}`),
    ],
  },
  { id: 'workspace-copies', owner: 'aiur, Executor', idleDays: 14, at: ['.aiur/w/*', '.aiur/workspaces/*'] },
];

/** Containers whose children have their own rule, and folders that hold sources, settings or downloads. */
export const HANDS_OFF = new Set(
  `.cache/ogm-work .cache/ogm-work/gc .cache/ogm-wt .cache/og-clean .cache/merge-lane .cache/conflicts
.cache/ogm-cc3 .cache/ogm-audio .cache/ogm-heap2016 .cache/gh-executor .aiur/w/its-everdred`.split(/\s+/u),
);

/** Caches that programs own and fill again by themselves. */
export const TOOLS = new Set(
  `fontconfig dconf gnome-desktop-thumbnailer gnome-software gstreamer-1.0 ibus matplotlib mesa_shader_cache
mesa_shader_cache_db Microsoft mise mix mozilla ms-playwright node node-gyp opencode pip pnpm puppeteer santa silicon
thumbnails torch huggingface Unity unity3d unityhub evolution folks elixir_make claude-cli-nodejs gdown android-sdk
blender chromium-headless itch-dl epic-login ogm`.split(/\s+/u),
);

const glob = (pattern: string): RegExp =>
  new RegExp(`^${pattern.replace(/[.+^${}()|\\]/gu, '\\$&').replaceAll('*', '[^/]*')}$`, 'u');

export type Folder = { path: string; rel: string; rule?: Rule };
/** A packed build, `<game>-<commit>.tgz`: `gm publish --sha <commit>` packs it again. */
export const PACKED = /^([a-z0-9-]+)-([0-9a-f]{40})\.tgz$/u;

const children = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

/** Folder patterns from the host's settings, for names that do not belong in this repository. */
export const extra = (at: string[]): Rule[] =>
  at.length ? [{ id: 'host', owner: "the host's settings", idleDays: 7, at }] : [];

/** Every folder a rule names, then every other folder of the cache without a rule. Links are never followed. */
export function folders(home: string, rules = RULES): Folder[] {
  const parents = new Set(['.cache', ...rules.flatMap((r) => r.at.map((a) => a.slice(0, a.lastIndexOf('/'))))]);
  const out: Folder[] = [];
  for (const parent of parents)
    for (const name of children(join(home, parent))) {
      const rel = `${parent}/${name}`;
      const rule = rules.find((r) => r.at.some((a) => glob(a).test(rel)));
      const s = lstatSync(join(home, rel));
      // A folder whose children have a rule is judged child by child.
      if (
        parents.has(rel) ||
        HANDS_OFF.has(rel) ||
        !(s.isDirectory() || (s.isFile() && rule?.rebuiltBy && PACKED.test(name)))
      )
        continue;
      if (rule) out.push({ path: join(home, rel), rel, rule });
      else if (parent === '.cache' && !TOOLS.has(name)) out.push({ path: join(home, rel), rel });
    }
  return out;
}
