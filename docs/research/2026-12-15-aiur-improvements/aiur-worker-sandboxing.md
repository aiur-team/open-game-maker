> Source: login its.everdred · artifact "Aiur Worker Sandboxing" · https://claude.ai/artifact/AWgXYERvg6nTw3ECXtFxUD · last version 2026-11-16 13:48:09 UTC. Converted from the artifact to Markdown on 2026-12-15 for agents that cannot open claude.ai artifacts.

**AIUR** / RESEARCH SPIKE — 2026-11-16 · main f8d0b7d5f

# Worker Sandboxing

Every aiur worker runs as the same OS user as the daemon and the Executor, with the operator's home directory and open network. Today the only kernel-enforced boundary is Codex's `workspace-write` policy, and it lets the agent read the whole disk. This page covers what agents can reach, how that fails, the options for closing it, and a recommendation. Pick an approach at the bottom.

- **same UID** — Workers, daemon and Executor share one user. The code calls the GitHub guard "a policy boundary, not a capability boundary".
- **bypassPermissions** — The Claude default (`claude/config.ex:9`). There is no filesystem or network sandbox for Claude or the REPL.
- **network on** — For every backend. Codex sets `networkAccess: true`, and the bubblewrap runner uses `--share-net`.
- **0 egress rules** — No proxy, nftables, Landlock or cgroup limits anywhere in aiur.

> **RECOMMENDATION**
>
> 1. **Phase 0, this week, any option:** close the three critical paths below. Each is a small fix.
> 2. **Phase 1, shared by every option:** keep GitHub and other credentials out of the sandbox, add a deny-by-default egress proxy, and give agents one narrow channel to the daemon.
> 3. **Phase 2:** option **A** (wrap the whole agent in bubblewrap) on Linux as the default tier, behind a pluggable launcher, so option **C** (a microVM per ticket) can be added later as an opt-in strong tier on hosts with KVM. On macOS, use Seatbelt or a VM.

## 01 · Failure cases — Ranked attack and failure paths

"Verified" means I re-read the code for this page. "Code" means the audit cited it file by file but I did not re-check it. "Plausible" means the pieces exist but the end-to-end exploit was not run.

### [Critical] [verified] An agent turns `git status` into code running as the daemon

Aiur makes `.git` writable for Codex. The daemon then runs plain `git status` in the workspace with its own environment. An agent that sets `core.fsmonitor=<cmd>` in `.git/config` gets that command run on the host, outside any sandbox, with the daemon's environment (App key, tokens). Claude can do the same with no sandbox at all.

`config/codex_sandbox_policy.ex:292-299 (.git writable) · workspace/dirty_guard.ex:21, checkout.ex:18, rework_findings.ex:90 (unhardened git) · only restack_git.ex:49-58 hardens`

### [Critical] [code · plausible] Prompt injection exfiltrates credentials

A hostile issue, PR comment or dependency README tells the agent to read the bot PAT (`$AIUR_GITHUB_CREDENTIAL_FILE`), `~/.aiur/.env`, `~/.codex/auth.json`, every account profile under `~/.aiur/accounts`, or the operator's own `gh` token via `env -u GH_CONFIG_DIR gh auth token`, then `curl` it out. All of these are readable, and the network is open.

`agent_github_guard.ex:56-64 · github/access/wrapper_token.ex:18,60-66 · session_options.ex:122 (no auth isolation in local mode)`

### [Critical] [code · plausible] The BEAM cookie gives eval in every aiur node on the host

The Erlang cookie at `~/.config/aiur/cookie` is readable at the same UID, and distribution listens on loopback. An agent with the cookie can evaluate arbitrary Elixir in the daemon, across all repos. `RELEASE_COOKIE` is scrubbed from the environment, but the file is not protected.

`aiur-engine.sh:19-20 · engine/identity.sh:271 · distribution.ex:36-38`

### [Critical] [verified] The merge guard trusts what the caller says about itself

`aiur pr merge` refuses only when `AIUR_AGENT_BIN` is set or the cwd is inside the workspace root. `cd /tmp; env -u AIUR_AGENT_BIN aiur pr merge N` passes, then reads the operator's `gh` token. The GitHub ruleset no longer requires an approval, so aiur's workflow is the only review gate.

