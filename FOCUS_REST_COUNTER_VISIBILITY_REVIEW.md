# Focus & Rest — independent counter visibility

4 October 2026 · `feat/mobile-first-improvements`

## Scope

Four independent checkboxes under **Rest & bank settings → Counter display**:

- Main timer: the large active/focus/rest numeric output.
- Activity time / focus left: the work summary readout and related focused-so-far subtitle.
- Quick / rest time: the reserve/rest summary readout and reserve-backed available-rest subtitle.
- Banked rest: the bank summary and duplicate balance in the bank card; bank-backed available-rest subtitle is also omitted when hidden.

All default on. Missing/invalid preferences show the counters unless explicitly `false`. Preferences use existing Settings persistence and remain editable while a block runs; view-only windows cannot change them. All four may be hidden, and the summary row reflows to one/two/three columns or disappears entirely. The phase label, graphical progress, bank goal, controls and accessible graph descriptions remain available. Counter hiding is not a data-privacy mechanism.

No timer/currency state, clock handlers, allocation, earning, cap, reset, expiry, refund, banking or mode behavior changed. Main and summary readouts are independent. Hidden bank balances do not disable bank withdrawals. Counter choices are independent of shape and fill style, and survive reloads.

## Verification

- Lint, typecheck and production build passed. Existing bundle-size warning remains.
- 54 targeted browser tests passed across desktop, Android 360px and Android 412px (Focus & Rest, Flow reward/vault, banked rest).
- New coverage: hide each readout, all-hidden earning/bank overflow, one-column reflow, saved preferences, hidden-bank withdrawals, rest countdown and refunds, and protected view-only controls. An initial test incorrectly clicked the existing read-only shield; the corrected test inspects disabled inputs without clicking through it. No app behavior was changed to accommodate that test.
- 45 focused unit tests passed serially (Focus domain 30, reward domain 13, App 2). Full unit/browser suites were not rerun for this display-only task.
- Reviewed screenshots under `UI_REFRESH_SCREENSHOTS/focus-rest-counter-visibility/` for circle/ticked and bar/fluid, including two counters, bank-only and all-hidden states. No horizontal overflow at 360px/412px; checkbox labels and secondary buttons retain 44px targets, primary action 56px. Browser emulation, not physical Galaxy A13 testing.

## Deployment

Ready separate preview: https://timeslice-gemini-bolt-exp-njwt-2yj0ocfeq-snetyns-projects.vercel.app

Existing Vercel protection requires sign-in. Verified tested JavaScript `assets/index-CRqzj36r.js`; stylesheet `assets/index-C_YVuC42.css`. Production remains unchanged at `assets/index-DL7950Du.js`. No commit/push or production promotion.
