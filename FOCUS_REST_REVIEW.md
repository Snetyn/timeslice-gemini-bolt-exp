# Focus & Rest implementation review

Date: 4 October 2026. Branch: `feat/mobile-first-improvements`.

## Implemented behavior

- Separate Focus & Rest tab; Session, Daily, Free Flow and standalone Flowmodoro remain separate.
- Duration or local End Time creates a remaining-work budget. An earlier end time means tomorrow. Pauses and breaks move the predicted finish later.
- One primary action starts focus, takes earned rest or returns to focus. Quick, Bank and Combined use the existing authoritative reward balances and funding/refund functions.
- The circular blue/violet work arc and mint rest arc are proportional to remaining work and selected spendable rest, or remaining funded rest during a break. Geometry changes with balances; reduced-motion preferences are respected.
- Only work earns rest, using the existing fixed earning ratio, Quick Reserve cap and bank cap. Zero cap retains existing unlimited semantics. Bank goal is editable through the existing shared setting.
- Existing new-day and configured start/end Quick Reserve resets apply, as explicitly approved. Bank expiry is separate. Already-funded rest retains existing escrow and source-aware refund rules.
- Work is frozen during rest. At natural rest completion, focus waits for an explicit Resume action instead of crediting background work.
- Pause consumes neither work nor rest. Reset block keeps earned balances and refunds unused funded rest (whole-second accounting, matching the existing reward domain).
- Anchored checkpoints recover elapsed time on reload, clamp work to the planned budget and avoid crediting repeated/backwards clock observations. A follower window remains read-only; explicit handoff flushes the paired checkpoint before releasing ownership.
- Concurrent timers are blocked. Shared settings are read-only while the new block is active or paused, so existing setting effects cannot alter its fixed contract. Workspace export/restore is blocked during active or paused work.
- Mobile controls are at least 44px tall, with a 56px primary action kept reachable while scrolling. Layout checks cover 360px and 412px; these are browser emulations, not physical Galaxy A13 tests.

## State boundaries

`timeSliceFocusRest` stores the clock/phase/config checkpoint, not another currency. Reward balances and break funding stay in `timeSliceFlowmodoro`; both records are written together at semantic/lifecycle boundaries. Existing Session allocation state and handlers are untouched.

## Deliberately not included

- Dynamic earning-rate changes based on continuous flow length. The proportional visualization is ready for later work, but this release uses a fixed ratio per block.
- New activity/task workflows or task-linked activity history. This is a simple separate timer with its own focused/rested counters, not a replacement for tracked Session or Free Flow activities.
- Production promotion. Delivery is a separate Vercel preview; production remains unchanged.

## Verification

Domain tests cover earning, fractional carry, caps, source-aware refunds, expiry, scheduled resets, pause, completion, reload catch-up, clock reversal, checkpoint validation and arc geometry. Browser tests cover both setup methods, mobile sizing, shared settings, competing-timer safety, work/rest switching, paused reload recovery, deterministic earning/completion and two-window handoff.

Screenshots and action measurements: `UI_REFRESH_SCREENSHOTS/focus-rest/`.

Verification completed:

- All 58 unit-test files passed in isolated, one-file-at-a-time runs after the multi-file runner stalled. After the final currency fix, all 24 Focus & Rest domain tests and both App regression tests passed again.
- Full desktop/Android browser regression: 189 passed. After the final currency fix, all 12 Focus & Rest browser cases passed again at desktop, 360px and 412px.
- Final lint, typecheck and production build passed. The existing large-bundle warning remains; code splitting is outside this change.
- 27 screenshots were captured and desktop/mobile rendering reviewed. No horizontal overflow; contextual buttons measure 44px and the primary action 56px.
- Idle/completed checkpoints cannot apply stale reset/expiry policies to currency earned later in another mode. Entry refresh uses the current shared-bank reset date and current expiry policy.

## Deployment

Ready preview: https://timeslice-gemini-bolt-exp-njwt-1qlh9nc8m-snetyns-projects.vercel.app

Vercel inspection confirms target `preview`, status `Ready`, and served JavaScript `assets/index-BlIx99v7.js`, matching the verified build. Preview protection requires Vercel authentication. Production remains unchanged at `assets/index-DL7950Du.js`.

Preview and production are different browser origins: existing production data does not automatically appear in the preview. Use the app's workspace backup/restore when moving data; do not import over an active timer.
