# TimeSlice — whole-app product, functionality and UI audit

Date: 3 October 2026, Europe/Budapest. Scope: current application, including the deployed Session sub-activity auto-spread feature. Audit and proposals only; no app changes or deployment are authorized by this report.

## 1. Executive assessment

TimeSlice is a local-first planning and focus system, not just a countdown timer. Its distinctive combination is finite Session budgeting, an all-day planner, flexible action trees, explicit time transfers, and earned-rest accounting.

The underlying functionality is stronger than its discoverability. The refresh made the interface calmer and Session cards substantially denser. The next step should make it easier to understand what mode to use, reach today's work, and trust what happens to time and data. Adding more charts or settings before addressing those issues would increase the existing learning burden.

My recommended direction: **make the current app easier to use and safer to keep data in, then add features that reuse its existing models.** Prioritize backup/restore, Session/Daily content order, overlay keyboard consistency, understandable time-pool explanations, reusable Session presets, and historical estimate suggestions. Treat cloud sync and automated replanning as later, high-risk projects.

## 2. Evidence, confidence and limitations

Reviewed current source in `src/App.tsx`, active components, relevant domain/repository modules, existing unit/browser tests, previous UI audits and the latest feature verification. Inspected fresh production screenshots and exercised populated workflows in isolated browser profiles; no personal browser data was accessed or changed.

- Production: https://timeslice-gemini-bolt-exp-njwt.vercel.app, deployed asset `index-DL7950Du.js`.
- Fresh evidence: [screenshot directory](UI_REFRESH_SCREENSHOTS/full-app-audit-2026-10-03/), **81 PNGs**: 60 core/state captures plus 21 populated/editor/planner/sub-activity captures.
- Sizes: desktop 1366x768; mobile 360x800 and 412x915. Supplementary dialogs use viewport captures rather than inferring fixed-overlay behavior from full-page images.
- Ten core surfaces per viewport have document-width measurements: **no horizontal document overflow in those 30 samples**. This does not establish every conditional layout is overflow-free.
- Direct measurements and Escape probe: [extra-findings.json](UI_REFRESH_SCREENSHOTS/full-app-audit-2026-10-03/extra-findings.json).
- Latest implementation verification: 54 unit/component files, 264 tests passed; production build passed with a large-JavaScript-chunk warning. These were run during the immediately preceding feature implementation, not rerun for this audit.
- Typecheck and lint were rerun for this audit and passed. Full production-preview browser results are recorded in section 8.

Classification used throughout: **Verified existing** = implementation and/or exercised UI supports it; **Observed issue** = reproduced behavior/geometry; **Design judgment** = review assessment, not measured user performance; **Proposal** = not implemented and needs approval.

Limitations: not a security penetration test, an exhaustive accessibility certification, a usability study, or cross-browser/device-lab testing. Android projects use Chromium mobile emulation, not physical devices. Long-term real-user histories, storage exhaustion, every recurrence/DST boundary, and all rare reward combinations were not visually exercised. Source-backed features are distinguished from screenshot-backed findings. Do not interpret synthetic zero-duration completion reports as evidence that real work was lost.

## 3. What the app has and how it works

### 3.1 Global workspace and system behavior

| Existing function | How the user reaches/uses it | What it means |
| --- | --- | --- |
| Four mode tabs | Session, Daily, Free Flow, Flowmodoro | Planned block, day management, unplanned work, earned breaks respectively |
| Tasks | Header → Tasks & Activities Organizer | Shared task occurrences, reusable definitions, collections and metadata |
| History | Header → activity history | Recorded focus intervals; not the same as Session reports or Organizer task history |
| Insights | Header → Today/Week/Month | Actual recorded time, interval counts, life areas and intentional decisions |
| Choose next | Header while eligible/idle; optional transition prompts | Decision checkpoint with suggested and alternative activities |
| Quick action | Header and active Session | Time one interruption/action, optionally funded from Session allocation |
| Settings | Existing header toggle | Configuration workspace, no dedicated URL route or search/categories |
| View-only / Take control | Another window owns timer | Same-browser coordination prevents ordinary simultaneous control |
| Installable/offline app | PWA manifest and generated service worker | Cached app shell; installation support varies by browser |
| Update now / Later | New service-worker version available | User-controlled application update |
| Protect storage | Settings → Keep TimeSlice data on this device | Requests browser persistence; already implemented, not a backup |
| Recovery and conflicts | Reload, background return, competing writes | Checkpoints, elapsed-time reconciliation and revision-aware mutations |

Some mode changes are disabled during an active Free Flow run. This is a lifecycle constraint, not a missing navigation button. Organizer's Back to Timer has a real destination; root mode surfaces do not need an invented Back button.

### 3.2 Session planning

**Workflow:** set duration/end → add/import activities → allocate the finite budget → optionally arrange rewards/rest → resolve blockers → Start Session.

Verified existing functions:

