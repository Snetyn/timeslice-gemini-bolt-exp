# TimeSlice UI Tightening Audit

## Scope and evidence

This document audits the existing TimeSlice desktop UI and responsive behavior. It is not a redesign specification and does not authorize production-code changes. Findings describe presentation opportunities, risks, and decisions for a future pass while preserving current behavior.

Evidence:

- Full review of the React/Vite source, active components, inline App.tsx UI, repositories, domain state, persistence, compatibility code, and e2e tests.
- Visual inspection of the running application at approximately 1366 × 768, 360 × 800, and full-page Session, active timer, Daily, Free Flow, Flowmodoro, Settings, and Unified Organizer states.
- Static checks already run: typecheck passed; lint passed; 52 Vitest files and 251 tests passed.
- format:check reported issues in 103 files. No formatting changes were made.
- Build and browser e2e execution were not run; the e2e suite was inspected as behavioral evidence.

Time allocation, persisted timer state, reward-rest contracts, shared task occurrences, multi-window ownership, and IndexedDB compatibility are safety-sensitive behavior. Any future visual tightening must preserve those invariants and should be staged behind the existing tests.

## 1. Executive overview

TimeSlice has a coherent and unusually broad productivity model: a global timer shell, Session, Daily, Free Flow, and Flowmodoro modes, a task/activity organizer, planned allocation, reward/rest accounting, tags, charts, reports, history, and local-first recovery. The dominant issue is not missing functionality. It is that too many concepts are presented with similar visual weight at once.

The most valuable direction is hierarchy:

- Make the active timer and next safe action visually dominant.
- Separate global navigation, mode navigation, planning controls, analytics, and configuration.
- Keep advanced functions available, but disclose them closer to the decision they affect.
- Establish a small visual vocabulary for primary, secondary, status, warning, time-pool, and destructive actions.
- Add scope to overloaded terms such as history, activity, task, rest, and vault.
- Preserve all paths until product owners decide which system is canonical.

The default Session setup illustrates the problem. A relatively narrow centered card sits inside a large desktop canvas, then stacks similarly bordered panels for reward rest, duration, goal, allocation, activities, tags, and start. The user must scan several layers before answering: what am I starting, for how long, and with what activities?

Settings intensifies the issue. When opened inline, the observed page was approximately 5,700 pixels tall and pushed the primary mode workspace far below the fold. Discoverability is good, but an app-level configuration surface is competing with the timer workflow.

Mobile behavior is structurally sound: the inspected 360-pixel view showed no horizontal overflow and many controls meet the 44-pixel touch-target intent. The cost is vertical expansion: global actions wrap, mode controls become a grid, and nested cards create a long scroll. Mobile tightening should focus on order and disclosure rather than simply shrinking controls.

Highest-risk areas:

1. Synchronized Session percentage/minute/slider allocation.
2. Timer ownership, view-only windows, take-over, and reload recovery.
3. Reward Rest, Session Reward Goal, banked rest, Time Vault, and Flowmodoro balances.
4. Shared task occurrences across Organizer, Daily, and Session.
5. Legacy/current planner and organizer coexistence.
6. Persisted settings and IndexedDB/localStorage compatibility.

Conclusion: resolve hierarchy and vocabulary before broad visual polish. Polishing isolated cards would make the application look more finished without reducing the scanning burden.

## 2. Current UI architecture

### 2.1 User-facing hierarchy

The experience has five layers:

1. Global shell: TimeSlice, Tasks, History, Insights, Choose next, Quick action, Settings, ownership and PWA prompts.
2. Mode switcher: Session, Daily, Free Flow, Flowmodoro.
3. Mode workspace: Session setup/active timer, legacy/shared Daily, Free Flow run tree, Flowmodoro/rest-bank workspace.
4. Contextual tools: task picker, tag picker, allocation/funding dialogs, sub-activity sheet, decision checkpoint, report, history, insights, Quick Action.
5. Organizer/editor surfaces: Unified Organizer, organizer editor, Daily planner/editor, and legacy management paths.

The concept hierarchy is reasonable. The visual shell currently gives many first-layer tools equal button treatment, while the mode workspace mixes immediate work, planning, analytics, and configuration without a strong “needed now versus available if needed” distinction.

### 2.2 Implementation topology

The application is React 19 with Vite, TypeScript, Tailwind utilities, Dexie-backed IndexedDB, and a local-storage-compatible facade. The main composition remains concentrated in src/App.tsx, approximately 21,000 lines, with top-level state and many inline components. Reusable components exist under src/components.

Active UI layers include:

- App.tsx mode routing, timer state, settings, Session setup, active Session, inline legacy paths, and overlays.
- UnifiedOrganizer, DailyPlanner, DailyProgressDisplay, FreeFlowMode, report/history/insights, allocation, task-picker, subactivity, tag, and decision components.
- Domain/repository modules under src/domain and src/data.
- Storage compatibility and cross-window coordination under src/lib/storage.ts and src/lib/controller.ts.
- Global CSS foundations under src/index.css.

There are two reuse patterns: explicit components/primitives and large raw Tailwind/inline JSX regions. A visually simple component may still own persistence, timer transitions, or compatibility writes, so presentation changes require architectural caution.

### 2.3 State and persistence architecture

The UI is backed by a versioned Dexie database named timeslice with settings, session/daily activities, tags, templates, categories, timers, reports, runs, activity sessions, life areas, folders, definitions, decision data, task occurrences, daily plans, compatibility, and metadata. The storage facade maps older localStorage-shaped keys into IndexedDB, while BroadcastChannel and Web Locks/revision fallback coordinate windows.

The UI therefore distinguishes draft, planned, live, earned, available, persisted, and computed values. A future design system must not flatten these into generic editable fields.

### 2.4 Mode and migration semantics

Visible modes are Session, Daily, Free Flow, and Flowmodoro. The persisted route still uses single for Free Flow, so code, migration, or test terminology may say Single Activity while the UI says Free Flow.

The source also contains parallel or legacy paths:

- Daily planner onboarding can enable the shared tasks planner or retain legacy Daily.
- The active Tasks entry opens UnifiedOrganizer, while ActivityManagementPage remains inline in App.tsx.
- TasksHub, ActivityManager, QuickCreateActivity, DailyTagWheels, SingleActivityMode, old chart paths, and old modal helpers remain in the source or imports/tests.

Classify these as active, migration-only, rollback-only, or removable before cleanup. They are evidence of migration, not safe deletion candidates.

### 2.5 Mental-model mismatches

- Tasks opens a Tasks & Activities organizer, not only tasks.
- Free Flow carries old Single Activity semantics.
- History can mean activity records, session reports, organizer task history, or Free Flow runs.
- Rest/time can mean Time Vault, Reward Rest, banked rest, Quick Break, Quick Reserve, or Reward Bank.
- Daily can mean a legacy activity timeline or the shared task planner.
- Activity can mean a timed session item, reusable definition, Daily activity, Free Flow action, or historical record.

The fix is scope labels and hierarchy, not necessarily feature removal.

## 3. Complete feature inventory

The inventory covers significant active features, contextual controls, stateful surfaces, and legacy/migration paths that affect redesign safety.

### 3.1 Global shell, modes, and system states

