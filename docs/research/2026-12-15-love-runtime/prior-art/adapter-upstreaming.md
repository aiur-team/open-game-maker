# E3 — Keeping a thin platform adapter for a third-party game: patch queue vs upstream PR vs wrapper

Researched 2026-12-15 via web search plus inspection of the 2dengine love.js player (see E1). Sources are mostly
project policy pages and mailing lists; several official pages (Flathub, OSMF) were only seen as search snippets.

## 1. Bottom line

Mature ecosystems converge on the same ladder, in order of preference:

1. **Wrapper-without-patches (zero upstream diff).** The host injects behaviour around an unmodified artifact.
   Examples: portal SDK shims, Lovely-injector for LÖVE games, the 2dengine love.js `normalize*.lua` boot hooks.
2. **Small, labelled downstream patch queue.** Every patch carries a machine-readable status that says whether it
   is meant for upstream and where it was sent. Examples: Debian DEP-3 `Forwarded:`, Yocto/OE `Upstream-Status:`.
3. **Upstream PR.** Once the change is proven, send it upstream and drop the local patch when it merges
   ("upstream first", as practised by Fedora and Flathub).
4. **Hard fork.** A last resort, taken knowingly, as libretro does for some cores.

So the platform's plan ("prove it in a shim, then PR it to the game author") matches recognised good
practice, if the shim is built as a wrapper with a tagged, minimal patch set.

## 2. Evidence by ecosystem

### Linux distributions (patch queues with status metadata)
- **Debian DEP-3** patch headers. `Forwarded:` says whether and where a patch was sent upstream. `not-needed` means
  "never goes upstream (vendor-specific)" and `no` means "not forwarded yet". `Origin:` separates
  `upstream`/`backport`/`vendor` [D1]. A 2023 debian-devel thread notes that dashboards struggle to tell
  "not meant for upstream" from "still to investigate" [D2]. The lesson is to make the status explicit from the
  first commit.
- **Yocto/OpenEmbedded `Upstream-Status:`** has these values. `Pending` means not yet submitted. `Submitted [where]` means
  waiting for approval. `Backport [commit url]` means taken from upstream. `Inappropriate [reason]` means not for upstream,
  for example "oe specific". `Inactive-Upstream` means upstream is dead. OE's QA tooling warns on missing or `Pending` tags, and
  a 2023 cleanup found many patches tagged `Pending` "only to silence QA" [Y1]. The lesson is to enforce the tag in CI and
  review `Pending` items periodically.
- **Fedora "Upstream First"** is described as a core value, not a hard rule. Downstream-only patches add
  maintenance work and split bug reports. Downstream patches are accepted when upstream rejects them [F1][F2].
- **Flathub.** Apps should "closely follow upstream" with "minimum modifications". Patches that add or remove
  functionality, and large patch sets, are not acceptable (this text comes from a mirrored requirements page;
  the official wording is **[unverified]**). Third-party submissions are discouraged unless upstream is
  involved, and the recommended first step is to ask the app's developers to submit it themselves [FH1][FH2].

### Emulation / engine ports
- **libretro cores** take one of two forms. A *shallow fork* keeps the patch surface small so that upstream can be
  pulled easily, for example the PCSX2 core described as "pretty much a shallow fork". A *hard fork* stops
  tracking upstream. Shared platform code lives in **libretro-common**, so cores reuse it rather than bundling
  their own. Community threads say that maintaining a core without upstream support is hard [LR1][LR2].
  The lesson is to put platform glue in a shared library (the adapter) and keep the per-game delta tiny.

### Web game portals (adapter via SDK)
- **Poki/CrazyGames engine extensions.** Poki's official Defold extension exposes the Poki JS SDK to Lua
  one-to-one and adds a portal-specific HTML5 build target. Separate per-portal extensions exist (CrazyGames,
  Yandex). An "Ads Wrapper" extension offers one interface over many portal SDKs [PK1][PK2]. In each case the
  game calls a neutral interface, a per-platform adapter maps it to the platform, and the engine and game code
  stay unforked.

### LÖVE-specific prior art for no-patch injection
- **Lovely-injector** is a runtime Lua injector for LÖVE games: "embeds code into a LÖVE 2d game at runtime"
  through Lua API detouring. Patches are TOML files of types `pattern` (wildcards, insert before/after/at),
  `regex`, `copy` (append), and `module` (inject a Lua module before a target loads). Patches have priorities,
  and the patched source is dumped for debugging [LV1]. This is the closest analogue to a "shim that makes an
  unmodified LÖVE game platform-aware".
- **The 2dengine love.js player** already runs host-supplied Lua at two points. Its custom `boot.lua` calls
  `require("normalize1")` before `love.filesystem.init`, and `require("normalize2")` *immediately before*
  `require("main")`. Those modules monkey-patch `love.filesystem.read`, `love.audio.play/stop` and
  `love.event.push('quit','reload')` without touching game code [inspected, see E1 §4]. This gives the platform
  a ready-made injection seam.

