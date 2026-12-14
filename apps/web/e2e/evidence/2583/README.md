# Settings and Admin wave 4 parity

Each PNG pairs the [approved canvas export](https://github.com/its-everdred/open-game-maker/tree/16d233147bd4f0c1aa1b06b7e222515045ca26e7/docs/design/ux-canvas), version `1797064806-1ffe`, with the running app and a pixel diff amplified 3×. The app used local Better Auth sessions, seeded SQLite records, Chromium software rendering, reduced motion and one device pixel per CSS pixel.

| Artboard | Viewport | Comparison |
| --- | --- | --- |
| Settings | 390 × 844 | [Settings](settings-phone.png) |
| Admin | 390 × 844 | [Admin People](admin-phone.png) |
| Users | 390 × 844 | [Users](users-phone.png) |
| UsersInvite | 390 × 844 | [Invite](users-invite-phone.png) |
| UserType | 390 × 844 | [User type](user-type-phone.png) |
| UsersLandscape | 844 × 390 | [Users landscape](users-landscape.png) |
| Access | 390 × 844 | [Game Access](access-phone.png) |
| AccessLandscape | 844 × 390 | [Game Access landscape](access-landscape.png) |
| ProdSettingsLandscape | 844 × 390 | [Settings landscape](settings-landscape.png) |
| ProdSettingsDesktop | 1440 × 900 | [Settings desktop](settings-desktop.png) |
| ProdAdminDesktop | 1440 × 900 | [Admin desktop](admin-desktop.png) |

App-only tablet captures at 820 × 1180 and 1180 × 820 cover Settings, Admin and Users. The compact header keeps Back and Menu centred on the same row. Settings has the approved Maker label and mirrored touch-button glyphs. The Admin, Users and Access cards use the same divided list and role avatars as the library preview at `/admin/ui#navigation`.

## Remaining differences

- **Settings.** The recorded Prod choice keeps the inline account, role and View as controls, text scale, Resources, Activity when available, and Sign out. The canvas phone composition still shows Sound, Voice, meters and Credits. The landscape and desktop Settings capture uses the approved Prod layout.
- **Admin.** The People page replaces Oversight on all viewports. The archived desktop Prod artboard still shows the older Admin navigation and data. Desktop keeps the approved app header and navigation with People in place of Oversight. Day-to-day usage, member counts and live activity come from the signed-in API.
- **Users and Invite.** The shared Prod glass rim is brighter than some canvas edges. Pending users retain their type sheet with Resend and Remove. The plus orb stays available in landscape so it can focus the email field. Addresses and roles come from the local directory.
- **User Type.** Remove user and Done use the approved red and blue fills and glow. The confirmation protects the live remove action. The app's fixed Menu orb remains visible over the scrim.
- **Game Access.** The recorded Prod choice preserves the real in-place game cog and icon controls, including the landscape rail. The wave 4 cards, role avatars and Maker label apply inside that layout. A pending user remains manageable from a separate Invited card. The reference uses illustrative access values.

## Signed-in flow

The local flow signs in through a real magic link, opens Admin from the Menu, and uses the Invite shortcut from Admin and Users. It writes a role change to SQLite, retains the invite email and role through rotation, and checks the local mail outbox. Cancel preserves the pending user and Confirm removes that allow-list entry.