| Area | Feature | Entry/context | State/persistence | Audit note |
|---|---|---|---|---|
| Shell | TimeSlice title/return context | Main shell, Organizer, overlays | UI route | Stable product anchor |
| Shell | Tasks | Header → Unified Organizer | Query, filters, editor | Label understates Tasks & Activities scope |
| Shell | History | Header → ActivityHistoryModal | Activity records, removed toggle | Separate from reports/task history/runs |
| Shell | Insights | Header → InsightsSheet | Today/week/month and chart state | Secondary to active timer |
| Shell | Choose next | Header/after activity → DecisionCheckpoint | Opportunity/momentum state | Intentional decision surface |
| Shell | Quick Action | Header/active Session | Action, source, remembered funding | Powerful shortcut; source/target explicit |
| Shell | Settings | Header, inline region | Large persisted settings object | Current placement creates long competing page |
| Shell | View-only banner | Another window owns timer | Controller state | Must never imply writes succeeded |
| Shell | Take control | View-only banner | Lock/revision ownership | Consequential; retain status feedback |
| System | PWA update/install | App/browser prompts | Service-worker/browser state | Separate from timer hierarchy |
| System | Startup recovery | main.tsx database error | Database availability | Calm, explicit recovery state |
| Modes | Session/Daily/Free Flow/Flowmodoro | Mode selector | currentMode | Free Flow persists as single |
| Modes | Mode lock | While Free Flow active | freeFlowActive | Disabled-state explanation needed |
| System | Empty/invalid/conflict/paused/overtime | Across workspaces | Validation/lifecycle | Preserve labels, not only colors |

### 3.2 Session setup

| Area | Feature | Entry/context | State/persistence | Safety note |
|---|---|---|---|---|
| Plan | Duration or end time | Session setup | durationType, total, endTime | Two planning models |
| Plan | Total session | Setup summary | Computed | Primary confirmation value |
| Rest | Reward Rest summary | Setup card | Scheduled/available/total/used/banked | Important accounting |
| Rest | Add/unschedule/auto-fill | Rest card | Reward contract | Distinguish scheduled from available |
| Goal | Enable Session Reward Goal | Setup card | sessionRewardEnabled | Changes feasibility |
| Goal | Goal minutes, reserved/live fill | Goal card | Goal/funding mode | Preserve calculation semantics |
| Goal | Preview | Goal card | Focused work/rest/pace/max/fit | Keep explanation next to blocker |
| Allocation | Time Allocation panel | Setup, setting controlled | Percentages/minutes/locks | Core plan, not generic setting |
| Allocation | Slider/dividers | Allocation panel | Draft allocation | Must remain synchronized |
| Allocation | Distribute/total/Spider | Activities header | Rebalance/currentPage | Shortcut plus analysis route |
| Activities | Add Activity/Add from Tasks | Activity area | Session activities/task occurrence | Cross-mode sharing |
| Activities | Reorder | Activity list | Plan order/focus sequence | Preserves navigation |
| Activities | Name/color | Activity card | Draft/session activity | Color reused in charts/timer |
| Activities | Lock/unlock/delete | Activity card | Allocation and plan | Guard last activity/dependencies |
| Activities | Percentage/minutes | Activity card | Linked allocation values | Very high-risk synchronization |
| Activities | Count up | Activity card | Count-up flag | Excluded from percentage plan |
| Activities | Tags | Activity card | Shared tag records | Cross-mode vocabulary |
| Activities | Subactivity/add time | Activity card/sheet | Parent-child funding | Maximum/proportional checks |
| Plan | Start Session | Bottom of setup | Timer transition | Disabled until allocation/reward valid |

### 3.3 Active Session and funding

| Area | Feature | Entry/context | State/persistence | Safety note |
|---|---|---|---|---|
| Timer | Current activity identity | Timer card | Current index/name/color | Primary focus |
| Timer | Linear/circular progress | Timer card | Display settings | Preserve semantic labels |
| Timer | Countdown/count-up | Timer card | Activity timing | Core readout |
| Timer | Active/paused/completed | Timer card | Timer lifecycle | Do not rely on color alone |
| Timer | Pause/resume | Header/timer | isPaused | Primary transition |
| Timer | Reset | Active header | Session reset | High consequence |
| Timer | Exit/preserve | Active header | Session preservation | Explain what stops/saves |
| Timer | Random/next | Active header | Activity transition | Secondary focus change |
| Timer | Time Vault/Predicted End | Timer card | Vault/computed timing | Distinct time-pool scope |
| Timer | Borrow/transfer/fund | Allocation dialog | Source, target, amount, preview | Donor/target invariants |
| Timer | Use all/remember choice | Funding dialog/Quick Action | Live maximum/preference | Explain “all” |
| Timer | Conflict/retry | Funding/allocation | Revision conflict | Preserve draft |
| Runtime | Flowmodoro reserve | Active Session | Quick reserve/rest | Embedded time pool |
| Runtime | Reward status/use/rest/bank | Active Session | Contract accounting | Preserve earned/available/used |
| Runtime | Tag balance | Active Session | Tag/meter/chart state | Repeated analytic panel |
| Runtime | Activity list | Active Session | Ordered statuses | Focus navigation |
| Runtime | Complete/check/priority | Activity row | Early completion/protection | May trigger policy/rest |
| Runtime | Subactivity/add/reactivate/transfer | Activity row | Child/time/vault state | Preserve donor logic |
| Runtime | Session report | Completion | Persisted report | Summary/task wheel/history |

### 3.4 Reward Rest and Flowmodoro

| Area | Feature | Entry/context | State/persistence | Safety note |
|---|---|---|---|---|
| Rest | Banked Reward Rest | Session/Flowmodoro | Banked balance | Protected/starred/locked warnings |
| Rest | Schedule/unschedule/reset | Rest card/dialog | Scheduled balance | Confirmation and effect |
| Flowmodoro | Standalone balances | Flowmodoro mode | Quick Break/Reward Bank | Two systems side by side |
| Flowmodoro | Quick Break/Vault Rest/Combined | Source selection | Depletion/source order | Similar names need scope |
| Flowmodoro | Full/custom break | Source cards | Amount/capacity | Constrained inputs |
| Flowmodoro | Earned today | Flowmodoro | Reward accounting | Historical context |
| Flowmodoro | Reset Quick/Bank | Flowmodoro | Confirmation | High consequence |
| Flowmodoro | Ratio/cap/expiry/goal | Settings/cards | Persisted settings | Advanced but semantic |
| Flowmodoro | Embedded Flow Reserve | Session/Daily | Reserve state | Standalone/embedded duplication |
| Flowmodoro | Stop/return unused | Active break | Remaining/return behavior | Destination must be clear |

### 3.5 Daily legacy and shared planner

| Area | Feature | Entry/context | State/persistence | Safety note |
|---|---|---|---|---|
| Daily | Progress/current time/until reset | Daily | Current day | Primary context |
| Daily | Linear/circular; tasks/full day | Progress controls | View/scope | Repeated visualization controls |
| Daily | Hide completed | Progress controls | Setting/filter | Visibility state |
| Daily | Timeline/legend/end summaries | Daily | Current/predicted/activity/day end | Many “end” concepts |
| Daily | Start/stop/complete | Activity card | Active/completion | Core timing |
| Daily | Overtime/soft deadline/rollover | Activity card | Urgency/carry policy | Preserve warnings and reasons |
| Daily | Subtasks | Activity card | Nested completion | Guard early completion |
| Daily | Edit/delete | Activity card | Full activity editor | Contextual destructive action |
| Daily | Quick add/Advanced add | Daily bottom | Smart/full capture | Two intentional speeds |
| Daily | Auto-Schedule/total | Activity section | Scheduling | Explain moves |
| Daily | Tag balance/analytics | Daily lower regions | Shared tags/metrics | Secondary to current activity |
| Daily editor | Duration, %, color, subtasks | Edit modal | Activity draft | Dense editor |
| Daily editor | Soft deadline/time window/status | Edit modal | Scheduling/status | Multiple semantics |
| Planner | Usable day onboarding | Shared planner | Window/version | Product-level choice |
| Planner | Enable shared/keep legacy | Onboarding | dailyPlannerVersion | Fallback must remain |
| Planner | Planned/available/shortfall/unallocated | Planner summary | Capacity | Core accounting |
| Planner | Inbox/conflicts | Planner | Unscheduled/conflict | Planning triage |
| Planner | Exact due switch/delay | Alert | Due occurrence | Must not unexpectedly interrupt timer |
| Planner | Flexible/exact/window/adaptive | Task card/editor | Occurrence semantics | Explicit scheduling type |
| Planner | Placement sliders | Task card | Range/adaptive estimate | Advanced planning |
| Planner | Estimate reached | Task card | Done/continue overtime/adjust | Preserve choice |
| Planner | Start/complete task | Task card | Shared occurrence | Session picker shares it |

