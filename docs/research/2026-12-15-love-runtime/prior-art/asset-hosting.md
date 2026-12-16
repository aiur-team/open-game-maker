# E2 — Hosting assets for external (third-party) browser games

Researched 2026-12-15. GitHub limits were read from the `github/docs` source repo (cloned, dated 2026-12-15).
jsDelivr limits were read from the `jsdelivr/jsdelivr` repo (README + Terms of Use, 2026-11-08). Portal limits come from search
results; official pages were not fetchable from this session, so those numbers are marked where they rest on snippets.

## 1. Bottom line

- **"Leave assets in the game's GitHub repo and serve them from GitHub" only works for public repos, and only as
  a dev convenience.** raw.githubusercontent.com is under tightened unauthenticated rate limits (May 2025). jsDelivr's `/gh/` proxy
  serves only public repos and caps single files at 20 MB. GitHub Pages from a *private* repo needs a paid plan, and the
  site is public anyway. A **private fork cannot be served to anonymous players from GitHub at all** without a
  token, and tokens must never reach the client.
- **Industry practice: the portal ingests a build artifact and serves it from its own CDN.** itch.io, CrazyGames,
  Poki and Newgrounds all take an uploaded zip. Poki goes further and *forbids* runtime fetches from third-party hosts,
  including jsDelivr, unless whitelisted in its CSP. The external repo stays the **source of truth**. The platform's
  **publish step** copies a pinned build into platform-controlled storage.
- **Recommended policy shape:** "source in the game's repo, build artifact in our bucket."
  1. A game declares a manifest with a pinned commit SHA and asset globs (or LFS/Release URLs).
  2. A platform CI job fetches at that SHA (with a read token server-side), builds/packs (`.love` + runtime), then
     uploads **content-addressed, immutable** files to object storage behind a CDN (R2/S3+CF). The manifest maps
     logical names to hashed URLs.
  3. Nothing at runtime ever touches github.com. This gives the same posture for internal and external games.
- **OSM-derived data inside a game** is most likely a *Produced Work* if players cannot extract the data. But the
  ODbL §4.6 **offer obligation still attaches to any Derivative Database used** to make it. Ship attribution (splash/credits
  with openstreetmap.org/copyright) and be ready to supply the derived DB on request. If the game ships the raw
  extract in a readable form (e.g. a JSON/SQLite file inside the `.love`, which is just a zip), treat that file as
  a **Derivative Database** under ODbL share-alike.

## 2. GitHub as an asset host: hard numbers

| Mechanism | Limits | Fit for serving a game to players | Source |
|---|---|---|---|
| Git repo files | Warn at 50 MiB, **block >100 MiB**, 25 MiB via browser upload. Repos ideally <1 GB, strongly <5 GB | Storage only | [G1] |
| raw.githubusercontent.com | Unauthenticated requests are under GitHub's tightened limits (changelog 2025-05-08 names raw downloads explicitly). Widespread 429 reports. The exact quota is not published; 60 req/h is often cited but that is the REST API figure **[unverified for raw]**. Private repos need auth | **No** (rate-limited, no CDN SLA, private = impossible) | [G2][G3] |
| GitHub Pages | Published site ≤1 GB, **soft 100 GB/month bandwidth**, soft 10 builds/h (not with Actions), 429 rate limits possible. Not to be used as free hosting for a commercial business/SaaS. Free plans: public repos only. Private repos need Pro/Team/Enterprise, and the site is still public unless Enterprise Cloud | Prototype/hobby only | [G4] |
| Git LFS | Free/Pro: **10 GiB storage + 10 GiB bandwidth/month**. Team/Enterprise: 250 GiB each. Metered beyond that; at budget $0 LFS is **blocked for the rest of the month**. Downloads count against the *repo owner*. Forks pulling count against the parent | **No** for player traffic (10 GiB ≈ a few thousand loads of a 3 MB game); fine for source storage | [G5] |
| GitHub Releases | ≤**1000 assets/release**, each <**2 GiB**, "no limit on the total size of a release, nor bandwidth usage" | Good *artifact store*. Browser fetches of release assets redirect to `objects.githubusercontent.com`; CORS behaviour for in-browser fetch **[unverified]**. Private repo releases need auth | [G6][G1] |
| Acceptable Use §9 | GitHub may "throttle your file hosting" for usage "significantly excessive in relation to other users" | Risk for any hot-path use | [G7] |

## 3. jsDelivr (public CDN in front of GitHub/npm)

- No bandwidth limits, free. Files are permanently stored once first accessed. Exact-version/commit URLs are cached ~1 year and
  never change. Branch/`latest` aliases are cached 7 days [J1].