- Set Duration with Hours/Minutes, or Set End Time with the existing time field; computed Total session. No +/- duration shortcuts.
- Add Activity with existing single/bulk entry. Bulk parsing trims and deduplicates names; one submission creates a batch.
- Add from Tasks selects a shared task occurrence; its remaining estimate is used for requested Session time. Importing work is not the same as automatically fitting the whole Session to that work.
- Activity name, visible color identity, delete, allocation lock, linked percentage/minute fields, allocation slider, Distribute and 100% validity checks.
- Count-up activities are excluded from the percentage countdown plan.
- Drag/reorder behavior and hierarchy-aware ordering.
- Shared tags, Tag balance, Spider/RPG analysis and existing chart disclosure. Chart tag selection is not a task-list filter.
- Reward Rest availability/scheduling/accounting; Session Reward Goal with minutes, reserved/live modes, feasibility/fit feedback and related blockers.
- One existing Start Session action with total/validity/blocker presentation. It is not a separate independently computed validation model.

**Important relationship:** percentage, minutes, slider, locking and total duration share one authoritative allocation model. A future presentation change must invoke those handlers rather than inventing another editable allocation state.

### 3.3 Active Session and time allocation

The active surface shows current activity, large countdown/count-up readout, progress, Time Vault and conditional Predicted End. It supports Insights, Pause/Resume, Reset, Exit, Random and Quick. Activity rows provide selection, completion checkbox, priority/protection, tags, sub-activities, conditional time reactivation and transfer. Borrow is conditional on available vault/time state.

Early completion routes unused countdown time according to the existing policy: vault, a target or distribution. Overtime can be off, postpone or drain; drain strategy can be proportional or next. Transfer dialogs expose source/target/amount, live maximum, preview and conflict handling. Preserve these distinctions: allocation lock is not automatically the same thing as priority protection.

There is no generic Next button or header Complete Activity workflow. Completing a row and selecting a row have different consequences. Reset and Exit are not equivalent to Pause.

### 3.4 Session sub-activities, including the new feature

Manual mode partitions child time from its parent and supports adding more time. A child remains part of a one-level family; hierarchy normalization repairs unsupported nesting/orphans without silently deleting records. Removing a child restores unused time through the existing funding/restoration path.

**Auto-spread parent time** is optional and off for legacy/manual families. In the sub-activity sheet:

- Enable it to divide the remaining family budget equally across unfinished children, from one child upward. Integer-second remainders are assigned deterministically.
- Parent has no separate remaining timer once the budget has been distributed.
- Adding/removing children rebalances unspent time; completed children and already spent work are not restarted.
- An overtime child drains eligible unfinished siblings first; priority protections remain applicable. After they run out, normal Session overtime behavior applies.
- The option persists through reload. A child's time sheet can switch the family back to manual allocation without requiring spare parent time.

This is a strong differentiator for real work such as Cleaning → Kitchen/Bathroom or Writing → Outline/Draft/Review. Its next improvement should be clearer budget/protection feedback, not a second allocation model.

Sources: `src/domain/sessionSubActivities.ts`, `sessionRun.ts`, `sessionSnapshot.ts`, `SessionSubActivitySheet.tsx`, `sessionAutoSpread.test.ts`, `e2e/session-auto-spread.spec.ts`.

### 3.5 Daily: two real planner systems

**Legacy Daily remains the default until explicit onboarding.** It includes current time/reset context, progress visualization, Linear/Circular, Tasks only/Full day, Hide completed, predicted/activity end summaries, utilization, Flowmodoro rest context, Today's Activities and Auto-Schedule. Cards support start/pause, edit/delete, tags, Done and checklist subtasks. Quick add on Enter and Advanced entry include existing bulk/smart-scheduling paths. Deadlines, recurrence/time windows, rollover and overtime have existing domain/UI handling. Today's Analytics summarizes planned/spent time, completion and efficiency.

Daily checklist subtasks do **not** have individual timers or the Session auto-spread feature. They are a different model and can gate parent completion.

**Shared Tasks Daily planner** is explicitly enabled through Set up. It uses the same task occurrence as Organizer and Session. It supports:

- Normal usable-day onboarding; usable start/end and optional capacity override.
- Planned/Available/Unallocated or Shortfall summaries; Inbox inclusion.
- Flexible, exact and window scheduling; fixed or adaptive durations; placement controls and conflicts.
- Confirm day plan / Update confirmed plan, gated by capacity/conflicts.
- Exact-task due prompt with Switch or Delay 10m; no automatic interruption of the current timer.
- Start, Done, Reopen; when estimates are reached: Done, Continue overtime or Update estimate, with an explicit choice before changing future estimates.
- Legacy Daily return control; source-backed recurrence/rollover policies.

There is no Previous day/Next day calendar navigation. Today in this planner is a heading. Do not describe its existing progress segments as a generic editable calendar timeline.

Sources: `DailyPlanner.tsx`, `DailyProgressDisplay.tsx`, `taskPlanning.ts`, `taskPlanningRepository.ts`, `e2e/tasks-daily-planner.spec.ts`, Daily progress E2E tests and inline legacy Daily in `App.tsx`.