### 3.6 Free Flow

| Area | Feature | Entry/context | State/persistence | Safety note |
|---|---|---|---|---|
| Run | New run name/start blank | Free Flow empty state | Session run | Lowest-friction start |
| Run | Quick/Bank summary | Free Flow header | Reward/funding balances | Reuses time vocabulary |
| Run | Action timer/pause/resume | Active run | Current node/run state | Persisted through reload |
| Run | Complete/stop/end | Active run | Run record | End semantics |
| Run | Nested node tree | Active run | Groups/leaf actions | Core flexible-work model |
| Run | Add child/action/group | Tree | Run structure | Keep easy to discover |
| Run | Up/down/delete | Node menu | Tree order/removal | Group deletion confirmation |
| Run | Quick/Medium/Hard classification | Completion modal | Reward/insight classification | Post-action choice |
| Run | Keep timing | Completion modal | Deferred classification | Preserve timing |
| Run | Rest checkpoint | Run transition | Quick Reserve full | Rest/continue decision |
| Run | Suggested next | Sticky prompt | Next-action state | Contextual decision support |
| Run | Save reusable activity | End prompt | Organizer definition | Crosses models |
| Run | History record | Activity history | Activity session/run records | Scope distinction |

### 3.7 Organizer and legacy managers

| Area | Feature | Entry/context | State/persistence | Audit note |
|---|---|---|---|---|
| Organizer | Back to Timer | Full-screen sticky header | Browser history | Escape path tested |
| Organizer | Add menu | Header | Task/activity/folder/list/tag/area | Object type needs clarity |
| Organizer | Search | Header | Cross-object query | Global organizer filter |
| Organizer | Smart views | Left/upper region | All/Inbox/Today/Upcoming/Completed | Task scopes |
| Organizer | Archived toggle | Organizer | Archived visibility | Recovery |
| Organizer | Folders/lists/tree | Left region | Hierarchy and selection | Collection navigation |
| Organizer | Tags Any/All/Clear | Left region | Shared tags/filter | Scope differs from analytics |
| Organizer | Life Areas | Left region | Organizer/insight data | Cross-feature |
| Organizer | Tasks | Main region | Definitions/occurrences | Core work list |
| Organizer | Reusable Activities | Main region | Definitions/baseline duration | Session/Free Flow source |
| Organizer | Task/activity editor | Sheet/editor | Name, list, area, date, status, estimate | Dense canonical candidate |
| Organizer | Scheduling details | Editor | Fixed/adaptive/flexible/exact/window | Preserve semantics |
| Organizer | Recurrence/priority | Editor | Recurrence/protected | Rollover/eligibility |
| Organizer | Archive/restore | Editor | Lifecycle | Reversible |
| Organizer | History | Details section | Completed/missed tasks | Not activity history |
| Organizer | Compatibility | Details section | Legacy counts/adopt/repair | Maintenance, not ordinary work |
| Legacy | TasksHub/ActivityManager | Source components | Older task/activity/area paths | Reachability decision required |
| Legacy | ActivityManagementPage | Inline App path | Templates/categories/tags/mode assignment | No active setter found; investigation |

### 3.8 Tags, analytics, reports, history, and recovery

| Area | Feature | Entry/context | State/persistence | Audit note |
|---|---|---|---|---|
| Tags | Search/create/assign/remove | Picker, rows, organizer | Shared tag records | Preserve malformed-legacy resilience |
| Tags | Any/All/Clear | Tag balance/organizer | Filter state | Different scopes |
| Tags | Plan/remaining/actual | Tag balance | Metric | Changes chart interpretation |
| Tags | Donut/radar/RPG/Spider | Tag panel/spider page | Chart view/settings | Many encodings |
| Progress | Linear/circular, task/full-day | Daily/session | View settings | Repeated controls |
| Reports | Summary/task wheel/recent sessions | Completion modal | Persisted report view/history | Plan/actual/delta/overtime/reward |
| Activity history | List/removed/correct/remove/restore | History modal | Activity records | Running records protected |
| Insights | Today/week/month; recorded/focus; decisions; life area | Full-screen sheet | Analytics state | Link to Organizer |
| Recovery | Loading/database error/view-only/conflict | App/overlays | Ownership/revision/storage | Never imply write success |
| PWA | Offline shell/update/install | App/browser | Service worker | System-level surface |

## 4. Workflow map

| User goal | Current path | Required decisions | Main friction | Preservation requirement |
|---|---|---|---|---|
| Start planned focus | Session → duration/end → reward/rest → allocation → activities → Start | Duration, activities, proportions, reward goal | Long setup; equal-weight cards; Start far below plan | Allocation/reward feasibility |
| Start from existing work | Organizer or Session → Add from Tasks | Search, scope, occurrence, remaining time | Two search surfaces and naming mismatch | Shared occurrence behavior |
| Continue active session | Active timer → pause/complete/switch/add time | Current state and next action | Dense header and many time pools | Timer/ownership/predicted end |
| Recover another window | View-only banner → Take control | Understand owner and claim | Banner may be missed | Web Lock/revision safety |
| Run quick action | Quick Action → name → funding → Start | Source and protected-current choice | Dense funding terms; hidden among header buttons | Donor/target and fixed predicted end |
| Work through day | Daily → view/scope → current card → start/complete | Planner version, schedule, overtime/deadline | Legacy/shared systems and timeline concepts | Occurrences/deadline policies |
| Plan inbox | Planner → Inbox/conflicts → scheduling detail | Window/estimate/flexible/exact | Advanced controls embedded in cards | Scheduling semantics |
| Work without preallocation | Free Flow → start → nested actions → classify | Hierarchy and classification | Post-action rest/next/save decisions | Run tree/history/classification |
| Take earned rest | Flowmodoro → source → amount → start/stop | Source and amount | Similar balance names | Source order/cap/expiry/return |
| Review work | History/Insights/report | Record scope/date | Four history concepts | Preserve separate records |
| Fix record | History → record → Correct | Name/start/duration | Modal and specific terminology | Running records remain protected |
| Organize reusable work | Organizer → add/edit | Object type, scheduling, tags | Broad organizer and compatibility noise | Definitions/occurrences/metadata |
| Inspect tag balance | Session/Daily → Tag balance/Spider | Tags, metric, chart | Repeated analytic panel | Any/All/metric/chart/history |
| Configure system | Settings → long inline list | Find behavior/display setting | Displaces workspace | All defaults and persisted fields |

### 4.1 Workflow state transitions

1. Hydrate local data and claim timer ownership.
2. Select or retain a mode.
3. Create or load a plan/run.
4. Validate duration, allocation, task eligibility, and reward constraints.
5. Start and persist timer state.
6. Transition among active, paused, completed, overtime, rest, and decision states.
7. Record activity/session/run data.
8. Offer report, history, insights, or next-action decisions.
9. Sync changes across windows and preserve recovery on reload.

The visual system should make the current step and next valid action apparent without hiding the state that explains why an action is unavailable.

## 5. Screen-space analysis

### 5.1 Desktop at approximately 1366 × 768

Default Session setup uses a centered card roughly 850–900 pixels wide in a pale radial-gradient canvas. The calm outer margins underuse a desktop viewport for a planning-heavy application.

