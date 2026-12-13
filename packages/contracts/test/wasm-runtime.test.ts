import { describe, expect, it, vi } from 'vitest';

import { missingWasmRequirement } from '../src/wasm-runtime.js';

describe('WebAssembly runtime requirements', () => {
  it('accepts an available single-thread runtime and checks real feature modules', () => {
    expect(missingWasmRequirement({ family: 'emscripten', features: ['simd', 'bulk-memory'] })).toBeUndefined();
  });

  it('refuses missing WebAssembly, features and isolation before loading an engine', () => {
    expect(missingWasmRequirement({ family: 'wasm' }, { WebAssembly: undefined })).toBe('WebAssembly');
    expect(
      missingWasmRequirement(
        { family: 'wasm', features: ['simd'] },
        {
          WebAssembly: { validate: () => false },
        },
      ),
    ).toBe('simd');
    expect(
      missingWasmRequirement(
        { family: 'wasm', threads: true },
        {
          WebAssembly,
          crossOriginIsolated: false,
          SharedArrayBuffer,
        },
      ),
    ).toBe('threads');
    expect(
      missingWasmRequirement(
        { family: 'wasm', threads: true },
        {
          WebAssembly,
          crossOriginIsolated: true,
          SharedArrayBuffer: undefined,
        },
      ),
    ).toBe('threads');
  });

  it('refuses threads when isolation exists but WebAssembly atomics are unsupported', () => {
    expect(
      missingWasmRequirement(
        { family: 'wasm', threads: true },
        {
          WebAssembly: { validate: () => false },
          crossOriginIsolated: true,
          SharedArrayBuffer,
        },
      ),
    ).toBe('threads');
    expect(
      missingWasmRequirement(
        { family: 'wasm', threads: true },
        {
          WebAssembly,
          crossOriginIsolated: true,
          SharedArrayBuffer,
        },
      ),
    ).toBeUndefined();
  });

  it('checks for a working WebGL2 context and releases the probe', () => {
    const loseContext = vi.fn();
    const document = { createElement: () => ({ getContext: () => ({ getExtension: () => ({ loseContext }) }) }) };
    expect(missingWasmRequirement({ family: 'wasm', webgl2: true }, { WebAssembly, document })).toBeUndefined();
    expect(loseContext).toHaveBeenCalledOnce();
    expect(
      missingWasmRequirement(
        { family: 'wasm', webgl2: true },
        {
          WebAssembly,
          document: { createElement: () => ({ getContext: () => null }) },
        },
      ),
    ).toBe('webgl2');
  });

  it('refuses a WebGL 1-or-2 requirement when neither context is available', () => {
    expect(
      missingWasmRequirement(
        { family: 'emscripten', webgl: true },
        {
          WebAssembly,
          document: { createElement: () => ({ getContext: () => null }) },
        },
      ),
    ).toBe('webgl');
  });

  it('accepts WebGL 1 for engines that do not require WebGL 2', () => {
    const loseContext = vi.fn();
    const document = {
      createElement: () => ({
        getContext: (kind: string) => (kind === 'webgl' ? { getExtension: () => ({ loseContext }) } : null),
      }),
    };
    expect(missingWasmRequirement({ family: 'emscripten', webgl: true }, { WebAssembly, document })).toBeUndefined();
    expect(loseContext).toHaveBeenCalledOnce();
  });
});
