"""Level build-order.json: validate the graph, compute waves and critical paths, render build-order.md.
Usage: python3 level.py  (run from this folder). Rewrites build-order.json and build-order.md in place."""
import json, collections, pathlib
here = pathlib.Path(__file__).parent
pack = json.loads((here / "build-order.json").read_text())
T = {t["id"]: t for t in pack["tickets"]}
errors = []
for t in T.values():
    for d in t["depends_on"] + t["serializes_with"]:
        if d not in T: errors.append(f"{t['id']} -> missing {d}")
    if not t["scope"] or not t["acceptance"]: errors.append(f"{t['id']} lacks scope/acceptance")
# cycles + waves (longest path from roots)
wave, state = {}, {}
def depth(i):
    if state.get(i) == 1: errors.append(f"cycle at {i}"); return 0
    if i in wave: return wave[i]
    state[i] = 1
    wave[i] = 1 + max((depth(d) for d in T[i]["depends_on"]), default=0)
    state[i] = 2
    return wave[i]
for i in T: depth(i)
# reachability to capstones
children = collections.defaultdict(list)
for t in T.values():
    for d in t["depends_on"]: children[d].append(t["id"])
caps = pack["capstones"]
def reaches(i, cap, seen=None):
    seen = seen or set()
    if i == cap: return True
    seen.add(i)
    return any(reaches(c, cap, seen) for c in children[i] if c not in seen)
for t in T.values():
    target = caps["mvp"] if t["mvp"] else caps["later"]
    if not (reaches(t["id"], target) or (not t["mvp"] and reaches(t["id"], caps["mvp"]) and reaches(caps["mvp"], caps["later"]))):
        errors.append(f"orphan {t['id']} does not reach {target}")
    if t["mvp"]:
        for d in t["depends_on"]:
            if not T[d]["mvp"]: errors.append(f"MVP {t['id']} depends on later {d}")
def crit(cap, weight):
    memo = {}
    def best(i):
        if i in memo: return memo[i]
        deps = T[i]["depends_on"]
        prev = max((best(d) for d in deps), key=lambda p: p[0], default=(0, []))
        memo[i] = (prev[0] + weight(T[i]), prev[1] + [i])
        return memo[i]
    return best(cap)
by_count = crit(caps["mvp"], lambda t: 1)
by_cx = crit(caps["mvp"], lambda t: t["complexity"])
later_count = crit(caps["later"], lambda t: 1)

# ---- Combined graph with the companion standard (PGS-*) ----
comp = json.loads((here / pack["companion"]).read_text())
C = {}
for t in pack["tickets"]:
    C[t["id"]] = [d for d in t["depends_on"]] + [g[4:] for g in t["gates"] if g.startswith("pgs:")]
gmap = pack["companion_gate_map"]
for t in comp["tickets"]:
    C[t["id"]] = list(t["depends_on"]) + [gmap[g] for g in t.get("gates", []) if g in gmap and gmap[g].startswith("HX-")]
for i, ds in C.items():
    for d in ds:
        if d not in C: errors.append(f"combined: {i} -> missing {d}")
# D26: an MVP ticket may not gate on, or depend on, a later companion ticket
comp_phase = {t["id"]: str(t.get("phase", "")) for t in comp["tickets"]}
is_mvp = lambda i: T[i]["mvp"] if i in T else comp_phase.get(i, "").startswith("mvp")
for i, ds in C.items():
    if is_mvp(i):
        for d in ds:
            if d in C and not is_mvp(d): errors.append(f"combined: MVP {i} depends on later {d}")
cw, cs = {}, {}
def cdepth(i):
    if cs.get(i) == 1: errors.append(f"combined cycle at {i}"); return 0
    if i in cw: return cw[i]
    cs[i] = 1; cw[i] = 1 + max((cdepth(d) for d in C[i]), default=0); cs[i] = 2
    return cw[i]
for i in C: cdepth(i)
memo = {}
def cbest(i):
    if i in memo: return memo[i]
    prev = max((cbest(d) for d in C[i]), key=lambda p: p[0], default=(0, []))
    memo[i] = (prev[0] + 1, prev[1] + [i]); return memo[i]
