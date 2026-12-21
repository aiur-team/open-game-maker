import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { cachedReviewReads } from './github-review-reads.ts';
import { hostPlayCheck } from './host-play-check.ts';
import type { PlayGateConfig } from './play-gate.ts';
import { auditOgmReviews, type OgmReviewPublication } from './ogm-review-audit.ts';
import { discoverReviewCards, type DiscoveryConfig } from './discovery.ts';

interface Config extends DiscoveryConfig {
  state?: string;
  attention?: string;
  publication?: OgmReviewPublication;
  playGate?: PlayGateConfig;
}

async function main(): Promise<void> {
  const path = process.argv[2] ?? join(homedir(), '.config/ogm/review-cards.json');
  const config = JSON.parse(readFileSync(path, 'utf8')) as Config;
  const state = config.state ?? join(homedir(), '.local/state/ogm/review-cards');
  mkdirSync(state, { recursive: true, mode: 0o700 });
  try {
    if (!Array.isArray(config.sources) || !config.sources.length || !isAbsolute(config.cardsDir) || !isAbsolute(state))
      throw new Error('Review-card discovery needs sources and absolute host paths');
    let incomplete = false;
    const cache = cachedReviewReads(state, (program, args, cwd) =>
      execFileSync(program, args, { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 32 * 1024 * 1024 }),
    );
    const rounds = await discoverReviewCards(config, cache.read, {
      verifyPlay: config.playGate && hostPlayCheck(config.playGate),
      onIncomplete: () => {
        incomplete = true;
      },
    }).finally(cache.save);
    const audit = await auditOgmReviews(state, config.attention, incomplete ? undefined : rounds, config.publication);
    console.log(`Discovered ${rounds.length} eligible review round(s); OGM audit ${audit.status}`);
    if (audit.status !== 'ok' && config.publication) process.exitCode = 1;
  } catch (error) {
    await auditOgmReviews(state, config.attention, undefined, config.publication);
    // Config, GitHub response bodies and authenticated URLs may contain private data.
    console.error(`Review-card discovery failed (${error instanceof Error ? error.name : 'unknown error'})`);
    process.exitCode = 1;
  }
}

main().catch(() => {
  console.error('Review-card host configuration or audit state unavailable');
  process.exitCode = 1;
});
