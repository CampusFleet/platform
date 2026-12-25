# Guide brief: writing a portal's "How it works"

Framework (do not edit): `src/lib/guides/types.ts` (Guide, GuideTask, WelcomeCard, `when`, `dynamicSteps`),
`src/lib/guides/help-href.ts`, `src/components/guide/WelcomeGuide.tsx`, `src/components/guide/GuidePage.tsx`,
`src/app/api/guides/route.ts`. Also follow `design.md` and `docs/REDESIGN_BRIEF.md`.

## For each role you own
1. **Read the real screens first** (pages under `src/app/<portal>/**`, components, bottom nav `getRoleNavItems` in
   `src/components/common/MobileBottomNav.tsx`). Every step must describe what the app really does today, with the
   real button and tab names. Never describe a feature that doesn't exist or only fakes success
   (see docs/PLAN.md "R8"). If unsure, leave it out.
2. Write `src/lib/guides/<role>.ts` exporting `const <role>Guide: Guide` (e.g. `studentGuide`), `version: 1`,
   `helpHref` from `HELP_HREF`. Content:
   - `welcome`: 3–5 cards, one task each, `href` to the real screen.
   - `tasks`: 5–10 tasks in the order people need them; 3–6 short steps each; `tryHref` = an existing route.
   - `faqs`: 4–8 real "what if" questions (locked pass, missed bus, no GPS, wrong stop, scanner fails…).
   - Boarding steps must use `when`/`dynamicSteps` with `ctx.locks` (`faceId`, `dynamicQr`, `dynamicQr`, `rfid`);
     you may use `boardingWays`/`joinWays` from `@/lib/attendance`. Never hard-code a method that may be off.
3. Create the help page `src/app/<portal>/help/page.tsx`: a server component with `metadata` title
   "How it works | CampusFleet" rendering `<GuidePage guide={<role>Guide} />` (GuidePage is a client component).
   It must render inside the portal's existing layout/shell like other pages of that portal. If the portal has no
   layout (driver), copy how `/driver/settings` gets its shell.
4. Mount `<WelcomeGuide guide={<role>Guide} />` once in the portal's client layout so it appears after sign-in on
   any page of that portal (not on the help page itself is fine either way). Only the role's own portal.
5. If the portal's bottom nav or "More" sheet has room, add a "How it works" item linking to the help page in
   `getRoleNavItems` ONLY for your roles (keep max 5 dock slots; prefer the More list).

## Writing rules
- Plain, short, second person, sentence case. "Open Pass. Show the code to the conductor." Not marketing.
- Students/teachers: never mention trip ids/codes, internal ids, or staff-only screens.
- No placeholder data (no example fees, names, bus numbers presented as real). Use words like "your bus".
- Steps ≤ 120 characters each.

## Check
`npx tsc --noEmit -p .` and `npx vitest --run`. No `next build`, no git. Report: files created/changed,
tasks per role, anything you left out because the feature isn't real.

## Practice mode (learn by doing, demo data)
Each guide also gets **practice scenarios**: short scripted runs of the main tasks on demo data, in a full-screen
player with a "Practice — nothing is real" banner (`src/components/guide/practice/PracticePlayer.tsx`).
Reference: `src/components/guide/practice/student.tsx` (`student-board`). Follow it exactly.
- Write scenarios in `src/components/guide/practice/<role>.tsx` (file and export already exist, e.g. `driverPractice`);
  ids `<role>-<task>`; link them from guide tasks with `practiceId`.
- 3–6 scenarios per role, the tasks people do most (e.g. driver: start trip, arrive at stop, SOS, end trip).
  4–7 steps each. Every step: a mock screen built with `PracticeScreen` + kit components that looks like the real
  screen (same button words, same order), one `PracticeTarget` around the control to press, a coach line naming it
  ("Tap “Start trip”"), optional `why`. Steps advance only when the user presses the target. Include at least one
  "what if" branch where useful (e.g. wrong code → error message → try again).
- Demo values only from `@/lib/guides/demo-data` (`DEMO`); add new demo values there only if needed, clearly fake
  ("Practice …", "Demo …"). Never real names, buses, fees or ids.
- Practice screens must not call `fetch`, `store`, the router, timers that change real state, the camera, GPS or audio.
- Boarding/scan steps follow `ctx.locks` (as in the reference).
- `realHref` = the real screen to open after finishing.
