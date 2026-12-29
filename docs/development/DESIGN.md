# Interface design

What a Galroon screen is meant to feel like, and the parts it is made of. Read it before adding or changing one.

## What it is for

The person's month: a batch of new works lands on the NAS, gets matched and filed, is found instantly when they want to
play, and is browsed for the next thing to enjoy. Galroon manages and gathers; it does not launch games. Every screen
should make the next step of that month obvious, and say nothing about how the software works inside.

## Look

- Ink on a near-neutral ground. Colour comes from the covers. One solid primary button in a view at most.
- The accent marks selection, focus, links and progress. Status colours mark status only.
- One surface with rows divided by a hairline, or no surface at all. No cards inside cards.
- Vertical space is scarce. The page bar holds the title, one short fact and the page's actions; nothing repeats them.
- Text is short and concrete, in sentence case. A hint appears only where someone would otherwise get it wrong.
- Long paths keep the end, which tells folders apart, and show the whole on hover.

## Behaviour

- A row has at most one labelled button, for the likely next step. The rest is in its menu, destructive actions last.
- An empty state says what the place is for and offers the next step. Loading keeps the shape of what is coming. An
  error appears where it happened, in words that say what to do.
- Nothing on screen jumps when data refreshes: covers stay, lists keep their place, unsaved text is never replaced.
- Anything that moves files shows from where to where first, and can be undone.
- Everything works in light and dark, in all four languages, from a 390 px phone to a wide monitor, by
  keyboard alone, and without motion for those who ask for none. Text has a contrast of at least 4.5.

## Motion

Motion shows what just happened: where something came from, where it went, what was touched.

- A work's cover travels between its card and its page. The sidebar stays where it is.
- Works glide to their new places when they are sorted or dragged. After a filter most of them are others, so the new
  ones come up in place instead of flying over each other. A marker slides to the new choice. The last answer stays,
  faded, until the next one is in, so nothing is blank in between.
- One page leaves before the next can be read, and light and dark change in one frame: two things are never read
  through each other.
- What is pressed gives way a little; a cover under the mouse leans toward it. What is closed leaves, only faster.
- It takes 0.1 to 0.45 seconds and never holds anyone up: the new page can be used while it is still arriving, and
  refreshed data alone moves nothing.
- `src/ui/motion.ts` has the parts for it (`pass`, `useSettle`, `useGlide`, `leave`). They do nothing for people who ask
  for less motion, so the page has to be right without them.

## Pictures

A picture that fills a frame of another shape is laid out whole and clipped by the frame (`src/ui/picture.ts` and the
`data-fitted` rule in `ui.css`), not cropped with `object-fit: cover`: Chromium samples a cropped picture pixel by pixel,
and small covers come out jagged. One that is already here appears at once; one that has to be fetched comes up over
the drawn cover.

## Parts

| Where | What |
| --- | --- |
| `src/styles/tokens.css` | Colours, type, radii and motion for both themes |
| `src/ui/` | Buttons, menus, drawers, notices, empty states, covers. Extend it when a second screen needs the same thing |
| `src/app/` | The shell and shared state: catalog, navigation, preferences, dialogs, toasts |
| `src/features/<area>/` | One folder per area, with its tests |
| `src/styles/<area>.css` | One stylesheet per area. A test refuses two areas that style the same class |
| `src/i18n/` | English, Traditional and Simplified Chinese, and Japanese, always all four |

Side panels use `Drawer`, which is a native modal dialog: focus, Escape and the page behind it are taken care of.

`tests/ui` photographs every screen in the states above and runs the main flows. Look at the pictures of a change before
asking for a review; [CONTRIBUTING](../../CONTRIBUTING.md#seeing-the-interface) says how.
