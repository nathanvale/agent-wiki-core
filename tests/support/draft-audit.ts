import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  pushBatchInProcess,
  recordedChapter,
  runChapterPlanInProcess,
} from "./chapter-plan.ts";
import { readObject, readString } from "./json.ts";
import {
  approvedChapterPlainWith,
  writeRecordedBlocks,
} from "./relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";
import { testFolder } from "./test-folder.ts";

function readLineNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`Expected integer at ${label}.`);
  }
  return value;
}

type DraftAuditFindingView = {
  readonly check: string;
  readonly kind: string;
  readonly line: number;
  readonly detail: string;
};

type DraftAuditView = {
  readonly status: string;
  readonly findings: readonly DraftAuditFindingView[];
};

type PlanStems = {
  readonly chapterKey: string;
  readonly summaryStem: string;
  readonly provenanceStem: string;
};

type DraftChangedLineView =
  | { readonly kind: "added"; readonly line: number; readonly text: string }
  | { readonly kind: "removed"; readonly text: string };

type ProposedSummaryView =
  | { readonly status: "unchanged"; readonly current: string | null }
  | {
      readonly status: "changed";
      readonly current: string | null;
      readonly proposed: string;
    };

type DraftAuditDetailsView = DraftAuditView & {
  readonly changedLines: readonly DraftChangedLineView[];
  readonly proposedSummary: ProposedSummaryView;
};

function readNullableString(value: unknown, label: string): string | null {
  if (value === null) return null;
  return readString(value, label);
}

function readChangedLine(value: unknown, label: string): DraftChangedLineView {
  return readObject(value, label, (fields): DraftChangedLineView => {
    const kind = readString(fields["kind"], `${label}.kind`);
    const text = readString(fields["text"], `${label}.text`);
    if (kind === "added") {
      return {
        kind: "added",
        line: readLineNumber(fields["line"], `${label}.line`),
        text,
      };
    }
    if (kind === "removed") {
      if (Object.hasOwn(fields, "line")) {
        throw new Error(
          `Removed changed line at ${label} must not carry line.`,
        );
      }
      return { kind: "removed", text };
    }
    throw new Error(`Unexpected changed line kind "${kind}" at ${label}.`);
  });
}

function readProposedSummary(
  value: unknown,
  label: string,
): ProposedSummaryView {
  return readObject(value, label, (fields): ProposedSummaryView => {
    const status = readString(fields["status"], `${label}.status`);
    const current = readNullableString(fields["current"], `${label}.current`);
    if (status === "unchanged") {
      return { status: "unchanged", current };
    }
    if (status === "changed") {
      return {
        status: "changed",
        current,
        proposed: readString(fields["proposed"], `${label}.proposed`),
      };
    }
    throw new Error(
      `Unexpected proposedSummary status "${status}" at ${label}.`,
    );
  });
}

export function readDraftAuditDetails(data: unknown): DraftAuditDetailsView {
  const base = readDraftAudit(data);
  const root = readObject(data, "chapter plan data", (record) => record);
  const draft = readObject(root["draft"], "chapter plan data.draft", (r) => r);
  const rawChanged = draft["changedLines"];
  if (!Array.isArray(rawChanged)) {
    throw new Error("Expected array at draft.changedLines.");
  }
  return {
    ...base,
    changedLines: rawChanged.map((entry: unknown, index) =>
      readChangedLine(entry, `draft.changedLines[${String(index)}]`),
    ),
    proposedSummary: readProposedSummary(
      draft["proposedSummary"],
      "draft.proposedSummary",
    ),
  };
}

export async function runChapterPlanDraftEnvelopeInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
  record = "person_ada",
) {
  const outcome = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    record,
    "--draft",
    draftPath,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from chapter plan --draft.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  return outcome.envelope;
}

export async function runChapterPlanDraftDetailsInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
  record = "person_ada",
): Promise<DraftAuditDetailsView> {
  const envelope = await runChapterPlanDraftEnvelopeInProcess(
    cli,
    wiki,
    draftPath,
    record,
  );
  return readDraftAuditDetails(envelope.result.data);
}

export function readDraftAudit(data: unknown): DraftAuditView {
  const root = readObject(data, "chapter plan data", (record) => record);
  const draft = readObject(root["draft"], "chapter plan data.draft", (r) => r);
  const status = readString(draft["status"], "draft.status");
  const rawFindings = draft["findings"];
  if (!Array.isArray(rawFindings)) {
    throw new Error("Expected array at draft.findings.");
  }
  const findings = rawFindings.map((entry: unknown, index) =>
    readObject(entry, `draft.findings[${String(index)}]`, (fields) => ({
      check: readString(fields["check"], "finding.check"),
      kind: readString(fields["kind"], "finding.kind"),
      line: readLineNumber(fields["line"], "finding.line"),
      detail: readString(fields["detail"], "finding.detail"),
    })),
  );
  return { status, findings };
}

