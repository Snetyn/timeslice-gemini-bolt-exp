# TimeSlice UI refresh verification

## Scope and baseline

Presentation refresh of the existing working tree, including the previous uncommitted UI work. No domain, repository, migration, timer, storage, calculation, default, confirmation, or occurrence code is part of this pass.

Baseline: 53 unit/component files, 253 tests passed. Production build passed (existing large bundle warning). Full production-preview Playwright run: 120 passed, 3 failed out of 123. All three failures are `allocation-tags.spec.ts:224`, expecting the Daily radar message `Select at least three tags`, at desktop, Android 360, and Android 412. These failures existed before this refresh.

Baseline screenshots: `UI_REFRESH_SCREENSHOTS/before/`; three viewport sizes, 13 surfaces/states per size. Existing `UI_AUDIT_SCREENSHOTS` and `UI_TIGHTENING_AUDIT.md` are retained.

## Settings state audit before layout changes

The Settings JSX remains in App.tsx. No controls are extracted, re-keyed, conditionally mounted differently, cloned, or moved into another state owner. Desktop columns are CSS layout of the same DOM in source order.

| Control family | Authoritative values and writes | Dependencies / safety boundary |
| --- | --- | --- |
| Time Vault prediction, color intensity | `settings.vaultPredictionMode`, `colorIntensity`; immediate `setSettings` | Keep fallback values, option values and IDs `vault-prediction-mode`, `color-intensity` |
| Decision prompts | `promptAfterActivity`, `promptWhenReturningIdle`; immediate checkbox writes | Existing activity/foreground effects remain in App |
| Device storage | `storagePersistent`, `requestPersistentStorage` | Browser capability condition and async response remain intact |
| Overtime | `overtimeType`, `overtimeDrainStrategy` | Donor controls are conditional on drain; preserve all handlers |
| Early completion | `earlyCompletionPolicy`, `earlyCompletionTargetId` | Policy handler clears target as before; available target options depend on activities; retain `early-completion-policy` |
| Progress | `progressView`, `showCircularAllocation`, `showDrainOverlay`, `progressAggregationMode`, `showActivityPercentOnlyDuringRun`, `progressBarStyle`, `showAllocationPercentage` | Existing Linear-only branches and all `show-*` IDs unchanged |
| Timer display | `showMainProgress`, `showOverallTime`, `showEndTime`, `showDualEndTime`, `showSessionEndReport`, `showActivityTimer`, `showActivityProgress`, `showActivityTime`, `activityProgressType` | Conditional fill/drain options and `show-activity-time-toggle` remain mounted under the same conditions |
| Tags | `showTagChips`, `compactTagChips` | Compact option retains dependency on visible chips |
| Free Flow rewards | `freeFlowRewardMode`, `freeFlowQuickThresholdMinutes`, `freeFlowMediumThresholdMinutes` | Existing threshold coupling and minimum calculations retained |
| Catch-up / reset | `flowmodoroAutoCatchup`, `flowmodoroSmoothCatchup`; reset callbacks | Smooth option remains disabled when catch-up is off; native reset confirmations unchanged |
| Segment / mobile | `segmentHighlightStyle`, `segmentShowCompletedStripes`, `showDragPlaceholders`, `mobileZoomLevel` | All existing selected values and rendering effects retained |
| Flowmodoro | `flowmodoroEnabled`, `flowmodoroRatio`, `flowmodoroMaxProgressMinutes`, `flowmodoroShowProgress`, `flowmodoroProgressType`, `flowmodoroMode`, `flowmodoroShowAsActivity`, `flowmodoroSessionActivityMinutes`, `flowmodoroIcon` | Empty/editing values and existing onBlur clamps preserved; dependent subtrees and icon preset actions unchanged |
| Reward Bank | `flowmodoroAutoScheduleBankedRest`, `flowmodoroQuickReserveMinutes`, `flowmodoroBankGoalMinutes`, `flowmodoroRelaxationVaultMaxMinutes`, `flowmodoroRelaxationVaultExpiry`, `flowmodoroBankDisplayMode`, `flowmodoroRelaxationVaultMode` | Immediate writes; retain `flow-quick-cap`, `flow-bank-goal`, `flow-vault-max`, `flow-vault-expiry`; bank reset reads live bank total and uses existing confirmation/callback |
| Daily resets | `flowmodoroResetStartTime`, `flowmodoroResetEndTime`; `resetFlowmodoroState` | Exact time values, reset behavior, and accounting effects preserved |
| Daily display | `dailyShowActivityProgress`, `dailyActivityProgressType`, `dailyTimelineAnimation`, `dailyShowElapsedDayOverlay`, `enableTimeWindowFiltering` | Existing conditional style options and `daily-*` / `enable-time-window-filtering` selectors retained |

