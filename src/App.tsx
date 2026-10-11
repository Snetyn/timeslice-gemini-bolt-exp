// @ts-nocheck
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useSyncExternalStore,
} from "react";
import { appStorage, flushAppStorage } from "./lib/storage";
import { isNewDay } from "./lib/timing";
import {
  allocateSessionSeconds,
  buildProgressEntries,
  distributeEarlyCompletion,
} from "./lib/session";
import { SessionReportModal } from "./components/SessionReportModal";
import { SessionSubActivitySheet } from "./components/SessionSubActivitySheet";
import { ActivityHistoryModal } from "./components/ActivityHistoryModal";
import { InsightsSheet } from "./components/InsightsSheet";
import { UnifiedOrganizer } from "./components/UnifiedOrganizer";
import { DailyPlanner } from "./components/DailyPlanner";
import { SessionTaskPicker } from "./components/SessionTaskPicker";
import { SessionPlanningTools } from "./components/SessionPlanningTools";
import { FocusRestMode } from "./components/FocusRestMode";
import { createFocusRest, normalizeFocusRest, startFocusRest, prepareFocusRestBank, advanceFocusRest, switchFocusRest, pauseFocusRest, resetFocusRest, finishFocusRest, focusRestBusy as isFocusRestBusy } from "./domain/focusRest";
import { OverlayFrame } from "./components/OverlayFrame";
import { WorkspaceBackupControls } from "./components/WorkspaceBackupControls";
import { SettingsJumpLinks } from "./components/SettingsJumpLinks";
import { InterruptionCapture } from "./components/InterruptionCapture";
import { instantiatePreset, fitSelectedWork } from "./domain/sessionPreset";
import { timeSliceDb } from "./data/timesliceDb";
import { TimeAllocationDialog } from "./components/TimeAllocationDialog";
import { TagRatioPanel } from "./components/TagRatioPanel";
import { DailyProgressDisplay } from "./components/DailyProgressDisplay";
import { FreeFlowMode } from "./components/FreeFlowMode";
import {
  ActivityTagButton,
  ActivityTagPicker,
} from "./components/ActivityTagPicker";
import { TagSectionBoundary } from "./components/TagSectionBoundary";
import {
  SummaryStrip,
  WorkspaceFrame,
} from "./components/WorkspacePrimitives";
import { confirmAllocation } from "./domain/timeAllocation";
import {
  buildCanonicalTags,
  applyTagsToLinkedActivities,
  normalizeAssignedTags,
  normalizeTagName,
  setTagAssignment,
} from "./domain/tags";
import {
  bulkActivityColor,
  createBulkActivityId,
  parseBulkActivities,
} from "./domain/bulkActivities";
import {
  allocateBankedRest,
  BANKED_REST_ACTIVITY_ID,
  restoreBankedRest,
  rewardBankHoldings,
  rewardEligibleSessionSeconds,
  normalizeRewardRestFunding,
  scheduledRewardRestSeconds,
  type RewardRestFunding,
} from "./domain/bankedRest";
import { predictedScheduleSeconds } from "./domain/sessionSchedule";
import { displayActivityColor } from "./domain/activityColor";
import { buildDailyVisualModel } from "./domain/dailyVisual";
import { resolveVaultPredictionMode } from "./domain/workspaceSettings";
import { fundQuickActionElapsed } from "./domain/quickActionFunding";
import { normalizeFreeFlowSettings } from "./domain/freeFlow";
import { getActiveFreeFlowRun } from "./data/freeFlowRepository";
import {
  DecisionCheckpoint,
  type DecisionStart,
} from "./components/DecisionCheckpoint";
import { useTimerLifecycle } from "./hooks/useTimerLifecycle";
import { listSessionReports, saveSessionReport } from "./data/timerRepository";
import { timerController } from "./lib/controller";
import { getTimer, transitionTimer } from "./data/timerRepository";
import { snapshotTimer } from "./domain/timer";
import { advanceSessionRun } from "./domain/sessionRun";
import {
  addSessionSubActivity,
  increaseSessionSubActivity,
  normalizeSessionHierarchy,
  previewSubActivityFunding,
  removeSessionSubActivity,
  spreadSessionSubActivities,
  reorderSessionHierarchy,
  type SubActivityFunding,
} from "./domain/sessionSubActivities";
import {
  adHocActivityId,
  type ActivitySessionContext,
  type ActivitySessionEndReason,
} from "./domain/activitySession";
import {
  applyActivitySessionTrace,
  endActivitySession,
  switchActivitySession,
} from "./data/activitySessionRepository";
import { useElapsedScheduler } from "./hooks/useElapsedScheduler";
import { elapsedSecondsAt } from "./domain/modeTime";
import {
  createSessionRunSnapshot,
  normalizeSessionRunSnapshot,
} from "./domain/sessionSnapshot";
import {
  applySessionRewardSlices,
  createSessionRewardContract,
  normalizeSessionRewardContract,
  restoreSessionRewardContract,
  sessionRewardAvailableSeconds,
  sessionRewardFeasibility,
  sessionRewardLockedSeconds,
  type SessionRewardContract,
  type SessionRewardMode,
} from "./domain/sessionRewardGoal";
import { deleteSessionRun, saveSessionRun } from "./data/sessionRunRepository";
import {
  listRecentActivityDefinitions,
  setActivityDefinitionTags,
} from "./data/activityCatalogRepository";
import { useTagRpgLevels } from "./hooks/useTagRpgLevels";
import {
  completeTaskOccurrence,
  updateTaskOccurrence,
} from "./data/taskPlanningRepository";
import type { TaskOccurrenceRecord } from "./domain/taskPlanning";
import {
  applyFlowRewardExpiry,
  awardFocusedFlowTime,
  completeFlowBreak,
  depositFlowReward,
  flowRewardPeriodKey,
  fundFlowBreak,
  nextFlowRewardResetAt,
  normalizeFlowRewardBankSettings,
  normalizeFlowRewardFields,
  refundUnusedFlowBreak,
  type BankDisplayMode,
} from "./domain/flowRewards";

// Keep the existing component code isolated from browser storage details. This
// compatibility facade is hydrated from IndexedDB; browser localStorage is
// read once only during the non-destructive migration.
const localStorage = appStorage;

// Module-level ref for detecting session end transitions without rerender churn
let staticPrevTimerStateRef: { wasActive: boolean } | undefined;

// Helper classification for hierarchy ordering (lower number = drained first)
function classifyForDrain(a: any) {
  // Order: not locked & not priority (0), locked & not priority (1), priority & not locked (2), priority & locked (3)
  const priority = !!a.priority;
  const locked = !!a.isLocked;
  if (!locked && !priority) return 0;
  if (locked && !priority) return 1;
  if (!locked && priority) return 2;
  return 3;
}

interface Subtask {
  id: string;
  name: string;
  completed: boolean;
  createdAt: Date;
}

interface Activity {
  id: string;
  name: string;
  color: string;
  percentage?: number;
  duration: number;
  timeRemaining?: number;
  originalPlannedSeconds?: number;
  isCompleted?: boolean;
  isLocked?: boolean;
  category?: string;
  tags?: string[];
  templateId?: string;
  sharedId?: string; // For linking session and daily activities
  activityDefinitionId?: string;
  taskOccurrenceId?: string;
  showOnBar?: boolean; // Visual inclusion toggle for session progress bars
  // Daily activity specific properties
  status?: "scheduled" | "active" | "completed" | "overtime";
  isActive?: boolean;
  timeSpent?: number;
  timeSpentSeconds?: number;
  startedAt?: Date | null;
  subtasks?: Subtask[];
  countUp?: boolean;
  // When an activity is completed, preserve its elapsed seconds so segmented/donut can keep its share
  completedElapsedSeconds?: number;
  // New: schedule tracking for rollover logic
  scheduledDate?: string; // YYYY-MM-DD of the day this activity is scheduled for
  rolledOverFromYesterday?: boolean; // show dashed style if rolled over
  // Soft deadline (Daily mode): optional visual goal time where remaining time compresses as deadline approaches
  softDeadlineEnabled?: boolean; // opt-in per activity
  softDeadlineTime?: string; // HH:MM 24h local time
  // Early complete: marked done before reaching planned duration (daily-only)
  earlyCompleted?: boolean;
  // Mark as priority/important
  priority?: boolean;
  // Special Session activity funded from the Flow Relaxation Vault.
  isRewardRest?: boolean;
  rewardRestFunding?: RewardRestFunding;
  sessionRewardTargetSeconds?: number;
  manualOnly?: boolean;
  sessionRewardEarnedSeconds?: number;
  sessionRewardConsumedSeconds?: number;
  parentActivityId?: string;
  ownTimerCompleted?: boolean;
  autoSpreadSubActivities?: boolean;
  subActivityFunding?: SubActivityFunding;
  // Optional per-activity time window overrides (HH:MM 24h). If set, they take precedence over template window.
  startTime?: string;
  endTime?: string;
}

const sessionRecordingContext = (
  activity: Activity,
  kind?: ActivitySessionContext["kind"],
): ActivitySessionContext => ({
  activityId: activity.id,
  activityName: activity.name,
  activityColor: activity.color,
  activityDefinitionId: activity.activityDefinitionId,
  tagIds: normalizeAssignedTags(activity.tags),
  taskOccurrenceId: activity.taskOccurrenceId,
  sourceKey: activity.sharedId
    ? `shared:${activity.sharedId}`
    : `session:${activity.id}`,
  source: "session",
  kind:
    kind ||
    (activity.countUp
      ? "count-up"
      : Number(activity.timeRemaining || 0) < 0
        ? "overtime"
        : "countdown"),
});

const dailyRecordingContext = (activity: Activity): ActivitySessionContext => ({
  activityId: activity.id,
  activityName: activity.name,
  activityColor: activity.color,
  activityDefinitionId: activity.activityDefinitionId,
  tagIds: normalizeAssignedTags(activity.tags),
  taskOccurrenceId: activity.taskOccurrenceId,
  sourceKey: activity.sharedId
    ? `shared:${activity.sharedId}`
    : `daily:${activity.id}`,
  source: "daily",
  kind: "standard",
});

const singleRecordingContext = (
  name: string,
  activityDefinitionId?: string,
): ActivitySessionContext => ({
  activityId: adHocActivityId(name),
  activityName: name.trim() || "Single activity",
  activityDefinitionId,
  sourceKey: `single:${adHocActivityId(name)}`,
  source: "single",
  kind: "count-up",
});

interface ActivityTemplate {
  id: string;
  name: string;
  color: string;
  category?: string;
  tags?: string[];
  // Time window scheduling properties
  isAllDay?: boolean;
  startTime?: string; // Time in HH:MM format (24-hour)
  endTime?: string; // Time in HH:MM format (24-hour)
  presetDuration?: number; // Duration in minutes for auto-created activities
  // Recurring schedule properties
  recurring?: {
    type:
      | "none"
      | "every-day"
      | "specific-days-week"
      | "specific-days-month"
      | "specific-days-year"
      | "interval"
      | "repeat";
    daysOfWeek?: number[]; // 0-6 (Sunday-Saturday)
    daysOfMonth?: number[]; // 1-31
    daysOfYear?: string[]; // MM-DD format
    intervalDays?: number; // For interval type (e.g., every 2 days)
    repeatDays?: number; // For repeat type (e.g., every 3 days)
    isFlexible?: boolean; // Show each day until completed
    alternatesDays?: boolean; // For alternate days option
  };
}

// RPG Stats interfaces
interface RPGTag {
  id: string;
  name: string;
  color: string;
  aliases?: string[];
  description?: string;
  createdAt: Date;
  parentId?: string; // For sub-categories - references parent tag
  isSubCategory?: boolean; // Whether this is a sub-category
  overallProgress?: number; // Permanent progress that persists (0-100)
  totalLifetimeMinutes?: number; // Total time ever spent in this category
}

interface RPGStat {
  tagId: string;
  tagName: string;
  totalMinutes: number;
  sessionMinutes: number;
  dailyMinutes: number;
  weeklyMinutes: number;
  level: number;
  experience: number;
  color: string;
}

interface RPGBalance {
  current: RPGStat[];
  suggested: RPGStat[];
  balanceScore: number;
}

// --- Self-Contained UI Components ---

interface IconProps {
  name: keyof typeof iconPaths;
  className?: string;
}
// Define icon definitions first so we can derive their keys for typing
const iconPaths = {
  plus: <path d="M5 12h14m-7-7v14" />,
  plusCircle: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v8m-4-4h8" />
    </>
  ),
  trash2: (
    <path d="M3 6h18m-2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m-6 8v-4m4 4v-4" />
  ),
  play: <path d="m5 3 14 9-14 9V3z" />,
  pause: <path d="M6 4h4v16H6zM14 4h4v16h-4z" />,
  rotateCcw: (
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </>
  ),
  settings: (
    <>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 0 2l-.15.08a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l-.22-.38a2 2 0 0 0-.73-2.73l-.15-.1a2 2 0 0 1 0-2l.15-.08a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  x: <path d="M18 6 6 18M6 6l12 12" />,
  heart: (
    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
  ),
  lock: (
    <>
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </>
  ),
  unlock: (
    <>
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 5-5v0a5 5 0 0 1 5 5v4" />
    </>
  ),
  dice: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
      <path d="M16 8h.01" />
      <path d="M12 12h.01" />
      <path d="M8 16h.01" />
      <path d="M8 8h.01" />
      <path d="M16 16h.01" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </>
  ),
  arrowUpDown: <path d="M7 15l5 5 5-5M7 9l5-5 5 5" />,
  edit: (
    <>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="m18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </>
  ),
  trash: (
    <path d="M3 6h18m-2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  ),
  alertTriangle: (
    <>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="m12 17 .01 0" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  refresh: (
    <>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M3 21v-5h5" />
    </>
  ),
  eye: (
    <>
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
};

const Icon: React.FC<IconProps> = ({ name, className }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {iconPaths[name]}
    </svg>
  );
};

// Helper: format total minutes as Hh Mm (skip zero units gracefully)
const formatMinutesHM = (mins: number) => {
  if (!Number.isFinite(mins) || mins < 0) mins = 0;
  const h = Math.floor(mins / 60);
  const m = Math.floor(mins % 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "destructive" | "outline" | "ghost";
  size?: "default" | "sm" | "lg";
  className?: string;
  children?: React.ReactNode;
}
const Button: React.FC<ButtonProps> = ({
  variant = "default",
  size = "default",
  className = "",
  children,
  ...props
}) => {
  const baseClasses =
    "inline-flex items-center justify-center rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 touch-manipulation";
  const sizeClasses = {
    default: "h-9 sm:h-10 px-3 sm:px-4 py-2 text-sm",
    sm: "h-8 sm:h-9 rounded-md px-2 sm:px-3 text-xs sm:text-sm",
    lg: "h-10 sm:h-11 rounded-md px-4 sm:px-6 md:px-8 text-sm sm:text-base",
  };
  const variantClasses = {
    default: "bg-slate-900 text-slate-50 hover:bg-slate-900/90",
    destructive: "bg-red-500 text-slate-50 hover:bg-red-500/90",
    outline:
      "border border-slate-200 bg-transparent hover:bg-slate-100 hover:text-slate-900",
    ghost: "hover:bg-slate-100 hover:text-slate-900",
  };
  return (
    <button
      className={`ts-button ts-button-${variant} ${baseClasses} ${sizeClasses[size]} ${variantClasses[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  className?: string;
}
const Input: React.FC<InputProps> = ({ className = "", ...props }) => (
  <input
    className={`flex h-9 sm:h-10 w-full rounded-md border border-slate-200 bg-transparent px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 touch-manipulation ${className}`}
    {...props}
  />
);

interface BasicChildrenProps {
  className?: string;
  children?: React.ReactNode;
}
const Card: React.FC<BasicChildrenProps> = ({ className = "", children }) => (
  <div
    className={`ts-card rounded-lg border bg-white text-slate-950 shadow-sm ${className}`}
  >
    {children}
  </div>
);
const CardHeader: React.FC<BasicChildrenProps> = ({
  className = "",
  children,
}) => (
  <div
    className={`ts-card-header flex flex-col space-y-1 sm:space-y-1.5 p-3 sm:p-4 md:p-6 ${className}`}
  >
    {children}
  </div>
);
const CardTitle: React.FC<BasicChildrenProps> = ({
  className = "",
  children,
}) => (
  <h3
    className={`text-lg sm:text-xl md:text-2xl font-semibold leading-none tracking-tight ${className}`}
  >
    {children}
  </h3>
);
const CardContent: React.FC<BasicChildrenProps> = ({
  className = "",
  children,
}) => <div className={`ts-card-content p-3 sm:p-4 md:p-6 pt-0 ${className}`}>{children}</div>;

// Mobile Zoom Utilities
const getMobileClasses = (zoomLevel: string) => {
  switch (zoomLevel) {
    case "compact":
      return {
        container: "p-1 sm:p-2 md:p-4 space-y-2 sm:space-y-3 md:space-y-6",
        text: {
          xs: "text-[10px] sm:text-xs",
          sm: "text-xs sm:text-sm",
          base: "text-sm sm:text-base",
          lg: "text-base sm:text-lg",
          xl: "text-lg sm:text-xl",
          "2xl": "text-xl sm:text-2xl",
          "3xl": "text-2xl sm:text-3xl",
          "8xl": "text-4xl sm:text-6xl md:text-8xl",
        },
        spacing: {
          cardPadding: "p-2 sm:p-3",
          buttonPadding: "px-2 py-1 sm:px-3 sm:py-1.5",
          margin: "m-1 sm:m-2",
          gap: "gap-1 sm:gap-2",
        },
        button: {
          sm: "h-7 sm:h-8 px-2 sm:px-3 text-xs sm:text-sm",
          base: "h-8 sm:h-9 px-3 sm:px-4 text-xs sm:text-sm",
          lg: "h-9 sm:h-10 px-4 sm:px-6 text-sm sm:text-base",
        },
      };
    case "large":
      return {
        container: "p-4 sm:p-6 md:p-8 space-y-4 sm:space-y-6 md:space-y-8",
        text: {
          xs: "text-xs sm:text-sm",
          sm: "text-sm sm:text-base",
          base: "text-base sm:text-lg",
          lg: "text-lg sm:text-xl",
          xl: "text-xl sm:text-2xl",
          "2xl": "text-2xl sm:text-3xl",
          "3xl": "text-3xl sm:text-4xl",
          "8xl": "text-6xl sm:text-8xl md:text-9xl",
        },
        spacing: {
          cardPadding: "p-4 sm:p-6",
          buttonPadding: "px-4 py-2 sm:px-6 sm:py-3",
          margin: "m-2 sm:m-4",
          gap: "gap-3 sm:gap-4",
        },
        button: {
          sm: "h-10 sm:h-11 px-4 sm:px-5 text-sm sm:text-base",
          base: "h-11 sm:h-12 px-5 sm:px-6 text-base sm:text-lg",
          lg: "h-12 sm:h-14 px-6 sm:px-8 text-lg sm:text-xl",
        },
      };
    default: // normal
      return {
        container: "p-2 sm:p-4 md:p-6 space-y-3 sm:space-y-4 md:space-y-6",
        text: {
          xs: "text-xs",
          sm: "text-sm",
          base: "text-base",
          lg: "text-lg",
          xl: "text-xl",
          "2xl": "text-2xl",
          "3xl": "text-3xl",
          "8xl": "text-6xl sm:text-8xl",
        },
        spacing: {
          cardPadding: "p-3 sm:p-4 md:p-6",
          buttonPadding: "px-3 py-1.5 sm:px-4 sm:py-2",
          margin: "m-2 sm:m-3",
          gap: "gap-2 sm:gap-3",
        },
        button: {
          sm: "h-8 sm:h-9 px-3 text-sm",
          base: "h-9 sm:h-10 px-4 text-sm",
          lg: "h-10 sm:h-11 px-6 text-base",
        },
      };
  }
};

// RPG Stats Radar Chart Component with Enhanced Today's Tasks Display
const RPGStatsChart = ({
  stats,
  suggestedStats,
  size = 400,
  activities = [],
  dailyActivities = [],
  rpgTags = [],
}: {
  stats: any[];
  suggestedStats: any[];
  size?: number;
  activities?: any[];
  dailyActivities?: any[];
  rpgTags?: RPGTag[];
}) => {
  const [displayMode, setDisplayMode] = useState("overview"); // 'overview', 'today-tasks', 'daily-view', 'progress', 'balance'
  const [showToggles, setShowToggles] = useState(true);
  // New: global toggles (top-right)
  const [showTagLabels, setShowTagLabels] = useState(true);
  const [showYesterdayOverlay, setShowYesterdayOverlay] = useState(false);
  // New: Overview-only time range
  const [timeRange, setTimeRange] = useState<
    "today" | "3d" | "7d" | "month" | "all"
  >("today");

  // Responsive sizing: shrink chart slightly on small screens (e.g., Android phones)
  const [effectiveSize, setEffectiveSize] = useState<number>(size);
  useEffect(() => {
    const updateSize = () => {
      // Leave some horizontal padding (~48px). Clamp to [280, size].
      const w = typeof window !== "undefined" ? window.innerWidth : size;
      const target = Math.max(280, Math.min(size, Math.min(420, w - 48)));
      setEffectiveSize(target);
    };
    updateSize();
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, [size]);

  // Guard: if no stats, show a friendly placeholder instead of rendering the chart
  if (!stats || stats.length === 0) {
    return (
      <div className="text-sm text-gray-600 bg-gray-50 p-3 rounded-md">
        No tag data yet. Create tags and assign them to activities to see your
        RPG balance.
      </div>
    );
  }

  const center = effectiveSize / 2;
  // Use smaller padding on small screens so content fits comfortably
  const padding = effectiveSize < 360 ? 72 : 100;
  const maxRadius = center - padding;

  // Helpers: date ranges
  const getRangeBounds = useCallback(
    (range: "today" | "3d" | "7d" | "month" | "all") => {
      const end = new Date();
      const start = new Date(end);
      // normalize to end of day for inclusive bounds
      const setStartOfDay = (d: Date) => {
        const x = new Date(d);
        x.setHours(0, 0, 0, 0);
        return x;
      };
      const setEndOfDay = (d: Date) => {
        const x = new Date(d);
        x.setHours(23, 59, 59, 999);
        return x;
      };
      switch (range) {
        case "today":
          return { start: setStartOfDay(end), end: setEndOfDay(end) };
        case "3d":
          start.setDate(end.getDate() - 2); // last 3 days including today
          return { start: setStartOfDay(start), end: setEndOfDay(end) };
        case "7d":
          start.setDate(end.getDate() - 6);
          return { start: setStartOfDay(start), end: setEndOfDay(end) };
        case "month":
          start.setDate(1);
          return { start: setStartOfDay(start), end: setEndOfDay(end) };
        default:
          return { start: null as Date | null, end: null as Date | null };
      }
    },
    [],
  );

  const parseYMD = (ymd?: string): Date | null => {
    if (!ymd) return null;
    const [y, m, d] = ymd.split("-").map((n) => parseInt(n, 10));
    if (!y || !m || !d) return null;
    const dt = new Date(y, m - 1, d);
    return dt;
  };

  const inRange = (
    date: Date | null | undefined,
    start: Date | null,
    end: Date | null,
  ) => {
    if (!date) return start === null && end === null; // if all-time, accept only when both null handled by caller
    if (start === null || end === null) return true;
    const t = date.getTime();
    return t >= start.getTime() && t <= end.getTime();
  };

  // Build range-based totals for Overview display
  const buildOverviewRangeStats = useCallback(
    (range: "today" | "3d" | "7d" | "month" | "all") => {
      const bounds = getRangeBounds(range);
      // Start with zeroed map by tagId to keep axes order
      const totals = new Map<string, number>();
      stats.forEach((s) => totals.set(s.tagId, 0));

      // Daily activities: use timeSpent and scheduledDate
      (dailyActivities || []).forEach((a) => {
        const tags = a.tags || [];
        const dateFromSchedule = parseYMD(a.scheduledDate);
        const dateToUse =
          dateFromSchedule || (a.startedAt ? new Date(a.startedAt) : null);
        const include =
          (bounds.start === null && bounds.end === null) ||
          inRange(dateToUse, bounds.start, bounds.end);
        if (!include) return;
        const minutes = Math.max(0, a.timeSpent || 0);
        tags.forEach((tag) => {
          if (!totals.has(tag)) return;
          totals.set(tag, (totals.get(tag) || 0) + minutes);
        });
      });

      // Session activities: derive elapsed minutes similar to yesterday overlay logic
      (activities || []).forEach((a) => {
        const tags = a.tags || [];
        const dateToUse = a.startedAt ? new Date(a.startedAt) : null;
        const include =
          (bounds.start === null && bounds.end === null) ||
          inRange(dateToUse, bounds.start, bounds.end);
        if (!include) return;
        let minutes = 0;
        const durationSec = Math.max(0, (a.duration || 0) * 60);
        const tr =
          typeof a.timeRemaining === "number" ? a.timeRemaining : undefined;
        if (a.countUp) {
          minutes = Math.max(0, Math.floor((a.timeRemaining || 0) / 60));
        } else if (typeof tr === "number") {
          const elapsedSec =
            tr >= 0 ? durationSec - tr : durationSec + Math.abs(tr);
          minutes = Math.max(0, Math.floor(elapsedSec / 60));
        }
        tags.forEach((tag) => {
          if (!totals.has(tag)) return;
          totals.set(tag, (totals.get(tag) || 0) + minutes);
        });
      });

      // Return updated stats for this range
      return stats.map((s) => {
        const totalMinutes = totals.get(s.tagId) || 0;
        const level = Math.floor(totalMinutes / 60) + 1;
        return { ...s, level };
      });
    },
    [stats, dailyActivities, activities, getRangeBounds],
  );

  const levels = stats.map((stat) => Math.max(0, Number(stat?.level) || 0));
  const minLevel = levels.length ? Math.min(...levels) : 0;
  const maxLevel = levels.length ? Math.max(...levels) : 1;
  const effectiveMaxLevel = Math.max(1, maxLevel);
  const scalingFactor = effectiveMaxLevel < 5 ? 5 / effectiveMaxLevel : 1;
  const rings = 5;
  const angleStep = (2 * Math.PI) / Math.max(1, stats.length);
  const ringPaths = Array.from({ length: rings }, (_, index) => ({
    radius: (maxRadius * (index + 1)) / rings,
    level: Math.round((effectiveMaxLevel * (index + 1)) / rings),
  }));
  const todayTaskData = stats.map((stat) => {
    const matchingDaily = dailyActivities.filter((activity) =>
      normalizeAssignedTags(activity.tags).some(
        (tag) =>
          tag === stat.tagId ||
          normalizeTagName(tag) === normalizeTagName(stat.tagName),
      ),
    );
    const matchingSession = activities.filter((activity) =>
      normalizeAssignedTags(activity.tags).some(
        (tag) =>
          tag === stat.tagId ||
          normalizeTagName(tag) === normalizeTagName(stat.tagName),
      ),
    );
    const plannedToday = [
      ...matchingDaily.map((activity) => Number(activity.duration) || 0),
      ...matchingSession.map((activity) => Number(activity.duration) || 0),
    ].reduce((sum, minutes) => sum + Math.max(0, minutes), 0);
    const completedToday = matchingDaily.reduce(
      (sum, activity) => sum + Math.max(0, Number(activity.timeSpent) || 0),
      0,
    );
    const sessionProgress = matchingSession.reduce((sum, activity) => {
      const plannedSeconds = Math.max(0, Number(activity.duration) * 60 || 0);
      const remaining = Number(activity.timeRemaining);
      return (
        sum +
        (Number.isFinite(remaining)
          ? Math.max(0, plannedSeconds - Math.max(0, remaining)) / 60
          : 0)
      );
    }, 0);
    return {
      plannedToday,
      completedToday,
      progressToday: completedToday + sessionProgress,
    };
  });

  const getDisplayColor = () => {
    switch (displayMode) {
      case "today-tasks":
        return "#2563eb";
      case "daily-view":
        return "#16a34a";
      case "progress":
        return "#7c3aed";
      case "balance":
        return "#f59e0b";
      default:
        return "#0f766e";
    }
  };

  // (renderOuterRing belongs to CircularProgress later; stray fragment removed)

  const getDisplayLabel = () => {
    switch (displayMode) {
      case "today-tasks":
        return "Today's Planned Tasks";
      case "daily-view":
        return "Daily Activity View";
      case "progress":
        return "Today's Progress";
      case "balance":
        return "Suggested Balance";
      default:
        return "Current Stats";
    }
  };

  const getTimeRangeLabel = (r: typeof timeRange) => {
    switch (r) {
      case "today":
        return "Today";
      case "3d":
        return "Last 3 Days";
      case "7d":
        return "Last 7 Days";
      case "month":
        return "This Month";
      default:
        return "All Time";
    }
  };

  // Organize tags into parent-child tree structure
  const organizeTagsWithSubCategories = () => {
    const parentTags = rpgTags.filter((tag) => !tag.isSubCategory);
    const subCategories = rpgTags.filter((tag) => tag.isSubCategory);

    return parentTags.map((parent) => {
      const children = subCategories.filter(
        (sub) => sub.parentId === parent.id,
      );
      return {
        tag: parent,
        children,
        stat: stats.find((s) => s.tagId === parent.id),
      };
    });
  };

  const tagTree = organizeTagsWithSubCategories();

  // Generate sub-category branch positions
  const generateSubCategoryBranches = () => {
    interface Branch {
      parent: { x: number; y: number; stat: any; tag: RPGTag };
      child: { x: number; y: number; stat: any; tag: RPGTag };
      angle: number;
    }

    const branches: Branch[] = [];

    tagTree.forEach((node, index) => {
      if (node.children.length === 0) return;

      const parentAngle = index * angleStep - Math.PI / 2;
      const parentStat = node.stat;

      if (!parentStat) return;

      const parentScaledLevel = parentStat.level * scalingFactor;
      const parentRadius =
        maxRadius * Math.min(parentScaledLevel / effectiveMaxLevel, 1);
      const parentX = center + Math.cos(parentAngle) * parentRadius;
      const parentY = center + Math.sin(parentAngle) * parentRadius;

      // Create sub-category positions branching from parent
      node.children.forEach((child, childIndex) => {
        const childStat = stats.find((s) => s.tagId === child.id);
        if (!childStat) return;

        // Create branch angle with spacing around parent
        const branchOffset =
          (childIndex - (node.children.length - 1) / 2) * 0.3; // 0.3 radians spacing
        const childAngle = parentAngle + branchOffset;

        // Sub-categories appear at 60-80% of parent radius to create tree effect
        const childScaledLevel = childStat.level * scalingFactor;
        const childBaseRadius =
          maxRadius * Math.min(childScaledLevel / effectiveMaxLevel, 1);
        const childRadius = Math.min(childBaseRadius, parentRadius * 0.8); // Constrain to parent radius

        const childX = center + Math.cos(childAngle) * childRadius;
        const childY = center + Math.sin(childAngle) * childRadius;

        branches.push({
          parent: {
            x: parentX,
            y: parentY,
            stat: parentStat,
            tag: node.parent,
          },
          child: { x: childX, y: childY, stat: childStat, tag: child },
          angle: childAngle,
        });
      });
    });

    return branches;
  };
  const subCategoryBranches = generateSubCategoryBranches();

  // Yesterday overlay path (Overview only)
  const yesterdayPath = (() => {
    if (!showYesterdayOverlay || displayMode !== "overview") return null;
    // Calculate yesterday bounds and levels
    const yesterdayStart = new Date();
    yesterdayStart.setDate(yesterdayStart.getDate() - 1);
    const b = {
      start: new Date(yesterdayStart.setHours(0, 0, 0, 0)),
      end: new Date(new Date().setDate(new Date().getDate() - 1)),
    };
    (b.end as Date).setHours(23, 59, 59, 999);
    // Temporarily reuse buildOverviewRangeStats by mocking a custom range
    const customRangeStats = (() => {
      // same as buildOverviewRangeStats but with custom bounds
      const totals = new Map<string, number>();
      stats.forEach((s) => totals.set(s.tagId, 0));
      (dailyActivities || []).forEach((a) => {
        const tags = a.tags || [];
        const dateFromSchedule = parseYMD(a.scheduledDate);
        const dateToUse =
          dateFromSchedule || (a.startedAt ? new Date(a.startedAt) : null);
        const include = inRange(dateToUse, b.start, b.end);
        if (!include) return;
        const minutes = Math.max(0, a.timeSpent || 0);
        tags.forEach((tag) => {
          if (totals.has(tag))
            totals.set(tag, (totals.get(tag) || 0) + minutes);
        });
      });
      (activities || []).forEach((a) => {
        const tags = a.tags || [];
        const dateToUse = a.startedAt ? new Date(a.startedAt) : null;
        const include = inRange(dateToUse, b.start, b.end);
        if (!include) return;
        let minutes = 0;
        const durationSec = Math.max(0, (a.duration || 0) * 60);
        const tr =
          typeof a.timeRemaining === "number" ? a.timeRemaining : undefined;
        if (a.countUp) {
          minutes = Math.max(0, Math.floor((a.timeRemaining || 0) / 60));
        } else if (typeof tr === "number") {
          const elapsedSec =
            tr >= 0 ? durationSec - tr : durationSec + Math.abs(tr);
          minutes = Math.max(0, Math.floor(elapsedSec / 60));
        }
        tags.forEach((tag) => {
          if (totals.has(tag))
            totals.set(tag, (totals.get(tag) || 0) + minutes);
        });
      });
      return stats.map((s) => {
        const totalMinutes = totals.get(s.tagId) || 0;
        const level = Math.floor(totalMinutes / 60) + 1;
        return { ...s, level };
      });
    })();
    const points = customRangeStats.map((stat, index) => {
      const angle = index * angleStep - Math.PI / 2;
      const scaledLevel = stat.level * scalingFactor;
      const normalizedValue = Math.min(scaledLevel / effectiveMaxLevel, 1);
      const radius = maxRadius * normalizedValue;
      const x = center + Math.cos(angle) * radius;
      const y = center + Math.sin(angle) * radius;
      return `${x},${y}`;
    });
    return `M ${points.join(" L ")} Z`;
  })();

  const displayPath = stats.map((stat, index) => {
    const angle = index * angleStep - Math.PI / 2;
    const data = todayTaskData[index];
    let ratio = 0;
    if (displayMode === "today-tasks") {
      const maximum = Math.max(
        1,
        ...todayTaskData.map((item) => item.plannedToday),
      );
      ratio = data.plannedToday / maximum;
    } else if (displayMode === "daily-view") {
      ratio =
        data.plannedToday > 0 ? data.completedToday / data.plannedToday : 0;
    } else if (displayMode === "progress") {
      const maximum = Math.max(
        1,
        ...todayTaskData.map((item) => item.progressToday),
      );
      ratio = data.progressToday / maximum;
    } else if (displayMode === "balance") {
      ratio =
        Math.max(0, Number(suggestedStats[index]?.level) || 0) /
        effectiveMaxLevel;
    } else {
      const rangeStat = buildOverviewRangeStats(timeRange)[index] || stat;
      ratio =
        (Math.max(0, Number(rangeStat?.level) || 0) * scalingFactor) /
        effectiveMaxLevel;
    }
    const radius = maxRadius * Math.min(1, Math.max(0, ratio));
    return `${center + Math.cos(angle) * radius},${
      center + Math.sin(angle) * radius
    }`;
  });

  return (
    <div className="flex flex-col items-center w-full">
      {/* Toggle Controls */}
      <div className="mb-3 w-full flex flex-wrap items-center justify-between gap-2">
        {/* View tabs (left) */}
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setDisplayMode("overview")}
            className={`px-3 py-1 text-xs rounded-full transition-all ${
              displayMode === "overview"
                ? "bg-blue-500 text-white shadow-md"
                : "bg-gray-200 text-gray-700 hover:bg-gray-300"
            }`}
          >
            📊 Overview
          </button>
          {/* Other tabs removed to keep only Overview */}
        </div>
        {/* Global toggles (right) */}
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-slate-700">
            <input
              type="checkbox"
              className="accent-slate-600"
              checked={showTagLabels}
              onChange={(e) => setShowTagLabels(e.target.checked)}
            />
            Show Tags
          </label>
          <label className="flex items-center gap-1 text-xs text-slate-700">
            <input
              type="checkbox"
              className="accent-slate-600"
              checked={showYesterdayOverlay}
              onChange={(e) => setShowYesterdayOverlay(e.target.checked)}
            />
            Yesterday Overlay
          </label>
        </div>
      </div>

      {/* Overview time-range controls */}
      {displayMode === "overview" && (
        <div className="mb-2 flex flex-wrap gap-2">
          {(["today", "3d", "7d", "month", "all"] as const).map((r) => (
            <button
              key={r}
              onClick={() => setTimeRange(r)}
              className={`px-3 py-1 text-xs rounded-md border ${timeRange === r ? "bg-teal-600 text-white border-teal-700" : "bg-white hover:bg-slate-50 text-slate-700 border-slate-200"}`}
            >
              {getTimeRangeLabel(r)}
            </button>
          ))}
        </div>
      )}

      <div className="mb-2 text-center">
        <div className="text-xs text-slate-500">
          Showing: {getDisplayLabel()}{" "}
          {displayMode === "overview"
            ? `• ${getTimeRangeLabel(timeRange)}`
            : ""}{" "}
          •{rings} Rings • Range: Lv.{minLevel}-{maxLevel}
        </div>
      </div>

      <svg
        width={effectiveSize}
        height={effectiveSize}
        className="ts-allocation-chart bg-slate-50 rounded-lg border transition-all duration-500 ease-in-out"
        viewBox={`0 0 ${effectiveSize} ${effectiveSize}`}
        preserveAspectRatio="xMidYMid meet"
      >
        {/* Dynamic grid circles with level indicators */}
        {ringPaths.map((ring, i) => (
          <g key={i}>
            <circle
              cx={center}
              cy={center}
              r={ring.radius}
              fill="none"
              stroke={i === rings - 1 ? "#94a3b8" : "#e2e8f0"}
              strokeWidth={i === rings - 1 ? "2" : "1"}
              strokeDasharray={i % 2 === 0 ? "none" : "3,3"}
              opacity={0.6 + (i / rings) * 0.4}
            />
            {/* Ring level labels */}
            <text
              x={center + ring.radius + 8}
              y={center - 2}
              className="text-xs fill-slate-400"
              dominantBaseline="middle"
            >
              {displayMode === "today-tasks"
                ? `${Math.round(ring.level)}m`
                : displayMode === "progress"
                  ? `${Math.round(ring.level)}m`
                  : ring.level}
            </text>
          </g>
        ))}

        {/* Grid lines */}
        {stats.map((_, index) => {
          const angle = index * angleStep - Math.PI / 2;
          const x = center + Math.cos(angle) * maxRadius;
          const y = center + Math.sin(angle) * maxRadius;
          return (
            <line
              key={index}
              x1={center}
              y1={center}
              x2={x}
              y2={y}
              stroke="#e2e8f0"
              strokeWidth="1"
              opacity="0.5"
            />
          );
        })}

        {/* Yesterday overlay (controlled by toggle) */}
        {yesterdayPath && showYesterdayOverlay && (
          <path
            d={yesterdayPath}
            fill="none"
            stroke="#64748b"
            strokeWidth="2"
            strokeDasharray="5,4"
            opacity="0.9"
          />
        )}

        {/* Main display area with dynamic styling */}
        <path
          d={`M ${displayPath.join(" L ")} Z`}
          fill={`${getDisplayColor()}20`}
          stroke={getDisplayColor()}
          strokeWidth="3"
          style={{
            transformOrigin: `${center}px ${center}px`,
            animation: "pulse 2s ease-in-out infinite alternate",
          }}
        />

        {/* Data points for each stat */}
        {stats.map((stat, index) => {
          const angle = index * angleStep - Math.PI / 2;
          const data = todayTaskData[index] || {};

          let radius, pointData;

          switch (displayMode) {
            case "today-tasks":
              const maxPlanned = Math.max(
                ...todayTaskData.map((d) => d.plannedToday),
                1,
              );
              radius = maxRadius * Math.min(data.plannedToday / maxPlanned, 1);
              pointData = `${data.plannedToday}m planned`;
              break;
            case "daily-view":
              const dailyMinutes = dailyActivities
                .filter((a) => a.tags?.includes(stat.tagId))
                .reduce((sum, a) => sum + (a.timeSpent || 0), 0);
              const plannedDaily = dailyActivities
                .filter((a) => a.tags?.includes(stat.tagId))
                .reduce((sum, a) => sum + a.duration, 0);
              const completionRate =
                plannedDaily > 0 ? dailyMinutes / plannedDaily : 0;
              const maxDailyCompletion = 1; // Completion rates are 0-1
              radius =
                maxRadius * Math.min(completionRate / maxDailyCompletion, 1);
              pointData = `${Math.round(completionRate * 100)}% daily completion`;
              break;
            case "progress":
              const maxProgress = Math.max(
                ...todayTaskData.map((d) => d.progressToday),
                1,
              );
              radius =
                maxRadius * Math.min(data.progressToday / maxProgress, 1);
              pointData = `${Math.round(data.progressToday)}m done`;
              break;
            case "balance":
              const scaledLevel = suggestedStats[index]?.level * scalingFactor;
              radius = maxRadius * Math.min(scaledLevel / effectiveMaxLevel, 1);
              pointData = `Suggested Lv.${suggestedStats[index]?.level}`;
              break;
            default:
              const currentScaledLevel = stat.level * scalingFactor;
              radius =
                maxRadius * Math.min(currentScaledLevel / effectiveMaxLevel, 1);
              pointData = `Lv.${stat.level} (${stat.experience}/60)`;
          }

          const x = center + Math.cos(angle) * radius;
          const y = center + Math.sin(angle) * radius;

          return (
            <g key={stat.tagId}>
              {/* Completion indicator for today-tasks mode */}
              {displayMode === "today-tasks" && data.completedToday > 0 && (
                <circle
                  cx={x}
                  cy={y}
                  r={8 + (data.completedToday / data.plannedToday) * 8}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="3"
                  opacity="0.6"
                />
              )}

              {/* Main data point */}
              <circle
                cx={x}
                cy={y}
                r={
                  displayMode === "overview"
                    ? Math.min(6 + stat.level * 0.5, 12)
                    : 8
                }
                fill={
                  displayMode === "overview" ? stat.color : getDisplayColor()
                }
                stroke="white"
                strokeWidth="2"
                style={{
                  transition: "all 0.3s ease-in-out",
                  filter:
                    displayMode === "overview" && stat.level >= 10
                      ? "drop-shadow(0px 0px 4px rgba(59, 130, 246, 0.5))"
                      : "none",
                }}
              />

              {/* Special indicators */}
              {displayMode === "today-tasks" &&
                data.completedToday === data.plannedToday &&
                data.plannedToday > 0 && (
                  <text
                    x={x}
                    y={y + 1}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    className="text-xs font-bold fill-white"
                  >
                    ✓
                  </text>
                )}

              {displayMode === "overview" && stat.level >= 10 && (
                <text
                  x={x}
                  y={y + 1}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="text-xs font-bold fill-white"
                >
                  {stat.level}
                </text>
              )}
            </g>
          );
        })}

        {/* Sub-category branches (tree-like visualization) */}
        {showTagLabels &&
          subCategoryBranches.map((branch, branchIndex) => (
            <g key={`branch-${branchIndex}`}>
              {/* Branch line connecting parent to child */}
              <line
                x1={branch.parent.x}
                y1={branch.parent.y}
                x2={branch.child.x}
                y2={branch.child.y}
                stroke={branch.parent.tag.color}
                strokeWidth="2"
                opacity="0.6"
                strokeDasharray="3,2"
              />

              {/* Sub-category data point */}
              <circle
                cx={branch.child.x}
                cy={branch.child.y}
                r="6"
                fill={branch.parent.tag.color}
                stroke="white"
                strokeWidth="2"
                opacity="0.8"
                style={{
                  filter: `brightness(0.9)`,
                  transition: "all 0.3s ease-in-out",
                }}
              />

              {/* Sub-category level indicator */}
              <text
                x={branch.child.x}
                y={branch.child.y + 1}
                textAnchor="middle"
                dominantBaseline="middle"
                className="text-xs font-bold fill-white"
              >
                {branch.child.stat.level}
              </text>

              {/* Sub-category mini label */}
              <text
                x={branch.child.x}
                y={branch.child.y - 15}
                textAnchor="middle"
                dominantBaseline="middle"
                className="text-xs font-medium fill-slate-600"
                style={{ fontSize: "10px" }}
              >
                {branch.child.tag.name}
              </text>
            </g>
          ))}

        {/* Enhanced labels with mode-specific information */}
        {showTagLabels &&
          stats.map((stat, index) => {
            const angle = index * angleStep - Math.PI / 2;
            const labelRadius = maxRadius + 50;
            const x = center + Math.cos(angle) * labelRadius;
            const y = center + Math.sin(angle) * labelRadius;
            const data = todayTaskData[index] || {};

            let labelText = stat.tagName;
            let subText = `Lv.${stat.level} (${stat.experience}/60)`;

            if (displayMode === "today-tasks") {
              subText = `${data.plannedToday}m planned • ${data.completedToday}m done`;
            } else if (displayMode === "daily-view") {
              const dailyMinutes = dailyActivities
                .filter((a) => a.tags?.includes(stat.tagId))
                .reduce((sum, a) => sum + (a.timeSpent || 0), 0);
              const plannedDaily = dailyActivities
                .filter((a) => a.tags?.includes(stat.tagId))
                .reduce((sum, a) => sum + a.duration, 0);
              const completionRate =
                plannedDaily > 0
                  ? Math.round((dailyMinutes / plannedDaily) * 100)
                  : 0;
              subText = `${dailyMinutes}m / ${plannedDaily}m (${completionRate}%)`;
            } else if (displayMode === "progress") {
              subText = `${Math.round(data.progressToday)}m progress today`;
            } else if (displayMode === "balance") {
              subText = `Target: Lv.${suggestedStats[index]?.level}`;
            }

            return (
              <g key={`label-${stat.tagId}`}>
                {/* Label background for better readability */}
                <rect
                  x={x - 30}
                  y={y - 18}
                  width="60"
                  height="36"
                  fill="rgba(255, 255, 255, 0.95)"
                  stroke="#e2e8f0"
                  strokeWidth="1"
                  rx="4"
                  opacity="0.95"
                />
                <text
                  x={x}
                  y={y - 4}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="text-sm font-medium fill-slate-700"
                >
                  {labelText}
                </text>
                <text
                  x={x}
                  y={y + 10}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="text-xs fill-slate-500"
                  style={{ fontWeight: stat.level >= 5 ? "bold" : "normal" }}
                >
                  {subText}
                </text>
              </g>
            );
          })}

        {/* Center indicator showing current mode */}
        <circle
          cx={center}
          cy={center}
          r="4"
          fill={getDisplayColor()}
          style={{
            animation:
              scalingFactor > 1 ? "pulse 1.5s ease-in-out infinite" : "none",
          }}
        />
        <text
          x={center}
          y={center + 22}
          textAnchor="middle"
          className="text-xs fill-slate-400 font-medium"
        >
          {getDisplayLabel()}{" "}
          {displayMode === "overview"
            ? `• ${getTimeRangeLabel(timeRange)}`
            : ""}
        </text>
      </svg>

      {/* Legend removed per request */}

      {/* Add CSS animations */}
      <style>{`
        @keyframes pulse {
          0% { opacity: 0.8; transform: scale(1); }
          100% { opacity: 1; transform: scale(1.02); }
        }
        @keyframes glow-0 { 0% { opacity: 0.05; } 100% { opacity: 0.15; } }
        @keyframes glow-1 { 0% { opacity: 0.08; } 100% { opacity: 0.18; } }
        @keyframes glow-2 { 0% { opacity: 0.06; } 100% { opacity: 0.16; } }
        @keyframes glow-3 { 0% { opacity: 0.07; } 100% { opacity: 0.17; } }
        @keyframes glow-4 { 0% { opacity: 0.09; } 100% { opacity: 0.19; } }
        @keyframes glow-5 { 0% { opacity: 0.05; } 100% { opacity: 0.15; } }
      `}</style>
    </div>
  );
};

// RPG Stats Page Component
const RPGStatsPage = ({
  rpgBalance,
  rpgTags,
  activities,
  dailyActivities,
  onBackToTimer,
  onAddTag,
  onUpdateTag,
  onRemoveTag,
  onAddTagToActivity,
  onRemoveTagFromActivity,
}) => {
  const [activeTab, setActiveTab] = useState("overview");
  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState("#3b82f6");
  const [newTagDescription, setNewTagDescription] = useState("");
  const [isAddingSubCategory, setIsAddingSubCategory] = useState(false);
  const [selectedParentTag, setSelectedParentTag] = useState("");

  const handleAddTag = () => {
    if (newTagName.trim()) {
      if (isAddingSubCategory && selectedParentTag) {
        // Add as sub-category
        const parentTag = rpgTags.find((tag) => tag.id === selectedParentTag);
        onAddTag(
          newTagName,
          parentTag?.color || newTagColor,
          newTagDescription,
          selectedParentTag,
          true,
        );
      } else {
        // Add as main category
        onAddTag(newTagName, newTagColor, newTagDescription);
      }
      setNewTagName("");
      setNewTagDescription("");
      setIsAddingSubCategory(false);
      setSelectedParentTag("");
    }
  };

  // Get main categories (not sub-categories)
  const mainCategories = rpgTags.filter((tag) => !tag.isSubCategory);

  // Organize tags with their sub-categories for display
  const organizedTags = mainCategories.map((parent) => ({
    parent,
    subCategories: rpgTags.filter((tag) => tag.parentId === parent.id),
  }));

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            🎮 RPG Life Stats
          </h1>
          <p className="text-gray-600">
            Track your life balance and level up different areas
          </p>
        </div>
        <Button onClick={onBackToTimer} variant="outline">
          ← Back to Timer
        </Button>
      </div>

      {/* Balance Score */}
      <Card>
        <CardContent className="p-6">
          <div className="text-center">
            <div className="text-4xl font-bold text-blue-600 mb-2">
              {rpgBalance.balanceScore}%
            </div>
            <div className="text-lg text-gray-600 mb-4">Life Balance Score</div>
            <div className="w-full bg-gray-200 rounded-full h-3">
              <div
                className="bg-gradient-to-r from-blue-500 to-green-500 h-3 rounded-full transition-all duration-300"
                style={{ width: `${rpgBalance.balanceScore}%` }}
              ></div>
            </div>
            <p className="text-sm text-gray-500 mt-2">
              {rpgBalance.balanceScore >= 80
                ? "🌟 Excellent balance!"
                : rpgBalance.balanceScore >= 60
                  ? "✨ Good balance"
                  : rpgBalance.balanceScore >= 40
                    ? "⚡ Room for improvement"
                    : "🔥 Focus needed"}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Navigation Tabs */}
      <div className="flex space-x-1 bg-gray-100 p-1 rounded-lg">
        <button
          onClick={() => setActiveTab("overview")}
          className={`flex-1 py-2 px-4 text-sm font-medium rounded-md transition-colors ${
            activeTab === "overview"
              ? "bg-white text-blue-600 shadow-sm"
              : "text-gray-600 hover:text-gray-900"
          }`}
        >
          📊 Overview
        </button>
        <button
          onClick={() => setActiveTab("tags")}
          className={`flex-1 py-2 px-4 text-sm font-medium rounded-md transition-colors ${
            activeTab === "tags"
              ? "bg-white text-blue-600 shadow-sm"
              : "text-gray-600 hover:text-gray-900"
          }`}
        >
          🏷️ Manage Tags
        </button>
        <button
          onClick={() => setActiveTab("activities")}
          className={`flex-1 py-2 px-4 text-sm font-medium rounded-md transition-colors ${
            activeTab === "activities"
              ? "bg-white text-blue-600 shadow-sm"
              : "text-gray-600 hover:text-gray-900"
          }`}
        >
          🎯 Tag Activities
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Radar Chart */}
          <Card>
            <CardHeader>
              <CardTitle>Life Areas Radar</CardTitle>
            </CardHeader>
            <CardContent>
              <RPGStatsChart
                stats={rpgBalance.current}
                suggestedStats={rpgBalance.suggested}
                activities={activities}
                dailyActivities={dailyActivities}
                rpgTags={rpgTags}
                size={350}
              />
            </CardContent>
          </Card>

          {/* Today's Task Summary */}
          <Card>
            <CardHeader>
              <CardTitle>Today's Overview</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {/* Quick stats */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="text-center p-3 bg-blue-50 rounded-lg">
                    <div className="text-2xl font-bold text-blue-600">
                      {dailyActivities.length}
                    </div>
                    <div className="text-sm text-blue-700">Planned Today</div>
                  </div>
                  <div className="text-center p-3 bg-green-50 rounded-lg">
                    <div className="text-2xl font-bold text-green-600">
                      {
                        dailyActivities.filter((a) => a.status === "completed")
                          .length
                      }
                    </div>
                    <div className="text-sm text-green-700">Completed</div>
                  </div>
                </div>

                {/* Progress by tag */}
                <div className="space-y-3">
                  <h4 className="font-medium text-gray-900">
                    Today's Progress by Area
                  </h4>
                  {rpgBalance.current.map((stat) => {
                    const todayMinutes = dailyActivities
                      .filter((a) => a.tags?.includes(stat.tagId))
                      .reduce((sum, a) => sum + (a.timeSpent || 0), 0);
                    const plannedMinutes = dailyActivities
                      .filter((a) => a.tags?.includes(stat.tagId))
                      .reduce((sum, a) => sum + a.duration, 0);
                    const completionRate =
                      plannedMinutes > 0
                        ? (todayMinutes / plannedMinutes) * 100
                        : 0;

                    return (
                      <div
                        key={stat.tagId}
                        className="flex items-center justify-between p-2 bg-gray-50 rounded"
                      >
                        <div className="flex items-center space-x-2">
                          <div
                            className="w-3 h-3 rounded-full"
                            style={{ backgroundColor: stat.color }}
                          ></div>
                          <span className="text-sm font-medium">
                            {stat.tagName}
                          </span>
                        </div>
                        <div className="text-right">
                          <div className="text-sm font-medium">
                            {Math.round(todayMinutes)}m / {plannedMinutes}m
                          </div>
                          <div className="text-xs text-gray-500">
                            {Math.round(completionRate)}% complete
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Active activity indicator */}
                {dailyActivities.find((a) => a.status === "active") && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
                    <div className="flex items-center space-x-2">
                      <div className="w-2 h-2 bg-amber-500 rounded-full animate-pulse"></div>
                      <span className="text-sm font-medium text-amber-800">
                        Currently active:{" "}
                        {
                          dailyActivities.find((a) => a.status === "active")
                            ?.name
                        }
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === "tags" && (
        <div className="space-y-6">
          {/* Add New Tag */}
          <Card>
            <CardHeader>
              <CardTitle>Add New Life Area Tag</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {/* Tag Type Toggle */}
                <div className="flex items-center space-x-4">
                  <label className="flex items-center space-x-2">
                    <input
                      type="radio"
                      checked={!isAddingSubCategory}
                      onChange={() => setIsAddingSubCategory(false)}
                      className="form-radio"
                    />
                    <span>Main Category</span>
                  </label>
                  <label className="flex items-center space-x-2">
                    <input
                      type="radio"
                      checked={isAddingSubCategory}
                      onChange={() => setIsAddingSubCategory(true)}
                      className="form-radio"
                    />
                    <span>Sub-category</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                  <Input
                    placeholder="Tag name (e.g., Fitness)"
                    value={newTagName}
                    onChange={(e) => setNewTagName(e.target.value)}
                  />

                  {/* Parent selection for sub-categories */}
                  {isAddingSubCategory && (
                    <select
                      value={selectedParentTag}
                      onChange={(e) => setSelectedParentTag(e.target.value)}
                      className="h-10 px-3 rounded border border-gray-300"
                    >
                      <option value="">Select Parent Category</option>
                      {mainCategories.map((tag) => (
                        <option key={tag.id} value={tag.id}>
                          {tag.name}
                        </option>
                      ))}
                    </select>
                  )}

                  {/* Color picker (disabled for sub-categories) */}
                  <input
                    type="color"
                    value={
                      isAddingSubCategory && selectedParentTag
                        ? rpgTags.find((t) => t.id === selectedParentTag)
                            ?.color || newTagColor
                        : newTagColor
                    }
                    onChange={(e) => setNewTagColor(e.target.value)}
                    disabled={isAddingSubCategory}
                    className="h-10 w-full rounded border border-gray-300 cursor-pointer disabled:opacity-50"
                  />

                  <Input
                    placeholder="Description (optional)"
                    value={newTagDescription}
                    onChange={(e) => setNewTagDescription(e.target.value)}
                  />

                  <Button
                    onClick={handleAddTag}
                    disabled={
                      !newTagName.trim() ||
                      (isAddingSubCategory && !selectedParentTag)
                    }
                  >
                    Add {isAddingSubCategory ? "Sub-category" : "Tag"}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Existing Tags with Tree Structure */}
          <Card>
            <CardHeader>
              <CardTitle>Life Area Tags & Overall Progress</CardTitle>
              <p className="text-sm text-gray-600">
                Overall progress tracks lifetime achievement in each area
              </p>
            </CardHeader>
            <CardContent>
              <div className="space-y-6">
                {organizedTags.map(({ parent, subCategories }) => (
                  <div
                    key={parent.id}
                    className="p-4 border rounded-lg bg-gray-50"
                  >
                    {/* Parent Category */}
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center space-x-3">
                        <div
                          className="w-6 h-6 rounded-full border-2 border-white shadow-sm"
                          style={{ backgroundColor: parent.color }}
                        ></div>
                        <div>
                          <span className="font-bold text-lg">
                            {parent.name}
                          </span>
                          {parent.description && (
                            <p className="text-sm text-gray-600">
                              {parent.description}
                            </p>
                          )}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => onRemoveTag(parent.id)}
                      >
                        <Icon name="trash2" className="h-3 w-3" />
                      </Button>
                    </div>

                    {/* Overall Progress Bar */}
                    <div className="mb-4 space-y-2">
                      <div className="flex justify-between items-center">
                        <span className="text-sm font-medium">
                          Overall Progress
                        </span>
                        <span className="text-sm text-gray-600">
                          {parent.overallProgress || 0}% •{" "}
                          {Math.floor((parent.totalLifetimeMinutes || 0) / 60)}h
                          total
                        </span>
                      </div>
                      <div className="w-full bg-gray-200 rounded-full h-3">
                        <div
                          className="h-3 rounded-full transition-all duration-300"
                          style={{
                            width: `${parent.overallProgress || 0}%`,
                            backgroundColor: parent.color,
                            opacity: 0.8,
                          }}
                        />
                      </div>
                    </div>

                    {/* Sub-categories */}
                    {subCategories.length > 0 && (
                      <div className="space-y-3">
                        <h4 className="text-sm font-medium text-gray-700 border-b pb-1">
                          Sub-categories
                        </h4>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 ml-4">
                          {subCategories.map((subCategory) => (
                            <div
                              key={subCategory.id}
                              className="flex items-center justify-between p-3 bg-white rounded border border-gray-200"
                            >
                              <div className="flex items-center space-x-2">
                                <div className="flex items-center space-x-1">
                                  <div className="w-2 h-8 border-l-2 border-b-2 border-gray-300 rounded-bl"></div>
                                  <div
                                    className="w-4 h-4 rounded-full border border-gray-300"
                                    style={{
                                      backgroundColor: parent.color,
                                      filter: "brightness(0.9)",
                                    }}
                                  ></div>
                                </div>
                                <div>
                                  <span className="font-medium text-sm">
                                    {subCategory.name}
                                  </span>
                                  {subCategory.description && (
                                    <p className="text-xs text-gray-500">
                                      {subCategory.description}
                                    </p>
                                  )}
                                  <div className="text-xs text-gray-600">
                                    Progress: {subCategory.overallProgress || 0}
                                    % •{" "}
                                    {Math.floor(
                                      (subCategory.totalLifetimeMinutes || 0) /
                                        60,
                                    )}
                                    h
                                  </div>
                                </div>
                              </div>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => onRemoveTag(subCategory.id)}
                              >
                                <Icon name="trash2" className="h-3 w-3" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === "activities" && (
        <div className="space-y-6">
          {/* Session Activities */}
          <Card>
            <CardHeader>
              <CardTitle>Session Activities</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {activities.map((activity) => (
                  <ActivityTagManager
                    key={activity.id}
                    activity={activity}
                    rpgTags={rpgTags}
                    onAddTag={(tagId) =>
                      onAddTagToActivity(activity.id, tagId, false)
                    }
                    onRemoveTag={(tagId) =>
                      onRemoveTagFromActivity(activity.id, tagId, false)
                    }
                  />
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Daily Activities */}
          <Card>
            <CardHeader>
              <CardTitle>Daily Activities</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {dailyActivities.map((activity) => (
                  <ActivityTagManager
                    key={activity.id}
                    activity={activity}
                    rpgTags={rpgTags}
                    onAddTag={(tagId) =>
                      onAddTagToActivity(activity.id, tagId, true)
                    }
                    onRemoveTag={(tagId) =>
                      onRemoveTagFromActivity(activity.id, tagId, true)
                    }
                  />
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
};

// Add Activity Dropdown Component
const AddActivityDropdown = ({
  template,
  onAddToSession,
  onAddToDaily,
  onAddToBoth,
}) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="relative">
      <Button
        size="sm"
        variant="outline"
        onClick={() => setIsOpen(!isOpen)}
        className="flex-1 h-8 text-xs sm:text-sm"
      >
        <Icon name="plus" className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2" />
        Add Activity
        <Icon name="arrowUpDown" className="h-3 w-3 ml-1" />
      </Button>

      {isOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-10"
            onClick={() => setIsOpen(false)}
          />

          {/* Dropdown Menu */}
          <div className="absolute right-0 top-full mt-1 w-56 bg-white border border-gray-200 rounded-lg shadow-lg z-20">
            <div className="p-2 space-y-1">
              <button
                onClick={() => {
                  onAddToSession(template);
                  setIsOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 rounded-md flex items-center gap-2"
              >
                <div className="w-2 h-2 bg-blue-500 rounded-full"></div>
                <span>Session Only</span>
                <span className="ml-auto text-xs text-gray-500">
                  Timer focus
                </span>
              </button>

              <button
                onClick={() => {
                  onAddToDaily(template);
                  setIsOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-sm hover:bg-green-50 rounded-md flex items-center gap-2"
              >
                <div className="w-2 h-2 bg-green-500 rounded-full"></div>
                <span>Daily Only</span>
                <span className="ml-auto text-xs text-gray-500">Schedule</span>
              </button>

              <button
                onClick={() => {
                  onAddToBoth(template);
                  setIsOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-sm hover:bg-purple-50 rounded-md flex items-center gap-2"
              >
                <div className="w-2 h-2 bg-purple-500 rounded-full"></div>
                <span>Both (Shared)</span>
                <span className="ml-auto text-xs text-gray-500">
                  Sync progress
                </span>
              </button>
            </div>

            <div className="border-t border-gray-100 p-2">
              <div className="text-xs text-gray-500 px-3 py-1">
                💡 Shared activities sync progress between session timer and
                daily schedule
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
const ActivityTagManager = ({ activity, rpgTags, onAddTag, onRemoveTag }) => {
  const [showTagDropdown, setShowTagDropdown] = useState(false);

  const assignedTags = activity.tags || [];
  const availableTags = rpgTags.filter((tag) => !assignedTags.includes(tag.id));

  return (
    <div className="p-4 border rounded-lg">
      <div className="flex items-center justify-between mb-3">
        <span className="font-medium">{activity.name}</span>
        <div className="text-sm text-gray-500">
          {activity.duration || activity.timeSpent || 0}m
        </div>
      </div>

      {/* Assigned Tags */}
      <div className="flex flex-wrap gap-2 mb-3">
        {assignedTags.map((tagId) => {
          const tag = rpgTags.find((t) => t.id === tagId);
          if (!tag) return null;

          return (
            <div
              key={tagId}
              className="flex items-center space-x-1 px-2 py-1 rounded-full text-sm"
              style={{ backgroundColor: tag.color, color: "white" }}
            >
              <span>{tag.name}</span>
              <button
                onClick={() => onRemoveTag(tagId)}
                className="hover:bg-black hover:bg-opacity-20 rounded-full p-0.5"
              >
                <Icon name="x" className="h-3 w-3" />
              </button>
            </div>
          );
        })}

        {assignedTags.length === 0 && (
          <span className="text-sm text-gray-500 italic">No tags assigned</span>
        )}
      </div>

      {/* Add Tag Dropdown */}
      <div className="relative">
        <Button
          size="sm"
          variant="outline"
          onClick={() => setShowTagDropdown(!showTagDropdown)}
          disabled={availableTags.length === 0}
        >
          + Add Tag
        </Button>

        {showTagDropdown && availableTags.length > 0 && (
          <div className="absolute top-full left-0 mt-1 bg-white border rounded-lg shadow-lg z-10 min-w-48">
            {availableTags.map((tag) => (
              <button
                key={tag.id}
                onClick={() => {
                  onAddTag(tag.id);
                  setShowTagDropdown(false);
                }}
                className="w-full flex items-center space-x-2 px-3 py-2 hover:bg-gray-50 text-left"
              >
                <div
                  className="w-3 h-3 rounded-full"
                  style={{ backgroundColor: tag.color }}
                ></div>
                <span>{tag.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const Separator = ({ className = "" }) => (
  <hr className={`-mx-6 border-slate-200 ${className}`} />
);

const Badge = ({ variant = "default", className = "", children }) => {
  const variantClasses = {
    default: "border-transparent bg-slate-900 text-slate-50",
    secondary: "border-transparent bg-slate-100 text-slate-900",
    destructive: "border-transparent bg-red-500 text-slate-50",
  };
  return (
    <div
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 ${variantClasses[variant]} ${className}`}
    >
      {children}
    </div>
  );
};

const VisualProgress = ({
  activities,
  style,
  className,
  overallProgress,
  currentActivityColor,
  totalSessionMinutes = 0,
  currentActivityIndex,
  showDrainOverlay = false,
  flowmodoroOverlaySeconds = 0,
  flowmodoroOverlayColor = "#8b5cf6",
  // New Flowmodoro pseudo-activity support
  showFlowmodoroActivity = false,
  flowmodoroActivityCapSeconds = 0,
  flowmodoroActivityAvailableSeconds = 0,
  flowmodoroActivityColor = "#8b5cf6",
  flowmodoroActivityIcon = "🌟",
}) => {
  // Display helper: show one decimal place (0.1 granularity) without altering underlying logic
  const formatOneDecimal = (n: number) => {
    if (!Number.isFinite(n)) return "0.0";
    return (Math.round(n * 10) / 10).toFixed(1); // keep single decimal
  };
  // Persist last-shown fill per activity so non-selected segments don't stall to 0 during overtime
  const lastFillShownRef = useRef<Record<string, number>>({});
  // Calculate total time considering both allocated and added activities
  const totalSessionSeconds = totalSessionMinutes * 60;
  const progressEntries = buildProgressEntries(activities, totalSessionSeconds);
  const totalTime = progressEntries.reduce(
    (sum, entry) => sum + entry.plannedSeconds,
    0,
  );
  const perActivityElapsed = progressEntries.map(
    (entry) => entry.elapsedSeconds,
  );
  const totalElapsed = perActivityElapsed.reduce((s, v) => s + v, 0);
  // Only treat count-up activities as triggering fallback once they have produced elapsed time
  const hasAnyCountUp = activities.some((a) => a.countUp);
  const anyCountUpWithElapsed = activities.some(
    (a, idx) => a.countUp && perActivityElapsed[idx] > 0,
  );

  // If no planned time exists but there is elapsed time (e.g., count-up), fall back to elapsed-based rendering
  if (totalTime === 0) {
    if (totalElapsed > 0) {
      return (
        <div
          className={`relative h-4 w-full overflow-hidden rounded-full flex bg-slate-200 ${className}`}
        >
          {activities.map((activity, idx) => {
            const widthPercentage =
              totalElapsed > 0
                ? (perActivityElapsed[idx] / totalElapsed) * 100
                : 0;
            if (!widthPercentage || widthPercentage <= 0) return null;
            return (
              <div
                key={activity.id}
                style={{
                  width: `${widthPercentage}%`,
                  backgroundColor: activity.color,
                }}
                className="h-full"
              />
            );
          })}
        </div>
      );
    }
    return (
      <div
        className={`relative h-4 w-full overflow-hidden rounded-full bg-slate-100 ${className}`}
      />
    );
  }

  let augmentedActivities = activities;
  // Optional aggregation (tags) – detect synthetic marker on first activity
  if (activities.length && (activities as any)[0].__aggregateMode === "tag") {
    try {
      const totalSessionSecondsAgg = totalSessionSeconds || 1;
      const tagMap: Record<
        string,
        { planned: number; elapsed: number; color: string; name: string }
      > = {};
      activities.forEach((a) => {
        const tagIds: string[] =
          a.tags && a.tags.length ? a.tags : ["__untagged"];
        let planned = 0;
        if (a.percentage && a.percentage > 0)
          planned = (a.percentage / 100) * totalSessionSecondsAgg;
        else if (a.duration && a.duration > 0) planned = a.duration * 60;
        const tr = a.timeRemaining;
        let elapsed = 0;
        if (a.countUp) elapsed = Math.max(0, tr || 0);
        else if (typeof tr === "number")
          elapsed =
            tr >= 0
              ? Math.max(0, planned - tr)
              : Math.max(0, planned + Math.abs(tr));
        tagIds.forEach((tid) => {
          if (!tagMap[tid])
            tagMap[tid] = {
              planned: 0,
              elapsed: 0,
              color: a.color || "#64748b",
              name: tid === "__untagged" ? "Untagged" : tid,
            };
          tagMap[tid].planned += planned;
          tagMap[tid].elapsed += elapsed;
        });
      });
      const totalPlannedTags =
        Object.values(tagMap).reduce((s, b) => s + b.planned, 0) || 1;
      const tagActivities = Object.entries(tagMap).map(([tid, b]) => ({
        id: `tag-${tid}`,
        name: b.name,
        color: b.color,
        percentage: (b.planned / totalPlannedTags) * 100,
        duration: b.planned / 60,
        timeRemaining: Math.max(0, b.planned - b.elapsed),
        isCompleted: b.elapsed >= b.planned,
        countUp: false,
        priority: false,
        isLocked: true,
        showOnBar: true,
        completedElapsedSeconds: b.elapsed,
        isAggregatedTag: true,
      }));
      // Replace activities for visualization only
      augmentedActivities = tagActivities as any;
    } catch (e) {
      console.warn("Tag aggregation failed", e);
    }
  }

  // Optionally append a synthetic Flowmodoro pseudo-activity that reserves planned width
  // This should not alter upstream scheduling so we keep it local to progress visualization
  if (showFlowmodoroActivity && flowmodoroActivityCapSeconds > 0) {
    const capMinutes = flowmodoroActivityCapSeconds / 60;
    const pseudo: any = {
      id: "flowmodoro-pseudo",
      name: "Flow",
      color: flowmodoroActivityColor,
      percentage: 0,
      duration: capMinutes, // treat as fixed-duration allocation
      timeRemaining: Math.max(
        0,
        flowmodoroActivityCapSeconds - flowmodoroActivityAvailableSeconds,
      ),
      isCompleted: false,
      countUp: false,
      priority: false,
      isLocked: true,
      showOnBar: true,
      isFlowmodoroPseudo: true,
      completedElapsedSeconds: 0,
    };
    augmentedActivities = [...activities, pseudo];
  }

  if (style === "segmented") {
    // Build planned seconds per activity based on percentage or fixed duration
    // Planned seconds per activity (completed count-up keeps its preserved elapsed for width)
    const plannedSeconds = augmentedActivities.map((act) => {
      // Use originalPlannedSeconds snapshot if present to stabilize proportional visualization
      if (
        typeof act.originalPlannedSeconds === "number" &&
        act.originalPlannedSeconds > 0
      ) {
        return act.originalPlannedSeconds;
      }
      if (act.isCompleted) {
        return Math.max(0, act.completedElapsedSeconds || 0);
      }
      if (act.percentage && act.percentage > 0)
        return (act.percentage / 100) * totalSessionSeconds;
      if (act.duration && act.duration > 0) return act.duration * 60;
      return 0;
    });
    const totalPlannedRaw = plannedSeconds.reduce((s, v) => s + v, 0);
    // Fallback only when: no planned time OR at least one count-up has contributed elapsed time
    // Fallback only when there is no planned time at all OR a count-up has actually accrued elapsed time.
    // This prevents an immediate switch to elapsed distribution when a fresh count-up (0 elapsed) is present.
    const useElapsedFallback =
      totalPlannedRaw <= 0 || (anyCountUpWithElapsed && totalElapsed > 0);

    // Fallback: if there's no meaningful planned time (or count-up active with elapsed), show elapsed-based distribution
    if (useElapsedFallback) {
      if (totalElapsed <= 0) {
        return (
          <div
            className={`relative h-4 w-full overflow-hidden rounded-full bg-slate-100 ${className}`}
          />
        );
      }
      return (
        <div
          className={`relative h-4 w-full overflow-hidden rounded-full flex bg-slate-200 ${className}`}
        >
          {augmentedActivities.map((activity, idx) => {
            const widthPercentage =
              (perActivityElapsed[idx] / totalElapsed) * 100;
            if (!widthPercentage || widthPercentage <= 0) return null;
            return (
              <div
                key={activity.id}
                style={{
                  width: `${widthPercentage}%`,
                  backgroundColor: activity.color,
                }}
                className="h-full"
              />
            );
          })}
        </div>
      );
    }

    const totalPlanned = totalPlannedRaw || 1; // avoid div by 0
    const baseWidths = plannedSeconds.map((sec) => (sec / totalPlanned) * 100);

    // Find the activity that is actually in overtime (most negative timeRemaining)
    const overtimeIndex = (() => {
      let idx = -1;
      let mostNeg = 0;
      augmentedActivities.forEach((a, i) => {
        const tr = typeof a.timeRemaining === "number" ? a.timeRemaining : 0;
        if (tr < mostNeg) {
          mostNeg = tr;
          idx = i;
        }
      });
      return idx;
    })();

    let redistributedWidths = [...baseWidths];
    if (overtimeIndex !== -1) {
      const overtimeSec = Math.abs(
        activities[overtimeIndex].timeRemaining || 0,
      );
      // Extra width as percentage of total planned time
      let extraPercent = (overtimeSec / totalPlanned) * 100;

      // Subtract this equally from all other non-zero segments without going negative
      let indices = redistributedWidths
        .map((_, i) => i)
        .filter(
          (i) =>
            i !== overtimeIndex &&
            redistributedWidths[i] > 0 &&
            !activities[i].isCompleted &&
            !activities[i].isLocked,
        );

      // If there is no other segment to take from, skip redistribution entirely to avoid visual disappearance
      if (indices.length === 0) {
        extraPercent = 0;
      }

      let remainingToSubtract = extraPercent;
      let actuallySubtracted = 0;
      while (remainingToSubtract > 1e-6 && indices.length > 0) {
        const per = remainingToSubtract / indices.length;
        let roundSub = 0;
        const nextIndices: number[] = [];
        for (const i of indices) {
          // Do not shrink below a small visual threshold so segments never fully vanish
          const MIN_SEGMENT_WIDTH = 0.5; // percent
          const maxRemovable = Math.max(
            0,
            redistributedWidths[i] - MIN_SEGMENT_WIDTH,
          );
          const remove = Math.min(per, maxRemovable);
          redistributedWidths[i] -= remove;
          roundSub += remove;
          if (redistributedWidths[i] - MIN_SEGMENT_WIDTH > 1e-6)
            nextIndices.push(i);
        }
        actuallySubtracted += roundSub;
        remainingToSubtract -= roundSub;
        indices = nextIndices;
        if (roundSub <= 1e-6) break; // nothing left to take
      }
      // Give only what we could subtract to the overtime segment; cap to 100
      redistributedWidths[overtimeIndex] = Math.min(
        100,
        redistributedWidths[overtimeIndex] + actuallySubtracted,
      );
      // Normalize small floating errors to keep total ~100
      const totalWidth = redistributedWidths.reduce((s, v) => s + v, 0);
      if (Math.abs(totalWidth - 100) > 0.01) {
        // Scale all to sum 100, keeping proportions (minor correction only)
        const scale = 100 / totalWidth;
        redistributedWidths = redistributedWidths.map((w) => w * scale);
      }
    }

    // Enforce a minimum visible width for any non-zero planned segment so it cannot disappear visually
    const MIN_SEGMENT_WIDTH_POST = 0.5;
    let needsRescale = false;
    redistributedWidths = redistributedWidths.map((w, idx) => {
      if (plannedSeconds[idx] > 0 && w > 0 && w < MIN_SEGMENT_WIDTH_POST) {
        needsRescale = true;
        return MIN_SEGMENT_WIDTH_POST;
      }
      return w;
    });
    if (needsRescale) {
      const totalAfter = redistributedWidths.reduce((s, v) => s + v, 0) || 1;
      redistributedWidths = redistributedWidths.map(
        (w) => (w / totalAfter) * 100,
      );
    }

    // Flowmodoro overlay segment: take width from all non-starred activities equally and create a purple segment at the end
    let flowOverlayWidthPct = 0;
    if (flowmodoroOverlaySeconds > 0 && totalPlanned > 0) {
      // Compute desired width contribution based on available flow seconds relative to total planned seconds
      let desiredPct = Math.max(
        0,
        (flowmodoroOverlaySeconds / totalPlanned) * 100,
      );
      // Subtract from non-starred, non-completed donors without pushing them below a minimum
      // Identify donors: not priority (star), not completed, width > 0
      let donorIdxs = redistributedWidths
        .map((_, i) => i)
        .filter(
          (i) =>
            !augmentedActivities[i]?.priority &&
            !augmentedActivities[i]?.isCompleted &&
            !augmentedActivities[i]?.isFlowmodoroPseudo &&
            redistributedWidths[i] > 0,
        );
      let remaining = desiredPct;
      let taken = 0;
      while (remaining > 1e-6 && donorIdxs.length > 0) {
        const per = remaining / donorIdxs.length;
        let round = 0;
        const next: number[] = [];
        for (const i of donorIdxs) {
          const maxRemovable = Math.max(
            0,
            redistributedWidths[i] - MIN_SEGMENT_WIDTH_POST,
          );
          const remove = Math.min(per, maxRemovable);
          if (remove > 0) {
            redistributedWidths[i] -= remove;
            round += remove;
          }
          if (redistributedWidths[i] - MIN_SEGMENT_WIDTH_POST > 1e-6)
            next.push(i);
        }
        taken += round;
        remaining -= round;
        donorIdxs = next;
        if (round <= 1e-6) break;
      }
      flowOverlayWidthPct = Math.max(0, taken);
    }

    // Build base segmented bar with planned allocation + fill
    const baseBar = (
      <div
        className={`relative h-4 w-full overflow-hidden rounded-full flex bg-slate-100 ${className}`}
      >
        {augmentedActivities.map((activity, idx) => {
          const segmentWidth = redistributedWidths[idx];
          if (!segmentWidth || segmentWidth <= 0) return null;
          let activityTime = plannedSeconds[idx];
          let fillWidth = 0;
          const inOvertime = overtimeIndex !== -1;
          const isOvertimeSegment = idx === overtimeIndex;
          if (activity.isCompleted) {
            fillWidth = 100;
            lastFillShownRef.current[activity.id] = 1;
          } else if (activityTime > 0) {
            const tr = activity.timeRemaining;
            let elapsed = 0;
            if (typeof tr === "number") {
              elapsed =
                tr >= 0 ? activityTime - tr : activityTime + Math.abs(tr);
            }
            const progressWithin = Math.min(
              1,
              Math.max(0, elapsed / activityTime),
            );
            let shown = progressWithin;
            if (inOvertime) {
              if (isOvertimeSegment) {
                // Update selected/overtime segment; others hold last value
                lastFillShownRef.current[activity.id] = progressWithin;
              } else {
                const held = lastFillShownRef.current[activity.id];
                if (typeof held !== "number") {
                  lastFillShownRef.current[activity.id] = progressWithin;
                  shown = progressWithin;
                } else {
                  shown = held;
                }
              }
            } else {
              // Keep last shown synced when not in overtime
              lastFillShownRef.current[activity.id] = progressWithin;
            }
            fillWidth = Math.min(100, Math.max(0, shown * 100));
          }
          const isFlowPseudo = activity.id === "flowmodoro-pseudo";
          if (isFlowPseudo) {
            // Fill is based on (cap - timeRemaining)
            const cap = activityTime || 1;
            let earned =
              cap -
              (typeof activity.timeRemaining === "number"
                ? activity.timeRemaining
                : 0);
            earned = Math.min(cap, Math.max(0, earned));
            fillWidth = (earned / cap) * 100;
          }
          return (
            <div
              key={activity.id}
              style={{ width: `${segmentWidth}%` }}
              className="h-full relative last:border-r-0"
            >
              {/* During overtime, make the overtime segment background fully colorful while others stay dimmed */}
              <div
                className="h-full"
                style={{
                  opacity: inOvertime
                    ? isOvertimeSegment
                      ? 0.95
                      : 0.25
                    : 0.35,
                  backgroundColor: activity.color,
                }}
              />
              <div
                style={{
                  width: `${Math.max(0, fillWidth)}%`,
                  backgroundColor: activity.color,
                }}
                className="h-full absolute top-0 left-0"
              />
              {activity.isRewardRest &&
                Number(activity.sessionRewardConsumedSeconds || 0) > 0 &&
                activityTime > 0 && (
                  <div
                    className="absolute inset-y-0 left-0"
                    style={{
                      width: `${Math.min(
                        100,
                        (Number(activity.sessionRewardConsumedSeconds || 0) /
                          activityTime) *
                          100,
                      )}%`,
                      backgroundImage:
                        "repeating-linear-gradient(45deg, rgba(255,255,255,.72) 0, rgba(255,255,255,.72) 3px, rgba(76,29,149,.28) 3px, rgba(76,29,149,.28) 6px)",
                    }}
                    title={`Reward Rest used: ${formatTime(
                      Number(activity.sessionRewardConsumedSeconds || 0),
                    )}`}
                  />
                )}
              {isFlowPseudo && (
                <div className="absolute inset-0 flex items-center justify-center text-[10px] text-white/90 pointer-events-none select-none">
                  {flowmodoroActivityIcon}
                </div>
              )}
              {isFlowPseudo &&
                typeof activity.timeRemaining === "number" &&
                activityTime > 0 &&
                (() => {
                  const usedSeconds = activityTime - activity.timeRemaining; // earned
                  const usedRatio = Math.min(
                    1,
                    Math.max(0, usedSeconds / activityTime),
                  );
                  return usedRatio > 0 ? (
                    <div className="absolute inset-0 pointer-events-none">
                      <div
                        className="h-full"
                        style={{
                          width: `${usedRatio * 100}%`,
                          backgroundImage:
                            "repeating-linear-gradient(45deg, rgba(255,255,255,0.35) 0, rgba(255,255,255,0.35) 4px, transparent 4px, transparent 8px)",
                          mixBlendMode: "overlay",
                        }}
                        title={`Flow used: ${Math.round(usedSeconds / 60)}m`}
                      ></div>
                    </div>
                  ) : null;
                })()}
            </div>
          );
        })}
        {flowOverlayWidthPct > 0 && (
          <div
            key="flowmodoro-overlay"
            style={{
              width: `${flowOverlayWidthPct}%`,
              backgroundColor: flowmodoroOverlayColor,
            }}
            className="h-full relative"
            title="Flowmodoro"
          >
            <div className="absolute inset-0 flex items-center justify-center text-[10px] text-white/90">
              🌟
            </div>
          </div>
        )}
      </div>
    );

    if (!showDrainOverlay) return baseBar;

    // Drain overlay: separate thin bar showing elapsed distribution across all activities (count-up + overtime inclusive)
    const overlayHeight = 3; // px
    const totalElapsedAll = perActivityElapsed.reduce((s, v) => s + v, 0);
    const overlay = (
      <div
        className="relative w-full mt-1 rounded-full overflow-hidden bg-slate-200"
        style={{ height: overlayHeight }}
      >
        {augmentedActivities.map((activity, idx) => {
          const elapsed = perActivityElapsed[idx];
          if (!elapsed || elapsed <= 0 || totalElapsedAll <= 0) return null;
          const w = (elapsed / totalElapsedAll) * 100;
          return (
            <div
              key={activity.id}
              style={{ width: `${w}%`, backgroundColor: activity.color }}
              className="h-full"
            />
          );
        })}
      </div>
    );
    return (
      <div className="flex flex-col">
        {baseBar}
        {overlay}
      </div>
    );
  }

  if (style === "dynamicColor") {
    // Fallback to previous behavior if nothing has elapsed yet
    if (totalElapsed <= 0) {
      return (
        <div
          className={`relative h-4 w-full overflow-hidden rounded-full flex bg-slate-200 ${className}`}
        ></div>
      );
    }

    return (
      <div
        className={`relative h-4 w-full overflow-hidden rounded-full flex bg-slate-200 ${className}`}
      >
        {activities.map((activity, idx) => {
          const widthPercentage =
            (perActivityElapsed[idx] / totalElapsed) * 100;
          if (!widthPercentage || widthPercentage <= 0) return null;
          return (
            <div
              key={activity.id}
              style={{
                width: `${widthPercentage}%`,
                backgroundColor: activity.color,
              }}
              className="h-full"
            />
          );
        })}
      </div>
    );
  }

  // Default style
  return (
    <div
      className={`relative h-4 w-full overflow-hidden rounded-full bg-slate-100 ${className}`}
    >
      <div
        className="h-full transition-all"
        style={{ width: `${overallProgress}%`, backgroundColor: "#0f172a" }}
      />
    </div>
  );
};

const CircularProgress = ({
  activities,
  style,
  totalProgress,
  activityProgress,
  activityColor,
  totalSessionMinutes = 0,
  currentActivityIndex,
  showAllocationRing = false,
  flowmodoroOverlaySeconds = 0,
  flowmodoroOverlayColor = "#8b5cf6",
  settings,
}) => {
  // Optional aggregation (tags) for circular view
  let workingActivities = activities;
  try {
    if (settings?.progressAggregationMode === "tag" && activities?.length) {
      const totalSessionSecondsAgg = (totalSessionMinutes || 0) * 60 || 1;
      const tagMap: Record<
        string,
        { planned: number; elapsed: number; color: string; name: string }
      > = {};
      activities.forEach((a) => {
        const tagIds: string[] =
          a.tags && a.tags.length ? a.tags : ["__untagged"];
        let planned = 0;
        if (a.percentage && a.percentage > 0)
          planned = (a.percentage / 100) * totalSessionSecondsAgg;
        else if (a.duration && a.duration > 0) planned = a.duration * 60;
        const tr = a.timeRemaining;
        let elapsed = 0;
        if (a.countUp) elapsed = Math.max(0, tr || 0);
        else if (typeof tr === "number")
          elapsed =
            tr >= 0
              ? Math.max(0, planned - tr)
              : Math.max(0, planned + Math.abs(tr));
        tagIds.forEach((tid) => {
          if (!tagMap[tid])
            tagMap[tid] = {
              planned: 0,
              elapsed: 0,
              color: a.color || "#64748b",
              name: tid === "__untagged" ? "Untagged" : tid,
            };
          tagMap[tid].planned += planned;
          tagMap[tid].elapsed += elapsed;
        });
      });
      const totalPlannedTags =
        Object.values(tagMap).reduce((s, b) => s + b.planned, 0) || 1;
      workingActivities = Object.entries(tagMap).map(([tid, b]) => ({
        id: `tag-${tid}`,
        name: b.name,
        color: b.color,
        percentage: (b.planned / totalPlannedTags) * 100,
        duration: b.planned / 60,
        timeRemaining: Math.max(0, b.planned - b.elapsed),
        isCompleted: b.elapsed >= b.planned,
        countUp: false,
        priority: false,
        isLocked: true,
        showOnBar: true,
        completedElapsedSeconds: b.elapsed,
        isAggregatedTag: true,
      }));
    }
  } catch (e) {
    console.warn("Circular tag aggregation failed", e);
  }
  const size = 200;
  const strokeWidth = 12;
  const center = size / 2;
  const radius = center - strokeWidth; // base radius for segment arcs
  const activityRadius = radius - strokeWidth - 8; // inner active ring
  const circumference = 2 * Math.PI * radius;
  const activityCircumference = 2 * Math.PI * activityRadius;
  const lastShownRef = useRef<Record<string, number>>({});
  // Allocation ring (disabled visually now)
  const allocationStrokeWidth = 4;
  const allocationRadius = radius + strokeWidth / 2 + 2;
  const allocationCircumference = 2 * Math.PI * allocationRadius;
  // Transparent overall progress indicator (outer), slightly wider than segments and moved outward
  const overallStrokeWidth = strokeWidth + 6; // a little wider than segment stroke
  // Place so its INNER edge lines up with inner edge of colored segment arcs (which sit at radius)
  // Segment arcs use 'radius' as center to outer edge: outerEdge = radius + strokeWidth/2, innerEdge = radius - strokeWidth/2
  // We want: overallInnerEdge = coloredInnerEdge => overallRadius - overallStrokeWidth/2 = radius - strokeWidth/2
  const overallRadius = radius - strokeWidth / 2 + overallStrokeWidth / 2;
  const overallCircumference = 2 * Math.PI * overallRadius;
  const formatOneDecimal = (n: number) => {
    if (!Number.isFinite(n)) return "0.0";
    return (Math.round(n * 10) / 10).toFixed(1);
  };

  // Calculate total time considering both allocated and added activities
  const totalSessionSeconds = totalSessionMinutes * 60;
  const circularEntries = buildProgressEntries(
    workingActivities,
    totalSessionSeconds,
  );
  const totalTime = circularEntries.reduce(
    (sum, entry) => sum + entry.plannedSeconds,
    0,
  );

  const activityOffset =
    activityCircumference - (activityProgress / 100) * activityCircumference;

  // --- Divider lines for segmented style ---
  const renderSegmentDividers = () => {
    // Remove divider lines for cleaner visual appearance
    return null;
  };

  const renderOuterRing = () => {
    // Linear and circular views share the same count-up/completion/overtime model.
    const perElapsedForFallback = circularEntries.map(
      (entry) => entry.elapsedSeconds,
    );
    const totalElapsedForFallback = perElapsedForFallback.reduce(
      (s, v) => s + v,
      0,
    );
    if (totalTime === 0) {
      if (totalElapsedForFallback <= 0) return null;
      let cumulativeRotation = -90;
      return workingActivities.map((activity, idx) => {
        const share = perElapsedForFallback[idx] / totalElapsedForFallback;
        if (!share || share <= 0) return null;
        const angle = share * 360;
        const arcLength = (angle / 360) * circumference;
        const rotation = cumulativeRotation;
        cumulativeRotation += angle;
        return (
          <circle
            key={`progress-fallback-${activity.id}`}
            stroke={activity.color}
            fill="transparent"
            strokeWidth={strokeWidth}
            strokeDasharray={`${arcLength} ${circumference}`}
            r={radius}
            cx={center}
            cy={center}
            transform={`rotate(${rotation} ${center} ${center})`}
            strokeLinecap="butt"
          />
        );
      });
    }

    if (style === "dynamicColor") {
      const perElapsed = circularEntries.map((entry) => entry.elapsedSeconds);
      const totalElapsed = perElapsed.reduce((s, v) => s + v, 0);
      if (totalElapsed <= 0) return null;

      let cumulativeRotation = -90;
      return workingActivities.map((activity, idx) => {
        const share = perElapsed[idx] / totalElapsed;
        if (!share || share <= 0) return null;
        const angle = share * 360;
        const arcLength = (angle / 360) * circumference;
        const rotation = cumulativeRotation;
        cumulativeRotation += angle;
        return (
          <circle
            key={`progress-${activity.id}`}
            stroke={activity.color}
            fill="transparent"
            strokeWidth={strokeWidth}
            strokeDasharray={`${arcLength} ${circumference}`}
            r={radius}
            cx={center}
            cy={center}
            transform={`rotate(${rotation} ${center} ${center})`}
            strokeLinecap="butt"
          />
        );
      });
    }

    if (style === "segmented") {
      // Planned seconds per activity
      const plannedSeconds = workingActivities.map((a) => {
        if (a.isCompleted) {
          return Math.max(0, a.completedElapsedSeconds || 0);
        }
        if (a.percentage && a.percentage > 0)
          return (a.percentage / 100) * totalSessionSeconds;
        if (a.duration && a.duration > 0) return a.duration * 60;
        return 0;
      });
      const totalPlannedRaw = plannedSeconds.reduce((s, v) => s + v, 0);

      // If we lack planned time but do have elapsed (or count-ups are present), use the dynamic/elapsed distribution
      const hasAnyCountUp = activities.some((a) => a.countUp);
      const anyCountUpWithElapsed = activities.some(
        (a, idx) => a.countUp && perElapsedForFallback[idx] > 0,
      );
      // Only fallback to elapsed distribution if no planned time OR a count-up has produced elapsed time already.
      if (
        totalPlannedRaw <= 0 ||
        (anyCountUpWithElapsed && totalElapsedForFallback > 0)
      ) {
        if (totalElapsedForFallback <= 0) return null;
        let cumulativeRotation = -90;
        return workingActivities.map((activity, idx) => {
          const share = perElapsedForFallback[idx] / totalElapsedForFallback;
          if (!share || share <= 0) return null;
          const angle = share * 360;
          const arcLength = (angle / 360) * circumference;
          const rotation = cumulativeRotation;
          cumulativeRotation += angle;
          return (
            <circle
              key={`progress-elapsed-${activity.id}`}
              stroke={activity.color}
              fill="transparent"
              strokeWidth={strokeWidth}
              strokeDasharray={`${arcLength} ${circumference}`}
              r={radius}
              cx={center}
              cy={center}
              transform={`rotate(${rotation} ${center} ${center})`}
              strokeLinecap="butt"
            />
          );
        });
      }

      const totalPlanned = totalPlannedRaw || 1;
      // Base angles by plan
      let angles = plannedSeconds.map((sec) => (sec / totalPlanned) * 360);

      // Overtime: find the activity truly in overtime (most negative timeRemaining)
      const overtimeIndex = (() => {
        let idx = -1;
        let mostNeg = 0;
        activities.forEach((a, i) => {
          const tr = typeof a.timeRemaining === "number" ? a.timeRemaining : 0;
          if (tr < mostNeg) {
            mostNeg = tr;
            idx = i;
          }
        });
        return idx;
      })();
      if (overtimeIndex !== -1) {
        const overtimeSec = Math.abs(
          activities[overtimeIndex].timeRemaining || 0,
        );
        let extraAngle = (overtimeSec / totalPlanned) * 360;
        // Subtract evenly from others without going below 0
        let idxs = angles
          .map((_, i) => i)
          .filter(
            (i) =>
              i !== overtimeIndex &&
              angles[i] > 0 &&
              !activities[i].isCompleted,
          );
        let remaining = extraAngle;
        let taken = 0;
        while (remaining > 1e-6 && idxs.length > 0) {
          const per = remaining / idxs.length;
          let round = 0;
          const next: number[] = [];
          for (const i of idxs) {
            const remove = Math.min(per, angles[i]);
            angles[i] -= remove;
            round += remove;
            if (angles[i] > 1e-6) next.push(i);
          }
          taken += round;
          remaining -= round;
          idxs = next;
          if (round <= 1e-6) break;
        }
        angles[overtimeIndex] = Math.min(360, angles[overtimeIndex] + taken);
        // Normalize to sum ~360
        const sumAngles = angles.reduce((s, v) => s + v, 0);
        if (Math.abs(sumAngles - 360) > 0.01) {
          const scale = 360 / sumAngles;
          angles = angles.map((a) => a * scale);
        }
      }

      let cumulativeRotation = -90;
      // Minimal visual angle to avoid disappearing very small segments (about 0.5 degrees)
      const MIN_DEG = 0.5;

      return activities.map((activity, idx) => {
        let segmentAngle = angles[idx];
        if (!segmentAngle || segmentAngle <= 0) return null;
        if (segmentAngle < MIN_DEG) segmentAngle = MIN_DEG;
        const segmentArcLength = (segmentAngle / 360) * circumference;

        // Fill overlay rules with persistence:
        // - During overtime: only the SELECTED segment continues updating; others keep their last shown progress (do not backfill).
        // - When not in overtime: all segments show and update their own progress.
        const planned = plannedSeconds[idx];
        let fillAngle = 0;
        const inOvertime = overtimeIndex !== -1;
        const isSelected = idx === currentActivityIndex;
        if (planned > 0) {
          const tr = activity.timeRemaining;
          let elapsed = 0;
          if (typeof tr === "number") {
            elapsed = tr >= 0 ? planned - tr : planned + Math.abs(tr);
          }
          const progressWithin = Math.min(1, Math.max(0, elapsed / planned));

          let shown = progressWithin;
          if (inOvertime) {
            if (isSelected) {
              // Update selected segment's shown progress
              lastShownRef.current[activity.id] = progressWithin;
            } else {
              // Hold the last shown value for non-selected
              const held = lastShownRef.current[activity.id];
              // If we haven't stored anything yet (just entered overtime), initialize with current
              if (typeof held !== "number") {
                lastShownRef.current[activity.id] = progressWithin;
                shown = progressWithin;
              } else {
                shown = held;
              }
            }
          } else {
            // Not in overtime -> keep last shown synced with actual progress
            lastShownRef.current[activity.id] = progressWithin;
          }
          fillAngle = segmentAngle * shown;
        }
        const fillArcLength = (fillAngle / 360) * circumference;
        const arcForFill = activity.isCompleted
          ? segmentArcLength
          : fillArcLength;
        const shouldStripe =
          activity.isCompleted && settings.segmentShowCompletedStripes;
        const baseDashArray = `${Math.max(0, arcForFill)} ${circumference}`;
        const stripeDash = shouldStripe
          ? Math.max(2, segmentArcLength / 18)
          : 0;
        const stripeDashArray = shouldStripe
          ? `${stripeDash} ${stripeDash}`
          : "";
        const maskId = shouldStripe
          ? `segment-stripe-mask-${idx}-${activity.id}`
          : undefined;
        const sessionRewardConsumedArc = activity.isRewardRest
          ? segmentArcLength *
            Math.min(
              1,
              Math.max(
                0,
                Number(activity.sessionRewardConsumedSeconds || 0) /
                  Math.max(1, planned),
              ),
            )
          : 0;

        const rotation = cumulativeRotation;
        cumulativeRotation += segmentAngle;

        return (
          <g
            key={`segment-${activity.id}`}
            transform={`rotate(${rotation} ${center} ${center})`}
          >
            <circle
              stroke={activity.color}
              fill="transparent"
              strokeWidth={strokeWidth}
              strokeDasharray={`${segmentArcLength} ${circumference}`}
              r={radius}
              cx={center}
              cy={center}
              strokeLinecap="butt"
              opacity={0.24}
            />
            {arcForFill > 0 && (
              <>
                <circle
                  stroke={activity.color}
                  fill="transparent"
                  strokeWidth={strokeWidth}
                  strokeDasharray={baseDashArray}
                  r={radius}
                  cx={center}
                  cy={center}
                  strokeLinecap="butt"
                  opacity={activity.isCompleted ? 0.65 : 0.95}
                  style={{ transition: "opacity 200ms linear" }}
                />
                {shouldStripe && maskId && (
                  <>
                    <mask id={maskId}>
                      <circle
                        stroke="#ffffff"
                        fill="transparent"
                        strokeWidth={strokeWidth}
                        strokeDasharray={`${segmentArcLength} ${circumference}`}
                        r={radius}
                        cx={center}
                        cy={center}
                        strokeLinecap="butt"
                      />
                    </mask>
                    <circle
                      stroke={activity.color}
                      fill="transparent"
                      strokeWidth={strokeWidth}
                      strokeDasharray={stripeDashArray}
                      r={radius}
                      cx={center}
                      cy={center}
                      strokeLinecap="butt"
                      opacity={0.85}
                      mask={`url(#${maskId})`}
                    />
                  </>
                )}
              </>
            )}
            {sessionRewardConsumedArc > 0 && (
              <circle
                stroke="rgba(255,255,255,.9)"
                fill="transparent"
                strokeWidth={strokeWidth - 2}
                strokeDasharray={`3 3 ${Math.max(
                  0,
                  sessionRewardConsumedArc - 6,
                )} ${circumference}`}
                r={radius}
                cx={center}
                cy={center}
                strokeLinecap="butt"
                opacity={0.9}
              />
            )}
            {settings.segmentHighlightStyle !== "none" &&
              idx === currentActivityIndex &&
              !activity.isCompleted &&
              (settings.segmentHighlightStyle === "pulse" ? (
                <circle
                  stroke={activity.color}
                  fill="transparent"
                  strokeWidth={strokeWidth + 4}
                  // Pulse follows actual progress but at least a sliver so user sees current even at 0%
                  strokeDasharray={`${Math.max(fillArcLength, (MIN_DEG / 360) * circumference)} ${circumference}`}
                  r={radius}
                  cx={center}
                  cy={center}
                  strokeLinecap="round"
                  style={{
                    opacity: 0.35,
                    filter: "blur(1px)",
                    animation: "pulseSeg 2s ease-in-out infinite",
                  }}
                />
              ) : (
                // Bracket style: always span full segment regardless of progress; use outer radius but align ends
                <circle
                  stroke={activity.color}
                  fill="transparent"
                  strokeWidth={strokeWidth + 2}
                  strokeDasharray={`${segmentArcLength} ${circumference}`}
                  r={radius}
                  cx={center}
                  cy={center}
                  strokeLinecap="butt"
                  opacity={0.45}
                  style={{ filter: "drop-shadow(0 0 3px rgba(0,0,0,0.25))" }}
                />
              ))}
          </g>
        );
      });
    }

    // Default style
    return (
      <circle
        stroke="#0f172a"
        fill="transparent"
        strokeWidth={strokeWidth}
        strokeDasharray={circumference}
        strokeDashoffset={circumference - (totalProgress / 100) * circumference}
        strokeLinecap="round"
        r={radius}
        cx={center}
        cy={center}
        transform={`rotate(-90 ${center} ${center})`}
      />
    );
  };

  const renderAllocationRing = () => {
    if (!showAllocationRing) return null;
    // Compute planned allocation irrespective of current style (percent or duration based)
    const totalSessionSecondsAlloc = totalSessionMinutes * 60;
    const plannedSeconds = activities.map((a) => {
      if (a.percentage && a.percentage > 0)
        return (a.percentage / 100) * totalSessionSecondsAlloc;
      if (a.duration && a.duration > 0) return a.duration * 60;
      return 0;
    });
    const totalPlanned = plannedSeconds.reduce((s, v) => s + v, 0);
    if (totalPlanned <= 0) return null;
    // Start empty, fill based on overall progress across planned segments in order
    const totalFillAngle = Math.max(
      0,
      Math.min(360, (totalProgress / 100) * 360),
    );
    let remainingAngle = totalFillAngle;
    let cumulativeRotation = -90; // start at top
    return plannedSeconds.map((sec, idx) => {
      if (sec <= 0) return null;
      const segmentAngle = (sec / totalPlanned) * 360;
      const drawAngle = Math.min(segmentAngle, Math.max(0, remainingAngle));
      const arcLength = (drawAngle / 360) * allocationCircumference;
      const rotation = cumulativeRotation;
      cumulativeRotation += segmentAngle;
      remainingAngle -= drawAngle;
      if (drawAngle <= 0) return null; // not yet reached in overall fill
      return (
        <circle
          key={`allocation-${activities[idx].id}`}
          stroke={"#d1d5db"}
          fill="transparent"
          strokeWidth={allocationStrokeWidth}
          strokeDasharray={`${arcLength} ${allocationCircumference}`}
          r={allocationRadius}
          cx={center}
          cy={center}
          transform={`rotate(${rotation} ${center} ${center})`}
          strokeLinecap="butt"
          opacity={0.9}
        />
      );
    });
  };

  return (
    <div className="flex items-center justify-center py-4">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <style>{`@keyframes pulseSeg {0%{opacity:.25}50%{opacity:.6}100%{opacity:.25}}`}</style>
        {/* Planned allocation ring (optional) */}
        {renderAllocationRing()}
        {/* Background circles */}
        <circle
          stroke="#e2e8f0"
          fill="transparent"
          strokeWidth={strokeWidth}
          r={radius}
          cx={center}
          cy={center}
        />
        <circle
          stroke="#e2e8f0"
          fill="transparent"
          strokeWidth={strokeWidth}
          r={activityRadius}
          cx={center}
          cy={center}
        />

        {/* Overall transparent progress ring (outer) */}
        <circle
          stroke="#94a3b8" /* slate-400 */
          fill="transparent"
          strokeWidth={overallStrokeWidth}
          strokeDasharray={overallCircumference}
          strokeDashoffset={
            overallCircumference - (totalProgress / 100) * overallCircumference
          }
          strokeLinecap="round"
          r={overallRadius}
          cx={center}
          cy={center}
          transform={`rotate(-90 ${center} ${center})`}
          opacity={0.35}
        />

        {/* Segment divider lines for segmented style */}
        {renderSegmentDividers()}

        {/* Colored segments ring (restored) */}
        {renderOuterRing()}

        {/* Inner Activity Ring */}
        <circle
          stroke={activityColor}
          fill="transparent"
          strokeWidth={strokeWidth}
          strokeDasharray={activityCircumference}
          strokeDashoffset={activityOffset}
          strokeLinecap="round"
          r={activityRadius}
          cx={center}
          cy={center}
          transform={`rotate(-90 ${center} ${center})`}
        />
        {/* Flowmodoro overlay removed (outer colored edge) */}
        <text
          x="50%"
          y="50%"
          textAnchor="middle"
          dy=".3em"
          className="text-3xl font-bold fill-current text-slate-700 tabular-nums"
        >
          {formatOneDecimal(totalProgress)}%
        </text>
      </svg>
    </div>
  );
};

// --- Category/Tag Spider Chart (independent from RPG system) ---
const SpiderChart = ({
  activities,
  categoryColors,
  showTags,
  size = 360,
}: {
  activities: Activity[];
  categoryColors: Record<string, string>;
  showTags?: boolean;
  size?: number;
}) => {
  const center = size / 2;
  const radius = center - 40;

  // Aggregate time per category/tag using duration - timeRemaining for countdown and timeRemaining for countUp
  const aggregates = React.useMemo(() => {
    const perCategory = new Map<string, number>();
    const perTag = new Map<string, number>();

    activities.forEach((a) => {
      // compute spent seconds
      let spent = 0;
      if (a.countUp) {
        spent = Math.max(0, a.timeRemaining || 0);
      } else {
        const planned =
          a.percentage && a.percentage > 0 ? 0 : (a.duration || 0) * 60;
        const tr =
          typeof a.timeRemaining === "number" ? a.timeRemaining : planned;
        spent = planned > 0 ? Math.max(0, planned - Math.max(0, tr)) : 0;
      }
      const cat = (a.category || "uncategorized").toLowerCase();
      perCategory.set(cat, (perCategory.get(cat) || 0) + spent);
      (a.tags || []).forEach((tag) => {
        perTag.set(
          `${cat}::${tag}`,
          (perTag.get(`${cat}::${tag}`) || 0) + spent,
        );
      });
    });
    return { perCategory, perTag };
  }, [activities]);

  const categories = Array.from(aggregates.perCategory.keys());
  const total =
    Array.from(aggregates.perCategory.values()).reduce((s, v) => s + v, 0) || 1;
  const angleStep = (2 * Math.PI) / Math.max(1, categories.length);

  const polarToXY = (r: number, angle: number) => ({
    x: center + r * Math.cos(angle),
    y: center + r * Math.sin(angle),
  });

  const categoryPoints = categories.map((cat, i) => {
    const value = aggregates.perCategory.get(cat) || 0;
    const norm = value / total; // share of time
    const r = radius * norm;
    const angle = -Math.PI / 2 + i * angleStep;
    const { x, y } = polarToXY(r, angle);
    return { x, y, cat, value, angle };
  });

  const outlinePoints = categoryPoints.map((p) => `${p.x},${p.y}`).join(" ");

  // Tag overlays per category (inner polygons), dashed
  const tagOverlays = categories.map((cat, i) => {
    const catColor = categoryColors[cat] || "#64748b";
    const tags = Array.from(aggregates.perTag.entries())
      .filter(([key]) => key.startsWith(cat + "::"))
      .map(([key, val]) => ({ tag: key.split("::")[1], val }));
    if (tags.length === 0) return null;
    const sum = tags.reduce((s, t) => s + t.val, 0) || 1;
    // Order tags stable
    const polys = tags.map((t, ti) => {
      const norm = (t.val / sum) * (aggregates.perCategory.get(cat)! / total);
      const r = radius * norm;
      const angle = -Math.PI / 2 + i * angleStep;
      const { x, y } = polarToXY(r, angle);
      return { x, y, tag: t.tag };
    });
    // Single point overlay shape is just a point; we'll render small circles with tooltip
    return { cat, catColor, points: polys };
  });

  return (
    <svg width={size} height={size} className="bg-white rounded-lg border">
      {/* Grid */}
      {[0.25, 0.5, 0.75, 1].map((f, idx) => (
        <circle
          key={idx}
          cx={center}
          cy={center}
          r={radius * f}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth={1}
        />
      ))}
      {/* Axes */}
      {categories.map((cat, i) => {
        const angle = -Math.PI / 2 + i * angleStep;
        const { x, y } = polarToXY(radius, angle);
        return (
          <line
            key={cat}
            x1={center}
            y1={center}
            x2={x}
            y2={y}
            stroke="#e2e8f0"
            strokeWidth={1}
          />
        );
      })}
      {/* Category polygon */}
      {categories.length > 0 && (
        <polygon
          points={outlinePoints}
          fill="rgba(59,130,246,0.15)"
          stroke="#3b82f6"
          strokeWidth={2}
        />
      )}
      {/* Category vertices */}
      {categoryPoints.map((p, i) => (
        <g key={p.cat}>
          <circle
            cx={p.x}
            cy={p.y}
            r={4}
            fill={categoryColors[p.cat] || "#3b82f6"}
            stroke="#fff"
            strokeWidth={2}
          />
          {/* Labels */}
          <text
            x={center + (radius + 14) * Math.cos(p.angle)}
            y={center + (radius + 14) * Math.sin(p.angle)}
            textAnchor="middle"
            className="text-xs fill-slate-600"
          >
            {p.cat}
          </text>
        </g>
      ))}
      {/* Tag overlays */}
      {showTags &&
        tagOverlays.map(
          (ov) =>
            ov && (
              <g key={`ov-${ov.cat}`}>
                {ov.points.map((pt) => (
                  <g key={`${ov.cat}-${pt.tag}`}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={3}
                      fill={ov.catColor}
                      opacity={0.7}
                    />
                    <title>{`${pt.tag}`}</title>
                    <line
                      x1={center}
                      y1={center}
                      x2={pt.x}
                      y2={pt.y}
                      stroke={ov.catColor}
                      strokeDasharray="4,4"
                      opacity={0.4}
                    />
                  </g>
                ))}
              </g>
            ),
        )}
    </svg>
  );
};

const Switch = ({ checked, onCheckedChange, id }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onCheckedChange(!checked)}
    id={id}
    className={`${checked ? "bg-slate-900" : "bg-slate-200"} relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-slate-900 focus:ring-offset-2`}
  >
    <span
      aria-hidden="true"
      className={`${checked ? "translate-x-5" : "translate-x-0"} pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out`}
    />
  </button>
);

const Label = ({ className = "", children, ...props }) => (
  <label
    className={`text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 ${className}`}
    {...props}
  >
    {children}
  </label>
);

// --- Modals ---
const ColorPicker = ({
  isOpen,
  onClose,
  currentColor,
  onColorChange,
  favorites,
  onAddFavorite,
}) => {
  const [hue, setHue] = useState(0);
  const [saturation, setSaturation] = useState(100);
  const [lightness, setLightness] = useState(50);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (currentColor) {
      const hslMatch = currentColor.match(/hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)/);
      if (hslMatch) {
        setHue(Number.parseInt(hslMatch[1]));
        setSaturation(Number.parseInt(hslMatch[2]));
        setLightness(Number.parseInt(hslMatch[3]));
      }
    }
  }, [currentColor]);

  const currentHSL = `hsl(${hue}, ${saturation}%, ${lightness}%)`;

  useEffect(() => {
    onColorChange(currentHSL);
  }, [hue, saturation, lightness, onColorChange]);

  const handleCanvasInteraction = useCallback((e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;

    const x = ((clientX - rect.left) / rect.width) * 100;
    const y = ((clientY - rect.top) / rect.height) * 100;

    setSaturation(Math.max(0, Math.min(100, x)));
    setLightness(Math.max(0, Math.min(100, 100 - y)));
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;

    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        const s = (x / width) * 100;
        const l = ((height - y) / height) * 100;
        ctx.fillStyle = `hsl(${hue}, ${s}%, ${l}%)`;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }, [hue]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 sm:p-4">
      <Card className="w-full max-w-md max-h-[90vh] overflow-y-auto">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-base sm:text-lg">Color Picker</CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="h-8 w-8"
          >
            <Icon name="x" className="h-4 w-4" />
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center space-x-2">
            <div
              className="w-8 h-8 rounded-full border-2 border-gray-300"
              style={{ backgroundColor: currentHSL }}
            />
            <span className="text-sm font-mono">{currentHSL}</span>
          </div>

          <div className="space-y-2">
            <Label>Hue</Label>
            <div className="relative">
              <input
                type="range"
                min="0"
                max="360"
                value={hue}
                onChange={(e) => setHue(Number.parseInt(e.target.value))}
                className="w-full h-6 rounded-lg appearance-none cursor-pointer"
                style={{
                  background:
                    "linear-gradient(to right, hsl(0,100%,50%), hsl(60,100%,50%), hsl(120,100%,50%), hsl(180,100%,50%), hsl(240,100%,50%), hsl(300,100%,50%), hsl(360,100%,50%))",
                }}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Saturation & Lightness</Label>
            <div className="relative">
              <canvas
                ref={canvasRef}
                width={256}
                height={256}
                className="w-full h-48 border rounded cursor-crosshair"
                onMouseDown={(e) => {
                  setIsDragging(true);
                  handleCanvasInteraction(e);
                }}
                onMouseMove={(e) => {
                  if (isDragging) handleCanvasInteraction(e);
                }}
                onMouseUp={() => setIsDragging(false)}
                onTouchStart={(e) => {
                  setIsDragging(true);
                  handleCanvasInteraction(e);
                }}
                onTouchMove={(e) => {
                  if (isDragging) handleCanvasInteraction(e);
                }}
                onTouchEnd={() => setIsDragging(false)}
              />
              <div
                className="absolute w-3 h-3 border-2 border-white rounded-full pointer-events-none transform -translate-x-1/2 -translate-y-1/2"
                style={{
                  left: `${saturation}%`,
                  top: `${100 - lightness}%`,
                  boxShadow: "0 0 0 1px rgba(0,0,0,0.3)",
                }}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Favorites</Label>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onAddFavorite(currentHSL)}
                className="text-xs"
              >
                <Icon name="heart" className="h-3 w-3 mr-1" />
                Add
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {favorites.map((color, index) => (
                <button
                  key={index}
                  className="w-8 h-8 rounded-full border-2 border-gray-300 hover:scale-110 transition-transform"
                  style={{ backgroundColor: color }}
                  onClick={() => onColorChange(color)}
                />
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

const BorrowTimeModal = ({
  isOpen,
  onClose,
  onBorrow,
  maxTime,
  activityName,
}) => {
  const [minutes, setMinutes] = useState(0);
  const [seconds, setSeconds] = useState(0);

  if (!isOpen) return null;

  const handleBorrow = () => {
    const totalSeconds = minutes * 60 + seconds;
    if (totalSeconds > 0 && totalSeconds <= maxTime) {
      onBorrow(totalSeconds);
    }
  };

  const handleBorrowAll = () => {
    if (maxTime > 0) {
      onBorrow(maxTime);
    }
  };

  const maxMinutes = Math.floor(maxTime / 60);
  const maxSeconds = maxTime % 60;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Borrow from Vault</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>
            Add time to <span className="font-bold">{activityName}</span>.
          </p>
          <p>
            Vault has:{" "}
            <span className="font-semibold">
              {maxMinutes}m {maxSeconds}s
            </span>
          </p>
          <div className="flex items-center gap-4">
            <div className="space-y-1">
              <Label htmlFor="borrow-minutes">Minutes</Label>
              <Input
                id="borrow-minutes"
                type="number"
                min="0"
                max={maxMinutes}
                value={minutes}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === "") {
                    setMinutes(0);
                  } else {
                    setMinutes(
                      Math.max(0, Math.min(maxMinutes, Number(value) || 0)),
                    );
                  }
                }}
                onBlur={(e) => {
                  const value = Number(e.target.value) || 0;
                  setMinutes(Math.max(0, Math.min(maxMinutes, value)));
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="borrow-seconds">Seconds</Label>
              <Input
                id="borrow-seconds"
                type="number"
                min="0"
                max="59"
                value={seconds}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === "") {
                    setSeconds(0);
                  } else {
                    setSeconds(Math.max(0, Math.min(59, Number(value) || 0)));
                  }
                }}
                onBlur={(e) => {
                  const value = Number(e.target.value) || 0;
                  setSeconds(Math.max(0, Math.min(59, value)));
                }}
              />
            </div>
          </div>
          <div className="flex justify-end space-x-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="outline"
              onClick={handleBorrowAll}
              disabled={maxTime <= 0}
            >
              Borrow All
            </Button>
            <Button onClick={handleBorrow}>Borrow</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

// Siphon Time Modal Component (NEW)
const SiphonTimeModal = ({
  isOpen,
  onClose,
  onSiphon,
  activities,
  vaultTime,
  sourceActivityId,
  targetActivityId,
  targetIsVault,
}) => {
  const [minutes, setMinutes] = useState(1);
  const [seconds, setSeconds] = useState(0);

  if (!isOpen) return null;

  const sourceActivity = activities.find((a) => a.id === sourceActivityId);
  const targetActivity = targetIsVault
    ? null
    : activities.find((a) => a.id === targetActivityId);

  const maxAmount =
    sourceActivityId === "vault"
      ? vaultTime
      : sourceActivity?.timeRemaining || 0;
  const maxMinutes = Math.floor(maxAmount / 60);
  const maxSecondsTotal = maxAmount % 60;

  const handleSiphon = () => {
    const totalSeconds = minutes * 60 + seconds;
    console.log("handleSiphon called with:", { totalSeconds, maxAmount });
    if (totalSeconds > 0 && totalSeconds <= maxAmount) {
      onSiphon(sourceActivityId, targetActivityId, totalSeconds, targetIsVault);
      onClose();
    }
  };

  const handleTransferAll = () => {
    console.log("handleTransferAll called with maxAmount:", maxAmount);
    if (maxAmount > 0) {
      onSiphon(sourceActivityId, targetActivityId, maxAmount, targetIsVault);
      onClose();
    }
  };

  const handleCloseModal = (e) => {
    e.preventDefault();
    e.stopPropagation();
    console.log("Modal close triggered");
    onClose();
  };

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
      onClick={handleCloseModal}
      style={{ touchAction: "manipulation" }}
    >
      <div onClick={(e) => e.stopPropagation()}>
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="text-sm">Transfer Time</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p>
              Available:{" "}
              <span className="font-semibold">
                {maxMinutes}m {maxSecondsTotal}s
              </span>
            </p>
            <div className="flex items-center gap-4">
              <div className="space-y-1">
                <label>Minutes</label>
                <Input
                  type="number"
                  min="0"
                  max={maxMinutes}
                  value={minutes}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === "") {
                      setMinutes(0);
                    } else {
                      setMinutes(
                        Math.min(maxMinutes, Math.max(0, Number(value) || 0)),
                      );
                    }
                  }}
                  onBlur={(e) => {
                    const value = Number(e.target.value) || 0;
                    setMinutes(Math.min(maxMinutes, Math.max(0, value)));
                  }}
                />
              </div>
              <div className="space-y-1">
                <label>Seconds</label>
                <Input
                  type="number"
                  min="0"
                  max="59"
                  value={seconds}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === "") {
                      setSeconds(0);
                    } else {
                      setSeconds(Math.min(59, Math.max(0, Number(value) || 0)));
                    }
                  }}
                  onBlur={(e) => {
                    const value = Number(e.target.value) || 0;
                    setSeconds(Math.min(59, Math.max(0, value)));
                  }}
                />
              </div>
            </div>
            <div className="flex justify-end space-x-2">
              <Button variant="outline" onClick={handleCloseModal}>
                Cancel
              </Button>
              <Button
                variant="outline"
                onClick={handleTransferAll}
                disabled={maxAmount <= 0}
                style={{ touchAction: "manipulation" }}
              >
                Transfer All
              </Button>
              <Button
                onClick={handleSiphon}
                style={{ touchAction: "manipulation" }}
              >
                Transfer
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

// Add Activity Modal Component (NEW)
interface AddActivityModalProps {
  isOpen: boolean;
  allowRepeatAdd?: boolean;
  onClose: () => void;
  // Allow passing category and tags from modal
  onAdd: (
    name: string,
    color: string,
    presetTime?: number,
    countUp?: boolean,
    category?: string,
    tags?: string[],
  ) => void;
  templates: ActivityTemplate[];
  // Existing colors from session and daily to avoid collisions
  existingColors?: string[];
  // Save template with category/tags as well
  onSaveTemplate: (
    name: string,
    color: string,
    category?: string,
    tags?: string[],
  ) => void;
  // Existing options and adders
  customCategories: string[];
  customTags: string[];
  onAddCategory: (name: string) => void;
  rpgTags: RPGTag[]; // kept for compatibility but no longer used as source for selection
  onAddRPGTag: (name: string, color?: string) => void; // kept for compatibility
  // Also add to Manage Activity tags (string list)
  onAddCustomTag?: (name: string) => void;
  onBulkAdd: (names: string[]) => void;
  existingNames: string[];
}

const AddActivityModal = ({
  isOpen,
  allowRepeatAdd = true,
  onClose,
  onAdd,
  templates = [],
  existingColors = [],
  onSaveTemplate,
  customCategories = [],
  customTags = [],
  onAddCategory,
  rpgTags = [],
  onAddRPGTag,
  onAddCustomTag,
  onBulkAdd,
  existingNames = [],
}: AddActivityModalProps) => {
  // Utility: generate a color far from existing hues (avoid collisions)
  const pickUniqueColor = (existing: string[]) => {
    // Extract hues; if HSL strings, parse hue; else random
    const hues = existing
      .map((c) => {
        const m = /hsl\((\d+),\s*\d+%\s*,\s*\d+%\)/.exec(String(c));
        return m ? Number(m[1]) : null;
      })
      .filter((h): h is number => h !== null)
      .sort((a, b) => a - b);
    if (hues.length === 0) {
      const h = Math.floor(Math.random() * 360);
      return `hsl(${h}, 65%, 50%)`;
    }
    // Find the largest gap on the circle
    let bestGap = -1;
    let bestStart = 0;
    for (let i = 0; i < hues.length; i++) {
      const a = hues[i];
      const b = i === hues.length - 1 ? hues[0] + 360 : hues[i + 1];
      const gap = b - a;
      if (gap > bestGap) {
        bestGap = gap;
        bestStart = a;
      }
    }
    const h = Math.round((bestStart + bestGap / 2) % 360);
    return `hsl(${h}, 65%, 50%)`;
  };
  const [activityName, setActivityName] = useState("");
  const [selectedTemplate, setSelectedTemplate] =
    useState<ActivityTemplate | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [addedMessage, setAddedMessage] = useState("");
  const nameInputRef = useRef<HTMLInputElement>(null);
  const bulkInputRef = useRef<HTMLTextAreaElement>(null);
  const entryViewportRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateViewport = () => {
      entryViewportRef.current?.style.setProperty(
        "--ts-entry-viewport",
        `${viewport.height}px`,
      );
      entryViewportRef.current?.style.setProperty(
        "--ts-entry-top",
        `${viewport.offsetTop}px`,
      );
    };
    updateViewport();
    viewport.addEventListener("resize", updateViewport);
    viewport.addEventListener("scroll", updateViewport);
    return () => {
      viewport.removeEventListener("resize", updateViewport);
      viewport.removeEventListener("scroll", updateViewport);
    };
  }, []);
  const [presetMinutes, setPresetMinutes] = useState(0);
  const [presetSeconds, setPresetSeconds] = useState(0);
  const [usePresetTime, setUsePresetTime] = useState(false);
  const [useCountUp, setUseCountUp] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string | undefined>(
    undefined,
  );
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [newTagText, setNewTagText] = useState<string>("");
  const [entryMode, setEntryMode] = useState<"single" | "bulk">("single");
  const [bulkText, setBulkText] = useState("");
  const bulkResult = React.useMemo(
    () => parseBulkActivities(bulkText, existingNames),
    [bulkText, existingNames],
  );

  // Predefined color palette (same as quickAddDailyActivity) - for reference only
  const colorPalette = [
    "hsl(220, 70%, 50%)", // blue
    "hsl(120, 60%, 50%)", // green
    "hsl(280, 60%, 50%)", // purple
    "hsl(0, 70%, 50%)", // red
    "hsl(60, 80%, 50%)", // yellow
    "hsl(320, 60%, 50%)", // pink
    "hsl(250, 70%, 50%)", // indigo
  ];

  if (!isOpen) return null;

  const handleAdd = (keepOpen = false) => {
    let name = activityName.trim();
    // Prefer a distinct color different from existing activities (daily + session)
    const existingColorsList: string[] = (existingColors || []).filter(Boolean);
    let color = pickUniqueColor(existingColorsList);
    let timeInSeconds = 0;
    // Prepare effective category/tags to pass to onAdd without relying on async setState
    let effectiveCategory: string | undefined = selectedCategory;
    let effectiveTags: string[] = selectedTagIds;

    if (selectedTemplate) {
      name = selectedTemplate.name;
      color = selectedTemplate.color; // ✅ Use template's saved color (like UI test 5)
      if (selectedTemplate.category)
        effectiveCategory = selectedTemplate.category;
      if (selectedTemplate.tags) effectiveTags = selectedTemplate.tags;
    } else if (!name) {
      return;
    }

    if (usePresetTime) {
      timeInSeconds = presetMinutes * 60 + presetSeconds;
    }

    onAdd(
      name,
      color,
      timeInSeconds,
      useCountUp,
      effectiveCategory,
      effectiveTags,
    );
    setActivityName("");
    setSelectedTemplate(null);
    setShowTemplates(false);
    setPresetMinutes(0);
    setPresetSeconds(0);
    setUsePresetTime(false);
    setUseCountUp(false);
    setSelectedCategory(undefined);
    setSelectedTagIds([]);
    setNewTagText("");
    setShowOptions(false);
    if (keepOpen) {
      setAddedMessage(`Added “${name}”. Ready for another.`);
      window.requestAnimationFrame(() => nameInputRef.current?.focus());
    } else {
      onClose();
    }
  };

  const handleSaveAsTemplate = () => {
    const name = activityName.trim();
    // Use the same random color logic as UI test 5
    const color = `hsl(${Math.floor(Math.random() * 360)}, 60%, 50%)`;
    if (name && onSaveTemplate) {
      onSaveTemplate(name, color, selectedCategory, selectedTagIds);
      setActivityName("");
    }
  };

  const handleKeyPress = (e) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.repeat) {
      e.preventDefault();
      handleAdd();
    }
  };

  const handleClose = () => {
    setActivityName("");
    setSelectedTemplate(null);
    setShowTemplates(false);
    setPresetMinutes(0);
    setPresetSeconds(0);
    setUsePresetTime(false);
    setUseCountUp(false);
    setSelectedCategory(undefined);
    setSelectedTagIds([]);
    setBulkText("");
    setEntryMode("single");
    onClose();
  };

  const handleBulkAdd = () => {
    if (!bulkResult.names.length) return;
    onBulkAdd(bulkResult.names);
    setBulkText("");
    setEntryMode("single");
    onClose();
  };

  return (
    <div ref={entryViewportRef}>
      <OverlayFrame
        open={isOpen}
        onClose={handleClose}
        labelledBy="add-activity-title"
        className="ts-add-activity"
      >
        <header className="ts-entry-header">
          <div>
            <h2 id="add-activity-title">Add New Activity</h2>
            <p>Name it and add. Everything else is optional.</p>
          </div>
          <Button
            variant="ghost"
            aria-label="Close add activity"
            onClick={handleClose}
          >
            <Icon name="x" className="h-5 w-5" />
          </Button>
        </header>
        <div className="ts-entry-body space-y-4">
          <div
            className="grid grid-cols-2 rounded-lg bg-slate-100 p-1"
            aria-label="Activity entry mode"
          >
            {(["single", "bulk"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={entryMode === mode}
                onClick={() => {
                  setEntryMode(mode);
                  window.requestAnimationFrame(() =>
                    (mode === "single"
                      ? nameInputRef.current
                      : bulkInputRef.current
                    )?.focus(),
                  );
                }}
                className={`min-h-11 rounded-md text-sm font-semibold capitalize ${
                  entryMode === mode
                    ? "bg-white text-indigo-700 shadow-sm"
                    : "text-slate-600"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
          {entryMode === "single" && (
            <div className="space-y-3">
              {/* Custom Name Input */}
              <div className="space-y-2">
                <Label
                  htmlFor="new-activity-name"
                  className="text-sm font-semibold"
                >
                  Activity name
                </Label>
                <Input
                  id="new-activity-name"
                  ref={nameInputRef}
                  data-overlay-autofocus
                  enterKeyHint="done"
                  autoComplete="off"
                  type="text"
                  placeholder="e.g., Study Math, Exercise, Reading..."
                  value={activityName}
                  onChange={(e) => {
                    setActivityName(e.target.value);
                    setSelectedTemplate(null); // Clear template selection when typing
                    // Remove color clearing - colors are now random
                  }}
                  onKeyDown={handleKeyPress}
                  className="text-base"
                />
              </div>

              {templates.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500">
                      Quick Templates
                    </span>
                    {templates.length > 4 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={showTemplates}
                        onClick={() => setShowTemplates(!showTemplates)}
                      >
                        {showTemplates
                          ? "Show fewer"
                          : `All (${templates.length})`}
                      </Button>
                    )}
                  </div>
                  <div className="ts-entry-templates">
                    {(showTemplates ? templates : templates.slice(0, 4)).map(
                      (template) => (
                        <Button
                          key={template.id}
                          title={template.name}
                          aria-pressed={selectedTemplate?.id === template.id}
                          variant={
                            selectedTemplate?.id === template.id
                              ? "default"
                              : "outline"
                          }
                          onClick={() => {
                            setSelectedTemplate(template);
                            setActivityName(template.name);
                            setSelectedCategory(template.category);
                            setSelectedTagIds(template.tags || []);
                          }}
                        >
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: template.color }}
                          />
                          <span className="truncate">{template.name}</span>
                        </Button>
                      ),
                    )}
                  </div>
                </div>
              )}
              <Button
                variant="ghost"
                className="ts-entry-options-toggle"
                aria-expanded={showOptions}
                aria-controls="activity-entry-options"
                onClick={() => setShowOptions(!showOptions)}
              >
                <span>More options</span>
                <span className="text-xs text-slate-500">
                  {[
                    selectedCategory,
                    selectedTagIds.length
                      ? `${selectedTagIds.length} tags`
                      : "",
                    usePresetTime ? `${presetMinutes}m ${presetSeconds}s` : "",
                    useCountUp ? "Count up" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || "Tags, time & more"}
                </span>
                <span aria-hidden="true">{showOptions ? "−" : "+"}</span>
              </Button>
              {showOptions && (
                <div
                  id="activity-entry-options"
                  className="ts-entry-options space-y-3"
                >
                  {/* Category Selection with create option (typed input) */}
                  <div className="space-y-2">
                    <Label htmlFor="new-activity-category" className="text-sm">
                      Category
                    </Label>
                    <div className="flex items-center gap-2">
                      <input
                        id="new-activity-category"
                        className="w-full border rounded-md h-9 px-2 text-sm"
                        placeholder="Type a category or leave blank"
                        value={selectedCategory || ""}
                        onChange={(e) =>
                          setSelectedCategory(e.target.value || undefined)
                        }
                        list="manage-categories-list"
                      />
                      <datalist id="manage-categories-list">
                        {customCategories.map((cat) => (
                          <option key={cat} value={cat} />
                        ))}
                      </datalist>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-9"
                        onClick={() => {
                          const v = (selectedCategory || "")
                            .trim()
                            .toLowerCase();
                          if (v) {
                            onAddCategory?.(v);
                            setSelectedCategory(v);
                          }
                        }}
                      >
                        New
                      </Button>
                    </div>
                  </div>

                  {/* Tags multi-select with create option (using Manage Activities tags) */}
                  <div className="space-y-2">
                    <Label className="text-sm">Tags</Label>
                    {customTags.length === 0 ? (
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-gray-500">
                          No tags yet.
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7"
                          onClick={() => {
                            const name = prompt("New tag name?");
                            if (name) {
                              const nm = name.trim().toLowerCase();
                              if (nm) {
                                onAddCustomTag?.(nm);
                                setSelectedTagIds((prev) =>
                                  Array.from(new Set([...prev, nm])),
                                );
                              }
                            }
                          }}
                        >
                          Create one
                        </Button>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-2 max-h-28 overflow-y-auto">
                          {customTags.map((tagName) => {
                            // use tagName as id since activities store strings for tags
                            const tagId = tagName;
                            const checked = selectedTagIds.includes(tagId);
                            return (
                              <label
                                key={tagId}
                                className="flex items-center gap-2 text-sm"
                              >
                                <input
                                  type="checkbox"
                                  className="w-4 h-4"
                                  checked={checked}
                                  onChange={(e) => {
                                    setSelectedTagIds((prev) => {
                                      if (e.target.checked)
                                        return Array.from(
                                          new Set([...prev, tagId]),
                                        );
                                      return prev.filter((id) => id !== tagId);
                                    });
                                  }}
                                />
                                <span className="inline-flex items-center gap-2">
                                  <span className="w-3 h-3 rounded-full bg-gray-400" />
                                  {tagName}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <input
                            className="flex-1 border rounded-md h-8 px-2 text-sm"
                            placeholder="Type new tag"
                            value={newTagText}
                            onChange={(e) => setNewTagText(e.target.value)}
                            list="manage-tags-list"
                          />
                          <datalist id="manage-tags-list">
                            {customTags.map((tag) => (
                              <option key={tag} value={tag} />
                            ))}
                          </datalist>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8"
                            onClick={() => {
                              const nm = (newTagText || "")
                                .trim()
                                .toLowerCase();
                              if (nm) {
                                onAddCustomTag?.(nm);
                                setSelectedTagIds((prev) =>
                                  Array.from(new Set([...prev, nm])),
                                );
                                setNewTagText("");
                              }
                            }}
                          >
                            New
                          </Button>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Save as Template Option */}
                  {activityName.trim() && !selectedTemplate && (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-600">
                        Save this as a template?
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleSaveAsTemplate}
                        className="h-6 px-2 text-xs"
                      >
                        Save to List
                      </Button>
                    </div>
                  )}

                  {/* Preset Time Option */}
                  <div className="space-y-2 border-t pt-3">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="use-preset-time" className="text-sm">
                        Set preset time?
                      </Label>
                      <Switch
                        checked={usePresetTime}
                        onCheckedChange={setUsePresetTime}
                        id="use-preset-time"
                      />
                    </div>

                    {usePresetTime && (
                      <div className="flex items-center gap-2">
                        <div className="flex items-center space-x-1">
                          <Input
                            type="number"
                            min="0"
                            max="999"
                            aria-label="Preset minutes"
                            inputMode="numeric"
                            value={presetMinutes}
                            onChange={(e) =>
                              setPresetMinutes(
                                Math.max(0, parseInt(e.target.value) || 0),
                              )
                            }
                            className="w-16 text-center"
                            placeholder="0"
                          />
                          <span className="text-xs text-gray-500">min</span>
                        </div>
                        <div className="flex items-center space-x-1">
                          <Input
                            type="number"
                            min="0"
                            max="59"
                            aria-label="Preset seconds"
                            inputMode="numeric"
                            value={presetSeconds}
                            onChange={(e) =>
                              setPresetSeconds(
                                Math.max(
                                  0,
                                  Math.min(59, parseInt(e.target.value) || 0),
                                ),
                              )
                            }
                            className="w-16 text-center"
                            placeholder="0"
                          />
                          <span className="text-xs text-gray-500">sec</span>
                        </div>
                        {(presetMinutes > 0 || presetSeconds > 0) && (
                          <span className="text-xs text-blue-600">
                            Total: {presetMinutes}:
                            {presetSeconds.toString().padStart(2, "0")}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Count Up Option */}
                  <div className="space-y-2 border-t pt-3">
                    <div className="flex items-center justify-between">
                      <Label className="text-sm">Count up timer?</Label>
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          id="use-count-up"
                          className="w-4 h-4"
                          checked={useCountUp}
                          onChange={(e) => setUseCountUp(e.target.checked)}
                        />
                        <label
                          htmlFor="use-count-up"
                          className="text-sm text-gray-600"
                        >
                          Count up
                        </label>
                      </div>
                    </div>
                    <p className="text-xs text-gray-500">
                      Count-up activities accumulate time instead of counting
                      down
                    </p>
                  </div>
                </div>
              )}
              <p className="ts-entry-status" role="status" aria-live="polite">
                {addedMessage ||
                  (allowRepeatAdd
                    ? "Enter a name or choose a template. Add another keeps this open."
                    : "Enter a name or choose a template.")}
              </p>
            </div>
          )}
          {entryMode === "bulk" && (
            <div className="space-y-3">
              <div>
                <Label className="text-base">Activity names</Label>
                <p className="mt-1 text-xs text-slate-500">
                  Separate names with commas, dashes, or new lines. Put a name
                  in quotes to keep a dash inside it.
                </p>
              </div>
              <textarea
                ref={bulkInputRef}
                value={bulkText}
                onChange={(event) => setBulkText(event.target.value)}
                aria-label="Bulk activity names"
                placeholder={
                  'cleaning, walking the dog - gaming\n"pre-work planning"'
                }
                className="min-h-40 w-full resize-y rounded-lg border border-slate-300 p-3 text-base outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
              />
              <div
                className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700"
                role="status"
              >
                <span className="font-semibold">{bulkResult.names.length}</span>{" "}
                {bulkResult.names.length === 1 ? "activity" : "activities"} will
                be added.
                {bulkResult.duplicateCount > 0 && (
                  <span className="block text-xs text-slate-500">
                    {bulkResult.duplicateCount} duplicate
                    {bulkResult.duplicateCount === 1 ? "" : "s"} ignored.
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
        <footer className="ts-entry-footer">
          <Button variant="ghost" onClick={handleClose}>
            Cancel
          </Button>
          {entryMode === "single" && allowRepeatAdd && (
            <Button
              variant="outline"
              onClick={() => handleAdd(true)}
              disabled={!selectedTemplate && !activityName.trim()}
            >
              Add another
            </Button>
          )}
          <Button
            onClick={entryMode === "bulk" ? handleBulkAdd : () => handleAdd()}
            disabled={
              entryMode === "bulk"
                ? bulkResult.names.length === 0
                : !selectedTemplate && !activityName.trim()
            }
            className="ts-entry-submit"
          >
            {entryMode === "bulk"
              ? `Add ${bulkResult.names.length}`
              : "Add"}{" "}
          </Button>
        </footer>
      </OverlayFrame>
    </div>
  );
};

// Activity Management Page Component
const ActivityManagementPage = ({
  activityTemplates,
  setActivityTemplates,
  activities,
  setActivities,
  onBackToTimer,
  onAddToSession,
  onAddToDaily,
  onAddToBoth,
  customCategories,
  setCustomCategories,
  customTags,
  setCustomTags,
  settings,
  rpgTags,
}) => {
  try {
    const [editingTemplate, setEditingTemplate] =
      useState<ActivityTemplate | null>(null);
    const [selectedTemplates, setSelectedTemplates] = useState<string[]>([]);
    const [searchQuery, setSearchQuery] = useState("");
    const [categoryFilter, setCategoryFilter] = useState<string>("all");
    const [showCategoryManager, setShowCategoryManager] = useState(false);
    const [showTagManager, setShowTagManager] = useState(false);

    // Activity customization state
    const [editingActivity, setEditingActivity] = useState<any | null>(null);

    // Local drag state for reordering session activities within management view
    const [draggingActivityId, setDraggingActivityId] = useState<string | null>(
      null,
    );
    const [dragOverActivityId, setDragOverActivityId] = useState<string | null>(
      null,
    );

    // Categories and tags are provided by parent and persisted globally

    // Only custom categories now
    const allCategories = normalizeAssignedTags(customCategories);

    // Get all unique tags from templates and custom tags
    const allTags = Array.from(
      new Set([
        ...normalizeAssignedTags(customTags).map(normalizeTagName),
        ...activityTemplates.flatMap((template) =>
          normalizeAssignedTags(template?.tags).map(normalizeTagName),
        ),
      ]),
    ).sort((left, right) => left.localeCompare(right));

    // Filter templates based on search query and category
    const filteredTemplates = activityTemplates.filter((template) => {
      if (!template || typeof template.name !== "string") return false;
      const matchesSearch =
        template.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        normalizeAssignedTags(template.tags).some((tag) =>
          normalizeTagName(tag).includes(normalizeTagName(searchQuery)),
        );
      const matchesCategory =
        categoryFilter === "all" || template.category === categoryFilter;
      return matchesSearch && matchesCategory;
    });

    const handleEditTemplate = (template: ActivityTemplate) => {
      setEditingTemplate(template);
    };

    const handleSaveTemplate = (templateData: {
      name: string;
      color: string;
      category?: string;
      tags?: string[];
      isAllDay?: boolean;
      startTime?: string;
      endTime?: string;
      presetDuration?: number;
      recurring?: {
        type:
          | "none"
          | "every-day"
          | "specific-days-week"
          | "specific-days-month"
          | "specific-days-year"
          | "interval"
          | "repeat";
        daysOfWeek?: number[];
        daysOfMonth?: number[];
        daysOfYear?: string[];
        intervalDays?: number;
        repeatDays?: number;
        isFlexible?: boolean;
        alternatesDays?: boolean;
      };
    }) => {
      if (editingTemplate && editingTemplate.id) {
        // Update existing template
        setActivityTemplates((prev) =>
          prev.map((t) =>
            t.id === editingTemplate.id ? { ...t, ...templateData } : t,
          ),
        );
      } else {
        // Add new template
        const newTemplate = {
          id: Date.now().toString(),
          ...templateData,
        };
        setActivityTemplates((prev) => [...prev, newTemplate]);
      }
      setEditingTemplate(null);
    };

    const handleDeleteTemplate = (templateId: string) => {
      setActivityTemplates((prev) => prev.filter((t) => t.id !== templateId));
    };

    const handleAddNewTemplate = () => {
      setEditingTemplate({
        id: "",
        name: "",
        color: `hsl(${Math.floor(Math.random() * 360)}, 60%, 50%)`,
        category: undefined,
        tags: undefined,
        isAllDay: false,
        startTime: undefined,
        endTime: undefined,
        presetDuration: 60, // Default 1 hour
        recurring: {
          type: "none",
          isFlexible: false,
          alternatesDays: false,
        },
      });
    };

    const handleBulkDelete = () => {
      setActivityTemplates((prev) =>
        prev.filter((t) => !selectedTemplates.includes(t.id)),
      );
      setSelectedTemplates([]);
    };

    const handleSelectTemplate = (templateId: string) => {
      setSelectedTemplates((prev) =>
        prev.includes(templateId)
          ? prev.filter((id) => id !== templateId)
          : [...prev, templateId],
      );
    };

    const handleRemoveFromSession = (activityId: string) => {
      setActivities((prev) => prev.filter((a) => a.id !== activityId));
    };

    const getUsageCount = (templateName: string) => {
      return activities.filter((a) => a.name === templateName).length;
    };

    const handleAddCategory = (categoryName: string) => {
      const trimmedName = categoryName.trim().toLowerCase();
      if (trimmedName && !allCategories.includes(trimmedName)) {
        setCustomCategories((prev) => [...prev, trimmedName]);
      }
    };

    const handleRemoveCategory = (categoryName: string) => {
      setCustomCategories((prev) => prev.filter((c) => c !== categoryName));
      // Also remove this category from any templates that use it
      setActivityTemplates((prev) =>
        prev.map((template) =>
          template.category === categoryName
            ? { ...template, category: undefined }
            : template,
        ),
      );
    };

    const handleAddTag = (tagName: string) => {
      const trimmedName = tagName.trim().toLowerCase();
      if (trimmedName && !allTags.includes(trimmedName)) {
        setCustomTags((prev) => [...prev, trimmedName]);
      }
    };

    const handleRemoveTag = (tagName: string) => {
      setCustomTags((prev) => prev.filter((t) => t !== tagName));
      // Also remove this tag from any templates that use it
      setActivityTemplates((prev) =>
        prev.map((template) =>
          template.tags
            ? { ...template, tags: template.tags.filter((t) => t !== tagName) }
            : template,
        ),
      );
    };

    // Activity customization handlers
    const handleEditActivity = (activity: any) => {
      setEditingActivity(activity);
    };

    return (
      <div className="min-h-screen bg-gray-50 p-2 sm:p-4 font-sans">
        <div className="max-w-6xl mx-auto">
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between space-y-2 sm:space-y-0">
                <div className="flex items-center space-x-2 sm:space-x-4">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={onBackToTimer}
                    className="flex items-center space-x-1 sm:space-x-2 h-8 sm:h-9 text-xs sm:text-sm"
                  >
                    <Icon name="rotateCcw" className="h-3 w-3 sm:h-4 sm:w-4" />
                    <span>Back to Timer</span>
                  </Button>
                  <CardTitle className="text-xl sm:text-2xl lg:text-3xl font-bold">
                    Activity Management
                  </CardTitle>
                </div>
                <div className="flex items-center space-x-1 sm:space-x-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleAddNewTemplate}
                    className="h-8 sm:h-9 text-xs sm:text-sm"
                  >
                    <Icon
                      name="plus"
                      className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2"
                    />
                    New Template
                  </Button>
                  {selectedTemplates.length > 0 && (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={handleBulkDelete}
                      className="h-8 sm:h-9 text-xs sm:text-sm"
                    >
                      <Icon
                        name="trash2"
                        className="h-3 w-3 sm:h-4 sm:w-4 mr-1 sm:mr-2"
                      />
                      Delete ({selectedTemplates.length})
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 sm:space-y-6 p-3 sm:p-6">
              {/* Search and Stats */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-0 sm:justify-between">
                <div className="flex-1 w-full sm:max-w-md">
                  <Input
                    placeholder="Search templates or tags..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full h-8 sm:h-9 text-sm"
                  />
                </div>
                <div className="flex flex-col sm:flex-row items-start sm:items-center space-y-1 sm:space-y-0 sm:space-x-4 text-xs sm:text-sm text-gray-600">
                  <span>Templates: {activityTemplates.length}</span>
                  <span>Session: {activities.length}</span>
                </div>
              </div>

              {/* Category Filter */}
              <div className="space-y-2">
                <span className="text-xs sm:text-sm font-medium">
                  Filter by Category:
                </span>
                <div className="flex flex-wrap gap-1 sm:gap-2">
                  {["all", ...allCategories].map((category) => (
                    <Button
                      key={category}
                      variant={
                        categoryFilter === category ? "default" : "outline"
                      }
                      size="sm"
                      onClick={() => setCategoryFilter(category)}
                      className="text-xs h-7 sm:h-8"
                    >
                      {category === "all"
                        ? "All"
                        : typeof category === "string" && category.length > 0
                          ? category.charAt(0).toUpperCase() + category.slice(1)
                          : "Unknown"}
                    </Button>
                  ))}
                  )
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowCategoryManager(true)}
                    className="text-xs h-7 sm:h-8"
                  >
                    <Icon name="settings" className="h-3 w-3 mr-1" />
                    Manage
                  </Button>
                </div>
              </div>

              {/* Tags Management */}
              <div className="space-y-2">
                <span className="text-xs sm:text-sm font-medium">
                  All Tags:
                </span>
                <div className="flex flex-wrap gap-1">
                  {allTags.slice(0, 10).map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center px-1.5 py-0.5 text-xs bg-blue-100 text-blue-800 rounded-full"
                    >
                      {tag}
                    </span>
                  ))}
                  {allTags.length > 10 && (
                    <span className="text-xs text-gray-500">
                      +{allTags.length - 10} more
                    </span>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowTagManager(true)}
                    className="text-xs h-7 sm:h-8"
                  >
                    <Icon name="settings" className="h-3 w-3 mr-1" />
                    Manage Tags
                  </Button>
                </div>
              </div>

              {/* Activity Templates Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
                {filteredTemplates.map((template) => (
                  <Card key={template.id} className="relative">
                    <CardContent className="p-3 sm:p-4">
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex items-center space-x-2 sm:space-x-3 flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedTemplates.includes(template.id)}
                            onChange={() => handleSelectTemplate(template.id)}
                            className="rounded flex-shrink-0"
                          />
                          <div
                            className="w-3 h-3 sm:w-4 sm:h-4 rounded-full border-2 border-gray-300 flex-shrink-0"
                            style={{ backgroundColor: template.color }}
                          />
                          <div className="flex-1 min-w-0">
                            <h3 className="font-medium text-sm sm:text-lg truncate">
                              {template.name}
                            </h3>
                            {template.category && (
                              <div className="text-xs text-gray-500 mt-1">
                                <Badge
                                  variant="secondary"
                                  className="text-xs px-1.5 py-0.5"
                                >
                                  {template.category}
                                </Badge>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center space-x-1 flex-shrink-0">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleEditTemplate(template)}
                            className="h-8 w-8 sm:h-10 sm:w-10 p-1 hover:bg-gray-100 rounded-lg"
                            title="Edit template"
                          >
                            <Icon
                              name="settings"
                              className="h-4 w-4 sm:h-5 sm:w-5 text-gray-600"
                            />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDeleteTemplate(template.id)}
                            className="h-8 w-8 sm:h-10 sm:w-10 p-1 hover:bg-red-50 rounded-lg"
                            title="Delete template"
                          >
                            <Icon
                              name="trash2"
                              className="h-4 w-4 sm:h-5 sm:w-5 text-red-500"
                            />
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="text-xs sm:text-sm text-gray-600">
                          Used {getUsageCount(template.name)} times
                        </div>
                        {template.tags && template.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {template.tags.map((tag, index) => (
                              <span
                                key={index}
                                className="inline-flex items-center px-1.5 py-0.5 text-xs bg-blue-100 text-blue-800 rounded-full"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Time Window Indicator */}
                        {(template.isAllDay ||
                          (template.startTime && template.endTime)) && (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1 text-xs text-purple-600 bg-purple-50 px-2 py-1 rounded">
                              <Icon name="clock" className="h-3 w-3" />
                              {template.isAllDay ? (
                                <span>All Day</span>
                              ) : (
                                <span>
                                  {template.startTime} - {template.endTime}
                                </span>
                              )}
                            </div>
                            {template.presetDuration && (
                              <div className="flex items-center gap-1 text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded">
                                <Icon name="timer" className="h-3 w-3" />
                                <span>
                                  Default:{" "}
                                  {Math.floor(template.presetDuration / 60)}h{" "}
                                  {template.presetDuration % 60}m
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Recurring Schedule Indicator */}
                        {template.recurring &&
                          template.recurring.type !== "none" && (
                            <div className="flex items-center gap-1 text-xs text-green-600 bg-green-50 px-2 py-1 rounded">
                              <Icon name="refresh-cw" className="h-3 w-3" />
                              <span>
                                {(() => {
                                  switch (template.recurring.type) {
                                    case "every-day":
                                      return template.recurring.isFlexible
                                        ? "Daily (Flexible)"
                                        : "Every Day";
                                    case "specific-days-week":
                                      const weekDays = [
                                        "Sun",
                                        "Mon",
                                        "Tue",
                                        "Wed",
                                        "Thu",
                                        "Fri",
                                        "Sat",
                                      ];
                                      const selectedDays =
                                        template.recurring.daysOfWeek
                                          ?.map((day) => weekDays[day])
                                          .join(", ") || "";
                                      return `${selectedDays}${template.recurring.isFlexible ? " (Flex)" : ""}`;
                                    case "specific-days-month":
                                      const monthDays =
                                        template.recurring.daysOfMonth
                                          ?.slice(0, 3)
                                          .join(", ") || "";
                                      const hasMore =
                                        (template.recurring.daysOfMonth
                                          ?.length || 0) > 3;
                                      return `${monthDays}${hasMore ? "..." : ""}${template.recurring.isFlexible ? " (Flex)" : ""}`;
                                    case "specific-days-year":
                                      return `Yearly${template.recurring.isFlexible ? " (Flex)" : ""}`;
                                    case "interval":
                                      return `Every ${template.recurring.intervalDays}d${template.recurring.isFlexible ? " (Flex)" : ""}`;
                                    case "repeat":
                                      return `${template.recurring.repeatCount}x${template.recurring.isFlexible ? " (Flex)" : ""}`;
                                    default:
                                      return "Recurring";
                                  }
                                })()}
                              </span>
                            </div>
                          )}

                        <div className="flex items-center space-x-2">
                          <AddActivityDropdown
                            template={template}
                            onAddToSession={onAddToSession}
                            onAddToDaily={onAddToDaily}
                            onAddToBoth={onAddToBoth}
                          />
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>

              {filteredTemplates.length === 0 && (
                <div className="text-center py-12">
                  <p className="text-gray-500 mb-4">
                    {searchQuery
                      ? "No templates match your search"
                      : "No activity templates yet"}
                  </p>
                  <Button onClick={handleAddNewTemplate}>
                    <Icon name="plus" className="h-4 w-4 mr-2" />
                    Create your first template
                  </Button>
                </div>
              )}

              {/* Current Session Activities */}
              <div className="border-t pt-6">
                <h3 className="text-lg font-semibold mb-4">
                  Current Session Activities
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                  {activities.map((activity) => (
                    <Card
                      key={activity.id}
                      className="border-blue-200"
                      draggable
                      onDragStart={(e) => {
                        setDraggingActivityId(activity.id);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        if (
                          draggingActivityId &&
                          draggingActivityId !== activity.id
                        ) {
                          e.preventDefault();
                          setDragOverActivityId(activity.id);
                          e.dataTransfer.dropEffect = "move";
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggingActivityId) {
                          setActivities((prev) => {
                            const from = prev.findIndex(
                              (a) => a.id === draggingActivityId,
                            );
                            const to = prev.findIndex(
                              (a) => a.id === activity.id,
                            );
                            if (from === -1 || to === -1) return prev;
                            const clone = [...prev];
                            const [mv] = clone.splice(from, 1);
                            clone.splice(to, 0, mv);
                            return clone;
                          });
                        }
                        setDraggingActivityId(null);
                        setDragOverActivityId(null);
                      }}
                      onDragEnd={() => {
                        setDraggingActivityId(null);
                        setDragOverActivityId(null);
                      }}
                    >
                      {settings.showDragPlaceholders &&
                        dragOverActivityId === activity.id &&
                        draggingActivityId &&
                        draggingActivityId !== activity.id && (
                          <div className="h-1 -mt-1 mb-1 rounded bg-blue-400" />
                        )}
                      <CardContent className="p-3 sm:p-4">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center space-x-2 flex-1 min-w-0">
                            <div
                              className="w-3 h-3 sm:w-4 sm:h-4 rounded-full flex-shrink-0"
                              style={{ backgroundColor: activity.color }}
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-sm sm:text-base truncate">
                                {activity.name}
                              </div>
                              {settings.showTagChips &&
                                activity.tags &&
                                activity.tags.length > 0 && (
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                    {activity.tags.map((t, idx) => {
                                      const tagObj = rpgTags?.find(
                                        (rt) => rt.id === t,
                                      );
                                      if (tagObj) {
                                        return (
                                          <span
                                            key={idx}
                                            className={`rounded-full border ${settings.compactTagChips ? "px-1 py-0 text-[10px] leading-none" : "px-1.5 py-0.5 text-[11px] leading-tight"}`}
                                            style={{
                                              backgroundColor: tagObj.color,
                                              color: "#fff",
                                              borderColor: "rgba(0,0,0,0.1)",
                                            }}
                                            title={
                                              tagObj.description
                                                ? `${tagObj.name} — ${tagObj.description}`
                                                : tagObj.name
                                            }
                                          >
                                            {tagObj.name}
                                          </span>
                                        );
                                      }
                                      return (
                                        <span
                                          key={idx}
                                          className={`rounded-full bg-slate-100 text-slate-700 border border-slate-200 ${settings.compactTagChips ? "px-1 py-0 text-[10px] leading-none" : "px-1.5 py-0.5 text-[11px] leading-tight"}`}
                                        >
                                          #{String(t).toLowerCase()}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                            </div>
                          </div>
                          <div className="flex items-center space-x-1 sm:space-x-2 flex-shrink-0">
                            <Badge
                              variant="secondary"
                              className="text-xs px-1.5 py-0.5 sm:px-2.5 sm:py-0.5"
                            >
                              {(() => {
                                const p = activity.percentage || 0;
                                if (p === 0) return "0%";
                                const display = Math.max(1, Math.ceil(p));
                                return `${display}%`;
                              })()}
                            </Badge>
                            {/* Show/Hide on Progress Bar Toggle */}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActivities((prev) =>
                                  prev.map((a) =>
                                    a.id === activity.id
                                      ? {
                                          ...a,
                                          showOnBar:
                                            a.showOnBar === false
                                              ? true
                                              : false,
                                        }
                                      : a,
                                  ),
                                );
                              }}
                              className={`h-8 w-8 sm:h-10 sm:w-10 p-1 ${activity.showOnBar === false ? "text-gray-400 hover:text-gray-600" : "text-green-600 hover:text-green-800"} hover:bg-green-50 border border-green-300 rounded-lg`}
                              title={
                                activity.showOnBar === false
                                  ? "Show on progress bars"
                                  : "Hide from progress bars"
                              }
                            >
                              <Icon
                                name={
                                  activity.showOnBar === false ? "eye" : "eye"
                                }
                                className="h-4 w-4 sm:h-5 sm:w-5"
                              />
                            </Button>

                            {/* Edit Button */}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleEditActivity(activity);
                              }}
                              className="h-8 w-8 sm:h-10 sm:w-10 p-1 text-blue-600 hover:text-blue-800 hover:bg-blue-50 border border-blue-300 rounded-lg"
                              title="Edit Activity"
                            >
                              <Icon
                                name="settings"
                                className="h-4 w-4 sm:h-5 sm:w-5"
                              />
                            </Button>

                            {/* Delete Button */}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                handleRemoveFromSession(activity.id)
                              }
                              className="h-8 w-8 sm:h-10 sm:w-10 p-1 text-red-600 hover:text-red-800 hover:bg-red-50 border border-red-300 rounded-lg"
                              title="Delete Activity"
                            >
                              <Icon
                                name="trash2"
                                className="h-4 w-4 sm:h-5 sm:w-5"
                              />
                            </Button>
                          </div>
                        </div>
                        <div className="text-xs sm:text-sm text-gray-600">
                          {activity.isLocked && (
                            <Icon
                              name="lock"
                              className="h-3 w-3 sm:h-4 sm:w-4 inline mr-1"
                            />
                          )}
                          {activity.sharedId && (
                            <span className="inline-flex items-center gap-1 mr-2">
                              <div className="w-2 h-2 bg-purple-500 rounded-full animate-pulse"></div>
                              <span className="text-purple-600 font-medium">
                                Shared
                              </span>
                            </span>
                          )}
                          {activity.isCompleted ? "Completed" : "Active"}
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
                {activities.length === 0 && (
                  <div className="text-center py-8 text-gray-500">
                    No activities in current session
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Edit Template Modal */}
        {editingTemplate && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 sm:p-4">
            <Card className="w-full max-w-md max-h-[90vh] overflow-y-auto">
              <CardHeader>
                <CardTitle className="text-base sm:text-lg">
                  {editingTemplate.id ? "Edit Template" : "New Template"}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 sm:space-y-4 p-3 sm:p-6">
                <div>
                  <Label htmlFor="template-name" className="text-xs sm:text-sm">
                    Template Name
                  </Label>
                  <Input
                    id="template-name"
                    value={editingTemplate.name}
                    onChange={(e) =>
                      setEditingTemplate((prev) =>
                        prev ? { ...prev, name: e.target.value } : null,
                      )
                    }
                    placeholder="e.g., Deep Work, Exercise, Reading..."
                    className="h-8 sm:h-10 text-xs sm:text-sm mt-1"
                  />
                </div>

                <div>
                  <Label
                    htmlFor="template-color"
                    className="text-xs sm:text-sm"
                  >
                    Color
                  </Label>
                  <div className="flex items-center space-x-2 mt-1">
                    <div
                      className="w-6 h-6 sm:w-8 sm:h-8 rounded-full border-2 border-gray-300 flex-shrink-0"
                      style={{ backgroundColor: editingTemplate.color }}
                    />
                    <Input
                      id="template-color"
                      value={editingTemplate.color}
                      onChange={(e) =>
                        setEditingTemplate((prev) =>
                          prev ? { ...prev, color: e.target.value } : null,
                        )
                      }
                      placeholder="hsl(220, 70%, 50%)"
                      className="h-8 sm:h-10 text-xs sm:text-sm"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setEditingTemplate((prev) =>
                          prev
                            ? {
                                ...prev,
                                color: `hsl(${Math.floor(Math.random() * 360)}, 60%, 50%)`,
                              }
                            : null,
                        )
                      }
                      className="h-8 w-8 sm:h-10 sm:w-10 p-0"
                    >
                      <Icon name="dice" className="h-3 w-3 sm:h-4 sm:w-4" />
                    </Button>
                  </div>
                </div>

                <div>
                  <Label
                    htmlFor="template-category"
                    className="text-xs sm:text-sm"
                  >
                    Category
                  </Label>
                  <select
                    id="template-category"
                    value={editingTemplate.category || ""}
                    onChange={(e) =>
                      setEditingTemplate((prev) =>
                        prev
                          ? { ...prev, category: e.target.value || undefined }
                          : null,
                      )
                    }
                    className="flex h-8 sm:h-10 w-full rounded-md border border-slate-200 bg-transparent px-3 py-1 sm:py-2 text-xs sm:text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 mt-1"
                  >
                    <option value="">No Category</option>
                    {allCategories.map((category) => (
                      <option key={category} value={category}>
                        {typeof category === "string" && category.length > 0
                          ? category.charAt(0).toUpperCase() + category.slice(1)
                          : "Unknown"}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label htmlFor="template-tags" className="text-xs sm:text-sm">
                    Tags
                  </Label>
                  <Input
                    id="template-tags"
                    value={editingTemplate.tags?.join(", ") || ""}
                    onChange={(e) =>
                      setEditingTemplate((prev) =>
                        prev
                          ? {
                              ...prev,
                              tags: e.target.value
                                ? e.target.value
                                    .split(",")
                                    .map((tag) => tag.trim())
                                    .filter((tag) => tag.length > 0)
                                : undefined,
                            }
                          : null,
                      )
                    }
                    placeholder="e.g., urgent, important, project-a"
                    className="h-8 sm:h-10 text-xs sm:text-sm mt-1"
                  />
                  <div className="flex flex-wrap gap-1 mt-1">
                    {allTags.slice(0, 8).map((tag) => (
                      <Button
                        key={tag}
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const currentTags = editingTemplate.tags || [];
                          if (!currentTags.includes(tag)) {
                            setEditingTemplate((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    tags: [...currentTags, tag],
                                  }
                                : null,
                            );
                          }
                        }}
                        className="h-6 px-2 text-xs"
                      >
                        + {tag}
                      </Button>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Separate tags with commas or click suggestions above
                  </p>
                </div>

                {/* Time Window Configuration */}
                <div className="border-t pt-4">
                  <Label className="text-xs sm:text-sm font-medium">
                    Time Window Scheduling
                  </Label>
                  <p className="text-xs text-gray-500 mb-3">
                    Set when this activity should automatically appear in
                    session and daily modes
                  </p>

                  <div className="space-y-3">
                    {/* All Day Toggle */}
                    <div className="flex items-center space-x-2">
                      <input
                        type="checkbox"
                        id="template-allday"
                        checked={editingTemplate.isAllDay || false}
                        onChange={(e) =>
                          setEditingTemplate((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  isAllDay: e.target.checked,
                                  // Clear time windows if setting to all day
                                  startTime: e.target.checked
                                    ? undefined
                                    : prev.startTime,
                                  endTime: e.target.checked
                                    ? undefined
                                    : prev.endTime,
                                }
                              : null,
                          )
                        }
                        className="rounded"
                      />
                      <Label
                        htmlFor="template-allday"
                        className="text-xs sm:text-sm"
                      >
                        All Day Activity
                      </Label>
                    </div>

                    {/* Time Window Inputs */}
                    {!editingTemplate.isAllDay && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <Label
                              htmlFor="template-starttime"
                              className="text-xs"
                            >
                              Start Time
                            </Label>
                            <Input
                              id="template-starttime"
                              type="time"
                              value={editingTemplate.startTime || ""}
                              onChange={(e) =>
                                setEditingTemplate((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        startTime: e.target.value || undefined,
                                      }
                                    : null,
                                )
                              }
                              className="h-8 text-xs mt-1"
                            />
                          </div>
                          <div>
                            <Label
                              htmlFor="template-endtime"
                              className="text-xs"
                            >
                              End Time
                            </Label>
                            <Input
                              id="template-endtime"
                              type="time"
                              value={editingTemplate.endTime || ""}
                              onChange={(e) =>
                                setEditingTemplate((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        endTime: e.target.value || undefined,
                                      }
                                    : null,
                                )
                              }
                              className="h-8 text-xs mt-1"
                            />
                          </div>
                        </div>
                        <p className="text-xs text-gray-500">
                          Activity will automatically appear when current time
                          is within this window
                        </p>
                      </div>
                    )}

                    {editingTemplate.isAllDay && (
                      <p className="text-xs text-gray-500 bg-blue-50 p-2 rounded">
                        This activity will always appear in both session and
                        daily modes
                      </p>
                    )}

                    {/* Preset Duration Setting */}
                    <div className="space-y-2 pt-2 border-t">
                      <Label
                        htmlFor="template-duration"
                        className="text-xs sm:text-sm font-medium"
                      >
                        Default Duration
                      </Label>
                      <div className="flex items-center space-x-2">
                        <Input
                          id="template-duration"
                          type="number"
                          min="15"
                          max="480"
                          step="15"
                          value={editingTemplate.presetDuration || 60}
                          onChange={(e) =>
                            setEditingTemplate((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    presetDuration:
                                      parseInt(e.target.value) || 60,
                                  }
                                : null,
                            )
                          }
                          className="h-8 text-xs flex-1"
                        />
                        <span className="text-xs text-gray-500">minutes</span>
                      </div>
                      <p className="text-xs text-gray-500">
                        Duration for activities auto-created from this template
                        (
                        {Math.floor(
                          (editingTemplate.presetDuration || 60) / 60,
                        )}
                        h {(editingTemplate.presetDuration || 60) % 60}m -{" "}
                        {Math.round(
                          ((editingTemplate.presetDuration || 60) / (24 * 60)) *
                            100 *
                            10,
                        ) / 10}
                        % of day)
                      </p>
                    </div>

                    {/* Recurring Schedule Settings */}
                    <div className="space-y-3 pt-3 border-t">
                      <Label className="text-xs sm:text-sm font-medium">
                        Recurring Schedule
                      </Label>
                      <p className="text-xs text-gray-500 mb-3">
                        Set how often this activity should automatically appear
                      </p>

                      <div className="space-y-2">
                        {/* Recurring Type Selection */}
                        <div className="space-y-2">
                          {[
                            { value: "none", label: "No repeat (manual only)" },
                            { value: "every-day", label: "Every day" },
                            {
                              value: "specific-days-week",
                              label: "Specific days of the week",
                            },
                            {
                              value: "specific-days-month",
                              label: "Specific days of the month",
                            },
                            {
                              value: "specific-days-year",
                              label: "Specific days of the year",
                            },
                            {
                              value: "interval",
                              label: "Some days per period",
                            },
                            { value: "repeat", label: "Repeat" },
                          ].map((option) => (
                            <div
                              key={option.value}
                              className="flex items-center space-x-2"
                            >
                              <input
                                type="radio"
                                id={`recurring-${option.value}`}
                                name="recurringType"
                                value={option.value}
                                checked={
                                  (editingTemplate.recurring?.type ||
                                    "none") === option.value
                                }
                                onChange={(e) =>
                                  setEditingTemplate((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          recurring: {
                                            ...prev.recurring,
                                            type: e.target.value as any,
                                            // Reset other properties when type changes
                                            daysOfWeek:
                                              e.target.value ===
                                              "specific-days-week"
                                                ? [1, 2, 3, 4, 5]
                                                : undefined,
                                            daysOfMonth:
                                              e.target.value ===
                                              "specific-days-month"
                                                ? [1]
                                                : undefined,
                                            daysOfYear:
                                              e.target.value ===
                                              "specific-days-year"
                                                ? ["01-01"]
                                                : undefined,
                                            intervalDays:
                                              e.target.value === "interval"
                                                ? 2
                                                : undefined,
                                            repeatDays:
                                              e.target.value === "repeat"
                                                ? 2
                                                : undefined,
                                            isFlexible: false,
                                            alternatesDays: false,
                                          },
                                        }
                                      : null,
                                  )
                                }
                                className="rounded"
                              />
                              <Label
                                htmlFor={`recurring-${option.value}`}
                                className="text-xs sm:text-sm cursor-pointer"
                              >
                                {option.label}
                              </Label>
                            </div>
                          ))}
                        </div>

                        {/* Specific Days of Week */}
                        {editingTemplate.recurring?.type ===
                          "specific-days-week" && (
                          <div className="space-y-2 pl-4 border-l-2 border-blue-200">
                            <Label className="text-xs font-medium">
                              Days of the Week
                            </Label>
                            <div className="grid grid-cols-4 gap-2">
                              {[
                                "Sun",
                                "Mon",
                                "Tue",
                                "Wed",
                                "Thu",
                                "Fri",
                                "Sat",
                              ].map((day, index) => (
                                <div
                                  key={day}
                                  className="flex items-center space-x-1"
                                >
                                  <input
                                    type="checkbox"
                                    id={`day-${index}`}
                                    checked={
                                      editingTemplate.recurring?.daysOfWeek?.includes(
                                        index,
                                      ) || false
                                    }
                                    onChange={(e) => {
                                      const currentDays =
                                        editingTemplate.recurring?.daysOfWeek ||
                                        [];
                                      const newDays = e.target.checked
                                        ? [...currentDays, index].sort()
                                        : currentDays.filter(
                                            (d) => d !== index,
                                          );
                                      setEditingTemplate((prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              recurring: {
                                                type:
                                                  prev.recurring?.type ||
                                                  "specific-days-week",
                                                ...prev.recurring,
                                                daysOfWeek: newDays,
                                              },
                                            }
                                          : null,
                                      );
                                    }}
                                    className="rounded"
                                  />
                                  <Label
                                    htmlFor={`day-${index}`}
                                    className="text-xs cursor-pointer"
                                  >
                                    {day}
                                  </Label>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Repeat Interval */}
                        {editingTemplate.recurring?.type === "repeat" && (
                          <div className="space-y-2 pl-4 border-l-2 border-green-200">
                            <Label className="text-xs font-medium">
                              Repeat Interval
                            </Label>
                            <div className="flex items-center space-x-2">
                              <span className="text-xs">Every</span>
                              <Input
                                type="number"
                                min="1"
                                max="30"
                                value={
                                  editingTemplate.recurring?.repeatDays || 2
                                }
                                onChange={(e) =>
                                  setEditingTemplate((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          recurring: {
                                            type:
                                              prev.recurring?.type || "repeat",
                                            ...prev.recurring,
                                            repeatDays:
                                              parseInt(e.target.value) || 2,
                                          },
                                        }
                                      : null,
                                  )
                                }
                                className="h-6 w-16 text-xs"
                              />
                              <span className="text-xs">days</span>
                            </div>
                          </div>
                        )}

                        {/* Flexible Option */}
                        {editingTemplate.recurring?.type !== "none" && (
                          <div className="space-y-2 pl-4 border-l-2 border-purple-200">
                            <div className="flex items-center space-x-2">
                              <input
                                type="checkbox"
                                id="flexible-recurring"
                                checked={
                                  editingTemplate.recurring?.isFlexible || false
                                }
                                onChange={(e) =>
                                  setEditingTemplate((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          recurring: {
                                            type:
                                              prev.recurring?.type || "none",
                                            ...prev.recurring,
                                            isFlexible: e.target.checked,
                                          },
                                        }
                                      : null,
                                  )
                                }
                                className="rounded"
                              />
                              <Label
                                htmlFor="flexible-recurring"
                                className="text-xs sm:text-sm cursor-pointer font-medium text-purple-700"
                              >
                                Flexible
                              </Label>
                            </div>
                            <p className="text-xs text-gray-500">
                              It will be shown each day until completed.
                            </p>

                            {editingTemplate.recurring?.type === "repeat" && (
                              <div className="flex items-center space-x-2 mt-2">
                                <input
                                  type="checkbox"
                                  id="alternate-days"
                                  checked={
                                    editingTemplate.recurring?.alternatesDays ||
                                    false
                                  }
                                  onChange={(e) =>
                                    setEditingTemplate((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            recurring: {
                                              type:
                                                prev.recurring?.type ||
                                                "repeat",
                                              ...prev.recurring,
                                              alternatesDays: e.target.checked,
                                            },
                                          }
                                        : null,
                                    )
                                  }
                                  className="rounded"
                                />
                                <Label
                                  htmlFor="alternate-days"
                                  className="text-xs cursor-pointer"
                                >
                                  Alternate days
                                </Label>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end space-x-2 pt-2 sm:pt-4">
                  <Button
                    variant="outline"
                    onClick={() => setEditingTemplate(null)}
                    className="h-8 sm:h-9 text-xs sm:text-sm px-3 sm:px-4"
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={() =>
                      handleSaveTemplate({
                        name: editingTemplate.name,
                        color: editingTemplate.color,
                        category: editingTemplate.category,
                        tags: editingTemplate.tags,
                        isAllDay: editingTemplate.isAllDay,
                        startTime: editingTemplate.startTime,
                        endTime: editingTemplate.endTime,
                        presetDuration: editingTemplate.presetDuration,
                        recurring: editingTemplate.recurring,
                      })
                    }
                    disabled={!editingTemplate.name.trim()}
                    className="h-8 sm:h-9 text-xs sm:text-sm px-3 sm:px-4"
                  >
                    {editingTemplate.id ? "Update" : "Create"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Category Manager Modal */}
        {showCategoryManager && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 sm:p-4">
            <Card className="w-full max-w-md max-h-[90vh] overflow-y-auto">
              <CardHeader>
                <CardTitle className="text-base sm:text-lg">
                  Manage Categories
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 sm:space-y-4 p-3 sm:p-6">
                {/* Categories */}
                <div>
                  <Label className="text-xs sm:text-sm">Categories</Label>
                  <div className="space-y-2 mt-1">
                    {customCategories.map((category) => (
                      <div
                        key={category}
                        className="flex items-center justify-between p-2 bg-blue-50 rounded"
                      >
                        <span className="text-sm">
                          {typeof category === "string" && category.length > 0
                            ? category.charAt(0).toUpperCase() +
                              category.slice(1)
                            : "Unknown"}
                        </span>
                        <button
                          onClick={() => handleRemoveCategory(category)}
                          className="h-6 w-6 text-red-600 hover:text-red-800 hover:bg-red-100 rounded border border-red-300 flex items-center justify-center"
                          title="Remove category"
                        >
                          ❌
                        </button>
                      </div>
                    ))}
                    {customCategories.length === 0 && (
                      <p className="text-sm text-gray-500 italic">
                        No custom categories yet
                      </p>
                    )}
                  </div>
                </div>

                {/* Add New Category */}
                <div>
                  <Label htmlFor="new-category" className="text-xs sm:text-sm">
                    Add New Category
                  </Label>
                  <div className="flex items-center space-x-2 mt-1">
                    <Input
                      id="new-category"
                      placeholder="Enter category name"
                      className="h-8 sm:h-10 text-xs sm:text-sm"
                      onKeyPress={(e) => {
                        if (e.key === "Enter") {
                          const value = e.target.value.trim().toLowerCase();
                          if (value && !allCategories.includes(value)) {
                            handleAddCategory(value);
                            e.target.value = "";
                          }
                        }
                      }}
                    />
                    <Button
                      size="sm"
                      className="h-8 w-8 sm:h-10 sm:w-10 p-0"
                      onClick={(e) => {
                        const input =
                          e.target.parentElement.querySelector("input");
                        const value = input.value.trim().toLowerCase();
                        if (value && !allCategories.includes(value)) {
                          handleAddCategory(value);
                          input.value = "";
                        }
                      }}
                    >
                      <Icon name="plus" className="h-3 w-3 sm:h-4 sm:w-4" />
                    </Button>
                  </div>
                </div>

                <div className="flex justify-end space-x-2 pt-2 sm:pt-4">
                  <Button
                    variant="outline"
                    onClick={() => setShowCategoryManager(false)}
                    className="h-8 sm:h-9 text-xs sm:text-sm px-3 sm:px-4"
                  >
                    Close
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Tag Manager Modal */}
        {showTagManager && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 sm:p-4">
            <Card className="w-full max-w-md max-h-[90vh] overflow-y-auto">
              <CardHeader>
                <CardTitle className="text-base sm:text-lg">
                  Manage Tags
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 sm:space-y-4 p-3 sm:p-6">
                {/* Existing Tags */}
                <div>
                  <Label className="text-xs sm:text-sm">Existing Tags</Label>
                  <div className="flex flex-wrap gap-2 mt-1 max-h-32 sm:max-h-48 overflow-y-auto">
                    {allTags.map((tag) => (
                      <div
                        key={tag}
                        className="flex items-center space-x-1 bg-blue-100 text-blue-800 px-2 py-1 rounded-full text-xs"
                      >
                        <span>{tag}</span>
                        <button
                          onClick={() => handleRemoveTag(tag)}
                          className="ml-1 text-red-600 hover:text-red-800 hover:bg-red-100 rounded-full w-4 h-4 flex items-center justify-center text-xs"
                          title="Remove tag"
                        >
                          ❌
                        </button>
                      </div>
                    ))}
                    {allTags.length === 0 && (
                      <p className="text-sm text-gray-500 italic">
                        No tags yet
                      </p>
                    )}
                  </div>
                </div>

                {/* Add New Tag */}
                <div>
                  <Label htmlFor="new-tag" className="text-xs sm:text-sm">
                    Add New Tag
                  </Label>
                  <div className="flex items-center space-x-2 mt-1">
                    <Input
                      id="new-tag"
                      placeholder="Enter tag name"
                      className="h-8 sm:h-10 text-xs sm:text-sm"
                      onKeyPress={(e) => {
                        if (e.key === "Enter") {
                          const value = e.target.value.trim().toLowerCase();
                          if (value && !allTags.includes(value)) {
                            handleAddTag(value);
                            e.target.value = "";
                          }
                        }
                      }}
                    />
                    <Button
                      size="sm"
                      className="h-8 w-8 sm:h-10 sm:w-10 p-0"
                      onClick={(e) => {
                        const input =
                          e.target.parentElement.querySelector("input");
                        const value = input.value.trim().toLowerCase();
                        if (value && !allTags.includes(value)) {
                          handleAddTag(value);
                          input.value = "";
                        }
                      }}
                    >
                      <Icon name="plus" className="h-3 w-3 sm:h-4 sm:w-4" />
                    </Button>
                  </div>
                </div>

                <div className="flex justify-end space-x-2 pt-2 sm:pt-4">
                  <Button
                    variant="outline"
                    onClick={() => setShowTagManager(false)}
                    className="h-8 sm:h-9 text-xs sm:text-sm px-3 sm:px-4"
                  >
                    Close
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Edit Activity Modal */}
        {editingActivity && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 sm:p-4">
            <Card className="w-full max-w-md max-h-[90vh] overflow-y-auto">
              <CardHeader>
                <CardTitle className="text-base sm:text-lg">
                  Edit Activity: {editingActivity.name}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 sm:space-y-4 p-3 sm:p-6">
                <div>
                  <Label htmlFor="activity-name" className="text-xs sm:text-sm">
                    Activity Name
                  </Label>
                  <Input
                    id="activity-name"
                    value={editingActivity.name}
                    onChange={(e) =>
                      setEditingActivity((prev) =>
                        prev ? { ...prev, name: e.target.value } : null,
                      )
                    }
                    placeholder="Activity name..."
                    className="h-8 sm:h-10 text-xs sm:text-sm mt-1"
                  />
                </div>

                <div>
                  <Label
                    htmlFor="activity-percentage"
                    className="text-xs sm:text-sm"
                  >
                    Time Percentage
                  </Label>
                  <div className="flex items-center space-x-2 mt-1">
                    <Input
                      id="activity-percentage"
                      type="number"
                      min="0"
                      max="100"
                      value={editingActivity.percentage}
                      onChange={(e) =>
                        setEditingActivity((prev) =>
                          prev
                            ? {
                                ...prev,
                                percentage: parseInt(e.target.value) || 0,
                              }
                            : null,
                        )
                      }
                      className="flex-1 h-8 sm:h-10 text-xs sm:text-sm"
                    />
                    <span className="text-xs sm:text-sm text-gray-500">%</span>
                  </div>
                </div>

                <div>
                  <Label
                    htmlFor="activity-duration"
                    className="text-xs sm:text-sm"
                  >
                    Exact Time Duration
                  </Label>
                  <div className="flex items-center space-x-2 mt-1">
                    <Input
                      id="activity-duration"
                      type="number"
                      min="0"
                      value={editingActivity.duration || 0}
                      onChange={(e) => {
                        const valRaw = e.target.value;
                        setEditingActivity((prev) =>
                          prev
                            ? { ...prev, duration: parseInt(valRaw) || 0 }
                            : null,
                        );
                        if (valRaw === "") return; // don't rebalance while clearing field
                        if (isTimerActive || sessionPlanFrozen) return; // only pre-session & editable
                        const newMinutes = parseInt(valRaw) || 0;
                        const activityId = editingActivity.id;
                        setActivities((prev) => {
                          const totalSessionSeconds =
                            calculateTotalSessionMinutes() * 60;
                          if (!totalSessionSeconds) return prev;
                          const idx = prev.findIndex(
                            (a) => a.id === activityId,
                          );
                          if (idx === -1) return prev;
                          const target = prev[idx];
                          if (target.countUp) return prev;
                          const newTargetSecondsRequested = Math.max(
                            0,
                            Math.round(newMinutes * 60),
                          );
                          const getPlanned = (a: any) => {
                            if (typeof a.originalPlannedSeconds === "number")
                              return a.originalPlannedSeconds;
                            if (
                              typeof a.timeRemaining === "number" &&
                              a.timeRemaining > 0
                            )
                              return a.timeRemaining;
                            if (typeof a.percentage === "number")
                              return Math.round(
                                (a.percentage / 100) * totalSessionSeconds,
                              );
                            if (typeof a.duration === "number")
                              return Math.round(a.duration * 60);
                            return 0;
                          };
                          const lockedOthers = prev.filter(
                            (a) =>
                              a.id !== activityId && a.isLocked && !a.countUp,
                          );
                          const lockedOthersSeconds = lockedOthers.reduce(
                            (s, a) => s + getPlanned(a),
                            0,
                          );
                          const maxTargetSeconds = Math.max(
                            0,
                            totalSessionSeconds - lockedOthersSeconds,
                          );
                          const newTargetSeconds = Math.min(
                            newTargetSecondsRequested,
                            maxTargetSeconds,
                          );
                          const unlockedOthers = prev.filter(
                            (a) =>
                              a.id !== activityId && !a.isLocked && !a.countUp,
                          );
                          const sumUnlockedOthersCurrent =
                            unlockedOthers.reduce(
                              (s, a) => s + getPlanned(a),
                              0,
                            );
                          const remainingForUnlockedOthers = Math.max(
                            0,
                            totalSessionSeconds -
                              lockedOthersSeconds -
                              newTargetSeconds,
                          );
                          let redistributed: Record<string, number> = {};
                          if (unlockedOthers.length > 0) {
                            if (sumUnlockedOthersCurrent > 0) {
                              unlockedOthers.forEach((a) => {
                                const base = getPlanned(a);
                                redistributed[a.id] = Math.round(
                                  (base / sumUnlockedOthersCurrent) *
                                    remainingForUnlockedOthers,
                                );
                              });
                            } else {
                              const even = Math.floor(
                                remainingForUnlockedOthers /
                                  unlockedOthers.length,
                              );
                              let remainder =
                                remainingForUnlockedOthers -
                                even * unlockedOthers.length;
                              unlockedOthers.forEach((a, i) => {
                                redistributed[a.id] =
                                  even + (i < remainder ? 1 : 0);
                              });
                            }
                          }
                          const afterSum = Object.values(redistributed).reduce(
                            (s, v) => s + v,
                            0,
                          );
                          let drift = remainingForUnlockedOthers - afterSum;
                          if (drift !== 0 && unlockedOthers.length > 0) {
                            const sign = drift > 0 ? 1 : -1;
                            let i = 0;
                            while (drift !== 0 && i < 5000) {
                              const targetId =
                                unlockedOthers[i % unlockedOthers.length].id;
                              redistributed[targetId] =
                                (redistributed[targetId] || 0) + sign;
                              drift -= sign;
                              i++;
                            }
                          }
                          return prev.map((a) => {
                            if (a.id === activityId) {
                              const pct = totalSessionSeconds
                                ? (newTargetSeconds / totalSessionSeconds) * 100
                                : 0;
                              return {
                                ...a,
                                duration: Math.round(newTargetSeconds / 60),
                                timeRemaining: newTargetSeconds,
                                originalPlannedSeconds: newTargetSeconds,
                                percentage: Math.round(pct * 10) / 10,
                                isCompleted: false,
                              };
                            }
                            if (redistributed[a.id] != null) {
                              const ps = redistributed[a.id];
                              const pct = totalSessionSeconds
                                ? (ps / totalSessionSeconds) * 100
                                : 0;
                              return {
                                ...a,
                                duration: Math.round(ps / 60),
                                timeRemaining: ps,
                                originalPlannedSeconds: ps,
                                percentage: Math.round(pct * 10) / 10,
                                isCompleted: false,
                              };
                            }
                            return a;
                          });
                        });
                      }}
                      className="flex-1 h-8 sm:h-10 text-xs sm:text-sm"
                      placeholder="Enter minutes"
                    />
                    <span className="text-xs sm:text-sm text-gray-500">
                      minutes
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Set exact time in minutes (overrides percentage if set)
                  </p>
                </div>

                <div>
                  <Label
                    htmlFor="activity-color"
                    className="text-xs sm:text-sm"
                  >
                    Color
                  </Label>
                  <div className="flex items-center space-x-2 mt-1">
                    <div
                      className="w-6 h-6 sm:w-8 sm:h-8 rounded-full border-2 border-gray-300 flex-shrink-0"
                      style={{ backgroundColor: editingActivity.color }}
                    />
                    <Input
                      id="activity-color"
                      value={editingActivity.color}
                      onChange={(e) =>
                        setEditingActivity((prev) =>
                          prev ? { ...prev, color: e.target.value } : null,
                        )
                      }
                      placeholder="hsl(220, 70%, 50%)"
                      className="flex-1 h-8 sm:h-10 text-xs sm:text-sm"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setEditingActivity((prev) =>
                          prev
                            ? {
                                ...prev,
                                color: `hsl(${Math.floor(Math.random() * 360)}, 60%, 50%)`,
                              }
                            : null,
                        )
                      }
                      className="h-8 w-8 sm:h-10 sm:w-10 p-0"
                    >
                      <Icon name="dice" className="h-3 w-3 sm:h-4 sm:w-4" />
                    </Button>
                  </div>
                </div>

                <div>
                  <Label className="text-xs sm:text-sm">Add Tags</Label>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {allTags.slice(0, 8).map((tag) => (
                      <Button
                        key={tag}
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          // Add tag functionality here if needed
                          console.log("Add tag:", tag);
                        }}
                        className="h-6 px-2 text-xs"
                      >
                        + {tag}
                      </Button>
                    ))}
                  </div>
                </div>

                <div>
                  <Label className="text-xs sm:text-sm">Add Category</Label>
                  <select
                    value=""
                    onChange={(e) => {
                      if (e.target.value) {
                        // Add category functionality here if needed
                        console.log("Add category:", e.target.value);
                      }
                    }}
                    className="flex h-8 sm:h-10 w-full rounded-md border border-slate-200 bg-transparent px-3 py-1 sm:py-2 text-xs sm:text-sm mt-1"
                  >
                    <option value="">Select a category to add...</option>
                    {allCategories.map((category) => (
                      <option key={category} value={category}>
                        {typeof category === "string" && category.length > 0
                          ? category.charAt(0).toUpperCase() + category.slice(1)
                          : "Unknown"}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex justify-end space-x-2 pt-2 sm:pt-4">
                  <Button
                    variant="outline"
                    onClick={() => setEditingActivity(null)}
                    className="h-8 sm:h-9 text-xs sm:text-sm px-3 sm:px-4"
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={() => {
                      // Save changes to the activity
                      setActivities((prev) =>
                        prev.map((a) =>
                          a.id === editingActivity.id
                            ? { ...a, ...editingActivity }
                            : a,
                        ),
                      );
                      setEditingActivity(null);
                    }}
                    disabled={!editingActivity.name.trim()}
                    className="h-8 sm:h-9 text-xs sm:text-sm px-3 sm:px-4"
                  >
                    Save Changes
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    );
  } catch (error) {
    console.error("ActivityManagementPage error:", error);
    return (
      <div className="min-h-screen bg-gray-50 p-2 sm:p-4 font-sans">
        <div className="max-w-6xl mx-auto">
          <Card>
            <CardHeader>
              <CardTitle className="text-xl text-red-600">
                Error in Activity Management
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p>There was an error rendering the Activity Management page:</p>
              <pre className="bg-red-50 p-2 mt-2 text-sm">
                {error.toString()}
              </pre>
              <Button
                variant="outline"
                onClick={onBackToTimer}
                className="mt-4"
              >
                Back to Timer
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }
};

// FlowmodoroActivity component that behaves like other activities
const FlowmodoroActivity = ({
  flowState,
  scheduledRewardRest = 0,
  settings,
  onTakeBreak,
  onSkipBreak,
  onReset,
  isTimerActive,
  formatTime,
}) => {
  if (!settings.flowmodoroEnabled) return null;
  // In 'drain' mode, hide the card when there's no earned time and not currently on a break
  if (
    settings.flowmodoroMode === "drain" &&
    !flowState.isOnBreak &&
    (flowState.availableRestTime || 0) <= 0 &&
    (flowState.relaxationVaultSeconds || 0) <= 0 &&
    scheduledRewardRest <= 0
  )
    return null;

  const availableMinutes = Math.floor(flowState.availableRestTime / 60);
  const availableSeconds = flowState.availableRestTime % 60;
  const breakMinutes = Math.floor(flowState.breakTimeRemaining / 60);
  const breakSeconds = flowState.breakTimeRemaining % 60;

  const totalEarnedMinutes = Math.floor(flowState.totalEarnedToday / 60);
  const totalEarnedSeconds = flowState.totalEarnedToday % 60;
  const bankAvailable = Math.max(0, flowState.relaxationVaultSeconds || 0);
  const bankScheduled = Math.max(0, scheduledRewardRest || 0);
  const bankTotal = bankAvailable + bankScheduled;
  const bankDisplay = settings.flowmodoroBankDisplayMode || "split";

  // Calculate progress for visual display - always show full bar that fills/drains
  const progressPercentage = flowState.isOnBreak
    ? flowState.initialBreakDuration > 0
      ? (flowState.breakTimeRemaining / flowState.initialBreakDuration) * 100
      : 0 // If no initial duration, show empty
    : 100; // Always full when not on break
  const displayProgress =
    settings.flowmodoroProgressType === "fill"
      ? progressPercentage
      : 100 - progressPercentage;

  const handleFlowmodoroClick = () => {
    if (flowState.isOnBreak) {
      // Stop the break and return unused time to available rest time
      onSkipBreak();
    } else if (flowState.availableRestTime > 0) {
      // Start a break using all available time
      onTakeBreak(flowState.availableRestTime);
    }
    // If no rest time available, do nothing (button shows tooltip explaining why)
  };

  return (
    <div
      className={`relative overflow-hidden flex items-center justify-between p-3 rounded-lg border-2 transition-colors mb-2 ${
        flowState.isOnBreak
          ? "bg-purple-100 border-purple-300"
          : flowState.availableRestTime > 0
            ? "hover:bg-purple-50 border-purple-200 cursor-pointer"
            : "bg-purple-25 border-purple-100"
      }`}
      onClick={handleFlowmodoroClick}
      title={
        flowState.isOnBreak
          ? "Click to skip break and return unused time"
          : flowState.availableRestTime > 0
            ? `Start ${Math.floor(flowState.availableRestTime / 60)}m ${flowState.availableRestTime % 60}s break`
            : bankTotal > 0
              ? `Reward Bank ${formatTime(bankTotal)} total. Open Flowmodoro mode to spend available time.`
              : "No rest time earned yet. Work on activities to earn break time."
      }
    >
      {/* Background progress bar like other activities */}
      {settings.flowmodoroShowProgress && (
        <div
          className="absolute top-0 left-0 h-full opacity-20 transition-all duration-500"
          style={{
            width: `${Math.max(0, Math.min(100, displayProgress))}%`,
            backgroundColor: "#8b5cf6", // purple-500
          }}
        />
      )}

      <div className="flex items-center space-x-4 z-10">
        <div
          className={`w-4 h-4 rounded-full ${flowState.availableRestTime > 0 ? "bg-purple-500" : "bg-gray-300"}`}
        />
        <span className="font-semibold text-purple-800">
          {flowState.isOnBreak ? "Flowmodoro Break" : "Flow Reserve"}
        </span>
        {!flowState.isOnBreak && flowState.availableRestTime === 0 && (
          <span className="text-xs text-gray-500">
            (Start timer to earn time)
          </span>
        )}
      </div>

      <div className="flex items-center space-x-2 z-10">
        {settings.showActivityTime && (
          <span className="text-xs sm:text-sm font-mono text-right">
            {flowState.isOnBreak
              ? formatTime(flowState.breakTimeRemaining)
              : `Quick ${formatTime(flowState.availableRestTime)} · ${
                  bankDisplay === "available"
                    ? `Bank ${formatTime(bankAvailable)} available`
                    : bankDisplay === "mirrored"
                      ? `Bank ${formatTime(bankTotal)} total`
                      : `Bank ${formatTime(bankTotal)} (${formatTime(bankAvailable)} available · ${formatTime(bankScheduled)} scheduled)`
                }`}
          </span>
        )}
      </div>
    </div>
  );
};

// Daily Activity Edit Modal Component
const DailyActivityEditModal = ({
  isOpen,
  onClose,
  activity,
  onSave,
  onDelete,
  isNewActivity,
}) => {
  const [formData, setFormData] = useState({
    name: "",
    color: "hsl(220, 70%, 50%)", // Use HSL instead of bg-classes
    duration: 60,
    percentage: 4.2,
    status: "scheduled",
    subtasks: [] as Subtask[],
    softDeadlineEnabled: false,
    softDeadlineTime: "",
    startTime: "",
    endTime: "",
  });

  const [newSubtaskName, setNewSubtaskName] = useState("");

  useEffect(() => {
    if (activity) {
      setFormData({
        name: activity.name || "",
        color: activity.color || "hsl(220, 70%, 50%)", // Use HSL
        duration: activity.duration || 60,
        percentage: activity.percentage || 4.2,
        status: activity.status || "scheduled",
        subtasks: activity.subtasks || [],
        softDeadlineEnabled: !!activity.softDeadlineEnabled,
        softDeadlineTime: activity.softDeadlineTime || "",
        startTime: activity.startTime || "",
        endTime: activity.endTime || "",
      });
    }
  }, [activity]);

  // Use HSL colors that match the system
  const colorOptions = [
    { name: "Blue", value: "hsl(220, 70%, 50%)" },
    { name: "Green", value: "hsl(120, 60%, 50%)" },
    { name: "Purple", value: "hsl(280, 60%, 50%)" },
    { name: "Red", value: "hsl(0, 70%, 50%)" },
    { name: "Orange", value: "hsl(30, 80%, 50%)" },
    { name: "Pink", value: "hsl(320, 60%, 50%)" },
    { name: "Indigo", value: "hsl(250, 70%, 50%)" },
    { name: "Yellow", value: "hsl(60, 80%, 50%)" },
    { name: "Teal", value: "hsl(180, 60%, 50%)" },
    { name: "Gray", value: "hsl(0, 0%, 50%)" },
  ];

  const handleDurationChange = (duration) => {
    const percentage = ((duration / (24 * 60)) * 100).toFixed(1);
    setFormData((prev) => ({
      ...prev,
      duration,
      percentage: parseFloat(percentage),
    }));
  };

  const addSubtask = () => {
    if (!newSubtaskName.trim()) return;

    const newSubtask = {
      id: `subtask-${Date.now()}`,
      name: newSubtaskName.trim(),
      completed: false,
      createdAt: new Date(),
    };

    setFormData((prev) => ({
      ...prev,
      subtasks: [...prev.subtasks, newSubtask],
    }));
    setNewSubtaskName("");
  };

  const removeSubtask = (subtaskId) => {
    setFormData((prev) => ({
      ...prev,
      subtasks: prev.subtasks.filter((subtask) => subtask.id !== subtaskId),
    }));
  };

  const toggleSubtask = (subtaskId) => {
    setFormData((prev) => ({
      ...prev,
      subtasks: prev.subtasks.map((subtask) =>
        subtask.id === subtaskId
          ? { ...subtask, completed: !subtask.completed }
          : subtask,
      ),
    }));
  };

  const handleSave = () => {
    const updatedActivity = {
      ...activity,
      ...formData,
      id: activity?.id || `activity-${Date.now()}`,
    };
    onSave(updatedActivity);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl mx-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-6 border-b border-gray-200">
          <h2 className="text-xl font-semibold text-gray-900">
            {isNewActivity ? "Add New Activity" : "Edit Activity"}
          </h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="h-8 w-8 p-0"
          >
            <Icon name="x" className="h-4 w-4" />
          </Button>
        </div>

        <div className="p-6 space-y-6">
          {/* Activity Name */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Activity Name
            </label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="Enter activity name..."
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Color Selection */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Color Theme
            </label>
            <div className="grid grid-cols-5 gap-2">
              {colorOptions.map((color) => (
                <button
                  key={color.value}
                  onClick={() =>
                    setFormData((prev) => ({ ...prev, color: color.value }))
                  }
                  className={`p-3 rounded-lg border-2 transition-all ${
                    formData.color === color.value
                      ? "border-blue-500 ring-2 ring-blue-200"
                      : "border-gray-200 hover:border-gray-300"
                  }`}
                >
                  <div
                    className="w-6 h-6 rounded-full mx-auto mb-1"
                    style={{ backgroundColor: color.value }}
                  ></div>
                  <div className="text-xs text-gray-600">{color.name}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Duration Settings */}
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Duration (minutes)
              </label>
              <input
                type="number"
                value={formData.duration}
                onChange={(e) =>
                  handleDurationChange(parseInt(e.target.value) || 60)
                }
                min="15"
                max="480"
                step="15"
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="text-xs text-gray-500 mt-1">
                {Math.floor(formData.duration / 60)}h {formData.duration % 60}m
                ({Math.round((formData.duration / (24 * 60)) * 100 * 10) / 10}%
                of day)
              </div>
            </div>
          </div>

          {/* Subtasks Management */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Subtasks ({formData.subtasks.filter((s) => s.completed).length}/
              {formData.subtasks.length} completed)
            </label>

            {/* Add new subtask */}
            <div className="flex gap-2 mb-3">
              <input
                type="text"
                value={newSubtaskName}
                onChange={(e) => setNewSubtaskName(e.target.value)}
                placeholder="Add a subtask..."
                className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                onKeyPress={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addSubtask();
                  }
                }}
              />
              <Button
                onClick={addSubtask}
                disabled={!newSubtaskName.trim()}
                size="sm"
                className="px-4"
              >
                <Icon name="plus" className="h-4 w-4" />
              </Button>
            </div>

            {/* Subtasks list */}
            <div className="space-y-2 max-h-32 overflow-y-auto">
              {formData.subtasks.map((subtask) => (
                <div
                  key={subtask.id}
                  className={`flex items-center gap-2 p-2 rounded-lg border ${
                    subtask.completed
                      ? "bg-green-50 border-green-200"
                      : "bg-gray-50 border-gray-200"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={subtask.completed}
                    onChange={() => toggleSubtask(subtask.id)}
                    className="h-4 w-4 rounded text-green-600 focus:ring-green-500"
                  />
                  <span
                    className={`flex-1 text-sm ${
                      subtask.completed
                        ? "line-through text-green-700"
                        : "text-gray-700"
                    }`}
                  >
                    {subtask.name}
                  </span>
                  <button
                    onClick={() => removeSubtask(subtask.id)}
                    className="text-red-500 hover:text-red-700 p-1"
                    title="Remove subtask"
                  >
                    <Icon name="x" className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {formData.subtasks.length === 0 && (
                <div className="text-sm text-gray-500 italic p-2 text-center">
                  No subtasks added yet
                </div>
              )}
            </div>
          </div>

          {/* Soft Deadline (Optional) */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Soft Deadline (optional)
            </label>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={formData.softDeadlineEnabled}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      softDeadlineEnabled: e.target.checked,
                    }))
                  }
                />
                Enable
              </label>
              <input
                type="time"
                value={formData.softDeadlineTime}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    softDeadlineTime: e.target.value,
                  }))
                }
                disabled={!formData.softDeadlineEnabled}
                className="px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              />
              <span className="text-xs text-gray-500">
                Visual urgency and time-left adapt near this time
              </span>
            </div>
          </div>

          {/* Optional Time Window Overrides */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Time Window Overrides (optional)
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-gray-600 mb-1">
                  Start Time
                </label>
                <input
                  type="time"
                  value={formData.startTime}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      startTime: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-600 mb-1">
                  End Time
                </label>
                <input
                  type="time"
                  value={formData.endTime}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      endTime: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                />
              </div>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              If provided, these override the template window for this activity.
            </p>
          </div>

          {/* Status (for existing activities) */}
          {!isNewActivity && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Status
              </label>
              <select
                value={formData.status}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, status: e.target.value }))
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="scheduled">Scheduled</option>
                <option value="active">Active</option>
                <option value="completed">Completed</option>
                <option value="overtime">Overtime</option>
              </select>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-6 border-t border-gray-200">
          <div>
            {!isNewActivity && (
              <Button
                variant="destructive"
                onClick={() => onDelete(activity.id)}
                className="mr-2"
              >
                <Icon name="trash" className="h-4 w-4 mr-2" />
                Delete Activity
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={!formData.name.trim()}>
              {isNewActivity ? "Add Activity" : "Save Changes"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

// Standalone Flowmodoro Mode Component
const FlowmodoroMode = ({
  flowmodoroState,
  scheduledRewardRest,
  onTakeBreak,
  onSkipBreak,
  onReset,
  onResetVault,
  formatTime,
  settings,
}) => {
  const [customSource, setCustomSource] = useState<
    "reserve" | "vault" | "combined" | null
  >(null);
  const [customBreakMinutes, setCustomBreakMinutes] = useState("");
  const [customBreakSeconds, setCustomBreakSeconds] = useState("");
  const quickSeconds = Math.max(0, flowmodoroState.availableRestTime || 0);
  const vaultSeconds = Math.max(0, flowmodoroState.relaxationVaultSeconds || 0);
  const scheduledSeconds = Math.max(0, scheduledRewardRest || 0);
  const bankTotalSeconds = vaultSeconds + scheduledSeconds;
  const quickCap = Math.max(
    0,
    (settings.flowmodoroQuickReserveMinutes || 0) * 60,
  );
  const vaultCap = Math.max(
    0,
    (settings.flowmodoroRelaxationVaultMaxMinutes || 0) * 60,
  );
  const vaultIsFull = vaultCap > 0 && bankTotalSeconds >= vaultCap;
  const bankGoal = Math.max(0, (settings.flowmodoroBankGoalMinutes || 0) * 60);
  const goalReached = bankGoal > 0 && bankTotalSeconds >= bankGoal;
  const bankDisplayMode = settings.flowmodoroBankDisplayMode || "split";
  const nextReset = nextFlowRewardResetAt(
    new Date(),
    settings.flowmodoroRelaxationVaultExpiry || "never",
    settings.flowmodoroResetStartTime || "06:00",
  );
  const sourceMaximum = (source) =>
    source === "reserve"
      ? quickSeconds
      : source === "vault"
        ? vaultSeconds
        : quickSeconds + vaultSeconds;
  const sourceLabel = (source) =>
    source === "reserve"
      ? "Quick Break"
      : source === "vault"
        ? "Vault Rest"
        : "Combined";
  const startAll = (source) => {
    const duration = sourceMaximum(source);
    if (duration > 0) onTakeBreak(duration, source);
  };
  const startCustom = () => {
    if (!customSource) return;
    const duration =
      Math.max(0, Number(customBreakMinutes) || 0) * 60 +
      Math.min(59, Math.max(0, Number(customBreakSeconds) || 0));
    if (duration <= 0 || duration > sourceMaximum(customSource)) return;
    onTakeBreak(duration, customSource);
    setCustomSource(null);
    setCustomBreakMinutes("");
    setCustomBreakSeconds("");
  };
  const activeFunding = flowmodoroState.activeBreakFunding;
  const activeSource =
    activeFunding?.vaultSeconds > 0 && activeFunding?.reserveSeconds > 0
      ? "Combined"
      : activeFunding?.vaultSeconds > 0
        ? "Vault Rest"
        : "Quick Break";

  return (
    <div className="ts-flowmodoro-workspace mx-auto max-w-4xl space-y-3 p-2 sm:space-y-4 sm:p-4">
      <div className="text-center">
        <h2 className="text-xl sm:text-2xl font-bold bg-gradient-to-r from-purple-600 to-green-600 bg-clip-text text-transparent">
          🌟 Flowmodoro Mode
        </h2>
        <p className="text-gray-600 text-sm px-2 mt-1">
          Quick pauses stay ready. Overflow is banked for longer rest later.
        </p>
      </div>

      {flowmodoroState.isOnBreak && (
        <Card className="ts-flowmodoro-break border-2 border-purple-300 bg-gradient-to-r from-purple-50 to-green-50">
          <CardContent className="p-4 sm:p-6 text-center">
            <div className="space-y-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-purple-700">
                {activeSource} ·{" "}
                {flowmodoroState.activeBreakBehavior === "drain"
                  ? "activities continue"
                  : "activities postponed"}
              </div>
              <div
                className="text-5xl sm:text-6xl font-mono font-bold text-purple-700"
                style={{ fontVariantNumeric: "tabular-nums" }}
                aria-label={`${activeSource} remaining ${formatTime(
                  flowmodoroState.breakTimeRemaining,
                )}`}
              >
                {formatTime(flowmodoroState.breakTimeRemaining)}
              </div>
              <p className="text-sm text-gray-600">
                Stop early to return unused time to its original balance.
              </p>
              <Button
                onClick={onSkipBreak}
                size="lg"
                className="w-full sm:w-auto bg-orange-600 hover:bg-orange-700"
              >
                <Icon name="x" className="w-5 h-5 mr-2" />
                Stop & return unused time
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {!flowmodoroState.isOnBreak && (
        <>
          <div className="ts-flowmodoro-balances grid grid-cols-2 gap-2 sm:gap-3">
            <Card className="border-2 border-green-200">
              <CardContent className="p-3 sm:p-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-green-700">
                  Quick Break
                </div>
                <div className="text-2xl sm:text-3xl font-bold text-green-700 tabular-nums mt-1">
                  {formatTime(quickSeconds)}
                </div>
                <div className="h-2 rounded-full bg-green-100 overflow-hidden mt-2">
                  <div
                    className="h-full bg-green-500"
                    style={{
                      width: `${
                        quickCap > 0
                          ? Math.min(100, (quickSeconds / quickCap) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
                <div className="text-[11px] text-gray-500 mt-1">
                  {quickCap > 0
                    ? `${formatTime(quickCap)} capacity`
                    : "Unlimited capacity"}
                </div>
              </CardContent>
            </Card>
            <Card
              className={`border-2 ${
                vaultIsFull ? "border-amber-300" : "border-violet-200"
              }`}
            >
              <CardContent className="p-3 sm:p-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-violet-700">
                  Reward Bank
                </div>
                <div className="text-2xl sm:text-3xl font-bold text-violet-700 tabular-nums mt-1">
                  {formatTime(
                    bankDisplayMode === "available"
                      ? vaultSeconds
                      : bankTotalSeconds,
                  )}
                </div>
                <div className="text-[11px] text-gray-500 mt-2">
                  {bankDisplayMode === "split"
                    ? `Available ${formatTime(vaultSeconds)} · Scheduled ${formatTime(scheduledSeconds)}`
                    : bankDisplayMode === "mirrored"
                      ? `Shared total · ${formatTime(scheduledSeconds)} in Reward Rest`
                      : "Available to spend"}
                </div>
                {bankGoal > 0 && (
                  <div className="mt-2">
                    <div className="h-1.5 overflow-hidden rounded-full bg-violet-100">
                      <div
                        className="h-full bg-violet-500"
                        style={{
                          width: `${Math.min(100, (bankTotalSeconds / bankGoal) * 100)}%`,
                        }}
                      />
                    </div>
                    <div
                      className={`mt-1 text-[11px] ${goalReached ? "font-semibold text-emerald-700" : "text-gray-500"}`}
                    >
                      {goalReached
                        ? `Goal reached · ${formatTime(bankGoal)}`
                        : `${formatTime(bankTotalSeconds)} / ${formatTime(bankGoal)} goal`}
                    </div>
                  </div>
                )}
                <div className="text-[11px] text-gray-500 mt-1">
                  {vaultCap > 0
                    ? `${formatTime(vaultCap)} hard maximum`
                    : "Unlimited hard maximum"}
                </div>
                <div
                  className={`text-[11px] mt-1 ${
                    vaultIsFull
                      ? "font-semibold text-amber-700"
                      : "text-gray-500"
                  }`}
                >
                  {vaultIsFull
                    ? "Bank full — new overflow is not stored"
                    : nextReset
                      ? `Resets ${nextReset.toLocaleString()}`
                      : "Does not expire"}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="ts-flowmodoro-source-panel border-2 border-slate-200">
            <CardContent className="p-3 sm:p-4 space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {(["reserve", "vault", "combined"] as const).map((source) => (
                  <Button
                    key={source}
                    variant={source === "reserve" ? "default" : "outline"}
                    className="h-11 px-2 text-xs sm:text-sm"
                    disabled={sourceMaximum(source) <= 0}
                    onClick={() => startAll(source)}
                  >
                    {sourceLabel(source)}
                  </Button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(["reserve", "vault", "combined"] as const).map((source) => (
                  <Button
                    key={source}
                    variant={customSource === source ? "secondary" : "ghost"}
                    className="h-10 px-1 text-xs"
                    disabled={sourceMaximum(source) <= 0}
                    onClick={() =>
                      setCustomSource((current) =>
                        current === source ? null : source,
                      )
                    }
                  >
                    Custom {sourceLabel(source)}
                  </Button>
                ))}
              </div>

              {customSource && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 space-y-2">
                  <div className="text-sm font-semibold text-blue-900">
                    Custom {sourceLabel(customSource)}
                  </div>
                  <div className="grid grid-cols-[1fr_auto_1fr_auto] items-end gap-2">
                    <label className="text-xs text-gray-700">
                      Minutes
                      <Input
                        inputMode="numeric"
                        type="number"
                        min="0"
                        value={customBreakMinutes}
                        onChange={(event) =>
                          setCustomBreakMinutes(event.target.value)
                        }
                        className="mt-1 h-11 text-center"
                      />
                    </label>
                    <span className="pb-3">:</span>
                    <label className="text-xs text-gray-700">
                      Seconds
                      <Input
                        inputMode="numeric"
                        type="number"
                        min="0"
                        max="59"
                        value={customBreakSeconds}
                        onChange={(event) =>
                          setCustomBreakSeconds(event.target.value)
                        }
                        className="mt-1 h-11 text-center"
                      />
                    </label>
                    <Button className="h-11" onClick={startCustom}>
                      Start
                    </Button>
                  </div>
                  <p className="text-xs text-blue-700">
                    Available from this source:{" "}
                    {formatTime(sourceMaximum(customSource))}
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 border-t pt-3">
                <div className="text-xs text-gray-500">
                  Earned today: {formatTime(flowmodoroState.totalEarnedToday)}
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={quickSeconds <= 0}
                    onClick={onReset}
                  >
                    Reset Quick
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={bankTotalSeconds <= 0}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Reset the Reward Bank and remove scheduled Reward Rest? Remaining Session time will be restored to activities. Quick Reserve is not affected.",
                        )
                      )
                        onResetVault();
                    }}
                    className="text-red-600"
                  >
                    Reset Bank
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {!flowmodoroState.isOnBreak && (
        <Card className="ts-flowmodoro-accounting border-2 border-gray-200 bg-gray-50">
          <CardContent className="p-3 text-sm text-gray-600">
            Quick Reserve fills first. Once full, every new reward second moves
            into the Relaxation Vault. Neither balance changes your Session Time
            Vault or Predicted End.
          </CardContent>
        </Card>
      )}
    </div>
  );
};
const SingleActivityMode = ({
  singleState,
  onStart,
  onPause,
  onComplete,
  onCancel,
  flowmodoroState,
  formatTime,
  settings,
  recentActivities = [],
}) => {
  const [activityName, setActivityName] = useState("");
  const [newActivityName, setNewActivityName] = useState("");
  const [currentElapsed, setCurrentElapsed] = useState(0);
  const [totalSessionTime, setTotalSessionTime] = useState(0); // Accumulated time across all chained activities
  const [currentChainLength, setCurrentChainLength] = useState(0);
  const isPaused = Boolean(singleState.isPaused);
  const [showNewActivityInput, setShowNewActivityInput] = useState(false);

  const refreshElapsed = useCallback(() => {
    const elapsed = elapsedSecondsAt({
      accumulatedSeconds: singleState.elapsedSeconds,
      startedAt: singleState.startTime,
      running: singleState.isActive && !isPaused,
    });
    setCurrentElapsed(elapsed);
    const baseTime = singleState.chain.reduce((sum, activity, index) => {
      if (index >= singleState.chain.length - singleState.currentChainStreak) {
        return sum + activity.duration;
      }
      return sum;
    }, 0);
    setTotalSessionTime(baseTime + elapsed);
  }, [singleState, isPaused]);
  useElapsedScheduler({
    enabled: singleState.isActive && !isPaused,
    onElapsed: refreshElapsed,
  });
  useEffect(refreshElapsed, [refreshElapsed]);

  // Update current chain length
  useEffect(() => {
    setCurrentChainLength(singleState.currentChainStreak);
  }, [singleState.currentChainStreak]);

  // Calculate flowmodoro reward with chain multiplier and dynamic scaling
  const calculateFlowmodoroReward = (elapsedSeconds, chainMultiplier = 1) => {
    // Dynamic scaling based on task length - shorter tasks get better early rewards
    const taskLengthMinutes = Math.floor(elapsedSeconds / 60);

    // Base scaling from configured ratio to 1:1 over configured max progress time, but influenced by task patterns
    const maxSeconds = (settings?.flowmodoroMaxProgressMinutes || 30) * 60; // Configurable minutes cap
    const cappedSeconds = Math.min(elapsedSeconds, maxSeconds);

    // Calculate base reward with dynamic efficiency curve
    let totalReward = 0;
    for (
      let second = 1;
      second <= elapsedSeconds && second <= maxSeconds;
      second++
    ) {
      const scaleFactor = second / maxSeconds;

      // Dynamic ratio based on task length patterns
      const baseConfigRatio = Math.max(
        1,
        Math.min(60, settings?.flowmodoroRatio || 5),
      );
      let baseRatio = baseConfigRatio;
      if (taskLengthMinutes <= 5) {
        // Short tasks: Better early rewards (ratio-1:1 to 1:1)
        baseRatio = Math.max(
          1,
          baseConfigRatio - 1 - (baseConfigRatio - 2) * scaleFactor,
        );
      } else if (taskLengthMinutes <= 15) {
        // Medium tasks: Standard scaling (ratio:1 to 1:1)
        baseRatio = Math.max(
          1,
          baseConfigRatio - (baseConfigRatio - 1) * scaleFactor,
        );
      } else {
        // Long tasks: Slower early rewards (ratio+1:1 to 1:1)
        baseRatio = Math.max(
          1,
          baseConfigRatio + 1 - baseConfigRatio * scaleFactor,
        );
      }

      totalReward += 1 / Math.max(baseRatio, 1.0);
    }

    // Add remaining seconds at 1:1 ratio if over 30 minutes
    if (elapsedSeconds > maxSeconds) {
      totalReward += elapsedSeconds - maxSeconds;
    }

    // Chain multiplier with diminishing returns to prevent runaway accumulation
    const effectiveChain = Math.min(chainMultiplier, 10); // Cap chain at 10 for multiplier calculation
    const multiplier =
      1 + effectiveChain * 0.08 * Math.pow(0.95, effectiveChain); // Diminishing returns

    // Additional bonus for chain diversity (different task lengths)
    const diversityBonus = chainMultiplier > 2 ? 1.1 : 1.0;

    return Math.floor(totalReward * multiplier * diversityBonus);
  };

  // Calculate current ratio with dynamic scaling
  const calculateCurrentRatio = (seconds, chainBonus = 0) => {
    const maxSeconds = (settings?.flowmodoroMaxProgressMinutes || 30) * 60; // Configurable minutes
    const cappedSeconds = Math.min(seconds, maxSeconds);
    const scaleFactor = cappedSeconds / maxSeconds;
    const taskLengthMinutes = Math.floor(seconds / 60);

    // Dynamic base ratio
    const baseConfigRatio = Math.max(
      1,
      Math.min(60, settings?.flowmodoroRatio || 5),
    );
    let baseRatio = baseConfigRatio;
    if (taskLengthMinutes <= 5) {
      baseRatio = Math.max(
        1,
        baseConfigRatio - 1 - (baseConfigRatio - 2) * scaleFactor,
      );
    } else if (taskLengthMinutes <= 15) {
      baseRatio = Math.max(
        1,
        baseConfigRatio - (baseConfigRatio - 1) * scaleFactor,
      );
    } else {
      baseRatio = Math.max(
        1,
        baseConfigRatio + 1 - baseConfigRatio * scaleFactor,
      );
    }

    // Chain bonus with diminishing returns
    const effectiveChain = Math.min(chainBonus, 10);
    const improvement = effectiveChain * 0.05 * Math.pow(0.9, effectiveChain);

    return Math.max(baseRatio - improvement, 1.0);
  };

  const currentReward = calculateFlowmodoroReward(
    currentElapsed,
    currentChainLength,
  );
  const currentRatio = calculateCurrentRatio(
    currentElapsed,
    currentChainLength,
  );

  const handleStart = () => {
    if (activityName.trim()) {
      onStart(activityName.trim());
      setActivityName("");
    }
  };

  const handleNewActivity = () => {
    if (newActivityName.trim()) {
      // Complete current activity and immediately start new one (chaining)
      // IMPORTANT: Only reward the current activity's elapsed time, not the total session time
      const reward = calculateFlowmodoroReward(
        currentElapsed,
        currentChainLength,
      ); // Use current activity time only
      onComplete(reward, true, newActivityName.trim()); // Pass new activity name for chaining
      setNewActivityName("");
      setShowNewActivityInput(false);
      // Note: totalSessionTime continues accumulating, currentElapsed resets to 0 for new activity
    }
  };

  const handlePause = () => {
    onPause();
  };

  const handleComplete = () => {
    const reward = calculateFlowmodoroReward(
      currentElapsed,
      currentChainLength,
    );
    onComplete(reward);
    setTotalSessionTime(0);
  };

  const handleCancel = () => {
    onCancel();
    setTotalSessionTime(0);
  };

  const handleResetChain = () => {
    if (
      confirm(
        "Reset flow chain? This will clear your current chain progress but keep any earned flowmodoro time.",
      )
    ) {
      // Reset chain but keep accumulated flowmodoro time
      onCancel(true); // Pass true to indicate chain reset only
      setTotalSessionTime(0);
    }
  };

  const handleKeyPress = (e) => {
    if (e.key === "Enter" && !singleState.isActive) {
      handleStart();
    }
  };

  const handleNewActivityKeyPress = (e) => {
    if (e.key === "Enter") {
      handleNewActivity();
    }
    if (e.key === "Escape") {
      setShowNewActivityInput(false);
      setNewActivityName("");
    }
  };

  // Format time for display (hours:minutes:seconds for long durations)
  const formatElapsedTime = (seconds) => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    }
    return `${minutes}:${String(secs).padStart(2, "0")}`;
  };

  // Enhanced chain visualization with flow connection and task pattern analysis
  const renderEnhancedChain = () => {
    const recentChain = singleState.chain.slice(-8); // Show last 8 activities

    // Analyze task patterns for visual feedback
    const getTaskLengthCategory = (duration) => {
      const minutes = Math.floor(duration / 60);
      if (minutes <= 5)
        return { category: "short", color: "#10b981", icon: "⚡" };
      if (minutes <= 15)
        return { category: "medium", color: "#3b82f6", icon: "💎" };
      return { category: "long", color: "#8b5cf6", icon: "🏆" };
    };

    return (
      <Card className="mt-4 sm:mt-6">
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
            <CardTitle className="text-base sm:text-lg font-semibold">
              Flow Chain
            </CardTitle>
            <div className="flex flex-wrap gap-2 sm:gap-4 text-xs sm:text-sm text-gray-600">
              <span>
                Chain:{" "}
                <span className="font-bold text-purple-600">
                  {currentChainLength}
                </span>
              </span>
              <span>
                Total:{" "}
                <span className="font-bold text-purple-600">
                  {singleState.chain.length}
                </span>
              </span>
              <span className="hidden sm:inline">
                Multiplier:{" "}
                <span className="font-bold text-green-600">
                  {(
                    1 +
                    Math.min(currentChainLength, 10) *
                      0.08 *
                      Math.pow(0.95, currentChainLength)
                  ).toFixed(2)}
                  x
                </span>
              </span>
              {!singleState.isActive && singleState.chain.length > 0 && (
                <Button
                  onClick={handleResetChain}
                  variant="outline"
                  size="sm"
                  className="border-purple-300 text-purple-600 hover:bg-purple-50 px-2 py-1 text-xs"
                  title="Reset chain but keep flowmodoro time"
                >
                  <Icon name="refresh" className="w-3 h-3 mr-1" />
                  Reset
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="min-h-16 sm:min-h-20 p-2 sm:p-4 bg-gray-50 rounded-lg overflow-x-auto">
            {singleState.chain.length === 0 ? (
              <div className="text-center text-gray-500 italic py-4 sm:py-8">
                🔗 Start your first activity to begin building your Flow Chain!
                <br />
                <span className="text-xs mt-2 block">
                  Mix short & long tasks for optimal rewards
                </span>
              </div>
            ) : (
              <div className="space-y-2 sm:space-y-3">
                <div className="flex items-center gap-1 sm:gap-2 overflow-x-auto pb-2">
                  {recentChain.map((activity, index) => {
                    const taskInfo = getTaskLengthCategory(activity.duration);
                    const isInCurrentChain = currentChainLength > index;

                    return (
                      <div
                        key={index}
                        className="flex items-center flex-shrink-0"
                      >
                        <div
                          className="w-8 h-8 sm:w-10 sm:h-10 md:w-12 md:h-12 rounded-full flex items-center justify-center text-xs font-bold text-white shadow-lg transition-all duration-300 hover:scale-110 cursor-pointer relative"
                          style={{
                            background: `linear-gradient(135deg, ${taskInfo.color}, #06b6d4)`,
                            boxShadow: isInCurrentChain
                              ? "0 0 15px rgba(139, 92, 246, 0.6)"
                              : "0 0 8px rgba(139, 92, 246, 0.3)",
                            border: isInCurrentChain
                              ? "2px solid #10b981"
                              : "1px solid #e5e7eb",
                          }}
                          title={`${activity.name} - ${Math.floor(activity.duration / 60)}m ${activity.duration % 60}s (${taskInfo.category})`}
                        >
                          {taskInfo.icon}
                          {isInCurrentChain && (
                            <div className="absolute -top-1 -right-1 w-3 h-3 sm:w-4 sm:h-4 bg-green-500 rounded-full text-[8px] sm:text-[10px] flex items-center justify-center">
                              ⚡
                            </div>
                          )}
                        </div>
                        {index < recentChain.length - 1 && (
                          <div
                            className={`w-3 sm:w-4 md:w-6 h-0.5 sm:h-1 rounded mx-1 transition-all duration-300 ${
                              isInCurrentChain
                                ? "bg-gradient-to-r from-green-500 to-emerald-400"
                                : "bg-gradient-to-r from-purple-300 to-blue-300"
                            }`}
                          />
                        )}
                      </div>
                    );
                  })}
                  {singleState.chain.length > 8 && (
                    <div className="text-xs text-gray-500 ml-1 sm:ml-2 px-1 sm:px-2 py-1 bg-gray-200 rounded flex-shrink-0">
                      +{singleState.chain.length - 8}
                    </div>
                  )}
                </div>

                {/* Task pattern legend */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-4 text-xs text-gray-600 pt-2 border-t border-gray-200">
                  <div className="flex items-center gap-1 justify-center sm:justify-start">
                    <div className="w-2 h-2 sm:w-3 sm:h-3 rounded-full bg-green-500"></div>
                    <span className="text-[10px] sm:text-xs">
                      ⚡ Short (≤5m)
                    </span>
                  </div>
                  <div className="flex items-center gap-1 justify-center sm:justify-start">
                    <div className="w-2 h-2 sm:w-3 sm:h-3 rounded-full bg-blue-500"></div>
                    <span className="text-[10px] sm:text-xs">
                      💎 Medium (6-15m)
                    </span>
                  </div>
                  <div className="flex items-center gap-1 justify-center sm:justify-start">
                    <div className="w-2 h-2 sm:w-3 sm:h-3 rounded-full bg-purple-500"></div>
                    <span className="text-[10px] sm:text-xs">
                      🏆 Long (15m+)
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="max-w-4xl mx-auto p-2 sm:p-4 md:p-6 space-y-3 sm:space-y-4 md:space-y-6">
      {/* Header */}
      <div className="text-center">
        <h2 className="text-xl sm:text-2xl md:text-3xl font-bold bg-gradient-to-r from-purple-600 to-blue-600 bg-clip-text text-transparent mb-2">
          Single Activity Mode
        </h2>
        <p className="text-gray-600 text-sm sm:text-base md:text-lg px-2">
          Continuous flow timer with activity chaining. Chain activities for
          better flowmodoro rewards!
          <br className="hidden sm:block" />
          <span className="text-xs sm:text-sm text-green-600 font-medium">
            ⚡ Dynamic scaling adapts to your task patterns!
          </span>
        </p>
      </div>

      {/* Task Input Section */}
      {!singleState.isActive && (
        <Card className="border-2 border-purple-200 hover:border-purple-300 transition-colors">
          <CardHeader>
            <CardTitle className="text-lg sm:text-xl text-gray-800">
              What are you working on?
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col sm:flex-row space-y-2 sm:space-y-0 sm:space-x-3">
              <Input
                type="text"
                placeholder="Enter a quick task or activity..."
                value={activityName}
                onChange={(e) => setActivityName(e.target.value)}
                onKeyPress={handleKeyPress}
                className="flex-1 text-sm sm:text-base md:text-lg p-3 sm:p-4 border-2 focus:border-purple-400"
                maxLength={100}
                autoFocus
              />
              <Button
                onClick={handleStart}
                disabled={!activityName.trim()}
                className="w-full sm:w-auto sm:min-w-36 text-sm sm:text-base md:text-lg px-4 sm:px-6 py-3 sm:py-4 bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-700 hover:to-blue-700"
                size="lg"
              >
                <Icon name="play" className="w-4 h-4 sm:w-5 sm:h-5 mr-2" />
                Start Activity
              </Button>
            </div>
            {recentActivities.length > 0 && (
              <div className="mt-3" aria-label="Recent activities">
                <div className="mb-1 text-xs font-medium text-gray-500">
                  Recent
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {recentActivities.map((activity) => (
                    <button
                      key={activity.id}
                      type="button"
                      onClick={() => onStart(activity.name, activity.id)}
                      className="min-h-11 shrink-0 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <span
                        className="mr-2 inline-block h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: activity.color }}
                      />
                      {activity.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Timer Section */}
      {singleState.isActive && (
        <Card className="border-2 border-purple-300">
          <CardContent className="p-4 sm:p-6 md:p-8 text-center">
            <div className="space-y-4 sm:space-y-6 md:space-y-8">
              <div>
                <h3 className="text-xs sm:text-sm font-medium text-gray-500 uppercase tracking-wide mb-2">
                  Current Activity
                </h3>
                <div className="text-xl sm:text-2xl md:text-3xl font-bold text-purple-600 min-h-8 sm:min-h-10 md:min-h-12 flex items-center justify-center px-2">
                  {singleState.activityName}
                </div>
                {currentChainLength > 0 && (
                  <div className="mt-2 text-xs sm:text-sm text-green-600 font-medium">
                    🔗 Chained #{currentChainLength + 1} •{" "}
                    {(
                      1 +
                      Math.min(currentChainLength, 10) *
                        0.08 *
                        Math.pow(0.95, currentChainLength)
                    ).toFixed(2)}
                    x Multiplier
                  </div>
                )}
              </div>

              <div className="relative">
                <div
                  aria-label="Single activity elapsed time"
                  className={`text-4xl sm:text-6xl md:text-8xl font-mono font-bold transition-all duration-300 ${isPaused ? "text-orange-500" : "text-gray-900"}`}
                  style={{
                    fontVariantNumeric: "tabular-nums",
                    textShadow: isPaused
                      ? "0 0 20px rgba(249, 115, 22, 0.3)"
                      : "0 0 20px rgba(139, 92, 246, 0.3)",
                  }}
                >
                  {formatElapsedTime(currentElapsed)}
                </div>
                {totalSessionTime > currentElapsed && (
                  <div className="text-sm sm:text-base md:text-lg text-purple-600 font-medium mt-2">
                    Total Flow: {formatElapsedTime(totalSessionTime)}
                  </div>
                )}
                {isPaused && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="bg-orange-500 text-white px-3 sm:px-4 py-1 sm:py-2 rounded-lg text-sm sm:text-base md:text-lg font-bold">
                      PAUSED
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:flex md:justify-center gap-2 sm:gap-3">
                <Button
                  onClick={handlePause}
                  variant="outline"
                  size="lg"
                  className="w-full sm:w-auto sm:min-w-32 border-2 border-orange-400 text-orange-600 hover:bg-orange-50"
                >
                  <Icon
                    name={isPaused ? "play" : "pause"}
                    className="w-4 h-4 sm:w-5 sm:h-5 mr-2"
                  />
                  {isPaused ? "Resume" : "Pause"}
                </Button>
                <Button
                  onClick={() => setShowNewActivityInput(!showNewActivityInput)}
                  variant="outline"
                  size="lg"
                  className="w-full sm:w-auto sm:min-w-48 border-2 border-blue-400 text-blue-600 hover:bg-blue-50"
                >
                  <Icon name="plus" className="w-4 h-4 sm:w-5 sm:h-5 mr-2" />
                  <span className="hidden sm:inline">Chain New Activity</span>
                  <span className="sm:hidden">Chain Activity</span>
                </Button>
                <Button
                  onClick={handleComplete}
                  size="lg"
                  className="w-full sm:w-auto sm:min-w-48 bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-700 hover:to-emerald-700"
                >
                  <Icon name="check" className="w-4 h-4 sm:w-5 sm:h-5 mr-2" />
                  <span className="hidden sm:inline">
                    Complete & Claim Reward
                  </span>
                  <span className="sm:hidden">Complete</span>
                </Button>
                <Button
                  onClick={handleResetChain}
                  variant="outline"
                  size="lg"
                  className="w-full sm:w-auto sm:min-w-32 border-2 border-purple-400 text-purple-600 hover:bg-purple-50"
                  title="Reset chain progress but keep earned flowmodoro time"
                >
                  <Icon name="refresh" className="w-4 h-4 sm:w-5 sm:h-5 mr-2" />
                  Reset Chain
                </Button>
                <Button
                  onClick={handleCancel}
                  variant="outline"
                  size="lg"
                  className="w-full sm:w-auto sm:min-w-32 border-2 border-red-400 text-red-600 hover:bg-red-50"
                >
                  <Icon name="x" className="w-4 h-4 sm:w-5 sm:h-5 mr-2" />
                  Cancel
                </Button>
              </div>

              {/* New Activity Input (when chaining) */}
              {showNewActivityInput && (
                <Card className="border-2 border-blue-300 bg-blue-50">
                  <CardContent className="p-3 sm:p-4">
                    <div className="space-y-3">
                      <h4 className="text-base sm:text-lg font-semibold text-blue-800">
                        Chain Next Activity
                      </h4>
                      <div className="flex flex-col sm:flex-row space-y-2 sm:space-y-0 sm:space-x-3">
                        <Input
                          type="text"
                          placeholder="Enter next activity..."
                          value={newActivityName}
                          onChange={(e) => setNewActivityName(e.target.value)}
                          onKeyPress={handleNewActivityKeyPress}
                          className="flex-1 border-2 border-blue-300 focus:border-blue-500"
                          maxLength={100}
                          autoFocus
                        />
                        <Button
                          onClick={handleNewActivity}
                          disabled={!newActivityName.trim()}
                          className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700"
                        >
                          <Icon name="arrowUpDown" className="w-4 h-4 mr-2" />
                          Chain
                        </Button>
                        <Button
                          onClick={() => {
                            setShowNewActivityInput(false);
                            setNewActivityName("");
                          }}
                          variant="outline"
                          className="w-full sm:w-auto border-red-300 text-red-600"
                        >
                          <Icon name="x" className="w-4 h-4" />
                        </Button>
                      </div>
                      <p className="text-xs sm:text-sm text-blue-600 text-center sm:text-left">
                        🔗 Chaining will keep your flow state and add a{" "}
                        {(
                          1 +
                          Math.min(currentChainLength + 1, 10) *
                            0.08 *
                            Math.pow(0.95, currentChainLength + 1)
                        ).toFixed(2)}
                        x multiplier bonus!
                      </p>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Reward Progress Section */}
      <Card className="border-2 border-purple-200">
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4 mb-4 sm:mb-6">
            <div className="text-center p-3 sm:p-4 md:p-6 bg-gradient-to-br from-purple-50 to-blue-50 rounded-xl border-2 border-purple-200">
              <div className="text-xs sm:text-sm font-medium text-gray-500 uppercase tracking-wide mb-2">
                Current Ratio
              </div>
              <div className="text-xl sm:text-2xl md:text-3xl font-bold text-purple-600">
                {currentRatio.toFixed(1)}:1
              </div>
              <div className="text-xs text-gray-500 mt-1">Work : Rest</div>
              {currentChainLength > 0 && (
                <div className="text-xs text-green-600 font-bold mt-1">
                  +Chain Bonus!
                </div>
              )}
            </div>
            <div className="text-center p-3 sm:p-4 md:p-6 bg-gradient-to-br from-green-50 to-emerald-50 rounded-xl border-2 border-green-200">
              <div className="text-xs sm:text-sm font-medium text-gray-500 uppercase tracking-wide mb-2">
                Pending Reward
              </div>
              <div className="text-xl sm:text-2xl md:text-3xl font-bold text-green-600">
                {Math.floor(currentReward / 60)}m {currentReward % 60}s
              </div>
              <div className="text-xs text-gray-500 mt-1">Flowmodoro time</div>
            </div>
            <div className="text-center p-3 sm:p-4 md:p-6 bg-gradient-to-br from-amber-50 to-orange-50 rounded-xl border-2 border-amber-200 sm:col-span-2 md:col-span-1">
              <div className="text-xs sm:text-sm font-medium text-gray-500 uppercase tracking-wide mb-2">
                Chain Multiplier
              </div>
              <div className="text-xl sm:text-2xl md:text-3xl font-bold text-amber-600">
                {(
                  1 +
                  Math.min(currentChainLength, 10) *
                    0.08 *
                    Math.pow(0.95, currentChainLength)
                ).toFixed(2)}
                x
              </div>
              <div className="text-xs text-gray-500 mt-1">
                Diminishing returns after 10
              </div>
              {currentChainLength > 2 && (
                <div className="text-xs text-green-600 font-bold mt-1">
                  +Diversity Bonus!
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2 sm:space-y-3">
            <div className="flex flex-col sm:flex-row sm:justify-between text-xs sm:text-sm text-gray-600 gap-1">
              <span className="font-medium">
                Flow Progress (Total: {formatElapsedTime(totalSessionTime)})
              </span>
              <span className="font-bold text-purple-600">
                {Math.min(
                  100,
                  (totalSessionTime /
                    ((settings?.flowmodoroMaxProgressMinutes || 30) * 60)) *
                    100,
                ).toFixed(1)}
                %
              </span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-3 sm:h-4 overflow-hidden relative shadow-inner">
              <div
                className="h-full bg-gradient-to-r from-purple-500 via-blue-500 to-green-400 rounded-full transition-all duration-500 relative"
                style={{
                  width: `${Math.min(100, (totalSessionTime / ((settings?.flowmodoroMaxProgressMinutes || 30) * 60)) * 100)}%`,
                }}
              >
                <div
                  className="absolute inset-0 bg-gradient-to-r from-transparent via-white to-transparent opacity-40"
                  style={{
                    animation: "shimmer 2s infinite linear",
                    background:
                      "linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent)",
                  }}
                />
              </div>
            </div>
            <div className="text-xs text-gray-500 text-center px-2">
              Chain activities to maintain flow state • Dynamic scaling adapts
              to task patterns • Progress reaches 100% at{" "}
              {settings?.flowmodoroMaxProgressMinutes || 30} minutes
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Enhanced Flow Chain */}
      {renderEnhancedChain()}

      {/* Available Flowmodoro Time */}
      {flowmodoroState.availableRestTime > 0 && (
        <Card className="border-2 border-green-200 bg-gradient-to-r from-green-50 to-emerald-50">
          <CardContent className="p-6 text-center">
            <div className="text-xl font-bold text-green-700 mb-2">
              🌟 Available Flowmodoro Time:{" "}
              {formatTime(flowmodoroState.availableRestTime)}
            </div>
            <p className="text-green-600">
              Switch to Session or Daily mode to use your earned break time
            </p>
          </CardContent>
        </Card>
      )}

      <style
        dangerouslySetInnerHTML={{
          __html: `
          @keyframes shimmer {
            0% { transform: translateX(-100%); }
            100% { transform: translateX(100%); }
          }
        `,
        }}
      />
    </div>
  );
};

// --- Main Application Component ---
export default function App() {
  const controller = useSyncExternalStore(
    timerController.subscribe,
    timerController.getSnapshot,
    timerController.getSnapshot,
  );
  const [storagePersistent, setStoragePersistent] = useState<boolean | null>(
    null,
  );
  const [activityHistoryOpen, setActivityHistoryOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [sessionFocusView, setSessionFocusView] = useState(false);
  const [tasksHubOpen, setTasksHubOpen] = useState(false);
  const [decisionCheckpoint, setDecisionCheckpoint] = useState({
    open: false,
    reason: "manual",
    sourceKey: "idle",
    foregroundBackgroundMs: 0,
  });
  const [quickActionDialog, setQuickActionDialog] = useState({
    open: false,
    name: "",
    fundingMode: "proportional",
    remember: false,
    allowProtectedCurrent: false,
  });
  const [quickActionInProgress, setQuickActionInProgress] = useState(false);
  const [freeFlowActive, setFreeFlowActive] = useState(false);
  const quickActionSessionContextRef = useRef<any>(null);
  const [recentCanonicalActivities, setRecentCanonicalActivities] = useState(
    [],
  );
  const ensuredSessionRecordingRef = useRef("");
  const ensuredDailyRecordingRef = useRef("");
  const ensuredSingleRecordingRef = useRef("");
  const requestPersistentStorage = useCallback(async () => {
    if (!navigator.storage?.persist) return;
    try {
      setStoragePersistent(await navigator.storage.persist());
    } catch (error) {
      console.error("Persistent storage request failed", error);
      setStoragePersistent(false);
    }
  }, []);
  const persistModeTimer = useCallback(
    async (
      id: string,
      transition:
        "start" | "pause" | "checkpoint" | "complete" | "cancel" | "reset",
      targetDurationMs?: number | null,
      recording?: {
        context?: ActivitySessionContext;
        endReason?: ActivitySessionEndReason;
      },
      nowMs?: number,
      momentum?: {
        opportunityId: string;
        activityDefinitionId: string;
        source: "session" | "daily" | "single";
        interaction: "suggested" | "alternative" | "distraction-redirect";
      },
    ) => {
      if (!timerController.getSnapshot().isController) return;
      await transitionTimer(id, transition, {
        targetDurationMs,
        recording,
        nowMs,
        momentum,
      });
    },
    [],
  );
  const persistSessionTimer = useCallback(
    (
      transition: "start" | "pause" | "reset",
      recording?: {
        context?: ActivitySessionContext;
        endReason?: ActivitySessionEndReason;
      },
      nowMs?: number,
      momentum?: any,
    ) =>
      persistModeTimer(
        "session",
        transition,
        undefined,
        recording,
        nowMs,
        momentum,
      ),
    [persistModeTimer],
  );
  // Local date helper for rollover logic
  const getLocalDateStr = (d: Date = new Date()) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  const getSessionRevision = () => {
    try {
      const saved = localStorage.getItem("timeSliceSessionState");
      if (!saved) return 0;
      const sessionState = JSON.parse(saved);
      return Number(sessionState?.lastReconciledAtMs || 0);
    } catch {
      return 0;
    }
  };

  const [activities, setActivities] = useState(() => {
    try {
      const savedActivities = localStorage.getItem("timeSliceActivities");
      if (savedActivities) {
        const parsed = JSON.parse(savedActivities);
        // Validate and sanitize loaded activities
        if (Array.isArray(parsed)) {
          return normalizeSessionHierarchy(
            parsed.filter(Boolean).map((activity) => ({
              ...activity,
              name: String(activity?.name || "New Activity"),
              id: String(activity?.id || Date.now()),
              percentage: Number(activity?.percentage || 0),
              color: String(activity?.color || "hsl(220, 70%, 50%)"),
              duration: Number(activity?.duration || 0),
              timeRemaining: Number(activity?.timeRemaining || 0),
              isCompleted: Boolean(activity?.isCompleted),
              isLocked: Boolean(activity?.isLocked),
              countUp: Boolean(activity?.countUp || false),
              parentActivityId:
                typeof activity?.parentActivityId === "string"
                  ? activity.parentActivityId
                  : undefined,
              ownTimerCompleted: Boolean(activity?.ownTimerCompleted),
              autoSpreadSubActivities: activity?.autoSpreadSubActivities === true,
              subActivityFunding: activity?.subActivityFunding,
              rewardRestFunding: normalizeRewardRestFunding(
                activity?.rewardRestFunding,
              ),
              tags: Array.isArray(activity?.tags) ? activity.tags : [],
            })),
          );
        }
      }
    } catch (e) {
      console.error("Failed to load activities from localStorage", e);
    }
    return [] as Activity[];
  });
  const activitiesRef = useRef(activities);
  useEffect(() => {
    activitiesRef.current = activities;
  }, [activities]);

  const [sessionRewardEnabled, setSessionRewardEnabled] = useState(false);
  const [sessionRewardMinutesDraft, setSessionRewardMinutesDraft] =
    useState("");
  const [sessionRewardMode, setSessionRewardMode] =
    useState<SessionRewardMode>("reserved");
  const [sessionRewardContract, setSessionRewardContract] =
    useState<SessionRewardContract | undefined>(() => {
      try {
        const saved = localStorage.getItem("timeSliceSessionState");
        if (!saved) return undefined;
        return normalizeSessionRewardContract(
          JSON.parse(saved)?.sessionRewardContract,
        );
      } catch {
        return undefined;
      }
    });
  const sessionRewardContractRef = useRef(sessionRewardContract);
  useEffect(() => {
    sessionRewardContractRef.current = sessionRewardContract;
  }, [sessionRewardContract]);

  const [totalHours, setTotalHours] = useState(() => {
    try {
      const saved = localStorage.getItem("timeSliceTotalHours");
      return saved ? JSON.parse(saved) : 2;
    } catch (e) {
      return 2;
    }
  });

  const [totalMinutes, setTotalMinutes] = useState(() => {
    try {
      const saved = localStorage.getItem("timeSliceTotalMinutes");
      return saved ? JSON.parse(saved) : 0;
    } catch (e) {
      return 0;
    }
  });

  const [isTimerActive, setIsTimerActive] = useState(() => {
    try {
      const saved = localStorage.getItem("timeSliceSessionState");
      if (saved) {
        const sessionState = JSON.parse(saved);
        return sessionState.isTimerActive || false;
      }
    } catch (e) {
      console.error("Failed to load session state from localStorage:", e);
    }
    return false;
  });
  const [isPaused, setIsPaused] = useState(() => {
    try {
      const saved = localStorage.getItem("timeSliceSessionState");
      if (saved) {
        const sessionState = JSON.parse(saved);
        return sessionState.isPaused || false;
      }
    } catch (e) {
      console.error("Failed to load session state from localStorage:", e);
    }
    return false;
  });
  const [currentActivityIndex, setCurrentActivityIndex] = useState(() => {
    try {
      const saved = localStorage.getItem("timeSliceSessionState");
      if (saved) {
        const sessionState = JSON.parse(saved);
        return sessionState.currentActivityIndex || 0;
      }
    } catch (e) {
      console.error("Failed to load session state from localStorage:", e);
    }
    return 0;
  });
  const [sessionReportOpen, setSessionReportOpen] = useState(false);
  const [lastSessionReport, setLastSessionReport] = useState<any>(null);
  const [sessionHistory, setSessionHistory] = useState<any[]>([]);
  const plannedAtStartRef = useRef<Record<string, number> | null>(null);
  const hasRestoredSessionStateRef = useRef(false);
  // Freeze the session plan (allocations/timeRemaining) once a session starts, so exiting doesn't reset progress
  const [sessionPlanFrozen, setSessionPlanFrozen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("timeSliceSessionState");
      if (saved) {
        const sessionState = JSON.parse(saved);
        return Boolean(sessionState.sessionPlanFrozen);
      }
    } catch (e) {
      // ignore
    }
    return false;
  });
  const [showSettings, setShowSettings] = useState(false);
  // Removed colorPickerState - using simple random colors instead
  // Removed favoriteColors state - using simple random colors instead

  const [settings, setSettings] = useState(() => {
    const defaultValue = {
      showMainProgress: true,
      showOverallTime: true,
      showEndTime: true,
      showDualEndTime: false, // Show Active/Session predicted end side-by-side
      showSessionEndReport: true, // Show end-of-session report modal
      sessionReportView: "summary", // 'summary' | 'tasks'
      showActivityTimer: true,
      showActivityProgress: false,
      activityProgressType: "drain",
      keepScreenAwake: false,
      overtimeType: "none",
      overtimeDrainStrategy: "proportional",
      showAllocationPercentage: true,
      showActivityPercentOnlyDuringRun: false, // NEW: collapse activity display to percentage only while running
      progressBarStyle: "default",
      progressView: "linear",
      progressAggregationMode: "activity", // 'activity' | 'tag' | 'category'
      showActivityTime: true, // NEW: toggle for activity time next to bar
      // Mobile optimization settings
      mobileZoomLevel: "normal", // 'compact', 'normal', 'large'
      mobileCompactMode: false, // Show minimal UI for small screens
      // Simplified Flowmodoro settings
      flowmodoroEnabled: true,
      // Flowmodoro mode: 'postpone' pauses session/daily draining during a break; 'drain' keeps draining concurrently
      flowmodoroMode: "drain",
      flowmodoroRatio: 5, // 5:1 ratio (5 minutes work = 1 minute rest)
      flowmodoroMaxProgressMinutes: 30, // Time in minutes for progress to reach maximum (default 30 minutes)
      flowmodoroMaxPerSessionMinutes: 0, // 0 = no cap; otherwise cap available rest time within a session
      flowmodoroShowProgress: true, // Toggle for flowmodoro progress bar
      flowmodoroProgressType: "fill", // 'fill' or 'drain' like other activities
      flowmodoroResetStartTime: "06:00", // Daily reset at 6 AM
      flowmodoroResetEndTime: "23:59", // Daily reset at 11:59 PM
      flowmodoroShowAsActivity: true, // visualize Flowmodoro as its own pseudo-activity segment
      flowmodoroSessionActivityMinutes: 10, // planned Flow capacity for pseudo segment
      flowmodoroQuickReserveMinutes: 10,
      flowmodoroBankGoalMinutes: 0,
      flowmodoroBankDisplayMode: "split" as BankDisplayMode,
      flowmodoroRelaxationVaultMaxMinutes: 0, // 0 = unlimited
      flowmodoroRelaxationVaultExpiry: "never", // 'never' | 'daily' | 'weekly' | 'monthly'
      flowmodoroRelaxationVaultMode: "postpone", // independent behavior for longer Vault rests
      flowmodoroAutoScheduleBankedRest: false,
      flowmodoroAutoCatchup: true, // NEW: enable off-screen rest accrual reconciliation
      flowmodoroSmoothCatchup: false, // NEW: smooth large catch-up awards over ticks
      showDragPlaceholders: true, // NEW: allow disabling drag gap highlight
      segmentHighlightStyle: "pulse", // 'pulse' | 'bracket' | 'none'
      segmentShowCompletedStripes: true, // visually differentiate completed segments
      earlyCompletionPolicy: "vault", // 'vault' | 'target' | 'distribute'
      earlyCompletionTargetId: "",
      redistributionUseVaultFirst: true, // new: take from vault before shrinking activities
      preferredExtraTimeSource: null, // 'vault' | 'otherActivities' | null
      redistributionProportional: false, // new: use proportional instead of per-second loop
      flowmodoroIcon: "🌟",
      // Daily Mode specific settings
      dailyShowActivityProgress: true, // Show progress bars in daily activity cards
      dailyActivityProgressType: "fill", // 'fill' or 'drain'
      dailyTimelineAnimation: true, // Animate timeline activities (shrink/slide when running)
      dailyProgressView: "linear", // Legacy Daily visualization: 'linear' or 'circular'
      // Soft deadline visuals
      dailySoftDeadlineVisuals: true, // enable visual urgency effects for soft deadlines
      // Daily timeline visibility
      dailyHideCompleted: false, // hide completed items from the daily timeline view
      dailyTagWheelLayout: "per-tag",
      dailyTagWheelMetric: "plan",
      tagRatioMetric: "plan",
      tagMatchMode: "any",
      tagChartView: "donut",
      tagRpgMinutesPerLevel: 60,
      dailyPlannerVersion: "legacy",
      // Auto-schedule settings
      autoScheduleBreakMinutes: 15, // Break time between auto-scheduled activities
      // UI toggles
      showTimeAllocationPanel: true,
      showTagChips: true,
      compactTagChips: false,
      showRolloverIndicators: true,
      showCircularAllocation: false,
      showDrainOverlay: false,
      dailyShowElapsedDayOverlay: true,
      // Time window filtering control
      enableTimeWindowFiltering: true,
      vaultPredictionMode: "independent",
      colorIntensity: "standard",
      promptAfterActivity: false,
      promptWhenReturningIdle: false,
      freeFlowRewardMode: "hybrid",
      freeFlowQuickThresholdMinutes: 2,
      freeFlowMediumThresholdMinutes: 10,
      freeFlowRememberedFundingMode: null,
    };
    try {
      const saved = localStorage.getItem("timeSliceSettings");
      if (!saved) return defaultValue;
      const parsed = JSON.parse(saved);
      const bankSettings = normalizeFlowRewardBankSettings(parsed);
      const freeFlowSettings = normalizeFreeFlowSettings(parsed);
      return {
        ...defaultValue,
        ...parsed,
        ...bankSettings,
        freeFlowRewardMode: freeFlowSettings.rewardMode,
        freeFlowQuickThresholdMinutes: freeFlowSettings.quickThresholdMinutes,
        freeFlowMediumThresholdMinutes: freeFlowSettings.mediumThresholdMinutes,
        freeFlowRememberedFundingMode: freeFlowSettings.rememberedFundingMode,
        vaultPredictionMode: resolveVaultPredictionMode(parsed),
        tagRatioMetric:
          parsed.tagRatioMetric === "remaining" ||
          parsed.tagRatioMetric === "actual"
            ? parsed.tagRatioMetric
            : parsed.dailyTagWheelMetric === "actual"
              ? "actual"
              : "plan",
        tagMatchMode: parsed.tagMatchMode === "all" ? "all" : "any",
        tagChartView:
          parsed.tagChartView === "radar" || parsed.tagChartView === "rpg"
            ? parsed.tagChartView
            : "donut",
        tagRpgMinutesPerLevel: Math.max(
          1,
          Math.min(1440, Number(parsed.tagRpgMinutesPerLevel) || 60),
        ),
      };
    } catch (e) {
      return defaultValue;
    }
  });
  const [durationType, setDurationType] = useState("duration");
  const [endTime, setEndTime] = useState("23:30");
  const [vaultTime, setVaultTime] = useState(0);
  const vaultTimeRef = useRef(0);
  const flowBreakDrainSourceRef = useRef<string | null>(null);

  useEffect(() => {
    vaultTimeRef.current = vaultTime;
  }, [vaultTime]);

  // "single" remains the persisted route key for rollback compatibility; the
  // visible experience is now Free Flow.
  const [currentMode, setCurrentMode] = useState("session");
  const [freeFlowStartRequest, setFreeFlowStartRequest] = useState<any>(null);
  useEffect(() => {
    void getActiveFreeFlowRun()
      .then((active) => {
        const activeNode = active?.nodes.find(
          (node) => node.id === active.activeNodeId,
        );
        if (
          !activeNode ||
          (activeNode.actionOrigin || active?.origin) !== "quick-action"
        )
          return;
        setQuickActionInProgress(true);
        setCurrentMode("single");
      })
      .catch((error) =>
        console.error("Failed to restore active Quick Action", error),
      );
  }, []);
  useEffect(() => {
    void listRecentActivityDefinitions()
      .then(setRecentCanonicalActivities)
      .catch((error) =>
        console.error("Failed to load recent activities", error),
      );
  }, [activityHistoryOpen, currentMode]);

  // Daily Mode State (Step 1: Basic daily activities) - Load from localStorage
  const [dailyActivities, setDailyActivities] = useState(() => {
    try {
      const saved = localStorage.getItem("timeSliceDailyActivities");
      if (saved) {
        const parsed = JSON.parse(saved);
        // Restore Date objects for startedAt and ensure subtasks array exists
        return parsed.map((activity: any) => ({
          ...activity,
          startedAt: activity.startedAt ? new Date(activity.startedAt) : null,
          subtasks: activity.subtasks || [],
          tags: activity.tags || [], // Ensure tags array exists
          softDeadlineEnabled: activity.softDeadlineEnabled || false,
          softDeadlineTime: activity.softDeadlineTime || "",
          earlyCompleted: !!activity.earlyCompleted,
          timeSpentSeconds: Number.isFinite(activity.timeSpentSeconds)
            ? Math.max(0, activity.timeSpentSeconds)
            : Math.max(0, Number(activity.timeSpent || 0) * 60),
        }));
      }
    } catch (e) {
      console.error("Failed to load daily activities from localStorage:", e);
    }

    // Default activities if nothing saved
    return [
      {
        id: "work-1",
        name: "Work",
        color: "bg-blue-500",
        duration: 270, // minutes
        percentage: 18.8,
        status: "scheduled", // 'scheduled', 'active', 'completed'
        isActive: false,
        timeSpent: 0,
        startedAt: null,
        subtasks: [],
        tags: ["1"], // Default to Work tag
        softDeadlineEnabled: false,
        softDeadlineTime: "",
        earlyCompleted: false,
      },
      {
        id: "exercise-1",
        name: "Exercise",
        color: "bg-green-500",
        duration: 105,
        percentage: 7.3,
        status: "scheduled",
        isActive: false,
        timeSpent: 0,
        startedAt: null,
        subtasks: [],
        tags: ["2"], // Default to Health tag
        softDeadlineEnabled: false,
        softDeadlineTime: "",
        earlyCompleted: false,
      },
      {
        id: "reading-1",
        name: "Reading",
        color: "bg-purple-500",
        duration: 75,
        percentage: 5.2,
        status: "scheduled",
        isActive: false,
        timeSpent: 0,
        startedAt: null,
        subtasks: [],
        tags: ["3"], // Default to Learning tag
        softDeadlineEnabled: false,
        softDeadlineTime: "",
        earlyCompleted: false,
      },
    ];
  });

  // Chart-only selections intentionally reset on reload and remain separate per mode.
  const [sessionTagSelection, setSessionTagSelection] = useState<string[]>([]);
  const [dailyTagSelection, setDailyTagSelection] = useState<string[]>([]);

  const [activeDailyActivity, setActiveDailyActivity] = useState(() => {
    try {
      const saved = localStorage.getItem("timeSliceActiveDailyActivity");
      return saved ? JSON.parse(saved) : null;
    } catch (e) {
      console.error(
        "Failed to load active daily activity from localStorage:",
        e,
      );
      return null;
    }
  });

  // Timeline view toggle state
  const [timelineViewMode, setTimelineViewMode] = useState("scheduled"); // 'scheduled' or 'full'

  // Step 15: Activity Settings Modal State
  const [activitySettingsModal, setActivitySettingsModal] = useState({
    isOpen: false,
    activityId: null,
    activityData: null,
  });

  // Daily Activity Edit Modal State
  const [dailyActivityEditModal, setDailyActivityEditModal] = useState({
    isOpen: false,
    activityId: null,
    activityData: null,
    isNewActivity: false,
  });

  // Daily Mode Time State (Step 9: Live Time)
  const [currentTime, setCurrentTime] = useState(new Date());

  // Single Activity Mode State
  const [singleActivityState, setSingleActivityState] = useState(() => {
    try {
      const saved = localStorage.getItem("timeSliceSingleActivityState");
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...parsed,
          startTime: parsed.startTime ? new Date(parsed.startTime) : null,
          isPaused: Boolean(parsed.isPaused),
          elapsedSeconds: Math.max(0, Number(parsed.elapsedSeconds) || 0),
        };
      }
    } catch (e) {
      console.error(
        "Failed to load single activity state from localStorage:",
        e,
      );
    }
    return {
      isActive: false,
      activityName: "",
      startTime: null,
      elapsedSeconds: 0,
      isPaused: false,
      chain: [], // Array of completed activities with timestamps and rewards
      currentChainStreak: 0, // Current consecutive activities completed
    };
  });

  // Save single activity state to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        "timeSliceSingleActivityState",
        JSON.stringify(singleActivityState),
      );
    } catch (e) {
      console.error("Failed to save single activity state to localStorage:", e);
    }
  }, [singleActivityState]);

  // Helper function to get real-time timeSpent for display
  const getRealTimeSpent = (activity) => {
    return Math.floor(getRealTimeSpentInSeconds(activity) / 60);
  };

  // Helper function to get real-time timeSpent in seconds for countdown display
  const getRealTimeSpentInSeconds = (activity) => {
    return elapsedSecondsAt({
      accumulatedSeconds: Number.isFinite(activity.timeSpentSeconds)
        ? activity.timeSpentSeconds
        : Math.max(0, Number(activity.timeSpent || 0) * 60),
      startedAt: activity.startedAt,
      running: Boolean(activity.isActive && activity.startedAt),
    });
  };

  // Soft Deadline helpers (visual-only)
  const parseHHMMToDateToday = (hhmm: string) => {
    if (!hhmm || typeof hhmm !== "string" || !hhmm.includes(":")) return null;
    const [hh, mm] = hhmm.split(":").map((x) => parseInt(x, 10));
    if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
    const d = new Date();
    d.setHours(hh, mm, 0, 0);
    return d;
  };

  // Returns a multiplier (>=1) to visually accelerate progress/urgency as we get within last 25% of time to soft deadline.
  // 1 at >=25% window; up to 1.5 near deadline; 2x if past deadline (overtime urgency).
  const getSoftDeadlineUrgencyFactor = (activity) => {
    if (
      !settings.dailySoftDeadlineVisuals ||
      !activity?.softDeadlineEnabled ||
      !activity.softDeadlineTime
    )
      return 1;
    const deadline = parseHHMMToDateToday(activity.softDeadlineTime);
    if (!deadline) return 1;
    const now = new Date();
    const totalPlannedMs = (activity.duration || 0) * 60 * 1000;
    if (!totalPlannedMs) return 1;
    const startWindow = new Date(deadline.getTime() - totalPlannedMs);
    const quarterWindowMs = totalPlannedMs * 0.25;
    // If before startWindow + 75% of planned window → factor 1
    if (now.getTime() <= deadline.getTime() - quarterWindowMs) return 1;
    // If past deadline → stronger urgency
    if (now.getTime() >= deadline.getTime()) return 2;
    // Between 75% mark and deadline: ramp 1 → 1.5
    const span = quarterWindowMs;
    const elapsedInRamp = now.getTime() - (deadline.getTime() - span);
    const t = Math.min(Math.max(elapsedInRamp / span, 0), 1);
    return 1 + 0.5 * t;
  };

  // Visual-only remaining seconds adjusted by urgency factor (doesn't change saved state)
  const getVisualRemainingSeconds = (activity) => {
    const baseRemaining =
      activity.duration * 60 - getRealTimeSpentInSeconds(activity);
    const factor = getSoftDeadlineUrgencyFactor(activity);
    // Compress remaining visually: show as if remaining is divided by factor
    return Math.floor(baseRemaining / Math.max(1, factor));
  };

  // Step 14: Calculate real-time timeline position for sliding animation
  const getActiveActivityTimelinePosition = () => {
    const activeActivity = dailyActivities.find(
      (a) => a.isActive && a.startedAt,
    );

    // Calculate remaining minutes until day reset (0:30)
    const now = new Date();
    const totalRemainingMinutes =
      24 * 60 - (now.getHours() * 60 + now.getMinutes()) + 30;

    if (!activeActivity || !activeActivity.startedAt)
      return { width: 0, consumed: 0, totalRemainingMinutes, consumedWidth: 0 };

    const currentSessionSeconds = Math.floor(
      (Date.now() - (activeActivity.startedAt as any).getTime()) / 1000,
    );
    const currentSessionMinutes = Math.floor(currentSessionSeconds / 60);
    const totalElapsed = activeActivity.timeSpent + currentSessionMinutes;
    const consumedPercentage = Math.min(
      (totalElapsed / activeActivity.duration) * 100,
      100,
    );

    // Calculate width as percentage of total remaining day time
    const activityWidthInDay =
      (activeActivity.duration / totalRemainingMinutes) * 100;
    const consumedWidthInDay = (totalElapsed / totalRemainingMinutes) * 100;
    const remainingActivityWidth = Math.max(
      activityWidthInDay - consumedWidthInDay,
      0,
    );

    // Step 16: Handle overtime - extend beyond planned duration
    if (totalElapsed > activeActivity.duration) {
      const overtimeMinutes = totalElapsed - activeActivity.duration;
      const overtimeWidthInDay =
        (overtimeMinutes / totalRemainingMinutes) * 100;
      const totalWidthInDay = activityWidthInDay + overtimeWidthInDay;

      return {
        width: Math.min(totalWidthInDay, 100),
        consumed: 100,
        timeRemaining: 0,
        isOvertime: true,
        overtimeMinutes: overtimeMinutes,
        consumedWidth: activityWidthInDay,
        totalRemainingMinutes,
      };
    }

    return {
      width: remainingActivityWidth,
      consumed: consumedPercentage,
      timeRemaining: Math.max(activeActivity.duration - totalElapsed, 0),
      isOvertime: false,
      overtimeMinutes: 0,
      consumedWidth: consumedWidthInDay,
      totalRemainingMinutes,
    };
  };

  const [borrowModalState, setBorrowModalState] = useState({
    isOpen: false,
    activityId: "",
  });

  // Siphon Modal State (NEW)
  const [siphonModalState, setSiphonModalState] = useState({
    isOpen: false,
    sourceActivityId: "",
    targetActivityId: "",
    targetIsVault: false,
  });

  // Debug modal state changes
  useEffect(() => {
    console.log("Siphon modal state changed:", siphonModalState);
    if (siphonModalState.isOpen) {
      console.log("Modal should be visible now!");
    }
  }, [siphonModalState]);

  // Add Activity Modal State (NEW)
  const [addActivityModalState, setAddActivityModalState] = useState({
    isOpen: false,
  });
  const [subActivityDialog, setSubActivityDialog] = useState({
    isOpen: false,
    parentId: "",
    childId: "",
    requestedSeconds: 0,
  });
  const [bankedRestDialogOpen, setBankedRestDialogOpen] = useState(false);
  const [bankedRestMinutesDraft, setBankedRestMinutesDraft] = useState("");
  const [bankedRestSecondsDraft, setBankedRestSecondsDraft] = useState("");

  // Navigation State for Activity Management Page
  const [currentPage, setCurrentPage] = useState("timer"); // 'timer', 'manage-activities', 'spider'

  // RPG Tags State (NEW)
  const [rpgTags, setRpgTags] = useState<RPGTag[]>(() => {
    const defaultTags: RPGTag[] = [
      {
        id: "1",
        name: "Work",
        color: "#3b82f6",
        description: "Professional development and career",
        createdAt: new Date(),
        overallProgress: 0,
        totalLifetimeMinutes: 0,
      },
      {
        id: "2",
        name: "Health",
        color: "#10b981",
        description: "Physical and mental wellbeing",
        createdAt: new Date(),
        overallProgress: 0,
        totalLifetimeMinutes: 0,
      },
      {
        id: "3",
        name: "Learning",
        color: "#8b5cf6",
        description: "Education and skill development",
        createdAt: new Date(),
        overallProgress: 0,
        totalLifetimeMinutes: 0,
      },
      {
        id: "4",
        name: "Social",
        color: "#f59e0b",
        description: "Relationships and social activities",
        createdAt: new Date(),
        overallProgress: 0,
        totalLifetimeMinutes: 0,
      },
      {
        id: "5",
        name: "Creative",
        color: "#ef4444",
        description: "Art, music, and creative pursuits",
        createdAt: new Date(),
        overallProgress: 0,
        totalLifetimeMinutes: 0,
      },
      {
        id: "6",
        name: "Spiritual",
        color: "#06b6d4",
        description: "Meditation, reflection, and spiritual growth",
        createdAt: new Date(),
        overallProgress: 0,
        totalLifetimeMinutes: 0,
      },
    ];

    try {
      const saved = localStorage.getItem("timeSliceRPGTags");
      if (!saved) return defaultTags;
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) return defaultTags;
      const normalized = parsed
        .filter(
          (tag) =>
            tag &&
            typeof tag === "object" &&
            typeof tag.id === "string" &&
            tag.id.trim() &&
            typeof tag.name === "string" &&
            tag.name.trim(),
        )
        .map((tag) => ({
          ...tag,
          id: tag.id.trim(),
          name: tag.name.trim(),
          color:
            typeof tag.color === "string" && tag.color.trim()
              ? tag.color
              : "#64748b",
          createdAt: new Date(tag.createdAt || Date.now()),
          overallProgress: Number(tag.overallProgress) || 0,
          totalLifetimeMinutes: Number(tag.totalLifetimeMinutes) || 0,
        }));
      return normalized.length ? normalized : defaultTags;
    } catch (e) {
      return defaultTags;
    }
  });

  // Activity Templates State (NEW)
  const [activityTemplates, setActivityTemplates] = useState<
    ActivityTemplate[]
  >(() => {
    const defaultTemplates: ActivityTemplate[] = [
      { id: "1", name: "Focus Work", color: "hsl(220, 70%, 50%)" },
      { id: "2", name: "Break", color: "hsl(120, 60%, 50%)" },
      { id: "3", name: "Exercise", color: "hsl(0, 70%, 50%)" },
      { id: "4", name: "Reading", color: "hsl(280, 60%, 50%)" },
      { id: "5", name: "Meeting", color: "hsl(40, 80%, 50%)" },
    ];

    try {
      const saved = localStorage.getItem("timeSliceActivityTemplates");
      if (!saved) return defaultTemplates;
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) return defaultTemplates;
      return parsed
        .filter(
          (template) =>
            template &&
            typeof template === "object" &&
            typeof template.name === "string" &&
            template.name.trim(),
        )
        .map((template) => ({
          ...template,
          id:
            typeof template.id === "string" && template.id
              ? template.id
              : crypto.randomUUID(),
          name: template.name.trim(),
          color:
            typeof template.color === "string" && template.color
              ? template.color
              : "#64748b",
          tags: normalizeAssignedTags(template.tags),
        }));
    } catch (e) {
      return defaultTemplates;
    }
  });

  // Save activity templates to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        "timeSliceActivityTemplates",
        JSON.stringify(activityTemplates),
      );
    } catch (e) {
      console.error("Failed to save activity templates to localStorage:", e);
    }
  }, [activityTemplates]);

  // Global Categories/Tags used across app (persisted)
  const [customCategories, setCustomCategories] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("timeSliceCustomCategories");
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [customTags, setCustomTags] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("timeSliceCustomTags");
      const parsed = saved ? JSON.parse(saved) : [];
      return normalizeAssignedTags(parsed).map(normalizeTagName);
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(
        "timeSliceCustomCategories",
        JSON.stringify(customCategories),
      );
    } catch {}
  }, [customCategories]);
  useEffect(() => {
    try {
      localStorage.setItem("timeSliceCustomTags", JSON.stringify(customTags));
    } catch {}
  }, [customTags]);

  // Tag input autocomplete state (for pre-session panel)
  const [tagFocusId, setTagFocusId] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState<string>("");
  const [tagActiveIndex, setTagActiveIndex] = useState<number>(0);
  const allKnownTags = React.useMemo(() => {
    // Merge tags from custom list, templates, and any activities to ensure full coverage
    const merged = [
      ...(customTags || []),
      ...activityTemplates.flatMap((t) => t.tags || []),
      ...activities.flatMap((a) => a.tags || []),
    ]
      .filter(Boolean)
      .map((t) => (typeof t === "string" ? t.trim().toLowerCase() : String(t)))
      .filter(Boolean);
    return Array.from(new Set(merged));
  }, [customTags, activityTemplates, activities]);

  const [tagPickerTarget, setTagPickerTarget] = useState<{
    mode: "session" | "daily";
    activityId: string;
  } | null>(null);
  const canonicalTags = React.useMemo(
    () =>
      buildCanonicalTags({
        rpgTags,
        customTags,
        templates: activityTemplates,
        activities: [...activities, ...dailyActivities],
      }),
    [rpgTags, customTags, activityTemplates, activities, dailyActivities],
  );
  const canonicalTagWheelTags = React.useMemo(
    () =>
      canonicalTags.map((tag) => ({
        id: tag.storageValue,
        name: tag.name,
        color: tag.color,
        aliases: tag.aliases,
      })),
    [canonicalTags],
  );
  const sessionTagRatioActivities = React.useMemo(
    () =>
      activities.map((activity) => {
        const planSeconds = activity.countUp
          ? 0
          : Math.max(
              0,
              Number.isFinite(activity.originalPlannedSeconds)
                ? Number(activity.originalPlannedSeconds)
                : Number(activity.duration || 0) * 60,
            );
        const remaining = activity.countUp
          ? 0
          : Math.max(0, Number(activity.timeRemaining || 0));
        const actual = activity.countUp
          ? Math.max(0, Number(activity.timeRemaining || 0))
          : Number.isFinite(activity.completedElapsedSeconds)
            ? Math.max(0, Number(activity.completedElapsedSeconds))
            : Math.max(
                0,
                planSeconds -
                  Math.max(0, Number(activity.timeRemaining || 0)) +
                  Math.max(0, -Number(activity.timeRemaining || 0)),
              );
        return {
          id: activity.id,
          tagIds: normalizeAssignedTags(activity.tags),
          planSeconds,
          remainingSeconds: remaining,
          actualSeconds: actual,
          excluded: Boolean(activity.isRewardRest),
        };
      }),
    [activities],
  );
  const dailyTagRatioActivities = React.useMemo(
    () =>
      dailyActivities.map((activity) => {
        const planSeconds = Math.max(0, Number(activity.duration || 0) * 60);
        const actualSeconds = getRealTimeSpentInSeconds(activity);
        return {
          id: activity.id,
          tagIds: normalizeAssignedTags(activity.tags),
          planSeconds,
          remainingSeconds: Math.max(0, planSeconds - actualSeconds),
          actualSeconds,
        };
      }),
    [dailyActivities, currentTime],
  );
  const sessionTagRpg = useTagRpgLevels(
    canonicalTagWheelTags,
    sessionTagSelection,
    settings.tagRpgMinutesPerLevel,
  );
  const dailyTagRpg = useTagRpgLevels(
    canonicalTagWheelTags,
    dailyTagSelection,
    settings.tagRpgMinutesPerLevel,
  );
  const tagPickerActivity = tagPickerTarget
    ? (tagPickerTarget.mode === "session" ? activities : dailyActivities).find(
        (activity) => activity.id === tagPickerTarget.activityId,
      ) || null
    : null;

  const applyQuickTags = useCallback(
    (mode: "session" | "daily", activityId: string, nextTags: string[]) => {
      const source = (mode === "session" ? activities : dailyActivities).find(
        (activity) => activity.id === activityId,
      );
      if (!source) return;
      if (mode === "session") {
        setActivities((current) =>
          applyTagsToLinkedActivities(
            current,
            activityId,
            source.sharedId,
            nextTags,
          ),
        );
        if (source.sharedId) {
          setDailyActivities((current) =>
            applyTagsToLinkedActivities(current, "", source.sharedId, nextTags),
          );
        }
      } else {
        setDailyActivities((current) =>
          applyTagsToLinkedActivities(
            current,
            activityId,
            source.sharedId,
            nextTags,
          ),
        );
        if (source.sharedId) {
          setActivities((current) =>
            applyTagsToLinkedActivities(current, "", source.sharedId, nextTags),
          );
        }
      }
      const sourceName = normalizeTagName(source.name);
      setActivityTemplates((current) =>
        current.map((template) =>
          normalizeTagName(template.name) === sourceName
            ? { ...template, tags: nextTags }
            : template,
        ),
      );
      const sourceKey = source.sharedId
        ? `shared:${source.sharedId}`
        : `${mode}:${source.id}`;
      void setActivityDefinitionTags({
        activityDefinitionId: source.activityDefinitionId,
        sourceKey,
        name: source.name,
        color: source.color,
        tagIds: nextTags,
      })
        .then(({ value }) => {
          const attachDefinition = (current, targetMode) =>
            current.map((activity) =>
              (targetMode === mode && activity.id === activityId) ||
              (source.sharedId && activity.sharedId === source.sharedId)
                ? { ...activity, activityDefinitionId: value.id }
                : activity,
            );
          setActivities((current) => attachDefinition(current, "session"));
          setDailyActivities((current) => attachDefinition(current, "daily"));
        })
        .catch((error) =>
          console.error("Failed to update canonical activity tags", error),
        );
    },
    [activities, dailyActivities],
  );

  const toggleQuickTag = useCallback(
    (tag, selected: boolean) => {
      if (!tagPickerTarget || !tagPickerActivity) return;
      applyQuickTags(
        tagPickerTarget.mode,
        tagPickerTarget.activityId,
        setTagAssignment(tagPickerActivity.tags, tag, selected),
      );
    },
    [applyQuickTags, tagPickerActivity, tagPickerTarget],
  );

  const createQuickTag = useCallback(
    (name: string) => {
      if (!tagPickerTarget || !tagPickerActivity) return;
      const normalizedName = normalizeTagName(name);
      if (!normalizedName) return;
      setCustomTags((current) =>
        current.some((tag) => normalizeTagName(tag) === normalizedName)
          ? current
          : [...current, normalizedName],
      );
      applyQuickTags(
        tagPickerTarget.mode,
        tagPickerTarget.activityId,
        setTagAssignment(
          tagPickerActivity.tags,
          { name: normalizedName, storageValue: normalizedName },
          true,
        ),
      );
    },
    [applyQuickTags, tagPickerActivity, tagPickerTarget],
  );

  const syncOrganizerTags = useCallback((tags) => {
    const active = tags.filter((tag) => tag.archivedAtMs === undefined);
    setRpgTags((current) => {
      const currentById = new Map(current.map((tag) => [tag.id, tag]));
      const next = active.map((tag) => ({
        ...(currentById.get(tag.id) || {}),
        id: tag.id,
        name: tag.name,
        color: tag.color,
        aliases: tag.aliases,
        createdAt:
          currentById.get(tag.id)?.createdAt || new Date(tag.createdAtMs),
      }));
      return JSON.stringify(current) === JSON.stringify(next) ? current : next;
    });
    setCustomTags((current) => {
      const next = active
        .filter((tag) => tag.source !== "rpg")
        .map((tag) => tag.name);
      return JSON.stringify(current) === JSON.stringify(next) ? current : next;
    });
  }, []);

  const syncOrganizerTask = useCallback((task) => {
    const apply = (current) =>
      current.map((activity) =>
        activity.taskOccurrenceId === task.id
          ? {
              ...activity,
              name: task.title,
              color: task.color,
              tags: task.tagIds,
            }
          : activity,
      );
    setActivities(apply);
    setDailyActivities(apply);
  }, []);

  const syncOrganizerDefinitionTags = useCallback((definitionId, tagIds) => {
    const apply = (current) =>
      current.map((activity) =>
        activity.activityDefinitionId === definitionId
          ? { ...activity, tags: tagIds }
          : activity,
      );
    setActivities(apply);
    setDailyActivities(apply);
    setActivityTemplates((current) =>
      current.map((template) =>
        template.activityDefinitionId === definitionId
          ? { ...template, tags: tagIds }
          : template,
      ),
    );
  }, []);

  // Helpers
  const upsertCategory = useCallback((name: string) => {
    const v = name.trim().toLowerCase();
    if (!v) return;
    setCustomCategories((prev) => (prev.includes(v) ? prev : [...prev, v]));
  }, []);
  const upsertTag = useCallback((name: string) => {
    const v = name.trim().toLowerCase();
    if (!v) return;
    setCustomTags((prev) => (prev.includes(v) ? prev : [...prev, v]));
  }, []);
  const updateActivityCategory = useCallback(
    (activityId: string, category?: string) => {
      setActivities((prev) =>
        prev.map((a) => (a.id === activityId ? { ...a, category } : a)),
      );
    },
    [setActivities],
  );
  const updateActivityTags = useCallback(
    (activityId: string, tags: string[]) => {
      const nextTags = normalizeAssignedTags(tags);
      const source = activities.find((activity) => activity.id === activityId);
      setActivities((prev) =>
        prev.map((a) => (a.id === activityId ? { ...a, tags: nextTags } : a)),
      );
      if (source) {
        const sourceName = normalizeTagName(source.name);
        setActivityTemplates((prev) =>
          prev.map((template) =>
            normalizeTagName(template.name) === sourceName
              ? { ...template, tags: nextTags }
              : template,
          ),
        );
      }
    },
    [activities, setActivities, setActivityTemplates],
  );

  const applyTagSuggestion = useCallback(
    (activityId: string, suggestion: string) => {
      // Replace the last token with suggestion
      const raw = tagDraft;
      const parts = raw
        .split(",")
        .map((s) => s.trim())
        .filter(() => true);
      if (parts.length === 0) {
        setTagDraft(suggestion);
        updateActivityTags(activityId, [suggestion]);
        return;
      }
      parts[parts.length - 1] = suggestion;
      const cleaned = Array.from(
        new Set(parts.filter(Boolean).map((s) => s.toLowerCase())),
      );
      setTagDraft(cleaned.join(", "));
      updateActivityTags(activityId, cleaned);
    },
    [tagDraft, updateActivityTags],
  );

  const saveActivityQuick = useCallback(
    (activityId: string) => {
      const a = activities.find((x) => x.id === activityId);
      if (!a) return;
      // Save as template for later reuse (include category/tags)
      const existing = activityTemplates.find(
        (t) => t.name.toLowerCase() === a.name.toLowerCase(),
      );
      const payload: ActivityTemplate = {
        id: existing?.id || Date.now().toString(),
        name: a.name,
        color: a.color,
        category: a.category,
        tags: a.tags || [],
      };
      if (existing) {
        setActivityTemplates((prev) =>
          prev.map((t) =>
            t.id === existing.id
              ? ({ ...t, ...payload } as ActivityTemplate)
              : t,
          ),
        );
      } else {
        setActivityTemplates((prev) => [...prev, payload]);
      }
    },
    [activities, activityTemplates, setActivityTemplates],
  );

  // Save RPG tags to localStorage
  useEffect(() => {
    try {
      localStorage.setItem("timeSliceRPGTags", JSON.stringify(rpgTags));
    } catch (e) {
      console.error("Failed to save RPG tags to localStorage:", e);
    }
  }, [rpgTags]);

  // Helper function to sync progress between shared activities
  const syncSharedProgress = useCallback(
    (updatedActivity: Activity, isSessionActivity: boolean) => {
      if (!updatedActivity.sharedId) return;
      const sharedId = updatedActivity.sharedId;

      if (isSessionActivity) {
        // Compute current total elapsed seconds across all session activities with this sharedId
        const totalSessionElapsedSec = activities
          .filter((sa) => sa.sharedId === sharedId)
          .reduce((sum, sa) => {
            // If completed with preserved elapsed, prefer that for accuracy
            if (sa.isCompleted && Number.isFinite(sa.completedElapsedSeconds)) {
              return sum + Math.max(0, sa.completedElapsedSeconds || 0);
            }
            if (sa.countUp) {
              return sum + Math.max(0, sa.timeRemaining || 0);
            }
            // Compute planned seconds for this session based on current duration settings
            const sessionMinutes = (() => {
              if (durationType === "endTime") {
                const now = new Date();
                const [endHour, endMinute] = endTime.split(":").map(Number);
                const endDate = new Date();
                endDate.setHours(endHour, endMinute, 0, 0);
                if (endDate < now) endDate.setDate(endDate.getDate() + 1);
                return Math.max(
                  0,
                  Math.round((endDate.getTime() - now.getTime()) / 60000),
                );
              }
              return totalHours * 60 + totalMinutes;
            })();
            const totalSessionSeconds = sessionMinutes * 60;
            let planned = 0;
            if (sa.percentage && sa.percentage > 0)
              planned = (sa.percentage / 100) * totalSessionSeconds;
            else if (sa.duration && sa.duration > 0) planned = sa.duration * 60;
            const tr = sa.timeRemaining;
            if (typeof tr === "number") {
              const elapsed =
                tr >= 0 ? Math.max(0, planned - tr) : planned + Math.abs(tr);
              return sum + elapsed;
            }
            return sum;
          }, 0);

        const prevSnapshot = sharedElapsedSnapshotRef.current[sharedId] || 0;
        const rawDelta = totalSessionElapsedSec - prevSnapshot;
        const deltaSec = Math.max(0, Math.floor(rawDelta));
        // Update snapshot immediately to avoid double-adding (keep largest value)
        sharedElapsedSnapshotRef.current[sharedId] = Math.max(
          prevSnapshot,
          totalSessionElapsedSec,
        );

        // If we have positive whole‑second delta, apply incremental update
        if (deltaSec > 0) {
          const deltaMin = deltaSec / 60; // allow fractional minutes
          setDailyActivities((prev) =>
            prev.map((dailyActivity) => {
              if (dailyActivity.sharedId !== sharedId) return dailyActivity;
              const targetDuration = Math.max(0, dailyActivity.duration || 0);
              const currentSpent = Number.isFinite(dailyActivity.timeSpent)
                ? dailyActivity.timeSpent || 0
                : 0;
              const newSpent = Math.min(
                targetDuration,
                currentSpent + deltaMin,
              );
              const computedStatus =
                newSpent >= targetDuration
                  ? "completed"
                  : newSpent > 0
                    ? "active"
                    : dailyActivity.status || "scheduled";
              return {
                ...dailyActivity,
                timeSpent: newSpent,
                status: dailyActivity.earlyCompleted
                  ? "completed"
                  : computedStatus,
              };
            }),
          );
        } else if (updatedActivity.isCompleted) {
          // Force a final flush for completion in case last delta already captured in snapshot timing
          const finalMinutes = totalSessionElapsedSec / 60;
          setDailyActivities((prev) =>
            prev.map((dailyActivity) => {
              if (dailyActivity.sharedId !== sharedId) return dailyActivity;
              const targetDuration = Math.max(0, dailyActivity.duration || 0);
              const currentSpent = Number.isFinite(dailyActivity.timeSpent)
                ? dailyActivity.timeSpent || 0
                : 0;
              // Only update if we are short of the computed final minutes (within target cap)
              if (
                currentSpent >=
                Math.min(targetDuration, finalMinutes) - 0.0001
              )
                return dailyActivity;
              const newSpent = Math.min(targetDuration, finalMinutes);
              const computedStatus =
                newSpent >= targetDuration
                  ? "completed"
                  : newSpent > 0
                    ? "active"
                    : dailyActivity.status || "scheduled";
              return {
                ...dailyActivity,
                timeSpent: newSpent,
                status: dailyActivity.earlyCompleted
                  ? "completed"
                  : computedStatus,
              };
            }),
          );
        }
      } else {
        // Daily -> Session: only apply monotonic progress (never increase timeRemaining or force-complete session)
        setActivities((prev) =>
          prev.map((sessionActivity) => {
            if (sessionActivity.sharedId !== sharedId) return sessionActivity;
            const durationMin = Math.max(0, sessionActivity.duration || 0);
            const desiredProgressPct =
              durationMin > 0
                ? ((updatedActivity.timeSpent || 0) / durationMin) * 100
                : 0;
            const desiredRemainingSec = Math.max(
              0,
              Math.round(
                (1 - Math.min(1, desiredProgressPct / 100)) * durationMin * 60,
              ),
            );
            const currentRemainingSec = Math.max(
              0,
              Math.round(sessionActivity.timeRemaining || 0),
            );
            const nextRemaining = Math.min(
              currentRemainingSec,
              desiredRemainingSec,
            ); // only move forward (reduce remaining)
            // If daily was marked completed via early-complete, do NOT force session completion; only reduce remaining
            const shouldForceComplete =
              updatedActivity.status === "completed" &&
              !updatedActivity.earlyCompleted;
            return {
              ...sessionActivity,
              isCompleted:
                shouldForceComplete || nextRemaining === 0
                  ? true
                  : sessionActivity.isCompleted,
              timeRemaining: nextRemaining,
            };
          }),
        );
      }
    },
    [activities, durationType, endTime, totalHours, totalMinutes],
  );

  // Flush all shared session activities to daily when session stops (transition active->inactive)
  const prevIsTimerActiveRef = useRef<boolean>(false);
  useEffect(() => {
    const wasActive = prevIsTimerActiveRef.current;
    if (wasActive && !isTimerActive) {
      // Session just stopped; flush each sharedId once
      const processed: Record<string, boolean> = {};
      activities.forEach((sa) => {
        if (!sa.sharedId) return;
        if (processed[sa.sharedId]) return;
        processed[sa.sharedId] = true;
        syncSharedProgress(sa, true);
      });
      // Also ensure any daily active activity is stopped to prevent stuck active state
      setDailyActivities((prev) =>
        prev.map((d) => {
          if (d.isActive || d.status === "active") {
            const startedAt = d.startedAt ? new Date(d.startedAt) : null;
            const extraMinutes = startedAt
              ? Math.max(
                  0,
                  Math.floor((Date.now() - startedAt.getTime()) / 60000),
                )
              : 0;
            const newTimeSpent = (d.timeSpent || 0) + extraMinutes;
            return {
              ...d,
              isActive: false,
              status:
                newTimeSpent >= Math.max(0, d.duration || 0)
                  ? "completed"
                  : "scheduled",
              timeSpent: newTimeSpent,
              startedAt: null,
            };
          }
          return d;
        }),
      );
    }
    prevIsTimerActiveRef.current = isTimerActive;
  }, [isTimerActive, activities, syncSharedProgress]);

  // Helper function to check if a template should be active based on recurring schedule
  const isTemplateActiveToday = useCallback(
    (template: ActivityTemplate, currentDate: Date) => {
      // If no recurring schedule, only check time windows
      if (!template.recurring || template.recurring.type === "none") {
        return false;
      }

      const dayOfWeek = currentDate.getDay(); // 0 = Sunday, 6 = Saturday
      const dayOfMonth = currentDate.getDate();
      const monthDay = `${String(currentDate.getMonth() + 1).padStart(2, "0")}-${String(dayOfMonth).padStart(2, "0")}`;

      switch (template.recurring.type) {
        case "every-day":
          return true;

        case "specific-days-week":
          return template.recurring.daysOfWeek?.includes(dayOfWeek) || false;

        case "specific-days-month":
          return template.recurring.daysOfMonth?.includes(dayOfMonth) || false;

        case "specific-days-year":
          return template.recurring.daysOfYear?.includes(monthDay) || false;

        case "interval":
          // Simple interval logic - could be enhanced with a start date
          const daysSinceEpoch = Math.floor(
            currentDate.getTime() / (1000 * 60 * 60 * 24),
          );
          return daysSinceEpoch % (template.recurring.intervalDays || 1) === 0;

        case "repeat":
          // Similar to interval but with different semantics
          const daysSinceEpoch2 = Math.floor(
            currentDate.getTime() / (1000 * 60 * 60 * 24),
          );
          const interval = template.recurring.repeatDays || 2;

          if (template.recurring.alternatesDays) {
            // Alternate days logic
            return daysSinceEpoch2 % 2 === 0;
          }

          return daysSinceEpoch2 % interval === 0;

        default:
          return false;
      }
    },
    [],
  );

  // Time window activity syncing function
  const syncTimeWindowActivities = useCallback(() => {
    const now = new Date();
    const currentTimeStr = now.toTimeString().slice(0, 5); // HH:MM format

    // Check which templates should be active now based on both time windows and recurring schedules
    const activeTemplates = activityTemplates.filter((template) => {
      // First check if it's scheduled for today based on recurring pattern
      const isScheduledToday = isTemplateActiveToday(template, now);

      // If it has time windows, also check if current time is within the window
      if (template.startTime && template.endTime && !template.isAllDay) {
        const start = template.startTime;
        const end = template.endTime;
        let isInTimeWindow = false;

        if (start <= end) {
          // Same day window (e.g., 09:00 - 17:00)
          isInTimeWindow = currentTimeStr >= start && currentTimeStr <= end;
        } else {
          // Overnight window (e.g., 22:00 - 06:00)
          isInTimeWindow = currentTimeStr >= start || currentTimeStr <= end;
        }

        return isScheduledToday && isInTimeWindow;
      }

      // For all-day activities or activities without time windows, just check if scheduled today
      if (template.isAllDay || (!template.startTime && !template.endTime)) {
        return isScheduledToday;
      }

      return false;
    });

    // For session mode - add missing templates to activities
    if (currentMode === "session") {
      const existingActivityNames = activities.map((a) => a.name.toLowerCase());

      activeTemplates.forEach((template) => {
        const templateNameLower = template.name.toLowerCase();
        if (!existingActivityNames.includes(templateNameLower)) {
          // Add template as new activity to session
          const duration = template.presetDuration || 60; // Use preset duration or default 1 hour
          const newActivity = {
            id: `activity-${Date.now()}-${Math.random()}`,
            name: template.name,
            color: template.color,
            duration: duration,
            percentage: 0,
            timeRemaining: duration * 60, // Convert minutes to seconds
            isCompleted: false,
            isLocked: false,
            countUp: false,
            tags: template.tags,
          };

          setActivities((prev) => [...prev, newActivity]);
          console.log(
            `Auto-added recurring activity from template: ${template.name} (${duration}m)`,
          );
        }
      });
    }

    // For daily mode - add missing templates to daily activities
    if (currentMode === "daily") {
      const existingDailyActivityNames = dailyActivities.map((a) =>
        a.name.toLowerCase(),
      );

      activeTemplates.forEach((template) => {
        const templateNameLower = template.name.toLowerCase();
        if (!existingDailyActivityNames.includes(templateNameLower)) {
          // Check if this is a flexible recurring activity that was already completed today
          const wasCompletedToday =
            template.recurring?.isFlexible &&
            dailyActivities.some(
              (a) =>
                a.name.toLowerCase() === templateNameLower &&
                a.status === "completed",
            );

          // Skip adding if it was already completed today and is flexible
          if (wasCompletedToday) {
            return;
          }

          // Add template as new daily activity
          const duration =
            template.presetDuration || (template.isAllDay ? 120 : 60); // Use preset or smart default
          const percentage = (duration / (24 * 60)) * 100;

          const newDailyActivity = {
            id: `activity-${Date.now()}-${Math.random()}`,
            name: template.name,
            color: template.color,
            duration: duration,
            percentage: Math.round(percentage * 10) / 10,
            isAllDay: !!template.isAllDay,
            startTime: template.startTime,
            endTime: template.endTime,
            status: "scheduled",
            isActive: false,
            timeSpent: 0,
            startedAt: null,
            subtasks: [],
            tags: template.tags,
          };

          setDailyActivities((prev) => [...prev, newDailyActivity]);
          console.log(
            `Auto-added recurring daily activity from template: ${template.name} (${duration}m)`,
          );
        }
      });
    }
  }, [
    activityTemplates,
    activities,
    dailyActivities,
    currentMode,
    isTemplateActiveToday,
  ]);

  // Scheduling checks are minute-based; live timer rendering uses the shared scheduler.
  useEffect(() => {
    if (currentMode === "daily") {
      const syncDailySchedule = () => {
        setCurrentTime(new Date());
        syncTimeWindowActivities();
      };
      syncDailySchedule();
      const interval = setInterval(syncDailySchedule, 60 * 1000);
      return () => clearInterval(interval);
    } else if (currentMode === "session") {
      // For session mode, check time-window activities once when switching to session mode
      // and then every 5 minutes
      syncTimeWindowActivities();
      const interval = setInterval(
        () => {
          syncTimeWindowActivities();
        },
        5 * 60 * 1000,
      ); // Every 5 minutes
      return () => clearInterval(interval);
    }
  }, [currentMode, syncTimeWindowActivities]);

  // Helper function to check if flowmodoro should reset
  const checkIfShouldReset = (currentTime, lastResetTime) => {
    const startTime = settings.flowmodoroResetStartTime.split(":").map(Number);
    const endTime = settings.flowmodoroResetEndTime.split(":").map(Number);

    const currentHour = currentTime.getHours();
    const currentMinute = currentTime.getMinutes();
    const currentTotalMinutes = currentHour * 60 + currentMinute;

    const startTotalMinutes = startTime[0] * 60 + startTime[1];
    const endTotalMinutes = endTime[0] * 60 + endTime[1];

    // Different day = reset
    if (currentTime.toDateString() !== lastResetTime.toDateString()) {
      return true;
    }

    // Check if current time is at reset boundaries
    if (
      currentTotalMinutes === startTotalMinutes ||
      currentTotalMinutes === endTotalMinutes
    ) {
      return true;
    }

    return false;
  };

  // Add flowmodoro state
  const [flowmodoroState, setFlowmodoroState] = useState(() => {
    try {
      const saved = localStorage.getItem("timeSliceFlowmodoro");
      const now = new Date();
      const expiry = settings.flowmodoroRelaxationVaultExpiry || "never";
      const resetTime = settings.flowmodoroResetStartTime || "06:00";
      const defaultState = {
        availableRestTime: 0, // in seconds
        availableRestMinutes: 0, // in minutes (calculated from availableRestTime)
        relaxationVaultSeconds: 0,
        relaxationVaultPeriodKey: flowRewardPeriodKey(now, expiry, resetTime),
        relaxationVaultExpiryPolicy: expiry,
        totalEarnedToday: 0, // Total earned rest time today
        cycleCount: 0,
        isOnBreak: false,
        breakTimeRemaining: 0,
        initialBreakDuration: 0, // Track original break duration for progress calculation
        lastResetDate: new Date().toDateString(), // Track when last reset occurred
        accumulatedFractionalTime: 0, // Track fractional seconds for accurate ratio calculation
      };

      if (saved) {
        const parsed = JSON.parse(saved);
        // Check if we need to reset based on time
        const lastReset = new Date(parsed.lastResetDate || now.toDateString());
        const shouldReset = checkIfShouldReset(now, lastReset);

        if (shouldReset) {
          return normalizeFlowRewardFields(
            {
              ...defaultState,
              ...parsed,
              availableRestTime: 0,
              totalEarnedToday: 0,
              cycleCount: 0,
              accumulatedFractionalTime: 0,
              lastResetDate: now.toDateString(),
            },
            now,
            expiry,
            resetTime,
          );
        }

        return normalizeFlowRewardFields(
          { ...defaultState, ...parsed },
          now,
          expiry,
          resetTime,
        );
      }

      return normalizeFlowRewardFields(defaultState, now, expiry, resetTime);
    } catch (e) {
      return normalizeFlowRewardFields(
        {
          availableRestTime: 0,
          relaxationVaultSeconds: 0,
          totalEarnedToday: 0,
          cycleCount: 0,
          isOnBreak: false,
          breakTimeRemaining: 0,
          initialBreakDuration: 0,
          lastResetDate: new Date().toDateString(),
          accumulatedFractionalTime: 0,
        },
        new Date(),
        settings.flowmodoroRelaxationVaultExpiry || "never",
        settings.flowmodoroResetStartTime || "06:00",
      );
    }
  });
  const flowmodoroStateRef = useRef(flowmodoroState);
  const [focusRestRun, setFocusRestRun] = useState(() => {
    try { return normalizeFocusRest(JSON.parse(localStorage.getItem("timeSliceFocusRest") || "null")) || createFocusRest(); }
    catch { return createFocusRest(); }
  });
  const focusRestRunRef = useRef(focusRestRun);
  const focusRestReadyRef = useRef(!isFocusRestBusy(focusRestRun));
  const focusRestBusy = isFocusRestBusy(focusRestRun);
  const commitFocusRest = useCallback((result, flush = false) => {
    if (!timerController.getSnapshot().isController) return;
    focusRestRunRef.current = result.run;
    flowmodoroStateRef.current = result.flow;
    setFocusRestRun(result.run);
    setFlowmodoroState(result.flow);
    // Both volatile keys are queued synchronously and flushed together at boundaries.
    localStorage.setItem("timeSliceFocusRest", JSON.stringify(result.run));
    localStorage.setItem("timeSliceFlowmodoro", JSON.stringify(result.flow));
    if (flush) void flushAppStorage();
  }, []);
  const handleFocusRestAction = (action, value) => {
    if (!timerController.getSnapshot().isController) return;
    if (!focusRestReadyRef.current) return;
    const nowMs = Date.now();
    const run = focusRestRunRef.current;
    const flow = flowmodoroStateRef.current;
    const config = {
      ratio: Math.max(1, Math.min(60, Number(settings.flowmodoroRatio) || 5)),
      quickReserveCapSeconds: Math.max(0, Number(settings.flowmodoroQuickReserveMinutes) || 0) * 60,
      vaultCapSeconds: Math.max(0, Number(settings.flowmodoroRelaxationVaultMaxMinutes) || 0) * 60,
      scheduledRewardRestSeconds: scheduledRewardRestSeconds(activitiesRef.current),
      expiry: settings.flowmodoroRelaxationVaultExpiry || "never",
      resetTime: settings.flowmodoroResetStartTime || "06:00",
      quickResetEndTime: settings.flowmodoroResetEndTime || "23:59",
    };
    if (action === "start") {
      if (isFocusRestBusy(run) || isTimerActive || freeFlowActive || singleActivityState.isActive || flow.isOnBreak || dailyActivities.some(a => a.isActive)) return;
      const result = {
        run: startFocusRest(value === undefined ? null : value, config, nowMs),
        flow: prepareFocusRestBank(flow, config, nowMs),
      };
      commitFocusRest(result, true);
    } else if (action === "switch") {
      const fromIdle = run.status === "idle";
      if (fromIdle && (isTimerActive || freeFlowActive || singleActivityState.isActive || flow.isOnBreak || dailyActivities.some(a => a.isActive))) return;
      const fresh = fromIdle || run.status === "completed";
      // A bank-only break is already finished work, never a hidden running activity.
      const switchRun = fromIdle ? { ...startFocusRest(null, config, nowMs), status: "completed", workFinished: true } : fresh ? { ...run, config } : run;
      const switched = switchFocusRest(switchRun, fresh ? prepareFocusRestBank(flow, config, nowMs) : flow, value, nowMs);
      commitFocusRest(fromIdle && switched.run.phase !== "rest" ? { ...switched, run } : switched, true);
    }
    else if (action === "pause") commitFocusRest(pauseFocusRest(run, flow, nowMs), true);
    else if (action === "reset") commitFocusRest(resetFocusRest(run, flow, nowMs), true);
    else if (action === "finish") commitFocusRest(finishFocusRest(run, flow, nowMs), true);
  };
  useEffect(() => {
    if (!isFocusRestBusy(focusRestRunRef.current)) return;
    setCurrentMode("focus-rest");
    let cancelled = false;
    focusRestReadyRef.current = false;
    if (controller.isController) {
      // Refresh the paired durable checkpoint on takeover before doing catch-up.
      void timeSliceDb.compatibility.bulkGet(["timeSliceFocusRest", "timeSliceFlowmodoro"]).then(records => {
        if (cancelled || !timerController.getSnapshot().isController) return;
        const savedRun = normalizeFocusRest(JSON.parse(records[0]?.value || "null"));
        const savedFlow = JSON.parse(records[1]?.value || "null");
        if (savedRun && savedFlow) commitFocusRest(advanceFocusRest(savedRun, savedFlow, Date.now()), true);
        focusRestReadyRef.current = true;
      }).catch(error => console.error("Could not restore Focus & Rest checkpoint", error));
    }
    return () => { cancelled = true; };
  }, [controller.isController, commitFocusRest]);
  const currentActivityIndexRef = useRef(currentActivityIndex);
  const sessionPlanFrozenRef = useRef(sessionPlanFrozen);
  useEffect(() => {
    flowmodoroStateRef.current = flowmodoroState;
  }, [flowmodoroState]);
  useEffect(() => {
    currentActivityIndexRef.current = currentActivityIndex;
  }, [currentActivityIndex]);
  useEffect(() => {
    sessionPlanFrozenRef.current = sessionPlanFrozen;
  }, [sessionPlanFrozen]);

  const persistSessionRunSnapshot = useCallback(
    (
      status: "idle" | "running" | "paused",
      overrides: {
        activities?: Activity[];
        currentActivityIndex?: number;
        vaultSeconds?: number;
        flowmodoroState?: typeof flowmodoroState;
        sessionPlanFrozen?: boolean;
        observedAtMs?: number;
        sessionRewardContract?: SessionRewardContract;
      } = {},
    ) => {
      if (!timerController.getSnapshot().isController) return Promise.resolve();
      const snapshot = createSessionRunSnapshot({
        status,
        currentActivityIndex:
          overrides.currentActivityIndex ?? currentActivityIndexRef.current,
        lastReconciledAtMs:
          status === "running" ? (overrides.observedAtMs ?? Date.now()) : null,
        sessionPlanFrozen:
          overrides.sessionPlanFrozen ?? sessionPlanFrozenRef.current,
        initialAllocatedSeconds:
          initialTotalAllocatedRef.current > 0
            ? initialTotalAllocatedRef.current
            : null,
        sessionRewardContract:
          overrides.sessionRewardContract ?? sessionRewardContractRef.current,
      });
      return saveSessionRun({
        snapshot,
        activities: overrides.activities ?? activitiesRef.current,
        vaultSeconds: overrides.vaultSeconds ?? vaultTimeRef.current,
        flowmodoroState:
          overrides.flowmodoroState ?? flowmodoroStateRef.current,
      });
    },
    [],
  );

  const checkpointActiveSession = useCallback(
    (observedAtMs: number) => {
      if (!isTimerActive || isPaused) return;
      return persistSessionRunSnapshot("running", { observedAtMs });
    },
    [isPaused, isTimerActive, persistSessionRunSnapshot],
  );

  // Unified helper to award Flowmodoro rest time given elapsed focused work seconds.
  // Handles ratio conversion, fractional accumulation, caps, optional deferred (smooth) catch-up.
  const awardFlowmodoroWork = useCallback(
    (elapsedSecs: number, opts: { deferLargeCatchup?: boolean } = {}) => {
      if (!settings.flowmodoroEnabled) return;
      if (!elapsedSecs || elapsedSecs <= 0) return;
      const ratio = Math.max(1, settings.flowmodoroRatio || 1);
      const quickReserveCapSeconds = Math.max(
        0,
        (settings.flowmodoroQuickReserveMinutes || 0) * 60,
      );
      const limits = {
        quickReserveCapSeconds,
        vaultCapSeconds: Math.max(
          0,
          (settings.flowmodoroRelaxationVaultMaxMinutes || 0) * 60,
        ),
        scheduledRewardRestSeconds: scheduledRewardRestSeconds(
          activitiesRef.current,
        ),
      };
      setFlowmodoroState((prev) => {
        const current = prev;
        if (current.isOnBreak) return current;
        const accum = (prev.accumulatedFractionalTime || 0) + elapsedSecs;
        const restToAdd = Math.floor(accum / ratio);
        const remainingFrac = accum % ratio;
        if (restToAdd <= 0) {
          return { ...current, accumulatedFractionalTime: accum };
        }

        // Optional smoothing / deferral for large catch-up bursts
        const shouldDefer =
          opts.deferLargeCatchup &&
          settings.flowmodoroSmoothCatchup &&
          restToAdd > 5;
        if (shouldDefer) {
          const pending = ((current as any).pendingCatchup || 0) + restToAdd;
          return {
            ...current,
            pendingCatchup: pending,
            accumulatedFractionalTime: remainingFrac,
          } as any;
        }

        const awarded = awardFocusedFlowTime(
          { ...current, accumulatedFractionalTime: 0 },
          accum,
          ratio,
          limits,
        );
        return {
          ...awarded.state,
          availableRestMinutes: Math.floor(
            awarded.state.availableRestTime / 60,
          ),
          accumulatedFractionalTime: remainingFrac,
        };
      });
    },
    [
      settings.flowmodoroEnabled,
      settings.flowmodoroRatio,
      settings.flowmodoroQuickReserveMinutes,
      settings.flowmodoroRelaxationVaultMaxMinutes,
      settings.flowmodoroRelaxationVaultExpiry,
      settings.flowmodoroResetStartTime,
      settings.flowmodoroSmoothCatchup,
    ],
  );

  // Siphon Time functionality (NEW)
  const siphonTime = (
    sourceActivityId,
    targetActivityId,
    amount,
    targetIsVault = false,
  ) => {
    if (!Number.isFinite(amount) || amount <= 0) return;
    // Protect against modifying completed or count-up activities
    const src = activities.find((a) => a.id === sourceActivityId);
    const tgt = activities.find((a) => a.id === targetActivityId);

    if (!targetIsVault && targetActivityId !== "vault") {
      if (tgt && (tgt.isCompleted || tgt.countUp)) return; // don't add to completed or count-up
    }
    if (sourceActivityId !== "vault") {
      if (src && (src.isCompleted || src.countUp)) return; // don't siphon from completed or count-up
    }

    if (targetIsVault) {
      setActivities((prev) =>
        prev.map((act) => {
          if (act.id === sourceActivityId) {
            if (act.isCompleted || act.countUp) return act; // Do not modify preserved or count-up
            return {
              ...act,
              timeRemaining: Math.max(0, (act.timeRemaining || 0) - amount),
            };
          }
          return act;
        }),
      );
      setVaultTime((prev) => prev + amount);
    } else if (sourceActivityId === "vault") {
      const actualAmount = Math.min(amount, vaultTime);
      if (actualAmount <= 0) return;
      setVaultTime((prev) => prev - actualAmount);
      setActivities((prev) =>
        prev.map((act) => {
          if (act.id === targetActivityId) {
            if (act.isCompleted || act.countUp) return act; // Do not add to preserved or count-up
            return {
              ...act,
              timeRemaining: (act.timeRemaining || 0) + actualAmount,
            };
          }
          return act;
        }),
      );
    } else {
      setActivities((prev) =>
        prev.map((act) => {
          if (act.id === sourceActivityId) {
            if (act.isCompleted || act.countUp) return act;
            return {
              ...act,
              timeRemaining: Math.max(0, (act.timeRemaining || 0) - amount),
            };
          }
          if (act.id === targetActivityId) {
            if (act.isCompleted || act.countUp) return act;
            return { ...act, timeRemaining: (act.timeRemaining || 0) + amount };
          }
          return act;
        }),
      );
    }
  };

  const pauseTimersForFlowBreak = (
    behavior: "drain" | "postpone",
    observedAtMs: number,
  ) => {
    if (behavior !== "postpone") {
      return { postponedDailyActivityIds: [], postponedSingleActivity: false };
    }
    const pausedDailyIds = dailyActivities
      .filter((activity) => activity.isActive && activity.startedAt)
      .map((activity) => activity.id);
    if (pausedDailyIds.length > 0) {
      setDailyActivities((previous) =>
        previous.map((activity) => {
          if (!pausedDailyIds.includes(activity.id) || !activity.startedAt)
            return activity;
          const timeSpentSeconds = elapsedSecondsAt(
            {
              accumulatedSeconds: Number.isFinite(activity.timeSpentSeconds)
                ? activity.timeSpentSeconds
                : Math.max(0, Number(activity.timeSpent || 0) * 60),
              startedAt: activity.startedAt,
              running: true,
            },
            observedAtMs,
          );
          return {
            ...activity,
            timeSpentSeconds,
            timeSpent: Math.floor(timeSpentSeconds / 60),
            startedAt: null,
          };
        }),
      );
    }
    const postponedSingleActivity =
      singleActivityState.isActive && !singleActivityState.isPaused;
    if (postponedSingleActivity) {
      setSingleActivityState((previous) => ({
        ...previous,
        isPaused: true,
        elapsedSeconds: elapsedSecondsAt(
          {
            accumulatedSeconds: previous.elapsedSeconds,
            startedAt: previous.startTime,
            running: true,
          },
          observedAtMs,
        ),
        startTime: null,
      }));
    }
    return {
      postponedDailyActivityIds: pausedDailyIds,
      postponedSingleActivity,
    };
  };

  const resumeTimersAfterFlowBreak = useCallback(
    (state, observedAtMs: number) => {
      const resumedAt = new Date(observedAtMs);
      const pausedDailyIds = Array.isArray(state.postponedDailyActivityIds)
        ? state.postponedDailyActivityIds
        : [];
      if (pausedDailyIds.length > 0) {
        setDailyActivities((previous) =>
          previous.map((activity) =>
            pausedDailyIds.includes(activity.id) && activity.isActive
              ? { ...activity, startedAt: resumedAt }
              : activity,
          ),
        );
      }
      if (state.postponedSingleActivity) {
        setSingleActivityState((previous) =>
          previous.isActive
            ? {
                ...previous,
                isPaused: false,
                startTime: resumedAt,
              }
            : previous,
        );
      }
    },
    [],
  );

  // Simplified flowmodoro functions
  const takeFlowmodoroBreak = (
    duration,
    source: "reserve" | "vault" | "combined" = "reserve",
  ) => {
    if (isFocusRestBusy(focusRestRunRef.current)) return;
    if (!settings.flowmodoroEnabled) return;
    if (isTimerActive && sessionRewardContractRef.current?.status === "active") {
      window.alert(
        "Quick Reserve is paused while this Session Reward Goal is active. Use earned Reward Rest instead.",
      );
      return;
    }
    window.dispatchEvent(new Event("timeslice:flow-rest-start"));
    const now = new Date();
    const current = flowmodoroStateRef.current;
    const initiallyFunded = fundFlowBreak(
      current,
      duration,
      source,
      settings.flowmodoroMode === "postpone" ? "postpone" : "drain",
    );
    if (initiallyFunded.durationSeconds <= 0) return;
    const breakBehavior =
      initiallyFunded.funding.vaultSeconds > 0
        ? settings.flowmodoroRelaxationVaultMode === "drain"
          ? "drain"
          : "postpone"
        : settings.flowmodoroMode === "postpone"
          ? "postpone"
          : "drain";
    const breakDuration = initiallyFunded.durationSeconds;
    const breakStartedAtMs = Date.now();
    const postponedTimers = pauseTimersForFlowBreak(
      breakBehavior,
      breakStartedAtMs,
    );
    ensuredSessionRecordingRef.current = "";
    ensuredDailyRecordingRef.current = "";
    ensuredSingleRecordingRef.current = "";
    if (
      timerController.getSnapshot().isController &&
      isTimerActive &&
      !isPaused
    ) {
      void endActivitySession("session", "flow-break", breakStartedAtMs).catch(
        (error) =>
          console.error("Failed to pause Session activity recording", error),
      );
    }
    if (timerController.getSnapshot().isController && activeDailyActivity) {
      void endActivitySession(
        `daily:${activeDailyActivity}`,
        "flow-break",
        breakStartedAtMs,
      ).catch((error) =>
        console.error("Failed to pause Daily activity recording", error),
      );
    }
    if (
      timerController.getSnapshot().isController &&
      singleActivityState.isActive &&
      !singleActivityState.isPaused
    ) {
      void endActivitySession("single", "flow-break", breakStartedAtMs).catch(
        (error) =>
          console.error("Failed to pause Single activity recording", error),
      );
    }
    flowBreakDrainSourceRef.current = null;
    const nextFlowmodoroState = {
      ...initiallyFunded.state,
      isOnBreak: true,
      breakTimeRemaining: breakDuration,
      initialBreakDuration: breakDuration, // Store initial duration for progress calculation
      activeBreakBehavior: breakBehavior,
      ...postponedTimers,
      availableRestMinutes: Math.floor(
        initiallyFunded.state.availableRestTime / 60,
      ),
    };
    flowmodoroStateRef.current = nextFlowmodoroState;
    setFlowmodoroState(nextFlowmodoroState);
    localStorage.setItem(
      "timeSliceFlowmodoro",
      JSON.stringify(nextFlowmodoroState),
    );
    void flushAppStorage();
    if (isTimerActive) {
      void persistSessionRunSnapshot("running", {
        flowmodoroState: nextFlowmodoroState,
      });
    }

    void persistModeTimer(
      "flowmodoro:break",
      "start",
      breakDuration * 1_000,
    ).catch((error) =>
      console.error("Failed to start Flowmodoro break timer", error),
    );

    // Don't stop the main timer - flowmodoro break runs alongside the session
    // The break timer is handled separately in handleTimerTick
  };

  const skipFlowmodoroBreak = () => {
    flowBreakDrainSourceRef.current = null;
    const now = new Date();
    const currentPeriodKey = flowRewardPeriodKey(
      now,
      settings.flowmodoroRelaxationVaultExpiry || "never",
      settings.flowmodoroResetStartTime || "06:00",
    );
    const current = flowmodoroStateRef.current;
    const refunded = refundUnusedFlowBreak(
      current,
      current.breakTimeRemaining,
      currentPeriodKey,
    );
    resumeTimersAfterFlowBreak(current, now.getTime());
    const nextFlowmodoroState = {
      ...refunded,
      isOnBreak: false,
      breakTimeRemaining: 0,
      initialBreakDuration: 0,
      availableRestMinutes: Math.floor(refunded.availableRestTime / 60),
    };
    flowmodoroStateRef.current = nextFlowmodoroState;
    setFlowmodoroState(nextFlowmodoroState);
    localStorage.setItem(
      "timeSliceFlowmodoro",
      JSON.stringify(nextFlowmodoroState),
    );
    void flushAppStorage();
    if (isTimerActive) {
      void persistSessionRunSnapshot("running", {
        flowmodoroState: nextFlowmodoroState,
      });
    }
    void persistModeTimer("flowmodoro:break", "cancel").catch((error) =>
      console.error("Failed to cancel Flowmodoro break timer", error),
    );
  };

  const resetFlowmodoroState = () => {
    flowBreakDrainSourceRef.current = null;
    resumeTimersAfterFlowBreak(flowmodoroStateRef.current, Date.now());
    const nextFlowmodoroState = {
      ...flowmodoroStateRef.current,
      availableRestTime: 0,
      availableRestMinutes: 0,
      cycleCount: 0,
      isOnBreak: false,
      breakTimeRemaining: 0,
      initialBreakDuration: 0,
      accumulatedFractionalTime: 0,
      activeBreakFunding: undefined,
      activeBreakBehavior: undefined,
    };
    flowmodoroStateRef.current = nextFlowmodoroState;
    setFlowmodoroState(nextFlowmodoroState);
    localStorage.setItem(
      "timeSliceFlowmodoro",
      JSON.stringify(nextFlowmodoroState),
    );
    void flushAppStorage();
    if (isTimerActive) {
      void persistSessionRunSnapshot("running", {
        flowmodoroState: nextFlowmodoroState,
      });
    }
    void persistModeTimer("flowmodoro:break", "reset", 0).catch((error) =>
      console.error("Failed to reset Flowmodoro break timer", error),
    );
  };

  const removeScheduledRewardRest = useCallback(
    (returnToBank: boolean, flowState = flowmodoroStateRef.current) => {
      const restIndex = activitiesRef.current.findIndex(
        (activity) => activity.isRewardRest,
      );
      const totalSessionSeconds = activitiesRef.current.reduce(
        (sum, activity) =>
          sum +
          Math.max(
            0,
            Number(
              activity.originalPlannedSeconds ??
                (activity.countUp ? 0 : activity.duration * 60),
            ) || 0,
          ),
        0,
      );
      const restoration = restoreBankedRest<Activity>({
        activities: activitiesRef.current,
        totalSessionSeconds,
        sessionVaultSeconds: vaultTimeRef.current,
      });
      if (!restoration.removedRewardRest) return flowState;

      activitiesRef.current = restoration.activities;
      vaultTimeRef.current = restoration.sessionVaultSeconds;
      setActivities(restoration.activities);
      setVaultTime(restoration.sessionVaultSeconds);
      if (restIndex >= 0) {
        const nextIndex =
          currentActivityIndexRef.current > restIndex
            ? currentActivityIndexRef.current - 1
            : Math.min(
                currentActivityIndexRef.current,
                Math.max(0, restoration.activities.length - 1),
              );
        currentActivityIndexRef.current = nextIndex;
        setCurrentActivityIndex(nextIndex);
      }
      localStorage.setItem(
        "timeSliceActivities",
        JSON.stringify(restoration.activities),
      );
      const nextFlowState = {
        ...flowState,
        relaxationVaultSeconds:
          Math.max(0, Number(flowState.relaxationVaultSeconds) || 0) +
          (returnToBank ? restoration.restoredSeconds : 0),
      };
      if (isTimerActive) {
        void persistSessionRunSnapshot("running", {
          activities: restoration.activities,
          currentActivityIndex: currentActivityIndexRef.current,
          vaultSeconds: restoration.sessionVaultSeconds,
          flowmodoroState: nextFlowState,
        });
      }
      return nextFlowState;
    },
    [isTimerActive, persistSessionRunSnapshot],
  );

  const resetRelaxationVault = () => {
    const restoredFlowState = removeScheduledRewardRest(
      false,
      flowmodoroStateRef.current,
    );
    const nextFlowmodoroState = {
      ...restoredFlowState,
      relaxationVaultSeconds: 0,
      relaxationVaultPeriodKey: flowRewardPeriodKey(
        new Date(),
        settings.flowmodoroRelaxationVaultExpiry || "never",
        settings.flowmodoroResetStartTime || "06:00",
      ),
    };
    flowmodoroStateRef.current = nextFlowmodoroState;
    setFlowmodoroState(nextFlowmodoroState);
    localStorage.setItem(
      "timeSliceFlowmodoro",
      JSON.stringify(nextFlowmodoroState),
    );
    void flushAppStorage();
    if (isTimerActive) {
      void persistSessionRunSnapshot("running", {
        flowmodoroState: nextFlowmodoroState,
      });
    }
  };

  // Single Activity Mode handlers
  const startSingleActivity = (
    activityName,
    activityDefinitionId,
    momentum,
  ) => {
    if (isFocusRestBusy(focusRestRunRef.current)) return;
    const now = new Date();
    ensuredSingleRecordingRef.current = adHocActivityId(activityName);
    setSingleActivityState((prev) => ({
      ...prev,
      isActive: true,
      isPaused: false,
      activityName,
      startTime: now,
      elapsedSeconds: 0,
    }));
    void persistModeTimer(
      "single",
      "start",
      undefined,
      { context: singleRecordingContext(activityName, activityDefinitionId) },
      now.getTime(),
      momentum,
    ).catch((error) => console.error("Failed to start Single timer", error));
  };

  const toggleSingleActivityPause = () => {
    const resume = Boolean(singleActivityState.isPaused);
    const now = new Date();
    ensuredSingleRecordingRef.current = resume
      ? adHocActivityId(singleActivityState.activityName)
      : "";
    setSingleActivityState((prev) => {
      if (!prev.isActive) return prev;
      if (prev.isPaused) {
        return { ...prev, isPaused: false, startTime: now };
      }
      return {
        ...prev,
        isPaused: true,
        elapsedSeconds: elapsedSecondsAt({
          accumulatedSeconds: prev.elapsedSeconds,
          startedAt: prev.startTime,
          running: true,
        }),
        startTime: null,
      };
    });
    void persistModeTimer(
      "single",
      resume ? "start" : "pause",
      undefined,
      resume
        ? { context: singleRecordingContext(singleActivityState.activityName) }
        : { endReason: "paused" },
      now.getTime(),
    ).catch((error) => console.error("Failed to persist Single pause", error));
  };

  const completeSingleActivity = (
    rewardSeconds,
    isChaining = false,
    newActivityName = "",
  ) => {
    const completedAt = new Date();
    ensuredSingleRecordingRef.current =
      isChaining && newActivityName.trim()
        ? adHocActivityId(newActivityName)
        : "";
    const completedDuration = elapsedSecondsAt({
      accumulatedSeconds: singleActivityState.elapsedSeconds,
      startedAt: singleActivityState.startTime,
      running: singleActivityState.isActive && !singleActivityState.isPaused,
    });
    const completedActivity = {
      name: singleActivityState.activityName,
      reward: rewardSeconds,
      completedAt,
      duration: completedDuration,
    };

    setSingleActivityState((prev) => {
      const newChain = [...prev.chain, completedActivity];

      // Calculate streak (consecutive activities within reasonable time gaps)
      let streak = 1;
      for (let i = newChain.length - 2; i >= 0; i--) {
        const timeDiff =
          (new Date(newChain[i + 1].completedAt).getTime() -
            new Date(newChain[i].completedAt).getTime()) /
          (1000 * 60); // minutes
        if (timeDiff <= 120) {
          // Within 2 hours = continue streak
          streak++;
        } else {
          break;
        }
      }

      // If chaining, immediately start the new activity
      if (isChaining && newActivityName.trim()) {
        return {
          ...prev,
          isActive: true,
          isPaused: false,
          activityName: newActivityName.trim(),
          startTime: completedAt, // Start new activity immediately
          elapsedSeconds: 0,
          chain: newChain,
          currentChainStreak: streak,
        };
      }

      // If not chaining, complete the session
      return {
        ...prev,
        isActive: false,
        isPaused: false,
        activityName: "",
        startTime: null,
        elapsedSeconds: 0,
        chain: newChain,
        currentChainStreak: streak,
      };
    });

    // Single uses the same capped two-tier allocator as Session and Daily.
    setFlowmodoroState((prev) => {
      const current = prev;
      const deposited = depositFlowReward(current, rewardSeconds, {
        quickReserveCapSeconds: Math.max(
          0,
          (settings.flowmodoroQuickReserveMinutes || 0) * 60,
        ),
        vaultCapSeconds: Math.max(
          0,
          (settings.flowmodoroRelaxationVaultMaxMinutes || 0) * 60,
        ),
        scheduledRewardRestSeconds: scheduledRewardRestSeconds(
          activitiesRef.current,
        ),
      });
      return {
        ...deposited.state,
        availableRestMinutes: Math.floor(
          deposited.state.availableRestTime / 60,
        ),
      };
    });
    void (async () => {
      await persistModeTimer(
        "single",
        "complete",
        undefined,
        { endReason: "completed" },
        completedAt.getTime(),
      );
      if (isChaining && newActivityName.trim()) {
        await persistModeTimer(
          "single",
          "start",
          undefined,
          { context: singleRecordingContext(newActivityName) },
          completedAt.getTime(),
        );
      }
    })().catch((error) =>
      console.error("Failed to complete Single timer", error),
    );
  };

  const cancelSingleActivity = (chainResetOnly = false) => {
    const nowMs = Date.now();
    ensuredSingleRecordingRef.current = "";
    setSingleActivityState((prev) => ({
      ...prev,
      isActive: false,
      isPaused: false,
      activityName: "",
      startTime: null,
      elapsedSeconds: 0,
      // If chain reset only, reset current streak but keep chain history
      currentChainStreak: chainResetOnly ? 0 : prev.currentChainStreak,
      // If full cancel, reset everything
      ...(chainResetOnly ? {} : { chain: [], currentChainStreak: 0 }),
    }));
    void persistModeTimer(
      "single",
      "cancel",
      undefined,
      { endReason: "cancelled" },
      nowMs,
    ).catch((error) => console.error("Failed to cancel Single timer", error));
  };

  const applyFreeFlowReward = useCallback(
    (focusedSeconds, bonusSeconds, rewardMode) => {
      const current = flowmodoroStateRef.current;
      const quickBeforeSeconds = Math.max(
        0,
        Number(current.availableRestTime) || 0,
      );
      const limits = {
        quickReserveCapSeconds: Math.max(
          0,
          (settings.flowmodoroQuickReserveMinutes || 0) * 60,
        ),
        vaultCapSeconds: Math.max(
          0,
          (settings.flowmodoroRelaxationVaultMaxMinutes || 0) * 60,
        ),
        scheduledRewardRestSeconds: scheduledRewardRestSeconds(
          activitiesRef.current,
        ),
      };
      let next = current;
      let creditedSeconds = 0;
      let timeCreditedSeconds = 0;
      let bonusCreditedSeconds = 0;
      if (rewardMode === "time" || rewardMode === "hybrid") {
        const focused = awardFocusedFlowTime(
          next,
          focusedSeconds,
          settings.flowmodoroRatio || 5,
          limits,
        );
        next = focused.state;
        timeCreditedSeconds =
          focused.quickAddedSeconds + focused.vaultAddedSeconds;
        creditedSeconds += timeCreditedSeconds;
      }
      if (
        (rewardMode === "hybrid" || rewardMode === "completion") &&
        bonusSeconds > 0
      ) {
        const bonus = depositFlowReward(next, bonusSeconds, limits);
        next = bonus.state;
        bonusCreditedSeconds =
          bonus.quickAddedSeconds + bonus.vaultAddedSeconds;
        creditedSeconds += bonusCreditedSeconds;
      }
      const normalized = {
        ...next,
        availableRestMinutes: Math.floor(
          Math.max(0, Number(next.availableRestTime) || 0) / 60,
        ),
      };
      flowmodoroStateRef.current = normalized;
      setFlowmodoroState(normalized);
      localStorage.setItem("timeSliceFlowmodoro", JSON.stringify(normalized));
      void flushAppStorage();
      return {
        quickBeforeSeconds,
        quickAfterSeconds: Math.max(
          0,
          Number(normalized.availableRestTime) || 0,
        ),
        creditedSeconds,
        timeCreditedSeconds,
        bonusCreditedSeconds,
      };
    },
    [
      settings.flowmodoroQuickReserveMinutes,
      settings.flowmodoroRelaxationVaultMaxMinutes,
      settings.flowmodoroRatio,
    ],
  );

  const openQuickAction = () => {
    if (isFocusRestBusy(focusRestRunRef.current)) return;
    setQuickActionDialog({
      open: true,
      name: "",
      fundingMode: settings.freeFlowRememberedFundingMode || "proportional",
      remember: false,
      allowProtectedCurrent: false,
    });
  };

  const startQuickAction = () => {
    const name = quickActionDialog.name.trim();
    if (!name) return;
    const nowMs = Date.now();
    if (flowmodoroStateRef.current.isOnBreak) skipFlowmodoroBreak();
    const startedFromSession = isTimerActive;
    if (startedFromSession) {
      quickActionSessionContextRef.current = {
        sessionId: `session:${nowMs}`,
        currentActivityIndex: currentActivityIndexRef.current,
      };
      if (!isPaused) pauseResumeTimer();
    } else {
      quickActionSessionContextRef.current = null;
    }
    if (activeDailyActivity) stopDailyActivity();
    if (quickActionDialog.remember) {
      setSettings((previous) => ({
        ...previous,
        freeFlowRememberedFundingMode: quickActionDialog.fundingMode,
      }));
    }
    setFreeFlowStartRequest({
      id: crypto.randomUUID(),
      name,
      origin: "quick-action",
      fundingMode: startedFromSession
        ? quickActionDialog.fundingMode
        : undefined,
      allowProtectedCurrent: quickActionDialog.allowProtectedCurrent,
      sessionCurrentActivityIndex: startedFromSession
        ? currentActivityIndexRef.current
        : undefined,
    });
    setQuickActionInProgress(true);
    setCurrentMode("single");
    setQuickActionDialog((previous) => ({
      ...previous,
      open: false,
      name: "",
    }));
  };

  const applyQuickActionFunding = useCallback(
    (input) => {
      if (input.origin !== "quick-action") return;
      setQuickActionInProgress(false);
      const sessionContext =
        quickActionSessionContextRef.current ||
        (input.sessionCurrentActivityIndex === undefined
          ? null
          : { currentActivityIndex: input.sessionCurrentActivityIndex });
      quickActionSessionContextRef.current = null;
      if (!sessionContext || !input.fundingMode) return;
      const result = fundQuickActionElapsed({
        activities: activitiesRef.current.map((activity) => ({
          ...activity,
          locked: Boolean(activity.isLocked),
        })),
        currentActivityIndex: sessionContext.currentActivityIndex,
        mode: input.fundingMode,
        elapsedSeconds: input.elapsedSeconds,
        vaultSeconds: vaultTimeRef.current,
        allowProtectedCurrent: input.allowProtectedCurrent,
      });
      const fundedActivities = result.activities.map(
        ({ locked: _fundingLock, ...activity }) => activity,
      );
      activitiesRef.current = fundedActivities;
      vaultTimeRef.current = result.vaultSeconds;
      setActivities(fundedActivities);
      setVaultTime(result.vaultSeconds);
      result.trace.forEach((entry) => {
        if (entry.activityId === "session-time-vault") return;
        quickActionDonatedRef.current[entry.activityId] =
          (quickActionDonatedRef.current[entry.activityId] || 0) +
          entry.seconds;
      });
      sessionQuickActionsRef.current.push({
        id: input.actionId,
        name: input.name,
        actual: Math.max(0, Math.floor(input.elapsedSeconds || 0)),
        overtimeSeconds: result.overtimeSeconds,
        fundedSeconds: result.fundedSeconds,
        actionClass: input.actionClass,
        completed: input.completed,
      });
      void persistSessionRunSnapshot("paused", {
        activities: fundedActivities,
        currentActivityIndex: sessionContext.currentActivityIndex,
        vaultSeconds: result.vaultSeconds,
        sessionPlanFrozen: true,
      });
      return { fundingTrace: result.trace };
    },
    [persistSessionRunSnapshot],
  );

  // --- Start of State Saving Logic ---
  useEffect(() => {
    try {
      localStorage.setItem("timeSliceActivities", JSON.stringify(activities));
    } catch (e) {
      console.error("Failed to save activities", e);
    }
  }, [activities]);

  // Save session state to localStorage
  useEffect(() => {
    if (!hasRestoredSessionStateRef.current) return;
    try {
      const sessionState = createSessionRunSnapshot({
        status: isTimerActive ? (isPaused ? "paused" : "running") : "idle",
        currentActivityIndex,
        lastReconciledAtMs: isTimerActive && !isPaused ? Date.now() : null,
        sessionPlanFrozen,
        initialAllocatedSeconds:
          initialTotalAllocatedRef.current > 0
            ? initialTotalAllocatedRef.current
            : null,
        sessionRewardContract: sessionRewardContractRef.current,
      });
      localStorage.setItem(
        "timeSliceSessionState",
        JSON.stringify(sessionState),
      );
    } catch (e) {
      console.error("Failed to save session state to localStorage:", e);
    }
  }, [
    isTimerActive,
    isPaused,
    currentActivityIndex,
    sessionPlanFrozen,
    sessionRewardContract,
  ]);

  useEffect(() => {
    if (!hasRestoredSessionStateRef.current || !isTimerActive || isPaused)
      return;
    void persistModeTimer("session", "checkpoint").catch((error) =>
      console.error("Failed to checkpoint Session transition", error),
    );
    void persistSessionRunSnapshot("running").catch((error) =>
      console.error("Failed to persist Session run transition", error),
    );
  }, [
    currentActivityIndex,
    isPaused,
    isTimerActive,
    persistModeTimer,
    persistSessionRunSnapshot,
  ]);

  // Save flowmodoro state to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        "timeSliceFlowmodoro",
        JSON.stringify(flowmodoroState),
      );
    } catch (e) {
      console.error("Failed to save flowmodoro state to localStorage:", e);
    }
  }, [flowmodoroState]);

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const expiry = settings.flowmodoroRelaxationVaultExpiry || "never";
    const resetTime = settings.flowmodoroResetStartTime || "06:00";
    const reconcileAndSchedule = () => {
      if (cancelled) return;
      const now = new Date();
      const previous = flowmodoroStateRef.current;
      let next = applyFlowRewardExpiry(previous, now, expiry, resetTime);
      const expired =
        Boolean(previous.relaxationVaultPeriodKey) &&
        previous.relaxationVaultExpiryPolicy === expiry &&
        previous.relaxationVaultPeriodKey !==
          flowRewardPeriodKey(now, expiry, resetTime);
      if (expired) next = removeScheduledRewardRest(false, next);
      flowmodoroStateRef.current = next;
      setFlowmodoroState(next);
      localStorage.setItem("timeSliceFlowmodoro", JSON.stringify(next));
      void flushAppStorage();
      const nextReset = nextFlowRewardResetAt(now, expiry, resetTime);
      if (nextReset) {
        const delay = Math.min(
          2_147_000_000,
          Math.max(1_000, nextReset.getTime() - now.getTime() + 250),
        );
        timeoutId = setTimeout(reconcileAndSchedule, delay);
      }
    };
    reconcileAndSchedule();
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [
    settings.flowmodoroRelaxationVaultExpiry,
    settings.flowmodoroResetStartTime,
    isTimerActive,
    removeScheduledRewardRest,
  ]);

  useEffect(() => {
    try {
      localStorage.setItem("timeSliceSettings", JSON.stringify(settings));
    } catch (e) {
      console.error("Failed to save settings", e);
    }
  }, [settings]);

  // Save daily activities to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        "timeSliceDailyActivities",
        JSON.stringify(dailyActivities),
      );
    } catch (e) {
      console.error("Failed to save daily activities to localStorage:", e);
    }
  }, [dailyActivities]);

  // Initialize scheduledDate and rollover flag for existing items on first load
  useEffect(() => {
    const today = getLocalDateStr();
    setDailyActivities((prev) =>
      prev.map((a) => ({
        ...a,
        scheduledDate: a.scheduledDate || today,
        rolledOverFromYesterday: a.rolledOverFromYesterday || false,
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Detect day change and mark rollover for unfinished activities from yesterday
  const lastDateRef = useRef<string>(getLocalDateStr());
  useEffect(() => {
    const tick = () => {
      const today = getLocalDateStr();
      if (today !== lastDateRef.current) {
        setDailyActivities((prev) =>
          prev.map((a) => {
            const wasYesterday = a.scheduledDate && a.scheduledDate !== today;
            if (wasYesterday) {
              // Carry forward unfinished work and mark dashed
              if (a.status !== "completed") {
                return {
                  ...a,
                  scheduledDate: today,
                  rolledOverFromYesterday: true,
                  // Reset accidental active/overtime states when rolling to a new day
                  status: a.status === "active" ? "scheduled" : a.status,
                  startedAt: null,
                };
              }
              // Completed yesterday: just reset date and clear rollover
              return {
                ...a,
                scheduledDate: today,
                rolledOverFromYesterday: false,
              };
            }
            return a;
          }),
        );
        lastDateRef.current = today;
      }
    };
    const id = setInterval(tick, 60 * 1000);
    tick();
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save active daily activity to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        "timeSliceActiveDailyActivity",
        JSON.stringify(activeDailyActivity),
      );
    } catch (e) {
      console.error("Failed to save active daily activity to localStorage:", e);
    }
  }, [activeDailyActivity]);

  // Restore active daily activity state on app load
  useEffect(() => {
    if (activeDailyActivity) {
      const pausedByFlowBreak =
        flowmodoroState.isOnBreak &&
        flowmodoroState.activeBreakBehavior === "postpone" &&
        (flowmodoroState.postponedDailyActivityIds || []).includes(
          activeDailyActivity,
        );
      // Check if the saved active activity still exists and is actually active
      const activeActivity = dailyActivities.find(
        (activity) =>
          activity.id === activeDailyActivity &&
          (activity.status === "active" || activity.status === "overtime") &&
          (activity.startedAt || pausedByFlowBreak),
      );

      if (!activeActivity) {
        // Clear the stale active activity reference
        setActiveDailyActivity(null);
      }
    }
  }, [
    dailyActivities,
    activeDailyActivity,
    flowmodoroState.isOnBreak,
    flowmodoroState.activeBreakBehavior,
    flowmodoroState.postponedDailyActivityIds,
  ]);

  // Restore session state and handle time gap on app load
  useEffect(() => {
    try {
      const observedAtMs = Date.now();
      const saved = localStorage.getItem("timeSliceSessionState");
      if (saved) {
        const sessionState = normalizeSessionRunSnapshot(JSON.parse(saved));
        if (!sessionState) throw new Error("Invalid Session checkpoint");

        if (
          typeof sessionState.initialAllocatedSeconds === "number" &&
          sessionState.initialAllocatedSeconds > 0
        ) {
          initialTotalAllocatedRef.current =
            sessionState.initialAllocatedSeconds;
        }

        // If the session was active when the user left, handle the time gap
        if (
          sessionState.isTimerActive &&
          !sessionState.isPaused &&
          sessionState.lastReconciledAtMs
        ) {
          // Populate baseline allocated seconds if missing
          try {
            const baseline = activities.reduce(
              (sum, act) => sum + getAllocatedSeconds(act),
              0,
            );
            if (baseline > 0) initialTotalAllocatedRef.current = baseline;
          } catch {}
          const timeGapMs = observedAtMs - sessionState.lastReconciledAtMs;
          const timeGapSeconds = Math.max(0, Math.floor(timeGapMs / 1000));

          if (timeGapSeconds > 0) {
            console.log(
              `Resuming session after ${Math.floor(timeGapSeconds / 60)}m ${timeGapSeconds % 60}s gap`,
            );

            const activeFlowBreak =
              settings.flowmodoroEnabled &&
              flowmodoroState.isOnBreak &&
              flowmodoroState.breakTimeRemaining > 0;
            const restoreAdvanceInput = {
              activities: activitiesRef.current,
              currentActivityIndex: sessionState.currentActivityIndex || 0,
              elapsedSeconds: timeGapSeconds,
              overtimeMode: settings.overtimeType,
              overtimeDrainStrategy: settings.overtimeDrainStrategy,
              flowBreakMode: activeFlowBreak
                ? flowmodoroState.activeBreakBehavior ||
                  (settings.flowmodoroMode === "postpone"
                    ? "postpone"
                    : "drain")
                : "none",
              flowBreakRemainingSeconds: activeFlowBreak
                ? flowmodoroState.breakTimeRemaining
                : 0,
              vaultSeconds: vaultTimeRef.current,
              flowDrainSourceId: flowBreakDrainSourceRef.current,
              donorCursor: lastDrainedIndex.current,
              earlyCompletionPolicy: settings.earlyCompletionPolicy,
              earlyCompletionTargetId: settings.earlyCompletionTargetId,
            };
            let transition = advanceSessionRun(restoreAdvanceInput);
            const activeSessionReward = sessionRewardContractRef.current;
            if (activeSessionReward?.status === "active") {
              const liveFunding =
                activeSessionReward.mode === "live"
                  ? applySessionRewardSlices({
                      activities: activitiesRef.current,
                      contract: activeSessionReward,
                      slices: transition.activitySlices.filter(
                        (slice) =>
                          slice.activityId !== BANKED_REST_ACTIVITY_ID,
                      ),
                    })
                  : null;
              if (liveFunding) {
                transition = advanceSessionRun({
                  ...restoreAdvanceInput,
                  activities: liveFunding.activities,
                });
              }
              const rewardUpdate = applySessionRewardSlices({
                activities: transition.activities as Activity[],
                contract: liveFunding?.contract || activeSessionReward,
                slices: liveFunding
                  ? transition.activitySlices.filter(
                      (slice) =>
                        slice.activityId === BANKED_REST_ACTIVITY_ID,
                    )
                  : transition.activitySlices,
              });
              sessionRewardContractRef.current = rewardUpdate.contract;
              setSessionRewardContract(rewardUpdate.contract);
              transition = {
                ...transition,
                activities: rewardUpdate.activities,
                isComplete:
                  rewardUpdate.activities.length > 0 &&
                  rewardUpdate.activities.every(
                    (activity) =>
                      activity.isCompleted || activity.ownTimerCompleted,
                  ),
              };
            }
            activitiesRef.current = transition.activities as Activity[];
            setActivities(transition.activities as Activity[]);
            const restoredRewardContract = sessionRewardContractRef.current;
            const waitingForRest = Boolean(
              restoredRewardContract?.status === "active" &&
                sessionRewardAvailableSeconds(restoredRewardContract) > 0 &&
                !(transition.activities as Activity[]).some(
                  (activity) =>
                    !activity.isRewardRest &&
                    !activity.countUp &&
                    !activity.isCompleted &&
                    !activity.ownTimerCompleted &&
                    Number(activity.timeRemaining || 0) > 0,
                ),
            );
            if (waitingForRest) setIsPaused(true);
            setCurrentActivityIndex(transition.currentActivityIndex);
            currentActivityIndexRef.current = transition.currentActivityIndex;
            flowBreakDrainSourceRef.current = transition.flowDrainSourceId;
            lastDrainedIndex.current = transition.donorCursor;
            vaultTimeRef.current = transition.vaultSeconds;
            setVaultTime(transition.vaultSeconds);
            const traceHasBoundary =
              transition.activitySlices.length > 1 ||
              transition.completedActivityIds.length > 0 ||
              transition.currentActivityIndex !==
                sessionState.currentActivityIndex ||
              (transition.activitySlices[0]?.offsetSeconds || 0) > 0;
            if (
              timerController.getSnapshot().isController &&
              traceHasBoundary
            ) {
              const nextCurrent =
                transition.activities[transition.currentActivityIndex] || null;
              if (nextCurrent && !transition.isComplete) {
                const nextContext = sessionRecordingContext(
                  nextCurrent as Activity,
                );
                ensuredSessionRecordingRef.current = `${nextContext.activityId}:${nextContext.kind}`;
              } else {
                ensuredSessionRecordingRef.current = "";
              }
              void applyActivitySessionTrace({
                sourceTimerId: "session",
                observedAtMs,
                elapsedSeconds: timeGapSeconds,
                slices: transition.activitySlices,
                activities: transition.activities.map((activity) =>
                  sessionRecordingContext(activity as Activity),
                ),
                currentActivity:
                  nextCurrent && !transition.isComplete
                    ? sessionRecordingContext(nextCurrent as Activity)
                    : null,
                continues: !transition.isComplete && !waitingForRest,
              }).catch((error) =>
                console.error(
                  "Failed to restore Session activity trace",
                  error,
                ),
              );
            }
            void persistSessionRunSnapshot(
              waitingForRest ? "paused" : "running",
              {
              activities: transition.activities as Activity[],
              currentActivityIndex: transition.currentActivityIndex,
              vaultSeconds: transition.vaultSeconds,
              sessionPlanFrozen: true,
              observedAtMs,
              sessionRewardContract: restoredRewardContract,
            },
            );
            Object.entries(transition.donatedSecondsById).forEach(
              ([activityId, seconds]) => {
                drainStatsRef.current.donated[activityId] =
                  (drainStatsRef.current.donated[activityId] || 0) + seconds;
              },
            );
            Object.entries(transition.receivedSecondsById).forEach(
              ([activityId, seconds]) => {
                drainStatsRef.current.received[activityId] =
                  (drainStatsRef.current.received[activityId] || 0) + seconds;
              },
            );
            if (transition.isComplete && !waitingForRest)
              setIsTimerActive(false);
          }
        }
      }
    } catch (e) {
      console.error("Failed to restore session state:", e);
    }
    hasRestoredSessionStateRef.current = true;
  }, []); // Run only once on mount

  // Check if daily activities need to be reset for a new day
  useEffect(() => {
    try {
      const lastSavedDate = localStorage.getItem(
        "timeSliceDailyActivitiesDate",
      );
      const today = new Date().toDateString();

      if (isNewDay(lastSavedDate, new Date())) {
        // New day detected - reset all daily activities progress
        setDailyActivities((prev) =>
          prev.map((act) => ({
            ...act,
            status: "scheduled",
            isActive: false,
            timeSpent: 0,
            startedAt: null,
          })),
        );
        setActiveDailyActivity(null);
        console.log("Daily activities reset for new day");
      }

      // Save current date
      localStorage.setItem("timeSliceDailyActivitiesDate", today);
    } catch (e) {
      console.error("Failed to check/reset daily activities for new day:", e);
    }
  }, []); // Run only on mount

  useEffect(() => {
    try {
      localStorage.setItem("timeSliceTotalHours", JSON.stringify(totalHours));
    } catch (e) {
      console.error("Failed to save total hours", e);
    }
  }, [totalHours]);

  useEffect(() => {
    try {
      localStorage.setItem(
        "timeSliceTotalMinutes",
        JSON.stringify(totalMinutes),
      );
    } catch (e) {
      console.error("Failed to save total minutes", e);
    }
  }, [totalMinutes]);

  // --- End of State Saving Logic ---

  // Track total elapsed seconds per sharedId to sync only additive deltas to daily
  const sharedElapsedSnapshotRef = useRef<Record<string, number>>({});
  const lastDrainedIndex = useRef(-1);
  // Precise drain tracking: map activity.id -> seconds drained (donated away) & received (overtime gained beyond its own countdown)
  const drainStatsRef = useRef<{
    donated: Record<string, number>;
    received: Record<string, number>;
  }>({ donated: {}, received: {} });
  const sessionQuickActionsRef = useRef<any[]>([]);
  const quickActionDonatedRef = useRef<Record<string, number>>({});

  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  // Stable baseline for overall progress (sum of allocated seconds at session start)
  const initialTotalAllocatedRef = useRef<number>(0);

  const calculateTotalSessionMinutes = useCallback(() => {
    if (durationType === "endTime") {
      const now = new Date();
      const [endHour, endMinute] = endTime.split(":").map(Number);
      const endDate = new Date();
      endDate.setHours(endHour, endMinute, 0, 0);
      if (endDate < now) {
        endDate.setDate(endDate.getDate() + 1);
      }
      return Math.max(
        0,
        Math.round((endDate.getTime() - now.getTime()) / 60000),
      );
    }
    return totalHours * 60 + totalMinutes;
  }, [durationType, endTime, totalHours, totalMinutes]);

  const totalSessionMinutes = calculateTotalSessionMinutes();
  const totalPercentage = activities
    .filter((activity) => !activity.countUp)
    .reduce((sum, activity) => sum + activity.percentage, 0);
  const sharedSessionOccurrenceState = activities
    .filter((activity) => activity.taskOccurrenceId)
    .map(
      (activity, index) =>
        `${activity.taskOccurrenceId}:${activity.isCompleted ? "done" : index === currentActivityIndex && isTimerActive ? "active" : "planned"}`,
    )
    .join("|");
  useEffect(() => {
    if (!sharedSessionOccurrenceState) return;
    activities.forEach((activity, index) => {
      if (!activity.taskOccurrenceId) return;
      if (activity.isCompleted) {
        void completeTaskOccurrence(activity.taskOccurrenceId).catch((error) =>
          console.error("Failed to complete shared Session occurrence", error),
        );
        return;
      }
      const status =
        index === currentActivityIndex && isTimerActive ? "active" : "planned";
      void updateTaskOccurrence(activity.taskOccurrenceId, { status }).catch(
        (error) =>
          console.error(
            "Failed to synchronize shared Session occurrence",
            error,
          ),
      );
    });
    // The serialized key intentionally changes only on semantic Session state
    // transitions, not on timer ticks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedSessionOccurrenceState]);

  // Time window helpers
  const isWithinWindow = useCallback(
    (startTime?: string, endTime?: string, now: Date = new Date()) => {
      if (!startTime || !endTime) return true; // no constraints
      const [sh, sm] = startTime.split(":").map(Number);
      const [eh, em] = endTime.split(":").map(Number);
      if (
        !Number.isFinite(sh) ||
        !Number.isFinite(sm) ||
        !Number.isFinite(eh) ||
        !Number.isFinite(em)
      )
        return true;
      const current = now.getHours() * 60 + now.getMinutes();
      const start = sh * 60 + sm;
      const end = eh * 60 + em;
      if (start === end) return true; // treat equal as all-day
      if (start < end) {
        return current >= start && current < end;
      }
      // spans midnight
      return current >= start || current < end;
    },
    [],
  );

  const getTemplateById = useCallback(
    (templateId?: string) => {
      if (!templateId) return undefined;
      return activityTemplates.find((t) => t.id === templateId);
    },
    [activityTemplates],
  );

  // Helper: allocated seconds for an activity based on session and its config
  const getAllocatedSeconds = useCallback(
    (activity: Activity) => {
      const totalSeconds = calculateTotalSessionMinutes() * 60;
      const pct = Number(activity.percentage || 0);
      // Allocation for non-countUp activities is derived strictly from percentage.
      // If percentage is 0, this returns 0 and won't leak previous duration.
      if (!activity.countUp) {
        return Math.round((Math.max(0, pct) / 100) * totalSeconds);
      }
      return 0;
    },
    [calculateTotalSessionMinutes],
  );

  // This effect keeps durations in sync with percentages and total time
  const activityPercentages = activities.map((a) => a.percentage).join(",");
  const applyPlannedDurations = useCallback(
    (items: Activity[], totalSeconds: number) => {
      const restActivity = items.find((activity) => activity.isRewardRest);
      const fixedRestSeconds = restActivity
        ? Math.min(
            totalSeconds,
            Math.max(
              0,
              Math.round(
                Number(
                  restActivity.originalPlannedSeconds ??
                    restActivity.timeRemaining ??
                    restActivity.duration * 60,
                ) || 0,
              ),
            ),
          )
        : 0;
      const allocations = restActivity
        ? {
            ...allocateSessionSeconds(
              items.filter((activity) => !activity.isRewardRest),
              Math.max(0, totalSeconds - fixedRestSeconds),
            ),
            [restActivity.id]: fixedRestSeconds,
          }
        : allocateSessionSeconds(items, totalSeconds);
      return items.map((activity) => {
        const allocatedSeconds = activity.countUp
          ? 0
          : (allocations[activity.id] ?? 0);
        const rawMinutes = allocatedSeconds / 60;
        const duration = Number.isFinite(rawMinutes)
          ? Math.abs(rawMinutes - Math.round(rawMinutes)) < 1e-6
            ? Math.round(rawMinutes)
            : Math.round(rawMinutes * 10) / 10
          : 0;
        return {
          ...activity,
          percentage: restActivity
            ? totalSeconds > 0 && !activity.countUp
              ? (allocatedSeconds / totalSeconds) * 100
              : 0
            : activity.percentage,
          duration,
          timeRemaining: allocatedSeconds,
          originalPlannedSeconds: allocatedSeconds,
          isCompleted: false,
          completedElapsedSeconds: 0,
        };
      });
    },
    [],
  );

  const scheduleBankedRest = useCallback(
    (requestedSeconds: number) => {
      if (
        sessionRewardEnabled ||
        sessionRewardContractRef.current?.status === "active"
      )
        return 0;
      const totalSessionSeconds = calculateTotalSessionMinutes() * 60;
      const currentFlow = flowmodoroStateRef.current;
      const rewardRestGoalSeconds = Math.max(
        0,
        (settings.flowmodoroBankGoalMinutes || 0) * 60,
      );
      const result = allocateBankedRest<Activity>({
        activities: activitiesRef.current,
        totalSessionSeconds,
        requestedSeconds,
        bankedSeconds: currentFlow.relaxationVaultSeconds || 0,
        maxRewardRestSeconds: rewardRestGoalSeconds,
        createRestActivity: () => ({
          id: BANKED_REST_ACTIVITY_ID,
          name: "Reward Rest",
          color: "hsl(270, 70%, 55%)",
          percentage: 0,
          duration: 0,
          timeRemaining: 0,
          originalPlannedSeconds: 0,
          isCompleted: false,
          isLocked: true,
          countUp: false,
          priority: true,
          isRewardRest: true,
          manualOnly: true,
          tags: [],
        }),
      });
      if (result.allocatedSeconds <= 0) return 0;

      const nextFlow = {
        ...currentFlow,
        relaxationVaultSeconds: result.remainingBankedSeconds,
      };
      activitiesRef.current = result.activities;
      flowmodoroStateRef.current = nextFlow;
      setActivities(result.activities);
      setFlowmodoroState(nextFlow);
      localStorage.setItem(
        "timeSliceActivities",
        JSON.stringify(result.activities),
      );
      localStorage.setItem("timeSliceFlowmodoro", JSON.stringify(nextFlow));
      void flushAppStorage();
      if (isTimerActive) {
        void persistSessionRunSnapshot("running", {
          activities: result.activities,
          flowmodoroState: nextFlow,
          observedAtMs: Date.now(),
        });
      } else if (sessionPlanFrozenRef.current) {
        sessionPlanFrozenRef.current = false;
        setSessionPlanFrozen(false);
        initialTotalAllocatedRef.current = 0;
      }
      return result.allocatedSeconds;
    },
    [
      calculateTotalSessionMinutes,
      isTimerActive,
      persistSessionRunSnapshot,
      sessionRewardEnabled,
      settings.flowmodoroBankGoalMinutes,
    ],
  );

  const unscheduleBankedRest = useCallback(() => {
    const nextFlow = removeScheduledRewardRest(
      true,
      flowmodoroStateRef.current,
    );
    flowmodoroStateRef.current = nextFlow;
    setFlowmodoroState(nextFlow);
    localStorage.setItem("timeSliceFlowmodoro", JSON.stringify(nextFlow));
    void flushAppStorage();
  }, [removeScheduledRewardRest]);

  useEffect(() => {
    if (
      focusRestBusy || currentMode === "focus-rest" ||
      !settings.flowmodoroAutoScheduleBankedRest ||
      sessionRewardEnabled ||
      sessionRewardContractRef.current?.status === "active" ||
      isTimerActive ||
      (flowmodoroState.relaxationVaultSeconds || 0) <= 0
    )
      return;
    const goalSeconds = Math.max(
      0,
      (settings.flowmodoroBankGoalMinutes || 0) * 60,
    );
    const scheduledSeconds = scheduledRewardRestSeconds(activitiesRef.current);
    const room =
      goalSeconds > 0 ? Math.max(0, goalSeconds - scheduledSeconds) : Infinity;
    scheduleBankedRest(Math.min(flowmodoroState.relaxationVaultSeconds, room));
  }, [
    flowmodoroState.relaxationVaultSeconds,
    isTimerActive,
    scheduleBankedRest,
    settings.flowmodoroAutoScheduleBankedRest,
    focusRestBusy,
    currentMode,
    settings.flowmodoroBankGoalMinutes,
    sessionRewardEnabled,
  ]);

  useEffect(() => {
    console.log("Duration sync effect triggered:", {
      isTimerActive,
      totalSessionMinutes,
      activityPercentages,
    });
    // Don't overwrite durations while a session is in-progress or when plan is frozen from an exited session
    if (isTimerActive || sessionPlanFrozen) return;
    const totalMins = calculateTotalSessionMinutes();
    const totalSeconds = totalMins * 60;

    setActivities((prev) => applyPlannedDurations(prev, totalSeconds));
  }, [
    activityPercentages,
    totalSessionMinutes,
    isTimerActive,
    sessionPlanFrozen,
    calculateTotalSessionMinutes,
    applyPlannedDurations,
  ]);

  const handleTimerTick = useCallback(
    (elapsedSeconds: number, observedAtMs = Date.now()) => {
      if (isFocusRestBusy(focusRestRunRef.current)) {
        if (timerController.getSnapshot().isController && focusRestReadyRef.current) {
          const before = focusRestRunRef.current;
          const advanced = advanceFocusRest(before, flowmodoroStateRef.current, observedAtMs);
          commitFocusRest(advanced, advanced.run.status !== before.status || advanced.run.phase !== before.phase);
        }
        return; // This clock owns the break; the legacy countdown must not consume it too.
      }
      // Check for daily flowmodoro reset
      const now = new Date();
      if (currentMode === "daily") {
        setCurrentTime(now);
        setDailyActivities((previous) => {
          let changed = false;
          const next = previous.map((activity) => {
            if (!activity.isActive || !activity.startedAt) return activity;
            const elapsed = elapsedSecondsAt({
              accumulatedSeconds: Number.isFinite(activity.timeSpentSeconds)
                ? activity.timeSpentSeconds
                : Math.max(0, Number(activity.timeSpent || 0) * 60),
              startedAt: activity.startedAt,
              running: true,
            });
            if (
              elapsed >= Number(activity.duration || 0) * 60 &&
              activity.status !== "overtime"
            ) {
              changed = true;
              return { ...activity, status: "overtime" };
            }
            return activity;
          });
          return changed ? next : previous;
        });
      }
      const shouldReset = checkIfShouldReset(
        now,
        new Date(flowmodoroState.lastResetDate),
      );
      if (shouldReset) {
        setFlowmodoroState((prev) => ({
          ...prev,
          availableRestTime: 0,
          availableRestMinutes: 0,
          totalEarnedToday: 0,
          cycleCount: 0,
          accumulatedFractionalTime: 0,
          pendingCatchup: undefined,
          lastResetDate: now.toDateString(),
        }));
      }

      if (elapsedSeconds <= 0) return;

      // Smooth catch-up awards (if any queued from off-screen reconciliation) before normal accrual
      if (
        settings.flowmodoroEnabled &&
        settings.flowmodoroSmoothCatchup &&
        !(isTimerActive && sessionRewardContractRef.current)
      ) {
        setFlowmodoroState((prev) => {
          const pending = (prev as any).pendingCatchup || 0;
          if (!pending) return prev;
          const chunk = Math.min(pending, Math.max(5, elapsedSeconds * 3));
          const quickReserveCapSeconds = Math.max(
            0,
            (settings.flowmodoroQuickReserveMinutes || 0) * 60,
          );
          const current = prev;
          const deposited = depositFlowReward(current, chunk, {
            quickReserveCapSeconds,
            vaultCapSeconds: Math.max(
              0,
              (settings.flowmodoroRelaxationVaultMaxMinutes || 0) * 60,
            ),
            scheduledRewardRestSeconds: scheduledRewardRestSeconds(
              activitiesRef.current,
            ),
          });
          const remainingPending = Math.max(0, pending - chunk);
          const base: any = {
            ...deposited.state,
            availableRestMinutes: Math.floor(
              deposited.state.availableRestTime / 60,
            ),
          };
          if (remainingPending > 0) base.pendingCatchup = remainingPending;
          else delete base.pendingCatchup;
          return base;
        });
      }

      // Flowmodoro countdown runs concurrently with session/daily
      if (
        settings.flowmodoroEnabled &&
        flowmodoroState.isOnBreak &&
        flowmodoroState.breakTimeRemaining > 0
      ) {
        if (elapsedSeconds >= flowmodoroState.breakTimeRemaining) {
          const completedAtMs =
            observedAtMs -
            Math.max(0, elapsedSeconds - flowmodoroState.breakTimeRemaining) *
              1_000;
          resumeTimersAfterFlowBreak(flowmodoroState, completedAtMs);
          void persistModeTimer("flowmodoro:break", "complete").catch((error) =>
            console.error("Failed to complete Flowmodoro break timer", error),
          );
          const completedFlowmodoroState = {
            ...completeFlowBreak(flowmodoroStateRef.current),
            isOnBreak: false,
            breakTimeRemaining: 0,
            initialBreakDuration: 0,
          };
          flowmodoroStateRef.current = completedFlowmodoroState;
          setFlowmodoroState(completedFlowmodoroState);
          localStorage.setItem(
            "timeSliceFlowmodoro",
            JSON.stringify(completedFlowmodoroState),
          );
          void flushAppStorage();
          if (isTimerActive) {
            void persistSessionRunSnapshot("running", {
              flowmodoroState: completedFlowmodoroState,
            });
          }
        } else {
          setFlowmodoroState((prev) => ({
            ...prev,
            breakTimeRemaining: Math.max(
              0,
              prev.breakTimeRemaining - elapsedSeconds,
            ),
          }));
        }
      }

      // Daily can award immediately. Session awards from the transition trace
      // below so scheduled Reward Rest slices never earn more reward.
      const hasActiveDailyWork =
        currentMode === "daily" &&
        dailyActivities.some(
          (a) => a.isActive || a.status === "active" || a.status === "overtime",
        );
      if (
        settings.flowmodoroEnabled &&
        !flowmodoroState.isOnBreak &&
        hasActiveDailyWork
      ) {
        awardFlowmodoroWork(elapsedSeconds);
      }

      const hasRunningSession = isTimerActive && !isPaused;
      const activeFlowBreak =
        settings.flowmodoroEnabled &&
        flowmodoroState.isOnBreak &&
        flowmodoroState.breakTimeRemaining > 0;
      if (hasRunningSession || activeFlowBreak) {
        const flowBreakMode = activeFlowBreak
          ? flowmodoroState.activeBreakBehavior ||
            (settings.flowmodoroMode === "postpone" ? "postpone" : "drain")
          : "none";
        const sessionAdvanceInput = {
          activities: activitiesRef.current,
          currentActivityIndex,
          elapsedSeconds: hasRunningSession
            ? elapsedSeconds
            : Math.min(elapsedSeconds, flowmodoroState.breakTimeRemaining),
          overtimeMode: settings.overtimeType,
          overtimeDrainStrategy: settings.overtimeDrainStrategy,
          flowBreakMode,
          flowBreakRemainingSeconds: activeFlowBreak
            ? flowmodoroState.breakTimeRemaining
            : 0,
          vaultSeconds: vaultTimeRef.current,
          flowDrainSourceId: flowBreakDrainSourceRef.current,
          donorCursor: lastDrainedIndex.current,
          earlyCompletionPolicy: settings.earlyCompletionPolicy,
          earlyCompletionTargetId: settings.earlyCompletionTargetId,
        };
        let transition = advanceSessionRun(sessionAdvanceInput);

        const activeSessionReward = sessionRewardContractRef.current;
        if (hasRunningSession && activeSessionReward?.status === "active") {
          const liveFunding =
            activeSessionReward.mode === "live"
              ? applySessionRewardSlices({
                  activities: activitiesRef.current,
                  contract: activeSessionReward,
                  slices: transition.activitySlices.filter(
                    (slice) => slice.activityId !== BANKED_REST_ACTIVITY_ID,
                  ),
                })
              : null;
          if (liveFunding) {
            transition = advanceSessionRun({
              ...sessionAdvanceInput,
              activities: liveFunding.activities,
            });
          }
          const rewardUpdate = applySessionRewardSlices({
            activities: transition.activities as Activity[],
            contract: liveFunding?.contract || activeSessionReward,
            slices: liveFunding
              ? transition.activitySlices.filter(
                  (slice) => slice.activityId === BANKED_REST_ACTIVITY_ID,
                )
              : transition.activitySlices,
          });
          sessionRewardContractRef.current = rewardUpdate.contract;
          setSessionRewardContract(rewardUpdate.contract);
          transition = {
            ...transition,
            activities: rewardUpdate.activities,
            isComplete:
              rewardUpdate.activities.length > 0 &&
              rewardUpdate.activities.every(
                (activity) =>
                  activity.isCompleted || activity.ownTimerCompleted,
              ),
          };
        }

        if (
          settings.flowmodoroEnabled &&
          !flowmodoroState.isOnBreak &&
          hasRunningSession &&
          !sessionRewardContractRef.current
        ) {
          const rewardEligibleSeconds = rewardEligibleSessionSeconds(
            transition.activities as Activity[],
            transition.activitySlices,
          );
          awardFlowmodoroWork(rewardEligibleSeconds);
        }

        activitiesRef.current = transition.activities as Activity[];
        setActivities(transition.activities as Activity[]);
        const rewardContractAfterTick = sessionRewardContractRef.current;
        const waitingForManualRewardRest = Boolean(
          hasRunningSession &&
            rewardContractAfterTick?.status === "active" &&
            sessionRewardAvailableSeconds(rewardContractAfterTick) > 0 &&
            !(transition.activities as Activity[]).some(
              (activity) =>
                !activity.isRewardRest &&
                !activity.countUp &&
                !activity.isCompleted &&
                !activity.ownTimerCompleted &&
                Number(activity.timeRemaining || 0) > 0,
            ),
        );
        if (waitingForManualRewardRest) {
          ensuredSessionRecordingRef.current = "";
          setIsPaused(true);
          void persistSessionTimer(
            "pause",
            { endReason: "paused" },
            observedAtMs,
          );
          void persistSessionRunSnapshot("paused", {
            activities: transition.activities as Activity[],
            sessionRewardContract: rewardContractAfterTick,
          });
        }
        flowBreakDrainSourceRef.current = transition.flowDrainSourceId;
        lastDrainedIndex.current = transition.donorCursor;
        if (transition.vaultSeconds !== vaultTimeRef.current) {
          vaultTimeRef.current = transition.vaultSeconds;
          setVaultTime(transition.vaultSeconds);
        }
        Object.entries(transition.donatedSecondsById).forEach(
          ([activityId, seconds]) => {
            drainStatsRef.current.donated[activityId] =
              (drainStatsRef.current.donated[activityId] || 0) + seconds;
          },
        );
        Object.entries(transition.receivedSecondsById).forEach(
          ([activityId, seconds]) => {
            drainStatsRef.current.received[activityId] =
              (drainStatsRef.current.received[activityId] || 0) + seconds;
          },
        );
        const traceHasBoundary =
          transition.activitySlices.length > 1 ||
          transition.completedActivityIds.length > 0 ||
          transition.currentActivityIndex !== currentActivityIndex ||
          (transition.activitySlices[0]?.offsetSeconds || 0) > 0;
        if (timerController.getSnapshot().isController && traceHasBoundary) {
          const nextCurrent =
            transition.activities[transition.currentActivityIndex] || null;
          if (nextCurrent && !transition.isComplete) {
            const nextContext = sessionRecordingContext(
              nextCurrent as Activity,
            );
            ensuredSessionRecordingRef.current = `${nextContext.activityId}:${nextContext.kind}`;
          } else {
            ensuredSessionRecordingRef.current = "";
          }
          const breakConsumesWholeBatch =
            activeFlowBreak &&
            elapsedSeconds <= flowmodoroState.breakTimeRemaining;
          void applyActivitySessionTrace({
            sourceTimerId: "session",
            observedAtMs,
            elapsedSeconds,
            slices: transition.activitySlices,
            activities: transition.activities.map((activity) =>
              sessionRecordingContext(activity as Activity),
            ),
            currentActivity:
              nextCurrent && !transition.isComplete
                ? sessionRecordingContext(nextCurrent as Activity)
                : null,
            continues:
              hasRunningSession &&
              !transition.isComplete &&
              !breakConsumesWholeBatch,
          }).catch((error) =>
            console.error("Failed to persist Session activity trace", error),
          );
        }
        if (transition.currentActivityIndex !== currentActivityIndex) {
          const nextActivity =
            transition.activities[transition.currentActivityIndex];
          ensuredSessionRecordingRef.current = nextActivity
            ? `${nextActivity.id}:${sessionRecordingContext(nextActivity as Activity).kind}`
            : "";
          setCurrentActivityIndex(transition.currentActivityIndex);
          currentActivityIndexRef.current = transition.currentActivityIndex;
          void persistSessionRunSnapshot("running", {
            activities: transition.activities as Activity[],
            currentActivityIndex: transition.currentActivityIndex,
            vaultSeconds: transition.vaultSeconds,
          }).catch((error) =>
            console.error("Failed to persist automatic Session switch", error),
          );
        }
        if (
          hasRunningSession &&
          transition.isComplete &&
          !waitingForManualRewardRest
        ) {
          if (sessionRewardContractRef.current?.status === "active") {
            const completedContract: SessionRewardContract = {
              ...sessionRewardContractRef.current,
              status: "completed",
            };
            sessionRewardContractRef.current = completedContract;
            setSessionRewardContract(completedContract);
            setSessionRewardEnabled(false);
            setSessionRewardMinutesDraft("");
            setSessionRewardMode("reserved");
          }
          setIsTimerActive(false);
          localStorage.removeItem("timeSliceSessionState");
          void deleteSessionRun();
          void persistModeTimer("session", "complete").catch((error) =>
            console.error("Failed to complete Session timer", error),
          );
        }
      }
    },
    [
      currentActivityIndex,
      currentMode,
      dailyActivities,
      isPaused,
      isTimerActive,
      settings.overtimeType,
      settings.overtimeDrainStrategy,
      settings.flowmodoroEnabled,
      settings.flowmodoroMode,
      settings.flowmodoroRelaxationVaultMode,
      settings.flowmodoroRatio,
      settings.flowmodoroMaxProgressMinutes,
      settings.flowmodoroQuickReserveMinutes,
      settings.flowmodoroRelaxationVaultMaxMinutes,
      settings.flowmodoroRelaxationVaultExpiry,
      settings.flowmodoroResetStartTime,
      flowmodoroState.isOnBreak,
      flowmodoroState.breakTimeRemaining,
      flowmodoroState.activeBreakBehavior,
      flowmodoroState.lastResetDate,
      awardFlowmodoroWork,
      checkIfShouldReset,
      persistModeTimer,
      persistSessionRunSnapshot,
      resumeTimersAfterFlowBreak,
    ],
  );

  // Sync shared progress when session activities change during active timer
  useEffect(() => {
    if (isTimerActive && !isPaused) {
      const currentActivity = activities[currentActivityIndex];
      if (currentActivity && currentActivity.sharedId) {
        syncSharedProgress(currentActivity, true);
      }
    }
  }, [
    activities,
    currentActivityIndex,
    isTimerActive,
    isPaused,
    syncSharedProgress,
  ]);

  // Sync shared progress for completed activities (separate from timer sync)
  useEffect(() => {
    activities.forEach((activity) => {
      if (activity.sharedId && activity.isCompleted) {
        syncSharedProgress(activity, true);
      }
    });
  }, [activities, syncSharedProgress]);

  const hasActiveDailyTimer =
    currentMode === "daily" &&
    dailyActivities.some(
      (activity) =>
        activity.isActive ||
        activity.status === "active" ||
        activity.status === "overtime",
    );
  const hasActiveFlowmodoroBreak =
    flowmodoroState.isOnBreak && flowmodoroState.breakTimeRemaining > 0;
  useTimerLifecycle({
    enabled:
      focusRestRun.status === "running" ||
      (isTimerActive && !isPaused) ||
      currentMode === "daily" ||
      hasActiveDailyTimer ||
      hasActiveFlowmodoroBreak,
    onElapsed: handleTimerTick,
    onCheckpoint: checkpointActiveSession,
  });
  const [extraTimeFunding, setExtraTimeFunding] = useState({
    isOpen: false,
    targetActivityId: "",
    requestedSeconds: 0,
    source: "vault",
    remember: false,
  });
  const wasFocusedActivityRef = useRef(false);
  const deferredAfterActivityRef = useRef<string | null>(null);
  const backgroundStartedAtRef = useRef<number | null>(null);
  const lastForegroundOpportunityRef = useRef("");
  const anyFocusedActivity =
    focusRestBusy ||
    isTimerActive ||
    freeFlowActive ||
    singleActivityState.isActive ||
    dailyActivities.some((activity) => activity.isActive);

  useEffect(() => {
    const wasActive = wasFocusedActivityRef.current;
    wasFocusedActivityRef.current = anyFocusedActivity;
    if (!wasActive || anyFocusedActivity || !settings.promptAfterActivity)
      return;
    const sourceKey = `stop:${Date.now()}`;
    if (sessionReportOpen) deferredAfterActivityRef.current = sourceKey;
    else
      setDecisionCheckpoint({
        open: true,
        reason: "after-activity",
        sourceKey,
        foregroundBackgroundMs: 0,
      });
  }, [anyFocusedActivity, sessionReportOpen, settings.promptAfterActivity]);

  useEffect(() => {
    if (sessionReportOpen || !deferredAfterActivityRef.current) return;
    const sourceKey = deferredAfterActivityRef.current;
    deferredAfterActivityRef.current = null;
    setDecisionCheckpoint({
      open: true,
      reason: "after-activity",
      sourceKey,
      foregroundBackgroundMs: 0,
    });
  }, [sessionReportOpen]);

  useEffect(() => {
    const markBackground = () => {
      if (
        document.visibilityState === "hidden" &&
        backgroundStartedAtRef.current === null
      )
        backgroundStartedAtRef.current = Date.now();
    };
    const considerForeground = () => {
      if (!settings.promptWhenReturningIdle || anyFocusedActivity) return;
      const startedAtMs = backgroundStartedAtRef.current;
      if (startedAtMs === null) return;
      const elapsed = Math.max(0, Date.now() - startedAtMs);
      if (elapsed < 15 * 60_000) return;
      const sourceKey = `foreground:${startedAtMs}`;
      if (lastForegroundOpportunityRef.current === sourceKey) return;
      lastForegroundOpportunityRef.current = sourceKey;
      backgroundStartedAtRef.current = null;
      setDecisionCheckpoint({
        open: true,
        reason: "foreground",
        sourceKey,
        foregroundBackgroundMs: elapsed,
      });
    };
    const handleVisibility = () =>
      document.visibilityState === "hidden"
        ? markBackground()
        : considerForeground();
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", markBackground);
    window.addEventListener("pageshow", considerForeground);
    window.addEventListener("focus", considerForeground);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", markBackground);
      window.removeEventListener("pageshow", considerForeground);
      window.removeEventListener("focus", considerForeground);
    };
  }, [anyFocusedActivity, settings.promptWhenReturningIdle]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (flowmodoroStateRef.current.activeBreakOwner === "focus-rest") return;
      const persisted = await getTimer("flowmodoro:break");
      if (cancelled) return;
      if (!persisted) {
        if (
          flowmodoroState.isOnBreak &&
          flowmodoroState.breakTimeRemaining > 0
        ) {
          await persistModeTimer(
            "flowmodoro:break",
            "start",
            flowmodoroState.breakTimeRemaining * 1_000,
          );
        }
        return;
      }
      const snapshot = snapshotTimer(persisted);
      const restoredRemaining = Math.max(
        0,
        Math.ceil((snapshot.remainingMs || 0) / 1_000),
      );
      if (restoredRemaining <= 0) {
        resumeTimersAfterFlowBreak(flowmodoroStateRef.current, Date.now());
      }
      setFlowmodoroState((previous) => {
        if (!previous.isOnBreak) return previous;
        const remaining = restoredRemaining;
        return {
          ...(remaining > 0 ? previous : completeFlowBreak(previous)),
          isOnBreak: remaining > 0,
          breakTimeRemaining: remaining,
          initialBreakDuration:
            remaining > 0 ? previous.initialBreakDuration : 0,
        };
      });
    })().catch((error) =>
      console.error("Failed to restore Flowmodoro break timer", error),
    );
    return () => {
      cancelled = true;
    };
    // Hydrate once from the timestamp record. Later changes are local semantic
    // transitions and cross-window updates are handled by controller ownership.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () =>
      appStorage.subscribeExternal((keys) => {
        if (timerController.getSnapshot().isController) return;
        const read = (key: string) => {
          const value = appStorage.getItem(key);
          return value === null ? undefined : JSON.parse(value);
        };
        try {
          if (keys.includes("timeSliceActivities")) {
            const next = read("timeSliceActivities");
            if (Array.isArray(next)) {
              const normalized = normalizeSessionHierarchy(next);
              activitiesRef.current = normalized;
              setActivities(normalized);
            }
          }
          if (keys.includes("timeSliceSettings")) {
            const next = read("timeSliceSettings");
            if (next && typeof next === "object") {
              setSettings((previous) => ({ ...previous, ...next }));
            }
          }
          if (keys.includes("timeSliceDailyActivities")) {
            const next = read("timeSliceDailyActivities");
            if (Array.isArray(next)) {
              setDailyActivities(
                next.map((activity) => ({
                  ...activity,
                  startedAt: activity.startedAt
                    ? new Date(activity.startedAt)
                    : null,
                })),
              );
            }
          }
          if (keys.includes("timeSliceActiveDailyActivity")) {
            setActiveDailyActivity(
              read("timeSliceActiveDailyActivity") ?? null,
            );
          }
          if (keys.includes("timeSliceSingleActivityState")) {
            const next = read("timeSliceSingleActivityState");
            if (next && typeof next === "object") {
              setSingleActivityState({
                ...next,
                startTime: next.startTime ? new Date(next.startTime) : null,
              });
            }
          }
          if (keys.includes("timeSliceFlowmodoro")) {
            const next = read("timeSliceFlowmodoro");
            if (next && typeof next === "object") {
              flowmodoroStateRef.current = next;
              setFlowmodoroState(
                normalizeFlowRewardFields(
                  next,
                  new Date(),
                  next.relaxationVaultExpiryPolicy || "never",
                  "06:00",
                ),
              );
            }
          }
          if (keys.includes("timeSliceSessionState")) {
            const next = read("timeSliceSessionState");
            if (next && typeof next === "object") {
              setIsTimerActive(Boolean(next.isTimerActive));
              setIsPaused(Boolean(next.isPaused));
              setCurrentActivityIndex(
                Math.max(0, Number(next.currentActivityIndex) || 0),
              );
              setSessionPlanFrozen(Boolean(next.sessionPlanFrozen));
            }
          }
          if (keys.includes("timeSliceFocusRest")) {
            const next = normalizeFocusRest(read("timeSliceFocusRest"));
            if (next) {
              focusRestRunRef.current = next;
              setFocusRestRun(next);
              if (isFocusRestBusy(next)) setCurrentMode("focus-rest");
            }
          }
        } catch (error) {
          console.error("Failed to apply synchronized TimeSlice state", error);
        }
      }),
    [],
  );

  // Screen Wake Lock
  useEffect(() => {
    const acquireWakeLock = async () => {
      if ("wakeLock" in navigator && settings.keepScreenAwake) {
        try {
          wakeLockRef.current = await navigator.wakeLock.request("screen");
          console.log("Screen Wake Lock is active.");
        } catch (err) {
          console.error(`${err.name}, ${err.message}`);
        }
      }
    };

    const releaseWakeLock = () => {
      if (wakeLockRef.current) {
        wakeLockRef.current.release();
        wakeLockRef.current = null;
        console.log("Screen Wake Lock released.");
      }
    };

    if ((isTimerActive && !isPaused) || focusRestRun.status === "running") {
      acquireWakeLock();
    } else {
      releaseWakeLock();
    }

    return () => {
      releaseWakeLock();
    };
  }, [isTimerActive, isPaused, settings.keepScreenAwake, focusRestRun.status]);

  const formatTime = (seconds) => {
    if (seconds >= 0) {
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.floor((seconds % 3600) / 60);
      const secs = seconds % 60;
      if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
      }
      return `${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    } else {
      // Overtime formatting
      const positiveSeconds = Math.abs(seconds);
      const minutes = Math.floor(positiveSeconds / 60);
      const secs = positiveSeconds % 60;
      return `+${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    }
  };

  const getPredictedEndTime = () => {
    if (!isTimerActive) return "";
    // Session end based on remaining planned time
    const totalRemainingSeconds = getTotalRemainingTime();
    const sessionEnd = new Date(Date.now() + totalRemainingSeconds * 1000);
    const sessionStr = sessionEnd.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

    if (!settings.showDualEndTime) return sessionStr;
    // Active activity predicted end (if current activity is countdown-based)
    const act = activities[currentActivityIndex];
    let activeStr = "--:--";
    if (
      act &&
      !act.countUp &&
      !act.isCompleted &&
      typeof act.timeRemaining === "number" &&
      act.timeRemaining > 0
    ) {
      const activeEnd = new Date(Date.now() + act.timeRemaining * 1000);
      activeStr = activeEnd.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    }
    return `${activeStr} / ${sessionStr}`;
  };

  // Template-related activity creation functions
  const handleAddToCurrentSession = (template: ActivityTemplate) => {
    const newActivity = {
      id: Date.now().toString(),
      name: template.name,
      color: template.color,
      percentage: 10, // Default percentage
      duration: 0,
      timeRemaining: 0,
      isCompleted: false,
      isLocked: false,
      tags: template.tags || [],
      templateId: template.id, // Link to template for shared progress
    };
    setActivities((prev) => [...prev, newActivity]);
  };

  const handleAddToDaily = (template: ActivityTemplate) => {
    const newActivity = {
      id: `daily-${Date.now()}`,
      name: template.name,
      color: template.color,
      duration: template.presetDuration || 30, // Use preset duration or default
      percentage: 0,
      status: "scheduled" as const,
      isActive: false,
      timeSpent: 0,
      startedAt: null,
      subtasks: [],
      tags: template.tags || [],
      templateId: template.id, // Link to template for shared progress
      scheduledDate: getLocalDateStr(),
      rolledOverFromYesterday: false,
    };
    setDailyActivities((prev) => [...prev, newActivity]);
  };

  const handleAddToBoth = (template: ActivityTemplate) => {
    // Check if there's already a daily activity for this template
    const existingDailyActivity = dailyActivities.find(
      (activity) => activity.templateId === template.id && activity.sharedId,
    );

    let sharedId: string;

    if (existingDailyActivity) {
      // Use existing shared activity
      sharedId = existingDailyActivity.sharedId!;
    } else {
      // Create new shared pair
      sharedId = `shared-${Date.now()}`;

      // Add to daily
      const dailyActivity = {
        id: sharedId + "-daily",
        name: template.name,
        color: template.color,
        duration: template.presetDuration || 30,
        percentage: 0,
        status: "scheduled" as const,
        isActive: false,
        timeSpent: 0,
        startedAt: null,
        subtasks: [],
        tags: template.tags || [],
        templateId: template.id,
        sharedId: sharedId, // Link for shared progress
        scheduledDate: getLocalDateStr(),
        rolledOverFromYesterday: false,
      };

      setDailyActivities((prev) => [...prev, dailyActivity]);
    }

    // Always add a new session activity that links to the shared daily activity
    const sessionActivity = {
      id: `${sharedId}-session-${Date.now()}`, // Unique session ID but same sharedId
      name: template.name,
      color: template.color,
      percentage: 10,
      duration: 0,
      timeRemaining: 0,
      isCompleted: false,
      isLocked: false,
      tags: template.tags || [],
      templateId: template.id,
      sharedId: sharedId, // Link for shared progress
    };

    setActivities((prev) => [...prev, sessionActivity]);
  };

  const addActivity = (
    customName: string | null = null,
    customColor: string | null = null,
    presetTime = 0,
    countUp = false,
    category?: string,
    tags?: string[],
  ) => {
    // Always open modal if no custom name provided - this ensures all activity creation goes through naming dialog
    // This is especially important for mobile users who shouldn't need to click into input fields to rename
    if (customName === null || customName === undefined || customName === "") {
      // Simple modal opening - no complex color conflicts to worry about
      setAddActivityModalState({ isOpen: true });
      return;
    }

    // Ensure the name is always a string and not an object
    let activityName = "New Activity";
    if (customName !== null && customName !== undefined) {
      // Convert to string and trim, handle any unexpected object types
      const nameStr =
        typeof customName === "string" ? customName : String(customName);
      if (nameStr && nameStr.trim() && nameStr !== "[object Object]") {
        activityName = nameStr.trim();
      }
    }

    // Use provided color or generate a unique one far from existing session colors
    const sessionExistingColors: string[] = activities
      .map((a) => String(a.color))
      .filter(Boolean);
    const activityColor =
      customColor ||
      (() => {
        // Reuse pickUniqueColor defined in AddActivityModal scope if available, else inline fallback
        const parseHue = (c: string) => {
          const m = /hsl\((\d+),\s*\d+%\s*,\s*\d+%\)/.exec(c);
          return m ? Number(m[1]) : null;
        };
        const hues = sessionExistingColors
          .map(parseHue)
          .filter((h): h is number => h !== null)
          .sort((a, b) => a - b);
        if (hues.length === 0)
          return `hsl(${Math.floor(Math.random() * 360)}, 65%, 50%)`;
        let bestGap = -1,
          bestStart = 0;
        for (let i = 0; i < hues.length; i++) {
          const a = hues[i];
          const b = i === hues.length - 1 ? hues[0] + 360 : hues[i + 1];
          const gap = b - a;
          if (gap > bestGap) {
            bestGap = gap;
            bestStart = a;
          }
        }
        const h = Math.round((bestStart + bestGap / 2) % 360);
        return `hsl(${h}, 65%, 50%)`;
      })();

    const newActivity = {
      id: Date.now().toString(),
      name: activityName,
      percentage: 0,
      color: activityColor,
      duration: presetTime > 0 ? Math.round(presetTime / 60) : 0, // Convert seconds to minutes
      timeRemaining: presetTime > 0 ? presetTime : isTimerActive ? 0 : 0, // Use preset time or 0
      isCompleted: false,
      isLocked: false,
      countUp: countUp,
      category: category,
      tags: tags && tags.length ? tags : [],
    };

    if (isTimerActive && presetTime > 0) {
      newActivity.duration = 0;
      newActivity.timeRemaining = 0;
      newActivity.percentage = 0;
      setActivities((previous) => [...previous, newActivity]);
      setExtraTimeFunding({
        isOpen: true,
        targetActivityId: newActivity.id,
        requestedSeconds: presetTime,
        source:
          settings.preferredExtraTimeSource ||
          (settings.redistributionUseVaultFirst ? "vault" : "otherActivities"),
        remember: false,
      });
      return;
    }

    setActivities((prev) => {
      const existing = [...prev];
      const updatedActivities = [...existing, newActivity];

      // If timer not active: keep original equal distribution logic
      if (!isTimerActive) {
        const lockedTotal = updatedActivities
          .filter((a) => a.isLocked)
          .reduce((sum, a) => sum + (a.percentage || 0), 0);
        const unlockedActivities = updatedActivities.filter((a) => !a.isLocked);
        const remainingPercentage = Math.max(0, 100 - lockedTotal);
        const equalPercentage =
          unlockedActivities.length > 0
            ? remainingPercentage / unlockedActivities.length
            : 0;
        // Ensure each unlocked gets at least a minimal slice so it renders (convert to seconds later)
        const MIN_PCT = 0.2; // ~0.2% minimal visual presence
        let provisional = updatedActivities.map((act) =>
          act.isLocked ? act : { ...act, percentage: equalPercentage },
        );
        // Adjust if any unlocked ended at 0 due to rounding
        const zeros = provisional.filter(
          (a) => !a.isLocked && a.percentage <= 0.0001,
        );
        if (zeros.length && remainingPercentage > 0) {
          const bumpTotal = MIN_PCT * zeros.length;
          const scaleDownFactor =
            (remainingPercentage - bumpTotal) / remainingPercentage;
          provisional = provisional.map((a) => {
            if (a.isLocked) return a;
            let pct = a.percentage * scaleDownFactor;
            if (pct < MIN_PCT) pct = MIN_PCT;
            return { ...a, percentage: pct };
          });
        }
        return provisional;
      }

      // Session active: if no preset time provided and no percentage (user wants a zero-width placeholder), just append with 0%.
      if (presetTime <= 0) {
        newActivity.percentage = 0;
        newActivity.duration = 0;
        return [...existing, newActivity];
      }

      // Session active with preset time: we need to carve planned seconds for the new activity using hierarchy.
      // Convert current percentages/durations into planned seconds baseline.
      const totalSessionSecondsLocal = totalSessionMinutes * 60;
      const plannedSeconds = existing.map((a) => {
        if (a.percentage && a.percentage > 0)
          return (a.percentage / 100) * totalSessionSecondsLocal;
        if (a.duration && a.duration > 0) return a.duration * 60;
        return 0;
      });
      const totalPlannedExisting = plannedSeconds.reduce((s, v) => s + v, 0);

      // Decide desired planned seconds for new activity:
      // If presetTime provided use that, else assign proportional slice (average of unlocked existing) or minimal 5 minutes.
      let desiredSeconds = presetTime > 0 ? presetTime : 0;
      if (desiredSeconds <= 0) {
        const unlockedIdxs = existing
          .map((a, i) => ({ a, i }))
          .filter((x) => !x.a.isLocked);
        const avg = unlockedIdxs.length
          ? unlockedIdxs.reduce((s, x) => s + plannedSeconds[x.i], 0) /
            unlockedIdxs.length
          : 0;
        desiredSeconds = Math.max(
          300,
          Math.round(
            avg || totalSessionSecondsLocal / Math.max(1, existing.length + 1),
          ),
        );
      }

      // Optionally consume Vault first (does not change planned allocation, just reduces need to shrink activities)
      if (
        settings.redistributionUseVaultFirst &&
        vaultTime > 0 &&
        desiredSeconds > 0
      ) {
        const fromVault = Math.min(vaultTime, desiredSeconds);
        // Reduce desiredSeconds by what vault can cover; vaultTime state update outside setActivities (defer via callback after set)
        desiredSeconds -= fromVault;
        setVaultTime((vt) => Math.max(0, vt - fromVault));
      }

      // If nothing left to carve, just append with minimal percentage (based on granted seconds from vault)
      if (desiredSeconds <= 0) {
        const newPercentageVaultOnly = 0; // treat as 0 planned slice if purely funded by vault (could adjust rule if needed)
        newActivity.percentage = newPercentageVaultOnly;
        return [...existing, newActivity];
      }

      // We will drain seconds from sources using hierarchy until we accumulate desiredSeconds.
      // If proportional mode enabled, compute shares in one pass instead of per-second.
      const orderIndices = [0, 1, 2, 3].map(() => [] as number[]);
      existing.forEach((a, i) => {
        orderIndices[classifyForDrain(a)].push(i);
      });
      const hierarchy = [
        ...orderIndices[0],
        ...orderIndices[1],
        ...orderIndices[2],
        ...orderIndices[3],
      ];

      // Compute max removable seconds per activity (cannot go below a minimum slice to avoid zero-width disappearance) choose 60s minimum if originally non-zero.
      const MIN_PLANNED_SEC = 60; // one minute visual floor.
      let grantedSeconds = 0;
      if (settings.redistributionProportional) {
        // Proportional removal: only from activities that have headroom above floor.
        const candidates = hierarchy.filter(
          (i) => plannedSeconds[i] > MIN_PLANNED_SEC + 1,
        );
        let remaining = desiredSeconds;
        // Loop because after first proportional subtraction some may hit floor.
        while (remaining > 0 && candidates.length > 0) {
          const totalRemovable = candidates.reduce(
            (s, i) => s + Math.max(0, plannedSeconds[i] - MIN_PLANNED_SEC),
            0,
          );
          if (totalRemovable <= 0) break;
          const ratio = Math.min(1, remaining / totalRemovable);
          let removedThisRound = 0;
          for (const i of [...candidates]) {
            const headroom = Math.max(0, plannedSeconds[i] - MIN_PLANNED_SEC);
            if (headroom <= 0) continue;
            const take = Math.min(
              headroom,
              Math.max(1, Math.floor(headroom * ratio)),
            );
            plannedSeconds[i] -= take;
            removedThisRound += take;
          }
          remaining -= removedThisRound;
          // Remove any that hit floor
          for (let cIndex = candidates.length - 1; cIndex >= 0; cIndex--) {
            const i = candidates[cIndex];
            if (plannedSeconds[i] <= MIN_PLANNED_SEC)
              candidates.splice(cIndex, 1);
          }
          if (removedThisRound === 0) break;
        }
        grantedSeconds = desiredSeconds - Math.max(0, Math.ceil(remaining));
      } else {
        let needed = desiredSeconds;
        const removed: Record<number, number> = {};
        while (needed > 0) {
          let removedInPass = false;
          for (const idx of hierarchy) {
            if (needed <= 0) break;
            const currentPlanned = plannedSeconds[idx];
            if (currentPlanned <= 0) continue;
            const floor = currentPlanned > 0 ? MIN_PLANNED_SEC : 0;
            const effectiveCurrent = currentPlanned - (removed[idx] || 0);
            if (effectiveCurrent <= floor) continue;
            plannedSeconds[idx] -= 1;
            removed[idx] = (removed[idx] || 0) + 1;
            needed -= 1;
            removedInPass = true;
            if (needed <= 0) break;
          }
          if (!removedInPass) break;
        }
        grantedSeconds = desiredSeconds - Math.max(0, needed);
      }
      // Assign grantedSeconds as percentage relative to session length.
      const newPercentage =
        totalSessionSecondsLocal > 0
          ? (grantedSeconds / totalSessionSecondsLocal) * 100
          : 0;
      newActivity.percentage = newPercentage;
      newActivity.duration = 0; // use percentage-based for consistency during active session

      // Recompute percentages for existing from adjusted plannedSeconds.
      const recomputed = existing.map((a, i) => {
        const pSec = plannedSeconds[i];
        const pct =
          totalSessionSecondsLocal > 0
            ? (pSec / totalSessionSecondsLocal) * 100
            : 0;
        return { ...a, percentage: pct };
      });
      return [...recomputed, newActivity];
    });
  };

  // --- Shared helper: instant rebalance when manually editing minutes pre-session ---
  const rebalanceAfterManualMinutes = (
    activityId: string,
    newMinutes: number,
  ) => {
    if (isTimerActive) return;
    if (sessionPlanFrozen) {
      setSessionPlanFrozen(false);
      initialTotalAllocatedRef.current = 0;
    }
    const totalSessionSeconds = calculateTotalSessionMinutes() * 60;
    if (!totalSessionSeconds) return;
    setActivities((prev) => {
      const idx = prev.findIndex((a) => a.id === activityId);
      if (idx === -1) return prev;
      const target = prev[idx];
      if (target.countUp) return prev;
      const requestedSeconds = Math.max(0, Math.round(newMinutes * 60));
      const getPlanned = (a: any) => {
        if (typeof a.percentage === "number")
          return Math.round((a.percentage / 100) * totalSessionSeconds);
        if (typeof a.duration === "number") return Math.round(a.duration * 60);
        return 0;
      };
      const lockedOthers = prev.filter(
        (a) => a.id !== activityId && a.isLocked && !a.countUp,
      );
      const lockedSeconds = lockedOthers.reduce((s, a) => s + getPlanned(a), 0);
      const maxTargetSeconds = Math.max(0, totalSessionSeconds - lockedSeconds);
      const targetSeconds = Math.min(requestedSeconds, maxTargetSeconds);
      const unlockedOthers = prev.filter(
        (a) => a.id !== activityId && !a.isLocked && !a.countUp,
      );
      const sumUnlockedOthersCurrent = unlockedOthers.reduce(
        (s, a) => s + getPlanned(a),
        0,
      );
      const remainingForOthers = Math.max(
        0,
        totalSessionSeconds - lockedSeconds - targetSeconds,
      );
      let redistributed: Record<string, number> = {};
      if (unlockedOthers.length > 0) {
        if (sumUnlockedOthersCurrent > 0) {
          unlockedOthers.forEach((a) => {
            const base = getPlanned(a);
            redistributed[a.id] = Math.round(
              (base / sumUnlockedOthersCurrent) * remainingForOthers,
            );
          });
        } else {
          const even = Math.floor(remainingForOthers / unlockedOthers.length);
          let remainder = remainingForOthers - even * unlockedOthers.length;
          unlockedOthers.forEach((a, i) => {
            redistributed[a.id] = even + (i < remainder ? 1 : 0);
          });
        }
        // Drift correction
        const after = Object.values(redistributed).reduce((s, v) => s + v, 0);
        let drift = remainingForOthers - after;
        if (drift !== 0 && unlockedOthers.length) {
          const sign = drift > 0 ? 1 : -1;
          let i = 0;
          while (drift !== 0 && i < 5000) {
            const id = unlockedOthers[i % unlockedOthers.length].id;
            redistributed[id] = (redistributed[id] || 0) + sign;
            drift -= sign;
            i++;
          }
        }
      }
      return prev.map((a) => {
        if (a.id === activityId) {
          const pct = totalSessionSeconds
            ? (targetSeconds / totalSessionSeconds) * 100
            : 0;
          return {
            ...a,
            duration: Math.round(targetSeconds / 60),
            timeRemaining: targetSeconds,
            originalPlannedSeconds: targetSeconds,
            percentage: Math.round(pct * 10) / 10,
            isCompleted: false,
          };
        }
        if (redistributed[a.id] != null) {
          const ps = redistributed[a.id];
          const pct = totalSessionSeconds
            ? (ps / totalSessionSeconds) * 100
            : 0;
          return {
            ...a,
            duration: Math.round(ps / 60),
            timeRemaining: ps,
            originalPlannedSeconds: ps,
            percentage: Math.round(pct * 10) / 10,
            isCompleted: false,
          };
        }
        return a;
      });
    });
  };

  const handleAddActivityWithName = (
    name,
    color,
    presetTime = 0,
    countUp = false,
    category?: string,
    tags?: string[],
  ) => {
    console.log("handleAddActivityWithName called with:", {
      name,
      color,
      presetTime,
      countUp,
      currentMode,
    });

    if (currentMode === "daily") {
      // Use the same working logic as quickAddDailyActivity but with custom parameters
      if (!name || !name.trim()) return;

      const colorPalette = [
        "hsl(220, 70%, 50%)", // blue
        "hsl(120, 60%, 50%)", // green
        "hsl(280, 60%, 50%)", // purple
        "hsl(0, 70%, 50%)", // red
        "hsl(60, 80%, 50%)", // yellow
        "hsl(320, 60%, 50%)", // pink
        "hsl(250, 70%, 50%)", // indigo
      ];
      const activityColor =
        color ||
        (() => {
          const existing = dailyActivities
            .map((a) => String(a.color))
            .filter(Boolean);
          const parse = (c: string) => {
            const m = /hsl\((\d+),\s*\d+%\s*,\s*\d+%\)/.exec(c);
            return m ? Number(m[1]) : null;
          };
          const hues = existing
            .map(parse)
            .filter((h): h is number => h !== null)
            .sort((a, b) => a - b);
          if (hues.length === 0)
            return colorPalette[
              Math.floor(Math.random() * colorPalette.length)
            ];
          let bestGap = -1,
            bestStart = 0;
          for (let i = 0; i < hues.length; i++) {
            const a = hues[i];
            const b = i === hues.length - 1 ? hues[0] + 360 : hues[i + 1];
            const gap = b - a;
            if (gap > bestGap) {
              bestGap = gap;
              bestStart = a;
            }
          }
          const h = Math.round((bestStart + bestGap / 2) % 360);
          return `hsl(${h}, 65%, 50%)`;
        })();

      // Smart duration based on preset time or default
      let smartDuration = presetTime > 0 ? Math.round(presetTime / 60) : 60; // Convert seconds to minutes or default 1 hour

      const percentage = (smartDuration / (24 * 60)) * 100;

      const newActivity = {
        id: `activity-${Date.now()}`,
        name: name.trim(),
        color: activityColor,
        duration: smartDuration,
        percentage: Math.round(percentage * 10) / 10,
        status: "scheduled",
        isActive: false,
        timeSpent: 0,
        startedAt: null,
        scheduledDate: getLocalDateStr(),
        rolledOverFromYesterday: false,
        category: category,
        tags: tags && tags.length ? tags : [],
      };

      setDailyActivities((prev) => [...prev, newActivity]);
      console.log("Added daily activity via modal:", newActivity);
    } else {
      // Session mode - use existing addActivity function
      addActivity(name, color, presetTime, countUp, category, tags);
    }
  };

  const handleBulkAddActivities = useCallback(
    (names: string[]) => {
      if (!names.length) return;
      if (currentMode === "daily") {
        setDailyActivities((current) => {
          const existing = new Set(
            current.map((activity) => normalizeTagName(activity.name)),
          );
          const additions = names
            .filter((name) => !existing.has(normalizeTagName(name)))
            .map((name, index) => ({
              id: createBulkActivityId("daily", index),
              name,
              color: bulkActivityColor(name, current.length + index),
              duration: 60,
              percentage: Math.round((60 / (24 * 60)) * 1000) / 10,
              status: "scheduled" as const,
              isActive: false,
              timeSpent: 0,
              timeSpentSeconds: 0,
              startedAt: null,
              subtasks: [],
              tags: [],
              scheduledDate: getLocalDateStr(),
              rolledOverFromYesterday: false,
            }));
          return additions.length ? [...current, ...additions] : current;
        });
        return;
      }

      setActivities((current) => {
        const existing = new Set(
          current.map((activity) => normalizeTagName(activity.name)),
        );
        const additions = names
          .filter((name) => !existing.has(normalizeTagName(name)))
          .map((name, index) => ({
            id: createBulkActivityId("session", index),
            name,
            color: bulkActivityColor(name, current.length + index),
            percentage: 0,
            duration: 0,
            timeRemaining: 0,
            isCompleted: false,
            isLocked: false,
            countUp: false,
            tags: [],
          }));
        if (!additions.length) return current;
        const combined = [...current, ...additions];
        if (isTimerActive) return combined;

        const eligible = combined.filter(
          (activity) => !activity.isLocked && !activity.countUp,
        );
        const lockedTotal = combined
          .filter((activity) => activity.isLocked && !activity.countUp)
          .reduce((sum, activity) => sum + Number(activity.percentage || 0), 0);
        const equal = eligible.length
          ? Math.max(0, 100 - lockedTotal) / eligible.length
          : 0;
        const rebalanced = combined.map((activity) =>
          activity.isLocked || activity.countUp
            ? activity
            : { ...activity, percentage: equal },
        );
        return applyPlannedDurations(
          rebalanced,
          calculateTotalSessionMinutes() * 60,
        );
      });
    },
    [
      calculateTotalSessionMinutes,
      currentMode,
      isTimerActive,
      setActivities,
      setDailyActivities,
    ],
  );

  // Daily Mode Functions (Step 2: Quick Add)
  const quickAddDailyActivity = (name) => {
    if (!name || !name.trim()) return;

    // Smart duration based on activity name patterns
    let smartDuration = 60; // default 1 hour
    const nameLower = name.toLowerCase();

    if (nameLower.includes("meeting") || nameLower.includes("call")) {
      smartDuration = 30; // meetings are usually 30min
    } else if (
      nameLower.includes("workout") ||
      nameLower.includes("exercise") ||
      nameLower.includes("gym")
    ) {
      smartDuration = 90; // workouts are usually 1.5h
    } else if (
      nameLower.includes("work") ||
      nameLower.includes("focus") ||
      nameLower.includes("study")
    ) {
      smartDuration = 120; // work sessions are usually 2h
    } else if (
      nameLower.includes("break") ||
      nameLower.includes("rest") ||
      nameLower.includes("lunch")
    ) {
      smartDuration = 30; // breaks are usually 30min
    } else if (nameLower.includes("commute") || nameLower.includes("travel")) {
      smartDuration = 45; // travel time usually 45min
    }

    const colors = [
      "hsl(220, 70%, 50%)", // blue
      "hsl(120, 60%, 50%)", // green
      "hsl(280, 60%, 50%)", // purple
      "hsl(0, 70%, 50%)", // red
      "hsl(60, 80%, 50%)", // yellow
      "hsl(320, 60%, 50%)", // pink
      "hsl(250, 70%, 50%)", // indigo
    ];
    const randomColor = (() => {
      const existing = dailyActivities
        .map((a) => String(a.color))
        .filter(Boolean);
      const parse = (c: string) => {
        const m = /hsl\((\d+),\s*\d+%\s*,\s*\d+%\)/.exec(c);
        return m ? Number(m[1]) : null;
      };
      const hues = existing
        .map(parse)
        .filter((h): h is number => h !== null)
        .sort((a, b) => a - b);
      if (hues.length === 0)
        return colors[Math.floor(Math.random() * colors.length)];
      let bestGap = -1,
        bestStart = 0;
      for (let i = 0; i < hues.length; i++) {
        const a = hues[i];
        const b = i === hues.length - 1 ? hues[0] + 360 : hues[i + 1];
        const gap = b - a;
        if (gap > bestGap) {
          bestGap = gap;
          bestStart = a;
        }
      }
      const h = Math.round((bestStart + bestGap / 2) % 360);
      return `hsl(${h}, 65%, 50%)`;
    })();

    const percentage = (smartDuration / (24 * 60)) * 100;

    const newActivity = {
      id: `activity-${Date.now()}`,
      name: name.trim(),
      color: randomColor,
      duration: smartDuration,
      percentage: Math.round(percentage * 10) / 10,
      status: "scheduled",
      isActive: false,
      timeSpent: 0,
      startedAt: null,
      subtasks: [], // Add subtasks array
      scheduledDate: getLocalDateStr(),
      rolledOverFromYesterday: false,
    };

    setDailyActivities((prev) => [...prev, newActivity]);
    console.log("Smart scheduled daily activity:", newActivity);
  };

  const startDailyActivity = (
    activityId,
    momentum,
    activityOverride = null,
  ) => {
    if (isFocusRestBusy(focusRestRunRef.current)) return;
    console.log("Starting daily activity:", activityId);
    const now = new Date();
    ensuredDailyRecordingRef.current = activityId;
    setDailyActivities((prev: any) => {
      const activities = prev.map((activity: any) => {
        let timeSpentSeconds = Number.isFinite(activity.timeSpentSeconds)
          ? activity.timeSpentSeconds
          : Math.max(0, Number(activity.timeSpent || 0) * 60);
        if (
          activity.id !== activityId &&
          activity.isActive &&
          activity.startedAt
        ) {
          timeSpentSeconds += Math.max(
            0,
            Math.floor(
              (now.getTime() - new Date(activity.startedAt).getTime()) / 1_000,
            ),
          );
        }
        return {
          ...activity,
          isActive: activity.id === activityId,
          status:
            activity.id === activityId
              ? "active"
              : activity.status === "active"
                ? "scheduled"
                : activity.status,
          startedAt: activity.id === activityId ? now : null,
          timeSpent: Math.floor(timeSpentSeconds / 60),
          timeSpentSeconds,
        };
      });

      // Move the selected activity to the front
      const selectedIndex = activities.findIndex((a) => a.id === activityId);
      if (selectedIndex > 0) {
        const [selectedActivity] = activities.splice(selectedIndex, 1);
        activities.unshift(selectedActivity);
      }

      return activities;
    });
    const previousActiveId = activeDailyActivity;
    const selectedDaily =
      activityOverride ||
      dailyActivities.find((activity) => activity.id === activityId);
    const dailyTargetMs = selectedDaily
      ? Math.max(
          0,
          Number(selectedDaily.duration || 0) * 60 * 1_000 -
            (Number.isFinite(selectedDaily.timeSpentSeconds)
              ? selectedDaily.timeSpentSeconds
              : Number(selectedDaily.timeSpent || 0) * 60) *
              1_000,
        )
      : null;
    setActiveDailyActivity(activityId);
    void (async () => {
      if (previousActiveId && previousActiveId !== activityId) {
        await persistModeTimer(
          `daily:${previousActiveId}`,
          "pause",
          undefined,
          { endReason: "switched" },
          now.getTime(),
        );
      }
      await persistModeTimer(
        `daily:${activityId}`,
        "start",
        dailyTargetMs,
        selectedDaily
          ? { context: dailyRecordingContext(selectedDaily) }
          : undefined,
        now.getTime(),
        momentum,
      );
    })().catch((error) => console.error("Failed to start Daily timer", error));
  };

  const toggleDailyActivityCompletion = (activityId: string) => {
    const nowMs = Date.now();
    if (activeDailyActivity === activityId) {
      ensuredDailyRecordingRef.current = "";
    }
    setDailyActivities((prev) =>
      prev.map((activity) => {
        if (activity.id !== activityId) return activity;
        // Stop active timer and fold elapsed into timeSpent
        let timeSpentSeconds = Number.isFinite(activity.timeSpentSeconds)
          ? activity.timeSpentSeconds
          : Math.max(0, Number(activity.timeSpent || 0) * 60);
        if (activity.isActive && activity.startedAt) {
          const currentSessionSeconds = Math.floor(
            (Date.now() - (activity.startedAt as any).getTime()) / 1000,
          );
          timeSpentSeconds += Math.max(0, currentSessionSeconds);
        }
        if (activity.status === "completed") {
          // Uncomplete -> scheduled, clear earlyCompleted and reset subtasks
          const updated = {
            ...activity,
            status: "scheduled",
            isActive: false,
            startedAt: null,
            earlyCompleted: false,
            subtasks: (activity.subtasks || []).map((subtask) => ({
              ...subtask,
              completed: false,
            })),
          };
          if (updated.sharedId)
            try {
              syncSharedProgress(updated, false);
            } catch {}
          // If this was the active card, clear header state
          if (activeDailyActivity === activityId) setActiveDailyActivity(null);
          return updated;
        }
        // Complete -> set completed; if finished early, flag it
        const timeSpent = Math.floor(timeSpentSeconds / 60);
        const early = timeSpentSeconds < (activity.duration || 0) * 60;
        const updatedCompleted = {
          ...activity,
          status: "completed",
          isActive: false,
          startedAt: null,
          timeSpent,
          timeSpentSeconds,
          earlyCompleted: early,
          subtasks: (activity.subtasks || []).map((subtask) => ({
            ...subtask,
            completed: true,
          })),
        };
        if (updatedCompleted.sharedId)
          try {
            syncSharedProgress(updatedCompleted, false);
          } catch {}
        if (activeDailyActivity === activityId) setActiveDailyActivity(null);
        return updatedCompleted;
      }),
    );
    const selected = dailyActivities.find(
      (activity) => activity.id === activityId,
    );
    if (selected?.taskOccurrenceId) {
      const occurrenceMutation =
        selected.status === "completed"
          ? updateTaskOccurrence(selected.taskOccurrenceId, {
              status: "planned",
              completedAtMs: null,
              completionSnapshot: null,
            })
          : completeTaskOccurrence(selected.taskOccurrenceId, nowMs);
      void occurrenceMutation.catch((error) =>
        console.error("Failed to update shared task occurrence", error),
      );
    }
    void persistModeTimer(
      `daily:${activityId}`,
      selected?.status === "completed" ? "reset" : "complete",
      undefined,
      selected?.status === "completed" ? undefined : { endReason: "completed" },
      nowMs,
    ).catch((error) =>
      console.error("Failed to persist Daily completion", error),
    );
  };

  const occurrenceToDailyActivity = (
    occurrence: TaskOccurrenceRecord,
  ): Activity => ({
    id: `task-occurrence:${occurrence.id}`,
    name: occurrence.title,
    color: occurrence.color,
    duration: Math.max(1, Math.round(occurrence.plannedDurationSeconds / 60)),
    percentage: 0,
    status:
      occurrence.status === "completed"
        ? "completed"
        : occurrence.status === "active"
          ? "active"
          : "scheduled",
    isActive: occurrence.status === "active",
    timeSpent: Math.floor(occurrence.actualFocusedSeconds / 60),
    timeSpentSeconds: occurrence.actualFocusedSeconds,
    startedAt: null,
    subtasks: [],
    tags: occurrence.tagIds,
    sharedId: `task-occurrence:${occurrence.id}`,
    activityDefinitionId: occurrence.activityDefinitionId || undefined,
    taskOccurrenceId: occurrence.id,
    scheduledDate: occurrence.localDate || getLocalDateStr(),
  });

  const startPlannedOccurrence = (occurrence: TaskOccurrenceRecord) => {
    if (isFocusRestBusy(focusRestRunRef.current)) return;
    const projected = occurrenceToDailyActivity(occurrence);
    setDailyActivities((previous) => [
      projected,
      ...previous.filter(
        (activity) => activity.taskOccurrenceId !== occurrence.id,
      ),
    ]);
    startDailyActivity(projected.id, undefined, projected);
  };

  const completePlannedOccurrence = (occurrence: TaskOccurrenceRecord) => {
    const projected = occurrenceToDailyActivity({
      ...occurrence,
      status: "completed",
    });
    setDailyActivities((previous) => [
      projected,
      ...previous.filter(
        (activity) => activity.taskOccurrenceId !== occurrence.id,
      ),
    ]);
    if (activeDailyActivity === projected.id) {
      setActiveDailyActivity(null);
      void persistModeTimer(`daily:${projected.id}`, "complete", undefined, {
        endReason: "completed",
      });
    }
  };

  const stopDailyActivity = () => {
    console.log("Stopping daily activity");
    const nowMs = Date.now();
    ensuredDailyRecordingRef.current = "";
    setDailyActivities((prev) =>
      prev.map((activity) => {
        if (activity.isActive && activity.startedAt) {
          const currentSessionSeconds = Math.floor(
            (Date.now() - (activity.startedAt as any).getTime()) / 1000,
          );
          const finalTimeSpentSeconds =
            (Number.isFinite(activity.timeSpentSeconds)
              ? activity.timeSpentSeconds
              : Math.max(0, Number(activity.timeSpent || 0) * 60)) +
            Math.max(0, currentSessionSeconds);
          return {
            ...activity,
            isActive: false,
            status: "scheduled",
            timeSpent: Math.floor(finalTimeSpentSeconds / 60),
            timeSpentSeconds: finalTimeSpentSeconds,
            startedAt: null,
          };
        }
        return {
          ...activity,
          isActive: false,
          status: activity.status === "active" ? "scheduled" : activity.status,
        };
      }),
    );
    const stoppedId = activeDailyActivity;
    setActiveDailyActivity(null);
    if (stoppedId) {
      void persistModeTimer(
        `daily:${stoppedId}`,
        "pause",
        undefined,
        { endReason: "paused" },
        nowMs,
      ).catch((error) => console.error("Failed to pause Daily timer", error));
    }
  };

  const removeDailyActivity = (activityId) => {
    console.log("Removing daily activity:", activityId);
    setDailyActivities((prev) =>
      prev.filter((activity) => activity.id !== activityId),
    );
    if (activeDailyActivity === activityId) {
      ensuredDailyRecordingRef.current = "";
      setActiveDailyActivity(null);
    }
    void persistModeTimer(`daily:${activityId}`, "cancel", undefined, {
      endReason: "cancelled",
    }).catch((error) => console.error("Failed to cancel Daily timer", error));
  };

  // Subtask management functions
  const addSubtaskToActivity = (activityId: string, subtaskName: string) => {
    if (!subtaskName.trim()) return;

    const newSubtask: Subtask = {
      id: `subtask-${Date.now()}`,
      name: subtaskName.trim(),
      completed: false,
      createdAt: new Date(),
    };

    setDailyActivities((prev) =>
      prev.map((activity) => {
        if (activity.id === activityId) {
          return {
            ...activity,
            subtasks: [...(activity.subtasks || []), newSubtask],
          };
        }
        return activity;
      }),
    );
  };

  // Helper function to check if all subtasks are completed
  const areAllSubtasksCompleted = (activity) => {
    if (!activity.subtasks || activity.subtasks.length === 0) return true; // No subtasks = can complete
    return activity.subtasks.every((subtask) => subtask.completed);
  };

  // Guard completion action globally (session activities) – intercepted when toggling completion
  const attemptCompleteActivity = useCallback(
    (activityId: string) => {
      setActivities((prev) =>
        prev.map((a) => {
          if (a.id !== activityId) return a;
          if (a.isCompleted) return a; // already done
          if (!areAllSubtasksCompleted(a)) {
            // Soft feedback: could integrate toast; for now console warn
            console.warn(
              "Cannot complete activity until all subtasks are finished",
            );
            return a;
          }
          return {
            ...a,
            isCompleted: true,
            completedElapsedSeconds: a.completedElapsedSeconds || 0,
          };
        }),
      );
    },
    [areAllSubtasksCompleted],
  );

  const toggleSubtaskCompletion = (activityId: string, subtaskId: string) => {
    setDailyActivities((prev) =>
      prev.map((activity) => {
        if (activity.id === activityId) {
          const updatedSubtasks = (activity.subtasks || []).map((subtask) =>
            subtask.id === subtaskId
              ? { ...subtask, completed: !subtask.completed }
              : subtask,
          );

          // REMOVED: Auto-completion logic - now user must manually complete main task
          // If the main task was completed but now subtasks are not all done, uncheck main task
          const allSubtasksCompleted =
            updatedSubtasks.length > 0 &&
            updatedSubtasks.every((subtask) => subtask.completed);

          return {
            ...activity,
            subtasks: updatedSubtasks,
            // Only auto-uncheck main task if it was completed but subtasks are now incomplete
            status:
              activity.status === "completed" && !allSubtasksCompleted
                ? "scheduled"
                : activity.status,
          };
        }
        return activity;
      }),
    );
  };

  const removeSubtaskFromActivity = (activityId: string, subtaskId: string) => {
    setDailyActivities((prev) =>
      prev.map((activity) => {
        if (activity.id === activityId) {
          const updatedSubtasks = (activity.subtasks || []).filter(
            (subtask) => subtask.id !== subtaskId,
          );

          // REMOVED: Auto-completion logic when removing subtasks
          // If the main task was completed but now subtasks exist and aren't all done, uncheck main task
          const allSubtasksCompleted =
            updatedSubtasks.length > 0 &&
            updatedSubtasks.every((subtask) => subtask.completed);

          return {
            ...activity,
            subtasks: updatedSubtasks,
            // Only auto-uncheck main task if it was completed but subtasks are now incomplete
            status:
              activity.status === "completed" &&
              updatedSubtasks.length > 0 &&
              !allSubtasksCompleted
                ? "scheduled"
                : activity.status,
          };
        }
        return activity;
      }),
    );
  };

  // Step 15: Activity Settings Functions
  const openActivitySettings = (activityId) => {
    const activity = dailyActivities.find((a) => a.id === activityId);
    if (activity) {
      setActivitySettingsModal({
        isOpen: true,
        activityId,
        activityData: { ...activity } as any,
      });
    }
  };

  const closeActivitySettings = () => {
    setActivitySettingsModal({
      isOpen: false,
      activityId: null,
      activityData: null,
    });
  };

  const saveActivitySettings = (updatedActivity) => {
    setDailyActivities((prev) =>
      prev.map((activity) =>
        activity.id === updatedActivity.id
          ? { ...activity, ...updatedActivity }
          : activity,
      ),
    );
    closeActivitySettings();
  };

  const deleteActivityFromSettings = (activityId) => {
    removeDailyActivity(activityId);
    closeActivitySettings();
  };

  // Daily Activity Edit Functions
  const openDailyActivityEdit = (activityId) => {
    const activity = dailyActivities.find((a) => a.id === activityId);
    if (activity) {
      setDailyActivityEditModal({
        isOpen: true,
        activityId,
        activityData: { ...activity } as any,
        isNewActivity: false,
      });
    }
  };

  const openDailyActivityAdd = () => {
    setDailyActivityEditModal({
      isOpen: true,
      activityId: null,
      activityData: {
        id: `activity-${Date.now()}`,
        name: "",
        color: "hsl(220, 70%, 50%)",
        duration: 60,
        percentage: 4.2,
        status: "scheduled",
        isActive: false,
        timeSpent: 0,
        startedAt: null,
      } as any,
      isNewActivity: true,
    });
  };

  const closeDailyActivityEdit = () => {
    setDailyActivityEditModal({
      isOpen: false,
      activityId: null,
      activityData: null,
      isNewActivity: false,
    });
  };

  const saveDailyActivityEdit = (updatedActivity) => {
    if (dailyActivityEditModal.isNewActivity) {
      // Add new activity
      setDailyActivities((prev) => [...prev, updatedActivity]);
    } else {
      // Update existing activity
      setDailyActivities((prev) =>
        prev.map((activity) =>
          activity.id === updatedActivity.id
            ? { ...activity, ...updatedActivity }
            : activity,
        ),
      );
    }
    closeDailyActivityEdit();
  };

  const deleteDailyActivityFromEdit = (activityId) => {
    removeDailyActivity(activityId);
    closeDailyActivityEdit();
  };

  // Daily Mode Calculations (Step 10: Dynamic Summary)
  const getDailySummary = () => {
    const totalPlannedMinutes = dailyActivities.reduce(
      (sum, activity) => sum + activity.duration,
      0,
    );
    const totalSpentMinutes = dailyActivities.reduce(
      (sum, activity) => sum + activity.timeSpent,
      0,
    );
    const activeTimeMinutes = dailyActivities
      .filter(
        (activity) =>
          activity.status === "active" || activity.status === "overtime",
      )
      .reduce((sum, activity) => sum + activity.timeSpent, 0);
    const remainingMinutes = Math.max(
      0,
      totalPlannedMinutes - totalSpentMinutes,
    );

    // Step 18: Enhanced Analytics
    const completedActivities = dailyActivities.filter(
      (a) => a.status === "completed",
    ).length;
    const overtimeActivities = dailyActivities.filter(
      (a) => a.status === "overtime",
    ).length;
    const totalOvertimeMinutes = dailyActivities
      .filter((a) => a.status === "overtime")
      .reduce(
        (sum, activity) =>
          sum + Math.max(0, activity.timeSpent - activity.duration),
        0,
      );
    const completionRate =
      dailyActivities.length > 0
        ? (completedActivities / dailyActivities.length) * 100
        : 0;
    const efficiency =
      totalPlannedMinutes > 0
        ? Math.min(100, (totalSpentMinutes / totalPlannedMinutes) * 100)
        : 0;

    return {
      totalPlannedHours: Math.floor(totalPlannedMinutes / 60),
      totalPlannedMinutes: totalPlannedMinutes % 60,
      totalPlannedPercentage: Math.min(
        100,
        (totalPlannedMinutes / (24 * 60)) * 100,
      ),
      activeTimeMinutes,
      remainingMinutes,
      totalSpentMinutes,
      completedActivities,
      overtimeActivities,
      totalOvertimeMinutes,
      completionRate,
      efficiency,
      totalActivities: dailyActivities.length,
    };
  };

  // RPG Stats Calculation Functions (driven by Manage Activities tags + actual usage)
  const calculateRPGStats = (): RPGStat[] => {
    // Build axes: only tags that exist in Manage Activities AND are actually used
    const manageSet = new Set(
      (customTags || []).map((t) => String(t).trim().toLowerCase()),
    );
    const usedOnly = new Set<string>(
      [
        ...activities.flatMap((a) => a.tags || []),
        ...dailyActivities.flatMap((a) => a.tags || []),
        ...activityTemplates.flatMap((t) => t.tags || []),
      ]
        .filter(Boolean)
        .map((t) => String(t).trim().toLowerCase()),
    );

    const tagList = Array.from(usedOnly).filter((t) => manageSet.has(t));
    if (tagList.length === 0) return [];

    // Local deterministic color from name (keeps UI consistent, no global sync required)
    const colorFor = (name: string) => {
      let hash = 0;
      for (let i = 0; i < name.length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
        hash |= 0;
      }
      const hue = Math.abs(hash) % 360;
      return `hsl(${hue}, 65%, 50%)`;
    };

    // Initialize totals
    const totals = new Map<
      string,
      { totalMinutes: number; sessionMinutes: number; dailyMinutes: number }
    >();
    tagList.forEach((t) =>
      totals.set(t, { totalMinutes: 0, sessionMinutes: 0, dailyMinutes: 0 }),
    );

    // Helper: compute elapsed minutes from session activity (supports count-up and overtime)
    const elapsedMinutesFromActivity = (a: any): number => {
      const durationSec = Math.max(0, (a.duration || 0) * 60);
      const tr =
        typeof a.timeRemaining === "number" ? a.timeRemaining : undefined; // seconds
      if (a.countUp) {
        // For count-up timers, timeRemaining stores elapsed seconds
        return Math.max(0, Math.floor((a.timeRemaining || 0) / 60));
      }
      if (typeof tr === "number") {
        // elapsed = planned - remaining; if negative remaining, include overtime
        const elapsedSec =
          tr >= 0 ? durationSec - tr : durationSec + Math.abs(tr);
        return Math.max(0, Math.floor(elapsedSec / 60));
      }
      return 0;
    };

    // Session activities contribute ACTUAL elapsed minutes only
    activities.forEach((a) => {
      const tags = (a.tags || []).map((x) => String(x).toLowerCase());
      if (tags.length === 0) return;
      const sessionMinutes = elapsedMinutesFromActivity(a);
      if (sessionMinutes <= 0) return;
      tags.forEach((tag) => {
        if (totals.has(tag)) {
          const cur = totals.get(tag)!;
          cur.sessionMinutes += sessionMinutes;
          cur.totalMinutes += sessionMinutes;
        }
      });
    });

    // Daily activities contribute timeSpent to dailyMinutes
    dailyActivities.forEach((a) => {
      const tags = (a.tags || []).map((x) => String(x).toLowerCase());
      if (tags.length === 0) return;
      const dailyMinutes = Math.max(0, a.timeSpent || 0);
      tags.forEach((tag) => {
        if (totals.has(tag)) {
          const cur = totals.get(tag)!;
          cur.dailyMinutes += dailyMinutes;
          cur.totalMinutes += dailyMinutes;
        }
      });
    });

    // Map to RPGStat[]
    return tagList.map((name) => {
      const key = name.toLowerCase();
      const stats = totals.get(key) || {
        totalMinutes: 0,
        sessionMinutes: 0,
        dailyMinutes: 0,
      };
      const level = Math.floor(stats.totalMinutes / 60) + 1;
      const experience = stats.totalMinutes % 60;
      return {
        tagId: key,
        tagName: name,
        totalMinutes: stats.totalMinutes,
        sessionMinutes: stats.sessionMinutes,
        dailyMinutes: stats.dailyMinutes,
        weeklyMinutes: stats.totalMinutes,
        level,
        experience,
        color: colorFor(name),
      };
    });
  };

  const calculateBalancedSuggestion = (currentStats: RPGStat[]): RPGStat[] => {
    // Calculate suggested balance based on creating harmony between all areas
    const totalMinutes = currentStats.reduce(
      (sum, stat) => sum + stat.totalMinutes,
      0,
    );
    const averageMinutes = totalMinutes / currentStats.length;
    const targetMinutes = Math.max(averageMinutes, 120); // Minimum 2 hours per area

    return currentStats.map((stat) => {
      const suggestedTotal = targetMinutes;
      const suggestedLevel = Math.floor(suggestedTotal / 60) + 1;
      const suggestedExperience = suggestedTotal % 60;

      return {
        ...stat,
        totalMinutes: suggestedTotal,
        level: suggestedLevel,
        experience: suggestedExperience,
      };
    });
  };

  const calculateBalanceScore = (currentStats: RPGStat[]): number => {
    if (currentStats.length === 0) return 100;

    const levels = currentStats.map((stat) => stat.level);
    const maxLevel = Math.max(...levels);
    const minLevel = Math.min(...levels);
    const variance =
      levels.reduce((sum, level) => {
        const avgLevel = levels.reduce((a, b) => a + b, 0) / levels.length;
        return sum + Math.pow(level - avgLevel, 2);
      }, 0) / levels.length;

    // Balance score: 100 = perfect balance, lower = more unbalanced
    const balanceScore = Math.max(
      0,
      100 - variance * 10 - (maxLevel - minLevel) * 5,
    );
    return Math.round(balanceScore);
  };

  const getRPGBalance = (): RPGBalance => {
    const current = calculateRPGStats();
    const suggested = calculateBalancedSuggestion(current);
    const balanceScore = calculateBalanceScore(current);

    return { current, suggested, balanceScore };
  };

  // RPG Tag Management Functions
  const addRPGTag = (
    name: string,
    color: string,
    description?: string,
    parentId?: string,
    isSubCategory: boolean = false,
  ) => {
    const newTag: RPGTag = {
      id: Date.now().toString(),
      name: name.trim(),
      color,
      description: description?.trim(),
      createdAt: new Date(),
      parentId,
      isSubCategory,
      overallProgress: 0,
      totalLifetimeMinutes: 0,
    };

    setRpgTags((prev) => [...prev, newTag]);
  };

  // Update overall progress for tags based on activity completion
  const updateTagProgress = useCallback(
    (tagId: string, minutesSpent: number) => {
      setRpgTags((prev) =>
        prev.map((tag) => {
          if (tag.id === tagId) {
            const newTotalMinutes =
              (tag.totalLifetimeMinutes || 0) + minutesSpent;
            // Simple progress calculation: every 60 hours = 1% progress (up to 100%)
            const newProgress = Math.min(
              100,
              Math.floor(newTotalMinutes / (60 * 60)),
            );

            return {
              ...tag,
              totalLifetimeMinutes: newTotalMinutes,
              overallProgress: newProgress,
            };
          }
          return tag;
        }),
      );
    },
    [],
  );

  // Track activity completion and update tag progress
  useEffect(() => {
    // This effect will run when activities change - we can track completion here
    // For now, we'll update progress when activities are marked as completed
    const updateProgressFromActivities = () => {
      // Check daily activities for completion
      dailyActivities.forEach((activity) => {
        if (
          activity.status === "completed" &&
          activity.tags &&
          activity.tags.length > 0
        ) {
          activity.tags.forEach((tagId) => {
            // Only update if this activity wasn't already counted
            // We can use a flag or timestamp to track this
            const timeSpent = activity.timeSpent || 0;
            if (timeSpent > 0) {
              updateTagProgress(tagId, timeSpent);
            }
          });
        }
      });
    };

    // For this demo, we'll just run the update
    // In a real implementation, you'd want to track which activities have already been counted
    // updateProgressFromActivities();
  }, [dailyActivities, updateTagProgress]);

  const updateRPGTag = (tagId: string, updates: Partial<RPGTag>) => {
    setRpgTags((prev) =>
      prev.map((tag) => (tag.id === tagId ? { ...tag, ...updates } : tag)),
    );
  };

  const removeRPGTag = (tagId: string) => {
    // Remove tag from all activities first
    setActivities((prev) =>
      prev.map((activity) => ({
        ...activity,
        tags: activity.tags?.filter((id) => id !== tagId) || [],
      })),
    );

    setDailyActivities((prev) =>
      prev.map((activity) => ({
        ...activity,
        tags: activity.tags?.filter((id) => id !== tagId) || [],
      })),
    );

    // Remove the tag itself
    setRpgTags((prev) => prev.filter((tag) => tag.id !== tagId));
  };

  // Function to add tags to activities
  const addTagToActivity = (
    activityId: string,
    tagId: string,
    isDaily: boolean = false,
  ) => {
    if (isDaily) {
      setDailyActivities((prev) =>
        prev.map((activity) => {
          if (activity.id === activityId) {
            const currentTags = activity.tags || [];
            if (!currentTags.includes(tagId)) {
              return { ...activity, tags: [...currentTags, tagId] };
            }
          }
          return activity;
        }),
      );
    } else {
      setActivities((prev) =>
        prev.map((activity) => {
          if (activity.id === activityId) {
            const currentTags = activity.tags || [];
            if (!currentTags.includes(tagId)) {
              return { ...activity, tags: [...currentTags, tagId] };
            }
          }
          return activity;
        }),
      );
    }
  };

  const removeTagFromActivity = (
    activityId: string,
    tagId: string,
    isDaily: boolean = false,
  ) => {
    if (isDaily) {
      setDailyActivities((prev) =>
        prev.map((activity) =>
          activity.id === activityId
            ? {
                ...activity,
                tags: (activity.tags || []).filter((id) => id !== tagId),
              }
            : activity,
        ),
      );
    } else {
      setActivities((prev) =>
        prev.map((activity) =>
          activity.id === activityId
            ? {
                ...activity,
                tags: (activity.tags || []).filter((id) => id !== tagId),
              }
            : activity,
        ),
      );
    }
  };

  const saveActivityTemplate = (
    name,
    color,
    category?: string,
    tags?: string[],
  ) => {
    const newTemplate = {
      id: Date.now().toString(),
      name: name.trim(),
      color: color,
      category: category,
      tags: tags && tags.length ? tags : undefined,
    };

    // Check if template with same name already exists
    const existingTemplate = activityTemplates.find(
      (t) => t.name.toLowerCase() === name.toLowerCase(),
    );
    if (!existingTemplate) {
      setActivityTemplates((prev) => [...prev, newTemplate]);
    }
  };

  const commitSessionActivities = useCallback(
    (nextActivities: Activity[], nextVault = vaultTimeRef.current) => {
      const normalized = normalizeSessionHierarchy(nextActivities);
      const previousCurrentId =
        activitiesRef.current[currentActivityIndexRef.current]?.id;
      let nextCurrentIndex = normalized.findIndex(
        (activity) => activity.id === previousCurrentId,
      );
      if (
        nextCurrentIndex < 0 ||
        normalized[nextCurrentIndex]?.isCompleted ||
        normalized[nextCurrentIndex]?.ownTimerCompleted
      ) {
        nextCurrentIndex = normalized.findIndex(
          (activity) => !activity.isCompleted && !activity.ownTimerCompleted,
        );
      }
      nextCurrentIndex = Math.max(0, nextCurrentIndex);
      activitiesRef.current = normalized;
      currentActivityIndexRef.current = nextCurrentIndex;
      vaultTimeRef.current = nextVault;
      setActivities(normalized);
      setCurrentActivityIndex(nextCurrentIndex);
      setVaultTime(nextVault);
      if (isTimerActive) {
        void persistSessionRunSnapshot("running", {
          activities: normalized,
          currentActivityIndex: nextCurrentIndex,
          vaultSeconds: nextVault,
          observedAtMs: Date.now(),
        }).catch((error) =>
          console.error("Failed to persist Session hierarchy", error),
        );
      }
    },
    [isTimerActive, persistSessionRunSnapshot],
  );

  const createSessionSubActivity = useCallback(
    (name: string, requestedSeconds: number, autoSpread: boolean) => {
      const parentId = subActivityDialog.parentId;
      try {
        const source = activitiesRef.current.map((activity) => activity.id === parentId
          ? { ...activity, autoSpreadSubActivities: autoSpread }
          : activity);
        const childId = subActivityDialog.childId;
        const id =
          childId ||
          `sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const result = childId && !autoSpread && requestedSeconds === 0 && activitiesRef.current.find((activity) => activity.id === parentId)?.autoSpreadSubActivities
          ? { activities: source }
          : childId && autoSpread
          ? { activities: spreadSessionSubActivities(source, parentId) }
          : childId
          ? increaseSessionSubActivity({
              activities: source,
              childId,
              requestedSeconds,
              operationId: `increase-${id}-${Date.now()}`,
            })
          : addSessionSubActivity({
              activities: source,
              parentId,
              child: { id, name },
              requestedSeconds,
              operationId: `create-${id}`,
            });
        commitSessionActivities(result.activities as Activity[]);
        setSubActivityDialog({
          isOpen: false,
          parentId: "",
          childId: "",
          requestedSeconds: 0,
        });
      } catch (error) {
        console.error("Could not create sub-activity", error);
      }
    },
    [
      commitSessionActivities,
      subActivityDialog.childId,
      subActivityDialog.parentId,
    ],
  );

  const addTaskOccurrenceToSession = (occurrence: TaskOccurrenceRecord) => {
    setActivities((previous: Activity[]) => {
      if (
        previous.some((activity) => activity.taskOccurrenceId === occurrence.id)
      )
        return previous;
      const totalSeconds = Math.max(60, calculateTotalSessionMinutes() * 60);
      const requestedSeconds = Math.min(
        totalSeconds,
        Math.max(
          60,
          occurrence.plannedDurationSeconds - occurrence.actualFocusedSeconds,
        ),
      );
      const requestedPercentage = Math.min(
        100,
        (requestedSeconds / totalSeconds) * 100,
      );
      const scalable = previous.filter((activity) => !activity.countUp);
      const currentTotal = scalable.reduce(
        (sum, activity) => sum + Math.max(0, Number(activity.percentage || 0)),
        0,
      );
      const remainingPercentage = Math.max(0, 100 - requestedPercentage);
      const scaled = previous.map((activity) => {
        if (activity.countUp) return activity;
        const percentage =
          currentTotal > 0
            ? (Math.max(0, Number(activity.percentage || 0)) / currentTotal) *
              remainingPercentage
            : scalable.length > 0
              ? remainingPercentage / scalable.length
              : 0;
        const seconds = Math.round((percentage / 100) * totalSeconds);
        return {
          ...activity,
          percentage,
          duration: Math.round(seconds / 60),
          timeRemaining: seconds,
        };
      });
      return [
        ...scaled,
        {
          id: `task-occurrence:${occurrence.id}`,
          name: occurrence.title,
          color: occurrence.color,
          percentage: requestedPercentage,
          duration: Math.round(requestedSeconds / 60),
          timeRemaining: requestedSeconds,
          originalPlannedSeconds: requestedSeconds,
          isCompleted: false,
          isLocked: false,
          countUp: false,
          tags: occurrence.tagIds,
          sharedId: `task-occurrence:${occurrence.id}`,
          activityDefinitionId: occurrence.activityDefinitionId || undefined,
          taskOccurrenceId: occurrence.id,
        },
      ];
    });
  };

  const removeActivity = (id) => {
    const source = activitiesRef.current;
    const selected = source.find((activity) => activity.id === id);
    if (selected?.parentActivityId) {
      const result = removeSessionSubActivity({
        activities: source,
        childId: id,
        vaultSeconds: vaultTimeRef.current,
      });
      commitSessionActivities(
        result.activities as Activity[],
        result.vaultSeconds,
      );
      return;
    }
    const children = source.filter(
      (activity) => activity.parentActivityId === id,
    );
    if (children.length > 0) {
      const promote = window.confirm(
        `“${selected?.name || "This activity"}” has ${children.length} sub-activities.\n\nOK: promote them to top-level activities\nCancel: choose whether to delete the whole family`,
      );
      if (promote) {
        commitSessionActivities(
          source
            .filter((activity) => activity.id !== id)
            .map((activity) =>
              activity.parentActivityId === id
                ? {
                    ...activity,
                    parentActivityId: undefined,
                    subActivityFunding: undefined,
                  }
                : activity,
            ),
        );
        return;
      }
      if (
        !window.confirm(
          "Delete the parent and all of its sub-activities? Cancel keeps everything.",
        )
      )
        return;
      let nextActivities = source;
      let nextVault = vaultTimeRef.current;
      children.forEach((child) => {
        const restoration = removeSessionSubActivity({
          activities: nextActivities,
          childId: child.id,
          vaultSeconds: nextVault,
        });
        nextActivities = restoration.activities as Activity[];
        nextVault = restoration.vaultSeconds;
      });
      commitSessionActivities(
        nextActivities.filter((activity) => activity.id !== id),
        nextVault,
      );
      return;
    }
    if (activities.length > 1) {
      setActivities((prev) => {
        const filteredActivities = prev.filter(
          (activity) => activity.id !== id,
        );

        // If timer is not active, redistribute percentages equally
        if (!isTimerActive) {
          const lockedTotal = filteredActivities
            .filter((a) => a.isLocked)
            .reduce((sum, a) => sum + a.percentage, 0);
          const unlockedActivities = filteredActivities.filter(
            (a) => !a.isLocked,
          );
          const remainingPercentage = 100 - lockedTotal;
          const equalPercentage =
            unlockedActivities.length > 0
              ? remainingPercentage / unlockedActivities.length
              : 0;

          return filteredActivities.map((act) => {
            if (act.isLocked) return act;
            return { ...act, percentage: equalPercentage };
          });
        }

        return filteredActivities;
      });
    }
  };

  const handleDistributeEqually = () => {
    const lockedTotal = activities
      .filter((a) => a.isLocked && !a.countUp)
      .reduce((sum, a) => sum + a.percentage, 0);
    const unlockedActivities = activities.filter(
      (a) => !a.isLocked && !a.countUp,
    );
    const remainingPercentage = 100 - lockedTotal;

    if (unlockedActivities.length === 0) return;

    // Calculate base percentage for each unlocked activity
    const basePercentage = Math.floor(
      remainingPercentage / unlockedActivities.length,
    );
    const remainder =
      remainingPercentage - basePercentage * unlockedActivities.length;

    setActivities((prev) => {
      let remainderToDistribute = remainder;

      return prev.map((act) => {
        if (act.isLocked || act.countUp) return act;

        // Give base percentage to all unlocked, non-count-up activities
        let activityPercentage = basePercentage;

        // Give 1 extra percent to the first few activities until remainder is distributed
        if (remainderToDistribute > 0) {
          activityPercentage += 1;
          remainderToDistribute -= 1;
        }

        return { ...act, percentage: activityPercentage };
      });
    });
  };

  const updateAndScalePercentages = (idOfChangedActivity, newPercentage) => {
    if (isTimerActive) return;
    if (sessionPlanFrozen) {
      setSessionPlanFrozen(false);
      initialTotalAllocatedRef.current = 0;
    }
    setActivities((prev) => {
      const clone = prev.map((a) => ({ ...a }));
      const locked = clone.filter((a) => a.isLocked && !a.countUp);
      const unlocked = clone.filter((a) => !a.isLocked && !a.countUp);
      const lockedTotal = locked.reduce((s, a) => s + (a.percentage || 0), 0);
      const available = Math.max(0, 100 - lockedTotal);
      const target = Math.min(Math.max(newPercentage, 0), available);
      const changed = clone.find((a) => a.id === idOfChangedActivity);
      if (!changed || changed.isLocked || changed.countUp) return prev;
      changed.percentage = target;
      const others = unlocked.filter((a) => a.id !== idOfChangedActivity);
      const othersTotal = others.reduce((s, a) => s + (a.percentage || 0), 0);
      const remainingForOthers = Math.max(0, available - target);
      if (others.length === 0) {
        // nothing else to scale
      } else if (othersTotal <= 0) {
        const equal = remainingForOthers / others.length;
        others.forEach((o) => (o.percentage = equal));
      } else {
        const scale = remainingForOthers / othersTotal;
        others.forEach((o) => (o.percentage = (o.percentage || 0) * scale));
      }
      // Normalize -> sum 100 using integer rounding
      let total = clone
        .filter((a) => !a.countUp)
        .reduce((s, a) => s + (a.percentage || 0), 0);
      if (total <= 0) {
        // Edge: spread equally across unlocked including changed
        const all = clone.filter((a) => !a.countUp);
        if (all.length > 0)
          all.forEach((a) => (a.percentage = 100 / all.length));
        total = 100;
      }
      clone.forEach((a) => {
        if (!a.countUp) a.percentage = (a.percentage || 0) * (100 / total);
      });
      // Integer rounding preserving 100
      const nonCount = clone.filter((a) => !a.countUp);
      const floors = nonCount.map((a) => Math.floor(a.percentage));
      let remainder = 100 - floors.reduce((s, v) => s + v, 0);
      const fracOrder = nonCount
        .map((a, i) => ({ i, frac: a.percentage - floors[i] }))
        .sort((a, b) => b.frac - a.frac);
      for (let j = 0; j < fracOrder.length && remainder > 0; j++) {
        floors[fracOrder[j].i]++;
        remainder--;
      }
      nonCount.forEach((a, i) => (a.percentage = floors[i]));
      return applyPlannedDurations(clone, calculateTotalSessionMinutes() * 60);
    });
  };

  const toggleLockActivity = (id) => {
    setActivities((prev) =>
      prev.map((act) =>
        act.id === id ? { ...act, isLocked: !act.isLocked } : act,
      ),
    );
  };

  const toggleCountUpActivity = (id) => {
    setActivities((prev) =>
      prev.map((act) => {
        if (act.id === id) {
          const newCountUp = !act.countUp;
          if (newCountUp) {
            // When enabling count-up: set percentage to 0, lock it, reset time
            return {
              ...act,
              countUp: newCountUp,
              percentage: 0,
              isLocked: true,
              timeRemaining: 0,
              duration: 0,
            };
          } else {
            // When disabling count-up: unlock it but keep percentage at 0 for manual adjustment
            return {
              ...act,
              countUp: newCountUp,
              isLocked: false,
            };
          }
        }
        return act;
      }),
    );
  };

  // Drag & Drop Reordering
  const [draggingActivityId, setDraggingActivityId] = useState<string | null>(
    null,
  );
  const [dragOverActivityId, setDragOverActivityId] = useState<string | null>(
    null,
  ); // NEW: track current drag target for placeholder

  // Recalibrate visual planned proportions after structural time shifts (borrow/transfer)
  const recalibratePlannedVisuals = useCallback(() => {
    setActivities((prev) => {
      // Only adjust display percentages for non-countUp activities; preserve locked flags
      const nonCount = prev.filter((a) => !a.countUp);
      const totalRemaining = nonCount.reduce(
        (s, a) =>
          s +
          Math.max(
            0,
            typeof a.timeRemaining === "number"
              ? a.timeRemaining
              : Math.round((a.duration || 0) * 60),
          ),
        0,
      );
      if (totalRemaining <= 0) return prev; // nothing to do
      return prev.map((a) => {
        if (a.countUp) return a;
        const base = Math.max(
          0,
          typeof a.timeRemaining === "number"
            ? a.timeRemaining
            : Math.round((a.duration || 0) * 60),
        );
        const pct = (base / totalRemaining) * 100;
        return { ...a, percentage: pct };
      });
    });
  }, []);
  const reorderActivities = useCallback((dragId: string, targetId: string) => {
    if (dragId === targetId) return;
    setActivities(
      (prev) => reorderSessionHierarchy(prev, dragId, targetId) as Activity[],
    );
  }, []);

  const updateActivityName = (id, name) => {
    // Allow empty string during editing, only default when saving/blur
    console.log("Updating activity name:", id, "to:", name);
    setActivities((prev) =>
      prev.map((activity) =>
        activity.id === id ? { ...activity, name: name } : activity,
      ),
    );
  };

  const updateActivityColor = (id, color) => {
    console.log("updateActivityColor called with:", { id, color, currentMode });

    // Prevent multiple simultaneous updates
    if (!id || !color) {
      console.warn("Invalid parameters for updateActivityColor:", {
        id,
        color,
      });
      return;
    }

    if (currentMode === "daily") {
      // Update daily activities
      setDailyActivities((prev) => {
        const updated = prev.map((activity) =>
          activity.id === id ? { ...activity, color } : activity,
        );
        console.log(
          "Updated daily activities with new color:",
          updated.find((a) => a.id === id),
        );
        return updated;
      });
    } else {
      // Update session activities
      setActivities((prev) => {
        const updated = prev.map((activity) =>
          activity.id === id ? { ...activity, color } : activity,
        );
        console.log(
          "Updated session activities with new color:",
          updated.find((a) => a.id === id),
        );
        return updated;
      });
    }
  };

  const startSession = (options = {}) => {
    if (isFocusRestBusy(focusRestRunRef.current)) return;
    if (Math.abs(totalPercentage - 100) < 0.1 && activities.length > 0) {
      const nowMs = Date.now();
      let startingActivities = activities;
      let startingRewardContract = sessionRewardContractRef.current;
      if (
        sessionPlanFrozen &&
        startingRewardContract &&
        startingRewardContract.status !== "active"
      ) {
        startingRewardContract = undefined;
        sessionRewardContractRef.current = undefined;
        setSessionRewardContract(undefined);
      }
      if (!sessionPlanFrozen && sessionRewardEnabled) {
        if (scheduledRewardRestSeconds(activities) > 0) {
          window.alert(
            "Unschedule bank-funded Reward Rest before enabling a Session Reward Goal.",
          );
          return;
        }
        const targetSeconds =
          Math.max(
            0,
            Number.parseInt(sessionRewardMinutesDraft || "0", 10) || 0,
          ) * 60;
        const created = createSessionRewardContract<Activity>({
          activities,
          sessionTotalSeconds: calculateTotalSessionMinutes() * 60,
          targetSeconds,
          mode: sessionRewardMode,
          createRestActivity: () => ({
            id: BANKED_REST_ACTIVITY_ID,
            name: "Reward Rest",
            color: "hsl(270, 70%, 55%)",
            percentage: 0,
            duration: 0,
            timeRemaining: 0,
            originalPlannedSeconds: 0,
            isCompleted: true,
            isLocked: true,
            countUp: false,
            priority: true,
            isRewardRest: true,
            manualOnly: true,
            tags: [],
          }),
        });
        if (!created.contract) {
          window.alert(
            "This Reward Rest goal cannot be funded by the current unstarred countdown activities. Use Fit goal or adjust the Session.",
          );
          return;
        }
        startingActivities = created.activities;
        startingRewardContract = created.contract;
        activitiesRef.current = startingActivities;
        sessionRewardContractRef.current = startingRewardContract;
        setActivities(startingActivities);
        setSessionRewardContract(startingRewardContract);
      }
      const requestedIndex = Number(options.activityIndex);
      const firstIncompleteIndex =
        Number.isInteger(requestedIndex) &&
        startingActivities[requestedIndex] &&
        !startingActivities[requestedIndex].isCompleted &&
        !startingActivities[requestedIndex].ownTimerCompleted
          ? requestedIndex
          : startingActivities.findIndex(
              (a) => !a.isCompleted && !a.ownTimerCompleted,
            );
      const newIndex = firstIncompleteIndex !== -1 ? firstIncompleteIndex : 0;
      const startingContext = sessionRecordingContext(
        startingActivities[newIndex],
      );
      ensuredSessionRecordingRef.current = `${startingContext.activityId}:${startingContext.kind}`;
      console.log("Starting session with activities:", startingActivities);
      setIsTimerActive(true);
      setIsPaused(false);
      void persistSessionTimer(
        "start",
        { context: startingContext },
        nowMs,
        options.momentum,
      ).catch((error) =>
        console.error("Failed to start persisted session timer", error),
      );
      // If fresh start, freeze plan and reset snapshots; if resuming, initialize snapshot to current elapsed
      if (!sessionPlanFrozen) {
        sessionQuickActionsRef.current = [];
        quickActionDonatedRef.current = {};
        setSessionPlanFrozen(true);
        try {
          sharedElapsedSnapshotRef.current = {};
        } catch {}
        try {
          const baseline = startingActivities.reduce(
            (sum, act) => sum + getAllocatedSeconds(act),
            0,
          );
          initialTotalAllocatedRef.current = baseline;
          console.log("Session baseline (allocated seconds):", baseline);
        } catch (e) {
          initialTotalAllocatedRef.current = 0;
        }
        // Snapshot per-activity planned seconds at start for stable reporting
        try {
          const totalSeconds = calculateTotalSessionMinutes() * 60;
          const snapshot: Record<string, number> = {};
          startingActivities.forEach((a) => {
            const rewardVisualPlan =
              startingRewardContract?.visualPlannedSecondsById[a.id];
            if (Number.isFinite(rewardVisualPlan)) {
              snapshot[a.id] = Math.max(0, rewardVisualPlan || 0);
            } else if (a.countUp) {
              snapshot[a.id] = 0;
            } else {
              const pct = Math.max(0, Number(a.percentage || 0));
              snapshot[a.id] = Math.round((pct / 100) * totalSeconds);
            }
          });
          (window as any).__plannedAtStart = snapshot;
        } catch {}
      } else {
        // Resuming: compute totals per sharedId so daily sync continues monotonic
        const byShared: Record<string, number> = {};
        startingActivities.forEach((sa) => {
          if (!sa.sharedId) return;
          const durationSec = Math.max(0, (sa.duration || 0) * 60);
          let elapsed = 0;
          if (sa.countUp) elapsed = Math.max(0, sa.timeRemaining || 0);
          else if (typeof sa.timeRemaining === "number") {
            const tr = sa.timeRemaining;
            elapsed =
              tr >= 0
                ? Math.max(0, durationSec - tr)
                : durationSec + Math.abs(tr);
          }
          byShared[sa.sharedId] =
            (byShared[sa.sharedId] || 0) + Math.max(0, Math.floor(elapsed));
        });
        sharedElapsedSnapshotRef.current = byShared;
      }
      console.log(
        "Setting current activity index to:",
        newIndex,
        "activity:",
        startingActivities[newIndex],
      );
      setCurrentActivityIndex(newIndex);
      void persistSessionRunSnapshot("running", {
        activities: startingActivities,
        currentActivityIndex: newIndex,
        sessionPlanFrozen: true,
        sessionRewardContract: startingRewardContract,
      }).catch((error) =>
        console.error("Failed to persist Session start snapshot", error),
      );
    } else {
      console.error("Cannot start session - invalid state:", {
        totalPercentage,
        activitiesLength: activities.length,
      });
    }
  };

  const pauseResumeTimer = () => {
    const nowMs = Date.now();
    if (isPaused && activities[currentActivityIndex]) {
      const context = sessionRecordingContext(activities[currentActivityIndex]);
      ensuredSessionRecordingRef.current = `${context.activityId}:${context.kind}`;
    } else {
      ensuredSessionRecordingRef.current = "";
    }
    setIsPaused((prev) => !prev);
    void persistSessionTimer(
      isPaused ? "start" : "pause",
      isPaused && activities[currentActivityIndex]
        ? { context: sessionRecordingContext(activities[currentActivityIndex]) }
        : { endReason: "paused" },
      nowMs,
    ).catch((error) => console.error("Failed to persist session pause", error));
    void persistSessionRunSnapshot(isPaused ? "running" : "paused").catch(
      (error) =>
        console.error("Failed to persist Session pause snapshot", error),
    );
  };

  const resetSession = useCallback(() => {
    const nowMs = Date.now();
    ensuredSessionRecordingRef.current = "";
    setIsTimerActive(false);
    setIsPaused(false);
    setVaultTime(0);
    setSessionPlanFrozen(false);
    initialTotalAllocatedRef.current = 0; // clear baseline on reset
    sessionQuickActionsRef.current = [];
    quickActionDonatedRef.current = {};
    const totalMins = calculateTotalSessionMinutes();
    const activeRewardContract = sessionRewardContractRef.current;
    setActivities((prev) => {
      const restored = activeRewardContract
        ? restoreSessionRewardContract(prev, activeRewardContract)
        : prev;
      const totalSeconds = totalMins * 60;
      const next = restored.map((activity) => {
        const planned = activity.countUp
          ? 0
          : Math.max(
              0,
              Math.round(
                Number(
                  activity.originalPlannedSeconds ??
                    ((activity.percentage || 0) / 100) * totalSeconds,
                ) || 0,
              ),
            );
        return {
          ...activity,
          percentage:
            totalSeconds > 0 && !activity.countUp
              ? (planned / totalSeconds) * 100
              : 0,
          duration: planned / 60,
          originalPlannedSeconds: planned,
          timeRemaining: planned,
          isCompleted: false,
          ownTimerCompleted: false,
          completedElapsedSeconds: 0,
        };
      });
      activitiesRef.current = next;
      return next;
    });
    sessionRewardContractRef.current = undefined;
    setSessionRewardContract(undefined);
    setSessionRewardEnabled(false);
    setSessionRewardMinutesDraft("");
    setSessionRewardMode("reserved");
    setCurrentActivityIndex(0);
    void persistSessionTimer("reset", { endReason: "reset" }, nowMs).catch(
      (error) =>
        console.error("Failed to reset persisted session timer", error),
    );
    void deleteSessionRun();

    // Clear session state from localStorage
    try {
      localStorage.removeItem("timeSliceSessionState");
    } catch (e) {
      console.error("Failed to clear session state from localStorage:", e);
    }
  }, [calculateTotalSessionMinutes, persistSessionTimer]);

  const switchToActivity = (index) => {
    if (
      !activities[index].isCompleted &&
      !activities[index].ownTimerCompleted
    ) {
      setCurrentActivityIndex(index);
      currentActivityIndexRef.current = index;
      const context = sessionRecordingContext(activities[index]);
      ensuredSessionRecordingRef.current = `${context.activityId}:${context.kind}`;
      if (
        timerController.getSnapshot().isController &&
        isTimerActive &&
        !isPaused
      ) {
        void switchActivitySession("session", context).catch((error) =>
          console.error("Failed to record Session activity switch", error),
        );
      }
    }
  };

  const selectRandomActivity = useCallback(() => {
    // Prefer priority/starred activities first; fall back to others
    const prioritized: number[] = [];
    const regular: number[] = [];
    activities.forEach((activity, index) => {
      if (
        !activity.isCompleted &&
        !activity.ownTimerCompleted &&
        index !== currentActivityIndex
      ) {
        (activity.priority ? prioritized : regular).push(index);
      }
    });

    const pool = prioritized.length > 0 ? prioritized : regular;
    if (pool.length > 0) {
      const randomIndex = pool[Math.floor(Math.random() * pool.length)];
      setCurrentActivityIndex(randomIndex);
      currentActivityIndexRef.current = randomIndex;
      const context = sessionRecordingContext(activities[randomIndex]);
      ensuredSessionRecordingRef.current = `${context.activityId}:${context.kind}`;
      if (
        timerController.getSnapshot().isController &&
        isTimerActive &&
        !isPaused
      ) {
        void switchActivitySession("session", context).catch((error) =>
          console.error("Failed to record random Session switch", error),
        );
      }
    }
  }, [activities, currentActivityIndex, isPaused, isTimerActive]);

  const handleCompleteActivity = (activityId: string) => {
    const completedAtMs = Date.now();
    const requestedActivity = activities.find(
      (activity) => activity.id === activityId,
    );
    if (
      requestedActivity &&
      !requestedActivity.parentActivityId &&
      activities.some(
        (activity) =>
          activity.parentActivityId === activityId && !activity.isCompleted,
      )
    ) {
      return;
    }
    const completedCurrentActivity =
      isTimerActive &&
      !isPaused &&
      activities[currentActivityIndex]?.id === activityId;
    let timeToVault = 0;
    let completedActivity: Activity | null = null;
    let updatedActivities = activities.map((act) => {
      if (act.id === activityId && !act.isCompleted) {
        // Compute actual elapsed seconds for this activity
        const plannedSec = !act.countUp
          ? Math.max(0, Math.round(Number(act.duration || 0) * 60))
          : 0;
        let elapsedSec = 0;
        if (act.countUp) {
          elapsedSec = Math.max(0, act.timeRemaining || 0);
        } else {
          const tr =
            typeof act.timeRemaining === "number"
              ? act.timeRemaining
              : plannedSec;
          // Include overtime if negative remaining
          elapsedSec =
            tr >= 0 ? Math.max(0, plannedSec - tr) : plannedSec + Math.abs(tr);
        }

        // Preserve this elapsed for rendering after completion
        const preserved = Math.round(elapsedSec);

        // While session is running, auto-collect any leftover planned time into the vault (countdown only)
        // Do not collect for count-up activities
        if (isTimerActive && !act.countUp) {
          const remaining =
            typeof act.timeRemaining === "number"
              ? Math.max(0, act.timeRemaining)
              : 0;
          if (remaining > 0) {
            timeToVault += remaining;
          }
        }

        // For completed activities:
        // - freeze timeRemaining to 0 for countdown (already consumed)
        // - for count-up, keep timeRemaining as elapsed so dynamic modes still show contribution
        // - mark isCompleted
        completedActivity = {
          ...act,
          timeRemaining: act.countUp ? preserved : 0,
          isCompleted: true,
          completedElapsedSeconds: preserved,
        };
        return completedActivity;
      }
      return act;
    });

    if (requestedActivity?.parentActivityId) {
      const parentId = requestedActivity.parentActivityId;
      const allChildrenCompleted = updatedActivities
        .filter((activity) => activity.parentActivityId === parentId)
        .every((activity) => activity.isCompleted);
      if (allChildrenCompleted) {
        updatedActivities = updatedActivities.map((activity) => {
          if (activity.id !== parentId || activity.isCompleted) return activity;
          const planned = Math.max(
            0,
            Math.round(Number(activity.duration || 0) * 60),
          );
          const remaining = Math.max(0, Number(activity.timeRemaining || 0));
          timeToVault += remaining;
          return {
            ...activity,
            isCompleted: true,
            ownTimerCompleted: true,
            timeRemaining: 0,
            completedElapsedSeconds: Math.max(0, planned - remaining),
          };
        });
      }
    }

    if (
      timeToVault > 0 &&
      isTimerActive &&
      settings.earlyCompletionPolicy !== "vault"
    ) {
      const redistribution = distributeEarlyCompletion(
        updatedActivities,
        activityId,
        timeToVault,
        settings.earlyCompletionPolicy,
        settings.earlyCompletionTargetId,
      );
      updatedActivities = redistribution.activities as Activity[];
      timeToVault = redistribution.vaultSeconds;
    }

    if (timeToVault > 0) {
      setVaultTime((prev) => prev + timeToVault);
    }

    // Reorder: move newly completed activity to end (stable order for others)
    let reordered = updatedActivities;
    if (
      completedActivity &&
      !completedActivity.parentActivityId &&
      !updatedActivities.some(
        (activity) => activity.parentActivityId === completedActivity!.id,
      )
    ) {
      const remaining = updatedActivities.filter(
        (a) => a.id !== completedActivity!.id,
      );
      reordered = [...remaining, completedActivity];
    }
    setActivities(reordered);

    if (requestedActivity?.taskOccurrenceId) {
      window.setTimeout(() => {
        void completeTaskOccurrence(
          requestedActivity.taskOccurrenceId!,
          completedAtMs,
        ).catch((error) =>
          console.error("Failed to complete shared Session task", error),
        );
      }, 100);
    }

    // Shared progress sync will be handled by useEffect

    const allCompleted = updatedActivities.every((a) => a.isCompleted);
    if (allCompleted) {
      setIsTimerActive(false);
      setSessionPlanFrozen(false);
      // Clear session state when all activities are completed
      try {
        localStorage.removeItem("timeSliceSessionState");
      } catch (e) {
        console.error("Failed to clear session state:", e);
      }
      if (
        timerController.getSnapshot().isController &&
        completedCurrentActivity
      ) {
        void transitionTimer("session", "complete", {
          nowMs: completedAtMs,
          recording: { endReason: "completed" },
        }).catch((error) =>
          console.error("Failed to record completed Session", error),
        );
      }
      return;
    }

    if (completedCurrentActivity) {
      const nextIndex = reordered.findIndex(
        (act) => !act.isCompleted && !act.ownTimerCompleted,
      );
      if (nextIndex !== -1) {
        setCurrentActivityIndex(nextIndex);
        currentActivityIndexRef.current = nextIndex;
        const nextContext = sessionRecordingContext(reordered[nextIndex]);
        ensuredSessionRecordingRef.current = `${nextContext.activityId}:${nextContext.kind}`;
        if (timerController.getSnapshot().isController) {
          void switchActivitySession(
            "session",
            nextContext,
            completedAtMs,
          ).catch((error) =>
            console.error("Failed to record next Session activity", error),
          );
        }
      }
      return;
    }

    if (reordered[currentActivityIndex].isCompleted) {
      const nextIndex = reordered.findIndex(
        (act) => !act.isCompleted && !act.ownTimerCompleted,
      );
      if (nextIndex !== -1) {
        setCurrentActivityIndex(nextIndex);
        currentActivityIndexRef.current = nextIndex;
      } else {
        setIsTimerActive(false);
        setSessionPlanFrozen(false);
        // Clear session state when no more activities
        try {
          localStorage.removeItem("timeSliceSessionState");
        } catch (e) {
          console.error("Failed to clear session state:", e);
        }
      }
    }
  };

  // Exit session without resetting progress; preserves remaining times for resume
  const exitSession = () => {
    const nowMs = Date.now();
    const activeReward = sessionRewardContractRef.current;
    if (activeReward?.status === "active") {
      const available = sessionRewardAvailableSeconds(activeReward);
      const currentFlow = flowmodoroStateRef.current;
      const hardCapSeconds = Math.max(
        0,
        Number(settings.flowmodoroRelaxationVaultMaxMinutes || 0) * 60,
      );
      const room =
        hardCapSeconds > 0
          ? Math.max(
              0,
              hardCapSeconds -
                Math.max(0, Number(currentFlow.relaxationVaultSeconds) || 0),
            )
          : available;
      const banked = Math.min(available, room);
      const discarded = Math.max(0, available - banked);
      const nextFlow = {
        ...currentFlow,
        relaxationVaultSeconds:
          Math.max(0, Number(currentFlow.relaxationVaultSeconds) || 0) +
          banked,
      };
      const finalizedContract: SessionRewardContract = {
        ...activeReward,
        status: "banked",
        bankedSeconds: activeReward.bankedSeconds + banked,
        discardedSeconds: activeReward.discardedSeconds + discarded,
      };
      const nextActivities = restoreSessionRewardContract(
        activitiesRef.current,
        activeReward,
        activeReward.mode === "reserved"
          ? sessionRewardLockedSeconds(activeReward)
          : 0,
      );
      flowmodoroStateRef.current = nextFlow;
      activitiesRef.current = nextActivities;
      sessionRewardContractRef.current = finalizedContract;
      setFlowmodoroState(nextFlow);
      setActivities(nextActivities);
      setSessionRewardContract(finalizedContract);
      setSessionRewardEnabled(false);
      setSessionRewardMinutesDraft("");
      setSessionRewardMode("reserved");
      if (discarded > 0) {
        window.setTimeout(
          () =>
            window.alert(
              `${formatTime(banked)} was banked. ${formatTime(discarded)} exceeded the Reward Bank cap and was discarded.`,
            ),
          0,
        );
      }
    }
    ensuredSessionRecordingRef.current = "";
    setSessionPlanFrozen(true);
    setIsPaused(false);
    setIsTimerActive(false);
    // Reset vault on exit so it doesn't carry to next session
    setVaultTime(0);
    void persistSessionTimer("pause", { endReason: "exited" }, nowMs).catch(
      (error) => console.error("Failed to checkpoint session", error),
    );
    void deleteSessionRun();
  };

  const handleBorrowTime = (amountInSeconds) => {
    setVaultTime((prev) => prev - amountInSeconds);
    setActivities((prev) =>
      prev.map((act) => {
        if (act.id === borrowModalState.activityId) {
          return { ...act, timeRemaining: act.timeRemaining + amountInSeconds };
        }
        return act;
      }),
    );
    setBorrowModalState({ isOpen: false, activityId: "" });
    // Re-normalize planned visuals post manual augmentation
    recalibratePlannedVisuals();
  };

  const handleDecisionStart = (choice: DecisionStart) => {
    if (isFocusRestBusy(focusRestRunRef.current)) return;
    const definition = choice.definition;
    const momentum =
      choice.reward && choice.opportunity.rewardable
        ? {
            opportunityId: choice.opportunity.id,
            activityDefinitionId: definition.id,
            source:
              currentMode === "daily"
                ? "daily"
                : currentMode === "session"
                  ? "session"
                  : "single",
            interaction: choice.interaction,
          }
        : undefined;
    const matchesDefinition = (activity, mode) => {
      if (activity.activityDefinitionId === definition.id) return true;
      const sourceKey = activity.sharedId
        ? `shared:${activity.sharedId}`
        : `${mode}:${activity.id}`;
      return definition.sourceKeys.includes(sourceKey);
    };
    if (currentMode === "session") {
      const index = activities.findIndex(
        (activity) =>
          !activity.isCompleted && matchesDefinition(activity, "session"),
      );
      if (index >= 0) {
        startSession({ activityIndex: index, momentum });
        return;
      }
    }
    if (currentMode === "daily") {
      const activity = dailyActivities.find(
        (candidate) =>
          candidate.status !== "completed" &&
          matchesDefinition(candidate, "daily"),
      );
      if (activity) {
        startDailyActivity(activity.id, momentum);
        return;
      }
    }
    setCurrentMode("single");
    setFreeFlowStartRequest({
      id: crypto.randomUUID(),
      name: definition.name,
      activityDefinitionId: definition.id,
      origin: "free-flow",
      momentum: momentum ? { ...momentum, source: "free-flow" } : undefined,
    });
  };

  const commitAllocationPreview = (preview) => {
    const current = {
      activities: activitiesRef.current,
      vaultSeconds: vaultTimeRef.current,
      sessionRevision: getSessionRevision(),
    };
    const result = confirmAllocation(preview, current);
    if (!result.committed) {
      window.alert(
        "The Session changed while this preview was open. Review the refreshed values and try again.",
      );
      return false;
    }
    let nextActivities = result.preview.activities;
    const reopenedParentIds = new Set(
      nextActivities
        .filter(
          (activity) =>
            activity.parentActivityId &&
            !activity.isCompleted &&
            Number(activity.timeRemaining || 0) > 0,
        )
        .map((activity) => activity.parentActivityId),
    );
    if (reopenedParentIds.size > 0) {
      nextActivities = nextActivities.map((activity) =>
        reopenedParentIds.has(activity.id)
          ? {
              ...activity,
              isCompleted: false,
              completedElapsedSeconds: undefined,
            }
          : activity,
      );
    }
    const nextVault = result.preview.vaultAfterSeconds;
    activitiesRef.current = nextActivities;
    setActivities(nextActivities);
    setVaultTime(nextVault);
    vaultTimeRef.current = nextVault;
    if (isTimerActive) {
      void persistSessionRunSnapshot("running", {
        activities: nextActivities,
        vaultSeconds: nextVault,
        observedAtMs: Date.now(),
      });
    }
    return true;
  };

  // Removed complex color picker system - using simple random colors like quick add works perfectly

  // Removed addFavoriteColor function - using simple random colors instead

  const handleBarDrag = useCallback(
    (e) => {
      if (isTimerActive) return;
      const bar = e.currentTarget;
      const rect = bar.getBoundingClientRect();

      let segmentIndex = -1;
      let cumulativePercentage = 0;
      for (let i = 0; i < activities.length - 1; i++) {
        cumulativePercentage += activities[i].percentage;
        const handlePosition =
          rect.left + (cumulativePercentage / 100) * rect.width;
        if (Math.abs(e.clientX - handlePosition) < 8) {
          segmentIndex = i;
          break;
        }
      }

      if (segmentIndex === -1) return;

      const leftActivity = activities[segmentIndex];
      const rightActivity = activities[segmentIndex + 1];

      if (leftActivity.isLocked && rightActivity.isLocked) {
        return;
      }

      if (sessionPlanFrozen) {
        setSessionPlanFrozen(false);
        initialTotalAllocatedRef.current = 0;
      }
      const totalSessionSeconds = calculateTotalSessionMinutes() * 60;

      const handlePointerMove = (moveEvent) => {
        moveEvent.preventDefault();

        const mousePercentage =
          ((moveEvent.clientX - rect.left) / rect.width) * 100;
        const prefixPercentage = activities
          .slice(0, segmentIndex)
          .reduce((sum, act) => sum + act.percentage, 0);

        if (!leftActivity.isLocked && !rightActivity.isLocked) {
          const newLeftPercentage = mousePercentage - prefixPercentage;
          const combinedOriginal =
            leftActivity.percentage + rightActivity.percentage;
          const newRightPercentage = combinedOriginal - newLeftPercentage;

          if (newLeftPercentage >= 0 && newRightPercentage >= 0) {
            setActivities((prev) => {
              const updated = prev.map((act) => {
                if (act.id === leftActivity.id)
                  return { ...act, percentage: newLeftPercentage };
                if (act.id === rightActivity.id)
                  return { ...act, percentage: newRightPercentage };
                return act;
              });
              return applyPlannedDurations(updated, totalSessionSeconds);
            });
          }
        } else if (!leftActivity.isLocked) {
          const newLeftPercentage = mousePercentage - prefixPercentage;
          if (newLeftPercentage >= 0) {
            updateAndScalePercentages(leftActivity.id, newLeftPercentage);
          }
        } else {
          // !rightActivity.isLocked
          const newRightPercentage =
            prefixPercentage +
            leftActivity.percentage +
            rightActivity.percentage -
            mousePercentage;
          if (newRightPercentage >= 0) {
            updateAndScalePercentages(rightActivity.id, newRightPercentage);
          }
        }
      };

      const handlePointerUp = () => {
        document.removeEventListener("pointermove", handlePointerMove);
        document.removeEventListener("pointerup", handlePointerUp);
      };

      document.addEventListener("pointermove", handlePointerMove, {
        passive: false,
      });
      document.addEventListener("pointerup", handlePointerUp);
    },
    [
      activities,
      isTimerActive,
      sessionPlanFrozen,
      calculateTotalSessionMinutes,
      applyPlannedDurations,
    ],
  );

  const getTotalRemainingTime = () => {
    // Predicted end time should be based on remaining planned work only.
    // - Ignore completed activities
    // - Ignore count-up activities (they represent elapsed, not remaining)
    // - Do NOT include vault time (banked time isn't a commitment)
    const scheduled = predictedScheduleSeconds(
      activities,
      vaultTime,
      settings.vaultPredictionMode === "independent" ? "independent" : "linked",
    );
    return (
      scheduled +
      (sessionRewardContract?.status === "active" &&
      sessionRewardContract.mode === "reserved"
        ? sessionRewardLockedSeconds(sessionRewardContract)
        : 0)
    );
  };

  const startEarnedRewardRest = () => {
    const index = activitiesRef.current.findIndex(
      (activity) =>
        activity.isRewardRest && Number(activity.timeRemaining || 0) > 0,
    );
    if (index < 0) return;
    const activity = activitiesRef.current[index];
    const nowMs = Date.now();
    const context = sessionRecordingContext(activity);
    currentActivityIndexRef.current = index;
    ensuredSessionRecordingRef.current = `${context.activityId}:${context.kind}`;
    setCurrentActivityIndex(index);
    setIsPaused(false);
    void persistSessionTimer("start", { context }, nowMs);
    void persistSessionRunSnapshot("running", {
      currentActivityIndex: index,
      observedAtMs: nowMs,
      sessionRewardContract: sessionRewardContractRef.current,
    });
  };

  const getOverallProgress = () => {
    // Prefer stable baseline captured at session start
    const liveAllocated = activities.reduce(
      (sum, act) => sum + getAllocatedSeconds(act),
      0,
    );
    let totalAllocatedSeconds =
      initialTotalAllocatedRef.current > 0
        ? initialTotalAllocatedRef.current
        : liveAllocated;
    if (!Number.isFinite(totalAllocatedSeconds) || totalAllocatedSeconds <= 0) {
      const reconstructed = activities.reduce((sum, act) => {
        if (act.countUp) return sum;
        if (
          typeof act.originalPlannedSeconds === "number" &&
          act.originalPlannedSeconds > 0
        )
          return sum + act.originalPlannedSeconds;
        if (typeof act.duration === "number" && act.duration > 0)
          return sum + Math.round(act.duration * 60);
        if (
          typeof act.completedElapsedSeconds === "number" &&
          act.completedElapsedSeconds > 0
        )
          return sum + act.completedElapsedSeconds;
        if (typeof act.timeRemaining === "number" && act.timeRemaining > 0)
          return sum + act.timeRemaining;
        return sum;
      }, 0);
      if (reconstructed > 0) {
        initialTotalAllocatedRef.current = reconstructed;
        totalAllocatedSeconds = reconstructed;
      }
    }
    if (!Number.isFinite(totalAllocatedSeconds) || totalAllocatedSeconds <= 0)
      return 0;
    // Compute elapsed as baseline minus remaining to avoid drift from changing allocations
    const totalRemaining =
      activities.reduce((sum, act) => {
        if (act.countUp) return sum; // count-up doesn't contribute to baseline
        return sum + Math.max(0, act.timeRemaining || 0);
      }, 0) +
      (sessionRewardContract?.status === "active" &&
      sessionRewardContract.mode === "reserved"
        ? sessionRewardLockedSeconds(sessionRewardContract)
        : 0);
    const totalElapsedSeconds = Math.max(
      0,
      totalAllocatedSeconds - totalRemaining,
    );
    const pct = (totalElapsedSeconds / totalAllocatedSeconds) * 100;
    return Math.max(0, Math.min(100, pct));
  };

  const getDailyOverallProgress = () => {
    if (dailyActivities.length === 0) return 0;

    const totalPlannedMinutes = dailyActivities.reduce(
      (sum, activity) => sum + activity.duration,
      0,
    );
    if (totalPlannedMinutes === 0) return 0;

    const totalSpentMinutes = dailyActivities.reduce((sum, activity) => {
      // If activity is completed, count it as fully completed regardless of actual time spent
      if (activity.status === "completed") {
        return sum + activity.duration;
      }
      // For other activities, use real time spent
      const realTimeSpent = getRealTimeSpent(activity);
      return sum + realTimeSpent;
    }, 0);

    return Math.min(100, (totalSpentMinutes / totalPlannedMinutes) * 100);
  };

  useEffect(() => {
    void listSessionReports()
      .then(setSessionHistory)
      .catch((error) => {
        console.error("Failed to load session history", error);
      });
  }, []);

  const computeSessionReport = useCallback(() => {
    const snapshot =
      plannedAtStartRef.current ||
      (typeof window !== "undefined" && (window as any).__plannedAtStart
        ? (window as any).__plannedAtStart
        : null);
    const rows = activities.map((a) => {
      const planned =
        snapshot && snapshot[a.id] != null
          ? snapshot[a.id]
          : getAllocatedSeconds(a);
      let rawActual = 0;
      let overtimeSeconds = 0;
      // Use precise tracked drain donated seconds
      const donatedMap = drainStatsRef.current.donated;
      const receivedMap = drainStatsRef.current.received;
      const drainedSeconds = donatedMap[a.id] || 0;
      const receivedOvertime = receivedMap[a.id] || 0;

      if (a.countUp) {
        rawActual = Math.max(0, a.timeRemaining || 0);
      } else if (a.isCompleted && Number.isFinite(a.completedElapsedSeconds)) {
        rawActual = Math.max(0, a.completedElapsedSeconds || 0);
      } else if (typeof a.timeRemaining === "number") {
        const tr = a.timeRemaining;
        if (tr >= 0) {
          rawActual = Math.max(0, planned - tr);
        } else {
          overtimeSeconds = Math.abs(tr);
          rawActual = planned + overtimeSeconds;
        }
      }

      // Session-funded Quick Actions are actual-only work. Their donor
      // reductions must not masquerade as focused time on the donor task.
      rawActual = Math.max(
        0,
        rawActual - (quickActionDonatedRef.current[a.id] || 0),
      );

      // Cap overtime contribution to avoid inflation from donor double-count artifacts
      const overtimeCap = planned + Math.round(planned * 0.25);
      let actual = rawActual;
      if (!a.countUp) actual = Math.min(actual, overtimeCap);
      if (overtimeSeconds > 0) {
        overtimeSeconds = Math.max(0, actual - planned); // recalc after cap
      }

      const delta = actual - planned;
      const pct = planned > 0 ? (actual / planned) * 100 : 0;
      return {
        id: a.id,
        name: a.name,
        parentActivityId: a.parentActivityId,
        color: a.color,
        planned,
        actual,
        delta,
        pct,
        overtimeSeconds,
        drainedSeconds,
        receivedOvertime,
      };
    });
    sessionQuickActionsRef.current.forEach((action) => {
      rows.push({
        id: `quick-action:${action.id}`,
        name: `⚡ ${action.name}`,
        color:
          action.actionClass === "hard"
            ? "#8b5cf6"
            : action.actionClass === "medium"
              ? "#3b82f6"
              : "#10b981",
        planned: 0,
        actual: action.actual,
        delta: action.actual,
        pct: 0,
        overtimeSeconds: action.overtimeSeconds,
        drainedSeconds: 0,
        receivedOvertime: action.fundedSeconds,
        actualOnly: true,
      });
    });
    const totals = rows.reduce(
      (acc, r) => {
        acc.planned += r.planned;
        acc.actual += r.actual;
        acc.overtime += r.overtimeSeconds;
        acc.drained += r.drainedSeconds;
        acc.received += r.receivedOvertime;
        return acc;
      },
      { planned: 0, actual: 0, overtime: 0, drained: 0, received: 0 },
    );
    const totalsDelta = totals.actual - totals.planned;
    const totalsPct =
      totals.planned > 0 ? (totals.actual / totals.planned) * 100 : 0;
    const reward = sessionRewardContract
      ? {
          mode: sessionRewardContract.mode,
          target: sessionRewardContract.targetSeconds,
          earned: sessionRewardContract.earnedSeconds,
          consumed: sessionRewardContract.consumedSeconds,
          banked: sessionRewardContract.bankedSeconds,
          discarded: sessionRewardContract.discardedSeconds,
          shortfall: Math.max(
            0,
            sessionRewardContract.targetSeconds -
              sessionRewardContract.earnedSeconds,
          ),
        }
      : undefined;
    return {
      rows,
      totals: { ...totals, delta: totalsDelta, pct: totalsPct },
      ...(reward ? { reward } : {}),
    };
  }, [activities, sessionRewardContract]);

  useEffect(() => {
    // Show session report ONLY when a session truly ends: timer was active, now stopped, and there was real session work.
    // Prevent triggers on: switching to daily view, adding/removing first/second activities, or mid-session edits.
    // We track previous timer state to detect a transition.
    staticPrevTimerStateRef = staticPrevTimerStateRef || { wasActive: false };
    const prev = staticPrevTimerStateRef.wasActive;
    staticPrevTimerStateRef.wasActive = isTimerActive;
    if (!settings.showSessionEndReport) return;
    // Only fire when we just transitioned from active -> inactive
    if (prev && !isTimerActive) {
      // Must have had at least one non-countUp activity with some allocated or elapsed time
      const hadWork = activities.some(
        (a) =>
          !a.countUp &&
          (a.isCompleted ||
            (typeof a.timeRemaining === "number" &&
              a.timeRemaining < a.duration * 60)),
      );
      if (!hadWork) return; // ignore trivial/empty sessions
      const remaining = activities.reduce(
        (s, a) => s + (a.countUp ? 0 : Math.max(0, a.timeRemaining || 0)),
        0,
      );
      const allDone = activities.every(
        (a) =>
          a.countUp ||
          a.isCompleted ||
          (typeof a.timeRemaining === "number" && a.timeRemaining <= 0),
      );
      if (allDone || remaining === 0) {
        const report = computeSessionReport();
        setLastSessionReport(report);
        setSessionReportOpen(true);
        void saveSessionReport(report)
          .then(() => listSessionReports())
          .then(setSessionHistory)
          .catch((error) => {
            console.error("Failed to save session report", error);
          });
      }
    }
  }, [
    isTimerActive,
    settings.showSessionEndReport,
    activities,
    computeSessionReport,
  ]);

  // Helper function to calculate remaining time for incomplete activities
  const getRemainingPlannedMinutes = () => {
    return dailyActivities.reduce((sum, activity) => {
      // Skip completed activities - they don't contribute to remaining time
      if (activity.status === "completed") {
        return sum;
      }

      // For active or scheduled activities, calculate remaining time
      const realTimeSpent = getRealTimeSpent(activity);
      const remainingTime = Math.max(0, activity.duration - realTimeSpent);
      return sum + remainingTime;
    }, 0);
  };

  // Ensure currentActivityIndex is valid and currentActivity exists
  const validCurrentActivityIndex = Math.max(
    0,
    Math.min(currentActivityIndex, activities.length - 1),
  );
  const currentActivity = activities[validCurrentActivityIndex] || null;
  const activeSessionRewardContract = sessionRewardContract;
  const displayActivities = activities
    .filter((activity) => activity.showOnBar !== false)
    .map((activity) => ({
      ...activity,
      ...(activeSessionRewardContract?.status === "active"
        ? (() => {
            const planned =
              activeSessionRewardContract.visualPlannedSecondsById[
                activity.id
              ];
            if (!Number.isFinite(planned)) return {};
            if (activity.isRewardRest) {
              return {
                percentage:
                  (planned /
                    Math.max(
                      1,
                      activeSessionRewardContract.sessionTotalSeconds,
                    )) *
                  100,
                duration: planned / 60,
                originalPlannedSeconds: planned,
                timeRemaining: Math.max(
                  0,
                  planned - activeSessionRewardContract.earnedSeconds,
                ),
                isCompleted: false,
                sessionRewardEarnedSeconds:
                  activeSessionRewardContract.earnedSeconds,
                sessionRewardConsumedSeconds:
                  activeSessionRewardContract.consumedSeconds,
              };
            }
            return {
              percentage:
                (planned /
                  Math.max(
                    1,
                    activeSessionRewardContract.sessionTotalSeconds,
                  )) *
                100,
              duration: planned / 60,
              originalPlannedSeconds: planned,
            };
          })()
        : {}),
      color: displayActivityColor(
        activity.color,
        settings.colorIntensity === "vivid" ? "vivid" : "standard",
      ),
    }));
  const displayCurrentActivityIndex = displayActivities.findIndex(
    (activity) => activity.id === currentActivity?.id,
  );
  const decisionCurrentSourceKeys =
    currentMode === "daily"
      ? dailyActivities
          .filter((activity) => activity.status !== "completed")
          .map((activity) =>
            activity.sharedId
              ? `shared:${activity.sharedId}`
              : `daily:${activity.id}`,
          )
      : currentMode === "session"
        ? activities
            .filter((activity) => !activity.isCompleted)
            .map((activity) =>
              activity.sharedId
                ? `shared:${activity.sharedId}`
                : `session:${activity.id}`,
            )
        : [];

  useEffect(() => {
    if (
      !controller.isController ||
      !isTimerActive ||
      isPaused ||
      flowmodoroState.isOnBreak ||
      !currentActivity
    ) {
      ensuredSessionRecordingRef.current = "";
      return;
    }
    const context = sessionRecordingContext(currentActivity);
    const key = `${context.activityId}:${context.kind}`;
    if (ensuredSessionRecordingRef.current === key) return;
    ensuredSessionRecordingRef.current = key;
    void switchActivitySession("session", context).catch((error) => {
      ensuredSessionRecordingRef.current = "";
      console.error("Failed to ensure active Session recording", error);
    });
  }, [
    currentActivity?.id,
    currentActivity?.countUp,
    currentActivity?.timeRemaining < 0,
    flowmodoroState.isOnBreak,
    isPaused,
    isTimerActive,
    controller.isController,
  ]);

  useEffect(() => {
    const active = dailyActivities.find(
      (activity) => activity.id === activeDailyActivity && activity.isActive,
    );
    if (!controller.isController || !active || flowmodoroState.isOnBreak) {
      ensuredDailyRecordingRef.current = "";
      return;
    }
    if (ensuredDailyRecordingRef.current === active.id) return;
    ensuredDailyRecordingRef.current = active.id;
    void switchActivitySession(
      `daily:${active.id}`,
      dailyRecordingContext(active),
    ).catch((error) => {
      ensuredDailyRecordingRef.current = "";
      console.error("Failed to ensure active Daily recording", error);
    });
  }, [
    activeDailyActivity,
    controller.isController,
    dailyActivities,
    flowmodoroState.isOnBreak,
  ]);

  useEffect(() => {
    const name = singleActivityState.activityName?.trim();
    if (
      !controller.isController ||
      !singleActivityState.isActive ||
      singleActivityState.isPaused ||
      flowmodoroState.isOnBreak ||
      !name
    ) {
      ensuredSingleRecordingRef.current = "";
      return;
    }
    const key = adHocActivityId(name);
    if (ensuredSingleRecordingRef.current === key) return;
    ensuredSingleRecordingRef.current = key;
    void switchActivitySession("single", singleRecordingContext(name)).catch(
      (error) => {
        ensuredSingleRecordingRef.current = "";
        console.error("Failed to ensure active Single recording", error);
      },
    );
  }, [
    flowmodoroState.isOnBreak,
    controller.isController,
    singleActivityState.activityName,
    singleActivityState.isActive,
    singleActivityState.isPaused,
  ]);

  useEffect(() => {
    if (!isTimerActive || currentActivity) return;
    const firstIncompleteIndex = activities.findIndex((a) => !a.isCompleted);
    if (firstIncompleteIndex !== -1) {
      setCurrentActivityIndex(firstIncompleteIndex);
      currentActivityIndexRef.current = firstIncompleteIndex;
    } else if (activities.length > 0) {
      setCurrentActivityIndex(0);
      currentActivityIndexRef.current = 0;
    } else {
      setIsTimerActive(false);
    }
  }, [activities, currentActivity, isTimerActive]);

  // Recovery is scheduled above rather than mutating React state in render.
  if (isTimerActive && !currentActivity) {
    return <div className="text-center text-red-500">Loading...</div>;
  }

  const activityProgress =
    currentActivity?.duration > 0
      ? ((currentActivity.duration * 60 -
          Math.max(0, currentActivity.timeRemaining)) /
          (currentActivity.duration * 60)) *
        100
      : 0;
  const rewardBank = rewardBankHoldings(
    flowmodoroState.relaxationVaultSeconds,
    sessionRewardContract?.status === "active"
      ? activities.filter((activity) => !activity.isRewardRest)
      : activities,
  );
  const rewardBankGoalSeconds = Math.max(
    0,
    (settings.flowmodoroBankGoalMinutes || 0) * 60,
  );
  const rewardBankGoalReached =
    rewardBankGoalSeconds > 0 &&
    rewardBank.totalSeconds >= rewardBankGoalSeconds;
  const rewardBankDisplayMode = settings.flowmodoroBankDisplayMode || "split";
  const sessionRewardDraftSeconds =
    Math.max(
      0,
      Number.parseInt(sessionRewardMinutesDraft || "0", 10) || 0,
    ) * 60;
  const sessionRewardDraftFeasibility = sessionRewardFeasibility(
    activities.filter((activity) => !activity.isRewardRest),
    totalSessionMinutes * 60,
    sessionRewardDraftSeconds,
  );
  const sessionValidationBlockers = [
    ...(activities.length === 0 ? ["Add at least one activity"] : []),
    ...(Math.abs(totalPercentage - 100) > 0.1
      ? [`Allocation total is ${Math.round(totalPercentage)}%`]
      : []),
    ...(sessionRewardEnabled && !sessionRewardDraftFeasibility.feasible
      ? ["Reward Rest goal needs more eligible work"]
      : []),
    ...(sessionRewardEnabled && rewardBank.scheduledSeconds > 0
      ? ["Unschedule existing Reward Rest before starting a goal"]
      : []),
  ];
  const sessionIsReady = sessionValidationBlockers.length === 0;

  const mainContent =
    currentPage === "manage-activities" ? (
      <TagSectionBoundary
        resetKey="activity-management"
        onReset={() => setCurrentPage("timer")}
      >
        <ActivityManagementPage
          activityTemplates={activityTemplates}
          setActivityTemplates={setActivityTemplates}
          activities={activities}
          setActivities={setActivities}
          onBackToTimer={() => setCurrentPage("timer")}
          onAddToSession={handleAddToCurrentSession}
          onAddToDaily={handleAddToDaily}
          onAddToBoth={handleAddToBoth}
          customCategories={customCategories}
          setCustomCategories={setCustomCategories}
          customTags={customTags}
          setCustomTags={setCustomTags}
          settings={settings}
          rpgTags={rpgTags}
        />
      </TagSectionBoundary>
    ) : currentPage === "spider" ? (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6">
        <div className="flex items-center justify-between mb-4">
          <CardTitle className="text-2xl font-bold">RPG Balance</CardTitle>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCurrentPage("timer")}
            >
              Back
            </Button>
          </div>
        </div>
        {(() => {
          const rpgBalance = getRPGBalance();
          // Determine which tags to show on the chart
          const usedTagIds = new Set<string>([
            ...activities.flatMap((a) => a.tags || []),
            ...dailyActivities.flatMap((a) => a.tags || []),
            ...activityTemplates.flatMap((t) => t.tags || []),
          ]);
          const customTagNames = new Set(
            (customTags || []).map((t) => t.toLowerCase()),
          );
          const hasAnyRelevantTags = rpgBalance.current.length > 0;
          // Filter by used tags if any; else fall back to tags that exist in Manage Activities
          const statsToUse =
            usedTagIds.size > 0
              ? rpgBalance.current.filter((s) =>
                  rpgTags.find(
                    (rt) => rt.name === s.tagName && usedTagIds.has(rt.id),
                  ),
                )
              : rpgBalance.current.filter((s) =>
                  customTagNames.has(s.tagName.toLowerCase()),
                );
          const suggestedToUse =
            usedTagIds.size > 0
              ? rpgBalance.suggested.filter((s) =>
                  rpgTags.find(
                    (rt) => rt.name === s.tagName && usedTagIds.has(rt.id),
                  ),
                )
              : rpgBalance.suggested.filter((s) =>
                  customTagNames.has(s.tagName.toLowerCase()),
                );
          if (!hasAnyRelevantTags) {
            return (
              <div className="text-sm text-gray-600 bg-gray-50 p-4 rounded-md">
                No tags yet. Create tags in Manage Activities or add some to
                activities to see the chart.
              </div>
            );
          }
          const finalStats = statsToUse.length
            ? statsToUse
            : rpgBalance.current;
          const finalSuggested = suggestedToUse.length
            ? suggestedToUse
            : rpgBalance.suggested;
          return (
            <RPGStatsChart
              stats={finalStats}
              suggestedStats={finalSuggested}
              activities={activities}
              dailyActivities={dailyActivities}
              rpgTags={rpgTags}
              size={800}
            />
          );
        })()}
      </div>
    ) : isTimerActive && !quickActionInProgress ? (
      <div className="ts-active-session mx-auto max-w-5xl" data-focus-view={sessionFocusView}>
        <Card className="ts-active-session-card">
          <CardHeader className="ts-active-header pb-3">
            <div className="ts-active-action-zone flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-lg sm:text-xl">
                TimeSlice Timer
              </CardTitle>
              <div className="grid w-full grid-cols-3 gap-1 sm:w-auto sm:flex sm:space-x-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setInsightsOpen(true)}
                  className="h-7 min-w-0 px-1 text-[11px] sm:h-8 sm:px-2 sm:text-xs"
                >
                  Insights
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={pauseResumeTimer}
                  className="ts-timer-primary h-7 w-16 sm:h-8 sm:w-20 text-xs"
                >
                  <Icon
                    name={isPaused ? "play" : "pause"}
                    className="h-3 w-3 mr-1"
                  />
                  {isPaused ? "Resume" : "Pause"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={resetSession}
                  className="h-7 w-14 sm:h-8 sm:w-16 text-xs"
                >
                  <Icon name="rotateCcw" className="h-3 w-3 mr-1" />
                  Reset
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={exitSession}
                  className="h-7 w-14 sm:h-8 sm:w-16 text-xs"
                  title="Exit (preserve progress)"
                >
                  <Icon name="square" className="h-3 w-3 mr-1" />
                  Exit
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={selectRandomActivity}
                  disabled={
                    activities.filter((a) => !a.isCompleted).length <= 1
                  }
                  className="h-7 w-16 sm:h-8 sm:w-20 text-xs"
                >
                  <Icon name="dice" className="h-3 w-3 mr-1" />
                  Random
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={openQuickAction}
                  disabled={focusRestBusy}
                  className="h-7 min-w-0 border-amber-300 px-1 text-[11px] text-amber-800 sm:h-8 sm:px-2 sm:text-xs"
                >
                  ⚡ Quick
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="ts-active-content space-y-3 pt-0">
            <div className="ts-focus-tools flex flex-wrap gap-2">
              <button type="button" className="ts-tool-button" aria-pressed={sessionFocusView} onClick={() => setSessionFocusView(value => !value)}>{sessionFocusView ? "Show all activities" : "Focused timer view"}</button>
              <InterruptionCapture returnTo={currentActivity?.name || "your Session"} />
            </div>
            {settings.showMainProgress &&
              (settings.progressView === "circular" ? (
                <CircularProgress
                  activities={displayActivities}
                  style={settings.progressBarStyle}
                  totalProgress={getOverallProgress()}
                  activityProgress={activityProgress}
                  activityColor={
                    currentActivity
                      ? displayActivityColor(
                          currentActivity.color,
                          settings.colorIntensity === "vivid"
                            ? "vivid"
                            : "standard",
                        )
                      : undefined
                  }
                  totalSessionMinutes={totalSessionMinutes}
                  currentActivityIndex={displayCurrentActivityIndex}
                  showAllocationRing={settings.showCircularAllocation}
                  flowmodoroOverlaySeconds={
                    settings.flowmodoroEnabled &&
                    sessionRewardContract?.status !== "active" &&
                    settings.flowmodoroMode === "drain" &&
                    flowmodoroState.availableRestTime > 0
                      ? flowmodoroState.availableRestTime
                      : 0
                  }
                  flowmodoroOverlayColor={"#8b5cf6"}
                  settings={settings}
                />
              ) : (
                <VisualProgress
                  activities={displayActivities}
                  style={settings.progressBarStyle}
                  overallProgress={getOverallProgress()}
                  currentActivityColor={
                    currentActivity
                      ? displayActivityColor(
                          currentActivity.color,
                          settings.colorIntensity === "vivid"
                            ? "vivid"
                            : "standard",
                        )
                      : undefined
                  }
                  totalSessionMinutes={totalSessionMinutes}
                  currentActivityIndex={displayCurrentActivityIndex}
                  showDrainOverlay={settings.showDrainOverlay}
                  flowmodoroOverlaySeconds={
                    settings.flowmodoroEnabled &&
                    sessionRewardContract?.status !== "active" &&
                    settings.flowmodoroMode === "drain" &&
                    flowmodoroState.availableRestTime > 0
                      ? flowmodoroState.availableRestTime
                      : 0
                  }
                  flowmodoroOverlayColor={"#8b5cf6"}
                  className="mb-2"
                />
              ))}
            <div className="ts-active-current text-center space-y-2">
              <div className="flex items-center justify-center space-x-2">
                <div
                  className="w-4 h-4 sm:w-5 sm:h-5 rounded-full"
                  style={{
                    backgroundColor: currentActivity
                      ? displayActivityColor(
                          currentActivity.color,
                          settings.colorIntensity === "vivid"
                            ? "vivid"
                            : "standard",
                        )
                      : undefined,
                  }}
                />
                <h2 className="text-xl sm:text-2xl font-bold">
                  {currentActivity?.name}
                </h2>
              </div>
              {settings.showActivityTimer && (
                <div
                  aria-label="Current activity time"
                  className="text-4xl sm:text-5xl font-mono font-bold text-slate-800"
                >
                  {currentActivity?.isCompleted
                    ? "COMPLETED"
                    : formatTime(currentActivity?.timeRemaining || 0)}
                </div>
              )}
              {isPaused && (
                <Badge
                  variant="secondary"
                  className="text-sm sm:text-base px-3 py-1"
                >
                  PAUSED
                </Badge>
              )}
            </div>
            <div className="ts-active-metrics grid grid-cols-1 gap-2 text-center md:grid-cols-3">
              <div className="space-y-0.5">
                <div className="text-xs text-gray-600">Time Vault</div>
                <div className="text-lg font-semibold text-green-600">
                  {formatTime(vaultTime)}
                </div>
                {vaultTime > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-1 h-6 text-xs px-2"
                    onClick={() =>
                      setBorrowModalState({
                        isOpen: true,
                        activityId: currentActivity?.id || "",
                      })
                    }
                    title="Borrow time from vault"
                  >
                    <Icon name="arrowUpDown" className="h-3 w-3 mr-1" />
                    Borrow
                  </Button>
                )}
              </div>
              {settings.showEndTime && (
                <div className="space-y-0.5">
                  <div className="text-xs text-gray-600">Predicted End</div>
                  <div className="text-lg font-semibold">
                    {getPredictedEndTime()}
                  </div>
                </div>
              )}
            </div>
            <Separator />

            {/* Flowmodoro Rest Timer - hide when pseudo "Flow Reserve" row is active in drain mode and not currently on break */}
            {sessionRewardContract?.status === "active" ? (
              <div
                className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-800"
                role="status"
              >
                Quick Reserve is paused for this Session. Earn and manually
                select Reward Rest below.
              </div>
            ) : !(
                settings.flowmodoroEnabled &&
                settings.flowmodoroShowAsActivity &&
                settings.flowmodoroMode === "drain" &&
                (settings.flowmodoroQuickReserveMinutes || 0) > 0 &&
                !flowmodoroState.isOnBreak
              ) ? (
              <FlowmodoroActivity
                flowState={flowmodoroState}
                scheduledRewardRest={rewardBank.scheduledSeconds}
                settings={settings}
                onTakeBreak={takeFlowmodoroBreak}
                onSkipBreak={skipFlowmodoroBreak}
                onReset={resetFlowmodoroState}
                isTimerActive={isTimerActive}
                formatTime={formatTime}
              />
            ) : null}

            {sessionRewardContract?.status === "active" &&
              sessionRewardAvailableSeconds(sessionRewardContract) > 0 &&
              !activities.some(
                (activity) =>
                  !activity.isRewardRest &&
                  !activity.countUp &&
                  !activity.isCompleted &&
                  !activity.ownTimerCompleted &&
                  Number(activity.timeRemaining || 0) > 0,
              ) && (
                <div className="rounded-xl border border-violet-300 bg-violet-50 p-3">
                  <strong className="text-sm text-violet-950">
                    Focus work is finished
                  </strong>
                  <p className="mt-1 text-xs text-violet-800">
                    {formatTime(
                      sessionRewardAvailableSeconds(sessionRewardContract),
                    )}{" "}
                    of earned Reward Rest remains. Use it now or move it to the
                    global Reward Bank and finish.
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      className="min-h-11 bg-violet-600 hover:bg-violet-700"
                      onClick={startEarnedRewardRest}
                    >
                      Use Reward Rest
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 border-violet-300 bg-white"
                      onClick={exitSession}
                    >
                      Bank &amp; finish
                    </Button>
                  </div>
                </div>
              )}

            <div className="ts-active-activities space-y-2">
              <h3 className="ts-activity-list-heading font-semibold text-sm">
                Activities
              </h3>
              <div className="space-y-1">
                {settings.flowmodoroEnabled &&
                  sessionRewardContract?.status !== "active" &&
                  settings.flowmodoroShowAsActivity &&
                  settings.flowmodoroMode === "drain" &&
                  (() => {
                    const capSec = Math.max(
                      0,
                      (settings.flowmodoroQuickReserveMinutes || 0) * 60,
                    );
                    if (capSec <= 0) return null;
                    // When on break, show remaining break time vs cap; else show earned (available) vs cap
                    const rawEarned = Math.min(
                      capSec,
                      flowmodoroState.availableRestTime || 0,
                    );
                    const onBreak =
                      flowmodoroState.isOnBreak &&
                      (flowmodoroState.breakTimeRemaining || 0) > 0;
                    const breakRemaining = onBreak
                      ? flowmodoroState.breakTimeRemaining
                      : 0;
                    const displaySeconds = onBreak ? breakRemaining : rawEarned;
                    const pct =
                      capSec > 0 ? (displaySeconds / capSec) * 100 : 0;
                    return (
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          if (
                            flowmodoroState.availableRestTime > 0 &&
                            !flowmodoroState.isOnBreak
                          ) {
                            // Auto start a break using all earned time (existing handler)
                            takeFlowmodoroBreak(
                              flowmodoroState.availableRestTime,
                            );
                          } else {
                            // Open settings panel (scroll or toggle) – simplest: scroll to Flowmodoro section if present
                            const el = document.querySelector(
                              "#flowmodoro-settings",
                            );
                            if (el) el.scrollIntoView({ behavior: "smooth" });
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            event.currentTarget.click();
                          }
                        }}
                        title={
                          flowmodoroState.isOnBreak
                            ? "Break in progress – click settings to adjust"
                            : flowmodoroState.availableRestTime > 0
                              ? "Click to start break with earned Flow time"
                              : rewardBank.totalSeconds > 0
                                ? `Reward Bank ${formatTime(
                                    rewardBank.totalSeconds,
                                  )} total; ${formatTime(rewardBank.availableSeconds)} available to spend.`
                                : "No Flow time yet – click to adjust settings"
                        }
                        className="relative overflow-hidden flex items-center justify-between w-full text-left p-2 rounded-lg border bg-purple-50 border-purple-200 hover:bg-purple-100 focus:outline-none focus:ring-2 focus:ring-purple-400 transition-colors"
                      >
                        <div
                          className="absolute inset-0 bg-purple-400/20"
                          style={{ width: pct + "%" }}
                        />
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 z-10">
                          <div
                            className="w-3 h-3 rounded-full"
                            style={{ backgroundColor: "#8b5cf6" }}
                          />
                          <span className="font-semibold text-sm text-purple-800">
                            {onBreak ? "Flow Break" : "Flow Reserve"}
                          </span>
                          <span className="text-xs font-medium text-purple-700">
                            {Math.floor(displaySeconds / 60)}m /{" "}
                            {Math.floor(capSec / 60)}m
                          </span>
                          {!onBreak && (
                            <span className="text-[10px] font-medium text-violet-700">
                              {rewardBankDisplayMode === "available"
                                ? `Bank ${formatTime(rewardBank.availableSeconds)} available`
                                : rewardBankDisplayMode === "mirrored"
                                  ? `Bank ${formatTime(rewardBank.totalSeconds)} total`
                                  : `Bank ${formatTime(rewardBank.totalSeconds)} · ${formatTime(rewardBank.availableSeconds)} available / ${formatTime(rewardBank.scheduledSeconds)} scheduled`}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center space-x-2 z-10">
                          <span className="text-[10px] text-purple-700">
                            {Math.round(pct)}%
                          </span>
                          {!onBreak && rawEarned > 0 && (
                            <button
                              type="button"
                              className="text-[10px] px-2 py-0.5 rounded bg-purple-200 hover:bg-purple-300 text-purple-800 font-medium"
                              onClick={(e) => {
                                e.stopPropagation();
                                resetFlowmodoroState();
                              }}
                              title="Reset Flow Reserve to 0"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                {activities
                  .map((activity, index) => ({ activity, index }))
                  .filter(({ activity }) => {
                    if (!settings.enableTimeWindowFiltering) return true;
                    const tpl = getTemplateById(activity.templateId);
                    const s = activity.startTime ?? tpl?.startTime;
                    const e = activity.endTime ?? tpl?.endTime;
                    return isWithinWindow(s, e);
                  })
                  .map(({ activity, index }) => {
                    const unfinishedChildren = activities.filter(
                      (candidate) =>
                        candidate.parentActivityId === activity.id &&
                        !candidate.isCompleted,
                    );
                    const activityProgress =
                      activity.isRewardRest &&
                      sessionRewardContract?.status === "active"
                        ? (sessionRewardContract.earnedSeconds /
                            Math.max(1, sessionRewardContract.targetSeconds)) *
                          100
                        : activity.duration > 0
                        ? ((activity.duration * 60 -
                            Math.max(0, activity.timeRemaining)) /
                            (activity.duration * 60)) *
                          100
                        : 0;
                    const displayProgress =
                      settings.activityProgressType === "fill"
                        ? activityProgress
                        : 100 - activityProgress;
                    const anyOvertime = activities.some(
                      (a) => (a.timeRemaining ?? 0) < 0,
                    );
                    const isNonCurrentWhileOvertime =
                      anyOvertime && index !== currentActivityIndex;
                    // Compute numeric time spent for completed items to show in the switcher
                    const spentForCompleted = (() => {
                      if (!activity.isCompleted) return 0;
                      if (Number.isFinite(activity.completedElapsedSeconds))
                        return Math.max(
                          0,
                          activity.completedElapsedSeconds || 0,
                        );
                      if (activity.countUp)
                        return Math.max(0, activity.timeRemaining || 0);
                      const plannedSec = Math.max(
                        0,
                        Math.round(Number(activity.duration || 0) * 60),
                      );
                      const tr =
                        typeof activity.timeRemaining === "number"
                          ? (activity.timeRemaining as number)
                          : 0;
                      const elapsed =
                        tr >= 0
                          ? Math.max(0, plannedSec - tr)
                          : plannedSec + Math.abs(tr);
                      return Math.max(0, Math.round(elapsed));
                    })();
                    const percentOnly =
                      settings.showActivityPercentOnlyDuringRun &&
                      isTimerActive &&
                      !isPaused;
                    const isSessionGoalRest =
                      activity.isRewardRest &&
                      sessionRewardContract?.status === "active";
                    const isVisuallyInactive =
                      !isSessionGoalRest &&
                      (activity.isCompleted ||
                        Number(activity.timeRemaining || 0) === 0);
                    return (
                      <div
                        key={activity.id}
                        draggable
                        onDragStart={(e) => {
                          setDraggingActivityId(activity.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragOver={(e) => {
                          if (
                            draggingActivityId &&
                            draggingActivityId !== activity.id
                          ) {
                            e.preventDefault();
                            setDragOverActivityId(activity.id);
                            e.dataTransfer.dropEffect = "move";
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (draggingActivityId) {
                            reorderActivities(draggingActivityId, activity.id);
                          }
                          setDraggingActivityId(null);
                          setDragOverActivityId(null);
                        }}
                        onDragEnd={() => {
                          setDraggingActivityId(null);
                          setDragOverActivityId(null);
                        }}
                        className={`ts-active-activity-row relative overflow-hidden flex items-center justify-between p-2 rounded-lg border transition-colors ${index === currentActivityIndex && !activity.isCompleted ? "bg-blue-50 border-blue-200" : "hover:bg-gray-50"}
                      ${activity.isCompleted ? "bg-slate-50 text-gray-500 cursor-not-allowed" : "cursor-pointer"} ${activity.priority ? "ring-1 ring-amber-300" : ""}
                      ${isVisuallyInactive ? "opacity-40 saturate-[.35]" : "opacity-100"}
                      ${draggingActivityId === activity.id ? "opacity-40" : ""}
                      ${activity.parentActivityId ? "ml-5 border-l-4" : ""}
                      ${dragOverActivityId === activity.id && draggingActivityId ? "ring-2 ring-blue-300" : ""}`}
                        data-testid={`session-activity-${activity.id}`}
                        data-parent-activity-id={activity.parentActivityId}
                        data-allocation-source="authoritative-session-state"
                        onClick={() =>
                          !activity.isCompleted && switchToActivity(index)
                        }
                      >
                        {settings.showDragPlaceholders &&
                          dragOverActivityId === activity.id &&
                          draggingActivityId &&
                          draggingActivityId !== activity.id && (
                            <div className="absolute -top-1 left-0 right-0 h-1 bg-blue-400 rounded-full" />
                          )}
                        {settings.showActivityProgress && !percentOnly && (
                          <div
                            className="absolute top-0 left-0 h-full"
                            style={{
                              // Always show actual drain level here to reflect real progress per activity
                              width: `${activity.isCompleted ? 100 : displayProgress}%`,
                              backgroundColor: displayActivityColor(
                                activity.color,
                                settings.colorIntensity === "vivid"
                                  ? "vivid"
                                  : "standard",
                              ),
                              opacity: isVisuallyInactive
                                ? 0.08
                                : index === currentActivityIndex
                                  ? 0.25
                                  : 0.18,
                              transition:
                                "width 0.5s linear, opacity 0.25s linear",
                            }}
                          />
                        )}
                        <div className="flex items-center space-x-2 z-10">
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded text-slate-600 focus:ring-slate-500"
                            aria-label={`Complete ${activity.name}`}
                            checked={activity.isCompleted}
                            disabled={
                              activity.isRewardRest ||
                              activity.isCompleted ||
                              unfinishedChildren.length > 0
                            }
                            title={
                              unfinishedChildren.length > 0
                                ? "Complete the remaining sub-activities first"
                                : undefined
                            }
                            onChange={() => handleCompleteActivity(activity.id)}
                          />
                          <div
                            className="w-3 h-3 rounded-full"
                            style={{
                              backgroundColor: displayActivityColor(
                                activity.color,
                                settings.colorIntensity === "vivid"
                                  ? "vivid"
                                  : "standard",
                              ),
                            }}
                          />
                          <span
                            className={`font-semibold text-sm ${activity.priority ? "text-amber-700" : ""}`}
                          >
                            {activity.name}
                          </span>
                          {isSessionGoalRest && (
                            <span className="text-[10px] font-medium text-violet-700">
                              {formatTime(
                                sessionRewardAvailableSeconds(
                                  sessionRewardContract,
                                ),
                              )}{" "}
                              available /{" "}
                              {formatTime(sessionRewardContract.targetSeconds)}{" "}
                              goal ·{" "}
                              {formatTime(
                                sessionRewardLockedSeconds(
                                  sessionRewardContract,
                                ),
                              )}{" "}
                              locked ·{" "}
                              {formatTime(
                                sessionRewardContract.consumedSeconds,
                              )}{" "}
                              used
                            </span>
                          )}
                          {activity.ownTimerCompleted &&
                            !activity.isCompleted && (
                              <span className="text-[10px] font-medium text-slate-500">
                                own timer done · {unfinishedChildren.length}{" "}
                                left
                              </span>
                            )}
                          {percentOnly && settings.showActivityProgress && (
                            <span className="text-[10px] font-mono px-1 py-0.5 rounded bg-slate-200 text-slate-700">
                              {Math.round(displayProgress)}%
                            </span>
                          )}
                        </div>
                        <div
                          className="flex items-center space-x-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setActivities((prev) =>
                                prev.map((a) =>
                                  a.id === activity.id
                                    ? { ...a, priority: !a.priority }
                                    : a,
                                ),
                              );
                            }}
                            title={
                              activity.priority
                                ? "Unmark priority"
                                : "Mark as priority"
                            }
                            className={`z-20 relative h-6 px-1 ${activity.priority ? "text-amber-600" : "text-slate-500"}`}
                          >
                            <span className="text-xs">★</span>
                          </Button>
                          <ActivityTagButton
                            activityName={activity.name}
                            assignedTags={activity.tags}
                            tags={canonicalTags}
                            onClick={() =>
                              setTagPickerTarget({
                                mode: "session",
                                activityId: activity.id,
                              })
                            }
                          />
                          {!activity.parentActivityId &&
                            !activity.countUp &&
                            !activity.isRewardRest && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="z-20 h-7 min-w-7 px-1 text-[10px] font-semibold text-indigo-700"
                                title="Add sub-activity"
                                aria-label={`Add sub-activity to ${activity.name}`}
                                onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  setSubActivityDialog({
                                    isOpen: true,
                                    parentId: activity.id,
                                    childId: "",
                                    requestedSeconds: 0,
                                  });
                                }}
                              >
                                + Sub
                              </Button>
                            )}
                          {activity.parentActivityId && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="z-20 h-7 min-w-7 px-1 text-[10px] font-semibold text-indigo-700"
                              title="Add time to sub-activity"
                              onClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                setSubActivityDialog({
                                  isOpen: true,
                                  parentId: activity.parentActivityId!,
                                  childId: activity.id,
                                  requestedSeconds: 0,
                                });
                              }}
                            >
                              + Time
                            </Button>
                          )}
                          {settings.showActivityTime && !percentOnly && (
                            <span className="text-xs font-mono z-10">
                              {activity.isCompleted
                                ? formatTime(spentForCompleted)
                                : formatTime(activity.timeRemaining)}
                            </span>
                          )}
                          {isVisuallyInactive && !activity.countUp && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                setExtraTimeFunding({
                                  isOpen: true,
                                  targetActivityId: activity.id,
                                  requestedSeconds: 5 * 60,
                                  source:
                                    settings.preferredExtraTimeSource ||
                                    (settings.redistributionUseVaultFirst
                                      ? "vault"
                                      : "otherActivities"),
                                  remember: false,
                                });
                              }}
                              title="Give time and reactivate"
                              aria-label={`Give time to ${activity.name}`}
                              className="z-20 h-7 px-2 text-[10px] font-semibold text-indigo-700"
                            >
                              + Time
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setSiphonModalState({
                                isOpen: true,
                                sourceActivityId: activity.id,
                                targetActivityId: "vault",
                                targetIsVault: true,
                              });
                            }}
                            disabled={
                              activity.countUp || activity.timeRemaining <= 0
                            }
                            title="Transfer time to vault"
                            className="bg-blue-100 hover:bg-blue-200 z-20 relative h-6 w-6 p-0"
                          >
                            <Icon name="arrowUpDown" className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
              </div>
              <Button
                variant="outline"
                onClick={() => addActivity()}
                className="w-full mt-1 bg-blue-50 border-blue-200 hover:bg-blue-100 h-8 text-sm"
              >
                <Icon name="plus" className="h-3 w-3 mr-2" />
                Add Activity
              </Button>
              <TagSectionBoundary
                resetKey={`session-ratios:${settings.tagRatioMetric}:${settings.tagMatchMode}:${settings.tagChartView}`}
                onReset={() => setSessionTagSelection([])}
              >
                <TagRatioPanel
                  mode="session"
                  activities={sessionTagRatioActivities}
                  tags={canonicalTagWheelTags}
                  selectedTagIds={sessionTagSelection}
                  onSelectionChange={setSessionTagSelection}
                  metric={settings.tagRatioMetric}
                  matchMode={settings.tagMatchMode}
                  view={settings.tagChartView}
                  onMetricChange={(tagRatioMetric) =>
                    setSettings((current) => ({
                      ...current,
                      tagRatioMetric,
                      ...(tagRatioMetric === "plan" ||
                      tagRatioMetric === "actual"
                        ? { dailyTagWheelMetric: tagRatioMetric }
                        : {}),
                    }))
                  }
                  onMatchModeChange={(tagMatchMode) =>
                    setSettings((current) => ({ ...current, tagMatchMode }))
                  }
                  onViewChange={(tagChartView) =>
                    setSettings((current) => ({ ...current, tagChartView }))
                  }
                  rpgLevels={sessionTagRpg.levels}
                  historyError={sessionTagRpg.error}
                  rpgMinutesPerLevel={settings.tagRpgMinutesPerLevel}
                  onRpgMinutesPerLevelChange={(tagRpgMinutesPerLevel) =>
                    setSettings((current) => ({
                      ...current,
                      tagRpgMinutesPerLevel,
                    }))
                  }
                />
              </TagSectionBoundary>
            </div>
          </CardContent>
        </Card>
      </div>
    ) : (
      <WorkspaceFrame className="max-w-6xl">
        {sessionReportOpen && lastSessionReport && (
          <SessionReportModal
            report={lastSessionReport}
            history={sessionHistory}
            onSelectHistory={(report) => setLastSessionReport(report)}
            view={settings.sessionReportView === "tasks" ? "tasks" : "summary"}
            onViewChange={(view) =>
              setSettings((previous) => ({
                ...previous,
                sessionReportView: view,
              }))
            }
            onClose={() => setSessionReportOpen(false)}
          />
        )}
        {activityHistoryOpen && (
          <ActivityHistoryModal
            onClose={() => setActivityHistoryOpen(false)}
            readOnly={!controller.isController}
          />
        )}
        <Card
          className={`ts-app-shell overflow-hidden ${showSettings ? "ts-app-shell-settings" : ""}`}
        >
          <CardHeader className="ts-shell-header">
            <div className="flex flex-col items-start gap-3 xl:flex-row xl:items-center xl:justify-between">
              <CardTitle className="text-2xl sm:text-3xl font-bold">
                TimeSlice
              </CardTitle>
              <div className="ts-utility-row flex w-full flex-wrap items-center gap-2 xl:w-auto">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setTasksHubOpen(true)}
                  aria-label="Manage Activities and Tasks"
                  className="flex-1 sm:flex-none h-9 text-sm"
                >
                  <Icon name="settings" className="h-4 w-4 mr-2" />
                  Tasks
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setActivityHistoryOpen(true)}
                  className="flex-1 sm:flex-none h-9 text-sm"
                >
                  History
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setInsightsOpen(true)}
                  className="flex-1 sm:flex-none h-9 text-sm"
                >
                  Insights
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setDecisionCheckpoint({
                      open: true,
                      reason: "manual",
                      sourceKey: "idle",
                      foregroundBackgroundMs: 0,
                    })
                  }
                  disabled={focusRestBusy}
                  className="flex-1 sm:flex-none h-9 text-sm"
                >
                  Choose next
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={openQuickAction}
                  className="flex-1 border-amber-300 text-amber-800 sm:flex-none h-9 text-sm hover:bg-amber-50"
                  aria-label="Start a Quick Action"
                  disabled={focusRestBusy}
                >
                  ⚡ Quick action
                </Button>
                {/* Spider Chart button removed */}
                {/* RPG Stats button removed */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowSettings((previous) => !previous)}
                  className="flex-1 sm:flex-none h-9 text-sm"
                >
                  <Icon name="settings" className="h-4 w-4 mr-2" />
                  Settings
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className={`ts-shell-content space-y-6 p-3 sm:p-5 lg:p-6 ${currentMode === "session" && !showSettings ? "ts-session-plan" : ""}`}>
            {showSettings && (
              <Card className="ts-settings-workspace bg-gray-50">
                <CardHeader>
                  <CardTitle className="text-lg">Timer Settings</CardTitle>
                  <SettingsJumpLinks />
                </CardHeader>
                <CardContent className="ts-settings-content space-y-3">
                  {focusRestBusy && <p role="note" className="text-sm text-slate-600">Finish or reset Focus &amp; Rest before editing shared settings.</p>}
                  <fieldset disabled={focusRestBusy} className="contents">
                  <WorkspaceBackupControls active={focusRestBusy || isTimerActive || freeFlowActive || singleActivityState.isActive || flowmodoroState.isOnBreak || dailyActivities.some(activity => activity.isActive)} />
                  <div className="rounded-lg border border-blue-100 bg-blue-50 p-3">
                    <Label htmlFor="vault-prediction-mode">
                      Time Vault and Predicted End
                    </Label>
                    <select
                      id="vault-prediction-mode"
                      value={settings.vaultPredictionMode || "linked"}
                      onChange={(event) =>
                        setSettings((previous) => ({
                          ...previous,
                          vaultPredictionMode: event.target.value,
                        }))
                      }
                      className="mt-2 min-h-11 w-full rounded-lg border border-blue-200 bg-white px-3 text-sm"
                    >
                      <option value="linked">
                        Linked · task allocation controls the end
                      </option>
                      <option value="independent">
                        Independent · preserve task + Vault schedule
                        (recommended)
                      </option>
                    </select>
                    <p className="mt-2 text-xs text-slate-600">
                      Independent keeps Predicted End stable when time moves
                      between a task and the Vault. It never rewrites
                      allocations or history.
                    </p>
                  </div>
                  <div className="rounded-lg border border-violet-100 bg-violet-50 p-3">
                    <Label htmlFor="color-intensity">Color intensity</Label>
                    <select
                      id="color-intensity"
                      value={settings.colorIntensity || "standard"}
                      onChange={(event) =>
                        setSettings((previous) => ({
                          ...previous,
                          colorIntensity: event.target.value,
                        }))
                      }
                      className="mt-2 min-h-11 w-full rounded-lg border border-violet-200 bg-white px-3 text-sm"
                    >
                      <option value="standard">Standard</option>
                      <option value="vivid">Vivid</option>
                    </select>
                    <p className="mt-2 text-xs text-slate-600">
                      Vivid adjusts display saturation only. Stored activity
                      colors are unchanged.
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <Label>Decision checkpoint</Label>
                    <p className="mt-1 text-xs text-slate-600">
                      The manual Choose next action is always available while
                      idle.
                    </p>
                    <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={Boolean(settings.promptAfterActivity)}
                        onChange={(event) =>
                          setSettings((previous) => ({
                            ...previous,
                            promptAfterActivity: event.target.checked,
                          }))
                        }
                      />
                      Prompt after an activity stops
                    </label>
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={Boolean(settings.promptWhenReturningIdle)}
                        onChange={(event) =>
                          setSettings((previous) => ({
                            ...previous,
                            promptWhenReturningIdle: event.target.checked,
                          }))
                        }
                      />
                      Prompt when returning idle after 15 minutes
                    </label>
                  </div>
                  {navigator.storage?.persist && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-100 bg-indigo-50 p-3">
                      <div>
                        <Label>Keep TimeSlice data on this device</Label>
                        <p className="mt-1 text-xs text-slate-600">
                          Requests protected IndexedDB storage for installed PWA
                          use.
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void requestPersistentStorage()}
                      >
                        {storagePersistent === true
                          ? "Storage protected"
                          : "Protect storage"}
                      </Button>
                    </div>
                  )}
                  <div className="space-y-2">
                    <Label>Overtime Behavior</Label>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={
                          settings.overtimeType === "none"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            overtimeType: "none",
                          }))
                        }
                      >
                        Off
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          settings.overtimeType === "postpone"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            overtimeType: "postpone",
                          }))
                        }
                      >
                        Postpone
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          settings.overtimeType === "drain"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            overtimeType: "drain",
                          }))
                        }
                      >
                        Drain
                      </Button>
                    </div>
                    {settings.overtimeType === "drain" && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                        <div className="mb-1 text-xs font-medium text-slate-600">
                          Drain donors
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            size="sm"
                            variant={
                              settings.overtimeDrainStrategy === "proportional"
                                ? "default"
                                : "outline"
                            }
                            onClick={() =>
                              setSettings((current) => ({
                                ...current,
                                overtimeDrainStrategy: "proportional",
                              }))
                            }
                          >
                            All proportionally
                          </Button>
                          <Button
                            size="sm"
                            variant={
                              settings.overtimeDrainStrategy === "next"
                                ? "default"
                                : "outline"
                            }
                            onClick={() =>
                              setSettings((current) => ({
                                ...current,
                                overtimeDrainStrategy: "next",
                              }))
                            }
                          >
                            Next in order
                          </Button>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          Starred activities are always protected. Lock only
                          affects manual allocation editing.
                        </p>
                      </div>
                    )}
                  </div>
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                    <div>
                      <Label htmlFor="early-completion-policy">
                        Early completion
                      </Label>
                      <p className="mt-1 text-xs text-slate-500">
                        Choose where unused countdown time goes when a task is
                        marked complete.
                      </p>
                    </div>
                    <select
                      id="early-completion-policy"
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-sm"
                      value={settings.earlyCompletionPolicy}
                      onChange={(event) =>
                        setSettings((prev) => ({
                          ...prev,
                          earlyCompletionPolicy: event.target.value,
                          earlyCompletionTargetId:
                            event.target.value === "target"
                              ? prev.earlyCompletionTargetId
                              : "",
                        }))
                      }
                    >
                      <option value="vault">Send unused time to vault</option>
                      <option value="target">
                        Add it to one task (keep session end)
                      </option>
                      <option value="distribute">
                        Distribute it across remaining tasks (keep session end)
                      </option>
                    </select>
                    {settings.earlyCompletionPolicy === "target" && (
                      <select
                        className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-sm"
                        value={settings.earlyCompletionTargetId}
                        onChange={(event) =>
                          setSettings((prev) => ({
                            ...prev,
                            earlyCompletionTargetId: event.target.value,
                          }))
                        }
                      >
                        <option value="">Choose a target task</option>
                        {activities
                          .filter(
                            (activity) =>
                              !activity.isCompleted && !activity.countUp,
                          )
                          .map((activity) => (
                            <option key={activity.id} value={activity.id}>
                              {activity.name}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
                  <Separator />
                  <div className="space-y-2">
                    <Label>Progress View</Label>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={
                          settings.progressView === "linear"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            progressView: "linear",
                          }))
                        }
                      >
                        Linear
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          settings.progressView === "circular"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            progressView: "circular",
                          }))
                        }
                      >
                        Circular
                      </Button>
                    </div>
                  </div>
                  {settings.progressView === "linear" && (
                    <div className="flex items-center justify-between">
                      <Label htmlFor="show-circular-allocation">
                        Show circular allocation ring
                      </Label>
                      <Switch
                        id="show-circular-allocation"
                        checked={settings.showCircularAllocation}
                        onCheckedChange={(checked) =>
                          setSettings((prev) => ({
                            ...prev,
                            showCircularAllocation: checked,
                          }))
                        }
                      />
                    </div>
                  )}
                  {settings.progressView === "linear" && (
                    <div className="flex items-center justify-between">
                      <Label htmlFor="show-drain-overlay">
                        Show drain overlay bar
                      </Label>
                      <Switch
                        id="show-drain-overlay"
                        checked={settings.showDrainOverlay}
                        onCheckedChange={(checked) =>
                          setSettings((prev) => ({
                            ...prev,
                            showDrainOverlay: checked,
                          }))
                        }
                      />
                    </div>
                  )}
                  <div className="space-y-2">
                    <Label>Progress Bar Style</Label>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-600">Aggregate:</span>
                      <select
                        className="border rounded px-2 py-1 text-xs"
                        value={settings.progressAggregationMode}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            progressAggregationMode: e.target.value as any,
                          }))
                        }
                      >
                        <option value="activity">By Activity</option>
                        <option value="tag">By Tag</option>
                        {/* Future: <option value="category">By Category</option> */}
                      </select>
                      <label className="flex items-center gap-1 text-xs ml-2">
                        <input
                          type="checkbox"
                          checked={settings.showActivityPercentOnlyDuringRun}
                          onChange={(e) =>
                            setSettings((prev) => ({
                              ...prev,
                              showActivityPercentOnlyDuringRun:
                                e.target.checked,
                            }))
                          }
                        />
                        % only while running
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={
                          settings.progressBarStyle === "default"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            progressBarStyle: "default",
                          }))
                        }
                      >
                        Default
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          settings.progressBarStyle === "dynamicColor"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            progressBarStyle: "dynamicColor",
                          }))
                        }
                      >
                        Dynamic
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          settings.progressBarStyle === "segmented"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            progressBarStyle: "segmented",
                          }))
                        }
                      >
                        Segmented
                      </Button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="show-allocation-percentage">
                      Show allocation %
                    </Label>
                    <Switch
                      id="show-allocation-percentage"
                      checked={settings.showAllocationPercentage}
                      onCheckedChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          showAllocationPercentage: checked,
                        }))
                      }
                    />
                  </div>
                  <Separator />
                  <div className="flex items-center justify-between">
                    <Label htmlFor="show-progress">
                      Show main progress bar
                    </Label>
                    <Switch
                      id="show-progress"
                      checked={settings.showMainProgress}
                      onCheckedChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          showMainProgress: checked,
                        }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="show-overall">
                      Show overall remaining time
                    </Label>
                    <Switch
                      id="show-overall"
                      checked={settings.showOverallTime}
                      onCheckedChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          showOverallTime: checked,
                        }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="show-end">Show predicted end time</Label>
                    <Switch
                      id="show-end"
                      checked={settings.showEndTime}
                      onCheckedChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          showEndTime: checked,
                        }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="show-dual-end">
                      Show Active/Session end
                    </Label>
                    <Switch
                      id="show-dual-end"
                      checked={settings.showDualEndTime}
                      onCheckedChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          showDualEndTime: checked,
                        }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="show-session-report">
                      Show end-of-session report
                    </Label>
                    <Switch
                      id="show-session-report"
                      checked={settings.showSessionEndReport}
                      onCheckedChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          showSessionEndReport: checked,
                        }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="show-activity-timer">
                      Show activity timer display
                    </Label>
                    <Switch
                      id="show-activity-timer"
                      checked={settings.showActivityTimer}
                      onCheckedChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          showActivityTimer: checked,
                        }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="show-activity-progress">
                      Show individual activity progress
                    </Label>
                    <Switch
                      id="show-activity-progress"
                      checked={settings.showActivityProgress}
                      onCheckedChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          showActivityProgress: checked,
                        }))
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Show Activity Time</Label>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={settings.showActivityTime}
                        onCheckedChange={(checked) =>
                          setSettings((s) => ({
                            ...s,
                            showActivityTime: checked,
                          }))
                        }
                        id="show-activity-time-toggle"
                      />
                      <span className="text-sm">
                        Show time remaining for each activity
                      </span>
                    </div>
                  </div>
                  {settings.showActivityProgress && (
                    <div className="flex items-center justify-between pl-4">
                      <Label>Progress bar style</Label>
                      <div className="flex items-center gap-4">
                        <Button
                          size="sm"
                          variant={
                            settings.activityProgressType === "fill"
                              ? "default"
                              : "outline"
                          }
                          onClick={() =>
                            setSettings((prev) => ({
                              ...prev,
                              activityProgressType: "fill",
                            }))
                          }
                        >
                          Fill Up
                        </Button>
                        <Button
                          size="sm"
                          variant={
                            settings.activityProgressType === "drain"
                              ? "default"
                              : "outline"
                          }
                          onClick={() =>
                            setSettings((prev) => ({
                              ...prev,
                              activityProgressType: "drain",
                            }))
                          }
                        >
                          Drain Down
                        </Button>
                      </div>
                    </div>
                  )}
                  {/* Tag Chips Settings */}
                  <div className="flex items-center justify-between">
                    <Label htmlFor="show-tag-chips">Show tag chips</Label>
                    <Switch
                      id="show-tag-chips"
                      checked={settings.showTagChips}
                      onCheckedChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          showTagChips: checked,
                        }))
                      }
                    />
                  </div>
                  {settings.showTagChips && (
                    <div className="flex items-center justify-between pl-4">
                      <Label htmlFor="compact-tag-chips">
                        Compact tag chips
                      </Label>
                      <Switch
                        id="compact-tag-chips"
                        checked={settings.compactTagChips}
                        onCheckedChange={(checked) =>
                          setSettings((prev) => ({
                            ...prev,
                            compactTagChips: checked,
                          }))
                        }
                      />
                    </div>
                  )}
                  <Separator />
                  <div className="space-y-3 rounded-lg border border-violet-200 bg-violet-50/50 p-3">
                    <div>
                      <Label className="font-semibold text-violet-900">
                        Free Flow rewards
                      </Label>
                      <p className="text-xs text-slate-600">
                        Class suggestions use active time; you always confirm
                        Quick, Medium, or Hard.
                      </p>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        ["time", "Time"],
                        ["hybrid", "Hybrid"],
                        ["completion", "Completion"],
                      ].map(([value, label]) => (
                        <Button
                          key={value}
                          size="sm"
                          variant={
                            settings.freeFlowRewardMode === value
                              ? "default"
                              : "outline"
                          }
                          onClick={() =>
                            setSettings((previous) => ({
                              ...previous,
                              freeFlowRewardMode: value,
                            }))
                          }
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1 text-sm">
                        <span>Quick up to</span>
                        <div className="flex items-center gap-1">
                          <Input
                            type="number"
                            min="1"
                            max="120"
                            value={settings.freeFlowQuickThresholdMinutes}
                            onChange={(event) => {
                              const quick = Math.max(
                                1,
                                Math.min(120, Number(event.target.value) || 2),
                              );
                              setSettings((previous) => ({
                                ...previous,
                                freeFlowQuickThresholdMinutes: quick,
                                freeFlowMediumThresholdMinutes: Math.max(
                                  quick + 1,
                                  previous.freeFlowMediumThresholdMinutes || 10,
                                ),
                              }));
                            }}
                          />
                          <span className="text-xs">min</span>
                        </div>
                      </label>
                      <label className="space-y-1 text-sm">
                        <span>Medium up to</span>
                        <div className="flex items-center gap-1">
                          <Input
                            type="number"
                            min={settings.freeFlowQuickThresholdMinutes + 1}
                            max="480"
                            value={settings.freeFlowMediumThresholdMinutes}
                            onChange={(event) =>
                              setSettings((previous) => ({
                                ...previous,
                                freeFlowMediumThresholdMinutes: Math.max(
                                  (previous.freeFlowQuickThresholdMinutes ||
                                    2) + 1,
                                  Math.min(
                                    480,
                                    Number(event.target.value) || 10,
                                  ),
                                ),
                              }))
                            }
                          />
                          <span className="text-xs">min</span>
                        </div>
                      </label>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Hybrid adds 15/30/60 seconds plus a gentle capped streak
                      bonus to the normal work-time reward.
                    </p>
                  </div>
                  <Separator />
                  {/* Flowmodoro Enhancements */}
                  <div className="space-y-2">
                    <Label className="font-semibold">Flowmodoro</Label>
                    <div className="flex items-center justify-between">
                      <span className="text-sm">Off-screen catch-up</span>
                      <Switch
                        checked={settings.flowmodoroAutoCatchup}
                        onCheckedChange={(checked) =>
                          setSettings((p) => ({
                            ...p,
                            flowmodoroAutoCatchup: checked,
                          }))
                        }
                      />
                    </div>
                    <p className="text-xs text-slate-500 pl-1">
                      Automatically earn missed rest time when you return after
                      the timer was running in the background.
                    </p>
                    <div className="flex items-center justify-between pl-4">
                      <span className="text-sm">
                        Smooth large catch-up awards
                      </span>
                      <Switch
                        checked={settings.flowmodoroSmoothCatchup}
                        disabled={!settings.flowmodoroAutoCatchup}
                        onCheckedChange={(checked) =>
                          setSettings((p) => ({
                            ...p,
                            flowmodoroSmoothCatchup: checked,
                          }))
                        }
                      />
                    </div>
                    <p className="text-xs text-slate-500 pl-5">
                      When enabled, big catch-up deposits trickle in over
                      several ticks instead of hitting the reserve all at once.
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setFlowmodoroState((prev) => ({
                            ...prev,
                            availableRestTime: 0,
                            availableRestMinutes: 0,
                            accumulatedFractionalTime: 0,
                            pendingCatchup: 0,
                          }))
                        }
                      >
                        Reset Reserve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setFlowmodoroState((prev) => ({
                            availableRestTime: 0,
                            totalEarnedToday: 0,
                            cycleCount: 0,
                            isOnBreak: false,
                            breakTimeRemaining: 0,
                            initialBreakDuration: 0,
                            lastResetDate: new Date().toDateString(),
                            accumulatedFractionalTime: 0,
                          }))
                        }
                      >
                        Full Flow Reset
                      </Button>
                    </div>
                  </div>
                  <Separator />
                  {/* Segment Visualization */}
                  <div className="space-y-2">
                    <Label className="font-semibold">
                      Segment Visualization
                    </Label>
                    <div className="flex items-center justify-between">
                      <span className="text-sm">Highlight current segment</span>
                      <div className="flex gap-1">
                        {["pulse", "bracket", "none"].map((opt) => (
                          <Button
                            key={opt}
                            size="sm"
                            variant={
                              settings.segmentHighlightStyle === opt
                                ? "default"
                                : "outline"
                            }
                            onClick={() =>
                              setSettings((p) => ({
                                ...p,
                                segmentHighlightStyle: opt,
                              }))
                            }
                          >
                            {opt}
                          </Button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm">Completed segment stripes</span>
                      <Switch
                        checked={settings.segmentShowCompletedStripes}
                        onCheckedChange={(checked) =>
                          setSettings((p) => ({
                            ...p,
                            segmentShowCompletedStripes: checked,
                          }))
                        }
                      />
                    </div>
                  </div>
                  <Separator />
                  <div className="flex items-center justify-between">
                    <Label htmlFor="drag-placeholders">
                      Show drag placeholders
                    </Label>
                    <Switch
                      id="drag-placeholders"
                      checked={settings.showDragPlaceholders}
                      onCheckedChange={(checked) =>
                        setSettings((p) => ({
                          ...p,
                          showDragPlaceholders: checked,
                        }))
                      }
                    />
                  </div>
                  <Separator />
                  <div className="space-y-2">
                    <Label>Mobile Zoom Level</Label>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={
                          settings.mobileZoomLevel === "compact"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            mobileZoomLevel: "compact",
                          }))
                        }
                      >
                        Compact
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          settings.mobileZoomLevel === "normal"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            mobileZoomLevel: "normal",
                          }))
                        }
                      >
                        Normal
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          settings.mobileZoomLevel === "large"
                            ? "default"
                            : "outline"
                        }
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            mobileZoomLevel: "large",
                          }))
                        }
                      >
                        Large
                      </Button>
                    </div>
                    <p className="text-xs text-gray-500">
                      Adjust interface size for better mobile experience
                    </p>
                  </div>
                  <Separator />
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label className="text-base font-semibold text-purple-700">
                          Flowmodoro Rest Timer
                        </Label>
                        <p className="text-sm text-gray-600">
                          Automatically earn rest time while working
                        </p>
                      </div>
                      <Switch
                        id="flowmodoro-enabled"
                        checked={settings.flowmodoroEnabled}
                        onCheckedChange={(checked) =>
                          setSettings((prev) => ({
                            ...prev,
                            flowmodoroEnabled: checked,
                          }))
                        }
                      />
                    </div>

                    {settings.flowmodoroEnabled && (
                      <div className="pl-4 space-y-3 border-l-2 border-purple-200">
                        <div className="grid grid-cols-1 gap-4">
                          <div className="space-y-1">
                            <Label>Work:Rest Ratio</Label>
                            <div className="flex items-center space-x-2">
                              <Input
                                type="number"
                                min="1"
                                max="60"
                                value={settings.flowmodoroRatio}
                                onChange={(e) => {
                                  const value = e.target.value;
                                  if (value === "") {
                                    setSettings((prev) => ({
                                      ...prev,
                                      flowmodoroRatio: 5,
                                    }));
                                  } else {
                                    setSettings((prev) => ({
                                      ...prev,
                                      flowmodoroRatio: Math.max(
                                        1,
                                        Math.min(60, Number(value) || 5),
                                      ),
                                    }));
                                  }
                                }}
                                onBlur={(e) => {
                                  const value = Number(e.target.value) || 5;
                                  setSettings((prev) => ({
                                    ...prev,
                                    flowmodoroRatio: Math.max(
                                      1,
                                      Math.min(60, value),
                                    ),
                                  }));
                                }}
                                className="w-16"
                              />
                              <span className="text-sm text-gray-600">
                                :1 (work:rest)
                              </span>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <Label>Max Progress Time</Label>
                            <div className="flex items-center space-x-2">
                              <Input
                                type="number"
                                min="10"
                                max="120"
                                value={settings.flowmodoroMaxProgressMinutes}
                                onChange={(e) => {
                                  const value = e.target.value;
                                  if (value === "") {
                                    setSettings((prev) => ({
                                      ...prev,
                                      flowmodoroMaxProgressMinutes: 30,
                                    }));
                                  } else {
                                    setSettings((prev) => ({
                                      ...prev,
                                      flowmodoroMaxProgressMinutes: Math.max(
                                        10,
                                        Math.min(120, Number(value) || 30),
                                      ),
                                    }));
                                  }
                                }}
                                onBlur={(e) => {
                                  const value = Number(e.target.value) || 30;
                                  setSettings((prev) => ({
                                    ...prev,
                                    flowmodoroMaxProgressMinutes: Math.max(
                                      10,
                                      Math.min(120, value),
                                    ),
                                  }));
                                }}
                                className="w-16"
                              />
                              <span className="text-sm text-gray-600">
                                minutes (time for progress bar to reach 100%)
                              </span>
                            </div>
                            <p className="text-xs text-gray-500 mt-1">
                              Controls when dynamic scaling transitions from
                              configured ratio to 1:1. Longer tasks benefit from
                              higher values.
                            </p>
                          </div>

                          <div className="flex items-center justify-between">
                            <Label>Show Progress Bar</Label>
                            <Switch
                              id="flowmodoro-show-progress"
                              checked={settings.flowmodoroShowProgress}
                              onCheckedChange={(checked) =>
                                setSettings((prev) => ({
                                  ...prev,
                                  flowmodoroShowProgress: checked,
                                }))
                              }
                            />
                          </div>

                          {settings.flowmodoroShowProgress && (
                            <div className="space-y-2">
                              <Label>Progress Bar Style</Label>
                              <div className="flex items-center gap-2">
                                <Button
                                  size="sm"
                                  variant={
                                    settings.flowmodoroProgressType === "fill"
                                      ? "default"
                                      : "outline"
                                  }
                                  onClick={() =>
                                    setSettings((prev) => ({
                                      ...prev,
                                      flowmodoroProgressType: "fill",
                                    }))
                                  }
                                >
                                  Fill Up
                                </Button>
                                <Button
                                  size="sm"
                                  variant={
                                    settings.flowmodoroProgressType === "drain"
                                      ? "default"
                                      : "outline"
                                  }
                                  onClick={() =>
                                    setSettings((prev) => ({
                                      ...prev,
                                      flowmodoroProgressType: "drain",
                                    }))
                                  }
                                >
                                  Drain Down
                                </Button>
                              </div>
                            </div>
                          )}

                          <div className="space-y-2">
                            <Label>Flowmodoro Mode</Label>
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                variant={
                                  settings.flowmodoroMode === "drain"
                                    ? "default"
                                    : "outline"
                                }
                                onClick={() =>
                                  setSettings((prev) => ({
                                    ...prev,
                                    flowmodoroMode: "drain",
                                  }))
                                }
                              >
                                In-session drain
                              </Button>
                              <Button
                                size="sm"
                                variant={
                                  settings.flowmodoroMode === "postpone"
                                    ? "default"
                                    : "outline"
                                }
                                onClick={() =>
                                  setSettings((prev) => ({
                                    ...prev,
                                    flowmodoroMode: "postpone",
                                  }))
                                }
                              >
                                Postpone during break
                              </Button>
                            </div>
                            <p className="text-xs text-gray-500">
                              Drain: activities keep counting down during
                              breaks. Postpone: pause draining while on a break.
                            </p>
                          </div>

                          <div className="space-y-3 pt-2">
                            <Label className="font-medium">
                              Pseudo Activity Segment
                            </Label>
                            <div className="flex items-center justify-between">
                              <div className="pr-4">
                                <p className="text-sm text-gray-700">
                                  Show Flowmodoro as its own segment
                                </p>
                                <p className="text-xs text-gray-500">
                                  Appears only in drain mode; reserves visual
                                  capacity.
                                </p>
                              </div>
                              <Switch
                                id="flowmodoro-show-as-activity"
                                checked={settings.flowmodoroShowAsActivity}
                                onCheckedChange={(checked) =>
                                  setSettings((p) => ({
                                    ...p,
                                    flowmodoroShowAsActivity: checked,
                                  }))
                                }
                              />
                            </div>
                            {settings.flowmodoroShowAsActivity && (
                              <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-1">
                                  <Label className="text-sm">
                                    Quick Break Capacity
                                  </Label>
                                  <div className="flex items-center gap-2">
                                    <Input
                                      type="number"
                                      min={1}
                                      max={240}
                                      value={
                                        settings.flowmodoroSessionActivityMinutes
                                      }
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw === "") {
                                          setSettings((p) => ({
                                            ...p,
                                            flowmodoroSessionActivityMinutes: 10,
                                          }));
                                        } else {
                                          const v = Math.max(
                                            1,
                                            Math.min(240, Number(raw) || 10),
                                          );
                                          setSettings((p) => ({
                                            ...p,
                                            flowmodoroSessionActivityMinutes: v,
                                          }));
                                        }
                                      }}
                                      onBlur={(e) => {
                                        const v = Math.max(
                                          1,
                                          Math.min(
                                            240,
                                            Number(e.target.value) || 10,
                                          ),
                                        );
                                        setSettings((p) => ({
                                          ...p,
                                          flowmodoroSessionActivityMinutes: v,
                                        }));
                                      }}
                                      className="w-24"
                                    />
                                    <span className="text-xs text-gray-500">
                                      capacity
                                    </span>
                                  </div>
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-sm">
                                    Segment Icon
                                  </Label>
                                  <div className="flex items-center gap-2">
                                    <Input
                                      type="text"
                                      maxLength={3}
                                      value={settings.flowmodoroIcon}
                                      onChange={(e) =>
                                        setSettings((p) => ({
                                          ...p,
                                          flowmodoroIcon:
                                            e.target.value || "🌟",
                                        }))
                                      }
                                      className="w-20 text-center"
                                    />
                                    <div className="flex flex-wrap gap-1">
                                      {[
                                        "🌟",
                                        "🔆",
                                        "💠",
                                        "🌀",
                                        "⚡",
                                        "🧠",
                                        "☕",
                                      ].map((ic) => (
                                        <button
                                          key={ic}
                                          type="button"
                                          onClick={() =>
                                            setSettings((p) => ({
                                              ...p,
                                              flowmodoroIcon: ic,
                                            }))
                                          }
                                          className={`h-7 w-7 rounded-md flex items-center justify-center border text-base hover:bg-purple-50 ${settings.flowmodoroIcon === ic ? "bg-purple-100 border-purple-400" : "border-gray-200"}`}
                                          title={ic}
                                        >
                                          {ic}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                  <p className="text-xs text-gray-500">
                                    Pick an emoji / symbol (1–2 chars).
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>

                          <Separator />

                          <div className="space-y-3">
                            <div>
                              <Label className="font-medium text-violet-800">
                                Reward Bank
                              </Label>
                              <p className="text-xs text-gray-500 mt-1">
                                Reward earned above Quick Reserve capacity is
                                banked here. Available and scheduled Reward Rest
                                are one shared holding and never change
                                Predicted End.
                              </p>
                            </div>
                            <label className="flex items-start gap-3 rounded-md border border-violet-200 bg-violet-50 p-3">
                              <input
                                type="checkbox"
                                className="mt-0.5 h-4 w-4"
                                checked={Boolean(
                                  settings.flowmodoroAutoScheduleBankedRest,
                                )}
                                onChange={(event) =>
                                  setSettings((previous) => ({
                                    ...previous,
                                    flowmodoroAutoScheduleBankedRest:
                                      event.target.checked,
                                  }))
                                }
                              />
                              <span>
                                <span className="block text-sm font-medium text-violet-900">
                                  Auto-fill Session Reward Rest
                                </span>
                                <span className="mt-1 block text-xs text-violet-700">
                                  During Session setup, fill Reward Rest from
                                  available Bank time up to its goal and
                                  proportionally reduce non-starred countdown
                                  tasks. The Session end stays unchanged.
                                </span>
                              </span>
                            </label>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div className="space-y-1">
                                <Label
                                  htmlFor="flow-quick-cap"
                                  className="text-sm"
                                >
                                  Quick Reserve capacity
                                </Label>
                                <div className="flex items-center gap-2">
                                  <Input
                                    id="flow-quick-cap"
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    max={1440}
                                    value={
                                      settings.flowmodoroQuickReserveMinutes
                                    }
                                    onChange={(event) =>
                                      setSettings((previous) => ({
                                        ...previous,
                                        flowmodoroQuickReserveMinutes: Math.max(
                                          0,
                                          Math.min(
                                            1440,
                                            Number(event.target.value) || 0,
                                          ),
                                        ),
                                      }))
                                    }
                                    className="w-24"
                                  />
                                  <span className="text-xs text-gray-500">
                                    minutes
                                  </span>
                                </div>
                              </div>
                              <div className="space-y-1">
                                <Label
                                  htmlFor="flow-bank-goal"
                                  className="text-sm"
                                >
                                  Reward Bank goal
                                </Label>
                                <div className="flex items-center gap-2">
                                  <Input
                                    id="flow-bank-goal"
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    max={10080}
                                    value={settings.flowmodoroBankGoalMinutes}
                                    onChange={(event) =>
                                      setSettings((previous) => ({
                                        ...previous,
                                        flowmodoroBankGoalMinutes: Math.max(
                                          0,
                                          Math.min(
                                            10080,
                                            Number(event.target.value) || 0,
                                          ),
                                        ),
                                      }))
                                    }
                                    className="w-24"
                                  />
                                  <span className="text-xs text-gray-500">
                                    minutes (0 = disabled)
                                  </span>
                                </div>
                              </div>
                              <div className="space-y-1">
                                <Label
                                  htmlFor="flow-vault-max"
                                  className="text-sm"
                                >
                                  Bank hard maximum
                                </Label>
                                <div className="flex items-center gap-2">
                                  <Input
                                    id="flow-vault-max"
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    max={10080}
                                    value={
                                      settings.flowmodoroRelaxationVaultMaxMinutes
                                    }
                                    onChange={(event) =>
                                      setSettings((previous) => ({
                                        ...previous,
                                        flowmodoroRelaxationVaultMaxMinutes:
                                          Math.max(
                                            0,
                                            Math.min(
                                              10080,
                                              Number(event.target.value) || 0,
                                            ),
                                          ),
                                      }))
                                    }
                                    className="w-24"
                                  />
                                  <span className="text-xs text-gray-500">
                                    minutes (0 = unlimited)
                                  </span>
                                </div>
                              </div>
                              <div className="space-y-1">
                                <Label
                                  htmlFor="flow-vault-expiry"
                                  className="text-sm"
                                >
                                  Vault expiry
                                </Label>
                                <select
                                  id="flow-vault-expiry"
                                  value={
                                    settings.flowmodoroRelaxationVaultExpiry
                                  }
                                  onChange={(event) =>
                                    setSettings((previous) => ({
                                      ...previous,
                                      flowmodoroRelaxationVaultExpiry:
                                        event.target.value,
                                    }))
                                  }
                                  className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm"
                                >
                                  <option value="never">Never</option>
                                  <option value="daily">Daily</option>
                                  <option value="weekly">Weekly</option>
                                  <option value="monthly">Monthly</option>
                                </select>
                              </div>
                            </div>
                            <div className="space-y-2">
                              <Label className="text-sm">Bank display</Label>
                              <div className="grid grid-cols-3 gap-2">
                                {(
                                  [
                                    ["split", "Total + split"],
                                    ["available", "Available"],
                                    ["mirrored", "Mirrored total"],
                                  ] as const
                                ).map(([value, label]) => (
                                  <Button
                                    key={value}
                                    size="sm"
                                    variant={
                                      settings.flowmodoroBankDisplayMode ===
                                      value
                                        ? "default"
                                        : "outline"
                                    }
                                    className="h-11 px-2 text-xs"
                                    onClick={() =>
                                      setSettings((previous) => ({
                                        ...previous,
                                        flowmodoroBankDisplayMode: value,
                                      }))
                                    }
                                  >
                                    {label}
                                  </Button>
                                ))}
                              </div>
                            </div>
                            <div className="space-y-2">
                              <Label className="text-sm">
                                During a Vault Rest
                              </Label>
                              <div className="grid grid-cols-2 gap-2">
                                <Button
                                  size="sm"
                                  variant={
                                    settings.flowmodoroRelaxationVaultMode ===
                                    "drain"
                                      ? "default"
                                      : "outline"
                                  }
                                  onClick={() =>
                                    setSettings((previous) => ({
                                      ...previous,
                                      flowmodoroRelaxationVaultMode: "drain",
                                    }))
                                  }
                                >
                                  Continue activities
                                </Button>
                                <Button
                                  size="sm"
                                  variant={
                                    settings.flowmodoroRelaxationVaultMode ===
                                    "postpone"
                                      ? "default"
                                      : "outline"
                                  }
                                  onClick={() =>
                                    setSettings((previous) => ({
                                      ...previous,
                                      flowmodoroRelaxationVaultMode: "postpone",
                                    }))
                                  }
                                >
                                  Postpone activities
                                </Button>
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-3 rounded-md bg-violet-50 p-2">
                              <span className="text-sm text-violet-800">
                                Bank total:{" "}
                                <strong>
                                  {formatTime(rewardBank.totalSeconds)}
                                </strong>
                              </span>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={rewardBank.totalSeconds <= 0}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      "Reset the Reward Bank and remove scheduled Reward Rest? Remaining Session time will be restored to activities. Quick Reserve is not affected.",
                                    )
                                  )
                                    resetRelaxationVault();
                                }}
                                className="text-red-600"
                              >
                                Reset Bank
                              </Button>
                            </div>
                          </div>

                          <Separator />

                          <div className="space-y-2">
                            <Label>Daily Reset Times</Label>
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <Label className="text-xs">Start Time</Label>
                                <Input
                                  type="time"
                                  value={settings.flowmodoroResetStartTime}
                                  onChange={(e) =>
                                    setSettings((prev) => ({
                                      ...prev,
                                      flowmodoroResetStartTime: e.target.value,
                                    }))
                                  }
                                  className="text-sm"
                                />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">End Time</Label>
                                <Input
                                  type="time"
                                  value={settings.flowmodoroResetEndTime}
                                  onChange={(e) =>
                                    setSettings((prev) => ({
                                      ...prev,
                                      flowmodoroResetEndTime: e.target.value,
                                    }))
                                  }
                                  className="text-sm"
                                />
                              </div>
                            </div>
                            <p className="text-xs text-gray-500">
                              Quick Break time resets at these times. Vault
                              expiry uses the start time.
                            </p>
                          </div>

                          <div className="pt-2">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={resetFlowmodoroState}
                              className="text-red-600 border-red-200 hover:bg-red-50"
                            >
                              Reset Today's Quick Break Time
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  <Separator />
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label className="text-base font-semibold text-green-700">
                          Daily Mode Settings
                        </Label>
                        <p className="text-sm text-gray-600">
                          Configure how daily activities are displayed
                        </p>
                      </div>
                    </div>

                    <div className="pl-4 space-y-3 border-l-2 border-green-200">
                      <div className="flex items-center justify-between py-2">
                        <div>
                          <Label className="text-sm font-medium">
                            Show Activity Progress Bars
                          </Label>
                          <p className="text-xs text-gray-500 mt-1">
                            Display progress indicators on activity cards
                          </p>
                        </div>
                        <Switch
                          id="daily-show-activity-progress"
                          checked={settings.dailyShowActivityProgress}
                          onCheckedChange={(checked) =>
                            setSettings((prev) => ({
                              ...prev,
                              dailyShowActivityProgress: checked,
                            }))
                          }
                        />
                      </div>

                      {settings.dailyShowActivityProgress && (
                        <div className="space-y-2">
                          <Label className="text-sm font-medium">
                            Progress Bar Style
                          </Label>
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              variant={
                                settings.dailyActivityProgressType === "fill"
                                  ? "default"
                                  : "outline"
                              }
                              onClick={() =>
                                setSettings((prev) => ({
                                  ...prev,
                                  dailyActivityProgressType: "fill",
                                }))
                              }
                              className="flex-1 h-9 text-sm"
                              style={{ touchAction: "manipulation" }}
                            >
                              📈 Fill Up
                            </Button>
                            <Button
                              size="sm"
                              variant={
                                settings.dailyActivityProgressType === "drain"
                                  ? "default"
                                  : "outline"
                              }
                              onClick={() =>
                                setSettings((prev) => ({
                                  ...prev,
                                  dailyActivityProgressType: "drain",
                                }))
                              }
                              className="flex-1 h-9 text-sm"
                              style={{ touchAction: "manipulation" }}
                            >
                              📉 Drain Down
                            </Button>
                          </div>
                          <p className="text-xs text-gray-500 leading-relaxed">
                            <strong>Fill Up:</strong> Progress bar fills as time
                            is spent.
                            <br />
                            <strong>Drain Down:</strong> Progress bar drains
                            showing time remaining.
                          </p>
                        </div>
                      )}

                      {/* Daily progress animation setting */}
                      <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                        <div>
                          <Label className="text-sm font-medium">
                            Daily Progress Animation
                          </Label>
                          <p className="text-xs text-gray-500 mt-1">
                            Smoothly animate progress fills while keeping task
                            segment sizes fixed
                          </p>
                        </div>
                        <Switch
                          id="daily-timeline-animation"
                          checked={settings.dailyTimelineAnimation}
                          onCheckedChange={(checked) =>
                            setSettings((prev) => ({
                              ...prev,
                              dailyTimelineAnimation: checked,
                            }))
                          }
                        />
                      </div>

                      {/* Elapsed Day Overlay Setting */}
                      <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                        <div>
                          <Label className="text-sm font-medium">
                            Elapsed Day Shading
                          </Label>
                          <p className="text-xs text-gray-500 mt-1">
                            Subtle darker segment shows the elapsed portion of
                            the day (full-day view)
                          </p>
                        </div>
                        <Switch
                          id="daily-elapsed-overlay"
                          checked={settings.dailyShowElapsedDayOverlay}
                          onCheckedChange={(checked) =>
                            setSettings((prev) => ({
                              ...prev,
                              dailyShowElapsedDayOverlay: checked,
                            }))
                          }
                        />
                      </div>

                      {/* Time Window Filtering Toggle */}
                      <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                        <div>
                          <Label className="text-sm font-medium">
                            Filter by Time Windows
                          </Label>
                          <p className="text-xs text-gray-500 mt-1">
                            When on, only activities within their time windows
                            appear in scheduled views
                          </p>
                        </div>
                        <Switch
                          id="enable-time-window-filtering"
                          checked={settings.enableTimeWindowFiltering}
                          onCheckedChange={(checked) =>
                            setSettings((prev) => ({
                              ...prev,
                              enableTimeWindowFiltering: checked,
                            }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                  </fieldset>
                </CardContent>
              </Card>
            )}

            <div className={showSettings ? "hidden" : currentMode === "session" ? "ts-session-navigation space-y-4" : "space-y-4"}>
              {/* Mode Selector */}
              <div className="ts-mode-nav rounded-xl border border-slate-200/80 bg-white/80 p-2 shadow-sm backdrop-blur-sm">
                <div
                  role="tablist"
                  aria-label="TimeSlice mode"
                  className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center"
                >
                  <Button
                    size="sm"
                    variant={currentMode === "session" ? "default" : "outline"}
                    className={`h-8 sm:h-9 text-xs sm:text-sm px-2 sm:px-3 ${currentMode === "session" ? "bg-blue-600 hover:bg-blue-700 text-white" : ""}`}
                    onClick={() => setCurrentMode("session")}
                    disabled={freeFlowActive || focusRestBusy}
                    role="tab"
                    aria-selected={currentMode === "session"}
                  >
                    Session
                  </Button>
                  <Button
                    size="sm"
                    variant={currentMode === "daily" ? "default" : "outline"}
                    className={`h-8 sm:h-9 text-xs sm:text-sm px-2 sm:px-3 ${currentMode === "daily" ? "bg-blue-600 hover:bg-blue-700 text-white" : ""}`}
                    onClick={() => setCurrentMode("daily")}
                    disabled={freeFlowActive || focusRestBusy}
                    role="tab"
                    aria-selected={currentMode === "daily"}
                  >
                    Daily
                  </Button>
                  <Button
                    size="sm"
                    variant={currentMode === "single" ? "default" : "outline"}
                    className={`h-8 sm:h-9 text-xs sm:text-sm px-2 sm:px-3 ${currentMode === "single" ? "bg-blue-600 hover:bg-blue-700 text-white" : ""}`}
                    disabled={focusRestBusy}
                    onClick={() => setCurrentMode("single")}
                    role="tab"
                    aria-selected={currentMode === "single"}
                  >
                    Free Flow
                  </Button>
                  <Button
                    size="sm"
                    variant={
                      currentMode === "flowmodoro" ? "default" : "outline"
                    }
                    className={`h-8 sm:h-9 text-xs sm:text-sm px-2 sm:px-3 ${currentMode === "flowmodoro" ? "bg-purple-600 hover:bg-purple-700 text-white" : "border-purple-400 text-purple-600 hover:bg-purple-50"}`}
                    onClick={() => setCurrentMode("flowmodoro")}
                    disabled={freeFlowActive || focusRestBusy}
                    title="Standalone Flowmodoro timer - use your earned break time"
                    role="tab"
                    aria-label="Flowmodoro"
                    aria-selected={currentMode === "flowmodoro"}
                  >
                    <span className="hidden sm:inline">🌟 Flowmodoro</span>
                    <span className="sm:hidden">🌟 Flow</span>
                  </Button>
                  <Button
                    size="sm" variant={currentMode === "focus-rest" ? "default" : "outline"}
                    className="col-span-2 min-h-11 sm:min-h-9"
                    onClick={() => setCurrentMode("focus-rest")}
                    disabled={freeFlowActive}
                    role="tab" aria-selected={currentMode === "focus-rest"}
                  >Focus &amp; Rest</Button>
                </div>
              </div>

              {currentMode === "session" && !isTimerActive && (
                <SummaryStrip className="ts-session-summary">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Total session
                    </div>
                    <div className="text-lg font-bold text-slate-950">
                      {formatMinutesHM(totalSessionMinutes)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Validity
                    </div>
                    <div
                      className={`text-lg font-bold ${sessionIsReady ? "text-emerald-700" : "text-amber-700"}`}
                    >
                      {sessionIsReady ? "Ready" : "Needs attention"}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Blockers
                    </div>
                    <div className="text-sm font-semibold text-slate-700">
                      {sessionIsReady
                        ? "None"
                        : sessionValidationBlockers[0]}
                    </div>
                  </div>
                </SummaryStrip>
              )}

              {currentMode === "session" ? null : currentMode === "daily" ? (
                settings.dailyPlannerVersion === "tasks-v1" ? (
                  <DailyPlanner
                    onStart={startPlannedOccurrence}
                    onComplete={completePlannedOccurrence}
                    onUseLegacy={() =>
                      setSettings((previous) => ({
                        ...previous,
                        dailyPlannerVersion: "legacy",
                      }))
                    }
                    onOnboarded={() =>
                      setSettings((previous) => ({
                        ...previous,
                        dailyPlannerVersion: "tasks-v1",
                      }))
                    }
                  />
                ) : (
                  // Legacy Daily Mode Content
                  <div className="ts-daily-workspace space-y-4">
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <strong className="text-indigo-950">
                            Shared Tasks planner
                          </strong>
                          <p className="text-xs text-slate-600">
                            Try the occurrence-based Inbox, recurrence and
                            capacity planner. Existing Daily data stays
                            untouched.
                          </p>
                        </div>
                        <Button
                          size="sm"
                          onClick={() =>
                            setSettings((previous) => ({
                              ...previous,
                              dailyPlannerVersion: "tasks-v1",
                            }))
                          }
                          className="min-h-11 shrink-0 bg-indigo-600"
                        >
                          Set up
                        </Button>
                      </div>
                    </div>
                    <div className="ts-daily-now space-y-3">
                    <h2 className="text-lg sm:text-xl font-semibold">
                      Daily Progress
                    </h2>

                    {/* Current Time Display */}
                    <div className="ts-daily-current-time text-center rounded-lg bg-blue-50 p-3">
                      <div className="text-lg font-semibold text-blue-800">
                        Current Time:{" "}
                        {currentTime.toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          hour12: false,
                        })}
                      </div>
                      <div className="text-sm text-blue-600">
                        Until Reset (00:30):{" "}
                        {Math.floor(
                          (24 * 60 -
                            (currentTime.getHours() * 60 +
                              currentTime.getMinutes()) +
                            30) /
                            60,
                        )}
                        h{" "}
                        {(24 * 60 -
                          (currentTime.getHours() * 60 +
                            currentTime.getMinutes()) +
                          30) %
                          60}
                        m remaining
                      </div>
                    </div>

                    {/* Flowmodoro Rest Timer for Daily Mode */}
                    {settings.flowmodoroEnabled && (
                      <FlowmodoroActivity
                        flowState={flowmodoroState}
                        settings={settings}
                        onTakeBreak={takeFlowmodoroBreak}
                        onSkipBreak={skipFlowmodoroBreak}
                        onReset={resetFlowmodoroState}
                        isTimerActive={!!activeDailyActivity}
                        formatTime={formatTime}
                      />
                    )}


                    {/* Activity Controls - Session Mode Style */}
                    </div>
                    <div className="ts-daily-activities space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <h3 className="text-md font-semibold">
                          Today's Activities
                        </h3>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs"
                          >
                            Auto-Schedule
                          </Button>
                          <Badge variant="default" className="text-xs">
                            Total:{" "}
                            {(() => {
                              const summary = getDailySummary();
                              return `${summary.totalPlannedHours}h ${summary.totalPlannedMinutes}m (${Math.round(summary.totalPlannedPercentage)}%)`;
                            })()}
                          </Badge>
                        </div>
                      </div>

                      {/* Tag selections drive charts only; they never hide Daily rows. */}
                      {/* Dynamic Activity Cards */}
                      <div className="space-y-2">
                        {/* Quick Add New Activity Card */}
                        <div className="border-2 border-dashed border-gray-300 rounded-lg bg-gray-50 p-3 hover:bg-gray-100 cursor-pointer transition-colors">
                          <div className="flex items-center gap-3 mb-2">
                            <button
                              onClick={() =>
                                setAddActivityModalState({ isOpen: true })
                              }
                              className="w-6 h-6 rounded-full border-2 border-dashed border-gray-400 flex items-center justify-center hover:border-blue-500 hover:bg-blue-50 transition-colors"
                              title="Add Activity"
                            >
                              <Icon
                                name="plus"
                                className="h-3 w-3 text-gray-500 hover:text-blue-500"
                              />
                            </button>
                            <input
                              type="text"
                              placeholder="Quick add activity (press Enter)"
                              className="font-medium bg-transparent border-none outline-none flex-1 text-gray-700 placeholder-gray-500"
                              onKeyPress={(e) => {
                                const target = e.target as HTMLInputElement;
                                if (e.key === "Enter" && target.value.trim()) {
                                  quickAddDailyActivity(target.value);
                                  target.value = "";
                                }
                              }}
                            />
                            <button
                              onClick={openDailyActivityAdd}
                              className="text-blue-500 hover:text-blue-700 transition-colors text-sm"
                            >
                              Advanced
                            </button>
                            <Badge
                              variant="outline"
                              className="text-xs text-gray-500"
                            >
                              Smart-schedule
                            </Badge>
                          </div>
                          <div className="text-sm text-gray-500">
                            Type activity name and press Enter to
                            smart-schedule, or click Advanced for detailed setup
                          </div>
                        </div>
                        {(() => {
                          const base = dailyActivities;
                          const visible = settings.dailyHideCompleted
                            ? base.filter((a) => a.status !== "completed")
                            : base;
                          return visible;
                        })().map((activity) => {
                          // Calculate activity progress for daily mode with real-time updates
                          const realTimeSpent = getRealTimeSpent(activity);

                          // Enhanced progress calculation with better persistence
                          let actualProgress = 0;
                          if (activity.duration > 0) {
                            if (
                              activity.status === "active" &&
                              activity.startedAt
                            ) {
                              // For active activities, include real-time seconds
                              const currentSessionSeconds = Math.floor(
                                (currentTime.getTime() - activity.startedAt) /
                                  1000,
                              );
                              const totalSecondsSpent =
                                currentSessionSeconds + activity.timeSpent * 60;
                              actualProgress =
                                (totalSecondsSpent / (activity.duration * 60)) *
                                100;
                            } else {
                              // For paused/completed activities, use accumulated timeSpent
                              actualProgress =
                                (realTimeSpent / activity.duration) * 100;
                            }
                            actualProgress = Math.min(
                              100,
                              Math.max(0, actualProgress),
                            );
                            if (
                              activity.status === "completed" &&
                              activity.earlyCompleted
                            ) {
                              actualProgress = 100;
                            }
                          }

                          // Fix: For drain mode, show remaining progress (100 - filled percentage)
                          const displayProgress =
                            settings.dailyActivityProgressType === "fill"
                              ? actualProgress
                              : Math.max(0, 100 - actualProgress);

                          // Calculate earned rest time for this activity (if flowmodoro enabled)
                          const earnedRestMinutes = settings.flowmodoroEnabled
                            ? Math.floor(
                                realTimeSpent / settings.flowmodoroRatio,
                              )
                            : 0;
                          const isVisuallyInactive =
                            activity.status === "completed" ||
                            Number(activity.duration || 0) === 0;

                          return (
                            <div
                              key={activity.id}
                              data-testid={`daily-activity-${activity.id}`}
                              className={`relative overflow-hidden border rounded-lg p-3 transition-all duration-200 ${
                                activity.status === "completed"
                                  ? "border-slate-200 cursor-pointer"
                                  : activity.status === "overtime"
                                    ? "border-red-300 shadow-md ring-1 ring-red-200 cursor-pointer"
                                    : activity.status === "active"
                                      ? "border-blue-400 shadow-md ring-1 ring-blue-200 cursor-pointer"
                                      : "bg-white border-gray-200 hover:border-blue-300 hover:bg-blue-50 cursor-pointer"
                              } ${
                                // Add animation effects when enabled and activity is active
                                settings.dailyTimelineAnimation &&
                                activity.status === "active"
                                  ? "transform scale-90 -translate-x-4 shadow-xl transition-all duration-500"
                                  : "transition-all duration-300"
                              } ${settings.showRolloverIndicators && activity.rolledOverFromYesterday ? "border-dashed border-2" : ""} ${
                                isVisuallyInactive
                                  ? "opacity-40 saturate-[.35]"
                                  : "opacity-100"
                              }`}
                              style={{
                                backgroundColor:
                                  activity.status === "completed"
                                    ? "#f8fafc"
                                    : activity.status === "overtime"
                                      ? "#fef2f2"
                                      : activity.status === "active"
                                        ? "#eff6ff"
                                        : activity.rolledOverFromYesterday
                                          ? "#fafafa"
                                          : "#ffffff",
                                boxShadow:
                                  activity.status === "completed"
                                    ? "none"
                                    : undefined,
                              }}
                              onClick={() => {
                                if (activity.status === "scheduled") {
                                  startDailyActivity(activity.id);
                                } else if (
                                  activity.status === "active" ||
                                  activity.status === "overtime"
                                ) {
                                  stopDailyActivity();
                                }
                              }}
                            >
                              {/* Enhanced Real-time Progress Bar */}
                              {settings.dailyShowActivityProgress && (
                                <div
                                  className={`absolute top-0 left-0 h-full rounded-lg smooth-progress ${
                                    activity.status === "active"
                                      ? "real-time-fill progress-pulse"
                                      : activity.status === "completed"
                                        ? "completion-glow"
                                        : ""
                                  }`}
                                  style={{
                                    width: `${Math.max(3, Math.min(100, activity.status === "completed" ? 100 : displayProgress))}%`,
                                    backgroundColor:
                                      activity.status === "completed"
                                        ? "#22c55e"
                                        : activity.color,
                                    opacity:
                                      activity.status === "completed"
                                        ? 0.9
                                        : activity.status === "active"
                                          ? 0.85
                                          : 0.8,
                                    transition:
                                      activity.status === "active"
                                        ? "width 0.1s linear, opacity 0.3s ease"
                                        : "all 0.3s ease",
                                  }}
                                />
                              )}

                              {/* Completion burst effect */}
                              {activity.status === "completed" &&
                                settings.dailyShowActivityProgress && (
                                  <div
                                    className="absolute inset-0 completion-burst rounded-lg pointer-events-none"
                                    style={{
                                      backgroundColor: "transparent",
                                      border: "2px solid #22c55e",
                                    }}
                                  />
                                )}

                              {/* Real-time progress indicator for active activities */}
                              {activity.status === "active" &&
                                activity.startedAt && (
                                  <div className="absolute top-1 right-1 z-20">
                                    <div className="flex items-center gap-1 bg-blue-600 bg-opacity-90 text-white text-xs px-2 py-1 rounded-md">
                                      <div className="w-1.5 h-1.5 bg-white rounded-full animate-pulse"></div>
                                      <span className="font-mono">
                                        {(() => {
                                          const currentSessionSeconds =
                                            Math.floor(
                                              (currentTime.getTime() -
                                                activity.startedAt) /
                                                1000,
                                            );
                                          const totalSecondsSpent =
                                            currentSessionSeconds +
                                            activity.timeSpent * 60;
                                          const base = Math.min(
                                            100,
                                            (totalSecondsSpent /
                                              (activity.duration * 60)) *
                                              100,
                                          );
                                          const urgency =
                                            getSoftDeadlineUrgencyFactor(
                                              activity,
                                            );
                                          const visual = Math.min(
                                            100,
                                            base *
                                              (urgency > 1
                                                ? 1 + (urgency - 1) * 0.2
                                                : 1),
                                          );
                                          return `${Math.round(visual)}%`;
                                        })()}
                                      </span>
                                    </div>
                                  </div>
                                )}

                              {/* Compact Card Content */}
                              <div className="relative z-10">
                                {/* Top row: Activity name, status badge, and action buttons */}
                                <div className="flex items-center justify-between mb-2">
                                  <div className="flex items-center gap-2 flex-1 min-w-0">
                                    <div
                                      className="w-4 h-4 rounded-full flex-shrink-0"
                                      style={{
                                        backgroundColor: activity.color,
                                      }}
                                    ></div>
                                    <span data-testid={`daily-activity-name-${activity.id}`} className="font-medium text-sm truncate flex-1">
                                      {activity.name}
                                    </span>
                                    {activity.sharedId && (
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-purple-100 text-purple-700 text-xs rounded-full">
                                        <div className="w-1.5 h-1.5 bg-purple-500 rounded-full animate-pulse"></div>
                                        Shared
                                      </span>
                                    )}
                                    {activity.status === "completed" &&
                                      activity.earlyCompleted && (
                                        <span className="inline-flex items-center gap-1 px-1 py-0.5 bg-green-50 text-green-700 text-[10px] rounded border border-green-200">
                                          ✓ Early
                                        </span>
                                      )}
                                    {settings.dailySoftDeadlineVisuals &&
                                      activity.softDeadlineEnabled &&
                                      activity.softDeadlineTime && (
                                        <span className="inline-flex items-center gap-1 px-1 py-0.5 bg-red-50 text-red-700 text-[10px] rounded border border-red-200">
                                          ⏰ {activity.softDeadlineTime}
                                        </span>
                                      )}
                                  </div>

                                  <div className="flex items-center gap-1 flex-shrink-0">
                                    <ActivityTagButton
                                      activityName={activity.name}
                                      assignedTags={activity.tags}
                                      tags={canonicalTags}
                                      onClick={() =>
                                        setTagPickerTarget({
                                          mode: "daily",
                                          activityId: activity.id,
                                        })
                                      }
                                    />
                                    {/* Status badge */}
                                    <Badge
                                      variant={
                                        activity.status === "completed"
                                          ? "default"
                                          : activity.status === "overtime"
                                            ? "destructive"
                                            : activity.status === "active"
                                              ? "default"
                                              : "secondary"
                                      }
                                      className={`text-xs px-1.5 py-0.5 ${
                                        activity.status === "completed"
                                          ? "bg-green-100 text-green-800 border-green-200"
                                          : activity.status === "overtime"
                                            ? "bg-red-100 text-red-800 border-red-200"
                                            : activity.status === "active"
                                              ? "bg-blue-100 text-blue-800 border-blue-200"
                                              : ""
                                      }`}
                                    >
                                      {activity.status === "completed"
                                        ? "✓"
                                        : activity.status === "overtime"
                                          ? "⚠"
                                          : activity.status === "active"
                                            ? "▶"
                                            : "⏸"}
                                    </Badge>

                                    {/* Quick action buttons */}
                                    <button
                                      className="h-6 w-6 text-blue-500 hover:bg-blue-100 rounded-md flex items-center justify-center"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openDailyActivityEdit(activity.id);
                                      }}
                                      title="Edit"
                                    >
                                      <Icon name="edit" className="h-3 w-3" />
                                    </button>

                                    <button
                                      className="h-6 w-6 text-red-500 hover:bg-red-50 rounded-md flex items-center justify-center"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        removeDailyActivity(activity.id);
                                      }}
                                      title="Delete"
                                    >
                                      <Icon name="x" className="h-3 w-3" />
                                    </button>
                                  </div>
                                </div>

                                {/* Bottom row: Compact info display */}
                                <div className="flex items-center justify-between text-xs">
                                  <div className="flex items-center gap-3">
                                    {/* Tags (chips) */}
                                    {settings.showTagChips &&
                                      activity.tags &&
                                      activity.tags.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1">
                                          {activity.tags.map((t, idx) => {
                                            const tagObj = rpgTags?.find(
                                              (rt) => rt.id === t,
                                            );
                                            if (tagObj) {
                                              return (
                                                <span
                                                  key={idx}
                                                  className={`rounded-full border ${settings.compactTagChips ? "px-1 py-0 text-[10px] leading-none" : "px-1.5 py-0.5 text-[11px] leading-tight"}`}
                                                  style={{
                                                    backgroundColor:
                                                      tagObj.color,
                                                    color: "#fff",
                                                    borderColor:
                                                      "rgba(0,0,0,0.1)",
                                                  }}
                                                  title={
                                                    tagObj.description
                                                      ? `${tagObj.name} — ${tagObj.description}`
                                                      : tagObj.name
                                                  }
                                                >
                                                  {tagObj.name}
                                                </span>
                                              );
                                            }
                                            return (
                                              <span
                                                key={idx}
                                                className={`rounded-full bg-slate-100 text-slate-700 border border-slate-200 ${settings.compactTagChips ? "px-1 py-0 text-[10px] leading-none" : "px-1.5 py-0.5 text-[11px] leading-tight"}`}
                                              >
                                                #{String(t).toLowerCase()}
                                              </span>
                                            );
                                          })}
                                        </div>
                                      )}
                                    {/* Duration */}
                                    <div className="flex items-center gap-1">
                                      <span className="text-gray-500">
                                        Duration:
                                      </span>
                                      <span className="font-medium">
                                        {Math.floor(activity.duration / 60)}h{" "}
                                        {activity.duration % 60}m
                                      </span>
                                    </div>

                                    {/* Progress/Time spent */}
                                    <div className="flex items-center gap-1">
                                      <span className="text-gray-500">
                                        Progress:
                                      </span>
                                      <span
                                        className={`font-medium ${
                                          activity.status === "overtime"
                                            ? "text-red-600"
                                            : activity.status === "active"
                                              ? "text-blue-600"
                                              : activity.status === "completed"
                                                ? "text-green-600"
                                                : "text-gray-600"
                                        }`}
                                      >
                                        {(() => {
                                          const realTimeSpent =
                                            getRealTimeSpent(activity);
                                          if (realTimeSpent > 0) {
                                            const progress = Math.round(
                                              (realTimeSpent /
                                                activity.duration) *
                                                100,
                                            );
                                            return `${Math.floor(realTimeSpent / 60)}h ${realTimeSpent % 60}m (${progress}%)`;
                                          } else {
                                            return "0m (0%)";
                                          }
                                        })()}
                                      </span>
                                    </div>
                                  </div>

                                  {/* Completion checkbox */}
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="checkbox"
                                      className={`h-3 w-3 rounded text-green-600 focus:ring-green-500 ${
                                        !areAllSubtasksCompleted(activity)
                                          ? "opacity-50 cursor-not-allowed"
                                          : "cursor-pointer"
                                      }`}
                                      checked={activity.status === "completed"}
                                      disabled={
                                        !areAllSubtasksCompleted(activity)
                                      }
                                      onChange={(e) => {
                                        e.stopPropagation();
                                        if (areAllSubtasksCompleted(activity)) {
                                          toggleDailyActivityCompletion(
                                            activity.id,
                                          );
                                        }
                                      }}
                                      title={
                                        !areAllSubtasksCompleted(activity)
                                          ? "Complete all subtasks first to unlock main task completion"
                                          : "Mark this activity as completed"
                                      }
                                    />
                                    <span
                                      className={`text-gray-500 ${!areAllSubtasksCompleted(activity) ? "opacity-50" : ""}`}
                                    >
                                      Done{" "}
                                      {!areAllSubtasksCompleted(activity) &&
                                      activity.subtasks &&
                                      activity.subtasks.length > 0
                                        ? `(${activity.subtasks.filter((s) => s.completed).length}/${activity.subtasks.length} subtasks)`
                                        : ""}
                                    </span>
                                  </div>
                                </div>

                                {/* Real-time countdown for active activities */}
                                {activity.status === "active" &&
                                  activity.startedAt && (
                                    <div className="mt-1 text-xs">
                                      {(() => {
                                        const totalSpentSeconds =
                                          getRealTimeSpentInSeconds(activity);
                                        const remainingSeconds =
                                          settings.dailySoftDeadlineVisuals &&
                                          activity.softDeadlineEnabled
                                            ? getVisualRemainingSeconds(
                                                activity,
                                              )
                                            : activity.duration * 60 -
                                              totalSpentSeconds;

                                        if (remainingSeconds > 0) {
                                          return (
                                            <span className="text-blue-600 font-mono">
                                              Time left:{" "}
                                              {Math.floor(
                                                remainingSeconds / 60,
                                              )}
                                              :
                                              {(remainingSeconds % 60)
                                                .toString()
                                                .padStart(2, "0")}
                                            </span>
                                          );
                                        } else {
                                          return (
                                            <span className="text-red-600 font-bold font-mono animate-pulse">
                                              OVERTIME: +
                                              {Math.floor(
                                                Math.abs(remainingSeconds) / 60,
                                              )}
                                              :
                                              {(Math.abs(remainingSeconds) % 60)
                                                .toString()
                                                .padStart(2, "0")}
                                            </span>
                                          );
                                        }
                                      })()}
                                    </div>
                                  )}

                                {/* Flowmodoro rest indicator */}
                                {settings.flowmodoroEnabled &&
                                  earnedRestMinutes > 0 && (
                                    <div className="mt-1 text-xs">
                                      <span className="text-purple-600 font-medium">
                                        Rest earned: +{earnedRestMinutes}m
                                      </span>
                                    </div>
                                  )}

                                {/* Subtasks Display */}
                                {activity.subtasks &&
                                  activity.subtasks.length > 0 && (
                                    <div className="mt-2 space-y-1">
                                      <div className="text-xs text-gray-500 mb-1">
                                        Subtasks (
                                        {
                                          activity.subtasks.filter(
                                            (s) => s.completed,
                                          ).length
                                        }
                                        /{activity.subtasks.length})
                                      </div>
                                      <div className="space-y-1 max-h-20 overflow-y-auto">
                                        {activity.subtasks.map((subtask) => (
                                          <div
                                            key={subtask.id}
                                            className="flex items-center gap-2 text-xs"
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            <input
                                              type="checkbox"
                                              checked={subtask.completed}
                                              onChange={(e) => {
                                                e.stopPropagation();
                                                toggleSubtaskCompletion(
                                                  activity.id,
                                                  subtask.id,
                                                );
                                              }}
                                              className="h-3 w-3 rounded text-green-600 focus:ring-green-500"
                                            />
                                            <span
                                              className={`flex-1 ${
                                                subtask.completed
                                                  ? "line-through text-green-600"
                                                  : "text-gray-700"
                                              }`}
                                            >
                                              {subtask.name}
                                            </span>
                                            <button
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                removeSubtaskFromActivity(
                                                  activity.id,
                                                  subtask.id,
                                                );
                                              }}
                                              className="text-red-500 hover:text-red-700 p-0.5"
                                              title="Remove subtask"
                                            >
                                              <Icon
                                                name="x"
                                                className="h-2.5 w-2.5"
                                              />
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                {/* Quick Add Subtask */}
                                <div className="mt-2 text-xs">
                                  <div className="flex gap-1">
                                    <input
                                      type="text"
                                      placeholder="Add subtask..."
                                      className="flex-1 px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
                                      onKeyPress={(e) => {
                                        if (e.key === "Enter") {
                                          e.stopPropagation();
                                          const target =
                                            e.target as HTMLInputElement;
                                          if (target.value.trim()) {
                                            addSubtaskToActivity(
                                              activity.id,
                                              target.value,
                                            );
                                            target.value = "";
                                          }
                                        }
                                      }}
                                      onClick={(e) => e.stopPropagation()}
                                    />
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const input = e.currentTarget
                                          .previousElementSibling as HTMLInputElement;
                                        if (input.value.trim()) {
                                          addSubtaskToActivity(
                                            activity.id,
                                            input.value,
                                          );
                                          input.value = "";
                                        }
                                      }}
                                      className="px-2 py-1 text-blue-500 hover:text-blue-700 hover:bg-blue-100 rounded"
                                      title="Add subtask"
                                    >
                                      <Icon name="plus" className="h-3 w-3" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}

                      </div>
                      <TagSectionBoundary
                        resetKey={`daily-ratios:${settings.tagRatioMetric}:${settings.tagMatchMode}:${settings.tagChartView}`}
                        onReset={() => setDailyTagSelection([])}
                      >
                        <TagRatioPanel
                          mode="daily"
                          activities={dailyTagRatioActivities}
                          tags={canonicalTagWheelTags}
                          selectedTagIds={dailyTagSelection}
                          onSelectionChange={setDailyTagSelection}
                          metric={settings.tagRatioMetric}
                          matchMode={settings.tagMatchMode}
                          view={settings.tagChartView}
                          onMetricChange={(tagRatioMetric) =>
                            setSettings((current) => ({
                              ...current,
                              tagRatioMetric,
                              ...(tagRatioMetric === "plan" ||
                              tagRatioMetric === "actual"
                                ? { dailyTagWheelMetric: tagRatioMetric }
                                : {}),
                            }))
                          }
                          onMatchModeChange={(tagMatchMode) =>
                            setSettings((current) => ({
                              ...current,
                              tagMatchMode,
                            }))
                          }
                          onViewChange={(tagChartView) =>
                            setSettings((current) => ({
                              ...current,
                              tagChartView,
                            }))
                          }
                          rpgLevels={dailyTagRpg.levels}
                          historyError={dailyTagRpg.error}
                          rpgMinutesPerLevel={settings.tagRpgMinutesPerLevel}
                          onRpgMinutesPerLevelChange={(tagRpgMinutesPerLevel) =>
                            setSettings((current) => ({
                              ...current,
                              tagRpgMinutesPerLevel,
                            }))
                          }
                        />
                      </TagSectionBoundary>
                    </div>

                    <div className="ts-daily-visual-details">
                    {/* Readable fixed-geometry Daily visualization */}
                    {(() => {
                      const progressScope =
                        timelineViewMode === "full" ? "full" : "tasks";
                      const visibleActivities = dailyActivities.filter(
                        (activity) => {
                          if (
                            settings.dailyHideCompleted &&
                            activity.status === "completed"
                          )
                            return false;
                          if (
                            progressScope === "tasks" &&
                            settings.enableTimeWindowFiltering
                          ) {
                            const template = getTemplateById(
                              activity.templateId,
                            );
                            return isWithinWindow(
                              activity.startTime ?? template?.startTime,
                              activity.endTime ?? template?.endTime,
                            );
                          }
                          return true;
                        },
                      );
                      const remainingDayMinutes = Math.max(
                        0,
                        24 * 60 -
                          (currentTime.getHours() * 60 +
                            currentTime.getMinutes()) +
                          30,
                      );
                      const model = buildDailyVisualModel({
                        activities: visibleActivities.map((activity) => ({
                          id: activity.id,
                          name: activity.name,
                          color: activity.color,
                          plannedSeconds:
                            Math.max(0, Number(activity.duration) || 0) * 60,
                          actualSeconds: getRealTimeSpentInSeconds(activity),
                          status: activity.status,
                        })),
                        scope: progressScope,
                        capacitySeconds: remainingDayMinutes * 60,
                        colorIntensity:
                          settings.colorIntensity === "vivid"
                            ? "vivid"
                            : "standard",
                      });
                      const remainingMinutes = getRemainingPlannedMinutes();
                      const activitiesEndTime = new Date(
                        currentTime.getTime() + remainingMinutes * 60000,
                      );
                      const endOfDay = new Date(currentTime);
                      endOfDay.setHours(0, 30, 0, 0);
                      if (endOfDay <= currentTime)
                        endOfDay.setDate(endOfDay.getDate() + 1);
                      const utilizationRate = remainingDayMinutes
                        ? Math.round(
                            (dailyActivities.reduce(
                              (sum, activity) =>
                                sum + Math.max(0, activity.duration || 0),
                              0,
                            ) /
                              remainingDayMinutes) *
                              100,
                          )
                        : 0;
                      return (
                        <div className="space-y-3">
                          <DailyProgressDisplay
                            model={model}
                            view={
                              settings.dailyProgressView === "circular"
                                ? "circular"
                                : "linear"
                            }
                            scope={progressScope}
                            animate={Boolean(settings.dailyTimelineAnimation)}
                            hideCompleted={Boolean(settings.dailyHideCompleted)}
                            onViewChange={(dailyProgressView) =>
                              setSettings((previous) => ({
                                ...previous,
                                dailyProgressView,
                              }))
                            }
                            onScopeChange={(scope) =>
                              setTimelineViewMode(
                                scope === "full" ? "full" : "scheduled",
                              )
                            }
                            onHideCompletedChange={(dailyHideCompleted) =>
                              setSettings((previous) => ({
                                ...previous,
                                dailyHideCompleted,
                              }))
                            }
                          />
                          <div className="grid grid-cols-2 gap-2 text-xs sm:text-sm">
                            <div className="rounded-lg bg-blue-50 px-3 py-2 font-semibold text-blue-700">
                              Current:{" "}
                              {currentTime.toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: false,
                              })}
                            </div>
                            <div className="rounded-lg bg-slate-50 px-3 py-2 text-right font-semibold text-slate-700">
                              {progressScope === "tasks"
                                ? "Predicted End: "
                                : "Activities End: "}
                              {activitiesEndTime.toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: false,
                              })}
                              {progressScope === "full" && (
                                <span className="block text-[11px] font-medium text-slate-500">
                                  Day End:{" "}
                                  {endOfDay.toLocaleTimeString([], {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    hour12: false,
                                  })}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-slate-600">
                            <span>
                              {activeDailyActivity
                                ? (() => {
                                    const activeActivity = dailyActivities.find(
                                      (activity) =>
                                        activity.id === activeDailyActivity,
                                    );
                                    const timelineData =
                                      getActiveActivityTimelinePosition();
                                    return `▶ ${activeActivity?.name || "Activity"} · ${timelineData.timeRemaining}m left · ${Math.round(timelineData.consumed)}% done`;
                                  })()
                                : '▶ Click "Start" to begin Daily tracking'}
                            </span>
                            <span className="font-medium">
                              Day utilization: {utilizationRate}%
                            </span>
                            {settings.flowmodoroEnabled && (
                              <span className="font-medium text-purple-700">
                                Rest:{" "}
                                {Math.floor(
                                  flowmodoroState.availableRestTime / 60,
                                )}
                                m {flowmodoroState.availableRestTime % 60}s
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                    </div>
                    {/* Today's Summary */}
                    <div className="ts-daily-analytics rounded-lg bg-blue-50 p-4">
                      <h4 className="font-medium text-blue-800 mb-3">
                        Today's Analytics
                      </h4>
                      <div className="grid grid-cols-2 gap-4 text-sm mb-4">
                        <div>
                          <div className="text-blue-600">Total Planned</div>
                          <div className="font-semibold text-blue-800">
                            {(() => {
                              const summary = getDailySummary();
                              return `${summary.totalPlannedHours}h ${summary.totalPlannedMinutes}m (${Math.round(summary.totalPlannedPercentage)}%)`;
                            })()}
                          </div>
                        </div>
                        <div>
                          <div className="text-blue-600">Time Spent</div>
                          <div className="font-semibold text-blue-800">
                            {(() => {
                              const summary = getDailySummary();
                              const hours = Math.floor(
                                summary.totalSpentMinutes / 60,
                              );
                              const minutes = summary.totalSpentMinutes % 60;
                              return summary.totalSpentMinutes > 0
                                ? `${hours}h ${minutes}m`
                                : "None";
                            })()}
                          </div>
                        </div>
                        <div>
                          <div className="text-blue-600">Completion Rate</div>
                          <div className="font-semibold text-blue-800">
                            {(() => {
                              const summary = getDailySummary();
                              return `${Math.round(summary.completionRate)}% (${summary.completedActivities}/${summary.totalActivities})`;
                            })()}
                          </div>
                        </div>
                        <div>
                          <div className="text-blue-600">Efficiency</div>
                          <div className="font-semibold text-blue-800">
                            {(() => {
                              const summary = getDailySummary();
                              return `${Math.round(summary.efficiency)}%`;
                            })()}
                          </div>
                        </div>
                      </div>

                      {/* Overtime Warning (if any) */}
                      {(() => {
                        const summary = getDailySummary();
                        if (summary.overtimeActivities > 0) {
                          return (
                            <div className="bg-red-100 border border-red-200 rounded-lg p-3 mb-3">
                              <div className="flex items-center gap-2 text-red-800">
                                <Icon
                                  name="alertTriangle"
                                  className="h-4 w-4"
                                />
                                <span className="font-medium">
                                  Overtime Alert
                                </span>
                              </div>
                              <div className="text-sm text-red-700 mt-1">
                                {summary.overtimeActivities} activities went
                                overtime by{" "}
                                {Math.floor(summary.totalOvertimeMinutes / 60)}h{" "}
                                {summary.totalOvertimeMinutes % 60}m total
                              </div>
                            </div>
                          );
                        }
                        return null;
                      })()}

                      {/* Progress Bar */}
                      <div className="space-y-2">
                        <div className="flex justify-between text-xs text-blue-600">
                          <span>Daily Progress</span>
                          <span>
                            {(() => {
                              const summary = getDailySummary();
                              return `${Math.round(summary.efficiency)}%`;
                            })()}
                          </span>
                        </div>
                        <div className="w-full bg-blue-200 rounded-full h-2">
                          <div
                            className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                            style={{
                              width: `${(() => {
                                const summary = getDailySummary();
                                return Math.min(100, summary.efficiency);
                              })()}%`,
                            }}
                          ></div>
                        </div>
                      </div>
                    </div>
                  </div>
                )
              ) : currentMode === "single" ? (
                <FreeFlowMode
                  settings={settings}
                  quickReserveSeconds={Math.max(
                    0,
                    Number(flowmodoroState.availableRestTime) || 0,
                  )}
                  quickReserveCapSeconds={Math.max(
                    0,
                    (settings.flowmodoroQuickReserveMinutes || 0) * 60,
                  )}
                  bankSeconds={Math.max(
                    0,
                    Number(flowmodoroState.relaxationVaultSeconds) || 0,
                  )}
                  onApplyReward={applyFreeFlowReward}
                  onTakeRest={takeFlowmodoroBreak}
                  onChooseNext={() =>
                    setDecisionCheckpoint({
                      open: true,
                      reason: "manual",
                      sourceKey: `free-flow:${Date.now()}`,
                      foregroundBackgroundMs: 0,
                    })
                  }
                  startRequest={freeFlowStartRequest}
                  onStartRequestHandled={(id) =>
                    setFreeFlowStartRequest((current) =>
                      current?.id === id ? null : current,
                    )
                  }
                  onActionFinished={applyQuickActionFunding}
                  onActiveChange={setFreeFlowActive}
                />
              ) : currentMode === "focus-rest" ? (
                <FocusRestMode
                  run={focusRestRun} flow={flowmodoroState} settings={settings}
                  onAction={handleFocusRestAction}
                  onSettingsChange={patch => setSettings(previous => ({ ...previous, ...patch }))}
                  readOnly={!controller.isController}
                  blocked={isTimerActive || freeFlowActive || singleActivityState.isActive || (flowmodoroState.isOnBreak && flowmodoroState.activeBreakOwner !== "focus-rest") || dailyActivities.some(a => a.isActive)}
                />
              ) : currentMode === "flowmodoro" ? (
                // Standalone Flowmodoro Mode Content
                <FlowmodoroMode
                  flowmodoroState={flowmodoroState}
                  scheduledRewardRest={rewardBank.scheduledSeconds}
                  onTakeBreak={takeFlowmodoroBreak}
                  onSkipBreak={skipFlowmodoroBreak}
                  onReset={resetFlowmodoroState}
                  onResetVault={resetRelaxationVault}
                  formatTime={formatTime}
                  settings={settings}
                />
              ) : null}
            </div>

            {currentMode === "session" && (
              <>
                <div
                  className="ts-session-rest rounded-lg border border-violet-200 bg-violet-50 p-3"
                  data-testid="banked-rest-activity"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full bg-violet-500"
                          aria-hidden="true"
                        />
                        <h2 className="font-semibold text-violet-950">
                          Reward Rest
                        </h2>
                        <Badge variant="outline" className="text-[10px]">
                          protected
                        </Badge>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                        <span>
                          {rewardBankDisplayMode === "mirrored"
                            ? "Shared total:"
                            : "Scheduled:"}{" "}
                          <strong className="tabular-nums">
                            {formatTime(
                              rewardBankDisplayMode === "mirrored"
                                ? rewardBank.totalSeconds
                                : rewardBank.scheduledSeconds,
                            )}
                          </strong>
                        </span>
                        <span className="text-violet-700">
                          {rewardBankDisplayMode === "available"
                            ? "Available:"
                            : rewardBankDisplayMode === "mirrored"
                              ? "Bank total:"
                              : "Available:"}{" "}
                          <strong className="tabular-nums">
                            {formatTime(
                              rewardBankDisplayMode === "mirrored"
                                ? rewardBank.totalSeconds
                                : rewardBank.availableSeconds,
                            )}
                          </strong>
                        </span>
                        {rewardBankDisplayMode === "split" && (
                          <span className="text-violet-700">
                            Total:{" "}
                            <strong className="tabular-nums">
                              {formatTime(rewardBank.totalSeconds)}
                            </strong>
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-violet-700">
                        Scheduling rest keeps the Session total and Predicted
                        End unchanged by reducing eligible tasks proportionally.
                      </p>
                    </div>
                    <div className="grid shrink-0 gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-11 border-violet-300 bg-white"
                        disabled={
                          rewardBank.availableSeconds <= 0 ||
                          sessionRewardEnabled
                        }
                        onClick={() => {
                          const banked = Math.max(
                            0,
                            Math.floor(
                              flowmodoroState.relaxationVaultSeconds || 0,
                            ),
                          );
                          setBankedRestMinutesDraft(
                            String(Math.floor(banked / 60)),
                          );
                          setBankedRestSecondsDraft(String(banked % 60));
                          setBankedRestDialogOpen(true);
                        }}
                      >
                        {sessionRewardEnabled ? "Goal active" : "Add time"}
                      </Button>
                      {rewardBank.scheduledSeconds > 0 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-11 text-violet-800"
                          onClick={unscheduleBankedRest}
                        >
                          Unschedule
                        </Button>
                      )}
                    </div>
                  </div>
                  {rewardBankGoalSeconds > 0 && (
                    <div
                      className="mt-3"
                      aria-label={`Reward Bank goal ${formatTime(rewardBank.totalSeconds)} of ${formatTime(rewardBankGoalSeconds)}`}
                    >
                      <div className="h-1.5 overflow-hidden rounded-full bg-violet-100">
                        <div
                          className="h-full bg-violet-500"
                          style={{
                            width: `${Math.min(100, (rewardBank.totalSeconds / rewardBankGoalSeconds) * 100)}%`,
                          }}
                        />
                      </div>
                      <div
                        className={`mt-1 text-xs ${rewardBankGoalReached ? "font-semibold text-emerald-700" : "text-violet-700"}`}
                      >
                        {rewardBankGoalReached
                          ? `Goal reached · ${formatTime(rewardBankGoalSeconds)}`
                          : `${formatTime(rewardBank.totalSeconds)} / ${formatTime(rewardBankGoalSeconds)} goal`}
                      </div>
                    </div>
                  )}
                  {settings.flowmodoroAutoScheduleBankedRest && (
                    <div className="mt-2 text-xs font-medium text-violet-800">
                      Auto-fill is on for Session setup.
                    </div>
                  )}
                </div>

                <div className="ts-duration-fields space-y-4">
                  <div className="ts-duration-mode">
                    <h2 className="text-lg sm:text-xl font-semibold">Session Duration</h2>
                    <div className="flex items-center gap-2 mb-2">
                      <Button
                        size="sm"
                        variant={durationType === "duration" ? "default" : "outline"}
                        onClick={() => {
                          if (!isTimerActive) setSessionPlanFrozen(false);
                          setDurationType("duration");
                        }}
                        className="h-9 text-sm flex-1 sm:flex-none"
                      >Set Duration</Button>
                      <Button
                        size="sm"
                        variant={durationType === "endTime" ? "default" : "outline"}
                        onClick={() => {
                          if (!isTimerActive) setSessionPlanFrozen(false);
                          setDurationType("endTime");
                        }}
                        className="h-9 text-sm flex-1 sm:flex-none"
                      >Set End Time</Button>
                    </div>
                  </div>
                  {durationType === "duration" ? (
                    <div className="grid grid-cols-2 gap-4 sm:flex sm:flex-wrap sm:items-center sm:gap-6">
                      <div className="flex items-center space-x-2">
                        <Label htmlFor="hours" className="text-sm font-medium">
                          Hours:
                        </Label>
                        <Input
                          id="hours"
                          type="number"
                          min="0"
                          max="12"
                          value={totalHours}
                          onChange={(e) => {
                            if (!isTimerActive) setSessionPlanFrozen(false);
                            const value = e.target.value;
                            // Allow empty string during editing
                            if (value === "") {
                              setTotalHours(0);
                            } else {
                              setTotalHours(Number.parseInt(value) || 0);
                            }
                          }}
                          onBlur={(e) => {
                            // Ensure valid value on blur
                            const value = Number.parseInt(e.target.value) || 0;
                            setTotalHours(Math.max(0, Math.min(12, value)));
                          }}
                          className="w-20 h-9 text-sm"
                        />
                      </div>
                      <div className="flex items-center space-x-2">
                        <Label
                          htmlFor="minutes"
                          className="text-sm font-medium"
                        >
                          Minutes:
                        </Label>
                        <Input
                          id="minutes"
                          type="number"
                          min="0"
                          max="59"
                          value={totalMinutes}
                          onChange={(e) => {
                            if (!isTimerActive) setSessionPlanFrozen(false);
                            const value = e.target.value;
                            // Allow empty string during editing
                            if (value === "") {
                              setTotalMinutes(0);
                            } else {
                              setTotalMinutes(Number.parseInt(value) || 0);
                            }
                          }}
                          onBlur={(e) => {
                            // Ensure valid value on blur
                            const value = Number.parseInt(e.target.value) || 0;
                            setTotalMinutes(Math.max(0, Math.min(59, value)));
                          }}
                          className="w-20 h-9 text-sm"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center space-x-2">
                      <Label htmlFor="end-time" className="text-sm font-medium">
                        End Time:
                      </Label>
                      <Input
                        id="end-time"
                        type="time"
                        value={endTime}
                        onChange={(e) => {
                          if (!isTimerActive) setSessionPlanFrozen(false);
                          setEndTime(e.target.value);
                        }}
                        className="w-32 h-9 text-sm"
                      />
                    </div>
                  )}
                  <div className="text-sm text-gray-600 bg-gray-50 p-3 rounded-lg">
                    Total session:{" "}
                    <span className="font-semibold">
                      {formatMinutesHM(totalSessionMinutes)}
                    </span>{" "}
                    ({totalSessionMinutes} min)
                  </div>
                </div>
                <div className="ts-plan-editor space-y-4">

                <div className="ts-session-activities space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h2 className="text-lg sm:text-xl font-semibold">
                      Activities
                    </h2>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleDistributeEqually}
                        className="h-8 text-xs"
                      >
                        Distribute
                      </Button>
                      <Badge
                        variant={
                          Math.abs(totalPercentage - 100) < 0.1
                            ? "default"
                            : "destructive"
                        }
                        className="text-xs"
                      >
                        Total: {Math.round(totalPercentage)}%
                      </Badge>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setCurrentPage("spider")}
                        className="h-8 text-xs"
                      >
                        Spider
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-3">
                    {activities
                      .filter((activity) => !activity.isRewardRest)
                      .map((activity) => (
                        <div
                          key={activity.id}
                          className={`ts-session-activity-row border rounded-lg bg-white p-3 ${activity.parentActivityId ? "ml-5 border-l-4" : ""}`}
                          data-testid={`session-activity-${activity.id}`}
                          data-parent-activity-id={activity.parentActivityId}
                          data-allocation-source="authoritative-session-state"
                        >
                          {/* First Row: Color + Name + Lock + Delete */}
                          <div className="ts-activity-identity flex items-center gap-3 mb-3">
                            <button
                              className="w-8 h-8 rounded-full border-2 border-gray-300 hover:scale-110 transition-transform flex-shrink-0"
                              aria-label={`Change ${activity.name} color`}
                              title={`Change ${activity.name} color`}
                              style={{ backgroundColor: activity.color }}
                              onClick={() => {
                                // Simple random color change - no complex picker
                                const colorPalette = [
                                  "hsl(220, 70%, 50%)", // blue
                                  "hsl(120, 60%, 50%)", // green
                                  "hsl(280, 60%, 50%)", // purple
                                  "hsl(0, 70%, 50%)", // red
                                  "hsl(60, 80%, 50%)", // yellow
                                  "hsl(320, 60%, 50%)", // pink
                                  "hsl(250, 70%, 50%)", // indigo
                                ];
                                const newColor =
                                  colorPalette[
                                    Math.floor(
                                      Math.random() * colorPalette.length,
                                    )
                                  ];
                                updateActivityColor(activity.id, newColor);
                              }}
                            />

                            <Input
                              value={activity.name}
                              onChange={(e) =>
                                updateActivityName(activity.id, e.target.value)
                              }
                              onBlur={(e) => {
                                // If name is empty on blur, set default
                                if (!e.target.value.trim()) {
                                  updateActivityName(
                                    activity.id,
                                    "New Activity",
                                  );
                                }
                              }}
                              className="flex-1 h-9 text-sm"
                              placeholder="Activity name"
                            />

                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => toggleLockActivity(activity.id)}
                              aria-label={`${activity.isLocked ? "Unlock" : "Lock"} ${activity.name}`}
                              className="h-9 w-9 p-0 flex-shrink-0"
                            >
                              <Icon
                                name={activity.isLocked ? "lock" : "unlock"}
                                className={`h-4 w-4 ${activity.isLocked ? "text-red-500" : ""}`}
                              />
                            </Button>

                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => removeActivity(activity.id)}
                              aria-label={`Delete ${activity.name}`}
                              disabled={activities.length === 1}
                              className="h-9 w-9 p-0 flex-shrink-0"
                            >
                              <Icon name="trash2" className="h-4 w-4" />
                            </Button>
                          </div>

                          {/* Second Row: Percentage + Minutes */}
                          <div className="ts-activity-allocation flex items-center justify-center gap-6">
                            <div className="flex items-center gap-2">
                              <Input
                                aria-label={`${activity.name} percentage`}
                                type="number"
                                min="0"
                                max="100"
                                step="1"
                                value={Math.round(activity.percentage)}
                                onChange={(e) => {
                                  const value = e.target.value;
                                  // Allow empty string during editing
                                  if (value === "") {
                                    updateAndScalePercentages(activity.id, 0);
                                  } else {
                                    updateAndScalePercentages(
                                      activity.id,
                                      Number.parseFloat(value) || 0,
                                    );
                                  }
                                }}
                                onBlur={(e) => {
                                  // Ensure valid value on blur
                                  const value =
                                    Number.parseFloat(e.target.value) || 0;
                                  updateAndScalePercentages(
                                    activity.id,
                                    Math.max(0, Math.min(100, value)),
                                  );
                                }}
                                className="w-20 h-9 text-sm text-center"
                                disabled={
                                  activity.isLocked ||
                                  activity.countUp ||
                                  Boolean(activity.parentActivityId)
                                }
                              />
                              <span className="text-sm text-gray-600 font-medium">
                                %
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              <Input
                                aria-label={`${activity.name} minutes`}
                                type="number"
                                min="0"
                                step="1"
                                value={
                                  (activity as any).durationDraft !== undefined
                                    ? (activity as any).durationDraft
                                    : activity.duration
                                }
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === "") {
                                    setActivities((prev) =>
                                      prev.map((a) =>
                                        a.id === activity.id
                                          ? { ...a, durationDraft: "" }
                                          : a,
                                      ),
                                    );
                                    return;
                                  }
                                  const num = Number.parseInt(val);
                                  if (Number.isNaN(num) || num < 0) return;
                                  // Store draft for user editing
                                  setActivities((prev) =>
                                    prev.map((a) =>
                                      a.id === activity.id
                                        ? { ...a, durationDraft: num }
                                        : a,
                                    ),
                                  );
                                  // Instant rebalance (pre-session only). Use draft minutes.
                                  rebalanceAfterManualMinutes(activity.id, num);
                                }}
                                onBlur={(e) => {
                                  const draft = (activity as any).durationDraft;
                                  if (draft === "" || draft === undefined) {
                                    // nothing to commit
                                    setActivities((prev) =>
                                      prev.map((a) => {
                                        if (a.id === activity.id) {
                                          const { durationDraft, ...rest } =
                                            a as any;
                                          return rest;
                                        }
                                        return a;
                                      }),
                                    );
                                    return;
                                  }
                                  const totalMins =
                                    calculateTotalSessionMinutes();
                                  const newDur = Math.max(
                                    0,
                                    Math.min(draft, totalMins || draft),
                                  );
                                  rebalanceAfterManualMinutes(
                                    activity.id,
                                    newDur,
                                  );
                                  setActivities((prev) =>
                                    prev.map((a) =>
                                      a.id === activity.id
                                        ? (() => {
                                            const { durationDraft, ...rest } =
                                              a as any;
                                            return rest;
                                          })()
                                        : a,
                                    ),
                                  );
                                }}
                                className="w-20 h-9 text-sm text-center"
                                disabled={
                                  activity.isLocked ||
                                  activity.countUp ||
                                  Boolean(activity.parentActivityId)
                                }
                              />
                              <span className="text-sm text-gray-600 font-medium">
                                min
                              </span>
                            </div>
                          </div>

                          <div className="ts-activity-tags mt-3 flex justify-start">
                            <ActivityTagButton
                              activityName={activity.name}
                              assignedTags={activity.tags}
                              tags={canonicalTags}
                              onClick={() =>
                                setTagPickerTarget({
                                  mode: "session",
                                  activityId: activity.id,
                                })
                              }
                            />
                          </div>

                          {/* Third Row: Count Up Timer Checkbox */}
                          {!activity.parentActivityId && (
                            <div className="ts-activity-countup flex items-center justify-center gap-2 mt-3">
                              <input
                                type="checkbox"
                                id={`countup-${activity.id}`}
                                className="w-4 h-4"
                                checked={activity.countUp || false}
                                onChange={() =>
                                  toggleCountUpActivity(activity.id)
                                }
                              />
                              <label
                                htmlFor={`countup-${activity.id}`}
                                className="text-sm text-gray-600 font-medium"
                              >
                                Count up
                              </label>
                              {activity.countUp && (
                                <span className="text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded-full ml-2">
                                  Excluded from % calculation
                                </span>
                              )}
                            </div>
                          )}
                          {!activity.parentActivityId &&
                            !activity.countUp &&
                            !activity.isRewardRest && (
                              <Button
                                type="button"
                                variant="outline"
                                className="ts-activity-sub-action mt-3 h-11 w-full text-sm"
                                aria-label="Add sub-activity"
                                title="Add sub-activity"
                                onClick={() =>
                                  setSubActivityDialog({
                                    isOpen: true,
                                    parentId: activity.id,
                                    childId: "",
                                    requestedSeconds: 0,
                                  })
                                }
                              >
                                <Icon name="plus" className="mr-2 h-4 w-4" />
                                Sub
                              </Button>
                            )}
                          {activity.parentActivityId && (
                            <Button
                              type="button"
                              variant="outline"
                              className="ts-activity-sub-action mt-3 h-11 w-full text-sm"
                              aria-label="Add time to sub-activity"
                              title="Add time to sub-activity"
                              onClick={() =>
                                setSubActivityDialog({
                                  isOpen: true,
                                  parentId: activity.parentActivityId!,
                                  childId: activity.id,
                                  requestedSeconds: 0,
                                })
                              }
                            >
                              <Icon name="plus" className="mr-2 h-4 w-4" />
                              Add time
                            </Button>
                          )}
                        </div>
                      ))}
                  </div>
                  <SessionTaskPicker
                    disabled={isTimerActive}
                    selectedOccurrenceIds={activities
                      .map((activity) => activity.taskOccurrenceId)
                      .filter(Boolean)}
                    onSelect={addTaskOccurrenceToSession}
                  />
                  <Button
                    variant="outline"
                    onClick={() => addActivity()}
                    className="w-full bg-transparent h-10 text-sm"
                  >
                    <Icon name="plus" className="h-5 w-5 mr-2" />
                    Add Activity
                  </Button>
                  <SessionPlanningTools
                    activities={activities}
                    totalMinutes={calculateTotalSessionMinutes()}
                    disabled={!controller.isController || isTimerActive || sessionPlanFrozen || sessionRewardEnabled || activities.some(activity => activity.isRewardRest)}
                    onLoad={(preset) => {
                      if (!controller.isController || isTimerActive || sessionPlanFrozen || sessionRewardEnabled || activitiesRef.current.some(activity => activity.isRewardRest)) throw new Error("Reset the Session and unschedule Reward Rest before replacing this draft.");
                      const next = instantiatePreset(preset, canonicalTags.map(tag => tag.id));
                      setDurationType("duration");
                      setTotalHours(Math.floor(preset.totalMinutes / 60));
                      setTotalMinutes(preset.totalMinutes % 60);
                      commitSessionActivities(applyPlannedDurations(next, preset.totalMinutes * 60));
                    }}
                    onFit={async () => {
                      const signature = JSON.stringify(activitiesRef.current);
                      const tasks = await timeSliceDb.taskOccurrences.toArray();
                      const remaining = Object.fromEntries(tasks.filter(task => task.status !== "completed" && task.status !== "missed").map(task => [task.id, Math.max(0, task.plannedDurationSeconds - task.actualFocusedSeconds)]));
                      if (signature !== JSON.stringify(activitiesRef.current)) throw new Error("The draft changed. Try Fit again.");
                      const source = activitiesRef.current;
                      const fitted = fitSelectedWork(source, remaining);
                      if (!window.confirm(`Fit Session to ${fitted.totalMinutes} minutes of selected work? Before: ${calculateTotalSessionMinutes()} min. After: ${fitted.totalMinutes} min in Set Duration mode. Task estimates provide weights; other activities keep their current minute weight. This changes the duration and allocation of this draft only.`)) return;
                      if (!timerController.getSnapshot().isController || isTimerActive || sessionPlanFrozen || sessionRewardEnabled || signature !== JSON.stringify(activitiesRef.current)) throw new Error("The Session is no longer editable. Nothing was fitted.");
                      setDurationType("duration");
                      setTotalHours(Math.floor(fitted.totalMinutes / 60));
                      setTotalMinutes(fitted.totalMinutes % 60);
                      commitSessionActivities(applyPlannedDurations(source.map((activity, index) => ({ ...activity, percentage: fitted.percentages[index] })), fitted.totalMinutes * 60));
                    }}
                  />
                </div>

                </div>
                <div className="ts-session-start-wrap flex justify-center pt-6">
                  <Button
                    size="lg"
                    onClick={startSession}
                    disabled={
                      Math.abs(totalPercentage - 100) > 0.1 ||
                      (sessionRewardEnabled &&
                        (!sessionRewardDraftFeasibility.feasible ||
                          rewardBank.scheduledSeconds > 0))
                    }
                    className="w-full sm:w-auto px-8 py-4 text-lg h-12"
                  >
                    <Icon name="play" className="h-6 w-6 mr-3" />
                    Start Session
                  </Button>
                </div>
                <div className="ts-session-allocation space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg sm:text-xl font-semibold">
                      Time Allocation
                    </h2>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setSettings((s) => ({
                          ...s,
                          showTimeAllocationPanel: !s.showTimeAllocationPanel,
                        }))
                      }
                      className="h-8 text-xs"
                    >
                      {settings.showTimeAllocationPanel ? "Hide" : "Show"}
                    </Button>
                  </div>
                  {settings.showTimeAllocationPanel && (
                    <>
                      {/* RPG Balance Chart button removed for simplified UI */}
                      {(() => {
                        const rpgBalance = getRPGBalance();
                        const usedTagIds = new Set<string>([
                          ...activities.flatMap((a) => a.tags || []),
                          ...dailyActivities.flatMap((a) => a.tags || []),
                          ...activityTemplates.flatMap((t) => t.tags || []),
                        ]);
                        const customTagNames = new Set(
                          (customTags || []).map((t) => t.toLowerCase()),
                        );
                        const hasAnyRelevantTags =
                          rpgBalance.current.length > 0;
                        const statsToUse =
                          usedTagIds.size > 0
                            ? rpgBalance.current.filter((s) =>
                                rpgTags.find(
                                  (rt) =>
                                    rt.name === s.tagName &&
                                    usedTagIds.has(rt.id),
                                ),
                              )
                            : rpgBalance.current.filter((s) =>
                                customTagNames.has(s.tagName.toLowerCase()),
                              );
                        const suggestedToUse =
                          usedTagIds.size > 0
                            ? rpgBalance.suggested.filter((s) =>
                                rpgTags.find(
                                  (rt) =>
                                    rt.name === s.tagName &&
                                    usedTagIds.has(rt.id),
                                ),
                              )
                            : rpgBalance.suggested.filter((s) =>
                                customTagNames.has(s.tagName.toLowerCase()),
                              );
                        if (!hasAnyRelevantTags) {
                          return (
                            <div className="text-sm text-gray-600 bg-gray-50 p-3 rounded-md">
                              No tags yet. Create tags in Manage Activities or
                              add some to activities to see the chart.
                            </div>
                          );
                        }
                        const finalStats = statsToUse.length
                          ? statsToUse
                          : rpgBalance.current;
                        const finalSuggested = suggestedToUse.length
                          ? suggestedToUse
                          : rpgBalance.suggested;
                        return (
                          <RPGStatsChart
                            stats={finalStats}
                            suggestedStats={finalSuggested}
                            activities={activities}
                            dailyActivities={dailyActivities}
                            rpgTags={rpgTags}
                            size={600}
                          />
                        );
                      })()}
                    </>
                  )}
                  <div
                    className="relative h-16 sm:h-12 bg-gray-200 rounded-lg overflow-hidden flex touch-none"
                    onPointerDown={handleBarDrag}
                    data-testid="allocation-slider"
                  >
                    {activities
                      .filter((activity) => !activity.countUp)
                      .map((activity) => (
                        <div
                          key={activity.id}
                          className="h-full flex items-center justify-center text-white font-medium text-sm transition-all duration-200 pointer-events-none"
                          style={{
                            width: `${activity.percentage}%`,
                            backgroundColor: activity.color,
                          }}
                        >
                          {settings.showAllocationPercentage &&
                            activity.percentage > 10 &&
                            (() => {
                              const p = activity.percentage || 0;
                              if (p === 0) return "0%";
                              const display = Math.max(1, Math.ceil(p));
                              return `${display}%`;
                            })()}
                        </div>
                      ))}
                    {activities
                      .filter((activity) => !activity.countUp)
                      .slice(0, -1)
                      .map((_, index) => {
                        const nonCountUpActivities = activities.filter(
                          (activity) => !activity.countUp,
                        );
                        const position = nonCountUpActivities
                          .slice(0, index + 1)
                          .reduce((sum, a) => sum + a.percentage, 0);
                        const isDividerLocked =
                          nonCountUpActivities[index].isLocked &&
                          nonCountUpActivities[index + 1] &&
                          nonCountUpActivities[index + 1].isLocked;
                        return (
                          <div
                            key={index}
                            className={`absolute top-0 w-2 h-full transform -translate-x-1/2
                            ${
                              isDividerLocked
                                ? "bg-slate-600/75 cursor-not-allowed"
                                : "bg-white/50 border-x border-slate-400/50 cursor-col-resize"
                            }`}
                            style={{ left: `${position}%` }}
                          />
                        );
                      })}
                  </div>
                </div>
                  <div className="ts-session-goal rounded-xl border border-violet-200 bg-violet-50 p-3">
                    <label className="flex min-h-11 items-center justify-between gap-3">
                      <span>
                        <strong className="block text-sm text-violet-950">
                          Session Reward Goal
                        </strong>
                        <span className="block text-xs text-violet-700">
                          Earn a protected rest activity by completing planned
                          countdown work.
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        className="h-5 w-5"
                        checked={sessionRewardEnabled}
                        disabled={isTimerActive}
                        onChange={(event) => {
                          setSessionRewardEnabled(event.target.checked);
                          if (!event.target.checked) {
                            setSessionRewardMinutesDraft("");
                            setSessionRewardMode("reserved");
                          }
                        }}
                        aria-label="Enable Session Reward Goal"
                      />
                    </label>
                    {sessionRewardEnabled && (
                      <div className="mt-3 space-y-3 border-t border-violet-200 pt-3">
                        <label className="block text-sm font-semibold text-violet-950">
                          Reward Rest goal (minutes)
                          <Input
                            type="number"
                            inputMode="numeric"
                            min="1"
                            max={Math.max(1, totalSessionMinutes - 1)}
                            value={sessionRewardMinutesDraft}
                            onChange={(event) =>
                              setSessionRewardMinutesDraft(event.target.value)
                            }
                            placeholder="e.g. 60"
                            className="mt-1 h-11 bg-white text-base"
                          />
                        </label>
                        <div
                          className="grid grid-cols-2 gap-2"
                          role="radiogroup"
                          aria-label="Reward allocation mode"
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={sessionRewardMode === "reserved"}
                            className={
                              "min-h-11 rounded-lg border px-2 text-sm font-semibold " +
                              (sessionRewardMode === "reserved"
                                ? "border-violet-600 bg-violet-600 text-white"
                                : "border-violet-200 bg-white text-violet-900")
                            }
                            onClick={() => setSessionRewardMode("reserved")}
                          >
                            Reserved slot
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={sessionRewardMode === "live"}
                            className={
                              "min-h-11 rounded-lg border px-2 text-sm font-semibold " +
                              (sessionRewardMode === "live"
                                ? "border-violet-600 bg-violet-600 text-white"
                                : "border-violet-200 bg-white text-violet-900")
                            }
                            onClick={() => setSessionRewardMode("live")}
                          >
                            Live fill
                          </button>
                        </div>
                        {sessionRewardDraftSeconds > 0 && (
                          <div
                            className={
                              "rounded-lg p-3 text-sm " +
                              (sessionRewardDraftFeasibility.feasible
                                ? "bg-white text-slate-700"
                                : "border border-amber-300 bg-amber-50 text-amber-900")
                            }
                            role="status"
                          >
                            <div className="grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums">
                              <span>Focused work</span>
                              <strong className="text-right">
                                {formatTime(
                                  Math.max(
                                    0,
                                    totalSessionMinutes * 60 -
                                      sessionRewardDraftSeconds,
                                  ),
                                )}
                              </strong>
                              <span>Reward Rest</span>
                              <strong className="text-right">
                                {formatTime(sessionRewardDraftSeconds)}
                              </strong>
                              <span>Earning pace</span>
                              <strong className="text-right">
                                {sessionRewardDraftSeconds > 0
                                  ? (
                                      Math.max(
                                        0,
                                        totalSessionMinutes * 60 -
                                          sessionRewardDraftSeconds,
                                      ) / sessionRewardDraftSeconds
                                    ).toFixed(2) + " work : 1 rest"
                                  : "—"}
                              </strong>
                            </div>
                            {!sessionRewardDraftFeasibility.feasible && (
                              <div className="mt-3 flex items-center justify-between gap-3">
                                <span className="text-xs">
                                  Maximum fundable goal:{" "}
                                  {formatTime(
                                    sessionRewardDraftFeasibility.fittedSeconds,
                                  )}
                                </span>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="min-h-11 shrink-0 bg-white"
                                  disabled={
                                    sessionRewardDraftFeasibility.fittedSeconds <
                                    60
                                  }
                                  onClick={() =>
                                    setSessionRewardMinutesDraft(
                                      String(
                                        Math.floor(
                                          sessionRewardDraftFeasibility.fittedSeconds /
                                            60,
                                        ),
                                      ),
                                    )
                                  }
                                >
                                  Fit goal
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                        {rewardBank.scheduledSeconds > 0 && (
                          <p className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                            Unschedule the existing Bank-funded Reward Rest
                            before starting this reward contract.
                          </p>
                        )}
                        <p className="text-xs text-violet-700">
                          Quick Reserve earning and spending are disabled only
                          while this contract is running. The global Reward
                          Bank remains separate.
                        </p>
                      </div>
                    )}
                  </div>
                <div className="ts-session-tags">
                  <TagSectionBoundary
                    resetKey={`session-setup-ratios:${settings.tagRatioMetric}:${settings.tagMatchMode}:${settings.tagChartView}`}
                    onReset={() => setSessionTagSelection([])}
                  >
                    <TagRatioPanel
                      mode="session"
                      activities={sessionTagRatioActivities}
                      tags={canonicalTagWheelTags}
                      selectedTagIds={sessionTagSelection}
                      onSelectionChange={setSessionTagSelection}
                      metric={settings.tagRatioMetric}
                      matchMode={settings.tagMatchMode}
                      view={settings.tagChartView}
                      onMetricChange={(tagRatioMetric) =>
                        setSettings((current) => ({
                          ...current,
                          tagRatioMetric,
                          ...(tagRatioMetric === "plan" ||
                          tagRatioMetric === "actual"
                            ? { dailyTagWheelMetric: tagRatioMetric }
                            : {}),
                        }))
                      }
                      onMatchModeChange={(tagMatchMode) =>
                        setSettings((current) => ({ ...current, tagMatchMode }))
                      }
                      onViewChange={(tagChartView) =>
                        setSettings((current) => ({ ...current, tagChartView }))
                      }
                      rpgLevels={sessionTagRpg.levels}
                      historyError={sessionTagRpg.error}
                      rpgMinutesPerLevel={settings.tagRpgMinutesPerLevel}
                      onRpgMinutesPerLevelChange={(tagRpgMinutesPerLevel) =>
                        setSettings((current) => ({
                          ...current,
                          tagRpgMinutesPerLevel,
                        }))
                      }
                    />
                  </TagSectionBoundary>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </WorkspaceFrame>
    );

  return (
    <div className="ts-app min-h-screen bg-gray-50 p-2 sm:p-4 font-sans">
      {!controller.isController && (
        <div
          className="mx-auto mb-3 flex max-w-4xl items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          role="status"
        >
          <span>
            This TimeSlice window is view-only while another window controls the
            timer.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void timerController.takeOver()}
          >
            Take control
          </Button>
        </div>
      )}
      <div
        className={
          controller.isController
            ? undefined
            : "pointer-events-none select-none opacity-75"
        }
        aria-disabled={!controller.isController}
      >
        {mainContent}
      </div>
      <InsightsSheet
        open={insightsOpen}
        onClose={() => setInsightsOpen(false)}
        onManage={() => {
          setInsightsOpen(false);
          setTasksHubOpen(true);
        }}
      />
      <UnifiedOrganizer
        open={tasksHubOpen}
        onClose={() => setTasksHubOpen(false)}
        onTagsChanged={syncOrganizerTags}
        onTaskChanged={syncOrganizerTask}
        onDefinitionTagsChanged={syncOrganizerDefinitionTags}
      />
      {quickActionDialog.open && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/45 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-action-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget)
              setQuickActionDialog((previous) => ({
                ...previous,
                open: false,
              }));
          }}
        >
          <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 id="quick-action-title" className="text-lg font-bold">
                  Quick Action
                </h2>
                <p className="text-xs text-slate-600">
                  Time one interruption honestly, then choose what comes next.
                </p>
              </div>
              <button
                className="min-h-11 min-w-11 rounded-lg border text-xl"
                aria-label="Close Quick Action"
                onClick={() =>
                  setQuickActionDialog((previous) => ({
                    ...previous,
                    open: false,
                  }))
                }
              >
                ×
              </button>
            </div>
            <label className="mt-4 block space-y-1 text-sm font-semibold">
              Action
              <Input
                autoFocus
                value={quickActionDialog.name}
                onChange={(event) =>
                  setQuickActionDialog((previous) => ({
                    ...previous,
                    name: event.target.value,
                  }))
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter") startQuickAction();
                }}
                placeholder="What can you finish now?"
                className="min-h-12 text-base"
              />
            </label>
            {isTimerActive && (
              <div className="mt-4 space-y-2">
                <Label>Fund from Session</Label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    ["current", "Current task"],
                    ["vault", "Time Vault"],
                    ["next", "Next eligible"],
                    ["proportional", "Proportional"],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={quickActionDialog.fundingMode === value}
                      className={`min-h-11 rounded-lg border px-2 text-sm font-semibold ${
                        quickActionDialog.fundingMode === value
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "bg-white"
                      }`}
                      onClick={() =>
                        setQuickActionDialog((previous) => ({
                          ...previous,
                          fundingMode: value,
                        }))
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {quickActionDialog.fundingMode === "current" &&
                  activities[currentActivityIndex]?.priority && (
                    <label className="flex min-h-11 items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 text-sm">
                      <input
                        type="checkbox"
                        checked={quickActionDialog.allowProtectedCurrent}
                        onChange={(event) =>
                          setQuickActionDialog((previous) => ({
                            ...previous,
                            allowProtectedCurrent: event.target.checked,
                          }))
                        }
                      />
                      Allow the starred current task to fund this action
                    </label>
                  )}
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={quickActionDialog.remember}
                    onChange={(event) =>
                      setQuickActionDialog((previous) => ({
                        ...previous,
                        remember: event.target.checked,
                      }))
                    }
                  />
                  Remember this funding choice
                </label>
                <p className="text-xs text-slate-600">
                  Funded time keeps Predicted End fixed. If this source runs
                  out, the remaining action time becomes overtime.
                </p>
              </div>
            )}
            <button
              className="mt-4 min-h-12 w-full rounded-xl bg-amber-500 font-bold text-slate-950 disabled:opacity-40"
              disabled={!quickActionDialog.name.trim()}
              onClick={startQuickAction}
            >
              Start Quick Action
            </button>
          </div>
        </div>
      )}
      <DecisionCheckpoint
        open={decisionCheckpoint.open}
        reason={decisionCheckpoint.reason}
        opportunitySourceKey={decisionCheckpoint.sourceKey}
        foregroundBackgroundMs={decisionCheckpoint.foregroundBackgroundMs}
        currentSourceKeys={decisionCurrentSourceKeys}
        source={
          currentMode === "daily"
            ? "daily"
            : currentMode === "session"
              ? "session"
              : "single"
        }
        onClose={() =>
          setDecisionCheckpoint((previous) => ({ ...previous, open: false }))
        }
        onStart={handleDecisionStart}
      />
      <TagSectionBoundary
        resetKey={`${tagPickerTarget?.mode || "none"}:${tagPickerTarget?.activityId || "none"}`}
        onReset={() => setTagPickerTarget(null)}
      >
        <ActivityTagPicker
          open={Boolean(tagPickerTarget && tagPickerActivity)}
          activityName={tagPickerActivity?.name || "Activity"}
          assignedTags={tagPickerActivity?.tags || []}
          tags={canonicalTags}
          onToggle={toggleQuickTag}
          onCreate={createQuickTag}
          onClose={() => setTagPickerTarget(null)}
        />
      </TagSectionBoundary>
      <SessionSubActivitySheet
        open={subActivityDialog.isOpen}
        initialAutoSpread={activities.find((activity) => activity.id === subActivityDialog.parentId)?.autoSpreadSubActivities === true}
        familyRemainingSeconds={activities.filter((activity) =>
          (activity.id === subActivityDialog.parentId || activity.parentActivityId === subActivityDialog.parentId) && !activity.isCompleted,
        ).reduce((sum, activity) => sum + Math.max(0, Math.floor(activity.timeRemaining)), 0)}
        unfinishedChildCount={activities.filter((activity) => activity.parentActivityId === subActivityDialog.parentId && !activity.isCompleted).length}
        parentName={
          activities.find(
            (activity) => activity.id === subActivityDialog.parentId,
          )?.name || "Activity"
        }
        initialName={
          activities.find(
            (activity) => activity.id === subActivityDialog.childId,
          )?.name || ""
        }
        action={subActivityDialog.childId ? "increase" : "create"}
        preview={previewSubActivityFunding({
          activities,
          parentId: subActivityDialog.parentId,
          requestedSeconds: subActivityDialog.requestedSeconds,
        })}
        donorNames={Object.fromEntries(
          activities.map((activity) => [activity.id, activity.name]),
        )}
        existingNames={activities
          .filter(
            (activity) =>
              activity.parentActivityId === subActivityDialog.parentId,
          )
          .filter((activity) => activity.id !== subActivityDialog.childId)
          .map((activity) => activity.name)}
        onPreview={(requestedSeconds) =>
          setSubActivityDialog((previous) =>
            previous.requestedSeconds === requestedSeconds
              ? previous
              : { ...previous, requestedSeconds },
          )
        }
        onConfirm={createSessionSubActivity}
        onClose={() =>
          setSubActivityDialog({
            isOpen: false,
            parentId: "",
            childId: "",
            requestedSeconds: 0,
          })
        }
      />
      {/* Removed ColorPicker - using simple random colors instead */}
      <TimeAllocationDialog
        open={borrowModalState.isOpen}
        title="Borrow from Time Vault"
        activities={activities}
        vaultSeconds={vaultTime}
        sessionRevision={getSessionRevision()}
        sourceId="vault"
        targetId={borrowModalState.activityId}
        onClose={() => setBorrowModalState({ isOpen: false, activityId: "" })}
        onConfirm={commitAllocationPreview}
      />
      <TimeAllocationDialog
        open={siphonModalState.isOpen}
        title="Transfer time"
        activities={activities}
        vaultSeconds={vaultTime}
        sessionRevision={getSessionRevision()}
        sourceId={siphonModalState.sourceActivityId}
        targetId={
          siphonModalState.targetIsVault
            ? "vault"
            : siphonModalState.targetActivityId
        }
        onClose={() =>
          setSiphonModalState({
            isOpen: false,
            sourceActivityId: "",
            targetActivityId: "",
            targetIsVault: false,
          })
        }
        onConfirm={commitAllocationPreview}
      />
      <TimeAllocationDialog
        open={extraTimeFunding.isOpen}
        title="Fund activity time"
        activities={activities}
        vaultSeconds={vaultTime}
        sessionRevision={getSessionRevision()}
        operation="extra"
        sourceId={extraTimeFunding.source}
        targetId={extraTimeFunding.targetActivityId}
        initialSeconds={extraTimeFunding.requestedSeconds}
        onClose={() =>
          setExtraTimeFunding((previous) => ({ ...previous, isOpen: false }))
        }
        fundingChoice={{
          value: extraTimeFunding.source,
          onChange: (source) =>
            setExtraTimeFunding((previous) => ({ ...previous, source })),
          remember: extraTimeFunding.remember,
          onRememberChange: (remember) =>
            setExtraTimeFunding((previous) => ({ ...previous, remember })),
        }}
        onConfirm={(preview) => {
          const committed = commitAllocationPreview(preview);
          if (committed && extraTimeFunding.remember) {
            setSettings((previous) => ({
              ...previous,
              preferredExtraTimeSource: extraTimeFunding.source,
            }));
          }
          return committed;
        }}
      />
      {bankedRestDialogOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target)
              setBankedRestDialogOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="banked-rest-dialog-title"
            className="w-full rounded-t-2xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl sm:max-w-md sm:rounded-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="banked-rest-dialog-title"
                  className="text-lg font-semibold"
                >
                  Add banked Reward Rest
                </h2>
                <p className="mt-1 text-sm text-gray-600">
                  Available:{" "}
                  <strong>
                    {formatTime(flowmodoroState.relaxationVaultSeconds || 0)}
                  </strong>
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-11 w-11 p-0"
                aria-label="Close"
                onClick={() => setBankedRestDialogOpen(false)}
              >
                <Icon name="x" className="h-5 w-5" />
              </Button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <label className="text-sm font-medium">
                Rest minutes
                <Input
                  autoFocus
                  type="number"
                  inputMode="numeric"
                  min="0"
                  value={bankedRestMinutesDraft}
                  onChange={(event) =>
                    setBankedRestMinutesDraft(event.target.value)
                  }
                  className="mt-1 h-12 text-lg"
                />
              </label>
              <label className="text-sm font-medium">
                Rest seconds
                <Input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="59"
                  value={bankedRestSecondsDraft}
                  onChange={(event) =>
                    setBankedRestSecondsDraft(event.target.value)
                  }
                  className="mt-1 h-12 text-lg"
                />
              </label>
            </div>
            <p className="mt-3 text-xs text-gray-600">
              Non-starred countdown tasks donate proportionally. Locked tasks
              may donate; starred tasks remain protected.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <Button
                variant="outline"
                className="h-11"
                onClick={() => setBankedRestDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                className="h-11"
                disabled={
                  (Number.parseInt(bankedRestMinutesDraft || "0", 10) || 0) *
                    60 +
                    Math.min(
                      59,
                      Number.parseInt(bankedRestSecondsDraft || "0", 10) || 0,
                    ) <=
                    0 ||
                  !activities.some(
                    (activity) =>
                      !activity.isRewardRest &&
                      !activity.countUp &&
                      !activity.isCompleted &&
                      !activity.priority &&
                      (activity.percentage || 0) > 0,
                  )
                }
                onClick={() => {
                  const requestedSeconds =
                    Math.max(
                      0,
                      Number.parseInt(bankedRestMinutesDraft || "0", 10) || 0,
                    ) *
                      60 +
                    Math.max(
                      0,
                      Math.min(
                        59,
                        Number.parseInt(bankedRestSecondsDraft || "0", 10) || 0,
                      ),
                    );
                  if (scheduleBankedRest(requestedSeconds) > 0)
                    setBankedRestDialogOpen(false);
                }}
              >
                Schedule rest
              </Button>
            </div>
          </div>
        </div>
      )}
      {addActivityModalState.isOpen && (
        <AddActivityModal
          isOpen={addActivityModalState.isOpen}
          allowRepeatAdd={!isTimerActive || currentMode === "daily"}
          onClose={() => setAddActivityModalState({ isOpen: false })}
          onAdd={handleAddActivityWithName}
          existingColors={[
            ...activities.map((a) => String(a.color)).filter(Boolean),
            ...dailyActivities.map((a) => String(a.color)).filter(Boolean),
          ]}
          templates={activityTemplates}
          onSaveTemplate={saveActivityTemplate}
          customCategories={customCategories}
          customTags={customTags}
          onAddCategory={(name) => upsertCategory(name)}
          rpgTags={rpgTags}
          onAddRPGTag={(name, color) => {
            // Reuse addRPGTag with generated color if not supplied
            const c =
              color || `hsl(${Math.floor(Math.random() * 360)}, 70%, 50%)`;
            addRPGTag(name, c);
          }}
          onAddCustomTag={(nm) => upsertTag(nm)}
          onBulkAdd={handleBulkAddActivities}
          existingNames={(currentMode === "daily"
            ? dailyActivities
            : activities
          ).map((activity) => activity.name)}
        />
      )}

      {/* Step 15: Activity Settings Modal */}
      {activitySettingsModal.isOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full max-h-[80vh] overflow-y-auto">
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold">Activity Settings</h3>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0"
                  onClick={closeActivitySettings}
                >
                  <Icon name="x" className="h-4 w-4" />
                </Button>
              </div>

              {activitySettingsModal.activityData && (
                <ActivitySettingsForm
                  activity={activitySettingsModal.activityData}
                  onSave={saveActivitySettings}
                  onDelete={deleteActivityFromSettings}
                  onCancel={closeActivitySettings}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Daily Activity Edit Modal */}
      {dailyActivityEditModal.isOpen && (
        <DailyActivityEditModal
          isOpen={dailyActivityEditModal.isOpen}
          onClose={closeDailyActivityEdit}
          activity={dailyActivityEditModal.activityData}
          onSave={saveDailyActivityEdit}
          onDelete={deleteDailyActivityFromEdit}
          isNewActivity={dailyActivityEditModal.isNewActivity}
        />
      )}
    </div>
  );
}

// Step 15: Activity Settings Form Component
const ActivitySettingsForm = ({ activity, onSave, onDelete, onCancel }) => {
  const [formData, setFormData] = useState({
    name: activity.name || "",
    color: activity.color || "hsl(220, 70%, 50%)", // Use HSL like the activities
    duration: activity.duration || 60,
    startTime: activity.startTime || "",
    endTime: activity.endTime || "",
  });

  // Use HSL colors that match the system
  const colorOptions = [
    { name: "Blue", value: "hsl(220, 70%, 50%)" },
    { name: "Green", value: "hsl(120, 60%, 50%)" },
    { name: "Purple", value: "hsl(280, 60%, 50%)" },
    { name: "Red", value: "hsl(0, 70%, 50%)" },
    { name: "Yellow", value: "hsl(60, 80%, 50%)" },
    { name: "Pink", value: "hsl(320, 60%, 50%)" },
    { name: "Indigo", value: "hsl(250, 70%, 50%)" },
    { name: "Orange", value: "hsl(30, 80%, 50%)" },
    { name: "Teal", value: "hsl(180, 60%, 50%)" },
    { name: "Cyan", value: "hsl(200, 70%, 50%)" },
    { name: "Lime", value: "hsl(90, 60%, 50%)" },
    { name: "Emerald", value: "hsl(160, 60%, 50%)" },
  ];

  const handleSave = () => {
    if (!formData.name.trim()) return;

    // Calculate new percentage based on duration
    const newPercentage = (formData.duration / (24 * 60)) * 100;

    onSave({
      ...activity,
      ...formData,
      percentage: Math.round(newPercentage * 10) / 10,
      name: formData.name.trim(),
    });
  };

  const handleDelete = () => {
    if (confirm(`Are you sure you want to delete "${activity.name}"?`)) {
      onDelete(activity.id);
    }
  };

  return (
    <div className="space-y-4">
      {/* Activity Name */}
      <div>
        <Label htmlFor="activity-name" className="text-sm font-medium">
          Activity Name
        </Label>
        <Input
          id="activity-name"
          value={formData.name}
          onChange={(e) =>
            setFormData((prev) => ({ ...prev, name: e.target.value }))
          }
          placeholder="Enter activity name"
          className="mt-1"
        />
      </div>

      {/* Color Selection */}
      <div>
        <Label className="text-sm font-medium">Color</Label>
        <div className="grid grid-cols-6 gap-2 mt-2">
          {colorOptions.map((colorOption) => (
            <button
              key={colorOption.value}
              className={`w-8 h-8 rounded-full border-2 hover:scale-110 transition-transform ${
                formData.color === colorOption.value
                  ? "border-gray-600 ring-2 ring-blue-200"
                  : "border-gray-300"
              }`}
              style={{ backgroundColor: colorOption.value }}
              onClick={() =>
                setFormData((prev) => ({ ...prev, color: colorOption.value }))
              }
              title={colorOption.name}
            />
          ))}
        </div>
      </div>

      {/* Duration */}
      <div>
        <Label htmlFor="activity-duration" className="text-sm font-medium">
          Duration (minutes)
        </Label>
        <Input
          id="activity-duration"
          type="number"
          min="5"
          max="720"
          value={formData.duration}
          onChange={(e) =>
            setFormData((prev) => ({
              ...prev,
              duration: Number(e.target.value) || 60,
            }))
          }
          className="mt-1"
        />
        <div className="text-xs text-gray-500 mt-1">
          {Math.floor(formData.duration / 60)}h {formData.duration % 60}m (
          {Math.round((formData.duration / (24 * 60)) * 100 * 10) / 10}% of day)
        </div>
      </div>

      {/* Optional Time Window Overrides */}
      <div>
        <Label className="text-sm font-medium">
          Time Window Overrides (optional)
        </Label>
        <div className="grid grid-cols-2 gap-2 mt-2">
          <div>
            <Label htmlFor="activity-start-time" className="text-xs">
              Start Time
            </Label>
            <Input
              id="activity-start-time"
              type="time"
              value={formData.startTime}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, startTime: e.target.value }))
              }
              className="mt-1"
            />
          </div>
          <div>
            <Label htmlFor="activity-end-time" className="text-xs">
              End Time
            </Label>
            <Input
              id="activity-end-time"
              type="time"
              value={formData.endTime}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, endTime: e.target.value }))
              }
              className="mt-1"
            />
          </div>
        </div>
        <div className="text-xs text-gray-500 mt-1">
          Overrides template window for this activity when filtering is enabled.
        </div>
      </div>

      {/* Activity Status Info */}
      <div className="bg-gray-50 p-3 rounded-lg">
        <div className="text-sm text-gray-600">Current Status</div>
        <div className="flex items-center gap-2 mt-1">
          <div
            className="w-3 h-3 rounded-full"
            style={{ backgroundColor: activity.color }}
          ></div>
          <span className="font-medium">
            {activity.status === "completed"
              ? "✓ Completed"
              : activity.status === "active"
                ? "Currently Active"
                : "Scheduled"}
          </span>
        </div>
        {activity.timeSpent > 0 && (
          <div className="text-xs text-gray-500 mt-1">
            Time spent: {Math.floor(activity.timeSpent / 60)}h{" "}
            {activity.timeSpent % 60}m
          </div>
        )}
      </div>

      {/* Action Buttons */}
      <div className="flex items-center justify-between pt-4 border-t">
        <Button
          variant="outline"
          size="sm"
          onClick={handleDelete}
          className="text-red-600 border-red-200 hover:bg-red-50"
        >
          <Icon name="trash2" className="h-4 w-4 mr-2" />
          Delete Activity
        </Button>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={handleSave}
            disabled={!formData.name.trim()}
          >
            Save Changes
          </Button>
        </div>
      </div>
    </div>
  );
};