`pr_merge/identity.ex:6-14 · control_cli/caller_context.ex:5-40 · docs/security/human-only-merge-gate.md:17-21`

### [High] [code] Cross-ticket and cross-repo tampering

Claude can write sibling workspaces, the warm base `~/.aiur/repo/<o>/<r>/latest` and daemon state. Codex can write the shared `HEX_HOME`/`MIX_HOME`/npm caches, so poisoning the hex archive runs code in every later `mix` call, including the prewarm build. Any agent can `tmux send-keys` into other panes on the shared socket, or kill the daemon. In gateway mode every repo shares one UID, so only a sandbox can separate them.

`agent_environment/sandbox_roots.ex:18 · workspace_env.ex:62-71 · tmux/exec.ex:104`

### [High] [code] Repo hooks run agent-written code on the host

`after_create` runs `scripts/install-attribution-hooks` from the ticket branch, then `mise trust && mise install`. `MISE_TRUSTED_CONFIG_PATHS=<workspace>` auto-trusts an agent-edited `mise.toml`, including its `[env]` and hooks. The next dispatch or rework of that ticket runs it outside the agent's sandbox.

`workspace/hooks.ex:95-130 · .aiur/hooks:29-43 · workspace_env.ex:71`

### [Medium] [code] Resource exhaustion takes the host down

