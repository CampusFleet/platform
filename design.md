# CampusFleet Interface Standard (v2, December 2026)

This file is the rule book for every screen. It replaces the v1 "premium aesthetics" notes, which
produced most of the current problems (tiny labels, heavy blur and shadows, colour-only status,
browser `alert()` pop-ups). Code lives in `src/components/ui`; the rollout plan is in `docs/PLAN.md`
("Frontend redesign") and the component map in `docs/CODEMAP.md` ("Design system").

## 1. Sources
| Area | Standard we follow |
|---|---|
| Accessibility | WCAG 2.2 Level AA (W3C Recommendation, Oct 2023). Includes 2.4.11 Focus Not Obscured, 2.5.7 Dragging Movements, 2.5.8 Target Size 24×24 px, 3.2.6 Consistent Help, 3.3.7 Redundant Entry, 3.3.8 Accessible Authentication. |
| Touch | Apple HIG: 44×44 pt targets. Material 3: 48×48 dp. We use **44 px** for every control on phones; 24 px is the hard floor (WCAG). |
| Usability | Nielsen's 10 heuristics (review checklist, section 9); Shneiderman's 8 golden rules (design rules, section 2). |
| Tokens | W3C Design Tokens Community Group format, stable version 2025.10: one named token per decision, light and dark values. |
| HCI basics | Fitts' law (big targets near the thumb), Hick's law (few choices per screen), Miller's limits on short-term memory (no remembering codes between screens), Norman's affordances, signifiers, feedback and mapping. |

## 2. Principles (Shneiderman, adapted to a campus bus app)
1. **Consistency.** One component per job. Same word, colour and position for the same thing on every portal.
2. **Shortcuts for frequent users.** Crew and managers repeat tasks daily: put the main action first, keep last-used filters, support keyboard on desktop.
3. **Informative feedback.** Every action answers within 100 ms (pressed state), shows progress if it takes over 1 s, and ends with a clear result (toast or inline message). Never a silent failure.
4. **Dialogs that close.** Multi-step flows show the step ("Step 2 of 3") and end on a done screen.
5. **Prevent errors.** Disable impossible actions and say why; pick from lists instead of typing ids; validate while typing, not after submit.
6. **Easy reversal.** Prefer undo (toast with Undo) over "Are you sure?". Use a confirm dialog only for destructive or money actions, naming exactly what will happen.
7. **User in control.** No surprise navigation, no auto-play sound, no forced timeouts without warning.
8. **Low memory load.** Show names, not ids ("Bus 4 · Morning Pick-Up", never a trip id). Keep context visible; don't make people remember values from another screen.

## 3. Users and context
| Portal | Who, where | What that means |
|---|---|---|
| Student / teacher | Phone, one hand, walking, outdoor light, often slow 4G | 360 px first, big pass and status, works on a bad connection, plain words. |
| Driver | Phone in a cradle, glance while stopped | Huge targets (56 px), high contrast, one primary action per screen, nothing to read while moving. |
| Conductor | Phone in hand, crowded bus | Scan first, manifest second, thumb-reach bottom actions. |
| Manager / admin | Laptop and phone | Dense tables on desktop become cards on phones; filters and search persist. |

## 4. Tokens (CSS variables in `src/app/globals.css`, Tailwind names in `tailwind.config.ts`)
Use tokens, not raw palette classes, in new code.

| Token | Tailwind | Use |
|---|---|---|
| `--background` | `bg-background` | Page canvas (light grey / pure black). |
| `--card` | `bg-card` | Cards, sheets. |
| `--subtle` | `bg-subtle` | Inset areas, table headers, read-only fields. |
| `--foreground` | `text-foreground` | Body text. |
| `--muted-foreground` | `text-muted-foreground` | Secondary text (≥ 4.5:1 on card). |
| `--border` | `border-border` | All borders. |
| `--primary` | `bg-primary`, `text-primary` | Main action, links, selection (blue-600 light, blue-500 dark). |
| `--success` `--warning` `--danger` `--info` | `bg-success` … and `*-soft` | Status. Always with an icon or word, never colour alone (WCAG 1.4.1). |
| `--ring` | `ring-ring` | Focus ring. |