### 3.6 Free Flow and Quick Action

Free Flow is for work without a preallocated countdown plan. Start a blank/named run, add actions or groups, create nested structure, start a leaf action, then Pause/Resume, Complete or Stop. Groups organize; leaf actions are timed. Reordering/deleting tree nodes and ending a run are separate functions.

Completion proposes Quick/Medium/Hard classification based on active duration; the user confirms it or keeps timing. Reward modes are Time, Hybrid or Completion, with threshold settings and capped chain bonuses. There are rest checkpoints, next-action suggestions, reusable-activity saving prompts and persisted records. Mode lock and recovery protect the active run.

Quick Action reuses this timing/classification machinery. During a Session its funding may come from current activity, Time Vault, next activity or proportional donors, with remembered choice and protected-current handling where applicable. Outside a Session it is not a separate bank-funded countdown screen.

Sources: `FreeFlowMode.tsx`, `freeFlow.ts`, `freeFlowRepository.ts`, `quickActionFunding.ts`, inline Quick Action in `App.tsx`, `e2e/free-flow.spec.ts`.

### 3.7 Flowmodoro, rest and reward accounting

Standalone Flowmodoro is an earned-break workspace, **not an activity Work/Pause/Complete timer**. Work accrual fills Quick Reserve first; overflow goes to Reward Bank/Relaxation Vault subject to settings. The screen shows Quick Break availability/capacity, Reward Bank availability/scheduled/goal/cap/expiry, Earned today and accounting explanation.

Existing immediate actions are Quick Break, Vault Rest and Combined; they start the full available source amount. Custom variants reveal Minutes/Seconds and Start. A running break shows its source, timer and whether activities continue or are postponed. Stop & return unused time refunds according to its funding/expiry contract. Reset Quick and Reset Bank are separate consequential operations.

The app has several related but distinct pools:

| Concept | Meaning | Must not be confused with |
| --- | --- | --- |
| Session Time Vault | Session scheduling/allocation time available for borrowing/transfers | Earned reward currency |
| Quick Reserve / Quick Break | Immediately available short earned breaks | Unallocated Session minutes |
| Reward Bank / Relaxation Vault | Banked earned rest, with availability/scheduled and cap/expiry rules | Session Time Vault |
| Reward Rest | Protected rest scheduled within Session | A free extension of the Session end |
| Session Reward Goal | Rest earned through an explicit Session contract | Existing bank-funded rest |

Reward scheduling may reduce eligible task allocation to preserve the Session end. Availability, scheduled, earned, consumed and banked are not interchangeable. This accounting is a product strength but currently a learning burden.

Sources: `flowRewards.ts`, `bankedRest.ts`, `sessionRewardGoal.ts`, `sessionSchedule.ts`, banked-rest/flow-reward/session-reward browser tests.

### 3.8 Organizer, tags and reusable work

Tasks opens **Tasks & Activities**: cross-object search; All/Inbox/Today/Upcoming/Completed smart views; archived visibility; Folder → List hierarchy; tags with Any/All matching; Life Areas; dated tasks; reusable activity definitions. Editors handle name/color/list/date/estimate/tags, optional reusable save, timing/planning, recurrence, priority and archive/restore as appropriate to object type. Task recurrence supports daily, selected weekdays/monthly days/yearly dates and intervals in the domain/editor paths.

Task occurrences represent specific work instances; reusable activities define work for future reuse. Life Areas are broad statistics categories, not just extra task tags. History in the Organizer concerns completed/missed tasks. Compatibility contains adoption/repair tools for legacy data; it is not an ordinary daily task workflow.

Tags can be created/assigned/removed through existing pickers, searched and edited through Organizer. Tag balance supports Plan/Remaining/Actual metrics, Any/All matching and Donut/Radar/RPG views. Radar needs sufficient selected dimensions; RPG uses recorded minutes/level settings. Selection affects charts, not which tasks are visible.

### 3.9 History, reports, insights and decision support

- **Activity History:** recorded intervals, running-record protection, correction of name/start/duration, removal with confirmation and later restoration via Show removed.
- **Session Report:** planned/actual/delta, overtime/drained/received accounting, Summary and Task wheel, family relationships, reward summary and recent Session selection. Distinct from activity intervals.
- **Insights:** Today/Week/Month, recorded duration, interval count, current recording, life-area distribution, recent recordings and momentum. Radar requires at least three assigned areas; recorded time remains meaningful without radar.
- **Decision checkpoint:** suggested next work, alternate choice, intentional leisure/distraction redirect. Momentum records intentional choices separately from time; eligibility and idempotence prevent repeated choices being mistaken for additional focus.

### 3.10 Settings and infrastructure

The current UI exposes families for Time Vault/Predicted End, color intensity, decision prompts, Protect storage, overtime, early completion, progress view/style/aggregation, percentages/timers, tag chips, Free Flow rewards/classification, mobile zoom, drag/segment styling, Flowmodoro ratios/catch-up/reset/progress, Quick Reserve/Bank goal/cap/expiry/display, break drain/postpone behavior, Daily progress/elapsed-day/time-window presentation. Not every internal default is a visible setting; do not advertise internal flags as independent features.

