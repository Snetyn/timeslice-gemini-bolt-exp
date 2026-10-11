# TimeSlice mobile-first improvements — first preview tranche

Date: 3 October 2026
Branch: `feat/mobile-first-improvements`
Target: Samsung Galaxy A13 usage; browser QA at 360×800 and 412×915 plus desktop.

## Delivered

- Session activities and validation/Start precede rewards and analysis on mobile. The allocation slider and tag controls remain available; none was removed or default-collapsed.
- Daily current-time/reset context remains first, followed by activities and quick-add. Detailed visualization, analytics and opt-in Shared Planner onboarding follow the work list.
- Active Session activities precede tag analysis. Priority and transfer icon buttons have 44px minimum mobile hit areas; metrics use the actual number of visible columns.
- Settings has sticky jump links to existing mounted controls. Navigation does not filter, duplicate, reset or remount settings. Existing IDs and write rules remain intact.
- The Session sub-activity sheet uses OverlayFrame for Escape, initial focus, return focus, trapping and internal scrolling. Existing draft-reset and allocation handlers are preserved.
- Complete workspace export/restore in Settings. Includes all 20 IndexedDB tables, including existing history, rewards, shared tasks, compatibility and new presets. Version/shape/domain validation and SHA-256 integrity checking run before import. Restore requires explicit RESTORE confirmation, no active/paused work, Web Locks/controller authority and an unchanged workspace revision. All replacement writes are atomic, a pre-restore safety copy is retained, and all open windows reload to invalidate stale caches. Safety copies can be exported separately. Archives are private local files, not uploaded.
- Named Session presets save planning fields, duration, hierarchy, tags and locks. Loading is reviewed and explicitly replaces an editable work-only draft; it never starts a timer. Fresh activity/funding IDs prevent old runtime identities from being replayed. Task occurrence/shared links and reward funding are deliberately not copied.
- Fit selected task estimates reads current remaining Shared Task estimates and manually entered activity weights. Confirmation shows the duration before/after and the switch to Set Duration. The existing allocator applies the result. Locks, count-up, sub-activities, reward contracts and Reward Rest are rejected rather than assigned new semantics.
- Opt-in estimate suggestions appear in existing task/reusable-activity editors: whole-task median, range and sample count from positive completed Shared Task snapshots. Zero/uncompleted/current-task samples are excluded. Tapping changes the draft only; Save is required.
- Insights adds daily/weekly/monthly planning reviews for completed Shared Tasks, measured completions and comparable estimated/actual time. Existing actual-time Insights still covers other work modes. Reviews are read-only; they do not rewrite plans or history.
- Active Session offers Capture for later: create a one-off task through the existing Inbox repository, show a return-to-work cue, and preserve the running/paused timer state. This is deferred-work capture, not a replacement for timed Quick Action.
- Focused timer view hides the mounted activity/analysis list visually. Pause/Resume, Reset, Exit, Insights, Random, Quick and Show all activities remain available; allocation/timer state is not duplicated.

## Preserved invariants

Exactly one authoritative allocation state/model remains in App and its existing domain helpers. Duration, percentage, minutes, slider, locks, count-up, maxima and persistence keep their current handlers. No timer, overtime, reward, shared-occurrence, migration or auto-spread domain logic was rewritten. Legacy Daily remains the default. Standalone Flowmodoro remains a break/accounting surface.

Existing uncommitted work was retained on the feature branch. No unrelated edits were discarded, and no mixed pre-existing changes were committed or pushed automatically.

## Evidence and checks

- Full unit suite: 57 files / 278 tests passed.
- Full browser suite: 153 tests passed, desktop + Android 360px + Android 412px.
- Typecheck, ESLint and production build passed.
- Production dependency audit: zero vulnerabilities. The development dependency audit still reports 15; no automatic breaking dependency updates were applied.
- `UI_REFRESH_SCREENSHOTS/mobile-first-after/`: 60 final captures, 12 feature/Settings-jump proofs, plus viewport/focus proofs from browser tests. The 30 measured core surfaces had no horizontal overflow. First populated Session card: y=579px and height=140px at both mobile widths; desktop card height=78px.
- Before comparison: `UI_REFRESH_SCREENSHOTS/full-app-audit-2026-10-03/`.
- Reviewed desktop Session, mobile Session/Daily/Active Session/focus and Settings images. New browser tests additionally verify restore round-trips, retained safety copy, cross-tab reload, preset reload, fit synchronization, opt-in estimates, Settings value preservation and sub-activity focus return.

Three layout-sensitive browser assertions were updated without weakening state checks: the old three-tag radar prompt was replaced by the already-supported small-selection chart contract; slider dragging now scrolls the real slider into view; Daily ownership clicks the real activity-name element rather than the reordered legend. Allocation values, persisted settings, ownership and ledger expectations remain asserted.

## Not delivered in this tranche

This is the first mobile-first preview, not completion of every audit proposal.

- Cloud sync and calendar integration: require separate privacy, permission, provider, identity/conflict and timezone contracts.
- Weighted family splits and plan undo: separate high-risk allocation/funding and inverse-operation design/tests.
- Notification/break reminders: user-selected timing, snooze/dismiss and Android background/permission behavior still need a dedicated implementation.
- Time-budget/deadline/energy-aware next suggestions and keyboard command palette: not implemented; keyboard-only work is lower priority for the stated phone-only use.
- Timed Quick Action reason/return workflow, saved reflections and next-period planning: existing Quick Action is unchanged; capture and read-only review are the delivered first steps.
- Startup profiling/lazy loading and Settings extraction/category filtering: remain follow-up work. The build still warns about its roughly 873 kB entry chunk (before gzip); hardware performance was not measured.

## Deployment and phone check

Publish only a separate Vercel preview. Do not promote it or change the production alias. Preview storage is a separate browser origin: production data is not copied automatically.

Deployed preview: https://timeslice-gemini-bolt-exp-njwt-cftf334j7-snetyns-projects.vercel.app

Vercel inspection confirms target **preview**, status **Ready**, deployment `dpl_GKApwrN7e85HCL3kMg9A2BsXPmrP`. Authenticated deployment verification serves `assets/index-CZLrbGNy.js`. Vercel authentication protection is enabled; signing in may be required. Production still serves its original `assets/index-DL7950Du.js`; its alias was not promoted or changed.

Physical Galaxy A13 validation remains needed: Chrome/Samsung Internet, PWA installation, keyboard-open overlays, pinch/text scaling, resume after lock/background, and real-device startup/scroll responsiveness. Browser emulation is not a physical-device certification.