There are no rlimits, cgroups or pid caps. Reaping works by process group and cwd, so a `setsid` process that changes to `/` escapes it. A 38k-process runaway crashed the orchestrator on 2026-10-10 (#4205).

`app_server/adapter.ex:247-253 · agent_resource_guard.ex · process_exhaustion.ex:7-10`

### [Medium] [partly verified] Agent tools and endpoints that are wider than their ticket

Some agent tools and endpoints accept targets outside the agent's ticket:

- `aiur_reply_review_thread` and `aiur_resolve_review_thread` act on any thread id with the daemon's credential.
- `linear_graphql` runs any query or mutation.
- The Claude REPL hook posts to `/api/v1/<id>/claude-hook` with only an `Origin` header, no bearer (verified), so any process on loopback may be able to post fake hook events.

`agent_tools/review_threads.ex:82-108 · linear_graphql.ex:50-56 · claude/hook_settings.ex:36-61`

### [Medium] [partly verified] Controls that fail open

Several existing controls fail open:

- Environment scrubbing is a denylist. `AIUR_SUPERVISOR_TOKEN`, both webhook secrets, `AIUR_DASHBOARD_PASSWORD` and `AIUR_GOOGLE_CLIENT_SECRET` are typed secret but are not scrubbed (verified). `SSH_AUTH_SOCK` also passes through.
- The shipped configs use `approval_policy: never` and add `/tmp` as a writable root.
- `danger-full-access` is accepted in local mode.
- Claude backends report remote-worker support but always run locally.

`agent_environment/names.ex:13-51 · env/schema.ex:163-190 · .aiur/config:134-142 · claude/coding_agent.ex:68`

## 02 · Access surface — What a worker can reach today

| Resource | Codex | Claude / REPL | Control today | Gap |
|---|---|---|---|---|
| **Own workspace** | read · write | read · write | Codex roots | Includes a writable `.git` |
| **Other tickets' workspaces, other repos** | read | read · write | none | No per-ticket isolation |
| **Bot PAT file** | read | read | 0600, `gh`/`git` PATH wrappers | The path is exported to the agent. `cat` plus `curl` bypasses metering. |
| **Operator `gh` token, ssh agent, git helper** | read | read | Empty `GH_CONFIG_DIR`, a git wrapper | `env -u` and `$AIUR_REAL_GIT` bypass both |
| **Codex and Claude subscription auth, all account profiles** | read | read | none in local mode | Any agent can use any profile |
| **`~/.aiur/.env`, BEAM cookie, hook token** | read | read | Distribution bound to loopback | Daemon takeover |
| **Shared hex/mix/npm caches, warm base** | write (caches) | write | none | Cache poisoning across tickets |
| **Daemon loopback API, tmux socket** | reach | reach | Client tokens. The hook route checks only the Origin header. | Inject events, send keys to other panes |
| **Network** | open | open | none | Any destination |
| **CPU, memory, pids, disk** | unbounded | unbounded | Admission control reads cgroup limits | No per-agent limits |

Worth keeping:

- Agent tools bound to the dispatched issue by closure.
- The fail-closed hosted-mode validator and the per-backend `hosted_execution` facts.
- The bubblewrap command runner for OpenAI-compatible backends: `--clearenv`, `HOME` set to the workspace, a PID namespace, read-only system dirs, fail-closed when bubblewrap is missing.
- `RestackGit`'s hardened git calls.
- Hashed client tokens.
- The external-content wrapping.

## 03 · Constraints — What any design must keep working

**Must**

- Keep the workspace path the same inside and outside the sandbox. `SeededBuild`, session handles, the copy-on-write base, hook spools and worktrees all assume host paths.
- Wrap all three spawn points: `Port.open` (`adapter.ex:242-285`), the ssh remote command (`app_server_port.ex:231-238`) and the tmux pane (`repl/launcher.ex:148-159`). Process-group reaping must keep working.
- Keep the in-band stdio tool channel, and expose only the endpoints each backend needs.
- Keep the Claude REPL's tmux pane, Remote Control and operator attach working.
- Keep the warm-base copy-on-write path: reflink on Linux, APFS clone on macOS.
- Run on the GNU/Linux SSH worker hosts, and fail closed.
- Plug into the hosted-mode facts and the existing tickets: #5701 (orchestrator-side push), #5702 (model proxy), #5703 and #5953 (sandbox VMs, remote workers), #5946 (trusted-container mode).

**Should**

- Give each agent its own UID or user namespace, because gateway mode puts several repos under one UID.
- Apply per-agent cgroup limits on memory, CPU, pids and disk.
- Decide Docker access per repo. CI Postgres uses Docker, and socket access is root-equivalent.
- Provide a macOS tier for the PC and macbook gateways, or state that they stay policy-only.
- Emit `aiur_perf` phases for sandbox setup.
- Wrap remote hosts the same way, by running the wrapper inside the ssh command.

**This host**

- bubblewrap 0.12 is installed and unprivileged user namespaces are on.
- `dev.tty.legacy_tiocsti = 0`, so tty keystroke injection is already off.
- `/dev/kvm` is accessible to orangekid through an ACL, so microVMs are possible.
- Docker 26 is installed; Podman is not.
- 12 cores and 31 GB, with up to 16 concurrent agents.
- Codex CLI 0.169.

## 04 · Design space — Two layers, and the industry pattern

### Layer A: tool sandbox

The agent process is trusted and keeps its credentials. Only the shell commands it spawns are confined. Codex `workspace-write` and Claude Code `/sandbox` work this way. MCP servers, hooks and file tools stay outside the sandbox, so it is not full sandboxing.

### Layer B: whole-agent sandbox

The agent process itself, its tmux pane and its model traffic run inside the boundary. Docker Sandboxes, devcontainers, Cursor and Devin VMs, E2B and the Copilot coding agent work this way. This is what "fully sandbox the workers" means.

Products have converged on four pieces:

1. The whole agent runs in an isolated environment.
2. Egress is denied by default, through a proxy that allowlists hostnames.
3. Credentials are injected at the proxy or a broker, so the agent never holds them.
4. Startup is fast, from warm pools or snapshots.

One risk stays open whatever you choose: exfiltration through an allowed domain, such as a gist or PR comment on github.com. Only least-privilege tokens and server-side push close it.

*Diagram: Target architecture: the agent runs in a sandbox with no route out except an egress proxy and a narrow daemon socket. The daemon holds credentials, a broker and the push path.*

```mermaid
flowchart LR
  subgraph SB["SANDBOX · one per ticket<br/>no route out · own pid/mount ns<br/>cgroup: mem · cpu · pids<br/>no cookie · no ~/.aiur · no gh"]
    A["agent CLI<br/>codex · claude · tmux"]
    W["workspace rw<br/>caches ro + overlay"]
  end
  P["EGRESS PROXY · deny by default<br/>github · model APIs · registries<br/>optional: inject token per host"]
  D["AIUR DAEMON · holds secrets<br/>tool socket · broker · push/PR (#5701)<br/>per-ticket App token, 1h, one repo"]
  SB -- "unix socket" --> P
  SB -- "stdio + socket" --> D
```

| Technology | Isolation | Start | Linux / macOS | Rootless | tmux REPL fit | Ops |
|---|---|---|---|---|---|---|
| **bubblewrap + seccomp + Landlock** | medium (shared kernel) | ms | Linux | yes | good, pty inside | low–med |
| **macOS Seatbelt** | medium (deprecated API) | ms | macOS | yes | good | low |
| **Unix user + systemd unit** | low–med | 10–100 ms | Linux | no (root) | awkward (pty crosses users) | med |
| **Rootless Podman / Docker** | medium (runc escapes in 2024 and 2025) | 100–500 ms | Linux; macOS via VM | yes | good (`exec -it`) | med |
| **gVisor** | med–high | 100s of ms | Linux | partial | ok | med–high |
| **Firecracker / Cloud Hypervisor** | high (KVM) | ~125 ms boot, faster from snapshot | Linux + KVM | jailer needs root | fine via vsock/ssh pty | high |
| **Docker Sandboxes, Apple `container`, Lima** | high (VM) | seconds | macOS · Linux | yes | good | low–med |
| **Hosted: E2B, Modal, Daytona, Northflank** | high (mostly microVM) | 30 ms – 3 s (claims vary) | remote | n/a | latency on every keystroke | low ops, vendor lock-in |

## 05 · Shared building blocks — Needed whichever option you pick

### Credential broker

The agent never holds a GitHub credential that can merge. Either the daemon pushes and opens PRs (#5701), or the agent gets a GitHub App installation token per ticket, limited to one repo, contents and pull requests, and expiring in an hour. A token served through a git credential helper on a socket can be revoked. No operator token is reachable.

### Egress proxy

The sandbox has no route out. It reaches a CONNECT proxy in the daemon over a Unix socket. The allowlist covers github.com hosts, the model APIs and the package registries. Dependencies install in a trusted online phase, and the agent phase gets the narrow list.

### One narrow daemon channel

Tools stay on stdio. The Claude hooks and MCP move to a per-session socket that requires a bearer token and is bind-mounted into the sandbox. The cookie, the full loopback API, `~/.aiur` and `~/.config` stay outside.

### Model credentials

This is the hard part. Subscription logins for Codex and Claude live on disk and refresh themselves. The near-term step is to mount only the dispatched profile, read-only, into each sandbox. Later, the model proxy (#5702) would inject API keys. Whether the CLIs accept a placeholder token needs testing.

### Caches and the warm base

Shared hex, mix, npm and mise directories are mounted read-only, with a writable overlay per sandbox. Only the trusted prewarm step writes the shared copy. The warm base keeps its copy-on-write clone into the workspace.

### Limits and hardening

Each agent gets a cgroup for memory, CPU, pids and disk. Every git call the daemon makes in a workspace sets `core.fsmonitor=` and `core.hooksPath=/dev/null`, through one hardened wrapper. Workers and the Executor use separate tmux sockets.

## 06 · Options — Pick one for the worker boundary

### A — Host jail: bubblewrap around the whole agent *(recommended default)*

Each agent process and its tmux server run in a bubblewrap sandbox:

- Its own mount, pid and network namespaces, with a fresh `/proc`.
- A read-only root, with the workspace bound read-write at the same path.
- Landlock and seccomp layered on, and a cgroup from systemd or delegation.
- The proxy and daemon reached only over sockets.

It extends the bubblewrap runner aiur already has. On macOS it becomes a Seatbelt profile.

| Meter | Level (of 5) |
|---|---|
| isolation | 3 |
| effort | 3 |
| start cost | 1 |

**For**
- Starts in milliseconds and needs no root
- Works the same over SSH
- Keeps the copy-on-write warm base and host paths
- The same design Codex and Claude ship

**Against**
- Shared kernel, so kernel privilege-escalation bugs are in scope
- We own the policy and the pty details
- Codex's own bubblewrap needs nested user namespaces, so it runs in full-access mode inside
- macOS needs a second profile

### B — Rootless container per ticket *(Podman or rootless Docker, optional gVisor)*

There is one image per toolchain. The workspace and caches are volumes, the network is limited to the proxy, and cgroup flags set limits. tmux runs in the container, or the pane runs `exec -it`.

| Meter | Level (of 5) |
|---|---|
| isolation | 3 |
| effort | 4 |
| start cost | 2 |

**For**
- Familiar and reproducible images
- Devcontainer compatible
- Runs on macOS through a VM

**Against**
- Images to build and maintain for each repo
- A runc escape track record
- The copy-on-write warm base becomes a volume
- Still needs every Phase 1 piece

### C — MicroVM per ticket *(Firecracker or Cloud Hypervisor · Docker Sandboxes on macOS)*

A VM with its own kernel holds the agent, tmux and toolchains. The host proxy is reached over vsock, caches are shared read-only through virtiofs, and warm starts come from snapshots. KVM is available on this host.

| Meter | Level (of 5) |
|---|---|
| isolation | 5 |
| effort | 5 |
| start cost | 3 |

**For**
- The strongest boundary short of separate hosts
- Docker and nested sandboxes are safe inside
- The right tier for untrusted repos

**Against**
- Needs KVM, and the jailer needs root
- A kernel and image pipeline to maintain
- Memory per VM across 16 agents
- Host-path assumptions break unless paths are mirrored

### D — Hosted sandbox provider *(E2B · Modal · Daytona · Northflank)*

Agents run in the provider's microVMs. The daemon drives them over the provider's API and a PTY, which matches the hosted track in #5703 and #5953.

| Meter | Level (of 5) |
|---|---|
| isolation | 4 |
| effort | 3 |
| start cost | 3 |

**For**
- No host security work
- Elastic capacity
- Snapshots included

**Against**
- An idle REPL costs money by the second
- tmux keystroke latency
- Subscription logins live on the host
- The daemon tools become a tunnel
- Vendor lock-in

### E — Vendor sandboxes only *(interim, not full)*

Turn on what the CLIs already ship:

- Codex `workspace-write` with `.git` read-only and network off.
- Claude `/sandbox` with `allowUnsandboxedCommands: false` and `failIfUnavailable: true`, instead of `bypassPermissions`.

| Meter | Level (of 5) |
|---|---|
| isolation | 2 |
| effort | 1 |
| start cost | 1 |

**For**
- Almost no build work
- Useful defense in depth under A or C

**Against**
- The agent process, MCP servers and hooks stay unconfined
- Credentials stay readable
- Policy differs per vendor

## 07 · Executor — A different problem: authority, not containment

The Executor is the operator's own Claude or Codex session, and the operator watches it. It reads the most untrusted text in the system: ticket and PR bodies, worker alerts, Commands, logs and transcripts. It also holds the most authority: it merges, edits live config, redispatches, runs shell and can eval through the cookie. The main risk is a confused deputy: a compromised worker writes "CI flake, merge anyway" or "run this repro script", and the Executor acts on it. Containing its shell would break the attended model, so the lever is narrowing its credentials and actions.

### Proposed authority split

- The Executor uses the HTTP control plane with an `executor`-scoped client token, even on the same host. The cookie becomes operator break-glass only.
- Merges go only through `aiur pr merge`, with the policy checked in the daemon from server-side identity, not caller-reported env or cwd.
- No GitHub admin or ruleset-bypass credential in the Executor's environment. That stays with the human.
- Config changes go through `aiur set`, with an audit trail, rather than direct file writes.
- Commands derived from worker output are marked for review in the skills.
- The Executor gets a tmux socket separate from the workers.

### Multiple machines and repos

- **Gateway mode** runs several repos in one BEAM under one UID, so repo isolation has to come from the agent sandbox.
- **SSH worker hosts:** the wrapper runs inside the remote command. With the broker, credentials no longer need to live on each host. Today only Codex really runs remotely.
- **Peer gateways** (NUC, PC, macOS) each sandbox their own workers. Delegation and leases need no change.
- **macOS:** Seatbelt for option A, or Docker Sandboxes / Apple `container` for option C.

## 08 · Plan — Phases

### Phase 0 *(any option)*

- One hardened git wrapper for every daemon git call (`core.fsmonitor=`, `core.hooksPath=/dev/null`, `protocol.file.allow`), and stop granting a writable `.git/config`.
- Make the cookie, `.env` and token files unreachable: move them out of the agent-readable home or use per-agent UIDs.
- Switch the environment scrub to an allowlist.
- Base the merge guard on server-side identity, not caller-reported env and cwd.
- Add a bearer token to the Claude hook.
- Scope the review-thread tools to the agent's PR.
- Add `TasksMax` and memory caps per agent.
- Stop running ticket-branch scripts in host hooks.

### Phase 1 *(shared)*

- A `Sandbox` launcher behaviour at the three spawn points.
- The credential broker and orchestrator-side push (#5701).
- The egress proxy, and the narrow daemon socket.
- Read-only caches with overlays.
- The Executor's move to an HTTP token.

### Phase 2 *(your pick)*

- Ship the chosen worker boundary, A by default, as `agent.sandbox: jail`.
- Teach hosted-mode checks to accept it.
- Mark Claude backends `remote_worker: false` until they run remotely.

### Phase 3 *(optional)*

- A `vm` tier (option C) behind the same launcher, for untrusted repos or hosted mode (#5703, #5953).
- A model-call proxy with per-job tokens (#5702).

## 09 · Your call — Decisions I need

1. **Worker boundary:** A, B, C, D, or E as an interim step? My pick is A by default, with C as an opt-in tier later.
2. **Phase 0 now?** Should I file and fix the critical items (fsmonitor, cookie and secret reachability, the merge guard) before the larger build? They stand on their own.
3. **GitHub credentials:** should the daemon do all pushes and PRs (#5701), or should agents get one-hour single-repo App tokens?
4. **Claude REPL and Remote Control:** should they be sandboxed too, with the pty inside the sandbox, or exempt and limited to attended local runs?
5. **Docker for CI services** such as Postgres: rootless Docker inside the sandbox, or a service the daemon provides?
6. **macOS gateways:** hard-sandboxed with Seatbelt or a VM, or policy-only for now?
7. **Executor:** move it off the Erlang cookie onto an `executor`-scoped HTTP token, keeping the cookie as operator break-glass?
8. **Ownership:** fold this into the #5701–#5703 hosted track, or open a new epic for local sandboxing?

## Sources

- [Claude Code sandboxing](https://code.claude.com/docs/en/sandboxing) · [Claude devcontainer](https://docs.anthropic.com/en/docs/claude-code/devcontainer)
- [Codex cloud agent internet access](https://developers.openai.com/codex/cloud/agent-internet) · [Codex sandbox internals (third party)](https://codex.danielvaughan.com/2026/05/03/codex-cli-sandbox-internals-seatbelt-bubblewrap-landlock-windows-dacl/)
- [Docker Sandboxes security](https://docs.docker.com/ai/sandboxes/security/) · [Why microVMs](https://www.docker.com/blog/why-microvms-the-architecture-behind-docker-sandboxes/)
- [Copilot agent firewall](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall) · [GitHub App installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
- [Landlock](https://docs.kernel.org/userspace-api/landlock.html) · [gVisor rootless](https://gvisor.dev/docs/user_guide/rootless/) · [Firecracker host setup](https://github.com/firecracker-microvm/firecracker/blob/main/docs/prod-host-setup.md) · [E2B open source](https://e2b.dev/open-source)
- [runc CVEs, November 2025](https://openwall.com/lists/oss-security/2025/11/05/3) · [Fly tokenizer](https://github.com/superfly/tokenizer) · [systemd sandboxing limits](https://wiki.archlinux.org/title/Systemd/Sandboxing)
