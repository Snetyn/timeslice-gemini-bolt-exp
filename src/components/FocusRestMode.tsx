import { useId, useState } from "react";
import {
  focusDurationUntil,
  focusRemainingMs,
  focusCanContinue,
  focusRestBusy,
  restAvailable,
  type FocusRestRun,
} from "../domain/focusRest";
import type { FlowRewardState, FlowBreakSource } from "../domain/flowRewards";

type Settings = {
  flowmodoroRatio: number;
  flowmodoroQuickReserveMinutes: number;
  flowmodoroRelaxationVaultMaxMinutes: number;
  flowmodoroBankGoalMinutes: number;
  flowmodoroFocusRestDisplay?: "circle" | "bar" | "yin-yang";
  flowmodoroFocusRestFillStyle?: "ticked" | "fluid";
  flowmodoroFocusRestShowMainTimer?: boolean;
  flowmodoroFocusRestShowActivityCounter?: boolean;
  flowmodoroFocusRestShowQuickCounter?: boolean;
  flowmodoroFocusRestShowBankCounter?: boolean;
};
type Props = {
  run: FocusRestRun;
  flow: FlowRewardState;
  settings: Settings;
  readOnly: boolean;
  blocked: boolean;
  onAction: (
    action: "start" | "switch" | "pause" | "reset" | "finish",
    value?: number | FlowBreakSource | null,
  ) => void;
  onSettingsChange: (patch: Partial<Settings>) => void;
};
const duration = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(seconds / 3600),
    m = Math.floor((seconds % 3600) / 60),
    s = seconds % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
};

