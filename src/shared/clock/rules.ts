type ClockSettingKey = "ingestion.clock" | "relationship.clock";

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
  const now = clock === undefined ? new Date() : clock();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return {
      ok: false,
      message: `The configured clock returned an invalid instant. Repair: return a valid Date from ${settingKey} and run the command again.`,
    };
  }
  return { ok: true, now };
}
