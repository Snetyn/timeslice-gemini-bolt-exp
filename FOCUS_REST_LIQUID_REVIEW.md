# Focus & Rest — liquid reward animation

4 October 2026 · `feat/mobile-first-improvements`

## Presentation change

- The green Quick Reserve counter remains exact and ticks as whole rest seconds are credited, with a subtle one-shot elastic tick.
- The reward ring fills in batches of five earned rest seconds, like drops collecting in a jar. A finite droplet/ripple animation accompanies each credited second, followed by an elastic meniscus swell at each fill step. The endpoint follows the fill smoothly.
- Five seconds is a visual cadence, not an earning interval, new currency, minimum withdrawal or persistence rule. Unshown remainder seconds are still visible in the counter and immediately spendable through existing handlers.
- At the displayed milestone the ring is full. During rest it drains using exact remaining break time, not fill batches. Idle remains empty. Pause/rest/read-only surfaces have no earning decorations.
- Reduced-motion mode hides drops/ripples/swells and disables counter motion; the existing global near-zero transition-duration safeguard remains respected.

No domain, allocation, bank caps, ratio, funding, refund, reset, expiry, storage or controller behavior was changed. This supersedes only the continuous fractional ring-fill presentation described in the prior banked-rest review.

## Verification

- Lint, typecheck and production build passed; existing bundle-size warning unchanged.
- 42 targeted browser tests passed across desktop, Android 360px and Android 412px: Focus & Rest, Flow reward/vault and banked rest.
- 45 focused unit tests passed serially: Focus & Rest domain (30), shared reward domain (13), App (2). The full unit/browser suites were not rerun for this visual-only update.
- Desktop and both mobile widths captured in `UI_REFRESH_SCREENSHOTS/focus-rest-liquid/`, including deterministic drop/stretch/settle frames and normal/reduced-motion states. No horizontal overflow; 44px secondary and 56px primary buttons retained. Browser emulation, not physical Galaxy A13 testing.

## Deployment

Separate preview: https://timeslice-gemini-bolt-exp-njwt-g0k355148-snetyns-projects.vercel.app

Preview is Ready and protection requires Vercel sign-in. Verified served JavaScript matches the tested `assets/index-CHngobjY.js` build; its stylesheet is `assets/index-CRY4tRnF.css`. Production still serves `assets/index-DL7950Du.js` and was not promoted or altered. No commit/push performed.