All settings persist through the existing App settings effect/storage facade. This refresh adds no effect, setting, draft, filter, disclosure, or persistence mechanism. Switches retain their existing controlled state. Browser-native editing/focus state is retained by keeping control identity and React ancestry stable.

## Implementation boundaries

- Dedicated `src/ui-refresh.css`: neutral surfaces, restrained borders/radii, desktop density, mobile touch sizing, semantic color and typography.
- Existing components gain presentation classes only. The shared inline Button gains a class for its existing variant; actions/props are forwarded unchanged.
- Session layout uses the original control tree and a responsive grid. Allocation inputs and slider keep their existing state and handlers.
- Active Session: stronger Pause/Resume and time readout; secondary lifecycle actions remain visible.
- Free Flow/Flowmodoro: surface and typography changes; no workflow changes.
- Settings: same controls, dependency conditions and order, laid out in desktop columns.
- Organizer: existing sidebar and smart views retained; compatibility section visually quieter.
- Dialogs: surface treatment only. No additional OverlayFrame migration or changes to focus, Escape, backdrop or confirmation behavior.

## Final checks

Commands run against the production preview:

- `npm.cmd run typecheck`: passed.
- `npm.cmd run lint`: passed.
- `npm.cmd run test`: 53 files, 253 tests passed.
- `npm.cmd run build`: passed; existing warning for the JavaScript chunk over 500 kB remains.
- `git diff --check`: passed (only Git line-ending notices).
- `$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:4173'; npm.cmd run test:e2e -- --workers=2`: 120 passed, 3 failed (123 total, 2.2 minutes). The same Daily radar-message assertion at `allocation-tags.spec.ts:224` fails on all three projects in both baseline and final runs. No additional failures remain in the final suite.

During validation, fixed Start-summary hit-area overlap, Settings switch alignment, Organizer's 44px control geometry, mobile Settings separator overflow, and responsive allocation-chart overflow. No test expectations or domain behavior were changed to resolve these.

## Files and component boundaries

This refresh changes `src/App.tsx`, `src/main.tsx`, `src/components/FreeFlowMode.tsx`, `src/components/TagRatioPanel.tsx`, and `src/components/UnifiedOrganizer.tsx`; adds `src/ui-refresh.css`, `scripts/ui-refresh-capture.mjs`, this report, and `UI_REFRESH_SCREENSHOTS`.

No components were created or extracted in this pass. Existing inline primitives and workspace classes are reused. The pre-existing uncommitted OverlayFrame, WorkspacePrimitives, DecisionCheckpoint, DailyPlanner, DailyProgressDisplay, index.css, audit, and audit screenshots are preserved; they are not claimed as new work from this refresh. App.tsx already contained uncommitted changes before this pass.

Intentionally untouched: allocation state/handlers, timer transitions and reload catch-up, reward accounting, repository/IndexedDB code, persistence/defaults, settings effects and dependencies, Organizer navigation/history, confirmation flows, and overlay focus/Escape logic. No new menus, routes, calendar navigation, duration shortcuts, analytics-collapse defaults, or Flowmodoro selection workflow.

## Screenshot evidence

`UI_REFRESH_SCREENSHOTS/before`: 39 baseline captures. `UI_REFRESH_SCREENSHOTS/after`: 60 final captures, 20 per viewport (1366×768, 360×800, 412×915).

Surfaces/states: empty and populated Session setup, active, paused, overtime, view-only, completed report, invalid reward goal, Settings, Daily, Organizer, History, Insights, DecisionCheckpoint, Quick Action, Free Flow idle/active, and Flowmodoro idle/custom/active break. Disabled actions are represented in empty, reward-invalid, active, and view-only states.

The accompanying measurements record 10 core surfaces at each viewport: all 30 have matching viewport/document widths after the refresh. They do not constitute exhaustive geometry coverage of every seeded state or every conditional dialog.

| Desktop document height | Before | After |
| --- | ---: | ---: |
| Empty Session | 1482px | 803px |
| Settings | 5539px | 2598px |
| Daily | 1968px | 1178px |

Settings's before height also included the previous below-Settings workspace content. These are document-height comparisons, not speed/usability measurements.

## Remaining limitations and working tree

Mobile Settings remains long because all existing controls are retained without new filtering/disclosure. Some legacy charts, reward states, and specialized dialogs retain their own semantic colors and internal styling. This is a restrained refresh, not a complete replacement of every component's visual implementation.

The Daily radar-message baseline failure is outside this presentation pass. Passing tests and inspected screenshots support the covered workflows, but do not prove exhaustive behavior equivalence. Full release gating remains blocked while the baseline E2E failures remain unresolved.

All changes are uncommitted. The pre-existing dirty working tree was preserved; no commit, reset, or cleanup of user changes was performed.