Inside the card, six global buttons precede the mode selector; reward rest and Session Duration come early; Session Reward Goal, Time Allocation, Activities, and Tag balance continue as stacked regions; Start Session is at the bottom. The result is a narrow document column rather than a desktop workspace.

Important relationships are vertical rather than local:

- Total session is separated from allocation.
- Goal controls are separated from the reward-rest summary they affect.
- Tag analytics has similar weight to planning controls.
- Start is far from the inputs that determine eligibility.

Active Session uses a narrower max-width than setup; Organizer uses a wider full-screen workspace. There are several competing definitions of “main workspace.”

### 5.2 Mobile at approximately 360 × 800

The inspected mobile view had no horizontal overflow. The layout is structurally safe, but vertically long:

- Header actions wrap into two rows.
- Mode controls become a two-by-two grid.
- Reward Rest wraps into a tall card.
- Goal, allocation, activities, tags, and Start are sequential.

The 44-pixel touch-target intent is a strength. Secondary controls consume the same vertical rhythm as task-critical controls, so mobile improvement should prioritize ordering/disclosure rather than shrinking controls.

### 5.3 Daily

Daily exposes progress, current time, scope, legend, multiple end values, activities, tag balance, and analytics. The information is useful but long. “What should I do now?” and “How is the whole day performing?” compete in the same scroll.

### 5.4 Settings

Settings produced an observed full page around 5,700 pixels tall. It contains display, progress, mobile, Flowmodoro, reward, Daily, tag, scheduling, and prompt controls, often as compact rows inside colored nested panels. This is primarily a placement problem: app-level configuration is appended to the timer document instead of feeling like a separate configuration workspace.

### 5.5 Organizer

Unified Organizer uses a full-screen white/slate surface, max-width around 5xl, sticky header, search, smart views, and a desktop two-column layout. It uses desktop space more appropriately for browsing and hierarchy. Empty-state blank areas are acceptable but could be used for a clearer first-capture affordance.

### 5.6 Space assessment

Good use: timer typography, active progress, full-screen Organizer, Free Flow tree, sticky overlay headers.

Misallocated space: large desktop margins beside a vertically dense timer, repeated padding/borders in settings, analytics before primary activity actions, ungrouped header buttons, and mobile wrapping without frequency grouping.

Space that should remain: timer readout and activity identity, safety previews, ownership/conflict/overtime/reward blockers, and mobile touch padding.

## 6. Visual hierarchy analysis

### 6.1 Current hierarchy

The current language generally signals dark slate filled buttons as default actions, blue/indigo selection, violet reward/Flowmodoro, green success, amber warning, red destructive, and pale gray/slate containment. These semantics are understandable in isolation, but many tinted cards and bordered panels compete at once.

In default Session setup, the first visual anchors are the header/global buttons, mode selector, Reward Rest, Session Duration, Session Reward Goal, then allocation/activities. The core “start a valid planned session” path is not represented as one dominant route.

In active Session, the timer and current activity read first, which is appropriate. The header still groups Insights, Pause, Reset, Exit, Random, and Quick together even though they differ greatly in frequency and consequence.

### 6.2 Containment burden

The interface frequently stacks page background, outer Card, tinted section, nested border, inner activity card, and chip/button group. This creates a card-inside-card rhythm where a warning, metric, configuration group, and activity item can look like the same object.

### 6.3 Primary, secondary, and tertiary actions

The shared Button primitive establishes default, destructive, outline, and ghost variants, but hierarchy is not always applied:

- Start Session is the key setup action but can appear as a quiet disabled button without a nearby blocker explanation.
- Add Activity, Add from Tasks, Quick add, Advanced add, Quick Action, Free Flow add, and Organizer Add are all creation paths, with no single contextual capture path dominating.
- Settings, History, Insights, Choose next, and Tasks receive similar header treatment.
- Reset, Exit, Stop, delete, and reset-bank actions have different consequences but often rely on small icons/quiet buttons.

### 6.4 Progressive disclosure

Good disclosure candidates:

- Advanced display/progress settings.
- Mobile zoom/compact mode.
- Flowmodoro caps, expiry, catch-up, and smoothing.
- Daily recurrence, windows, and adaptive placement details.
- RPG metric/chart configuration.
- Compatibility repair/adoption tools.
- Low-frequency task-editor fields.
- Detailed reward accounting after a compact summary.

Keep visible near the action:

- Current timer, current activity, pause/resume, stop/exit.
- Ownership/view-only and take-over.
- Session total, allocation validity, immediate Start/Continue.
- Active Daily task and next safe action.
- Conflicts, overtime, deadline alerts, reward blockers.
- Funding source, target, and effect in a transfer dialog.

### 6.5 Interaction distance

High-distance relationships:

- Session duration versus activity allocation.
- Reward goal inputs versus reward-rest summary.
- Allocation validity versus Start Session.
- Daily current task versus whole-day analytics.
- Settings toggle versus settings content and mode workspace.
- Flowmodoro source choice versus balance explanations.

Reduce distance for immediate work, while retaining a short path to advanced information.

## 7. Component consistency

### 7.1 Shared primitives

| Primitive | Current baseline | Consistency issue |
|---|---|---|
| Button | Default/destructive/outline/ghost; compact and large heights; rounded-md; focus ring | Raw buttons use other padding, colors, radii, and icon sizes |
| Input | h-9/h-10, slate border, focus ring, 16px mobile input behavior | Native inputs/selects vary in inline/legacy areas |
| Card | White background, border, shadow-sm, rounded-lg, responsive padding | Raw panels use rounded-xl/2xl/full, gradients, and ad hoc borders |
| Focus | Global focus-visible outline/rings | Custom overlays and raw controls need spot checks |
| Touch target | .touch-target and many min-h-11 rows | Desktop density suffers when mobile-safe sizing is universal |

### 7.2 Pattern variants

| Pattern | Current variants | Tightening concern |
|---|---|---|
| Mode selection | Tablist buttons, segmented controls, tabs, ordinary buttons | Similar selected states have different semantics |
| Boolean choice | Checkbox, switch, aria-pressed button, toggle-like control | Persistent setting versus current filter is unclear |
| Overlay | Centered modal, bottom sheet, full-screen sheet, native confirm | Escape/focus/scroll behavior differs |
| Header | Timer, Organizer, modal, Free Flow headers | Action order and close/back affordances vary |
| Row | Session, Daily, task, organizer, history rows | Status/action placement differs |
| Status | Badge, tinted panel, text, progress fill, icon, border | Color is not always paired with a stable label |
| Chart | Linear, circular, donut, radar, RPG, task wheel | Many encodings and control placements |
| Disclosure | Details, collapsible section, inline card, modal | Advanced content appears at several levels |
| Destructive action | Red button, trash icon, native confirm, in-row action | Consequence and confirmation model varies |

### 7.3 Overlay contract

Legitimate overlays include Session Report, Activity History, Insights, Session Task Picker, Time Allocation, Session Sub-Activity, Quick Action, Decision Checkpoint, Daily edit, Organizer editor, Flowmodoro confirmations, and Free Flow prompts. They should not be forced into one visual shape, but they should share documented contracts for title/scope, focus entry/return, close/back, scroll region, primary/secondary actions, destructive confirmation, breakpoint behavior, and z-index ownership.

Current overlay z-index and shell patterns vary, creating both visual and implementation risk.

### 7.4 Typography and icons

Global typography uses a system/Avenir/Helvetica/Arial stack with 1.5 line-height. Many Tailwind text sizes are used, but no explicit visible type scale governs labels, section titles, timer display, or numbers.

The inline Icon component has a limited path vocabulary, while other App.tsx/legacy areas reference additional names or raw symbols. The icon vocabulary is not centrally constrained; references such as square, timer, clock, and refresh-cw should be verified against the active map before relying on them in a redesign. This is a verification concern, not a confirmed runtime defect.

