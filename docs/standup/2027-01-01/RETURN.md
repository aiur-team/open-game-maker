# Open Game Maker | Return notes from the January 1 stand-up

[Original voice handoff](README.md) · [Decision record](#decision-record) · [Editor walkthroughs](#editor-walkthroughs) · [Research assignments](#research-assignments) · [What to bring back](#what-to-bring-back)

**For the OGM research agent and coordinator, January 2, 2027 UTC.** The owner wants to use the product all the way through. Start by finding what already works. The owner has already seen most of the proposed editor experience in Claude Design and parts of it in production. Compare the latest designs, earlier requests, the code and the behavior of a real game. Refresh the work queue, ship the missing connections and prove them in production before asking the owner to test.

The answers below use the owner's first-person perspective, condensed for a public repository. **Approved** means a decision or explicit request. **Leaning** means a preference worth investigating. **Open** means an unanswered question, a deferred choice or an unverified condition. An approved research assignment leaves its technical outcome open. The walkthroughs below are proposed checks. This call did not establish production pass results.

## Keep the owner's to-do list visible

**Coordinator.** Keep a single checklist across sessions. Link each item to its existing request or review card. Use a persistent review card if an action might get lost, or remind the owner in the usual chat. Record when it is ready, what the owner needs to do and what closes it. Keep private account and device details in the team's private records.

- [ ] **Shared conversation.** The owner plans to invite the OGM lead to the Aiur conversation in Khala. Check whether that has happened before asking again. Once connected, the leads own follow-through.
- [ ] **GitHub access.** The owner saw a report of lost access on one development machine and can help. First identify the host and check whether the issue persists. If owner action is still needed, send one precise sign-in request privately and verify recovery afterward.
- [ ] **Visual review.** Bring the OGM-wide admin request and several chat delegation treatments to the review page. Bring first-run onboarding only if research justifies a new screen. Check for existing designs and cards first. The seven editor sets still lack a decision on how to review them.
- [ ] **Phone session, later.** No date was set. Give the owner a short, ready-to-run path after agent QA proves the test game is playable and reports the state of the other requested flows. Include one real in-app review.
- [ ] **Steam Deck, last.** Ask for physical-device QA only after the team has tested as much as practical and can name the remaining uncertainties.

The owner does not need to act as the second maker, arrange the Aiur test machine or repeatedly chase the status of these items.

## First assignment for research

1. **Reconcile the record.** Read the [gap inventory](gaps.md), [screen comparisons](screens.md), [editor report](editor-kit.md), [role and resource research](resources-and-roles.md), [Aiur plan](aiur-in-ogm.md) and [coordination notes](coordination-and-khala.md). Include prior research, earlier handoffs, owner suggestions and requests from both Claude logins wherever accessible. Flag unavailable sources. Keep private transcripts private.
2. **Check the latest state.** Find each current Claude Design artifact, its approval status, the corresponding implementation, deployment version and switches. Walk the flow with a real game. Separate a missing drawing, a visual mismatch, a feature that exists but is disconnected, an unreleased change, a disabled feature and an untested claim. Capture what a user sees and what actually changes in the game.
3. **Reconcile the whole queue.** Find related issues, closed work, open PRs and pending designs before commissioning anything. Update stale scope, priority, evidence, roles, dependencies and acceptance checks. Reopen or extend existing work where appropriate. File a new ticket only for a genuine gap. Recover requests that fell out of the queue, including the drawing area, phone notifications and a real in-app review. Record the small handheld as deferred. Use the existing [research spike workflow](../../../skills/gm-research/references/spike.md) for evidence, implementation paths and cross-ticket dependencies.
4. **Get the work live.** Give each gap an owner and a next test, then take it through implementation and release under the existing rules. Record the version and outcome. A merged change, a draft build, a sample-data screenshot and a successful production walkthrough answer different questions.
5. **Update the stand-up skill if needed.** Make this reconciliation, ticket refresh, reprioritization and persistent owner checklist part of every return. For voice, ask one question at a time with brief context and a recommendation. Let the owner finish. Pause on request. Acknowledge briefly without routinely restating answers. Give a recap when asked. Preserve both the immediate problem and the broader wish. Never treat a skipped question or agreement with a description as approval.

Keep the standing product priorities of editor, Settings including admin, catalog and New Game. Game bugs take priority only when they break a game. The first playable game is the immediate end-to-end check. The complete milestone order remains a proposal.

## Decision record

### Seven main questions

**1. Is Make → Edit → Share → Rely on it → Open it up the right order? — Open**

I’ll do the phone run later. First find the gaps and get these flows working. We discussed the first milestone in depth. The rest of the order was left open.

Keep the proposed order as the working default from the original handoff. Make covers voice, a playable game and an in-app review. Edit covers a live Goblin Cellar change through chat, preview and approval, plus Settings. Share covers independent copies and accepted contributions. Reliability covers startup, controls and hosting recovery. Opening up covers independent installation and an outside agent making a game.

**2. When can you do the 20-minute phone test? — Open**

I’ll do that later. I want the agents to identify where things don’t work as anticipated, described or designed before I do the end-to-end test.

The owner liked the suggestion to wait for a playable test build and the next update. No appointment or proof of completion came out of the call.

**3. Pause new shared editor parts until a game uses the existing ones? — Approved**

Yes. Get the existing tools integrated. I’ve seen a lot of good designs and some of them in the app, but I haven’t seen the whole experience work together.

Finish the two agreed chat pieces, buttons under answers and marks on suggestions. Start with Goblin Cellar. The original report counted 12 of 14 shared parts built and no released game using them. Recheck that count. The later Blobs requests specify real use cases for the existing work. Research missing capabilities now and sequence them around the integration priority.

**4. Should the agent choose 2D or 3D? — Leaning**

Let the idea guide the visual choice. I’d like a sane default where a functionally 2D game can live in a 3D environment, with the camera and movement constrained. I want tools and features to carry over between games. Keep existing and imported 2D games welcome.

The shared foundation is a research direction. No mandatory engine migration was approved.

**5. How should agents find and use resources? — Approved for discovery, experimentation and shared-change review**

The library should give initial recommendations. I don’t want the quality of OGM to depend on me continually updating it. Agents should look for newer, better alternatives. Using a suitable online resource for a game shouldn’t wait on a shared catalog decision. Any change to the instance’s shared roles, skills or resources needs admin approval.

The exact ranking model, automatic adoption policy for every kind of dependency and a separate maker-specific layer remain open. See [resource discovery](#resource-discovery-and-admin-review).

**6. Should OGM run its own service using Aiur components? — Approved**

Yes. Aiur should be the software factory underneath OGM. Work out what’s ready and what needs to wait. Look for finished OGM work that saves Aiur effort, but don’t change the Aiur V1 design or give that team extra implementation work to accommodate us.

**7. May OGM run the quiet-channel login-switch drill? — Open for Aiur, ownership approved**

Khala belongs with Aiur. I used this conversation to keep track of the issue. Pass the state and research to the Aiur lead and reconcile it with my other conversation there.

The proposal was to recover every channel within two minutes without a fresh link or confirmation. This conversation did not authorize an OGM-run login switch.

### Ten follow-ups

**1. Who should be the second maker? — Approved**

This is QA work. I don’t want to have to be involved. Use the two designated test identities and dedicated in-game OGM users. Test both directions of the Git flow, including ownership and permissions. See [collaboration QA](#collaboration-qa).

**2. What happens when I edit a generated room? — Approved for an exact option, leaning on the default**

Yes, let me keep the exact room and tell me what saving does. But if I draw two rooms, I don’t want those same two rooms repeating forever. Make it clear that the game is procedural. Let my examples influence what gets generated.

The owner liked **Exact**, **Variation** and **Inspiration**, with Inspiration as a possible default. Exact preserves the design, Variation keeps defining traits and Inspiration guides the generator. Explore frequency control. Test that two examples preserve variety and that a deliberately fixed room stays intact. The default and frequency UI still need validation.

**3. Which game should follow Goblin Cellar? — Approved for Blobs as a baseline example**

Use Blobs to show what every game should get. I don’t want knobs just to have knobs. Give me useful tools for layout, controls, assets, chat and music. I can prototype a new mode and ship it directly.

Drop the suggested gentle-to-chaos slider and fall-time curve from the assumed scope. The voice agent floated a dedicated mode editor. The owner chose the baseline example instead. The owner described two layers in detail and left a possible third undefined.

**4. Should agents automatically start spending a new studio’s allowance? — Open**

Have OGM recommend the simplest setup after it understands Aiur’s components. Find out what’s already configured before the UI even exists. I’m open to budgets in the UI. A guided chat and checklist might be over-engineering.

Research was requested. Automatic activation, a particular limit, and a new wizard were not approved.

**5. Who provides a safe setup for Aiur’s first worker? — Approved delegation**

That’s for Aiur to coordinate. I’ll include OGM in the Khala conversation so the teams can consider testing a full factory instance for OGM. The separate machine, hard spending limit and first small task remain with Aiur. No trial was authorized here.

**6. Should a helper chat in the same folder take over the Khala seat? — Open**

No separate answer. Include the observed displacement problem and the original suggestion of explicit opt-in in the transfer to Aiur. Let that team reconcile it with the newer discussion.

**7. Does the small retro handheld still matter? — Approved**

Set it aside for now and prove Steam Deck first. Look for Valve or third-party tools that can approximate the Deck. I have the hardware and can do final QA once you’re confident.

**8. How should we review the seven editor design sets built without a recorded yes? — Open**

Skipped. The proposed review page with real screenshots and one verdict per set remains an option. Check for later decisions and existing cards. No blanket approval was given.

**9. What happens when I send a link? — Approved for proactive trials**

I’m fine with experimenting. Use the resource approach we discussed. Vet license, suitability and existing catalog entries. A same-day cataloging guarantee was not decided. A trial does not bypass the instance admin’s decision on a shared change.

**10. Offer a fresh logo after a rename? — Approved**

Yes. Offer one-tap regeneration when a game with a generated logo changes name. Leave the existing logo in place unless the maker chooses the action.

### Additional questions raised during the call

- **Should discovery look beyond the list, even when it already has a candidate? — Approved.** Find the best fit for the request and keep learning from what agents try. The shared library is a starting point.
- **May agents change roles or skills on their own? — Approved boundary.** They can propose changes. An admin must review any change to the shared instance. This supersedes the earlier tentative willingness to allow autonomous edits. A personal layer for knowledge across a maker’s games remains **open**.
- **Should a maker who links GitHub later be able to take ownership of an existing copy? — Approved.** I want a transfer flow. I don’t want to require agents to publish through the maker’s personal account.
- **Should the instance always retain a second hosted repository? — Open.** I want the admins and agents to keep working on the game and to be able to intervene. Research how to preserve that ability if GitHub access changes.
- **What should collaboration QA prove? — Approved scope.** Let the two copies live in parallel. Changes should travel in either direction according to the owners’ permissions. Have QA demonstrate it without involving me.

## Editor walkthroughs

Use these as concrete acceptance scenarios for the research pass. Look for existing implementation first, especially in the latest editor designs and production builds.

### A. Make, review and edit on a real device

1. Start from **+ New Game** with a QA user. Try dictation and two-way voice. Follow the idea, plan, selected packs, task intake and first build through to a playable game. Record the first failure if it stops. If a draft build already exists, trace it through deployment and opening from the app.
2. Answer a real review inside OGM. Check that the right agent receives the verdict, acts on it and shows the result in the same flow. Verify phone notifications separately. Keep the existing review route available until its replacement is proven.
3. Ask for a Goblin Cellar change in chat, inspect it, approve it and see it live without leaving the app. Exercise the connected room tools with actual room data. Verify the distinction between a saved room and a generated variant.
4. Walk the latest request flow and the approved six-tab Settings experience, including admin. Track all three delivery steps. Change a setting, reload and confirm that the relevant behavior changed. Report remaining old pages or placeholder controls.

### B. Prove the baseline with Blobs

**Layout and controls.** Open a playable game in the editor, use the left toolbar, toggle Play/Edit and keep the bottom chat available. Drag in-game navigation, buttons and sticks. Draw a controller and add or edit a scheme without spending tokens. Resize the browser through the layouts Blobs actually uses. Move an element at one size, then check the other sizes and return to the first. Keep resolution-specific changes isolated. Investigate which layout rules OGM can provide by default and which the game must declare. Place an issue note on the game itself and check that chat retains the location and relevant view.

**Catalog and attachments.** Open the full catalog from the editor. Start with assets in use visibly selected and filtered. Show related alternatives and distinguish unused assets. Exercise single and bulk selection, thumbs up, thumbs down and notes, including music and sound effects. Add several reviews, watch the attachment stack grow in the chat composer, reopen earlier items and check that each note remains bound to its asset.

**Two distinct ways to use an asset.** Test both.

- Drag a supported asset out of the catalog into the game. Confirm the game actually receives the asset at the intended location. Switch to Play, verify the expected behavior and reopen the game to check the saved result.
- Find a lightning or flame effect the game does not use. Give it a thumbs up, name the intended fighter in a note and send that attachment in chat. Verify that the intake, task and implementation keep the right effect and fighter. Test the result in Play.

**Conversation and delegation.** More detail about that lightning effect should stay with the same conversation through intake, ticket writing, implementation and visible progress. If the maker asks for unrelated work, show which request became a separate task, who is doing it and how to open its conversation. Keep the first thread intact.

Request several Claude Design options for review. One owner suggestion is a task card in chat that shrinks and travels into the top-right task menu. The menu briefly expands and contracts. Opening it reveals the task and its own chat. Compare other treatments that make the same handoff clear. The animation is an example, not a selected design.

### C. Ship game-aware controls alongside features

Give agents a way to expose a game's actual contexts through standard forms in the editor tool list. Build these controls when the gameplay feature ships. Once the mapping exists, routine changes should work directly without prompts or token use.

- **Music.** Inspect how Blobs chooses tracks. Display the real randomized pool and any distinct groups that exist, such as versus, endless or fighter-specific music. Do not invent modes or assume a fixed number of songs. Let the maker view, add, remove and replace tracks per group. Verify the correct pool is heard in Play and other contexts remain unchanged.
- **Catalog entry point.** Adding music opens the narrowest common category with the current selections marked. For one artist, open that artist. For mixed artists, open Music. Keep the normal review and chat path for requests beyond the form.
- **Controls.** If the game separates menu and gameplay input, expose those schemes independently. Test direct edits, persistence and the switch between contexts. Ordinary controller creation belongs in the baseline.
- **Implementation boundary.** Identify what works in every game, what needs a game declaration and what is genuinely game-specific. Preserve the shared UI library. Avoid duplicating controls inside each game.

## Research assignments

### Shared engine direction

Check which starter a new game actually receives and which editor features disappear with that choice. Prototype a functionally 2D example on the shared foundation with an appropriate camera and constrained movement. Compare pixel fidelity, startup and performance on modest phones, and whether lighting, particles, physics, maps and later camera changes can share the same tools. Preserve an import path for existing 2D games. Recommend a default and how the agent should explain its choice. Keep the visual decision separate from access to reusable capabilities.

### Resource discovery and admin review

**Intake and implementation have different jobs.** Intake should understand the feature, identify likely roles and skills, research the relevant files and tag the ticket. It may include good references. The implementation agent should receive a useful starting context even if intake has no library suggestion or picks an imperfect role.

1. On agent startup, use Aiur’s cascading context where available. Roles bundle skills. Skills supply workflows and may point to resources. Search a common catalog using the maker's request, game engine, style, dependencies and assigned skills. Examine how well the existing entries map to skills. Avoid making one skill the only way to find a library.
2. Compare the best local candidates with current alternatives. A good existing entry should not shut down discovery. Check fit, license, platform, maintenance, performance and evidence from actual use. Agents can try promising tools. Record useful findings, dates and limitations so the owner need not maintain the list.
3. Reuse the search tests in [#5196](https://github.com/aiur-team/open-game-maker/issues/5196). A browser pixel game requesting rain should surface a suitable browser effect. Wet Pixels is a Godot candidate even if it appears in the pixel art skill. Check water reflections, ambiguous requests and missed role labels. Inspect the actual prompt received by the worker. Recheck old tickets, game repositories, launcher consistency and the two previously lost links.
4. Distinguish the OGM baseline, instance additions and use within a game. Research CLI support for listing the effective configuration and proposing local additions or edits to roles, skills and resources. Show where values came from and how upgrades handle conflicts. A maintainer can selectively bring an instance discovery back into core. Keep promotion explicit.
5. **Every instance-wide deviation requires admin approval.** A game agent can use an appropriate tool within its normal rights, whether or not the tool appears in the shared list. Publishing a shared entry or changing how other makers’ agents operate goes through an OGM-level request with a reviewable diff. Use that rule on private and future public instances alike. No family-specific bypass. Test that a maker can propose a change, that peers see no effect before approval and that rejection leaves the shared configuration intact.
6. Request a Claude Design view for these instance-level requests, labeled and filterable outside the scope of any one game. Show what changes, who is affected and how an admin accepts or declines. Compare against existing request screens before drawing.

### Collaboration QA

OGM should expose familiar game actions over real Git history. Check the live path as well as the Git records. The existing [collaboration plan](https://github.com/aiur-team/open-game-maker/issues/4912) describes independent repositories with shared ancestry and explains the private-fork lifetime problem. Confirm whether each path uses a separate repository, a folder in a shared repository, or a branch. Check where custom offer and parent tracking remains necessary. The desired behavior is clear. The GitHub mechanism needs evidence.

- **Start without personal GitHub.** From a clean install, verify how an admin authorizes repository creation and pushes. One instance integration should suffice. Maker A owns the original. Maker B, with no linked GitHub or email requirement for this copy flow, makes an independent copy attributed to B. A and B can develop in parallel. Ordinary users cannot edit each other’s work directly. Preserve authorized admin intervention.
- **Prove both directions.** Trace branch, commit and common ancestor. B pulls an upstream change from A while retaining local work. B then offers selected changes back. A can inspect, decline or accept. Try conflicting edits, scene data, assets and rights restrictions. Show conflicts and omissions explicitly. Verify history, independent playability and the released result. Check real branch behavior for versions, including privacy rules for unreleased work.
- **Link later.** Test a new linked maker and one who links after creating a copy. Offer a real ownership transfer of an existing repository where possible. Verify history, attribution, asset eligibility and access before and after. Distinguish account linking from signing in, owning a repository and granting the instance permission to work on it.
- **Separate ownership from publishing.** Authorized agents should use the instance’s GitHub identity within the maker's OGM permissions. They need not publish as the maker. Confirm admins and authorized agents can still fix, build and release the game after a transfer. No sharing of personal credentials.
- **Handle revocation honestly.** A personal repository owner can withdraw access. Test that loss on a disposable repository and recommend a recovery and moderation path. A retained instance copy and a continued-access condition were suggestions. Neither was selected. Reconcile the single-account preference with the organization and role-mapping tradeoffs already in [#4916](https://github.com/aiur-team/open-game-maker/issues/4916). Identify what happens if the maker unlinks, removes the App or deletes the repository.

Use the two designated QA identities and separate OGM test users. Confirm which test accounts are available from the private team setup before running the test. Check the implementation around `services/api/src/forks/service.ts`, `services/commit/src/ops/fork-game.ts`, `services/commit/src/ops/create-game-repository.ts` and `services/commit/src/offer-carrier.ts`. A code path alone does not prove that makers can use it in production.

### Aiur integration and the Khala handoff

**OGM lead and Aiur lead.** In the shared Khala conversation, produce a component map. For each capability, name the OGM code in use, the corresponding Aiur V1 component and version, readiness evidence, remaining gaps, responsible team, next migration step and verification or rollback plan. Distinguish ready to adopt, wait for hardening, and possible reuse from OGM.

Include chat runners, intake, chat routing, ticket creation, agent coordination, roles and skills, model selection, account-level usage and metering, budgets, monitoring, analytics, request flows and worker startup. Trace a real conversation from message to work and back. Find local replacements and hard-coded assumptions. Confirm what actually runs today.

**Aiur lead.** Look for completed OGM work that satisfies an existing V1 requirement and saves effort. Candidates include one-way and two-way voice, chat and request interactions, ticket backgrounds and thumbnails inherited by related work. For compatible UI, explore neutral defaults that OGM can restyle without losing its current experience. If implementations differ, keep the planned Aiur component and let OGM wrap it later. Preserve the V1 spec and roadmap.

**OGM lead.** Keep one OGM installation and service with one authority for starting work. Adopt ready components incrementally at known versions. Check behavior before upgrading and avoid dispatching a task twice. Keep current OGM behavior working while V1 matures.

**Aiur owns Khala and worker testing.** Pass along prior findings, including reconnect versus listener expiry, helper seat displacement and client-version drift. Reconcile with the Aiur voice notes. Aiur decides the drill and coordinates any trial, including the possibility of a full OGM factory. Do not start a paid worker based on this handoff.

### First installation and handheld QA

- **First-time admin.** Inventory what the installer has already done before the UI is reachable. Map GitHub setup, model and provider sign-in, safe handling of keys, known allowances, budgets, editable defaults and explicit activation to Aiur’s configuration. Separate what must happen outside the app from the minimum useful UI. Recommend when to ask for permission to spend and how to enforce limits. If genuine setup remains, consider optional two-way help or a checklist after model connection for advanced hosting or factory settings. Present a Claude Design option only where it adds value.
- **Steam Deck.** Research Valve and third-party testing options. Start with existing handheld work. Identify what can be exercised for the full web app, including viewport, scaling, controller focus, menu navigation and play. Document what the test environment cannot reproduce. Give the owner a short physical-device checklist after QA is confident.

## What to bring back

Start with the existing work below. These links are leads for reconciliation, not a claim that a ticket is current or a feature has shipped.

- **Make and review** — [first playable #3256](https://github.com/aiur-team/open-game-maker/issues/3256), [voice #3258](https://github.com/aiur-team/open-game-maker/issues/3258), [first-build status #5184](https://github.com/aiur-team/open-game-maker/issues/5184), [in-app review #1124](https://github.com/aiur-team/open-game-maker/issues/1124), [phone parity #1133](https://github.com/aiur-team/open-game-maker/issues/1133) and [notifications #34](https://github.com/aiur-team/open-game-maker/issues/34).
- **Editor and settings** — [shared parts #4475](https://github.com/aiur-team/open-game-maker/issues/4475), [chat actions #4461](https://github.com/aiur-team/open-game-maker/issues/4461), [editor parity #4816](https://github.com/aiur-team/open-game-maker/issues/4816), [tasks #2957](https://github.com/aiur-team/open-game-maker/issues/2957) and [Settings #5123](https://github.com/aiur-team/open-game-maker/issues/5123).
- **Assets and audio** — [catalog #1504](https://github.com/aiur-team/open-game-maker/issues/1504), [catalog parity #4815](https://github.com/aiur-team/open-game-maker/issues/4815), [VFX #3931](https://github.com/aiur-team/open-game-maker/issues/3931), [editor playback #4428](https://github.com/aiur-team/open-game-maker/issues/4428), [track controls #4447](https://github.com/aiur-team/open-game-maker/issues/4447) and [controller access to Music #4970](https://github.com/aiur-team/open-game-maker/issues/4970).
- **Resources** — [searchable list #5196](https://github.com/aiur-team/open-game-maker/issues/5196), [routing #1627](https://github.com/aiur-team/open-game-maker/issues/1627) and [search #4729](https://github.com/aiur-team/open-game-maker/issues/4729). Check whether the existing plan covers instance governance and external discovery.
- **Git and installation** — [repository separation #4047](https://github.com/aiur-team/open-game-maker/issues/4047), [offers #4912](https://github.com/aiur-team/open-game-maker/issues/4912), [GitHub identity #4916](https://github.com/aiur-team/open-game-maker/issues/4916), [shared repository setup #4709](https://github.com/aiur-team/open-game-maker/issues/4709), [clean install #4699](https://github.com/aiur-team/open-game-maker/issues/4699) and [handhelds #2933](https://github.com/aiur-team/open-game-maker/issues/2933).

Return a short, linked report to the coordinator.

1. **Evidence per flow** — owner intent, latest design and approval, code or PR, deployed version and switches, steps tried, expected and observed result, and evidence. Mark anything inaccessible or untested explicitly.
2. **Ticket changes** — updated, reopened or new tickets, dependencies, next implementer and release order. Explain any genuinely missing coverage. Carry implementation through to production verification.
3. **Decisions still needed** — show only the choices that affect work, with the recommended default and relevant visual review. Keep the full milestone order, phone timing, procedural defaults, engine choice, permission recovery, onboarding and seven-set review method open where indicated.
4. **Owner checklist and cross-team receipt** — maintain the private action list, record what Aiur received and what it owns, and say when the owner’s phone and Deck tests are ready.
