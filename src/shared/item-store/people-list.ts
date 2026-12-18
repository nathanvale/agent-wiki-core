import { z } from "zod";
import { refusalLine } from "../refusal-line.ts";
import { contactValues } from "../../contact-values/rules.ts";
import { partyKeyShape } from "../../ingestion/party-key/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import { ingestionStringShapes } from "../../ingestion/rules.ts";
import { readBoundedUtf8File } from "../bounded-file.ts";

const peopleListFile = "people-list.json";
const peopleListLimitBytes = 1024 * 1024;

const recordIdSchema = z
  .string()
  .regex(new RegExp(ingestionStringShapes.recordId));
const instantSchema = z
  .string()
  .regex(new RegExp(ingestionStringShapes.instant));

const peopleListRowSchema = z.strictObject({
  party: partyKeyShape,
  record: recordIdSchema,
  from: instantSchema.optional(),
  through: instantSchema.optional(),
});

const peopleListSchema = z.strictObject({
  version: z.literal(1),
  rows: z.array(peopleListRowSchema),
});

type PeopleListFindingKind =
  | "unreadable"
  | "json"
  | "version"
  | "unknown-key"
  | "instant"
  | "shape"
  | "date-order"
  | "overlap"
  | "contact-value";

type PeopleListFinding = {
  readonly position: string;
  readonly kind: PeopleListFindingKind;
};

export type PeopleListRow = {
  readonly party: PartyKey;
  readonly record: string;
  readonly from: string | null;
  readonly through: string | null;
  readonly fromMilliseconds: number | null;
  readonly throughMilliseconds: number | null;
};

type PeopleListOutcome =
  | { readonly ok: true; readonly rows: readonly PeopleListRow[] }
  | {
      readonly ok: false;
      readonly findings: readonly PeopleListFinding[];
      readonly message: string;
    };

const peopleListRepair =
  "fix every finding in people-list.json by position and kind and run the command again.";

function findingMessage(findings: readonly PeopleListFinding[]): string {
  const parts = findings.map(
    (finding) => `${finding.position} (${finding.kind})`,
  );
  return refusalLine({
    problem: `${peopleListFile} cannot be used (${parts.join("; ")}).`,
    repair: peopleListRepair,
  });
}

function refused(findings: readonly PeopleListFinding[]): PeopleListOutcome {
  return {
    ok: false,
    findings,
    message: findingMessage(findings),
  };
}

function issueKind(issue: z.core.$ZodIssue): PeopleListFindingKind {
  if (issue.code === "unrecognized_keys") return "unknown-key";
  const path = issue.path;
  if (path[0] === "version") return "version";
  const last = path.at(-1);
  if (last === "from" || last === "through") return "instant";
  return "shape";
}

function issuePosition(issue: z.core.$ZodIssue): string {
  if (issue.path.length === 0) return "$";
  return issue.path.map((step) => String(step)).join(".");
}

function holdsContactValue(value: unknown): boolean {
  return (
    typeof value === "string" &&
    contactValues(value, { mode: "strict" }).length > 0
  );
}

function rawRecordContactPositions(raw: unknown): ReadonlySet<string> {
  const positions = new Set<string>();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return positions;
  }
  const rows: unknown = new Map(Object.entries(raw)).get("rows");
  if (!Array.isArray(rows)) return positions;
  for (let index = 0; index < rows.length; index += 1) {
    const entry: unknown = rows[index];
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record: unknown = new Map(Object.entries(entry)).get("record");
    if (holdsContactValue(record)) {
      positions.add(`rows.${String(index)}.record`);
    }
  }
  return positions;
}

type RowInterval = {
  readonly fromMs: number;
  readonly throughMs: number;
};

function rowsOverlap(left: RowInterval, right: RowInterval): boolean {
  return left.fromMs < right.throughMs && right.fromMs < left.throughMs;
}