Brand basics: Inter, **violet** primary (`brand-*` scale, `--brand-50…950` in `globals.css`), pure-black dark mode, `rounded-2xl` cards, `rounded-xl` controls.

**Brand colour decision (Dec 2026).** Ranked on: distance in hue from the four status colours (so a button never looks like a warning or an error), contrast, dark mode, and fit for a student transit app.
| Rank | Colour | Light / dark | White-on | Nearest status hue | Verdict |
|---|---|---|---|---|---|
| 1 | Violet | `#7c3aed` / `#a78bfa` | 5.7:1 | info, 41° away | Chosen: stands apart from every status colour, youthful, strong in dark mode (7.7:1 on black). |
| 2 | Indigo | `#4f46e5` / `#818cf8` | 6.3:1 | info, 22° | Rich, but still reads as blue. |
| 3 | Teal | `#0f766e` / `#2dd4bf` | 5.5:1 | success, 12° | Fresh and transit-like, but buttons look like "success". |
| 4 | Orange | `#c2410c` / `#fb923c` | 5.2:1 | warning, 9° | School-bus energy, but buttons look like warnings. |
| 5 | Blue (old) | `#2563eb` / `#60a5fa` | 5.2:1 | info, 0° | Trusted but generic; same as info. |
| – | University red | – | – | danger, ~2° | Rejected: would read as errors. |
Info moved to sky (`#0369a1`) to stay apart from violet. Use `brand-*` or `primary` for brand; never raw `blue-*` / `indigo-*`.

## 5. Type scale (minimum 12 px; inputs 16 px on phones so iOS does not zoom)
| Role | Class | Size / weight |
|---|---|---|
| Page title | `text-xl sm:text-2xl font-bold` | 20–24 / 700 |
| Section title | `text-base font-semibold` | 16 / 600 |
| Body | `text-sm` | 14 / 400 |
| Label, caption, badge | `text-xs font-medium` | 12 / 500 |
| Big number (stats, seat, time) | `text-2xl font-bold tabular-nums` | 24 / 700 |

Rules: no `text-[8px]`–`text-[11px]`; `font-black` (900) only for the boarding-pass bus number; line length ≤ 75 characters; numbers that update use `tabular-nums`.

## 6. Layout and spacing
- 4 px grid: spacing 1 (4), 2 (8), 3 (12), 4 (16), 6 (24), 8 (32). Card padding 16 px phone, 20 px desktop.
- Content width: `max-w-screen-sm` for student flows, `max-w-6xl` for manager/admin.
- Phones: single column; desktop tables collapse into stacked cards below 640 px.
- Heights: `dvh`, never `vh`/`h-screen`. Fixed bottom elements add `env(safe-area-inset-bottom)` and sit above the bottom nav.
- No fixed pixel widths without `max-w-[calc(100vw-2rem)]`; flex children get `min-w-0` + `truncate`.

## 7. Components (only these; extend them instead of hand-writing)
`Button` (primary, secondary, ghost, danger; sizes sm 36 px desktop-only, md 44 px, lg 56 px), `IconButton` (label required),
`Field` + `Input`/`Select`/`Textarea` (label, hint, error wired with ids), `Card`/`CardHeader`, `Badge`, `Stat`,
`Segmented` (tabs, arrow keys), `SelectMenu` (dropdown: APG select-only combobox, top-layer list that flips above the trigger), `Sheet` (dialog / bottom sheet), `ConfirmDialog` (`useConfirm`), `Toast` (`useToast`),
`Alert` (inline banner), `Skeleton`, `EmptyState`, `PageHeader`, `InfoTip` (ⓘ popup tip, 7b).