comb = cbest(caps["mvp"])
# Tied lanes: every direct dependency of the capstone whose longest chain equals the critical one
cotied = [cbest(d)[1] + [caps["mvp"]] for d in sorted(C[caps["mvp"]]) if cbest(d)[0] + 1 == comb[0]]
cwaves = collections.defaultdict(list)
comp_mvp = {t["id"] for t in comp["tickets"] if str(t.get("phase", t.get("mvp", ""))).startswith("mvp")}
for i, w in cw.items():
    if (i in T and T[i]["mvp"]) or i in comp_mvp: cwaves[w].append(i)
pack["combined"] = {"mvp_critical_path": {"length": comb[0], "path": comb[1]}, "mvp_tied_lanes": cotied,
                    "mvp_waves": {str(w): sorted(v) for w, v in sorted(cwaves.items())}}
waves = collections.defaultdict(list)
for i, w in wave.items(): waves[w].append(i)
mvp_waves = {w: sorted(i for i in ids if T[i]["mvp"]) for w, ids in sorted(waves.items())}
pack["waves"] = {str(w): sorted(ids) for w, ids in sorted(waves.items())}
pack["mvp_waves"] = {str(w): ids for w, ids in mvp_waves.items() if ids}
pack["critical_path"] = {"mvp_by_tickets": {"length": by_count[0], "path": by_count[1]},
                         "mvp_by_complexity": {"points": by_cx[0], "path": by_cx[1]},
                         "later_by_tickets": {"length": later_count[0], "path": later_count[1]}}
pack["validation"] = {"errors": errors, "tickets": len(T), "mvp_tickets": sum(t["mvp"] for t in T.values()),
                      "widest_mvp_wave": max(len(v) for v in mvp_waves.values())}
for t in pack["tickets"]: t["wave"] = wave[t["id"]]
(here / "build-order.json").write_text(json.dumps(pack, indent=1, ensure_ascii=False) + "\n")

# Markdown
crit_set = set(by_count[1])
L = ["# Handheld export: build order", "",
     "Generated by `level.py` from `build-order.json` (the source of truth). Do not edit by hand; edit the JSON and re-run.",
     "Tickets are not filed: the NUC Executor files and queues them after Kevin reads the architecture doc.", "",
     "## Summary", "",
     f"- Tickets: {len(T)} ({pack['validation']['mvp_tickets']} MVP, {len(T) - pack['validation']['mvp_tickets']} later), in {len(pack['epics'])} epics.",
     f"- MVP critical path: **{by_count[0]} tickets** ({by_cx[0]} complexity points): " + " → ".join(by_count[1]) + ".",
     f"- Heaviest MVP chain by complexity: " + " → ".join(by_cx[1]) + ".",
     f"- Widest MVP wave: {pack['validation']['widest_mvp_wave']} tickets. With 4 agents, waves 1–3 are capacity-bound; later waves are dependency-bound.",
     f"- **Combined with the portable standard (PGS-*)**, the MVP critical path is **{comb[0]} tickets**: " + " → ".join(comb[1]) + ". Combined MVP waves are listed below.",
     f"- Lanes tied at {comb[0]} tickets into the capstone (any slip on one of them moves the MVP date): " + "; ".join(" → ".join(x) for x in cotied) + ".",
     f"- MVP subject (D19): **Kevin plays Blobs VS Blocks on his Miyoo Mini Flip** (solo Endless and Versus-CPU; online later). Design: `blobs-flip.md`.",
     f"- Gates: `kevin-review` (HX-56: Kevin approves Flip stills from the harness before hardware), `kevin-hardware` (HX-14, HX-40 need Kevin's Mini Flip), `deck-hardware` (HX-49). Agents verify everything else with the harness (E7).",
     f"- Mechanical checks: {'pass' if not errors else 'FAIL: ' + '; '.join(errors)} (no cycles, no missing deps, every ticket reaches its capstone, no MVP ticket depends on or gates on a later one, HX or PGS).", "",
     "## Waves (MVP)", "", "| Wave | Tickets |", "|---|---|"]