Mojibake-like close/arrow characters appeared in source/terminal output. Verify whether that is encoding or runtime rendering before visual QA sign-off.

## 8. Control-placement analysis

| Control category | Current examples | Current placement | Assessment |
|---|---|---|---|
| Always visible | Current timer, current activity, pause/resume, ownership | Timer header/body | Correct; separate from secondary actions |
| Global navigation | Tasks, History, Insights, Choose next, Quick Action, Settings | Main header | Correct scope, flat treatment |
| Mode navigation | Session/Daily/Free Flow/Flowmodoro | Mode selector | Correct scope; explain disabled state |
| Contextual creation | Add Activity, Add from Tasks, Quick add, add action/group | Relevant list/row | Appropriate; needs role labels |
| Inspector/editor | Daily editor, Organizer editor, settings | Modal/sheet/inline | Appropriate for complexity; settings too disruptive inline |
| In-row actions | Complete, priority, edit, delete, subtasks, transfer | Rows/cards | Useful but icon-dense |
| Analysis | Tag balance, charts, insights, reports | Setup/active/Daily/modal | Often competes with primary work |
| Safety | Reset, stop, exit, reset bank, delete | Header/cards/rows | Consequence grouping varies |
| Migration | Compatibility, adopt/repair, old paths | Organizer disclosure/source | Separate from everyday work |

Presentation directions:

- Keep global navigation stable but group by work, review, and configure.
- Keep mode switching prominent.
- Put the next action next to the state it changes.
- Put advanced settings in a configuration workspace or labeled disclosure.
- Keep blockers beside the action they block.
- Keep chart controls with the chart.
- Put destructive and migration actions behind explicit but accessible grouping.

## 9. Duplication analysis

### 9.1 Useful contextual duplication

Preserve duplication that lowers interaction distance:

- Add from Tasks in Session and planning in Daily.
- Quick Action globally and during an active Session.
- Flowmodoro standalone and embedded reserve row.
- Tag assignment in rows and tag-balance analysis.
- Session report followed by Insights.
- Organizer creation and Free Flow “save as reusable activity.”

### 9.2 Semantic duplication needing scope labels

The most confusing overlaps are Reward Rest/banked rest/Reward Bank/Quick Break/Quick Reserve/Time Vault; activity records/reports/task history/Free Flow runs; tasks/activities/reusable activities/session activities/Daily activities/Free Flow actions; and current/predicted/activity/day-end times.

The likely remedy is scope-specific naming and source/target language, not removal.

### 9.3 Current and legacy systems

The source contains UnifiedOrganizer alongside TasksHub, ActivityManager, and ActivityManagementPage; DailyPlanner alongside legacy Daily; FreeFlowMode alongside SingleActivityMode; current RPGStatsChart alongside older chart paths; TimeAllocationDialog alongside older borrow/siphon helpers; and current tag/activity flows alongside older management components.

Reachability is not fully established for every path. Classify active, migration-only, rollback-only, and removable before cleanup. A redesign must not silently choose a canonical system by deleting the others.

### 9.4 Repeated visual motifs

Nested white cards, violet reward panels, 44-pixel rows, search-plus-chips, chart selectors, Add buttons, status badges, and progress bars repeat throughout the app. The motifs are useful, but without scope tokens they make distinct objects look interchangeable.

## 10. State/mode analysis

### 10.1 State layers

| State layer | Examples | User-visible consequence | Redesign risk |
|---|---|---|---|
| Ownership | Controller owner, view-only, take-over | Writes enabled/disabled | Very high |
| Mode | Session, Daily, Free Flow, Flowmodoro | Entire workspace changes | High |
| Timer lifecycle | Idle, active, paused, complete, overtime | Actions and progress change | Very high |
| Session plan | Draft, frozen, active allocation | Editing availability changes | Very high |
| Activity focus | Current index, active/completed/skipped | Timer/list emphasis changes | High |
| Duration model | Fixed, end time, count-up | Allocation/display semantics | High |
| Reward contract | Scheduled, available, earned, used, banked, goal | Time pools and end behavior | Very high |
| Funding | Donor, target, live maximum, remembered source | Predicted end/allocation changes | Very high |
| Flowmodoro break | Source, drain/postpone, remaining, unused return | Active timer behavior | Very high |
| Daily planner | Shared tasks-v1 or legacy | Different UI/state model | Very high |
| Daily schedule | Flexible, exact, window, adaptive, rollover, overtime | Card controls and warnings | High |
| Free Flow run | Tree, current action, classification | Run structure/history | High |
| Tag analytics | Selected tags, Any/All, metric, chart | Chart scope changes | Medium |
| Settings | Display, progress, mobile, daily, Flowmodoro, reward | Many regions change | High |
| Organizer editor | New/edit object, details, archive | Fields and save actions | High |
| Compatibility | Legacy counts, adopt/repair | Maintenance tools change | High |
| Persistence | IndexedDB revision, mirrors, BroadcastChannel | Reload/cross-window outcomes | Very high |

### 10.2 State presentation problems

The UI sometimes shows a computed value without enough indication of its category:

- available versus scheduled versus total rest
- planned versus actual versus remaining time
- earned versus usable versus banked reward
- current versus predicted versus activities/day end
- estimate versus adaptive remaining time
- active versus paused versus view-only timer

Future components should use explicit state labels and, where necessary, a short explanation. Changing only colors will not solve these distinctions.

### 10.3 Progressive disclosure by risk

Low-risk candidates: chart view selection, RPG level configuration, mobile compact preferences, advanced visualization styling, compatibility counts, and repair tools.

Medium-risk candidates: recurrence/rollover, soft deadlines/time windows, Flowmodoro catch-up/smoothing, and reward-goal funding mode.

High-risk content to keep visible near the action: ownership, pause/resume/stop, allocation validity, funding donor/target, reward blockers, overtime/conflict, exact due alerts, and classification that affects accounting.

### 10.4 Keyboard and shortcut implications

The inspected tests emphasize pointer/touch flows and accessible labels. A future redesign should document whether keyboard shortcuts exist or are intended. Shortcuts must not bypass ownership, confirmation, or funding safety states.

## 11. Design-system analysis

### 11.1 Foundations

Current foundations include a system/Avenir/Helvetica/Arial sans stack, 1.5 line-height, a pale radial body gradient, root color around #172033, light #f6f8fc/#f8fafc surfaces, blue focus-visible outline, 16px text/number input behavior, reduced-motion support, and progress/pulse/completion/shimmer animations.

The foundation is calm and productivity-oriented. The product needs stronger tokenization rather than more decoration.

### 11.2 Sizing and spacing vocabulary

Raw Tailwind values include h-9, h-10, h-11, h-12, min-h-11, p-2/p-3/p-4/p-6, rounded-md/lg/xl/2xl/full, text-xs through large display sizes, and multiple max-widths. This flexibility makes density and hierarchy difficult to reason about.

Define separate tokens for:

- desktop dense settings row
- standard desktop action row
- mobile touch row
- card, sheet, and modal padding
- timer/display typography
- section and row spacing
- card, control, chip, and sheet radii

### 11.3 Color vocabulary

The code mixes gray/slate surfaces, blue/indigo selection, violet reward/Flowmodoro, amber warnings, red destructive actions, green completion, and per-activity HSL colors. There is no single documented semantic token layer tying state to component treatment.

Violet is used for several time/reward concepts; blue/indigo is used for selection, links, and progress; activity colors carry identity and chart meaning. Do not repurpose activity colors for generic status during polish.

Recommended semantic tokens:

- surface/base, surface/raised, surface/interactive, surface/overlay
- text/primary, text/secondary, text/muted, text/inverse
- action/primary, action/secondary, action/quiet, action/destructive
- status/active, paused, completed, overtime, warning, conflict, view-only
- time/focus, time/rest, time/vault, time/reward
- activity identity colors