Data lives primarily in IndexedDB through Dexie. A compatibility facade preserves legacy localStorage-shaped access; migrations retain earlier data. There are revision-aware and idempotent repository operations, persisted timer checkpoints, visibility/reload reconciliation, optional screen wake lock and cross-window control through Web Locks/BroadcastChannel where supported. IndexedDB revision checks remain the fallback.

This is **local-first, not verified account/cloud sync**. A Vercel app deployment does not upload personal tasks/history to a shared database. Browser/profile/origin changes affect where data lives. Protect storage already exists, but there is no active full-workspace export/import/restore workflow found in this review.

Some older managers/helpers remain in source. Current navigation opens UnifiedOrganizer, and `setCurrentPage` call sites expose Spider/Timer rather than an ordinary legacy management entry. Do not count every old component as an active screen, and do not delete legacy code before migration/reachability analysis.

## 4. How it looks now

The interface is restrained rather than decorative: pale gray canvas, white workspaces, thin slate borders, compact corner radii, blue primary actions and activity identity colors. Large timer numerals provide a clear focus anchor. Purple communicates reward/rest, green successful progress and red/amber consequential or warning states.

Desktop Session uses a left duration/reward column and a wider activity/allocation column. The compact activity cards are a successful two-row planning pattern: identity/actions above, linked time/tag/count-up/sub controls below. On mobile they wrap to three rows without reverting to the former tall form cards. Preserve this achievement.

Desktop Daily's overview/list split and Organizer's hierarchy/content split are useful. Free Flow's action tree is understandable once work exists, and its current timer is visually separate from the rest-accounting workspace. Fullscreen Insights is relatively calm. The app does not need a wholesale brand or layout restart.

The remaining issues are hierarchy and consistency: tall mobile preambles, repeated analytical blocks, configuration density, several vocabularies for similar concepts, and mixed primary/destructive/secondary treatments. There are some very small status explanations and several icon-only actions. The transfer arrow exists in the icon map; small screenshot appearance alone is not evidence of a missing icon implementation.

### Current measured context

| Surface / geometry | Desktop | Mobile 360 | Mobile 412 |
| --- | ---: | ---: | ---: |
| Empty Session document height | 803px | 1609px | 1609px |
| Legacy Daily document height | 1178px | 2122px | 2085px |
| Settings document height | 2598px | 5611px | 5418px |
| Active-row Priority target | 34x32px | 26x44px | 26x44px |
| Active-row Transfer target | 24x32px | 24x44px | 24x44px |

Heights reflect the synthetic fixture and current settings, not universal app dimensions or measured task-completion time. Settings desktop columns are CSS flow columns, not deliberate category navigation. Full-page overlay screenshots can include underlying document beyond the physical viewport; that is not sufficient evidence of a backdrop gap.

## 5. Findings and focused improvements to existing functions/UI

Priorities express my product judgment, not production error rates. Effort is relative: S = narrow/local; M = several components/state paths; L = cross-model; XL = infrastructure. Any new interaction or changed default needs approval.

| ID / priority | Verified evidence or design judgment | Recommendation | Classification / risk |
| --- | --- | --- | --- |
| U1 / P1 | Session screenshot: duration/rewards/charts/tags precede mobile activity cards; desktop Start lies below a 768px viewport in the populated fixture | Bring Activities next to Duration; keep existing allocation with its rows and validity/Start together; place detailed analysis later | Presentation proposal; M / High allocation/layout risk |
| U2 / P1 | Legacy Daily mobile shows overview, legend, end details and Tag balance before first activity; quick add follows entire list | Compact overview, then working list and quick add; move legend/tag detail/analytics after core work | Presentation proposal; M / High Daily/state risk |
| U3 / P1 | Priority is 26x44px; Transfer 24x44px on both mobile sizes | Aim for non-overlapping 44x44px interactive areas, with small icons centered inside; preserve row event propagation | Existing controls, presentation change; S / Medium |
| U4 / P1 | Escape did not close the sub-activity sheet in all three production probes; its component lacks an Escape handler/focus-cycle contract | Adopt the approved late OverlayFrame contract for this sheet; verify entry, Escape, close, return focus, Tab containment and keyboard-safe scrolling | Behavior-contract correction; M / High; no blanket early migration |
| U5 / P1 | Settings is over 5400px on mobile and flows into desktop columns | Recognizable headings/section boundaries first; compare deliberate groups before moving stateful controls | Presentation proposal; M / High mounting/persistence risk |
| U6 / P1 | Several history and time-pool concepts have different meanings despite similar names | Add contextual scope/helper text; publish a short mode/time-pool guide. Review visible naming before changing it | Copy/help proposal; S–M / Low domain risk |
| U7 / P2 | Choosing a task imports its estimate but does not necessarily make Session percentages total 100; Distribute scales the finite Session budget | Explain the existing blocker and imported estimate; offer a separately approved Fit Session to selected work interaction rather than silently stretching tasks | Existing explanation + new interaction; M / High |
| U8 / P2 | Setup empty chart says No tags yet while Tag balance offers default tags | Distinguish no tagged activity data, no selection and no matching records using actual branch conditions | Copy proposal; S / Low |
| U9 / P2 | Active metrics CSS reserves three columns while only Time Vault and optional Predicted End are present | Size layout to visible metrics; keep conditional Borrow and end-time visibility | Presentation; S / Low |
| U10 / P2 | Count-up exclusion note is 11px; some active/rest details are 10px | Use readable consequential text, adequate line height and textual status. Check contrast/200% zoom rather than declaring failures from screenshots | Presentation; S / Low |
| U11 / P2 | Session, Organizer, Quick Action and Free Flow have divergent neutral/primary action treatments | Normalize neutral controls and focus rings first; retain meaningful completion/destruction/reward accents | Presentation; M / Medium |
| U12 / P2 | Mobile Organizer puts collections/tags/areas before tasks; smart views horizontally scroll within their own region | Compare a tasks-first mobile order with accessible collection/filter controls; do not hide functionality without approved navigation | Design proposal; M / Medium |
| U13 / P2 | Both Daily systems are active and task/activity/definition terminology differs | Add explicit explanation of current planner and shared-occurrence semantics; decide longer-term canonical planner separately | Product/copy proposal; M–L / High migration risk |
| U14 / P2 | Session report and History use custom overlays, not the common proof contract | Audit each overlay individually; standardize keyboard/close/scroll contracts while retaining legitimate modal/sheet/fullscreen differences | Audit then late migration; M / High |

