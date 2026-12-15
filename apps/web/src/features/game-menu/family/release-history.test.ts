import type { Release } from '@ogm/contracts/browser';
import { describe, expect, it } from 'vitest';
import { changelogReleases } from './release-history';

const release = (version: string): Release => ({ version }) as Release;
const history = ['4.1.0', '4.0.0', '3.2.3', '3.2.0', '3.0.0', '2.4.0'].map(release);

describe('release changelog groups', () => {
  it('includes the major and earlier minor and patch releases up to the preceding major', () => {
    expect(changelogReleases(history, 1).map(({ version }) => version)).toEqual(['4.0.0', '3.2.3', '3.2.0']);
  });
  it('shows only the selected release for minor, patch, and non-semver versions', () => {
    expect(changelogReleases(history, 0)).toEqual([history[0]]);
    expect(changelogReleases(history, 2)).toEqual([history[2]]);
    expect(changelogReleases([release('legacy')], 0).map(({ version }) => version)).toEqual(['legacy']);
  });
});