### 11.4 Motion

Progress animation, pulses, completion bursts, glow, smooth progress, and shimmer are present with reduced-motion support. Motion should remain subordinate to the timer and should not make paused, view-only, or warning states ambiguous.

## 12. Region-by-region findings

### 12.1 Desktop shell and header

Strengths: stable TimeSlice anchor, discoverable global actions, visible controller banner, and active-session timer controls.

Findings: six equal-looking buttons flatten frequency and consequence; Tasks understates organizer scope; History and Insights represent different data scopes; Quick Action is powerful enough for shortcut treatment; Settings is a mode switch presented like an ordinary button; mobile wrapping has no explicit grouping.

Future direction: preserve the shell, group actions by work/review/configure, keep ownership and active timer state prominent, and use scope labels in overlay titles and entry buttons.

### 12.2 Mode selector

Strengths: all major modes visible, selected mode understandable, Free Flow lock protects an active run.

Findings: tabs, segments, and buttons have similar selected treatments; Free Flow naming migration is hidden; the selector is another full bordered region.

Future direction: keep it as primary navigation, explain disabled modes, and unify selected/disabled/focus states.

### 12.3 Session setup

Strengths: broad planning power, synchronized allocation inputs and slider, task picker, tags, subactivities, locking, count-up, and reward feasibility.

Findings: core setup and advanced analytics interleave; Reward Rest appears in multiple related forms; percentage/minute editing is dense; Start is distant and may lack a local reason; desktop width is underused.

Future direction: organize around plan summary, activity plan, optional reward/rest, and advanced analysis; keep both percentage and minute editing; show Start blockers near the action and the invalid field.

### 12.4 Active Session

Strengths: timer is dominant, current activity is clear, and the list supports completion, navigation, subactivities, tags, and funding.

Findings: header actions are dense; Time Vault, Flowmodoro reserve, reward state, tag analytics, and activity list compete below the timer; Reset, Exit, and Random have different consequences but similar treatment; state uses type, badge, color, and motion together.

Future direction: keep current activity and Pause/Resume strongest; group funding and reward accounting; let analytics collapse when not needed.

### 12.5 Daily legacy

Strengths: rich day visibility, timeline, progress, activity cards, subtasks, deadlines, rollover, and analytics.

Findings: “what now?” and “how is the day doing?” compete; multiple end values are easy to conflate; tag balance and analytics add another layer; relationship to shared planner is not obvious.

Future direction: make current/next activity primary, make day overview distinct, and label planner version/migration status where appropriate.

### 12.6 Shared Daily planner

Strengths: strong task occurrence model, capacity/shortfall concepts, flexible scheduling, and non-disruptive exact-due handling.

Findings: onboarding is a product choice presented like setup; advanced sliders and scheduling modes make cards dense; conflicts and estimate-reached decisions need prioritization.

Future direction: separate day planning from current work, keep conflicts/due alerts prominent, and disclose advanced placement controls until needed.

### 12.7 Free Flow

Strengths: low-friction start, nested run tree, completion classification, reusable-activity capture, persisted pause, and history.

Findings: Quick/Bank summaries reuse other time vocabulary; node menus are dense; suggested next, rest checkpoint, and save prompts create several post-action decisions.

Future direction: keep the run quiet and dominant; stage post-action choices; explain whether a run is a focus record, task plan, or both.

### 12.8 Standalone Flowmodoro

Strengths: dedicated break/reward workspace, explicit source selection, custom amount, reset confirmation, and explanations.

Findings: three source buttons plus custom buttons create choice density; Quick Break, Vault Rest, Combined, Reward Bank, and earned/rest terms overlap; the short page has open whitespace below dense semantics above.

Future direction: present one source/amount decision first, then accounting details; use consistent available/scheduled/used/expiry vocabulary; separate reset actions.

### 12.9 Settings

Strengths: broad configuration and centralized defaults covering display, progress, mobile, reward, Flowmodoro, Daily, tags, scheduling, and prompts.

Findings: inline placement is very long; groups have different frequency/risk; compact text reduces scanning; core accounting and presentation preferences are mixed.

Future direction: separate presentation, timer behavior, time accounting, Daily planning, and advanced/migration settings while retaining all fields/defaults.

### 12.10 Organizer

Strengths: appropriate full-screen surface, search, smart views, collections, tags, life areas, tasks, reusable activities, history, clear editor, and tested Back behavior.

Findings: empty desktop areas could better explain first capture; compatibility tools share the broad surface with ordinary work; Add is broad; Organizer terminology should become the source of truth only after a product decision.

Future direction: preserve two-column browsing, isolate maintenance controls, and make object type/scope clear.

### 12.11 History, reports, and Insights

Strengths: record correction/restore, detailed session report, planned/actual/reward metrics, life-area chart, and decision insights.

Findings: several surfaces use “history”; report is dense modal while Insights is a full-screen sheet; chart/range controls vary.

Future direction: use scope-first names and preserve each record system while simplifying entry points.

## 13. Function-preservation matrix

| Function | Current behavior to preserve | Possible future presentation | Risk if changed |
|---|---|---|---|
| Timer ownership | One window writes; others are view-only until take-over | Persistent shell status and action | Very high: conflicting writes |
| Session duration | Duration or end-time planning | Compact plan summary with explicit mode | High: allocation changes |
| Allocation | Percentages, minutes, slider, locks, count-up, rebalancing | Linked allocation workspace | Very high: silent time drift |
| Start guard | Start disabled until allocation/reward valid | Start area with blocker list | Very high: invalid plan |
| Task picker | Inbox scheduling and shared occurrence eligibility | Contextual picker with scope label | High: duplicate/missing occurrence |
| Activity creation | Name, color, tags, subactivities, allocation | Row editor or sheet | High: metadata loss |
| Subactivities | Parent/child timing and proportional funding | Nested row or sheet | Very high: over-allocation |
| Count-up | Excluded from percentage allocation | Distinct mode badge/control | High: plan math |
| Tags | Shared assignment and Any/All filters | Consistent chip/picker | Medium/high |
| Progress views | Linear/circular and task/full-day scopes | Unified visualization control | Medium |
| Time Vault | Borrow, transfer, fund, predicted-end effects | Explicit source/target ledger | Very high |
| Quick Action | Unplanned action with funding choice | Global shortcut plus sheet | Very high: wrong donor |
| Reward Rest | Scheduled/available/earned/used/banked distinctions | Compact ledger plus details | Very high |
| Reward Goal | Reserved/live fill and feasibility preview | Goal near plan summary | Very high |
| Banked rest | Schedule, unschedule, reset, warnings | Rest ledger | High |
| Flowmodoro | Sources, cap, expiry, drain/postpone, unused return | Source/amount chooser with details | Very high |
| Early completion | Policy choices and target behavior | Contextual completion sheet | Very high |
| Overtime | Drain/postpone and display | Status near current action | High |
| Daily timing | Start/stop/complete/deadline/overtime | Current-task action zone | Very high |
| Daily scheduling | Windows, rollover, conflicts, adaptive duration | Planner disclosure/inspector | Very high |
| Exact due alerts | Switch or delay without interrupting current timer | High-priority linked alert | Very high |
| Free Flow tree | Groups, nested actions, reorder/delete | Focused tree workspace | High |
| Classification | Quick/Medium/Hard and keep timing | Post-action step | High |
| Session report | Summary/task wheel, plan/actual/reward | Stable report tabs | High |
| History correction | Edit non-running records, remove/restore | Record inspector | High |
| Insights | Ranges, intervals, decisions, life areas | Dedicated analytics | Medium/high |
| Organizer objects | Tasks, activities, lists, folders, tags, areas | Full-screen scoped add | High |
| Compatibility | Adopt legacy tags, repair mirrors/status | Maintenance disclosure | Very high |
| Settings | All persisted fields/defaults | Categorized settings workspace | Very high |
| PWA/recovery | Update, install, offline shell, DB error | System notification/recovery state | High |
| Mobile safety | No horizontal overflow, touch targets | Responsive hierarchy/disclosure | High |