### Functionality refinements worth doing before more features

1. **Show time movements clearly.** Add a readable preview/receipt when a child is added, time is transferred, or reward rest is scheduled: which budgets changed, by how much, and whether the predicted end changed. Some funding previews already exist; extend their clarity rather than duplicating them.
2. **Explain auto-spread protection/exhaustion.** Show the remaining family budget and which siblings are ineligible because of priority. Preview the fallback overtime policy. Keep the current equal split as the default; weighted splitting is separate new behavior.
3. **Make recovery and storage status understandable.** Explain that data belongs to this browser/origin and that Protect storage is not a portable backup. Show save/recovery failures explicitly; never imply cloud synchronization.
4. **Resolve the Daily radar regression correctly.** Establish whether the chart's actual-data requirement, rendering branch or test assumption is wrong. Correct only after that diagnosis; do not weaken the assertion merely to make the suite green.
5. **Clarify stop/reset/end consequences.** State whether a control pauses timing, ends an interval, preserves a plan, resets earnings or deletes data. Existing confirmations should not be casually removed.
6. **Make update behavior timer-safe.** Test Update now during active/paused work with pending persistence and another window. Decide whether a flush/confirmation is necessary; do not assume the existing prompt guarantees every pending draft is checkpointed.
7. **Use estimates as guidance, not scorekeeping.** Reports should distinguish planned versus actual, donation/borrowing and completed outcomes. A short session manually marked done is not necessarily failed productivity.

### UI acceptance targets

- In a two-activity fixture, reach the first activity within the first mobile viewport; desktop Duration/rows/validity/Start should be close together. Compare before/after rather than assuming a specific order is universally better.
- Keep current compact cards near their 78px desktop / 140px mobile standard-state baseline. Allow small documented increases for readable status/touch targets.
- Mobile primary controls and icon actions should have comfortable touch areas. 44x44px is the chosen design target, **not** a claim that every smaller target violates WCAG AA. WCAG 2.2's minimum is 24x24px with exceptions, including spacing: [W3C target-size guidance](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum).
- Preserve IDs, selected tags, uncontrolled quick-add drafts, local numeric drafts and mounted Settings effects when moving UI. Category/search/disclosure controls are new interactions, not free CSS changes.
- Current allocations/rewards, view-only state, blockers, unavailable actions and paused/overtime state remain understandable without relying only on color.

## 6. Proposed new features

These are genuinely new interactions/workflows, not approved implementation requirements. Existing recurrence, nested Free Flow actions, tags, record correction, storage protection, earned rest and auto-spread should not be sold as new features again.