## 3. Recommended adapter structure (applies to any external game, LÖVE or otherwise)

```
platform-runtime/                      # shared, reused by every game of this engine (libretro-common analogue)
  love/                                # vendored LÖVE 11.5 web runtime, pinned by hash
  love-adapter.lua                     # Lua side: wraps love.* callbacks → host bridge (pause, saves, input)
  love-host.js                         # JS side: Module hooks (mainLoop pause, FS.syncfs, key injection)
games/<external-game>/
  manifest.json                        # source repo + pinned SHA, asset policy, licences
  patches/                             # ONLY if wrapper can't do it; each patch carries a status header
    0001-guard-ffi.patch               #   Upstream-Status: Pending|Submitted <PR url>|Inappropriate [platform-specific]
```

Rules:
1. **Default to zero patches.** First try to do everything via the runtime seam: module injection before `main`,
   wrapping `love.*` functions, and JS Module hooks.
2. A patch is allowed only for behaviour that cannot be wrapped. Each patch is tagged with Yocto/DEP-3-style status and
   a reason, CI fails on an untagged patch, and `Pending` items are tracked as tickets.
3. **Upstream gate.** Send a patch upstream as a PR only after end-to-end verification on the platform. Write it in
   platform-neutral terms (for example "guard `ffi` for web builds", "expose save-path hook") rather than
   "add OGM support". Platform-specific glue stays in the adapter and is tagged `Inappropriate [platform-specific]`.
4. When the PR merges, bump the pinned SHA and **delete** the local patch, so the queue only shrinks (DEP-3 `Origin: backport`
   for the interim).
5. Write the adapter interface once (pause/resume, save snapshot/restore, input map, audio unlock, lifecycle events) and
   implement it per engine. The same interface must serve first-party games ported to the "external" model, so that
   first-party and third-party games share one contract (the Poki-extension pattern).

## 4. Risks and anti-patterns observed
- Patch queues that grow without status tags become hard forks by accident (Yocto `Pending` cleanup) [Y1].
- Large functional patches carried downstream are rejected by curated stores (Flathub) [FH1].
- Hot-patching by regex (Lovely `regex`) is brittle across upstream versions, and Lovely itself warns it is inefficient. Prefer
  module injection and function wrapping [LV1].
- If the game author has to merge "platform X support", they may refuse. Neutral, generally useful hooks have a
  better chance of being accepted (inference from Fedora's guidance on upstream rejection [F2]).

## Sources
- [D1] DEP-3 header reference (Ubuntu packaging guide mirror): https://canonical-ubuntu-packaging-guide.readthedocs-hosted.com/en/latest/_sources/reference/patchfile-headers.rst.txt ; spec https://dep-team.pages.debian.net/deps/dep3/
- [D2] debian-devel, Patch Tagging Guidelines issues (2023-08): https://lists.debian.org/debian-devel/2023/08/msg00202.html
- [Y1] Yocto/OE Upstream-Status discussions: https://docs.yoctoproject.org/pipermail/yocto/2011-April/001237.html ; https://lore.kernel.org/all/20230925104835.x4mlrgy24ord54r2@pengutronix.de/T/ ; https://lore.kernel.org/all/20220524171807.4029924-3-alex@linutronix.de/T/
- [F1] Fedora, Upstream First: https://docs.fedoraproject.org/en-US/project/upstream-first/
- [F2] Fedora, Staying Close to Upstream Projects: https://docs.fedoraproject.org/en-US/package-maintainers/Staying_Close_to_Upstream_Projects/
- [FH1] Flathub requirements: https://docs.flathub.org/docs/for-app-authors/requirements (patch wording seen on mirror https://documentation-962.pages.dev/docs/for-app-authors/requirements)
- [FH2] Flathub submission: https://docs.flathub.org/docs/for-app-authors/submission
- [LR1] libretro progress reports (shallow vs hard fork): https://libretro.com/index.php/category/pcsx2 ; https://www.libretro.com/?p=48638
- [LR2] libretro-common: https://github.com/libretro/libretro-common ; forum https://forums.libretro.com/t/which-libretro-cores-have-strong-upstream-support/35477
- [PK1] Defold Poki SDK extension: https://defold.com/extension-poki-sdk ; https://sdk.poki.com/defold
- [PK2] Defold portal extensions / Ads Wrapper listing: https://defold.com/assets/poki ; https://forum.defold.com/t/poki-sdk-native-extension-for-defold/67019
- [LV1] Lovely-injector: https://github.com/ethangreen-dev/lovely-injector
- 2dengine love.js (boot hooks, inspected): https://github.com/2dengine/love.js