## 14. Opportunity map

### A. Hierarchy

Make current timer/current task and the next safe action dominant. In active Session, Pause/Resume should be primary, Insights/Random secondary, and Reset/Exit grouped as lifecycle actions. Risk: grouping can hide a relied-upon shortcut.

### B. Progressive disclosure

Keep total, validity, blockers, and accounting effects visible; disclose RPG options, visualization style, mobile preferences, advanced Flowmodoro, recurrence, and compatibility maintenance. Risk: hidden settings become undiscoverable, so retain searchable categories and context summaries.

### C. Vocabulary and scope

Use scope-first names for Activity Records, Session Reports, Task History, Free Flow Runs, Session Time Vault, Reward Bank, and Quick Break. Risk: visible copy affects tests, migration, and familiarity; product approval is required.

### D. Spatial grouping

Put inputs, computed result, blocker, and primary action in one local region; for example, allocation summary, blockers, and Start together without removing detailed activity rows. Risk: mobile scroll order and initialization assumptions.

### E. Component system

Define tokens and contracts for Button, Input, Card, row, status, chart, and overlay. Risk: primitive changes affect every mode, so introduce variants incrementally.

### F. Analytics

Treat Tag balance and charts as expandable secondary tools while preserving metric, Any/All, and chart state. Risk: analytics-dependent users may miss them; persist expansion where appropriate.

### G. Migration clarity

Mark shared/legacy planner and compatibility tools as intentional product states. Risk: calling a path legacy prematurely could imply deprecation.

### H. Responsive density

Preserve 44-pixel targets while reducing repeated chrome, reordering secondary regions, and grouping header actions. Risk: a menu can slow frequent Pause/Resume, Add, Quick Action, or Take control flows.

## 15. Top problems

1. **Flat global action hierarchy.** Tasks, History, Insights, Choose next, Quick Action, and Settings look like peers despite different frequency and consequence. Impact: the next useful action is hard to spot. Risk: high if shortcuts are hidden.
2. **Settings displaces the timer workspace.** Inline settings created an observed page around 5,700 pixels tall. Impact: configuration competes with work. Risk: hiding fields can harm discoverability/persistence.
3. **Session setup has no single dominant planning path.** Duration, reward, goal, allocation, tags, and analytics appear as stacked peers. Impact: high scanning burden. Risk: reordering can affect validation/state.
4. **Start is distant from its blockers.** Impact: disabled Start may not explain the exact correction. Risk: moving it without validation messaging reduces safety.
5. **Desktop is narrow while vertically dense.** Impact: large margins coexist with long scroll. Risk: wider layouts introduce hard horizontal relationships.
6. **Mobile header wraps without hierarchy.** Impact: multiple action rows at 360 pixels. Risk: hiding actions can slow critical flows.
7. **Nested cards flatten semantic hierarchy.** Impact: warnings, metrics, settings, and rows look alike. Risk: broad restyling may weaken safety visibility.
8. **Time-pool vocabulary is overloaded.** Impact: wrong source/meaning is easy to infer. Risk: simplification can alter accounting.
9. **Multiple histories lack scope-first names.** Impact: users cannot predict which records they will see. Risk: merging destroys semantics.
10. **Daily has two planner systems.** Impact: different mental models and onboarding. Risk: premature canonicalization breaks occurrence sharing.
11. **Allocation editing is visually dense.** Impact: percentage, minutes, slider, locks, count-up, and subactivities interact. Risk: very high.
12. **Analytics compete with primary work.** Impact: Tag balance/progress can dominate Session/Daily. Risk: hiding can reduce planning trust.
13. **Creation paths are numerous and inconsistently labeled.** Impact: Add Activity, Tasks, Quick add, Advanced, Quick Action, Free Flow add, and Organizer Add overlap. Risk: removing paths materially changes workflows.
14. **Overlay patterns are inconsistent.** Impact: modal/sheet/full-screen/native-confirm behavior differs. Risk: a common shell can alter focus, back, scroll, or mobile semantics.
15. **Visual tokens are not centralized.** Impact: raw utilities and many radii/colors make the system feel assembled. Risk: broad tokenization touches every state.
16. **Legacy/current systems coexist.** Impact: future contributors may not know canonical paths. Risk: deleting “unused” code may remove migration/rollback behavior.
17. **Status semantics are distributed.** Impact: paused, view-only, overtime, conflict, and completion may require interpreting color, badge, text, and animation together. Risk: reducing one signal lowers accessibility.
18. **Icon/symbol vocabulary needs verification.** Impact: shared and legacy icon references are not centrally constrained. Risk: cleanup can hide or replace controls before active rendering is verified.

## 16. High-risk areas

- Timer ownership, view-only state, take-over, BroadcastChannel updates, and reload recovery.
- Session plan freezing and draft/active/paused/completed/reset transitions.
- Percentage/minute/slider synchronization, locks, count-up, subactivities, and redistribution.
- Reward Rest contracts, Session Reward Goal reserved/live modes, banked rest, reset/autofill.
- Time Vault borrowing, transfer, funding source selection, remembered funding, and predicted-end invariants.
- Flowmodoro source selection, drain/postpone, capacity/expiry, catch-up, smoothing, and unused-time return.
- Shared task occurrences across Organizer, Daily, and Session.
- Exact due alerts, delays, conflicts, windows, rollover, overtime, and estimate-reached choices.
- Free Flow run tree, pause persistence, classification, and reusable-activity save.
- Activity history correction/removal/restore and report history.
- IndexedDB migrations, compatibility mirrors, malformed legacy tags, and repair/adopt tools.
- Responsive no-overflow behavior and 44-pixel touch targets.
- Focus management, scroll locking, escape/back behavior, and focus return for every overlay.
- Reduced motion and non-color status alternatives.

## 17. Questions requiring human/product decisions

1. Is Unified Organizer the canonical home for tasks, activities, folders, lists, tags, and life areas?
2. Is shared Daily planner replacing legacy Daily, coexisting permanently, or remaining selectable?
3. What are the approved names for Activity Records, Session Reports, Task History, and Free Flow Runs?
4. Which time pools are distinct concepts, and which are alternate views of one balance?
5. Should Reward Rest, Session Reward Goal, and banked rest be one accounting model or separate concepts?
6. Is the primary desktop job to plan a Session, run an active timer, or review the day?
7. Which controls must remain visible without disclosure on desktop and mobile?
8. Are advanced settings for casual users, power users, or both through different surfaces?
9. Is Free Flow final, and should Single Activity remain in migration/support copy?
10. Which legacy paths are rollback-only, migration-only, or approved for removal?
11. Should tag analytics be always visible or expandable?
12. Which visualizations are core: linear, circular, donut, radar, RPG, and task wheel?
13. Are keyboard shortcuts planned, and which actions are safe without confirmation?
14. What breakpoints/device classes are contractual beyond 360-pixel Android-safe behavior?
15. Is the install prompt persistent product UI or occasional system UI?
16. What is the intended relationship between Quick Action, Choose next, and post-activity checkpoints?
17. Should compatibility repair/adoption be ordinary UI or maintenance/support-only?
18. What motion should remain, and what must reduced motion remove?

## 18. Validation and handoff notes

The behavioral test base covers the riskiest areas: timer lifecycle, modes, Organizer, task planning, allocation/tags, reward/vault behavior, Free Flow, reports, history, subactivities, PWA behavior, and mobile overflow. This is a strong foundation for incremental visual work.

