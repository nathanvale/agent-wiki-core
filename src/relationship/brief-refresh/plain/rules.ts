import { z } from "zod";

const recordLineSchema = z.object({
  record: z.string(),
  status: z.enum(["written", "unchanged", "rescued", "refused"]),
  headingsWritten: z.array(z.string()).optional(),
  kept: z
    .array(z.object({ heading: z.string(), keptLines: z.array(z.string()) }))
    .optional(),
  finding: z.string().optional(),
});

const briefRefreshDataSchema = z.object({
  records: z.array(recordLineSchema),
  today: z.array(z.object({ record: z.string(), at: z.string() })),
});

type RecordLine = z.infer<typeof recordLineSchema>;

function plural(count: number, word: string): string {
  return `${String(count)} ${word}${count === 1 ? "" : "s"}`;
}

function recordPlainLine(line: RecordLine): readonly string[] {
  const headings = (line.headingsWritten ?? []).join(", ");
  switch (line.status) {
    case "written":
      return [`Written: ${line.record} (${headings}).`];
    case "rescued": {
      const kept = (line.kept ?? [])
        .map(
          (edit) =>
            `${plural(edit.keptLines.length, "line")} from ${edit.heading}`,
        )
        .join(", ");
      return [
        `Rescued: ${line.record} (${headings}); kept ${kept} as a reflection.`,
      ];
    }
    case "refused":
      return [`Refused: ${line.record}: ${line.finding ?? ""}`];
    case "unchanged":
      return [];
    default: {
      const unhandled: never = line.status;
      return unhandled;
    }
  }
}

export function briefRefreshPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const parsed = briefRefreshDataSchema.safeParse(envelope.result.data);
  if (!parsed.success) return [];
  const { records, today } = parsed.data;
  const unchanged = records.filter((line) => line.status === "unchanged");
  const todayText =
    today.length === 0
      ? "none"
      : today.map((entry) => `${entry.record} at ${entry.at}`).join(", ");
  return [
    ...records.flatMap(recordPlainLine),
    `Unchanged: ${plural(unchanged.length, "record")}.`,
    `Today: ${todayText}.`,
  ];
}