## 7b. Popup tips (ⓘ) and short descriptions
Screens stay simple: the line under a heading is optional and at most one short line (about 8 words, ≤ 90 characters), shown only when it helps. Anything longer goes behind an ⓘ button after the heading: `info={{ text, href: guideHref(role) }}` on `PageHeader`, `CardHeader`, `SettingRow` or `PageHead` (or `InfoTip` directly). The tip holds 1–2 sentences and an optional "Learn more" link to the role's How it works page.
- **Behaviour** (NN/g popup tip, WCAG 2.2 SC 1.4.13): opens on click, tap, Enter or Space, never on hover; stays open until Escape (focus returns to the ⓘ), a press outside, or the ⓘ again. One tip open at a time. 44 px target, 16 px muted icon, named "About <heading>".
- **Never hide behind a tip:** form hints (`Field` `hint`), errors, warnings (`Alert`), empty-state text, data subtitles ("Bus 4 · Seat 12"), anything needed to finish the task or understand a status.
- Guard: `src/test/short-descriptions.test.ts` fails on literal `description` / `subtitle` props over 90 characters.

## 8. Interaction rules
- **Focus:** every control shows a 2 px `ring` on `:focus-visible`; never `outline-none` without a replacement. Sticky headers must not cover the focused element (2.4.11).
- **Targets:** ≥ 44 px on phones; ≥ 8 px gap between adjacent targets.
- **Pop-ups:** no `alert()`, `confirm()`, `prompt()`. Use `useToast` for results and `useConfirm` for destructive actions.
- **Loading:** skeletons shaped like the content; spinner only inside the pressed button; keep old data visible while refreshing.
- **Empty and error states:** say what happened and what to do next, with one action button. Never show placeholder data as real.
- **Motion:** 150–250 ms ease-out; respect `prefers-reduced-motion`. Infinite animation only for "live" indicators (one small dot).
- **Effects:** blur only on the sticky header and bottom nav; shadows `shadow-sm` on cards, `shadow-lg` on sheets only; no decorative gradients.
- **Dragging:** every drag (map pin, seat swap, reorder) has a tap or button alternative (2.5.7).
- **Forms:** labels above fields, `autocomplete` and `inputMode` set, errors next to the field plus a summary, keep entered values after an error (3.3.7).
- **Sign-in:** OTP fields accept paste and autofill (`autocomplete="one-time-code"`); no puzzles (3.3.8).
- **Help:** the help/support entry sits in the same place on every portal (3.2.6).

## 8b. Coach-mark tours
Driver.js on the real screens (`src/components/tour`). One element per step, title + ≤ 2 sentences (≈ 30–110 characters), "Step n of m", Back / Next / X, 3–5 steps per tour, one task per tour. Starts once per user when the screen first has the element, replays from "How it works" (`?tour=<id>`). Pointing only: never clicks, fills or submits. Popover ≤ 22 rem and ≤ screen − 1.5 rem, 44 px buttons, 12 px floor, tokens for light/dark, thick ring on the element, reduced motion respected.

## 9. Review checklist (run per screen before merge)
1. Visibility of status: does the user always know what is happening (loading, saved, offline, live)?
2. Match with the real world: our words (bus, shift, stop, pass), no internal ids or codes.
3. User control: back, cancel, undo available.
4. Consistency: uses `@/components/ui`, tokens, the type scale.
5. Error prevention: impossible actions disabled with a reason.
6. Recognition over recall: options visible, previous choices remembered.
7. Flexibility: works with keyboard, screen reader and 200% zoom.
8. Minimal design: one primary action; nothing decorative competing with it.
9. Errors: plain message + next step, next to the problem.
10. Help: link to help where people get stuck.
Plus: 360 px wide with no horizontal scroll, dark mode, axe: 0 serious issues, contrast ≥ 4.5:1 (text) / 3:1 (icons, borders of controls).