export async function readPlanStems(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  record = "person_ada",
): Promise<PlanStems> {
  const data = readObject(
    await runChapterPlanInProcess(cli, wiki, record),
    "chapter plan data",
    (r) => r,
  );
  return {
    chapterKey: readString(data["chapterKey"], "chapterKey"),
    summaryStem: readString(data["summaryStem"], "summaryStem"),
    provenanceStem: readString(data["provenanceStem"], "provenanceStem"),
  };
}

export function writeDraftFile(content: string, name = "draft.md"): string {
  const folder = testFolder("draft-audit-file");
  const path = join(folder, name);
  writeFileSync(path, content, "utf8");
  return path;
}

export function buildChapterBlock(options: {
  readonly heading: string;
  readonly summaryLine: string;
  readonly claims: readonly string[];
  readonly provenanceLine?: string | null;
}): string {
  const lines = [
    `### ${options.heading}`,
    "",
    options.summaryLine,
    ...(options.claims.length === 0 ? [] : ["", ...options.claims]),
    ...(options.provenanceLine === undefined || options.provenanceLine === null
      ? []
      : [`provenance: ${options.provenanceLine}`]),
  ];
  return lines.join("\n");
}

export const defaultDraftThroughLine =
  "Ada is a friend from the allotment garden.";

export function buildDraftSection(
  blocks: readonly string[],
  options: {
    readonly heading?: string;
    readonly lineEnding?: "\n" | "\r\n";
    readonly summary?: string | null;
  } = {},
): string {
  const heading = options.heading ?? "Relationship";
  const eol = options.lineEnding ?? "\n";
  const summary =
    options.summary === undefined ? defaultDraftThroughLine : options.summary;
  const headerLines =
    summary === null ? [] : ["---", `summary: "${summary}"`, "---", ""];
  return [
    ...headerLines,
    `## ${heading}`,
    "",
    ...blocks.flatMap((block) => [block, ""]),
  ]
    .join("\n")
    .trimEnd()
    .concat("\n")
    .replaceAll("\n", eol);
}

export async function runChapterPlanDraftInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftPath: string,
  record = "person_ada",
): Promise<DraftAuditView> {
  const outcome = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    record,
    "--draft",
    draftPath,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from chapter plan --draft.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  return readDraftAudit(outcome.envelope.result.data);
}

export const draftAuditClock = "2026-05-15T12:00:00Z";
export const draftAuditClosingDay = "2026-05-15";

export function createDraftAuditCli(
  stateHome: string,
  clock = draftAuditClock,
) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clock),
    },
  });
}

export async function setupTwoChapterDraftAuditWiki() {
  const marchHeading = "2026-03 March · Spring beds cleared";
  const marchSummary =
    "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
  const febHeading = "2026-02 February · Winter rain";
  const febSummary =
    "1 Feb to 28 Feb 2026 · 12 texts · no gaps · approved by Ada";
  const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
  const febPlain = approvedChapterPlainWith(febHeading, febSummary);

  const base = await writeRecordedBlocks([
    recordedChapter({
      key: "2026-03 March",
      heading: marchHeading,
      summaryLine: marchSummary,
      window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
      approved: "2026-04-02 by Ada",
      appearance: "approved",
    }),
    recordedChapter({
      key: "2026-02 February",
      heading: febHeading,
      summaryLine: febSummary,
      window: "2026-02-01 to 2026-02-28 Europe/Lisbon",
      approved: "2026-03-02 by Ada",
      appearance: "approved",
    }),
  ]);
  const cli = createDraftAuditCli(base.stateHome);
  await pushBatchInProcess(cli, base.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-04-01T00:00:00+01:00",
      through: "2026-05-01T00:00:00+01:00",
    },
    records: ["person_ada"],
    items: [
      {
        id: "chat-1",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:1",
        occurred: "2026-04-10T10:00:00+01:00",
      },
      {
        id: "chat-2",
        kind: "interaction",
        record: "person_ada",
        channel: "direct",
        locator: "chat:2",
        occurred: "2026-04-12T10:00:00+01:00",
      },
    ],
  });
  const stems = await readPlanStems(cli, base.wiki);
  const validNewBlock = buildChapterBlock({
    heading: "2026-04 April · Seedlings planted",
    summaryLine: `${stems.summaryStem} · approved by Ada`,
    claims: ["- Observed: We met twice at the allotment."],
    provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
  });
  return {
    wiki: base.wiki,
    stateHome: base.stateHome,
    cli,
    stems,
    marchPlain,
    febPlain,
    validNewBlock,
  };
}