| Proposal | Why it fits TimeSlice / smallest useful version | Value / effort / risk |
| --- | --- | --- |
| N1. Full backup/export and verified restore | Export a versioned workspace archive; preview counts/version before restore, validate references, and make a pre-restore backup. Separate CSV reporting from a restorable backup | Very high / L / High migrations and active-run safety |
| N2. Named Session presets | Save a Session composition, proportions, duration and allowed reward preferences as Deep work, Chores or Study. Instantiate fresh activity IDs; never clone elapsed balances/contracts | High / M / High allocation and occurrence identity |
| N3. Fit Session to chosen tasks | Explicitly set total duration to remaining selected estimates, or distribute current fixed budget, with a before/after preview. Let users choose which meaning they want | High / M / High single allocation model |
| N4. Estimate suggestions from actual history | For a reusable activity, suggest a recent median/range using eligible completed records; explain sample size and exclusions. Never overwrite estimates automatically | High / M–L / Medium analytics and identity |
| N5. Interruption inbox and return-to-work cue | Quick Action can optionally log a reason and remember the interrupted task; on finishing, offer a clear return choice. Reuse existing funding/recording, not a parallel timer | High / M / High lifecycle and pause accounting |
| N6. End-of-day / weekly review | Combine existing actual time, completed occurrences and plan-vs-actual into a short review, with one optional reflection and a next-period choice | High / M / Medium cross-record semantics |
| N7. Keyboard shortcuts / command palette | Accessible commands for quick capture, pause/resume, mode/work search; expose discoverable shortcuts and avoid input/browser conflicts | Medium-high / M / Medium ownership and accidental commands |
| N8. Focus display | An explicitly entered minimal active view: activity, timer, pause and safe way back; hide secondary analysis visually without creating separate state | Medium-high / M / Medium responsive/accessibility |
| N9. Weighted family splits | Optional child weights or lock-a-share preview, while retaining equal auto-spread. Define who donates overtime and what happens to completed/zero-time children | Medium / L / Very High allocation/funding consistency |
| N10. Small user-controlled break reminders | Suggest a rest after a user-chosen duration, with snooze/dismiss. Keep earned currency accounting separate from reminder frequency | Medium / M / Medium notifications/background limits |
| N11. Calendar import, then optional export | Read-only availability/task import with source labels and duplicate keys first; later explicit calendar writes. No silent calendar navigation redesign | Medium / L–XL / High permissions/timezones/conflicts |
| N12. Cross-device sync | Optional account, backups, conflicts and device-aware timer ownership. Offline mutations need an explicit merge model; syncing settings alone is not whole-app sync | High for multi-device users / XL / Very High privacy and consistency |
| N13. Time-budget-aware next suggestion | Choose-next can consider available minutes, selected area and deadline/energy preference. Explain recommendations and keep manual alternatives | Medium-high / L / High eligibility/scheduling |
| N14. Undo for safe plan edits | Short-lived undo for deletion/reordering/renaming where an inverse operation is safe. Do not undo elapsed time or reward spending blindly | High / M–L / High history/transaction safety |

### My strongest five feature choices

**Backup/restore → Session presets → Fit Session to work → estimate suggestions → weekly review.** They protect the data and save repetitive decisions using models TimeSlice already has. Interruption capture is the next strongest differentiator because Quick Action already records the interruption honestly.

Cloud sync may become important, but it is not the next small feature: it changes authentication, privacy, conflicts, recovery and ownership across devices. Calendar integration also needs a separate permission/data contract. Neither should be slipped into a UI pass.

Backup is especially valuable because IndexedDB is browser-managed and data is normally best-effort unless persistence is granted; persistence still is not a user-controlled copy. This risk does not mean TimeSlice has already lost data. [MDN browser storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria).

### Nice features to postpone or constrain

- Avoid gamifying longer work/overtime as inherently better. Existing RPG/momentum/rewards already supply motivation; emphasize outcomes and sustainable rest.
- Avoid an automatic AI planner before manual planning, fit semantics and conflicts are understandable. If added later, suggestions must be explainable and reversible.
- Avoid a generic calendar/timeline merely because other planners have one. It is a new product model, not a faithful wireframe of current Daily.
- Avoid making every work mode look identical: Free Flow times an action, Flowmodoro manages breaks, and Session budgets finite planned time.
- Avoid default-collapsed analytics, new More menus, root Back buttons, Settings category navigation or renamed time pools without explicit review of that interaction/default.

## 7. Architecture, reliability and maintainability assessment

### Strengths to preserve

- Domain functions and repositories separate much of the timing, funding, recurrence, migration and analytics behavior from UI.
- Atomic/revision-aware and idempotent persistence is substantially safer than naive per-second localStorage writes.
- Live ticks, reload and background catch-up use the shared Session transition; the new sibling drain belongs there too.
- Activity records retain context, corrections and removal/restore semantics; Insights can derive actual time instead of guessing it from planned duration.
- Legacy Daily stays opt-in for replacement; migration-compatible data and Organizer adoption paths avoid forced destructive transitions.
- View-only/take-control is explicit; unsupported Web Locks fall back to repository revision checks rather than an invented cross-device owner.
- Existing tests protect money-like time accounting: reward allocation/refund/expiry, banked rest, early completion and borrowing.

### Risks / improvement work