- **Restrictions:** packages >150 MB or **single files >20 MB (GitHub)** are not supported by default. HTML is served as
  `text/plain`. Soft limit of 10k actively accessed files per repo, 100k total [J1][J2].
- **Terms:** using it as "a general-purpose file or media hosting service" is prohibited. But "games with a large number of
  assets" are explicitly called legitimate. They recommend each project has public documentation and "an appropriate license that
  allows use by other people" [J2].
- Only reaches **public** GitHub repos/npm packages. A private fork is out of scope.
- Portal compatibility: Poki lists jsDelivr-hosted libraries among forbidden external resources [P2].

## 4. How portals handle third-party game assets

| Portal | Model | Limits | Source |
|---|---|---|---|
| itch.io | Upload zip; itch serves it from its own CDN in an iframe | ~500 MB zip, ~1,000 files, ~200 MB per file (secondhand quotes of the docs), raisable on request. COOP/COEP opt-in only | [P1] (search snippets of forum + docs URL) |
| CrazyGames | Upload build; CrazyGames hosts | Initial download ≤50 MB (≤20 MB for mobile homepage), **total ≤250 MB**, ≤1,500 files. Lazy-loaded files don't count toward initial | [P3] |
| Poki | Upload build; Poki hosts on its CDN (Cloudflare case study) | Initial download target **<8 MB** (5 MB advised). **No third-party URLs** unless explicitly approved and added to CSP. Bundle fonts/images/audio/libraries | [P2][P4] |
| Newgrounds | Upload HTML5 zip with `index.html` at root | ~250 MB **[unverified, secondhand]** | [P5] |
| Game Jolt | Upload build | No figure found **[unverified]** | — |

Pattern: **every portal re-hosts.** None hot-links a developer's repo, because of availability, CSP/security, and the need
for reproducible versions.

## 5. Object storage + CDN, content-addressed

- **Cloudflare R2:** $0.015/GB-month standard storage (10 GB-month free), Class A $4.50/M (1M free), Class B $0.36/M
  (10M free), **egress free** [R1]. For game assets (read-heavy, egress-dominated) this is effectively the floor.
- **Content addressing:** name files by hash (`/<sha256>.ext` or `/<game>/<buildHash>/…`), and serve with
  `Cache-Control: public, max-age=31536000, immutable`. Publish a small, short-TTL **manifest** that maps the game version to
  hashes. This gives free rollback, dedupe across versions, and makes CDN purges unnecessary. Same model as jsDelivr's
  exact-version permanence [J1].
- **If the shell or game ever runs cross-origin isolated** (pthreads, see E1), every cross-origin asset needs CORS
  or `Cross-Origin-Resource-Policy: cross-origin`. Confirm the CDN preserves CORP [C1]. Another reason to serve game
  assets from the **same origin (or same-site)** as the game iframe.

## 6. Licence / attribution for redistributed assets

### CC BY (4.0)
- Attribution must retain creator ID, copyright notice, licence notice, disclaimer notice, and a URI/link where
  reasonably practicable, plus an indication of whether the material was modified. It may be satisfied "in any reasonable manner
  based on the medium" (e.g. an in-game credits screen + a `CREDITS`/`LICENSES` file in the build) [L1] (licence text;
  not fetched this session, so verify wording).
- Platform implication: re-hosting a game's CC-BY assets makes the **platform a redistributor**. The game page/credits must
  carry the attribution, so the publish manifest should require a `licenses` section.

### ODbL (OpenStreetMap-derived data)
- **Produced Work vs Database:** OSMF guideline: "if the published result of your project is intended for the
  extraction of the original data, then it is a database and not a Produced Work". Rendered images/maps are usually Produced
  Works; database dumps are not [L2].
- **Share-alike:** a Produced Work may be under any terms. But if you publicly use a Derivative Database **or a Produced
  Work from a Derivative Database**, you must offer recipients the derivative database (or a diff/method) under ODbL
  (ODbL §4.6) [L3][L4]. Non-trivial combinations with other data trigger share-alike on the combination [L4].
- **Games specifically:** no definitive OSMF ruling was found. An OSM help thread on "game maps generated from OSM" is
  unresolved [L5]. Attribution guidelines allow a **splash screen on application startup** (snapshot text says legible
  and visible for at least 5 s) and probably in-game/credits options. The current adopted text was not verified [L6].
- **Practical rule for the platform:** (a) the game shows "© OpenStreetMap contributors" + the URL
  openstreetmap.org/copyright on splash or credits. (b) If the build ships OSM-derived data files (any extractable
  JSON/CSV/SQLite/Lua tables inside the `.love` zip), treat them as a Derivative Database. Publish them (or the
  extraction recipe) under ODbL, e.g. in the game's repo, and link it from the game page. (c) Note that a `.love` is a
  plain zip, so "not intended for extraction" is weak if data sits there in readable form. Get legal review if
  commercial **[interpretation, not legal advice]**.