export function FocusRestMode({
  run,
  flow,
  settings,
  readOnly,
  blocked,
  onAction,
  onSettingsChange,
}: Props) {
  const id = useId().replace(/:/g, "");
  const [setupMode, setSetupMode] = useState<"open" | "duration" | "end">(
    "open",
  );
  const [hours, setHours] = useState(
    String(Math.floor(run.workTotalMs / 3600000)),
  );
  const [minutes, setMinutes] = useState(
    String(run.workTotalMs > 0 ? Math.floor(run.workTotalMs / 60000) % 60 : 25),
  );
  const [endTime, setEndTime] = useState("");
  const [source, setSource] = useState<FlowBreakSource>("reserve");
  const showMainTimer = settings.flowmodoroFocusRestShowMainTimer !== false;
  const showActivity =
    settings.flowmodoroFocusRestShowActivityCounter !== false;
  const showQuick = settings.flowmodoroFocusRestShowQuickCounter !== false;
  const showBank = settings.flowmodoroFocusRestShowBankCounter !== false;
  const visibleCounters =
    Number(showActivity) + Number(showQuick) + Number(showBank);
  const showSelectedBalance =
    source === "reserve"
      ? showQuick
      : source === "vault"
        ? showBank
        : showQuick && showBank;
  const busy = focusRestBusy(run),
    rest = run.phase === "rest";
  const now = Math.max(Date.now(), run.lastObservedAtMs);
  const inputDuration =
    setupMode === "open"
      ? null
      : setupMode === "end"
        ? focusDurationUntil(endTime, now)
        : hours.trim() &&
            minutes.trim() &&
            Number.isInteger(Number(hours)) &&
            Number.isInteger(Number(minutes)) &&
            Number(hours) >= 0 &&
            Number(hours) <= 23 &&
            Number(minutes) >= 0 &&
            Number(minutes) < 60
          ? (Number(hours) * 60 + Number(minutes)) * 60000
          : null;
  const valid =
    setupMode === "open" ||
    (inputDuration !== null && inputDuration > 0 && inputDuration <= 86400000);
  const idle = run.status === "idle";
  const open = idle ? setupMode === "open" : run.openEnded === true;
  const remaining = idle
    ? inputDuration || 0
    : run.workFinished
      ? 0
      : focusRemainingMs(run);
  const available = restAvailable(flow, source);
  const restMs = rest ? run.restRemainingMs : available * 1000;
  const ratio = busy ? run.config.ratio : settings.flowmodoroRatio || 5;
  const quickLimit = busy
    ? run.config.quickReserveCapSeconds
    : settings.flowmodoroQuickReserveMinutes * 60;
  const bankLimit = busy
    ? run.config.vaultCapSeconds
    : settings.flowmodoroRelaxationVaultMaxMinutes * 60;
  const bankGoal = Math.max(0, settings.flowmodoroBankGoalMinutes || 0) * 60;
  const bankScale = bankGoal || bankLimit || 600;
  const quickScale = quickLimit || 600;
  const meterScale =
    source === "reserve"
      ? quickScale
      : source === "vault"
        ? bankScale
        : quickScale + bankScale;
  // Visual batching only: currency still accrues/spends through the domain clock.
  const fillStepSeconds = 5;
  const fluid = settings.flowmodoroFocusRestFillStyle === "fluid";
  const quickHasRoom = quickLimit === 0 || flow.availableRestTime < quickLimit;
  const bankHasRoom =
    bankLimit === 0 ||
    flow.relaxationVaultSeconds + (run.config.scheduledRewardRestSeconds || 0) <
      bankLimit;
  // FractionalTime contains focused seconds, not rest seconds. Preview only the
  // source that would receive the next credit; nothing pending becomes spendable.
  const previewsNextCredit =
    source === "combined"
      ? quickHasRoom || bankHasRoom
      : source === "reserve"
        ? quickHasRoom
        : !quickHasRoom && bankHasRoom;
  const pendingRest =
    (run.status === "running" || run.status === "paused") &&
    !rest &&
    previewsNextCredit
      ? Math.min(
          1,
          Math.max(0, Number(flow.accumulatedFractionalTime) || 0) / ratio,
        )
      : 0;
  const filledSeconds = fluid
    ? Math.min(meterScale, available + pendingRest)
    : available >= meterScale
      ? meterScale
      : Math.floor(available / fillStepSeconds) * fillStepSeconds;
  const earning = run.status === "running" && !rest && !readOnly;
  const vertical = settings.flowmodoroFocusRestDisplay === "bar";
  const yinYang = settings.flowmodoroFocusRestDisplay === "yin-yang";
  const workProgress =
    idle || open || !run.workTotalMs
      ? 0
      : Math.min(1, run.workElapsedMs / run.workTotalMs);
  // A phase clock presentation, not another timer or an earning target.
  // Untimed work repeats a visual minute; timed work and breaks use real totals.
  const breakTotalMs =
    Math.max(0, Number(flow.initialBreakDuration) || 0) * 1000;
  const feedbackProgress = idle
    ? 0
    : rest
      ? breakTotalMs > 0
        ? Math.max(0, Math.min(1, 1 - run.restRemainingMs / breakTotalMs))
        : 0
      : open
        ? (run.workElapsedMs % 60000) / 60000
        : workProgress;
  const feedbackCycle =
    !rest && open ? Math.floor(run.workElapsedMs / 60000) : 0;
  const feedbackLabel = rest ? "Rest" : "Activity";
  const feedbackStatus = idle
    ? "Ready"
    : run.status === "paused"
      ? "Paused"
      : run.status === "completed"
        ? "Finished"
        : "Active";
  const restProgress = idle
    ? 0
    : Math.min(
        1,
        rest
          ? run.restRemainingMs /
              Math.max(
                1,
                Number(flow.initialBreakDuration) * 1000 || run.restRemainingMs,
              )
          : filledSeconds / meterScale,
      );
  const yinActivityProgress = idle
    ? 0
    : open
      ? (run.workElapsedMs % 60000) / 60000
      : workProgress;
  // Equal symbolic halves, not a different earning ratio or allocation model.
  const yinActivityPath =
    "M140 28 A112 112 0 0 0 140 252 A56 56 0 0 1 140 140 A56 56 0 0 0 140 28 Z";
  const yinRestPath =
    "M140 28 A112 112 0 0 1 140 252 A56 56 0 0 1 140 140 A56 56 0 0 0 140 28 Z";
  // Keep drops inside the green lobe as its curved shoreline narrows/widens.
  const yinSurfaceY = 28 + 224 * (1 - restProgress);
  const yinInnerX =
    yinSurfaceY < 140
      ? 140 + Math.sqrt(Math.max(0, 56 ** 2 - (yinSurfaceY - 84) ** 2))
      : 140 - Math.sqrt(Math.max(0, 56 ** 2 - (yinSurfaceY - 196) ** 2));
  const yinOuterX =
    140 + Math.sqrt(Math.max(0, 112 ** 2 - (yinSurfaceY - 140) ** 2));
  const yinSurfaceX = (yinInnerX + yinOuterX) / 2;
  const workShare = open ? 0 : ratio / (ratio + 1);
  const both = !open;
  const circumference = 2 * Math.PI * 112,
    usable = circumference - (both ? 12 : 0);
  const workTrack = workShare * usable,
    restTrack = (1 - workShare) * usable;
  const workArc = workTrack * workProgress,
    restArc = restTrack * restProgress;
  const restStart = workTrack + (both ? 6 : 0);
  const liquidAngle = (restStart + restArc) / 112;
  const liquidX = 140 + Math.cos(liquidAngle) * 112;
  const liquidY = 140 + Math.sin(liquidAngle) * 112;
  const liquidRotation = (liquidAngle * 180) / Math.PI;
  const liquidSurface = (
    <>
      {restProgress > 0 && (
        <ellipse
          className="ts-fr-liquid-meniscus"
          rx={vertical ? 3 : 9}
          ry={vertical ? 20 : 3}
          fill={`url(#${id}-rest)`}
        />
      )}
      {!fluid && earning && available > 0 && restProgress < 1 && (
        <g
          key={`drop-${source}-${Math.floor(available)}`}
          data-testid="reward-drop"
          className="ts-fr-drop-event"
        >
          <path
            className="ts-fr-water-drop"
            d="M 0 -4 C -3 -2 -4 1 0 3 C 4 1 3 -2 0 -4 Z"
            fill="#35bca2"
          />
          <ellipse
            className="ts-fr-drop-ripple"
            rx={vertical ? 3 : 10}
            ry={vertical ? 18 : 3}
          />
        </g>
      )}
      {!fluid && earning && filledSeconds > 0 && (
        <ellipse
          key={`swell-${source}-${filledSeconds}`}
          className="ts-fr-fill-swell"
          rx={vertical ? 3 : 9}
          ry={vertical ? 20 : 3}
          fill="#70d3b2"
          data-testid="reward-fill-swell"
        />
      )}
    </>
  );
  const phaseLabel = rest
    ? "EARNED REST"
    : run.status === "completed"
      ? "ACTIVITY FINISHED"
      : run.status === "paused"
        ? "READY WHEN YOU ARE"
        : idle
          ? "READY TO BEGIN"
          : "IN THE FLOW";
  const primary = idle
    ? open
      ? "Start activity"
      : "Start focus"
    : rest
      ? focusCanContinue(run)
        ? open
          ? "Back to activity"
          : "Back to focus"
        : "Finish rest"
      : run.status === "paused"
        ? open
          ? "Resume activity"
          : "Resume focus"
        : "Take earned rest";
  const primaryDisabled =
    readOnly ||
    blocked ||
    (idle ? !valid : !rest && run.status !== "paused" && available <= 0);
  const finishAt = now + remaining + (rest ? run.restRemainingMs : 0);
  const tomorrow =
    new Date(finishAt).toDateString() !== new Date(now).toDateString();
  const mainAction = () => {
    if (primaryDisabled) return;
    if (idle) onAction("start", open ? null : inputDuration!);
    else if (!rest && run.status === "paused") onAction("pause");
    else onAction("switch", source);
  };
  const reset = () => {
    if (
      !busy ||
      window.confirm(
        "Reset this block? Earned rest is kept, and unused break time is returned.",
      )
    )
      onAction("reset");
  };

  return (
    <section
      className="ts-focus-rest"
      aria-labelledby={`${id}-title`}
      data-testid="focus-rest-workspace"
    >
      <header className="ts-fr-heading">
        <div>
          <p className="ts-fr-eyebrow">A LITTLE RHYTHM, LESS FRICTION</p>
          <h2 id={`${id}-title`}>Focus & Rest</h2>
        </div>
        <span className="ts-fr-rate">
          {ratio}:1 <span>work / rest</span>
        </span>
      </header>
      <div className="ts-fr-visual-options">
        <div className="ts-fr-display" role="group" aria-label="Reward display">
          <button
            type="button"
            aria-pressed={!vertical && !yinYang}
            disabled={readOnly}
            onClick={() =>
              onSettingsChange({ flowmodoroFocusRestDisplay: "circle" })
            }
          >
            Circle
          </button>
          <button
            type="button"
            aria-pressed={vertical}
            disabled={readOnly}
            onClick={() =>
              onSettingsChange({ flowmodoroFocusRestDisplay: "bar" })
            }
          >
            Vertical bar
          </button>
          <button
            type="button"
            aria-pressed={yinYang}
            disabled={readOnly}
            onClick={() =>
              onSettingsChange({ flowmodoroFocusRestDisplay: "yin-yang" })
            }
          >
            Yin Yang
          </button>
        </div>
        <div className="ts-fr-display" role="group" aria-label="Fill style">
          <button
            type="button"
            aria-pressed={!fluid}
            disabled={readOnly}
            onClick={() =>
              onSettingsChange({ flowmodoroFocusRestFillStyle: "ticked" })
            }
          >
            Ticked
          </button>
          <button
            type="button"
            aria-pressed={fluid}
            disabled={readOnly}
            onClick={() =>
              onSettingsChange({ flowmodoroFocusRestFillStyle: "fluid" })
            }
          >
            Fluid
          </button>
        </div>
      </div>
      {idle && (
        <fieldset className="ts-fr-setup" disabled={readOnly || blocked}>
          <legend className="sr-only">Focus timer setup</legend>
          <div className="ts-fr-setup-modes">
            <button
              type="button"
              aria-pressed={setupMode === "open"}
              onClick={() => setSetupMode("open")}
            >
              Start freely
            </button>
            <button
              type="button"
              aria-pressed={setupMode === "duration"}
              onClick={() => setSetupMode("duration")}
            >
              Set Duration
            </button>
            <button
              type="button"
              aria-pressed={setupMode === "end"}
              onClick={() => setSetupMode("end")}
            >
              Set End Time
            </button>
          </div>
          {setupMode === "open" ? (
            <p>
              No name or time limit needed. Start, stay active, and earn rest.
            </p>
          ) : setupMode === "duration" ? (
            <div className="ts-fr-duration">
              <label>
                Hours
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="23"
                  step="1"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                />
              </label>
              <label>
                Minutes
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="59"
                  step="1"
                  value={minutes}
                  onChange={(e) => setMinutes(e.target.value)}
                />
              </label>
            </div>
          ) : (
            <label className="ts-fr-end">
              End Time
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </label>
          )}
          {setupMode !== "open" && (
            <p>
              {valid
                ? `${duration(inputDuration!)} of focus${tomorrow ? " · ends tomorrow" : ""}`
                : "Choose a duration or end time."}{" "}
              Breaks move the finish later.
            </p>
          )}
        </fieldset>
      )}
      <section
        className={`ts-fr-feedback ${rest ? "is-rest" : ""} ${fluid ? "is-fluid" : ""}`}
        aria-label="Main phase feedback"
      >
        <div className="ts-fr-feedback-heading">
          <span>
            <i aria-hidden="true" />
            {feedbackLabel} ·{" "}
            {!rest && open ? "minute rhythm" : "phase progress"}
          </span>
          <span>{feedbackStatus}</span>
        </div>
        <div
          className="ts-fr-feedback-track"
          role="progressbar"
          aria-label={`${feedbackLabel} ${!rest && open ? "minute rhythm" : "phase progress"}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.floor(feedbackProgress * 100)}
          aria-valuetext={`${feedbackStatus}; ${!rest && open ? "repeating one-minute visual rhythm, not a completion goal" : "elapsed phase progress"}`}
          data-testid="main-phase-feedback"
          data-phase={rest ? "rest" : "activity"}
          data-progress={feedbackProgress}
          data-status={run.status}
        >
          <span
            key={`${rest ? "rest" : "activity"}-${feedbackCycle}`}
            className="ts-fr-feedback-fill"
            style={{ transform: `scaleX(${feedbackProgress})` }}
          />
        </div>
      </section>
      <div
        className={`ts-fr-orbit ${vertical ? "is-vertical" : ""} ${yinYang ? "is-yin-yang" : ""} ${fluid ? "is-fluid" : ""} ${rest ? "is-rest" : ""} ${earning ? "is-earning" : ""}`}
      >
        <svg
          viewBox="0 0 280 280"
          role="img"
          aria-label={`${yinYang ? "Yin Yang: purple activity, green rest; equal symbolic halves, not the earning ratio. " : ""}Activity and reward progress: ${open ? duration(run.workElapsedMs) + " active" : Math.round(workProgress * 100) + "% activity complete"}; ${duration(restMs)} ${rest ? "break remaining" : "available rest"}`}
          data-testid={
            yinYang
              ? "focus-rest-yin-yang"
              : vertical
                ? "focus-rest-bar"
                : "focus-rest-ring"
          }
        >
          <defs>
            <linearGradient id={`${id}-focus`} x1="0" y1="0" x2="1" y2="1">
              <stop stopColor="#4374eb" />
              <stop offset="1" stopColor="#976de5" />
            </linearGradient>
            <linearGradient id={`${id}-rest`} x1="0" y1="0" x2="1" y2="1">
              <stop stopColor="#16a59a" />
              <stop offset="1" stopColor="#7bdcb6" />
            </linearGradient>
          </defs>
          {yinYang ? (
            <>
              <defs>
                <clipPath id={`${id}-yin-activity`}>
                  <path d={yinActivityPath} />
                </clipPath>
                <clipPath id={`${id}-yin-rest`}>
                  <path d={yinRestPath} />
                </clipPath>
              </defs>
              <path d={yinActivityPath} className="ts-fr-yin-activity-track" />
              <path d={yinRestPath} className="ts-fr-yin-rest-track" />
              <g clipPath={`url(#${id}-yin-activity)`}>
                <rect
                  key={open ? Math.floor(run.workElapsedMs / 60000) : "timed"}
                  x="28"
                  y="28"
                  width="224"
                  height="224"
                  fill={`url(#${id}-focus)`}
                  style={{
                    transform: `translateY(${224 * (1 - yinActivityProgress)}px)`,
                  }}
                  className="ts-fr-yin-fill"
                  data-testid="yin-activity-fill"
                  data-progress={yinActivityProgress}
                />
              </g>
              <g clipPath={`url(#${id}-yin-rest)`}>
                <rect
                  x="28"
                  y="28"
                  width="224"
                  height="224"
                  fill={`url(#${id}-rest)`}
                  style={{
                    transform: `translateY(${224 * (1 - restProgress)}px)`,
                  }}
                  className="ts-fr-yin-fill"
                  data-testid="yin-rest-fill"
                  data-progress={restProgress}
                  data-fill-style={fluid ? "fluid" : "ticked"}
                  data-filled-seconds={idle || rest ? undefined : filledSeconds}
                />
                {!idle && (
                  <g
                    className="ts-fr-liquid-tip ts-fr-yin-surface"
                    aria-hidden="true"
                    style={{
                      transform: `translate(${yinSurfaceX}px, ${yinSurfaceY}px)`,
                    }}
                  >
                    {restProgress > 0 && restProgress < 1 && (
                      <ellipse rx="70" ry="3" fill="#b4f3df" opacity=".6" />
                    )}
                    {!fluid && earning && available > 0 && restProgress < 1 && (
                      <g
                        key={`yin-drop-${source}-${Math.floor(available)}`}
                        data-testid="reward-drop"
                      >
                        <path
                          className="ts-fr-water-drop ts-fr-yin-drop"
                          d="M0 -6 C-3 -2 -5 3 0 4 C5 3 3 -2 0 -6 Z"
                          fill="#35bca2"
                        />
                        <ellipse className="ts-fr-drop-ripple" rx="24" ry="3" />
                      </g>
                    )}
                    {!fluid &&
                      earning &&
                      filledSeconds > 0 &&
                      restProgress < 1 && (
                        <ellipse
                          key={`yin-swell-${source}-${filledSeconds}`}
                          className="ts-fr-fill-swell"
                          rx="45"
                          ry="3"
                          fill="#70d3b2"
                          data-testid="reward-fill-swell"
                        />
                      )}
                  </g>
                )}
              </g>
              <path
                d={yinActivityPath}
                className={`ts-fr-yin-outline activity ${!idle && !rest ? "is-active" : ""}`}
              />
              <path
                d={yinRestPath}
                className={`ts-fr-yin-outline rest ${!idle && rest ? "is-active" : ""}`}
              />
              <circle
                cx="140"
                cy="84"
                r="13"
                fill={`url(#${id}-rest)`}
                className="ts-fr-yin-dot"
              />
              <circle
                cx="140"
                cy="196"
                r="13"
                fill={`url(#${id}-focus)`}
                className="ts-fr-yin-dot"
              />
            </>
          ) : vertical ? (
            <>
              <defs>
                <clipPath id={`${id}-jar`}>
                  <rect x="204" y="28" width="44" height="224" rx="22" />
                </clipPath>
              </defs>
              <rect
                x="204"
                y="28"
                width="44"
                height="224"
                rx="22"
                className="ts-fr-jar-track"
              />
              <g clipPath={`url(#${id}-jar)`}>
                <rect
                  x="204"
                  y="28"
                  width="44"
                  height="224"
                  fill={`url(#${id}-rest)`}
                  style={{
                    transform: `translateY(${224 * (1 - restProgress)}px)`,
                  }}
                  className={`ts-fr-jar-fill ${rest ? "is-draining" : ""}`}
                  data-testid="rest-bar-fill"
                  data-fill-step-seconds={fluid ? undefined : fillStepSeconds}
                  data-fill-style={fluid ? "fluid" : "ticked"}
                  data-filled-seconds={idle || rest ? undefined : filledSeconds}
                  data-progress={restProgress}
                />
                {!idle && (
                  <g
                    aria-hidden="true"
                    className="ts-fr-liquid-tip"
                    style={{
                      transform: `translate(226px, ${28 + 224 * (1 - restProgress)}px) rotate(90deg)`,
                    }}
                  >
                    {liquidSurface}
                  </g>
                )}
              </g>
              {both && (
                <>
                  <rect
                    x="188"
                    y="28"
                    width="6"
                    height="224"
                    rx="3"
                    className="ts-fr-jar-track"
                  />
                  <rect
                    x="188"
                    y={28 + 224 * (1 - workProgress)}
                    width="6"
                    height={224 * workProgress}
                    rx="3"
                    fill={`url(#${id}-focus)`}
                    className="ts-fr-work-bar"
                    data-testid="focus-bar-fill"
                    data-progress={workProgress}
                  />
                </>
              )}
            </>
          ) : (
            <g transform="rotate(-90 140 140)">
              {both && (
                <circle
                  cx="140"
                  cy="140"
                  r="112"
                  className="ts-fr-track"
                  strokeDasharray={`${workTrack} ${circumference}`}
                />
              )}
              <circle
                cx="140"
                cy="140"
                r="112"
                className="ts-fr-track"
                strokeDasharray={`${restTrack} ${circumference}`}
                strokeDashoffset={-(workTrack + (both ? 6 : 0))}
              />
              {both && (
                <circle
                  cx="140"
                  cy="140"
                  r="112"
                  stroke={`url(#${id}-focus)`}
                  strokeDasharray={`${workArc} ${circumference}`}
                  className="ts-fr-arc"
                  data-testid="focus-arc"
                />
              )}
              {
                <circle
                  cx="140"
                  cy="140"
                  r="112"
                  stroke={`url(#${id}-rest)`}
                  strokeDasharray={`${restArc} ${circumference}`}
                  strokeDashoffset={-(workTrack + (both ? 6 : 0))}
                  className={`ts-fr-arc ts-fr-liquid-arc ${rest ? "is-draining" : ""}`}
                  data-testid="rest-arc"
                  data-fill-step-seconds={fluid ? undefined : fillStepSeconds}
                  data-fill-style={fluid ? "fluid" : "ticked"}
                  data-filled-seconds={idle || rest ? undefined : filledSeconds}
                />
              }
              {!idle && (
                <g
                  aria-hidden="true"
                  style={{
                    transform: `translate(${liquidX}px, ${liquidY}px) rotate(${liquidRotation}deg)`,
                  }}
                  className="ts-fr-liquid-tip"
                >
                  {liquidSurface}
                </g>
              )}
            </g>
          )}
        </svg>
        {yinYang && (
          <div className="ts-fr-yin-legend">
            <span>
              <i className="ts-fr-dot focus" />
              Activity{open ? " · minute rhythm" : ""}
            </span>
            <span>
              <i className="ts-fr-dot rest" />
              {rest ? "Rest remaining" : "Earned rest"}
            </span>
          </div>
        )}
        <div className="ts-fr-center">
          <p>{phaseLabel}</p>
          {showMainTimer && (
            <output
              data-testid="main-timer-counter"
              aria-label={
                rest
                  ? "Rest time remaining"
                  : open
                    ? "Activity time elapsed"
                    : "Focus time remaining"
              }
            >
              {duration(
                rest
                  ? run.restRemainingMs
                  : open
                    ? run.workElapsedMs
                    : remaining,
              )}
            </output>
          )}
          <span>
            {run.status === "paused"
              ? "Paused · no time is being used"
              : rest
                ? "Your focus time is safe"
                : idle
                  ? "Rest fills as you stay active"
                  : open
                    ? showSelectedBalance
                      ? `${duration(available * 1000)} rest available`
                      : "Rest fills as you stay active"
                    : showActivity
                      ? `${duration(run.workElapsedMs)} focused so far`
                      : "Stay in the flow"}
          </span>
        </div>
      </div>
      {visibleCounters > 0 && (
        <div
          className="ts-fr-balance"
          data-testid="focus-rest-counters"
          style={{
            gridTemplateColumns: `repeat(${visibleCounters}, minmax(0, 1fr))`,
          }}
        >
          {showActivity && (
            <div data-testid="activity-time-counter">
              <span className="ts-fr-dot focus" />
              {open ? "Active time" : "Focus left"}
              <strong>{duration(open ? run.workElapsedMs : remaining)}</strong>
            </div>
          )}
          {showQuick && (
            <div>
              <span className="ts-fr-dot rest" />
              {rest ? "Rest left" : "Quick Reserve"}
              <strong
                key={rest ? "rest" : Math.floor(flow.availableRestTime)}
                className={`ts-fr-green-counter ${earning ? "is-ticking" : ""}`}
                data-testid="quick-rest-counter"
              >
                {duration(
                  rest ? run.restRemainingMs : flow.availableRestTime * 1000,
                )}
              </strong>
            </div>
          )}
          {showBank && (
            <div data-testid="bank-rest-counter">
              Banked rest
              <strong>{duration(flow.relaxationVaultSeconds * 1000)}</strong>
            </div>
          )}
        </div>
      )}
      <div className="ts-fr-source" role="group" aria-label="Rest source">
        {(
          [
            ["reserve", "Quick"],
            ["vault", "Bank"],
            ["combined", "Combined"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            disabled={rest || readOnly}
            aria-pressed={source === value}
            onClick={() => setSource(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="ts-fr-action-bar">
        <button
          className={`ts-fr-primary ${rest ? "is-rest" : ""}`}
          type="button"
          onClick={mainAction}
          disabled={primaryDisabled}
        >
          {primary}
          <span aria-hidden="true">{idle ? "▷" : rest ? "↗" : "↻"}</span>
        </button>
        <p className="ts-fr-caption" role="status">
          {blocked
            ? "Finish or stop the other active timer first."
            : readOnly
              ? "View-only window. Take control to make changes."
              : run.status === "completed"
                ? available > 0
                  ? "Focus complete. Take earned rest or start a new block."
                  : "Focus complete. Start a new block when ready."
                : !idle && !rest && run.status !== "paused" && !available
                  ? "Rest grows as you focus. Your next break is on its way."
                  : rest
                    ? "Return early to put unused time back in its original source."
                    : run.status === "paused"
                      ? "Resume when ready. No time is consumed or earned while paused."
                      : open
                        ? `Every ${ratio} active minutes earns 1 rest minute. Overflow is saved in your bank.`
                        : `Predicted finish ${new Date(finishAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}${tomorrow ? " tomorrow" : ""} · pauses and rest move it later.`}
        </p>
      </div>
      {!idle && (
        <div className="ts-fr-secondary">
          {busy && (rest || run.status !== "paused") && (
            <button
              type="button"
              disabled={readOnly}
              onClick={() => onAction("pause")}
            >
              {run.status === "paused"
                ? rest
                  ? "Resume rest"
                  : "Resume focus"
                : "Pause"}
            </button>
          )}
          <button type="button" disabled={readOnly} onClick={reset}>
            {busy ? (open ? "Reset activity" : "Reset block") : "New activity"}
          </button>
          {busy && (
            <button
              type="button"
              disabled={readOnly}
              onClick={() => onAction("finish")}
            >
              Finish activity
            </button>
          )}
        </div>
      )}
      <section className="ts-fr-bank" aria-label="Banked rest">
        <div className="ts-fr-bank-heading">
          <div>
            <h3>Banked rest</h3>
            <p>Quick Reserve fills first. Overflow is saved here.</p>
          </div>
          {showBank && (
            <strong data-testid="banked-rest-balance">
              {duration(flow.relaxationVaultSeconds * 1000)}
            </strong>
          )}
        </div>
        <div
          role="progressbar"
          aria-label="Banked rest goal"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(
            100,
            Math.floor((flow.relaxationVaultSeconds / bankScale) * 100),
          )}
          aria-valuetext={`${duration(flow.relaxationVaultSeconds * 1000)} banked; ${bankGoal ? "goal" : bankLimit ? "limit" : "visual milestone"} ${duration(bankScale * 1000)}`}
          className="ts-fr-bank-progress"
        >
          <span
            style={{
              width: `${Math.min(100, (flow.relaxationVaultSeconds / bankScale) * 100)}%`,
            }}
          />
        </div>
        <div className="ts-fr-bank-footer">
          <span>
            {bankGoal ? "Goal" : bankLimit ? "Limit" : "Milestone"}:{" "}
            {duration(bankScale * 1000)}
            {bankLimit === 0 ? " · bank unlimited" : ""}
          </span>
          <button
            type="button"
            disabled={
              readOnly || blocked || rest || flow.relaxationVaultSeconds <= 0
            }
            onClick={() => {
              setSource("vault");
              onAction("switch", "vault");
            }}
          >
            Use banked rest
          </button>
        </div>
        <p className="ts-fr-bank-note">
          Banked time stays saved between activities; your existing expiry rule
          still applies. Returning early refunds unused time to its original
          source.
        </p>
      </section>
      <details className="ts-fr-details">
        <summary>
          Rest & bank settings<span>Shared with Flowmodoro</span>
        </summary>
        <fieldset className="ts-fr-counter-settings" disabled={readOnly}>
          <legend>Counter display</legend>
          {(
            [
              ["flowmodoroFocusRestShowMainTimer", "Main timer"],
              [
                "flowmodoroFocusRestShowActivityCounter",
                "Activity time / focus left",
              ],
              ["flowmodoroFocusRestShowQuickCounter", "Quick / rest time"],
              ["flowmodoroFocusRestShowBankCounter", "Banked rest"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={settings[key] !== false}
                onChange={(event) =>
                  onSettingsChange({ [key]: event.target.checked })
                }
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <p>
          Visibility only. Hidden counters keep running and earning; controls
          and the fill animation remain available.
        </p>
        <p>
          Quick Reserve fills first; overflow goes to the Reward Bank. Only
          focus earns rest. Limits and earning rate are fixed for each block;
          edit them before starting the next one.
        </p>
        <fieldset disabled={busy || readOnly} className="ts-fr-settings">
          <legend className="sr-only">Shared reward settings</legend>
          {(
            [
              ["flowmodoroRatio", "Work minutes per rest minute", 1, 60],
              [
                "flowmodoroQuickReserveMinutes",
                "Quick Reserve limit (min)",
                0,
                1440,
              ],
              [
                "flowmodoroRelaxationVaultMaxMinutes",
                "Bank limit (min)",
                0,
                10080,
              ],
              ["flowmodoroBankGoalMinutes", "Bank goal (min)", 0, 10080],
            ] as const
          ).map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                inputMode="numeric"
                min={min}
                max={max}
                step="1"
                value={settings[key]}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  if (Number.isFinite(value))
                    onSettingsChange({
                      [key]: Math.max(min, Math.min(max, Math.floor(value))),
                    });
                }}
              />
            </label>
          ))}
        </fieldset>
        <p>
          0 means no limit, matching the existing bank rules. Bank expiry and
          reset schedules stay in Settings. This mode earns rest even when
          Flowmodoro is disabled for other modes.
        </p>
        {quickLimit === 0 && (
          <p>
            An unlimited Quick Reserve never overflows into the bank. Set a
            reserve limit to save overflow. The ring uses a 10-minute visual
            milestone, not a cap.
          </p>
        )}
      </details>
    </section>
  );
}