function rowDateFindings(
  index: number,
  fromMilliseconds: number | null,
  throughMilliseconds: number | null,
): readonly PeopleListFinding[] {
  const issues: PeopleListFinding[] = [];
  if (fromMilliseconds !== null && Number.isNaN(fromMilliseconds)) {
    issues.push({ position: `rows.${String(index)}.from`, kind: "instant" });
  }
  if (throughMilliseconds !== null && Number.isNaN(throughMilliseconds)) {
    issues.push({ position: `rows.${String(index)}.through`, kind: "instant" });
  }
  if (
    issues.length === 0 &&
    fromMilliseconds !== null &&
    throughMilliseconds !== null &&
    fromMilliseconds >= throughMilliseconds
  ) {
    issues.push({ position: `rows.${String(index)}`, kind: "date-order" });
  }
  return issues;
}

function recordRowOverlap(
  intervalsByParty: Map<PartyKey, RowInterval[]>,
  party: PartyKey,
  interval: RowInterval,
): boolean {
  const existing = intervalsByParty.get(party) ?? [];
  const overlaps = existing.some((earlier) => rowsOverlap(earlier, interval));
  existing.push(interval);
  intervalsByParty.set(party, existing);
  return overlaps;
}

function parsePeopleListRows(
  parsedRows: readonly z.infer<typeof peopleListRowSchema>[],
): PeopleListOutcome {
  const findings: PeopleListFinding[] = [];
  const rows: PeopleListRow[] = [];
  const intervalsByParty = new Map<PartyKey, RowInterval[]>();
  for (const [index, row] of parsedRows.entries()) {
    if (holdsContactValue(row.record)) {
      findings.push({
        position: `rows.${String(index)}.record`,
        kind: "contact-value",
      });
    }
    const fromMilliseconds =
      row.from === undefined ? null : Date.parse(row.from);
    const throughMilliseconds =
      row.through === undefined ? null : Date.parse(row.through);
    const dateIssues = rowDateFindings(
      index,
      fromMilliseconds,
      throughMilliseconds,
    );
    if (dateIssues.length > 0) {
      findings.push(...dateIssues);
    } else if (
      recordRowOverlap(intervalsByParty, row.party, {
        fromMs: fromMilliseconds ?? Number.NEGATIVE_INFINITY,
        throughMs: throughMilliseconds ?? Number.POSITIVE_INFINITY,
      })
    ) {
      findings.push({ position: `rows.${String(index)}`, kind: "overlap" });
    }
    rows.push({
      party: row.party,
      record: row.record,
      from: row.from ?? null,
      through: row.through ?? null,
      fromMilliseconds,
      throughMilliseconds,
    });
  }
  return findings.length > 0 ? refused(findings) : { ok: true, rows };
}

export function readPeopleList(wikiRoot: string): PeopleListOutcome {
  const read = readBoundedUtf8File(
    wikiRoot,
    peopleListFile,
    peopleListLimitBytes,
  );
  if (!read.ok) {
    return read.reason === "missing"
      ? { ok: true, rows: [] }
      : refused([{ position: "$", kind: "unreadable" }]);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(read.text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return refused([{ position: "$", kind: "json" }]);
    }
    throw error;
  }
  const contactPositions = rawRecordContactPositions(raw);
  const parsed = peopleListSchema.safeParse(raw);
  if (!parsed.success) {
    const schemaFindings: PeopleListFinding[] = parsed.error.issues.map(
      (issue) => {
        const position = issuePosition(issue);
        const kind = contactPositions.has(position)
          ? "contact-value"
          : issueKind(issue);
        return { position, kind };
      },
    );
    const covered = new Set(schemaFindings.map((finding) => finding.position));
    for (const position of contactPositions) {
      if (!covered.has(position)) {
        schemaFindings.push({ position, kind: "contact-value" });
      }
    }
    return refused(schemaFindings);
  }
  return parsePeopleListRows(parsed.data.rows);
}
