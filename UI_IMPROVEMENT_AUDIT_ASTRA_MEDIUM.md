# TimeSlice: further UI improvement audit for Astra Medium

Date: 1 October 2026 (Europe/Budapest). Audit and planning handoff only; no implementation authorized. Preserve the approved architecture and phase structure.

## Outcome

The refresh and Session compactness pass improved density. Setup cards now measure 78px on desktop and 140px on mobile. Keep that composition. The next improvements should address content order, small action targets, Settings scanability, and consistency between workspaces.

These are evidence-based review findings and design proposals, not usability-study results.

## Evidence

Reviewed the deployed app at https://timeslice-gemini-bolt-exp-njwt.vercel.app, current layout/control source, previous audits and test reports, and representative screenshots.

- Fresh production captures: `UI_REFRESH_SCREENSHOTS/astra-audit/`: 60 images, 20 states at each of 1366x768, 360x800, and 412x915.
- Compact-card evidence: `UI_SESSION_CARD_SCREENSHOTS/after/` and its README.
- Context: `UI_TIGHTENING_AUDIT.md` and `UI_REFRESH_REVIEW.md`. Older findings must be checked against current screenshots before reuse.
- Source: `src/App.tsx`, `src/ui-refresh.css`, `TagRatioPanel`, `DailyProgressDisplay`, `FreeFlowMode`, and `UnifiedOrganizer`.

Live geometry used isolated browser storage with a two-hour Session: Design review (60%, 72 minutes) and Write release notes (40%, 48 minutes).

| Measurement | Desktop 1366x768 | Mobile 360x800 | Mobile 412x915 |
| --- | ---: | ---: | ---: |
| First setup activity top, document coordinates | 541px | 1321.5px | 1321.5px |
| Start Session top, document coordinates | 805px | 1829.5px | 1829.5px |
| Utility header plus mode-navigation height | 102px | 238px | 238px |
| Active-row priority button | 34x32px | 26x44px | 26x44px |
| Active-row transfer button | 24x32px | 24x44px | 24x44px |

Fresh core-surface measurements show no document overflow at the three widths, covering 10 surfaces per viewport. This is not exhaustive conditional-state coverage.

## P1: address in the next UI pass

### A1. Correct narrow mobile active-row targets

Evidence: `mobile-360-active.png`, `mobile-412-active.png`, and live geometry. Priority and Transfer buttons are 26px and 24px wide, although both are 44px tall.

Recommendation: give these existing controls at least 44x44px mobile interactive areas. Center their small icons inside those areas; reflow the existing row into identity and action groups when needed. Measure Daily edit/delete/subtask controls and Flowmodoro custom Start separately before reporting their geometry as a confirmed failure.

Classification: existing controls, new presentation. Risk: Medium, because row clicks and action propagation must remain distinct.

Acceptance: safe, non-overlapping targets at 360px and 412px; long names and time values fit; completion, selection, priority, tags, subactivity, and transfer retain their exact handlers and event propagation. This is a design-target finding, not a completed WCAG compliance assessment.

### A2. Put Session editing earlier

Evidence: populated Session screenshots and measured first-activity/Start positions. Reward Goal, Reward Rest, chart explanations, allocation graphics, and Tag balance precede the list on mobile. Desktop Start is below 768px even with two activities.

Recommendation for approval: bring activities closer to Duration; present existing allocation near the activities it governs; move secondary tag analysis after the working list. Keep existing validation adjacent to the existing Start action. That association is already present and should be preserved.

Use the previously established mobile option B as a proposal: existing compact summary, Duration, Activities/allocation, validation and local Start, reward/rest, analysis. Keep existing reward blockers visible near validation. Do not invent a new calculation or duplicate Start.

Classification: existing functions, new presentation. Ordering is a design proposal requiring approval. Risk: High. Sticky Start is a separate proposal, not required here.

Acceptance: the first activity is visible in the first mobile viewport in this fixture. Desktop Duration, both activity rows, validity, and Start fit within 1366x768. Preserve all controls, allocation synchronization, tag-selection state, and empty/invalid/locked/count-up/nested/reward behavior. Evaluate React identity when moving any stateful subtree.

### A3. Prioritize Daily's working list

Evidence: `mobile-360-daily.png` and `desktop-daily.png`. Desktop's overview/list split works. Mobile places onboarding, current/reset context, view controls, visualization, legend, end summaries, utilization, and tag analysis before the first activity. Quick add follows the entire list.

Recommendation for approval: keep current/reset context and a compact existing progress overview, then activities and existing quick add. Present detailed legend and tag analysis as secondary sections. Make onboarding visually quieter while retaining Set up and its explanation.

Classification: existing functions, new presentation; ordering requires approval. Risk: High.

Acceptance: the first activity or quick add appears earlier in the same fixture. Retain Linear/Circular, Tasks only/Full day, Hide completed, Auto-Schedule, Advanced, subtasks, deadlines, rollover/overtime, analytics, and both planners' existing behavior. No invented calendar navigation or generic timeline.

