# Tour brief: coach-mark tours on the real screens

Read first: `design.md` (section 8b), `src/components/tour/TourProvider.tsx` (`TourStep`, `useAutoTour`),
the two existing tours `src/lib/tours/student.ts` + `src/components/portal/CommuteHome.tsx` and
`src/lib/tours/driver.ts` + `src/components/driver/DriverConsole.tsx`, `docs/CODEMAP.md` for your portal,
and your role's guide `src/lib/guides/<role>.ts`.

## Pattern (do not change the framework)
1. Pick the **3–6 screens people use most** in your portal. One tour per screen/task, 3–5 steps each.
2. In `src/lib/tours/<role>.ts` export `<NAME>_TOUR_ID = "<role>-<screen>-v1"` and its `TourStep[]`
   (a function of `locks` when boarding methods matter). Ids: lowercase, digits, dashes.
3. Put `data-tour="<role>-<thing>"` on the **real element** (a button, a card, a tab, a stat). Never on a wrapper that
   is hidden on phones. If the element is a custom component that doesn't forward props, add a `tour?: string` prop
   that sets `data-tour` on its root (see `RowLink` in CommuteHome). Never rely on CSS classes.
4. In the screen's component call `useAutoTour(ID, steps, ready)` once, where `ready` is true when the data is
   loaded and the anchored elements are on screen (not while a skeleton shows).
5. Link it from the guide: in `src/lib/guides/<role>.ts` set `tourId: ID` on the matching task, and make sure its
   `tryHref` is the page where that tour runs (the help page then shows "Show me on the screen").

## Writing
- Title: names the thing ("Your next stop"). Description: what it does / when to use it, 30–110 characters,
  at most 2 sentences, plain words, real button names in quotes.
- Point only. Never tell people the tour will do something; never press, fill or submit anything.
- Steps for features that may be off use `when` (e.g. `ctx.locks.dynamicQr`).
- Students/teachers: never mention trip ids/codes. No placeholder data in text.
- Don't anchor inside modals/sheets that aren't open; don't add steps for features marked missing in
  `docs/PLAN.md` (R8, Phase G list).

## Don't
- Edit `src/components/tour/**`, `src/lib/guides/types.ts`, `src/components/guide/**`, or other roles' files.
- Change behaviour, layout or data fetching of the screens beyond adding `data-tour` / a `tour` prop and the hook.
- Run `next build` or git.

## Check
`npx tsc --noEmit -p .` and `npx vitest --run` (src/test/guides.test.ts checks anchors and tour links).
Report: tours (id, page, steps, anchors), guide tasks linked, anything skipped and why.