Audit status:

- Typecheck: passed.
- Lint: passed.
- Unit/component tests: passed, 52 files and 251 tests.
- Format check: failed because style issues were reported in 103 files; no formatting changes were made.
- Production build: not run.
- Browser e2e suite: not run; test files were inspected as behavioral evidence.
- Visual review: completed at representative desktop/mobile sizes across main modes and overlays.

Recommended sequence: resolve product decisions first; document semantic tokens and overlay contracts; then tighten one surface at a time with existing tests and responsive screenshots. Avoid combining allocation, timer ownership, reward accounting, and broad layout changes in one step.

# REDESIGN HANDOFF DATA

## Framework and UI toolkit

- React 19.1 with TypeScript.
- Vite 7.3.6.
- Tailwind CSS utilities with PostCSS.
- Vitest/jsdom for unit and component tests.
- Playwright for browser end-to-end tests.
- Dexie 4.4.4 over IndexedDB.
- PWA support through vite-plugin-pwa/service worker.

## Main files

- src/App.tsx — top-level state, mode routing, shared primitives, active timer, Session setup, legacy inline surfaces, settings, and overlays.
- src/index.css — global typography, background, focus treatment, touch sizing, animation, and reduced-motion rules.
- src/components/UnifiedOrganizer.tsx — current full-screen organizer/editor.
- src/components/DailyPlanner.tsx — shared planner onboarding and task occurrence planning.
- src/components/DailyProgressDisplay.tsx — Daily progress visualizations and filters.
- src/components/FreeFlowMode.tsx — current Free Flow run workspace.
- src/components/TimeAllocationDialog.tsx — vault/transfer/funding dialog.
- src/components/SessionTaskPicker.tsx — task-to-session picker.
- src/components/SessionSubActivitySheet.tsx — child activity/funding sheet.
- src/components/SessionReportModal.tsx — completion report/task wheel.
- src/components/ActivityHistoryModal.tsx — recorded activity history/correction.
- src/components/InsightsSheet.tsx and src/components/ActualTimeChart.tsx — analytics.
- src/components/TagRatioPanel.tsx — shared tag balance analysis.
- src/components/DecisionCheckpoint.tsx — next-action decision surface.
- src/components/ActivityTagPicker.tsx — shared tag selection/creation.
- src/lib/storage.ts — compatibility facade, persistence, synchronization.
- src/lib/controller.ts — timer ownership/view-only/take-over behavior.
- src/data/timesliceDb.ts — database schema, migrations, revisions, transactions.
- src/domain and src/data repositories — timer, session, task, activity, tag, insight, and planner semantics.
- playwright.config.ts and e2e/*.spec.ts — browser behavior and responsive evidence.
- vite.config.js, index.html, vercel.json — PWA, shell, routing, deployment.

## Component classes

- Shared inline primitives: Button, Input, Card, CardHeader, CardTitle, CardContent, Icon.
- Timer shell and active timer controls.
- Mode selector and mode workspaces.
- Planning panels: duration, reward/rest, allocation, task picker, subactivity.
- Runtime panels: progress, activity list, time pools, tag balance, completion/decision flows.
- Daily progress, legacy Daily cards, shared planner, and planner editor.
- Free Flow run tree and classification/checkpoint prompts.
- Organizer shell, smart views, collection navigation, object lists, and editor.
- Reports, history, insights, charts, and PWA/system prompts.
- Legacy/migration components whose reachability must be classified before removal.

## Layout hierarchy

1. App bootstrap and storage/controller claim.
2. Global shell and ownership/update prompts.
3. Mode selector.
4. Mode workspace.
5. Contextual planning/runtime panels.
6. Activity/task rows and nested controls.
7. Modal, sheet, report, history, analytics, and editor overlays.
8. Organizer full-screen workspace and maintenance/compatibility disclosures.

## Theme and style locations

- Global colors, font stack, radial background, focus, touch targets, animations, and reduced motion: src/index.css.
- Shared component utility styles: inline in src/App.tsx and component files.
- Tailwind configuration: tailwind.config.js, with no mature custom semantic token layer.
- PWA theme/background metadata: vite.config.js and index.html.
- Activity colors: generated/selected HSL values in activity UI and persisted activity data.

## State dependencies

- React state and mode routing in App.tsx.
- Persisted settings and compatibility mirrors through storage.ts.
- Dexie tables, migrations, revisions, and transactions through timesliceDb.ts.
- Timer ownership through Web Locks or IndexedDB revision fallback.
- Cross-window updates through BroadcastChannel.
- Session plan frozen/active state, allocation draft, reward contracts, funding dialogs, and predicted end.
- Daily planner version, occurrences, windows, conflicts, rollover, overtime, and task sharing.
- Free Flow run tree, classification, rest checkpoint, and history.
- Organizer definitions, occurrences, tags, life areas, folders, lists, archive, and maintenance tools.

## Screen constraints

- Desktop reference inspected: approximately 1366 × 768.
- Mobile reference inspected: approximately 360 × 800.
- No horizontal overflow observed in inspected Android-sized flows.
- Preserve 44-pixel touch-target intent on mobile.
- Desktop uses several max-width strategies: narrow timer card, wider Organizer, full-screen sheets.
- Settings can create an observed page approximately 5,700 pixels tall.
- Keep timer numbers, current activity, ownership, blockers, and safety previews readable at all widths.

## Hard UI areas

- Session allocation and synchronized percentage/minute/slider editing.
- Reward Rest and Session Reward Goal accounting.
- Time Vault, Quick Action funding, and predicted-end previews.
- Flowmodoro source/capacity/expiry semantics.
- Daily legacy/shared planner coexistence.
- Shared task occurrences across Organizer, Daily, and Session.
- Free Flow nested run tree and post-action classification.
- Multiple overlay shells and focus/scroll/back behavior.
- Dense settings with presentation and behavior/accounting options.
- Tag charts and progress visualizations with multiple selectable modes.

## Fragile systems

- Timer ownership and cross-window write prevention.
- IndexedDB migrations and localStorage compatibility facade.
- Revision/conflict handling and idempotent transactions.
- PWA/service-worker update and offline shell behavior.
- Reward/rest and funding calculations.
- Early completion, overtime, rollover, and deadline behavior.
- Legacy data adoption/repair and malformed tag compatibility.
- Persisted settings defaults and migration behavior.

## Screenshot and preview commands

- Development server: npm.cmd run dev in the workspace; configured for 127.0.0.1:5173.
- Production build: npm.cmd run build.
- Preview server: npm.cmd run preview after a successful build.
- Browser suite: npm.cmd run test:e2e.
- Unit/component suite: npm.cmd run test.
- Typecheck: npm.cmd run typecheck.
- Lint: npm.cmd run lint.
- Format check: npm.cmd run format:check.
- Playwright configuration: playwright.config.ts.

## Tests and current status

- Typecheck passed during the audit.
- Lint passed during the audit.
- 52 test files and 251 tests passed during the audit.
- Format check reported style issues in 103 files; no formatting changes were made.
- Build and e2e execution remain to be run by the implementation owner before a redesign branch is considered complete.

## Incremental boundaries

- First resolve canonical organizer/planner/history/vault vocabulary decisions.
- Next document semantic design tokens and one overlay contract without changing behavior.
- Then tighten one surface at a time: global shell, Session setup, active timer, Daily, Free Flow, Flowmodoro, Organizer, settings.
- Preserve component boundaries where they contain business logic.
- Keep legacy paths until reachability and migration status are explicitly decided.
- After each visual change, run typecheck, lint, unit/component tests, targeted e2e tests, and screenshots at desktop/mobile reference sizes.
- Do not combine allocation, timer ownership, reward accounting, and broad layout changes in one implementation step.