### A4. Strengthen Settings section recognition

Evidence: Settings screenshots and fresh document heights: 2598px desktop, 5611px at 360px, and 5418px at 412px. Desktop uses CSS columns; these flow the source content into two long columns rather than presenting deliberate category groups.

Recommendation: strengthen existing section headings and boundaries, and align labels, helper text, and controls within each section. Compare a deliberate section layout with the current column flow before moving controls. Explain existing disabled dependencies where their current implementation exposes them.

Classification: existing controls, new presentation. Risk: High if control trees move. Read the Settings state inventory in UI_REFRESH_REVIEW.md first.

Acceptance: Timer, Display/Progress, Free Flow rewards, Flowmodoro/Reward Bank, and Daily families can be recognized without reading every control. Preserve IDs, draft values, blur clamps, dependencies, persistence, effects, and React identity. No defaults or extra writes triggered by layout changes.

Search, category tabs, jump navigation, and new disclosure controls are new interactions requiring separate approval.

## P2: follow after hierarchy and target geometry

### A5. Correct the Active Session metric layout

Evidence: active screenshots and `.ts-active-metrics`. CSS forces three columns; the JSX contains Time Vault and optional Predicted End. This leaves unused horizontal space and an unbalanced group.

Recommendation: size and center the group around its actual visible metrics. Preserve conditional Borrow and Predicted End. Risk: Low; existing function, new presentation.

Acceptance: one- and two-metric states align intentionally at all widths. Test hidden End Time and positive/empty Time Vault. Do not invent a third metric to fill the space.

### A6. Improve consequential text without undoing compactness

Evidence: compact-card screenshots, Settings, overtime/reward states, and source. The count-up exclusion note is 11px; several active/rest status notes are 10px. They explain disabled allocation or available/locked/used time.

Recommendation: prefer 12px with readable line height for consequential explanations. Keep important distinctions in text as well as color. Measure contrast before claiming a contrast defect. Risk: Low; existing information, new presentation.

Acceptance: count-up exclusion, locking, reward availability, overtime, and view-only status remain readable at 360px. Preserve editable long names. Keep desktop cards near 78px and standard mobile cards near 140px, allowing a documented small increase if accessibility requires it.

### A7. Align action semantics across workspaces

Evidence: Organizer uses bright indigo Add actions, Session navy Start, Quick Action amber, Free Flow green Complete/red Stop, and overlays their own treatments. Some differences are meaningful, but neutral controls still vary in borders, radius, icon size, and text weight.

Recommendation: establish a small vocabulary for primary progression, neutral secondary actions, destructive actions, and domain/status accents. Normalize neutral controls first. Preserve green completion, red destruction, activity identity colors, and reward-pool distinctions. Risk: Medium; existing controls, new presentation.

Acceptance: equal-purpose controls look related across workspaces. Reset/Exit remain discoverable and distinguishable. Avoid making destructive actions resemble the main progression action or recoloring every domain accent blue.

### A8. Clarify empty-chart explanations

Evidence: Session shows a large 'No tags yet' chart message while Tag balance offers six tag choices. The wording concerns usable chart data but can imply that no tags exist. 'Manage Activities' also differs from the visible Tasks entry label.

Recommendation for human review: distinguish no tags, no tagged activity data, and no tags selected using each actual rendering condition. Reduce oversized empty-panel styling after copy approval. Risk: Low; proposed copy changes require a human decision.

Acceptance: messages match source conditions and do not imply lost data. Keep existing controls. No invented creation path or navigation destination; list visible naming changes explicitly.

### A9. Align overlay presentation while retaining behavior contracts

Evidence: DecisionCheckpoint, Quick Action, Insights, and Session Report screenshots. Headers, close actions, padding, tabs, nested surfaces, and helper styling differ.

Recommendation: compare visible viewport captures, then align shared visual elements where appropriate. Keep DecisionCheckpoint as the existing OverlayFrame proof. Additional migration remains in the approved late overlay phase. Risk: Medium for presentation; behavior migration remains High.

Acceptance: verify focus entry, Escape, close, focus return, scrolling, safe-area padding, mobile keyboard exposure, and z-index for any changed overlay. This audit does not establish that these behaviors currently fail.

Evidence limitation: full-page captures of fixed mobile overlays show underlying content beyond the physical viewport. That alone does not prove a backdrop gap, scroll leak, or interaction bug. Reproduce such issues in the live viewport before reporting or fixing them.

## P3: restrained Organizer and shell polish

### A10. Preserve architecture while tightening emphasis

Evidence: Organizer screenshots and measured 238px mobile header/navigation height, about 30% of the 800px viewport. Organizer's architecture and quieter Compatibility region work, but global Add, Tasks Add, and Reusable Activity actions need consistent emphasis.

Recommendation: keep every existing utility and mode control visible; tighten avoidable gaps and align action groups. Preserve Organizer's sidebar, smart views, hierarchy, search, filters, history, compatibility, and valid Back to Timer destination. Risk: Medium; existing controls, new presentation.