## 7. Recommended external-game asset policy (draft for the spike)

1. **Tier A (small, public, permissive):** assets live in the game repo. The platform's publish job copies the pinned SHA
   into the platform bucket. Never hot-link raw/Pages/jsDelivr from production.
2. **Tier B (heavy, >100 MB files or big totals):** the game keeps them in LFS or Release assets (source of truth). The publish
   job pulls them server-side once per version into the bucket. LFS bandwidth then costs one pull per publish, not per player.
3. **Tier C (private repos/forks):** same as B, using a server-side read token in CI only.
4. Every publish emits a manifest: `{gameId, sourceRepo, sourceSha, files:[{path, sha256, size, url}], licenses:[…], attribution:[…]}`.
5. Budgets aligned with portals: initial download ≤20–50 MB (CrazyGames), lazy-load the rest. Runtime (~5 MB LÖVE wasm, see E1) is
   shared across LÖVE games and cached once.

## Sources
- [G1] GitHub docs, About large files (50/100 MiB, repo size): https://github.com/github/docs/blob/main/content/repositories/working-with-files/managing-large-files/about-large-files-on-github.md ; variables https://github.com/github/docs/blob/main/data/variables/large_files.yml
- [G2] GitHub changelog, Updated rate limits for unauthenticated requests (2025-05-08): https://github.blog/changelog/2025-05-08-updated-rate-limits-for-unauthenticated-requests/
- [G3] GitHub community 429 reports: https://github.com/orgs/community/discussions/159123 , https://github.com/orgs/community/discussions/157887
- [G4] GitHub Pages limits: https://github.com/github/docs/blob/main/content/pages/getting-started-with-github-pages/github-pages-limits.md ; plan gating https://github.com/github/docs/blob/main/data/reusables/gated-features/pages.md
- [G5] Git LFS billing: https://github.com/github/docs/blob/main/content/billing/concepts/product-billing/git-lfs.md
- [G6] About releases (1000 assets, <2 GiB, no total/bandwidth limit): https://github.com/github/docs/blob/main/content/repositories/releasing-projects-on-github/about-releases.md
- [G7] GitHub Acceptable Use Policies §9: https://github.com/github/docs/blob/main/content/site-policy/acceptable-use-policies/github-acceptable-use-policies.md
- [J1] jsDelivr README (caching, restrictions): https://github.com/jsdelivr/jsdelivr
- [J2] jsDelivr Terms of Use (soft limits, prohibited use, games OK): https://github.com/jsdelivr/jsdelivr/blob/master/Terms%20of%20Use.md
- [P1] itch.io HTML5 docs + forum: https://itch.io/docs/creators/html5 , https://itch.io/t/144349/html5-files-limits-are-bugging-me
- [P2] Poki SDK requirements / external resources: https://sdk.poki.com/requirements , https://sdk.poki.com/external-resources
- [P3] CrazyGames technical requirements: https://docs.crazygames.com/requirements/technical/
- [P4] Cloudflare case study, Poki: https://www.cloudflare.com/case-studies/poki-games-fast-loading-worldwide
- [P5] Newgrounds submission help: https://www.newgrounds.com/wiki/help-information/content-submission/games-and-movies ; size claim from https://itch.io/post/2824755
- [R1] Cloudflare R2 pricing: https://developers.cloudflare.com/r2/pricing/
- [C1] MDN COEP / CORP: https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cross-Origin-Embedder-Policy ; https://web.dev/articles/coop-coep
- [L1] CC BY 4.0 legal code §3(a): https://creativecommons.org/licenses/by/4.0/legalcode
- [L2] OSMF Produced Work guideline: https://osmfoundation.org/wiki/Licence/Community_Guidelines/Produced_Work_-_Guideline
- [L3] ODbL 1.0 summary/text: https://opendatacommons.org/licenses/odbl/summary/
- [L4] OSMF Licence & Legal FAQ: https://osmfoundation.org/wiki/Licence_and_Legal_FAQ ; OSM-legal-talk §4.6 thread: https://lists.openstreetmap.org/pipermail/legal-talk/2020-October/008968.html
- [L5] OSM help, game maps from OSM data: https://help.openstreetmap.org/questions/78764/how-does-the-license-apply-to-my-project-if-i-generate-game-maps-from-osm-data ; legal-talk 2021: https://lists.openstreetmap.org/pipermail/legal-talk/2021-February/009059.html
- [L6] OSMF Attribution Guidelines: https://osmfoundation.org/wiki/Licence/Attribution_Guidelines ; draft https://wiki.openstreetmap.org/wiki/Attribution_guidelines/2021-06-04_draft
