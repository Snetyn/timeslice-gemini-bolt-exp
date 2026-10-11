import { describe, expect, it } from "vitest";
import {
  createFocusRest,
  prepareFocusRestBank,
  startFocusRest,
  advanceFocusRest,
  switchFocusRest,
  pauseFocusRest,
  resetFocusRest,
  finishFocusRest,
  normalizeFocusRest,
  focusRemainingMs,
  focusDurationUntil,
  focusRestArcShares,
  type FocusRestConfig,
} from "./focusRest";
import { flowRewardPeriodKey, type FlowRewardState } from "./flowRewards";
const at = new Date(2026, 9, 4, 12).getTime();
const config: FocusRestConfig = {
  ratio: 5,
  quickReserveCapSeconds: 600,
  vaultCapSeconds: 600,
  expiry: "never",
  resetTime: "06:00",
};
const bank = (patch: Partial<FlowRewardState> = {}): FlowRewardState => ({
  availableRestTime: 0,
  relaxationVaultSeconds: 0,
  totalEarnedToday: 0,
  accumulatedFractionalTime: 0,
  relaxationVaultPeriodKey: "never",
  relaxationVaultExpiryPolicy: "never",
  ...patch,
});
describe("Focus & Rest clock and shared bank", () => {
  it("starts an unnamed open-ended activity and banks overflow using the existing currency", () => {
    const run = startFocusRest(
      null,
      { ...config, quickReserveCapSeconds: 60 },
      at,
    );
    expect(run).toMatchObject({
      openEnded: true,
      workTotalMs: 0,
      status: "running",
    });
    const next = advanceFocusRest(run, bank(), at + 600000);
    expect(next.run).toMatchObject({
      status: "running",
      workElapsedMs: 600000,
    });
    expect(next.flow).toMatchObject({
      availableRestTime: 60,
      relaxationVaultSeconds: 60,
      totalEarnedToday: 120,
    });
    expect(normalizeFocusRest(JSON.parse(JSON.stringify(next.run)))).toEqual(
      next.run,
    );
    expect(advanceFocusRest(next.run, next.flow, at + 600000)).toEqual(next);
  });
  it("keeps reserve and bank caps authoritative in an unlimited-duration activity", () => {
    const next = advanceFocusRest(
      startFocusRest(
        null,
        {
          ...config,
          ratio: 1,
          quickReserveCapSeconds: 10,
          vaultCapSeconds: 20,
        },
        at,
      ),
      bank(),
      at + 60000,
    );
    expect(next.flow).toMatchObject({
      availableRestTime: 10,
      relaxationVaultSeconds: 20,
      totalEarnedToday: 30,
    });
    expect(next.run.status).toBe("running");
  });
  it("waits after an open-ended break and resumes without counting break or idle time", () => {
    const rest = switchFocusRest(
      startFocusRest(null, config, at),
      bank(),
      "reserve",
      at + 10000,
    );
    const waiting = advanceFocusRest(rest.run, rest.flow, at + 60000);
    expect(waiting.run).toMatchObject({
      phase: "focus",
      status: "paused",
      workElapsedMs: 10000,
      restElapsedMs: 2000,
    });
    const resumed = pauseFocusRest(waiting.run, waiting.flow, at + 120000);
    const next = advanceFocusRest(resumed.run, resumed.flow, at + 125000);
    expect(next.run.workElapsedMs).toBe(15000);
    expect(next.flow.totalEarnedToday).toBe(3);
  });
  it("finishes activity without deleting its bank and cannot resume it after post-activity rest", () => {
    const rest = switchFocusRest(
      startFocusRest(null, config, at),
      bank({ availableRestTime: 10, relaxationVaultSeconds: 20 }),
      "combined",
      at + 10000,
    );
    const done = finishFocusRest(rest.run, rest.flow, at + 15000);
    expect(done.run).toMatchObject({
      openEnded: true,
      workFinished: true,
      status: "completed",
      workElapsedMs: 10000,
    });
    expect(done.flow).toMatchObject({
      availableRestTime: 7,
      relaxationVaultSeconds: 20,
      isOnBreak: false,
    });
    const after = switchFocusRest(done.run, done.flow, "vault", at + 20000);
    const end = advanceFocusRest(after.run, after.flow, at + 60000);
    expect(end.run).toMatchObject({
      status: "completed",
      workElapsedMs: 10000,
    });
    expect(
      resetFocusRest(end.run, end.flow, at + 60000).flow.availableRestTime,
    ).toBe(7);
  });
  it("does not resume a timed activity that was explicitly finished early", () => {
    const done = finishFocusRest(
      startFocusRest(60000, config, at),
      bank({ relaxationVaultSeconds: 10 }),
      at + 5000,
    );
    const rest = switchFocusRest(done.run, done.flow, "vault", at + 5000);
    const end = advanceFocusRest(rest.run, rest.flow, at + 30000);
    expect(end.run).toMatchObject({
      status: "completed",
      workFinished: true,
      workElapsedMs: 5000,
    });
  });
  it("preserves banked overflow across activity finish and a new checkpoint", () => {
    const worked = advanceFocusRest(
      startFocusRest(null, { ...config, quickReserveCapSeconds: 1 }, at),
      bank(),
      at + 30000,
    );
    const done = finishFocusRest(worked.run, worked.flow, at + 30000);
    const reset = resetFocusRest(done.run, done.flow, at + 30000);
    expect(reset.flow.relaxationVaultSeconds).toBe(5);
    const again = advanceFocusRest(
      startFocusRest(
        null,
        { ...config, quickReserveCapSeconds: 1 },
        at + 30000,
      ),
      reset.flow,
      at + 35000,
    );
    expect(again.flow.relaxationVaultSeconds).toBe(6);
  });
  it("earns at the fixed ratio, respecting reserve/bank caps and reserved funds", () => {
    const run = startFocusRest(
      60000,
      {
        ...config,
        quickReserveCapSeconds: 2,
        vaultCapSeconds: 4,
        scheduledRewardRestSeconds: 1,
      },
      at,
    );
    const next = advanceFocusRest(run, bank(), at + 30000);
    expect(next.flow).toMatchObject({
      availableRestTime: 2,
      relaxationVaultSeconds: 3,
      totalEarnedToday: 5,
    });
    expect(focusRemainingMs(next.run)).toBe(30000);
  });
  it("does not double-credit repeated samples or a backwards clock", () => {
    const next = advanceFocusRest(
      startFocusRest(60000, config, at),
      bank(),
      at + 10000,
    );
    expect(advanceFocusRest(next.run, next.flow, at + 10000)).toEqual(next);
    expect(advanceFocusRest(next.run, next.flow, at - 5000)).toEqual(next);
    expect(next.flow.availableRestTime).toBe(2);
  });
  it("preserves fractional earning across short samples", () => {
    let next = { run: startFocusRest(60000, config, at), flow: bank() };
    for (let i = 1; i <= 10; i++)
      next = advanceFocusRest(next.run, next.flow, at + i * 500);
    expect(next.flow.availableRestTime).toBe(1);
    expect(next.flow.accumulatedFractionalTime).toBe(0);
  });
  it("pause does not consume work or award idle time", () => {
    const paused = pauseFocusRest(
      startFocusRest(60000, config, at),
      bank(),
      at + 3000,
    );
    const resumed = pauseFocusRest(paused.run, paused.flow, at + 30000);
    const next = advanceFocusRest(resumed.run, resumed.flow, at + 32000);
    expect(next.run.workElapsedMs).toBe(5000);
    expect(next.flow.availableRestTime).toBe(1);
  });
  it("funds reserve first and refunds unused rest to the original sources", () => {
    const rest = switchFocusRest(
      startFocusRest(60000, config, at),
      bank({ availableRestTime: 10, relaxationVaultSeconds: 20 }),
      "combined",
      at + 10000,
    );
    expect(rest.run.restRemainingMs).toBe(32000);
    expect(rest.flow).toMatchObject({
      availableRestTime: 0,
      relaxationVaultSeconds: 0,
      activeBreakOwner: "focus-rest",
    });
    const back = switchFocusRest(rest.run, rest.flow, "combined", at + 15000);
    expect(back.flow).toMatchObject({
      availableRestTime: 7,
      relaxationVaultSeconds: 20,
      isOnBreak: false,
    });
    expect(back.run.workElapsedMs).toBe(10000);
    expect(back.run.restElapsedMs).toBe(5000);
    expect(focusRemainingMs(back.run)).toBe(50000);
  });
  it("break completion waits for a person instead of awarding background work", () => {
    const rest = switchFocusRest(
      startFocusRest(60000, config, at),
      bank(),
      "reserve",
      at + 10000,
    );
    const done = advanceFocusRest(rest.run, rest.flow, at + 100000);
    expect(done.run).toMatchObject({
      phase: "focus",
      status: "paused",
      workElapsedMs: 10000,
      restElapsedMs: 2000,
      restRemainingMs: 0,
    });
    expect(done.flow).toMatchObject({
      availableRestTime: 0,
      totalEarnedToday: 2,
      isOnBreak: false,
    });
    expect(
      advanceFocusRest(done.run, done.flow, at + 200000).flow.totalEarnedToday,
    ).toBe(2);
  });
  it("returning at the exact break deadline resumes focus without buying another break", () => {
    const rest = switchFocusRest(
      startFocusRest(60000, config, at),
      bank({ availableRestTime: 10, relaxationVaultSeconds: 20 }),
      "reserve",
      at,
    );
    const back = switchFocusRest(rest.run, rest.flow, "vault", at + 10000);
    expect(back.run).toMatchObject({
      phase: "focus",
      status: "running",
      workElapsedMs: 0,
    });
    expect(back.flow.relaxationVaultSeconds).toBe(20);
  });
  it("can pause a rest countdown without consuming or earning during the pause", () => {
    const rest = switchFocusRest(
      startFocusRest(60000, config, at),
      bank({ availableRestTime: 20 }),
      "reserve",
      at,
    );
    const paused = pauseFocusRest(rest.run, rest.flow, at + 5000);
    const resumed = pauseFocusRest(paused.run, paused.flow, at + 30000);
    expect(resumed.run.restRemainingMs).toBe(15000);
    const back = switchFocusRest(
      resumed.run,
      resumed.flow,
      "reserve",
      at + 32000,
    );
    expect(back.flow.availableRestTime).toBe(13);
    expect(back.run.workElapsedMs).toBe(0);
  });
  it("clamps a long reload catch-up to the planned work budget", () => {
    const done = advanceFocusRest(
      startFocusRest(10000, config, at),
      bank(),
      at + 3600000,
    );
    expect(done.run).toMatchObject({
      status: "completed",
      workElapsedMs: 10000,
    });
    expect(done.flow.availableRestTime).toBe(2);
  });
  it("allows earned rest after focus has completed, then remains completed", () => {
    const done = advanceFocusRest(
      startFocusRest(10000, config, at),
      bank(),
      at + 10000,
    );
    const rest = switchFocusRest(done.run, done.flow, "reserve", at + 10000);
    const end = advanceFocusRest(rest.run, rest.flow, at + 20000);
    expect(end.run).toMatchObject({
      status: "completed",
      phase: "focus",
      workElapsedMs: 10000,
      restElapsedMs: 2000,
    });
  });
  it("reset preserves earned balances and returns unused funded rest", () => {
    const rest = switchFocusRest(
      startFocusRest(60000, config, at),
      bank({ availableRestTime: 10, relaxationVaultSeconds: 20 }),
      "combined",
      at,
    );
    const reset = resetFocusRest(rest.run, rest.flow, at + 3000);
    expect(reset.run.status).toBe("idle");
    expect(reset.flow).toMatchObject({
      availableRestTime: 7,
      relaxationVaultSeconds: 20,
      isOnBreak: false,
    });
  });
  it("does not refund expired bank funding across a configured expiry", () => {
    const start = new Date(2026, 9, 4, 23, 59, 55).getTime();
    const period = flowRewardPeriodKey(new Date(start), "daily", "00:00");
    const rest = switchFocusRest(
      startFocusRest(
        60000,
        { ...config, expiry: "daily", resetTime: "00:00" },
        start,
      ),
      bank({
        relaxationVaultSeconds: 20,
        relaxationVaultPeriodKey: period,
        relaxationVaultExpiryPolicy: "daily",
      }),
      "vault",
      start,
    );
    const back = switchFocusRest(rest.run, rest.flow, "vault", start + 10000);
    expect(back.flow.relaxationVaultSeconds).toBe(0);
    expect(back.run.restElapsedMs).toBe(10000);
  });
  it("does not resurrect expired overflow on a late Android reload", () => {
    const start = new Date(2026, 9, 4, 23, 59, 40).getTime();
    const cfg = {
      ...config,
      quickReserveCapSeconds: 1,
      expiry: "daily" as const,
      resetTime: "00:00",
    };
    const done = advanceFocusRest(
      startFocusRest(10000, cfg, start),
      bank({
        relaxationVaultPeriodKey: flowRewardPeriodKey(
          new Date(start),
          "daily",
          "00:00",
        ),
        relaxationVaultExpiryPolicy: "daily",
      }),
      start + 60000,
    );
    expect(done.flow.relaxationVaultSeconds).toBe(0);
  });
  it.each(["06:00", "23:59", "00:00"])(
    "applies the existing %s Quick reset during catch-up without clearing bank",
    (time) => {
      const [h, m] = time.split(":").map(Number);
      const boundary = new Date(2026, 9, 5, h, m).getTime();
      const start = boundary - 10000;
      const next = advanceFocusRest(
        startFocusRest(60000, config, start),
        bank({ availableRestTime: 30, relaxationVaultSeconds: 40 }),
        boundary + 10000,
      );
      expect(next.flow.availableRestTime).toBe(2);
      expect(next.flow.relaxationVaultSeconds).toBe(40);
      expect(next.flow.totalEarnedToday).toBe(2);
      expect(next.run.workElapsedMs).toBe(20000);
    },
  );
  it("resets paused reserve at a custom boundary without crediting paused work", () => {
    const start = new Date(2026, 9, 4, 14, 59, 50).getTime();
    const paused = pauseFocusRest(
      startFocusRest(60000, { ...config, quickResetEndTime: "15:00" }, start),
      bank({ availableRestTime: 30, relaxationVaultSeconds: 40 }),
      start,
    );
    const resumed = pauseFocusRest(paused.run, paused.flow, start + 20000);
    expect(resumed.flow.availableRestTime).toBe(0);
    expect(resumed.flow.relaxationVaultSeconds).toBe(40);
    expect(resumed.run.workElapsedMs).toBe(0);
  });
  it("keeps an already funded break across Quick reset and returns only its unused escrow", () => {
    const start = new Date(2026, 9, 4, 5, 59, 55).getTime();
    const rest = switchFocusRest(
      startFocusRest(60000, config, start),
      bank({ availableRestTime: 30, relaxationVaultSeconds: 40 }),
      "reserve",
      start,
    );
    const back = switchFocusRest(rest.run, rest.flow, "reserve", start + 10000);
    expect(back.run.workElapsedMs).toBe(0);
    expect(back.flow.availableRestTime).toBe(20);
    expect(back.flow.relaxationVaultSeconds).toBe(40);
  });
  it("does not mint reserve when a restored break has lost its authoritative funding", () => {
    const rest = switchFocusRest(
      startFocusRest(60000, config, at),
      bank({ availableRestTime: 20 }),
      "reserve",
      at,
    );
    const back = switchFocusRest(
      rest.run,
      { ...rest.flow, activeBreakFunding: undefined },
      "reserve",
      at + 5000,
    );
    expect(back.flow.availableRestTime).toBe(0);
  });
  it("refreshes entry currency using its reset date and current bank expiry, not a stale block", () => {
    const old = bank({
      availableRestTime: 30,
      relaxationVaultSeconds: 40,
      lastResetDate: new Date(at - 86400000).toDateString(),
    });
    expect(prepareFocusRestBank(old, config, at)).toMatchObject({
      availableRestTime: 0,
      relaxationVaultSeconds: 40,
    });
    expect(
      prepareFocusRestBank(
        { ...old, lastResetDate: new Date(at).toDateString() },
        config,
        at,
      ),
    ).toMatchObject({ availableRestTime: 30, relaxationVaultSeconds: 40 });
    const expired = bank({
      relaxationVaultSeconds: 40,
      relaxationVaultExpiryPolicy: "daily",
      relaxationVaultPeriodKey: flowRewardPeriodKey(
        new Date(at - 86400000),
        "daily",
        "06:00",
      ),
    });
    expect(
      prepareFocusRestBank(expired, { ...config, expiry: "daily" }, at)
        .relaxationVaultSeconds,
    ).toBe(0);
  });
  it("does not apply stale idle/completed resets to fresh currency earned in another mode", () => {
    const completed = advanceFocusRest(
      startFocusRest(10000, config, at),
      bank(),
      at + 10000,
    ).run;
    const freshFlow = bank({
      availableRestTime: 90,
      relaxationVaultSeconds: 120,
      totalEarnedToday: 210,
    });
    for (const run of [createFocusRest(at), completed]) {
      expect(advanceFocusRest(run, freshFlow, at + 86400000).flow).toBe(
        freshFlow,
      );
      expect(resetFocusRest(run, freshFlow, at + 86400000).flow).toBe(
        freshFlow,
      );
    }
  });
  it("handles local end times and clearly treats an earlier time as tomorrow", () => {
    expect(focusDurationUntil("12:30", at)).toBe(1800000);
    expect(focusDurationUntil("11:30", at)).toBe(23.5 * 3600000);
    expect(focusDurationUntil("25:00", at)).toBeNull();
    expect(focusDurationUntil("", at)).toBeNull();
  });
  it("uses faithful, finite arc ratios including zero balances", () => {
    expect(focusRestArcShares(5000, 1000)).toEqual({
      focus: 5 / 6,
      rest: 1 / 6,
    });
    expect(focusRestArcShares(0, 0)).toEqual({ focus: 0, rest: 0 });
    expect(focusRestArcShares(Infinity, 1000)).toEqual({ focus: 0, rest: 1 });
  });
  it("validates persisted checkpoints and rejects corrupt or unbounded budgets", () => {
    expect(
      normalizeFocusRest(
        JSON.parse(JSON.stringify(startFocusRest(60000, config, at))),
      ),
    ).not.toBeNull();
    expect(
      normalizeFocusRest({ ...createFocusRest(at), phase: "rest" }),
    ).toBeNull();
    expect(
      normalizeFocusRest({ ...createFocusRest(at), workTotalMs: Infinity }),
    ).toBeNull();
    expect(() => startFocusRest(86400001, config, at)).toThrow();
    expect(() => startFocusRest(0, config, at)).toThrow();
  });
});
