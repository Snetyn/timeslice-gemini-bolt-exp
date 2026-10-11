# Focus & Rest — ticked or fluid filling

4 October 2026 · `feat/mobile-first-improvements`

## Behavior and scope

- Two independent choices: Circle / Vertical bar and Ticked / Fluid. Existing Circle + Ticked remain the fallback for absent/unknown preferences. Both choices may change while running and are persisted through existing Settings, not timer checkpoints. Fill preference: `flowmodoroFocusRestFillStyle`.
- Ticked retains drops, ripples and elastic five-earned-second visual batches.
- Fluid uses unbatched available rest plus the existing fractional focused-time carry divided by the earning ratio, with linear transitions between authoritative clock observations. No speculative wall-clock earning or separate animation timer was introduced. Fluid has no discrete drop/swell pulses; the exact numeric counter still ticks.
- Pending fractions are presentation only, cannot fund rest and route only to the source that will receive the next credit. Reserve room, bank cap and protected Session reservations are respected. An unlimited reserve still does not overflow into the bank.
- Both shapes use the same shared reward state and existing handlers. Rest drains using exact remaining break time. Paused fluid progress retains its frozen fraction; reload and view switching do not alter credited time. Read-only windows cannot change preferences. Reduced-motion safeguards remain in force.
- No earning, allocation, bank, reset, expiry, refund, domain, controller or storage behavior was changed beyond intentional preference persistence.

## Verification

- Lint, typecheck and production build passed. Existing bundle-size warning unchanged.
- 51 targeted browser tests passed across desktop, Android 360px and Android 412px: Focus & Rest, Flow reward/vault, banked rest. New tests cover fractional visibility vs spendability, independent shape/fill switching, pause/reload, source routing and full caps.
- 45 focused unit tests passed serially (Focus domain 30, reward domain 13, App 2). Full unit/browser suites were not rerun for this presentation-only addition.
- Reviewed screenshots in `UI_REFRESH_SCREENSHOTS/focus-rest-fluid-bar/` and `UI_REFRESH_SCREENSHOTS/focus-rest-fluid-circle/`. No horizontal overflow; 44px controls and 56px primary actions preserved. Mobile testing is browser emulation, not physical Galaxy A13 testing.
- The previously shown richer wave/splash/overflow concept remains a separate preview; this update implements only the requested fill-style option.

## Deployment

Ready separate preview: https://timeslice-gemini-bolt-exp-njwt-fn3ru9f38-snetyns-projects.vercel.app

Vercel sign-in required. Verified served JavaScript is the tested `assets/index-jkz3xaaL.js`; stylesheet is `assets/index-De7HV4AD.css`. Production still serves `assets/index-DL7950Du.js`, unchanged. No commit/push or production promotion.