Acceptance: readable labels, no document overflow, and safe targets at 360px/412px. Do not promise a major shell-height reduction while preserving two rows of utilities and two rows of modes. Most gains should come from workspace order.

Root Back/Menu, More menus, and hiding utility labels are separate product proposals, not automatic polish.

## Fidelity and safety boundaries for Astra Medium

Classify every proposed wireframe control as EXISTING CONTROL, EXISTING FUNCTION / NEW PRESENTATION, PROPOSED NEW INTERACTION, or UNSUPPORTED / INVENTED. Only the first two belong in an approved behavior-frozen scope. Obtain approval for design-default changes; delete invented workflows.

- Exactly one authoritative allocation model. Reuse existing percentage/minute/slider/lock/count-up/maximum/validation/persistence/reload behavior. No parallel state or synchronization logic.
- Standalone Flowmodoro remains Quick Break / Vault Rest / Combined, custom Minutes/Seconds and Start, balances, earned totals, resets, and unused-time return. Full-balance actions remain immediate. No invented activity work timer, Pause/Complete workflow, or extra source-selection step.
- Free Flow retains its real current-action timer, Pause/Complete/Stop, action tree, and run completion. Do not transfer that workflow into Flowmodoro.
- Daily retains both existing planner systems and defaults. No calendar navigation or generic timeline.
- Session duration remains Set Duration / Set End Time with existing fields. No new +/- controls.
- Active Session retains existing actions; no generic Next or header Complete Activity action.
- Settings remains governed by its state audit. No transient-state loss, remount defaults, implicit writes, duplicated state, or dependency changes introduced as styling.
- Preserve timer ownership, view-only/take-control, recovery, IndexedDB/localStorage compatibility, shared occurrences, rest accounting, and confirmations.
- Keep the approved OverlayFrame strategy and regression gates. Do not turn visual polish into an early blanket overlay migration.

## Future UX enhancements requiring separate approval

Settings search/category/jump navigation, new disclosure controls, analytics collapsed by default, sticky Start, root navigation changes, More menus, hiding utility labels, and visible naming changes remain proposals. None is an implementation fact or implicitly approved default.

Existing behavior and labels remain the fallback until the concrete proposal is approved. This audit's Session/Daily ordering recommendations also need review before implementation.

## Suggested order within the approved plan

1. Correct measured mobile action targets (A1) and metric layout (A5).
2. Present concrete Session/Daily ordering wireframes for approval (A2-A3).
3. Improve consequential typography and neutral action consistency (A6-A7).
4. Present Settings section-layout options with its state audit attached (A4).
5. Review empty-state copy, overlay presentation, Organizer, and shell polish (A8-A10).

This is a priority order, not a replacement phase structure. Keep high-risk work isolated with explicit rollback boundaries and screenshot review.

## Validation baseline and next-pass acceptance

Historical results, not rerun during this audit:

- Latest compact-card pass: typecheck passed; 53 unit/component files, 253 tests passed.
- Targeted browser run: 38/39 passed initially. One active subactivity assertion saw 02:59 rather than 03:00; that case passed on rerun without code/test changes.
- Earlier full browser baseline: 120/123 passed. The Daily radar-message assertion at allocation-tags.spec.ts:224 failed in all three projects before and after the refresh.
- Production build passed before the current Vercel publication.

For future changes, run targeted behavior checks, typecheck, full unit tests, and production build. Keep the required full-suite gates for high-risk phases. Investigate the known Daily failure separately; disclose timer-sensitive assertions accurately. Do not change test expectations just to obtain a green UI pass.

Capture comparisons at 1366x768, 360x800, and 412x915. Include empty/populated, long name, locked, count-up, nested, active, paused, completed, invalid, disabled, view-only, overtime, reward/rest, and Flowmodoro states. Check 200% zoom and keyboard order when changing layout/typography. Record geometry; do not infer task-completion speed from document height.

No UI source, handlers, state, defaults, or deployment were modified during this audit. Deliverables are this report and fresh production screenshots.

## Copy-ready handoff to Astra Medium

Read UI_IMPROVEMENT_AUDIT_ASTRA_MEDIUM.md, UI_TIGHTENING_AUDIT.md, UI_REFRESH_REVIEW.md, UI_SESSION_CARD_SCREENSHOTS/README.md, and the production screenshots in UI_REFRESH_SCREENSHOTS/astra-audit/. Inspect the actual repository before proposing controls.

Prepare a focused follow-up UI improvement plan. Keep the current compact Session cards and approved architecture/phase structure. Prioritize mobile active-row targets and Session/Daily content order. For each scope, provide concrete desktop/mobile wireframes, exact existing controls, source files, behavior risks, acceptance criteria, tests, and rollback boundaries.

Distinguish implementation facts from design proposals and human decisions. Preserve the authoritative allocation model and every existing function. Separate presentation work from proposed search, category navigation, disclosure, sticky actions, More menus, and naming changes. Produce the plan only, then stop for review.