| Concern | Evidence / impact | Recommended engineering response |
| --- | --- | --- |
| App.tsx orchestration concentration | Current file is approximately 21,500 lines; settings, modes, recovery, funding and UI coexist | Extract one presentation/workspace boundary at a time behind tests; do not rewrite the timer/domain stack during CSS work |
| Multiple settings/state dependencies | Immediate writes, drafts, blur clamps, effects and neighboring fields differ | Complete per-control state inventory before Settings extraction; preserve mounting/IDs and defaults |
| Overlay contract fragmentation | DecisionCheckpoint has OverlayFrame; sub-activity Escape behavior differs; other shells are custom | Keep the one-overlay proof strategy and migrate late, individually, with focus/scroll/mobile tests |
| Local-data portability gap | No active full-workspace backup/restore workflow found | Prioritize N1; restore must validate hierarchy, shared references, snapshots and schema versions |
| Release baseline not fully green | The Daily actual/Radar assertion still fails across all three projects | Diagnose and track explicitly; no false green release claim or blanket test-expectation changes |
| Large production entry chunk | Latest build's main JavaScript is roughly 850kB before gzip and emits the >500kB warning | Profile startup on constrained devices; consider lazy-loading Organizer, Insights/report/chart workspaces without disrupting recovery |
| Parallel models/legacy surfaces | Two Daily implementations, compatibility keys and old managers | Maintain a reachability/migration map; do not remove apparently unused state without upgrade/rollback coverage |
| Boundary cases | Recurrence/time windows/expiry/clock and active-run changes intersect | Add cases for DST/local-day/reset changes, protected/empty child budgets, parent completion, reward plus auto-spread, browser recovery and migrations |
| Data confidence versus checks | Passing tests cover the specified cases, not all combinations | Track invariants and test matrix; add randomized conservation tests for finite allocations and refunds |

There is no measured startup slowdown in this audit; the bundle warning is a profiling lead, not a performance verdict. Similarly, source inspection does not establish that every overlay leaks focus. Escape failure for the Session sub-activity sheet is directly reproduced; other behaviors need targeted testing before being called defects.

### Safety invariants for any approved next work

1. Exactly one authoritative Session allocation model; no parallel percentage/minute state or synchronization logic.
2. No accidental extra seconds: redistribution, child allocation, early completion, overtime transfers and reward refunds conserve the appropriate pool; reward currency and scheduling time remain separate.
3. Auto-spread never restores spent work and never silently enables itself for old/manual families. Preserve completed children, protection semantics, reload and batch catch-up behavior.
4. One shared task occurrence across Organizer/Daily/Session. Presets/imports must not duplicate actual completion/history under different identities.
5. Preserve timer ownership, view-only state, conflict handling, persistence/defaults, recovery and IndexedDB/localStorage compatibility.
6. Settings layout/search/filtering must not reset values, remount defaults, duplicate state, lose drafts or cause unintended writes.
7. Keep standalone Flowmodoro's actual full-balance/custom break workflow. Do not import Free Flow's Work/Pause/Complete concepts into it.
8. Keep existing phase structure and early single-overlay proof. This audit supplies findings and feature proposals; it is not a replacement implementation plan.

## 8. Verification baseline and known failure

| Check | Result / when |
| --- | --- |
| Typecheck | Passed, rerun during this audit |
| ESLint | Passed, rerun during this audit |
| Unit/component suite | 54 files / 264 tests passed during preceding auto-spread implementation; not rerun here |
| Production build | Passed during preceding implementation; large entry-chunk warning remains |
| Full browser suite on production preview | **123 passed / 3 failed / 126 total**, rerun during this audit, desktop + android-360 + android-412 |
| Offline production-shell test | Passed in all three projects in the full run |
| Auto-spread browser regression | Passed in all three projects, including persistence, reversible opt-in and deletion |
| Existing manual sub-activity regression | Passed in all three projects in the final full run |
| Screenshot/geometry evidence | 81 production PNGs; no document overflow in 30 measured core samples |
| Session sub-activity Escape probe | Sheet stayed open at desktop, 360 and 412 |

Known failure: `e2e/allocation-tags.spec.ts:168`, assertion at line 224. After selecting the Actual metric and Radar, the test expects text matching Select at least three tags, but that text is not found. The identical test fails in all three viewport projects and was already recorded before the refresh/auto-spread work. This is a regression-test discrepancy requiring investigation; it is not evidence that allocation itself lost time or that the new feature caused it.

The initial diagnostic browser run on the development server was stopped and replaced by a full run on production preview so generated service-worker/offline checks had the correct environment. Only the completed production-preview result above is the audit's full-suite baseline. No assertions were edited and no app source fixes were made.

Test results are not a claim that all product requirements pass. A feature can lack coverage: the directly reproduced sub-activity Escape behavior was not caught by the current tests.

## 9. Recommended sequence and decisions

### First: improve trust and access

1. Diagnose the Daily radar failure and record the intended contract.
2. Fix measured mobile targets and the sub-activity overlay keyboard contract within the approved phase boundaries.
3. Approve concrete Session/Daily working-list order, Settings grouping and time-pool copy before implementing them.
4. Define portable backup/restore format and recovery UX; ship a tested minimal version.

### Next: remove repetitive planning decisions

5. Build Session presets without copying live state/rewards.
6. Offer explicit Fit Session to selected work alongside preserving the current finite budget.
7. Add historical estimate suggestions with sample-size transparency and manual confirmation.
8. Introduce a focused review using existing actual records and shared completed tasks.

