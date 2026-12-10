import type { RecordId } from "../../note-surface/rules.ts";
import type { RecordRefreshPlan } from "./prepare.ts";

export type TodayEntry = { readonly record: RecordId; readonly at: string };

type ListedStanding = "planned" | "refused" | "shared";

const standingRank: Readonly<Record<ListedStanding, number>> = {
  planned: 0,
  refused: 1,
  shared: 2,
};

export class ListedPlans {
  readonly #plans = new Map<
    RecordId,
    {
      readonly standing: ListedStanding;
      readonly plan: RecordRefreshPlan;
      readonly today: readonly TodayEntry[];
    }
  >();
  readonly #listed = new Set<RecordId>();
  readonly #todayUnplanned = new Map<RecordId, readonly TodayEntry[]>();

  listOnce(recordId: RecordId): boolean {
    if (this.#listed.has(recordId)) return false;
    this.#listed.add(recordId);
    return true;
  }

  isRefused(recordId: RecordId): boolean {
    const held = this.#plans.get(recordId);
    return held !== undefined && held.standing !== "planned";
  }

  putTodayUnplanned(recordId: RecordId, today: readonly TodayEntry[]): void {
    if (today.length > 0) this.#todayUnplanned.set(recordId, today);
  }

  put(
    standing: ListedStanding,
    plan: RecordRefreshPlan,
    today: readonly TodayEntry[] = [],
  ): void {
    const held = this.#plans.get(plan.recordId);
    if (
      held !== undefined &&
      standingRank[held.standing] >= standingRank[standing]
    ) {
      return;
    }
    this.#plans.set(plan.recordId, { standing, plan, today });
  }

  result(): {
    readonly plans: readonly RecordRefreshPlan[];
    readonly today: readonly TodayEntry[];
  } {
    const held = [...this.#plans.values()];
    const unplanned = [...this.#todayUnplanned].flatMap(([recordId, today]) =>
      this.#plans.has(recordId) ? [] : today,
    );
    return {
      plans: held.map((entry) => entry.plan),
      today: [...held.flatMap((entry) => entry.today), ...unplanned],
    };
  }
}
