// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { isBareHttpsOrigin } from '../tools/preview-server.mjs';

describe('preview server origins', () => {
  // The tailnet origin and the Access-gated tunnel origin (#3315) are both bare https origins.
  it('accepts the tunnel origin beside the tailnet one and refuses anything else', () => {
    expect(['https://preview.example.test:8444', 'https://preview.example.test'].every(isBareHttpsOrigin)).toBe(true);
    for (const bad of ['http://preview.example.test', 'https://preview.example.test/', 'https://p.example.test/app'])
      expect(isBareHttpsOrigin(bad)).toBe(false);
  });
});
