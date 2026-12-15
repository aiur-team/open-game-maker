# Exhibits: the scripts the brief cites

Copies, taken 2026-12-15, of the NUC Executor's working scripts (live copies sit in the host-only `executor/` directory and the Executor scratchpad, not in any repo). Host addresses are replaced with placeholders. Read-only evidence; nothing here is meant to run as is.

| File | What it shows |
|---|---|
| `codex-launch.sh` | One model driving another without aiur: prepare workspace, build prompt, run `codex exec --json` as a capped transient systemd unit, durable state dir, `exit=<n>` marker |
| `codex-driver/codex-run.sh`, `codex-prompt.py`, `codex-usage.sh` | The run wrapper, prompt builder (ticket + skills + rules) and usage-window guard |
| `codex-reconcile.sh` | Reconciles driver runs with ticket labels after the fact |
| `prepare-workspace.sh` | Workspace create/reuse, fast-forward, refuse when diverged (exit 6) |
| `fleet-tick.py`, `fleet-tick.sh` | Parallel launcher: queue file, cap 3, load guard, systemd timer every 10 min |
| `codex-agent.sh`, `research-ticket.sh` | Durable systemd-unit agents with a terminal exit line |
| `claude-headless/` | Wrappers that isolate headless Claude from plugins and npm self-update (binary omitted) |
| `mock-broker.py` | Host-side broker for image generation that sandboxed workers can't do |
| `unstick.py`, `decide.sh`, `file-ticket.sh` | Label surgery and decision delivery the state machine needed from an operator |
