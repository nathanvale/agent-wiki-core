import { z } from "zod";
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
  | "date-order";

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
  "Repair: fix every finding in people-list.json by position and kind and run the command again.";

function findingMessage(findings: readonly PeopleListFinding[]): string {
  const parts = findings.map(
    (finding) => `${finding.position} (${finding.kind})`,
  );
  return `${peopleListFile} cannot be used (${parts.join("; ")}). ${peopleListRepair}`;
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

function parsePeopleListRows(
  parsedRows: readonly z.infer<typeof peopleListRowSchema>[],
): PeopleListOutcome {
  const dateFindings: PeopleListFinding[] = [];
  const rows: PeopleListRow[] = [];
  for (const [index, row] of parsedRows.entries()) {
    const fromMilliseconds =
      row.from === undefined ? null : Date.parse(row.from);
    const throughMilliseconds =
      row.through === undefined ? null : Date.parse(row.through);
    if (
      fromMilliseconds !== null &&
      throughMilliseconds !== null &&
      fromMilliseconds >= throughMilliseconds
    ) {
      dateFindings.push({
        position: `rows.${String(index)}`,
        kind: "date-order",
      });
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
  return dateFindings.length > 0 ? refused(dateFindings) : { ok: true, rows };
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
  const parsed = peopleListSchema.safeParse(raw);
  if (!parsed.success) {
    return refused(
      parsed.error.issues.map((issue) => ({
        position: issuePosition(issue),
        kind: issueKind(issue),
      })),
    );
  }
  return parsePeopleListRows(parsed.data.rows);
}
