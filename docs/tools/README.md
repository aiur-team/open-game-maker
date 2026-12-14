# Tool context docs

One doc per tool workers run (Blender, a generator, an emulator, a service): setup, flags that matter, failure modes
and what earlier tickets learned. Read the doc for every tool your ticket touches before work and append one dated
**Learnings** line per surprise, failure or retry before the PR (gm-core, Context docs). Game and pack docs live in
Open-Games (`docs/<slug>/CONTEXT.md`, `docs/packs/<pack>.md`, template in `docs/packs/README.md`).

Tools: [blender](blender.md), [emulatorjs](emulatorjs.md).
