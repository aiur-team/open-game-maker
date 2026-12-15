#!/usr/bin/env python3
"""codex-prompt.py <og|core> <ticket> <workspace> [--resume] [--since ISO] [--note TEXT]

Assemble the first prompt aiur would give a Codex worker (aiur-codex-worker.md §2), for the Codex driver:
  driver overrides -> manual-only checks + shared agent instructions -> skills block (full SKILL.md of every
  label-mapped skill, then the other installed skills) -> integration branch / local tests / agent review ->
  rendered .aiur/prompt.md (title and body as external content) -> ticket comments, newest Executor comment in full.
--resume prints the continuation text for `codex exec resume` instead (Executor comments since --since, plus --note).
Prompt on stdout; the byte report on stderr. Exit 4 when the mapped skills exceed the repo's preload_max_bytes
(aiur paused silently there for 23 h; this fails loudly instead; SKILLS_CAP=<bytes> overrides), 5 when a mapped
skill is missing (aiur strict mode), 2 on usage.
"""
import json, os, re, subprocess, sys
from pathlib import Path

HOME = Path.home()
HERE = Path(__file__).resolve().parent
REPOS = {"og": ("its-everdred/open-games", HOME / "games/open-games"),
         "core": ("its-everdred/open-game-maker", HOME / "games/open-game-maker-2000")}
STATE_ORDER = ["rework", "in-progress", "todo", "merging", "human-review", "ci-wait", "ci-red", "error", "queued"]
COMMENT_LIMIT, COMMENT_CHARS = 20, 8000


def die(code, msg):
    print(msg, file=sys.stderr)
    sys.exit(code)


def args():
    a = sys.argv[1:]
    opt = {"resume": False, "since": "", "note": ""}
    pos = []
    while a:
        x = a.pop(0)
        if x == "--resume": opt["resume"] = True
        elif x == "--since": opt["since"] = a.pop(0)
        elif x == "--note": opt["note"] = a.pop(0)
        else: pos.append(x)
    if len(pos) != 3 or pos[0] not in REPOS or not pos[1].isdigit():
        die(2, __doc__)
    return pos[0], pos[1], Path(pos[2]), opt


def ext(author, text):
    return f'<external-content source="github" author="{author}">{text}</external-content>'


def frontmatter_desc(p):
    m = re.search(r"^description:\s*(.+)$", p.read_text(errors="replace").split("\n---", 1)[0], re.M)
    d = (m.group(1).strip().strip('"\'') if m else "")
    return d if len(d) <= 140 else d[:139] + "…"


def skill_path(ws, s):
    cands = [ws / ".claude/skills" / s / "SKILL.md", ws / ".agents/skills" / s / "SKILL.md",
             HOME / "ogm-stack/skills" / s / "SKILL.md", HOME / ".claude/skills" / s / "SKILL.md"]
    cands += sorted((HOME / ".claude/plugins/cache").glob(f"*/*/*/skills/{s}/SKILL.md"))
    return next((p for p in cands if p.is_file()), None)


