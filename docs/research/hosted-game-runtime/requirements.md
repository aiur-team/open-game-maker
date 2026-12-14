# Requirements

- **REQ-1 (decided):** A compatible browser runtime release can ship without rebuilding or republishing a migrated game. R1–R4 and R11.
- **REQ-2 (decided):** Existing self-contained builds remain playable; declared builds select a supported major and minimum release. Host current, N-1, and any older major still required by retained builds. R1–R4, R11.
- **REQ-3 (decided):** Runtime compatibility is checked per version, including bridge, save, controller, network and engine identity where relevant. R1, R6–R11.
- **REQ-4 (decided):** Validate artifact integrity, deployment atomicity, rollback, CSP and opaque-origin draft isolation. R1, R2, R4, R11.
- **REQ-5 (proposed default):** Cache public immutable runtime bytes and fail closed for protected game access when offline authorization cannot be checked. Provide explicit offline recovery. R5. Existing request pass-through intentionally permits revocation; offline private play is not promised.
- **REQ-6 (decided):** Local development and game CI exercise the same API contract; build tools and game-specific content remain local dependencies. R1, R3, R5–R10.
- **REQ-7 (decided):** Inventory and migrate Blobs, Goblin Cellar, RestoreBound, Dusk Helm and House of Loki, or prove a named game has no build to migrate. R6–R10 and, if R10 finds a build, its separately researched migration.
- **REQ-8 (decided):** Measure cold and warm startup, preserve rollback and distinguish runtime-only from build-tool changes in release gating. R7, R11.