### Later: extend the ecosystem deliberately

9. Interruption reason/return cues, accessible command palette and an optional focus display.
10. Weighted child allocation only after equal auto-spread/protection/accounting edge cases are thoroughly covered.
11. Calendar integration and cross-device sync only after separate architecture/privacy/permission proposals.

These are priority recommendations, not approval to implement all features or change existing defaults. Especially decide:

- Is Shared Daily eventually the canonical planner, or are both intentionally permanent? Do not migrate existing users automatically.
- Should adding tasks preserve their estimates or fill a predetermined Session? Offer an explicit choice rather than silently deciding.
- Which vocabulary should be user-facing for reward pools and records? Keep scope labels until naming changes are approved.
- Is a minimal/focus view optional or a future default? Default changes require separate review.
- Should reminders be in-app only or use browser notifications? Background limitations and permission UX need explicit design.
- What data must a backup include, and what should happen if a timer is active during restore?

### Acceptance and evaluation

For each approved work item: targeted tests, typecheck, full unit suite, production build and before/after screenshots at desktop/360/412. High/Very High risk phases must not proceed until full gates and required screenshots pass, with no observed behavior regression. Track the known failing baseline honestly and resolve it for a genuinely green release.

Use keyboard-only interaction, 200% zoom, long names, locked/count-up children, zero budget, completed families, rewards, overtime, view-only and reload states. For product validation, observe people trying to start a Session, capture an interruption, find today's task, take a break and restore a backup. Measure confusion/clicks/errors and task time; page height is not a substitute for usability.

New features should be opt-in or explicitly invoked where appropriate. Undo/confirmation boundaries must reflect transaction safety, not just visual convenience. Any implementation update should be deployed after verification under the user's deployment preference; an audit/report alone does not require a production deployment.

## 10. Evidence map and handoff

| Area | Primary implementation / tests | Representative fresh screenshots |
| --- | --- | --- |
| Shell and Settings | `src/App.tsx`, `src/ui-refresh.css`, `src/components/WorkspacePrimitives.tsx`, mode/settings E2E | `desktop-settings.png`, `mobile-360-session-populated.png` |
| Session allocation | `timeAllocation.ts`, `sessionSubActivities.ts`, `sessionRun.ts`, allocation/modes tests | `desktop-session-populated.png`, `desktop-active.png`, `mobile-412-active.png` |
| Auto-spread | `SessionSubActivitySheet.tsx`, `sessionAutoSpread.test.ts`, `e2e/session-auto-spread.spec.ts` | `desktop-auto-spread.png`, `mobile-360-auto-spread.png` |
| Daily | `DailyPlanner.tsx`, `DailyProgressDisplay.tsx`, `taskPlanning.ts`, shared/Daily tests | `desktop-daily.png`, `mobile-360-daily.png`, `desktop-shared-daily-populated.png` |
| Free Flow / Quick Action | `FreeFlowMode.tsx`, `freeFlow.ts`, `quickActionFunding.ts`, Free Flow tests | `desktop-free-flow-active.png`, `desktop-quick-action.png` |
| Earned rest | `flowRewards.ts`, `bankedRest.ts`, `sessionRewardGoal.ts`, corresponding E2E | `desktop-flowmodoro-custom.png`, `mobile-412-flowmodoro-break.png`, `desktop-reward-invalid.png` |
| Organizer | `UnifiedOrganizer.tsx`, organizer/catalog/task repositories, Organizer E2E | `desktop-organizer-populated.png`, `mobile-360-task-editor.png`, `desktop-activity-editor.png` |
| Records / analysis | `ActivityHistoryModal.tsx`, `SessionReportModal.tsx`, `InsightsSheet.tsx`, record/insights tests | `desktop-history.png`, `mobile-412-completed-report.png`, `desktop-insights.png` |
| Recovery / PWA | `controller.ts`, `storage.ts`, `useTimerLifecycle.ts`, `PwaUpdatePrompt.tsx`, lifecycle/PWA tests | `desktop-view-only.png`, `mobile-360-overtime.png` |

All screenshots above live under `UI_REFRESH_SCREENSHOTS/full-app-audit-2026-10-03/`. Baseline harness: `scripts/ui-refresh-capture.mjs`. Supplementary harness: `scripts/full-app-audit-extra.mjs`. Both use isolated profiles/fixtures; the supplementary script reproduces populated Organizer/planner and the Escape probe without modifying user data.

Prior context: `UI_TIGHTENING_AUDIT.md`, `UI_REFRESH_REVIEW.md`, `UI_SESSION_CARD_SCREENSHOTS/README.md`, `UI_IMPROVEMENT_AUDIT_ASTRA_MEDIUM.md`. Older screenshots and metrics are historical context, not substitutes for the fresh evidence.

**Bottom line:** keep TimeSlice's strong budgeting/reward/recovery model and compact cards. Make the next action easier to reach and its consequences easier to understand. Protect the user's data first; then add reusable plans and smarter estimates, not more simultaneous UI.
