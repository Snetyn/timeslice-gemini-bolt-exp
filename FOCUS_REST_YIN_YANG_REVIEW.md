# Focus & Rest — optional Yin Yang preset

4 October 2026 · `feat/mobile-first-improvements`

## Scope and behavior

The existing reward-display selector now offers **Circle / Vertical bar / Yin Yang**. Circle remains the fallback for absent/unknown settings. Yin Yang is saved through the existing Settings persistence (`flowmodoroFocusRestDisplay: "yin-yang"`), may be selected while running, and is disabled in view-only windows.

The SVG has two complementary, clipped lobes with opposite-colored dots:

- Purple activity: existing timed elapsed / total progress, or the existing repeating one-minute visual rhythm for unnamed activity. The rhythm is labelled and is not a completion target or earning interval. Work progress holds during rest and pause.
- Green earned rest: the existing selected-source reward fill; current-break remaining fraction while resting. Ticked uses existing five-second visual batches and finite drop/ripple/swell effects. Fluid uses existing correctly routed fractional preview and linear movement. Pending preview never becomes spendable currency.
- A phase-colored outline identifies the activity/rest side. Text and the main feedback bar also identify the phase. Equal symbolic halves do **not** change or represent a 1:1 earning ratio; the existing configured ratio is retained in the header and accounting copy.
- The timer sits beside the symbol for mobile compactness, with a nonnumeric activity/rest legend below. All four independent counter visibility preferences are honored, including all-hidden. The main feedback bar, bank controls, source buttons and existing settings remain available.
- Reduced-motion removes fill transitions and decorative drop/ripple effects. No perpetual spinning, animation clock, new currency, allocation, duplicated state or domain synchronization was added.

Session, timers, earning, caps, bank goals, expiry, resets, refunds, persistence and controller/domain handlers are unchanged. Preset switching changes only the saved presentation choice.

## Verification

- Final lint, typecheck and production build passed. Existing large-bundle warning remains.
- All 60 focused browser tests passed against the final compact build, across desktop, Android 360px and Android 412px: Focus & Rest, Flow reward/vault and banked rest.
- New coverage checks mutually exclusive preset selection, 44px target, source-control access, independent timed/untimed activity and reward fill, fractional preview, Fluid/Ticked behavior, pause, saved selection/reload, rest countdown, exact refunds/earnings, unchanged checkpoints when switching shapes, hidden counters, reduced motion and read-only protection.
- 45 focused unit tests passed serially: Focus domain 30, reward domain 13, App 2. Full unit/browser suites were not rerun for this optional display feature. All heavy verification ran sequentially with one worker.
- Final screenshots: `UI_REFRESH_SCREENSHOTS/focus-rest-yin-yang/compact-ticked/` and `compact-fluid/`, covering setup, activity, timed activity, banked, rest, pause, animation frames and independent/hidden counters at 1366px, 360px and 412px. Earlier `ticked/` and `fluid/` captures are pre-compact layout drafts. Reviewed both phase fills and final desktop/mobile composition. No horizontal overflow; secondary controls retain 44px height, primary action 56px. Browser emulation, not physical Galaxy A13 testing.

## Deployment

Ready separate preview: https://timeslice-gemini-bolt-exp-njwt-iriq0q533-snetyns-projects.vercel.app

Existing Vercel protection requires sign-in. Verified JavaScript `assets/index-B1BuN8IX.js` and stylesheet `assets/index-B7aR4oF_.css` match the tested build. Production remains unchanged at `assets/index-DL7950Du.js`. No commit/push or production promotion.
