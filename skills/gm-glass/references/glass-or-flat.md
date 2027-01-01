# Glass or flat

**Glass is for what you press and what floats. Flat is for what you read.**

Glass means the shared edge, the narrow light at the edge and the blur (#5022). Flat means a plain fill, with at most one thin even line.

## Which one

Ask in this order and stop at the first yes.

1. **Is it inside a glass surface already?** Flat. Glass never sits on glass. A round button, or the one main action, may still stand out by its color.
2. **Do you type into it?** Flat.
3. **Does it float over something that moves or scrolls,** such as a game, a page or a map? Glass.
4. **Does pressing it do something or open something?** Glass.
5. **Everything else** is there to be read: flat.

| Part | Look |
| --- | --- |
| Main action: Play, Send, Create | Filled in its color, with the glass edge. One per screen or sheet |
| Other buttons that stand alone | Glass, no color |
| Round icon buttons: Back, Menu, Close | Glass |
| Cancel, Skip, and buttons inside a form or a row | Flat |
| Cards that open something: a game, a task, an asset | Glass edge around a plain fill, the picture stays clear |
| Sheets, dialogs, menus, toasts, bars over a game | Glass outside, flat inside |
| On-screen controls the app draws over a game | Glass |
| Lists: settings, people, files, versions | One flat card, thin lines between rows. No edge on a row, also when the row opens something |
| Information: numbers, progress, credits, help, empty states | Flat, or straight on the background |
| Status labels, tags, counts | Flat color with a word |
| Input boxes, notes, search, message box | Flat |
| Chat bubbles | Flat |
| Tables, code, long text | Flat |

## Rules that go with it

- **An information card must not look like a button.** If nothing happens when you press it, it gets no glass edge.
- **Color carries meaning, glass doesn't.** Waiting on you, selected, focused and error keep their colored edge, on glass and on flat.
- **One main action.** When two filled buttons compete, one of them becomes plain glass.
- **Text never sits on the light at the edge,** and stays readable on every background the glass can float over.
- **No new kinds.** A part comes from the shared library. If neither look fits, ask before drawing a third.

## What is Kevin's own word

- Glass edge and narrow light: "looks good" (Dec 30, #5022). "set it everywhere that has glass" and "don't convert flat areas in glass tho" (Dec 30).
- Buttons and calls to action are glass, information and lists are not: his examples (Dec 30).
- Flat input boxes (#3913), no gray gradients on cards (#3385), filled action buttons (#3893).

The rest applies those to the other parts.

## Existing screens

New work follows this page. A part that is on an approved design and looks different stays as it is until Kevin has seen it both ways: list it in #5022.

## Checks

- `apps/web/src/components/glass/glass-edge.test.ts` fails on an own copy of the edge or the shine, and on a flat part that gains the edge. `glass-edge.surfaces.json` beside it lists every part that has the edge: a new glass part is added there on purpose.
- `apps/web/e2e/glass-edge.spec.ts` measures the light round a drawn circle against the approved numbers. The library page `/settings/tools/ui` shows the edge on a dark, a colorful and a light ground.
