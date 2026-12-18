import { refusalLine } from "../refusal-line.ts";
export type ClockSettingKey =
  | "calendar.clock"
  | "family.clock"
  | "ingestion.clock"
  | "relationship.clock";

type ClockOutcome =
  | { readonly ok: true; readonly now: Date }
  | { readonly ok: false; readonly message: string };

export function clockFault(clock: unknown): string | null {
  return clock === undefined || typeof clock === "function"
    ? null
    : "clock must be a function returning a Date";
}

export function readClock(
  clock: (() => Date) | undefined,
  settingKey: ClockSettingKey,
): ClockOutcome {
  let now: unknown;
  if (clock === undefined) {
    now = new Date();
  } else {
    try {
      now = clock();
    } catch (thrown: unknown) {
      const detail = thrown instanceof Error ? thrown.message : String(thrown);
      const reason = detail === "" ? "" : ` (${detail})`;
      return {
        ok: false,
        message: refusalLine({
          problem: `The configured clock threw while reading the current instant${reason}.`,
          repair: `return a valid Date from ${settingKey} without throwing and run the command again.`,
        }),
      };
    }
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return {
      ok: false,
      message: refusalLine({
        problem: "The configured clock returned an invalid instant.",
        repair: `return a valid Date from ${settingKey} and run the command again.`,
      }),
    };
  }
  return { ok: true, now };
}