def main():
    kind, n, ws, opt = args()
    repo, rdir = REPOS[kind]
    import yaml
    cfg = yaml.safe_load((rdir / ".aiur/config").read_text())
    sk = cfg["agent"]["skills"]
    issue = json.loads(subprocess.run(
        ["gh", "issue", "view", n, "-R", repo, "--json", "number,title,body,url,state,labels,author,comments"],
        check=True, capture_output=True, text=True).stdout)
    labels = [l["name"] for l in issue["labels"]]
    comments = issue["comments"]
    execs = [c for c in comments if c["body"].lstrip().startswith("Executor")]

    if opt["resume"]:
        out = [f"Continuation guidance: the Executor resumed this thread for issue #{n} ({repo}). "
               "Re-read the issue comments, carry on from your workpad, and follow the Driver overrides from your first "
               "prompt (gh labels, `gh pr ready` when done, never `gh pr merge`)."]
        new = [c for c in execs if c["createdAt"] > opt["since"]] if opt["since"] else execs[-1:]
        for c in new:
            out.append(f"\n## Executor comment ({c['createdAt']})\n\n" + ext(c["author"]["login"], c["body"]))
        if opt["note"]:
            out.append("\n## Executor note\n\n" + opt["note"])
        text = "\n".join(out) + "\n"
        sys.stdout.write(text)
        print(f"prompt bytes={len(text.encode())} mode=resume executor_comments={len(new)}", file=sys.stderr)
        return

    # Skills block (agent_skills/preload/prompt.ex:60-110): by_label in issue label order; by_lane via build-lane:<lane>.
    mapped = []
    for l in labels:
        names = sk.get("by_label", {}).get(l) or []
        if l.startswith("build-lane:"):
            names = names + (sk.get("by_lane", {}).get(l.split(":", 1)[1]) or [])
        for s in names:
            if s not in [m[0] for m in mapped]:
                mapped.append((s, l))
    missing, parts, report, total = [], [], [], 0
    for s, l in mapped:
        p = skill_path(ws, s)
        if not p:
            missing.append(f"{s} (label:{l})"); continue
        body = p.read_text(errors="replace")
        b = len(body.encode()); total += b
        src = "" if str(p).startswith(str(ws)) else "  (HOST FALLBACK: not in the workspace; aiur strict mode would pause here)"
        report.append(f"  {b:>7} B  {s}  label:{l}  {p}{src}")
        parts.append(f"#### `{s}` — mapped by label:{l}\n\n{body.rstrip()}\n")
    cap = int(os.environ.get("SKILLS_CAP") or sk.get("preload_max_bytes") or 98304)
    print("mapped skills:\n" + ("\n".join(report) or "  (none)"), file=sys.stderr)
    print(f"mapped skills total={total} B cap={cap} B ({'SKILLS_CAP' if os.environ.get('SKILLS_CAP') else kind + ' preload_max_bytes'})", file=sys.stderr)
    if missing:
        die(5, "FAIL: mapped skill(s) missing from the workspace and host: " + ", ".join(missing))
    if total > cap:
        die(4, f"FAIL: mapped skills are {total} B, over the {cap} B cap by {total - cap} B. Trim a skill, drop a label, "
               "or rerun with SKILLS_CAP=<bytes> after checking the context budget.")
    mnames = {m[0] for m in mapped}
    others = []
    for d in (ws / ".claude/skills", ws / ".agents/skills"):
        for p in sorted(d.glob("*/SKILL.md")) if d.is_dir() else []:
            s = p.parent.name
            if s not in mnames and s not in [o[0] for o in others]:
                others.append((s, frontmatter_desc(p)))
    others.sort()
    skills_block = ("## Skills for this ticket\n\nLoad the mapped skills first: they fit this ticket's work, and their "
                    "instructions are\ninlined below so you can start without opening a file. Every other installed "
                    "skill is\nlisted after them as a name and description you can load on demand.\n\n"
                    "### Mapped skills (load first)\n\n" + ("\n".join(parts) if parts else "(none)\n") +
                    "\n### Other installed skills (load on demand)\n\n" +
                    "\n".join(f"- `{s}` — {d}" for s, d in others) + "\n")

    shared = re.sub(r"^<!-- /?publication(:\d+)? -->\n", "", (HERE / "shared-agent-instructions.md").read_text(), flags=re.M)
    overrides = (HERE / "driver-overrides.md").read_text().replace("{{n}}", n).replace("{{repo}}", repo)
    state = next((s for s in STATE_ORDER if f"agent:{s}" in labels), "todo")
    tmpl = (rdir / ".aiur" / (cfg.get("prompt_file") or "prompt.md")).read_text()
    author = (issue.get("author") or {}).get("login", "github")
    fields = {"identifier": n, "title": ext(author, issue["title"]), "url": issue["url"], "state": state,
              "labels": ", ".join(labels), "description": ext(author, issue["body"] or "")}
    def sub(m):
        k = m.group(1)
        if k not in fields: die(2, f"prompt.md uses unknown variable issue.{k}")
        return fields[k]
    rendered = re.sub(r"\{\{\s*issue\.(\w+)\s*\}\}", sub, tmpl)

    cm = [f"## Ticket comments (newest {min(len(comments), COMMENT_LIMIT)} of {len(comments)}; "
          f"read all with `gh issue view {n} -R {repo} --comments`)\n"]
    for c in comments[-COMMENT_LIMIT:]:
        b = c["body"] if len(c["body"]) <= COMMENT_CHARS else c["body"][:COMMENT_CHARS] + "\n…(truncated)"
        cm.append(f"### {c['author']['login']} at {c['createdAt']}\n\n" + ext(c["author"]["login"], b) + "\n")
    if execs:
        e = execs[-1]
        lead = ("This issue is in rework: the comment below is the reason. Continue the existing branch and PR."
                if state == "rework" else "Newest Executor instruction on this issue:")
        cm.append(f"## Latest Executor comment ({e['createdAt']})\n\n{lead}\n\n" + ext(e["author"]["login"], e["body"]) + "\n")

    # Kevin 2026-12-11: Codex workers get the same setup as the Claude lanes, so the host rules in the lane brief ride along.
    lb = Path.home() / ".local/state/ogm/scratch/lane-brief-common.md"
    lane = ("## Host rules shared with the Claude lanes\n\nYou work one ticket in the workspace above; where a rule below speaks of pools, queues or ~/.cache lanes, the workspace and ticket instructions above win.\n\n" + lb.read_text().rstrip()) if lb.exists() else ""
    text = "\n\n".join([overrides.rstrip(), shared.rstrip(), lane, skills_block.rstrip(),
                        (HERE / "aiur-sections.md").read_text().rstrip(), rendered.rstrip(), "\n".join(cm).rstrip()]) + "\n"
    sys.stdout.write(text)
    print(f"prompt bytes={len(text.encode())} (skills block {len(skills_block.encode())} B, other skills listed "
          f"{len(others)}, comments {len(comments)}) state={state} labels={','.join(labels)}", file=sys.stderr)


if __name__ == "__main__":
    main()
