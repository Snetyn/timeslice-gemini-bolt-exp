# Focus & Rest — optional vertical liquid fill

4 October 2026 · `feat/mobile-first-improvements`

- Circle remains the default. A 44px **Circle / Vertical bar** selector changes presentation only and remembers the choice through existing `timeSliceSettings` persistence (`flowmodoroFocusRestDisplay`). Unknown/missing values fall back to Circle. View-only windows cannot change the preference.
- The green vertical jar fills bottom-up using the same authoritative rest progress, five-earned-second visual batches, drop/ripple/elastic swell and exact counter as Circle. It drains using exact break time. Timed blocks also retain a separate purple activity-progress indicator.
- Switching views while running does not invoke timer handlers or change clock, currency, funding, caps, earning ratio, resets, expiry or Session allocation. No additional timer/currency model was introduced. Preference persistence is intentionally separate from the frozen numeric earning configuration.
- Paused/rest/read-only views have no earning decorations. Reduced-motion safeguards apply to both displays.

## Verification

- Lint, typecheck and production build passed. Existing large-bundle warning remains.
- 45 targeted browser tests passed across desktop, Android 360px and Android 412px (Focus & Rest, Flow reward/vault, banked rest), including view switching, preference reload, exact earnings, rest draining and timed activity progress.
- 45 focused unit tests passed serially (Focus domain 30, reward domain 13, App 2). Full unit/browser suites were not rerun for this presentation addition.
- Reviewed screenshots and drop/stretch/settle frames in `UI_REFRESH_SCREENSHOTS/focus-rest-vertical/`. No horizontal overflow. Secondary buttons are 44px and primary action 56px. Mobile testing is browser emulation, not physical Galaxy A13 testing.

## Deployment

Ready separate preview: https://timeslice-gemini-bolt-exp-njwt-ca8b0jm5p-snetyns-projects.vercel.app

Vercel sign-in required by existing protection. Verified served JavaScript matches the tested `assets/index-DvGHHhZV.js`; stylesheet is `assets/index-CZzMy5nz.css`. Production remains at `assets/index-DL7950Du.js`, unchanged. No Git commit/push or production promotion.
