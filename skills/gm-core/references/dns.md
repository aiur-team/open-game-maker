# Domain DNS (`ogm-dns`)

Agents change the domain's DNS only when Kevin asks for that change in his own words (chat, voice, a ticket he wrote).
Never as a side step of other work: a ticket that needs a record (a tunnel hostname, a mail record) asks for it.

- **Tool:** `ops/bin/ogm-dns list [zone]`, `plan <change.json>`, `apply <change.json> [--confirm]`. It runs only on
  the host, where the token lives; from a sandbox or an in-app chat, hand the change file to the Executor. The Cloudflare
  token (DNS edit on the zone only) is `~/.config/ogm/cloudflare/dns.token`, mode 0600; the tool never
  prints it. Never read, copy or pass the token yourself. No token: it exits 2; that is the Executor's host step.
- **Change file:** `{"zone": "makeopen.games", "changes": [{"action": "set", "type": "CNAME", "name": "preview",
  "content": "<tunnel>.cfargotunnel.com", "proxied": true}]}`. `add` creates a record, `set` replaces the only record of
  that type and name (or creates it), `delete` removes one (give `content` when several share the name). Types: A,
  AAAA, CNAME, TXT, MX (MX needs `priority`); `ttl` 1 (auto) or 60–86400.
- **Order:** `list`, write the file, `plan`, put the plan output where Kevin reads it (the workpad, or the chat), then
  `apply`. One apply is one Cloudflare transaction: every change lands or none does. Two changes to the same record in
  one file are refused.
- **Allowlist:** only names in `ops/dns/policy.json` can change; anything else is refused and nothing is applied.
  Adding a name is a PR to that file.
- **`--confirm`:** MX, SPF, DMARC, the apex and `weaver` carry mail and the live app. Pass `--confirm` only when
  Kevin's request names that record; otherwise ask first.
- **Audit:** every apply appends a before/after JSON line to `~/.local/state/ogm/dns-audit.log` and prints an
  `HS_ATTENTION dns:` line (also appended to `$HS_ATTENTION` when set). Quote the plan and those lines in the PR, ticket
  or chat.
- **When you think a change is needed and Kevin hasn't asked:** don't apply it. Raise a non-blocking Command
  (`decision.requested`, `authority: human_required`, `context.authority_basis: "DNS change is external publication"`;
  the `aiur-command` skill) with the `plan` output as the question, two options (apply / leave as is) and your
  recommendation, and keep working on what it doesn't block. An in-app agent without Aiur events asks in its chat
  instead.
