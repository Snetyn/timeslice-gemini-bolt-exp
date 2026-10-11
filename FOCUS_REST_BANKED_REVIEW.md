# Focus & Rest: start-first activity and banked rest

Date: 4 October 2026. Branch: `feat/mobile-first-improvements`.

This updates the earlier Focus & Rest implementation following the user's clarification.

## Current interaction

- Default: tap **Start activity**, without a name or duration. Active time counts upward until Pause or Finish activity.
- **Set Duration** and **Set End Time** remain optional. Old timed checkpoints remain supported.
- The ring starts empty in setup. Open-ended activity uses a filling reward track; timed activity has separate empty activity/reward tracks, with work progression filling its segment. During rest, the reward segment drains.
- The active reward meter represents available rest, including any carried balance. It is a presentation of existing currency, not another wallet. Partial earnings animate the meter but cannot be spent until credited as whole seconds.
- Quick Reserve fills first. Overflow deposits into the existing Reward Bank, respecting its cap and any already reserved Session rest.
- Banked rest has a visible balance, goal/limit meter and **Use banked rest** action. It may fund a break directly without starting an activity or earning phantom work time.
- Bank-funded rest returns unused time to the bank when ended early. Quick/Combined breaks retain source-aware funding and refunds.
- Finish activity retains its elapsed counters and earned balances. Explicitly finished activity does not restart after later rest. Reset/New activity clears the block, not its saved bank.
- Paused/resting time earns nothing. Natural break completion waits for an explicit resume when activity is still open; a bank-only break does not resume activity.
- Scheduled Quick Reserve resets and separate bank expiry remain the approved existing rules. Banked rest persists between activities subject to that expiry policy.
- Reserve limit, bank limit, bank goal and earning ratio remain the existing shared settings. Zero limit still means unlimited. An unlimited reserve does not overflow; a finite reserve cap is needed to bank overflow.

## Safety and scope

There is one authoritative currency model: `timeSliceFlowmodoro`. The Focus checkpoint contains clock/phase/config only, with optional `openEnded` and `workFinished` flags for compatibility. Session allocation state and handlers are unchanged.

The earning rate is still the configured fixed ratio. A rate that increases with uninterrupted activity has not been approved and is not silently introduced. Goal/milestone scales are visual, not new caps or earning rules.

Concurrent timer, controller ownership, paired checkpoint, restore/export and Settings safety guards remain in place. Direct bank withdrawals never arm hidden activity time. Mobile QA is browser emulation at 360px and 412px, not physical Galaxy A13 testing.

Screenshots: `UI_REFRESH_SCREENSHOTS/focus-rest-banked/`. Earlier screenshots/review remain as the previous-version baseline.

## Final verification

- Lint, TypeScript typecheck and production build passed. The existing large-bundle warning remains.
- All 58 unit-test files passed, run serially with one worker.
- All 21 Focus & Rest browser checks passed across desktop, Android 360px and Android 412px.
- Full browser suite: 197/198 passed on the first run. The unrelated Session sub-activity predicted-end assertion crossed a real wall-clock minute (22:13 to 22:14). Both tests in that Android 412px file passed on all three repeated reruns (6/6); no Session behavior or test was changed.
- Captured and reviewed desktop and 360px/412px screenshots, including empty setup, filling rewards, bank overflow, rest, paused, settings and timed progress. No horizontal overflow; secondary actions are 44px high and the primary action is 56px.

## Preview deployment

Ready preview: https://timeslice-gemini-bolt-exp-njwt-8goldmwtn-snetyns-projects.vercel.app

Vercel sign-in is required by the existing preview protection. Verified the served asset is the tested `assets/index-BsMLQ6gq.js` build. Production remains unchanged at `assets/index-DL7950Du.js`. No production promotion, Git commit or push was performed.
