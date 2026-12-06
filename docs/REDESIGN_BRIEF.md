# Redesign brief (Phase R): rules for rewriting a screen

Read first: `design.md` (the standard), `src/components/ui/index.ts` (the kit), `src/components/AGENTS.md`, root `AGENTS.md`.

## Goal
Rewrite the **presentation layer** of every component in your scope so it follows `design.md` v2.
Behaviour must not change: same props and exports, same data fetching, API calls, request bodies, state logic, routes and permissions.

## Must do
1. Build with `@/components/ui`: `Button`, `IconButton` (label required), `Field` + `Input`/`Select`/`Textarea`, `Card`/`CardHeader`, `PageHeader` (one h1 per page), `Badge`, `Stat`, `Alert`, `Skeleton`, `EmptyState`, `Segmented` (give it `label`), `Sheet`. Replace hand-written equivalents.
2. Tokens, not palettes: `bg-background`, `bg-card`, `bg-subtle`, `text-foreground`, `text-muted-foreground`, `border-border`, `border-input`, `bg-primary`/`text-primary`, `brand-*` for tints, `success|warning|danger|info` (+ `-soft`). Remove raw `gray-*`, `zinc-*`, `slate-*`, `blue-*`, `indigo-*`, `emerald-*`, `rose-*`, `amber-*` where a token exists. Dark mode then comes from the tokens; drop duplicated `dark:` classes.
3. Type scale only: `text-xs` (12) labels, `text-sm` (14) body, `text-base` (16) section titles, `text-xl sm:text-2xl` page title, `text-2xl font-bold tabular-nums` big numbers. No `text-[Npx]`. Weights 400/500/600/700; `font-black` only for a boarding-pass bus number.
4. Replace every `alert()` with `useToast()` and every `confirm()` with `await useConfirm()({ title, message, confirmLabel, destructive })` (make the handler `async`). No `prompt()`: use a `Sheet` with a `Field`.
5. Touch targets ≥ 44 px on phones (kit `md`); icon-only controls via `IconButton`; ≥ 8 px gap between targets.
6. Clickable `div`/`span` → `button` or `Link`. Every `img` has `alt` (empty `alt=""` if decorative). Every form control has a label (`Field`) and proper `type`, `autoComplete`, `inputMode`.
7. Status = icon or word + colour, never colour alone.
8. Loading: `Skeleton` shaped like the content; keep old data visible while refreshing. Empty and error states via `EmptyState` / `Alert` with a next action.
9. Remove decoration: infinite `animate-pulse/bounce/ping` (keep one small live dot only where data is live), `backdrop-blur` (header/nav only), `shadow-xl/2xl` (cards `shadow-sm`), gradients, `rounded-3xl`/`rounded-[N]` (cards `rounded-2xl`, controls `rounded-xl`), `uppercase tracking-*` labels.
10. Mobile first at 360 px: single column, `min-w-0` + `truncate` on flex children, no fixed widths without `max-w-[calc(100vw-2rem)]`, `dvh` not `vh`/`h-screen`, tables become stacked cards below `sm`.
11. Files over ~600 lines: split into smaller components in the same folder (e.g. `XView.tsx` + `XList.tsx` + `XForm.tsx`), keeping the original default/named export where it was.
12. Copy: plain, short, sentence case. Never show `trip_id`/`tripCode` to students or teachers. Never show placeholder data as real ("Not set" or an empty state instead).

## Must not
- Edit files outside your scope, `src/lib/**`, `src/app/api/**`, `src/components/ui/**`, `src/middleware.ts`, config, migrations. If the kit is missing something, write it down in your report instead.
- Change behaviour, API contracts or remove features. If something looks like a bug in logic, report it; don't fix it silently.
- Run `next build`, `git` commands or `rm -rf .next`. Use `npx tsc --noEmit -p .` (filter output to your files) and `npx vitest --run`.

## Report back
Files changed, files split, alerts/confirms replaced, anything not finished, kit gaps, suspected logic bugs (file:line).
