import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { timeSliceDb } from "../data/timesliceDb";
import { buildPlanningReview } from "../domain/planningReview";
import {
  readableDuration,
  type InsightsPeriod,
} from "../domain/activityInsights";
import type { TaskOccurrenceRecord } from "../domain/taskPlanning";

export function PlanningReview({ period }: { period: InsightsPeriod }) {
  const [tasks, setTasks] = useState<TaskOccurrenceRecord[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    const subscription = liveQuery(() =>
      timeSliceDb.taskOccurrences.toArray(),
    ).subscribe({
      next: (values) => {
        setTasks(values);
        setError(false);
      },
      error: () => setError(true),
    });
    return () => subscription.unsubscribe();
  }, []);
  const review = buildPlanningReview(tasks, period);
  return (
    <section
      className="mb-3 rounded-xl border border-slate-200 p-3"
      aria-label="Planning review"
    >
      <h3 className="font-semibold">
        {period === "today"
          ? "Daily"
          : period === "week"
            ? "Weekly"
            : "Monthly"}{" "}
        planning review
      </h3>
      <p className="mt-1 text-sm text-slate-600">
        {period === "week" ? "Monday–Sunday, local time. " : ""}Shared Tasks
        completed in this period. Legacy Daily and ad-hoc work remain in
        recorded-time Insights.
      </p>
      {error ? (
        <p className="mt-2 text-sm text-rose-700">
          Planning review could not be loaded.
        </p>
      ) : (
        <>
          <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
            <div>
              Completed tasks
              <strong className="block text-lg">{review.completedCount}</strong>
            </div>
            <div>
              Measured completions
              <strong className="block text-lg">{review.measuredCount}</strong>
            </div>
          </div>
          {review.measuredCount > 0 ? (
            <p className="mt-2 text-sm">
              Estimated {readableDuration(review.plannedSeconds * 1000)} ·
              actual {readableDuration(review.actualSeconds * 1000)} ·{" "}
              {review.deltaSeconds > 0 ? "over estimate" : "under estimate"} by{" "}
              {readableDuration(Math.abs(review.deltaSeconds) * 1000)}.
            </p>
          ) : (
            <p className="mt-2 text-sm text-slate-600">
              Complete a Shared Task with recorded focus time to compare
              estimates with actual work.
            </p>
          )}
          <p className="mt-2 text-sm text-slate-600">
            What helped you finish? What needs a smaller next step? No estimates
            or plans are changed by this review.
          </p>
        </>
      )}
    </section>
  );
}
