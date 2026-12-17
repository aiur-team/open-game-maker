#!/usr/bin/env bash
# ogm-dns against a mocked Cloudflare API: list, plan, apply, the allowlist and --confirm guards, the audit line.
set -euo pipefail
node --test "$(dirname -- "${BASH_SOURCE[0]}")/dns.test.ts"