for w, ids in pack["mvp_waves"].items():
    L.append(f"| {w} | " + ", ".join(("**%s**" % i if i in crit_set else i) + " " + T[i]["title"] for i in ids) + " |")
L += ["", "Bold = on the MVP critical path (HX graph alone).", "", "## Combined MVP waves (HX + PGS)", "",
      "PGS gates on `arch:*` ids are mapped to HX tickets with `companion_gate_map`; HX `pgs:*` gates count as dependencies.", "",
      "| Wave | Tickets |", "|---|---|"] + [f"| {w} | " + ", ".join(("**%s**" % i) if i in set(comb[1]) else i for i in ids) + " |" for w, ids in pack["combined"]["mvp_waves"].items()] + ["", "## Waves (later phase)", "", "| Wave | Tickets |", "|---|---|"]
for w, ids in pack["waves"].items():
    later = [i for i in ids if not T[i]["mvp"]]
    if later: L.append(f"| {w} | " + ", ".join(i + " " + T[i]["title"] for i in later) + " |")
L += ["", "## Epics", ""]
for e, (name, desc) in pack["epics"].items():
    L += [f"### {e} {name}", "", desc, "", "| Ticket | Title | MVP | Cx | Wave | Depends on |", "|---|---|---|---|---|---|"]
    for t in pack["tickets"]:
        if t["epic"] == e:
            L.append(f"| {t['id']} | {t['title']} | {'MVP' if t['mvp'] else 'later'} | {t['complexity']} | {t['wave']} | {', '.join(t['depends_on']) or '—'} |")
    L.append("")
L += ["## Research-note ticket ids", "", "The research notes number their recommended tickets locally. They map to HX tickets as follows; tickets folded into the standard are listed after.", "", "| Note id | HX ticket |", "|---|---|"] + [f"| {k} | {v} |" for k, v in pack["research_aliases"].items()] + ["", "| Dropped HX id | Now owned by |", "|---|---|"] + [f"| {k} | {v} |" for k, v in pack["folded_into_companion"].items()] + [""]
L += ["## Ticket contracts", ""]
for t in pack["tickets"]:
    L += [f"### {t['id']} — {t['title']}", "",
          f"*Epic {t['epic']} · {'MVP' if t['mvp'] else 'later'}" + (f" ({t['later_reason']})" if t.get('later_reason') else "") + f" · complexity {t['complexity']} · wave {t['wave']} · kind {t['kind']}*" + (f" · gates: {', '.join(t['gates'])}" if t['gates'] else ""), "",
          f"**Goal.** {t['goal']}", "", "**Scope (owner files).**", ""] + [f"- `{s}`" if not ' ' in s.split(' (')[0] else f"- {s}" for s in t["scope"]] + \
         ["", "**Acceptance.**", ""] + [f"- [ ] {a}" for a in t["acceptance"]] + \
         ["", "**Test plan.** " + "; ".join(t["test_plan"]), "",
          "**Depends on.** " + (", ".join(t["depends_on"]) or "none") + (("; serializes with " + ", ".join(t["serializes_with"])) if t["serializes_with"] else ""), ""]
    if t["research"]: L += ["**Research.** " + "; ".join(f"`{r}`" for r in t["research"]), ""]
    if t.get("deep_dive"): L += [f"**Deep dive.** [`{t['deep_dive']}`]({t['deep_dive']}) (research-spike step 3; follow it where it is more specific than this contract)", ""]
    if t.get("corrections"): L += [f"**Deep-dive corrections (merged).** {t['corrections']}", ""]
L += ["## Discovery policy", "",
      "- An acceptance blocker found during a ticket becomes a new ticket linked `depends_on` from the blocked one; the Executor asks Kevin only if it changes MVP scope.",
      "- Review findings go back to the owning ticket, never to a new ticket.",
      "- Nice-to-haves go to `deferred-findings.md` in this folder; the Executor does not grow the backlog from them.",
      "- A finding that invalidates a decision in `decisions.md` stops the affected lane and is raised to Kevin with the decision id.", ""]
(here / "build-order.md").write_text("\n".join(L))
print(json.dumps(pack["validation"]), pack["critical_path"]["mvp_by_tickets"], pack["combined"]["mvp_critical_path"])
