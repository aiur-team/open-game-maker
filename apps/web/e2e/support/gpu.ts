export function launchArgs(): string[] {
  // This CI-only renderer switch is part of the browser harness contract.
  // eslint-disable-next-line no-restricted-properties
  if (process.env.GM_VERIFY_SOFTWARE_GL === '1') {
    // SwiftShader for WebGL only. `--use-angle=swiftshader` also drew every page with it, which made CI's web shards
    // about three times slower (#3637).
    return ['--enable-unsafe-swiftshader'];
  }

  return ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist'];
}
