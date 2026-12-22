#!/usr/bin/env node
// Check one address of the app before players get it (#3644): the build is the commit, the sign-in page renders, and
// the games list loads for the QA account. ops/bin/ogm-app-deploy runs it against an uploaded version's own address.
//
// usage: check-app.mjs <origin> <commit sha>
// OGM_QA_SESSION_COOKIE_NAME and OGM_QA_SESSION_COOKIE hold the QA session. Neither is printed.
import { resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL, URL } from 'node:url';

import { chromium, devices } from 'playwright';

const STEP_MS = 60_000;

/** Throws on the first failed check. A new version's address can take some seconds to work, so the marker is retried. */
export async function checkApp({ origin, sha, cookie, launch = {}, context: extra = {}, markerMs = 90_000, say }) {
  const browser = await chromium.launch(launch);
  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block', ...extra });
    let found = 'nothing';
    for (const end = Date.now() + markerMs; ; await delay(2_000)) {
      const answer = await context.request.get(`${origin}/ogm-build.json`).catch((error) => ({ error }));
      found = answer.error ? 'no answer' : ((await answer.json().catch(() => null))?.sha ?? `HTTP ${answer.status()}`);
      if (found === sha) break;
      if (Date.now() > end) throw new Error(`the build is ${found}, not ${sha}`);
    }
    say(`PASS build ${sha.slice(0, 12)}`);

    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const failed = (what) => (error) => {
      throw new Error([what, error.message.split('\n')[0], ...errors].join('; '));
    };
    const visit = async (path, call, missing) => {
      const answered = page.waitForResponse((response) => new URL(response.url()).pathname === call, {
        timeout: STEP_MS,
      });
      await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' });
      const answer = await answered.catch(failed(missing));
      if (!answer.ok()) throw new Error(`${call} answered HTTP ${answer.status()}`);
    };
    // The page shows itself once the API has said which ways to sign in there are.
    await visit('/signin', '/auth/providers', 'the sign-in page did not start');
    const heading = page.getByRole('heading', { name: 'Sign in' });
    await heading.waitFor({ timeout: STEP_MS }).catch(failed('the sign-in page did not render'));
    say('PASS sign-in page');

    await context.addCookies([{ ...cookie, url: origin, httpOnly: true, secure: true, sameSite: 'Lax' }]);
    await visit('/all', '/api/v1/games', 'the app did not ask for the games list, so the QA session is not valid here');
    await page.locator('.games-screen').waitFor({ timeout: STEP_MS }).catch(failed('the games screen did not render'));
    say('PASS games list');
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [origin, sha] = process.argv.slice(2);
  const { OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value } = process.env;
  const say = (line) => process.stdout.write(`check: ${line}\n`);
  if (!origin || !/^[0-9a-f]{40}$/u.test(sha ?? '') || !name || !value) {
    process.stderr.write('usage: check-app.mjs <origin> <commit sha>, with the QA session in the environment\n');
    process.exit(64);
  }
  // The local Workers runtime has a throwaway certificate.
  const context = { ignoreHTTPSErrors: new URL(origin).hostname === '127.0.0.1' };
  try {
    await checkApp({ origin: new URL(origin).origin, sha, cookie: { name, value }, context, say });
  } catch (error) {
    say(`FAIL ${error.message}`);
    process.exit(1);
  }
}
