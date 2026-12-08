import { checkBatch } from "../ingestion/batch/rules.ts";
import type { IngestionDeclarations } from "../ingestion/rules.ts";
import {
  addUniqueFinding,
  declaredSourceOf,
  runConnectorStep,
} from "./conformance-core.ts";
import type {
  ConnectorConformanceFinding,
  ConnectorConformanceSubject,
} from "./conformance-core.ts";

type ParsedMoveItem = {
  readonly id: string;
  readonly occurred: string;
  readonly locator: string;
};

function parseMoveItem(value: unknown): ParsedMoveItem | null {
  if (typeof value !== "object" || value === null) return null;
  try {
    const id: unknown = Reflect.get(value, "id");
    const occurred: unknown = Reflect.get(value, "occurred");
    const locator: unknown = Reflect.get(value, "locator");
    if (
      typeof id !== "string" ||
      typeof occurred !== "string" ||
      typeof locator !== "string"
    ) {
      return null;
    }
    return { id, occurred, locator };
  } catch (error) {
    void error;
    return null;
  }
}

function buildMoveValidationBatch(input: {
  readonly source: string;
  readonly declarations: IngestionDeclarations;
  readonly item: ParsedMoveItem;
}): unknown {
  const { source, declarations, item } = input;
  const declaredSource = declaredSourceOf(declarations, source);
  const channel = declaredSource?.channels[0];
  const family = declarations.families[0] ?? "person";
  const recordId = `${family}_scheduled_move_check`;
  const kindEntries = Object.entries(declarations.kinds);
  const chosenKind =
    kindEntries.find(([, declaration]) => declaration.consent !== "required") ??
    kindEntries[0];
  const kindName = chosenKind?.[0] ?? "interaction";
  const requiresConsent = chosenKind?.[1].consent === "required";
  const occurredMs = Date.parse(item.occurred);
  const windowFrom = Number.isNaN(occurredMs)
    ? "2026-01-01T00:00:00Z"
    : item.occurred;
  const windowThrough = Number.isNaN(occurredMs)
    ? "2026-01-02T00:00:00Z"
    : new Date(occurredMs + 60_000).toISOString();
  return {
    version: 1,
    source,
    window: { from: windowFrom, through: windowThrough },
    records: [recordId],
    items: [
      {
        id: item.id,
        kind: kindName,
        record: recordId,
        locator: item.locator,
        occurred: item.occurred,
        ...(channel === undefined ? {} : { channel }),
        ...(requiresConsent
          ? {
              consent: {
                from: "all-participants",
                recorded: "2026-01-01",
              },
            }
          : {}),
      },
    ],
  };
}

async function validateMoveBatches(input: {
  readonly source: string;
  readonly declarations: IngestionDeclarations;
  readonly items: readonly ParsedMoveItem[];
  readonly findings: ConnectorConformanceFinding[];
}): Promise<void> {
  for (const item of input.items) {
    const checked = await runConnectorStep(() => {
      const batch = buildMoveValidationBatch({
        source: input.source,
        declarations: input.declarations,
        item,
      });
      return checkBatch(batch, input.declarations);
    });
    if (!checked.ok || !checked.value.ok) {
      addUniqueFinding(
        input.findings,
        "scheduled-move",
        "scheduled-move-batch-invalid",
      );
    }
  }
}

async function checkMoveInvariants<RecordFixture>(input: {
  readonly subject: ConnectorConformanceSubject<RecordFixture>;
  readonly beforeRecord: RecordFixture;
  readonly afterRecord: RecordFixture;
  readonly beforeItem: ParsedMoveItem;
  readonly afterItem: ParsedMoveItem;
  readonly findings: ConnectorConformanceFinding[];
}): Promise<void> {
  const {
    subject,
    beforeRecord,
    afterRecord,
    beforeItem,
    afterItem,
    findings,
  } = input;
  if (beforeItem.id !== afterItem.id) {
    addUniqueFinding(findings, "scheduled-move", "scheduled-move-id-changed");
  }
  const makeBefore = await runConnectorStep(() =>
    subject.makeLocator(beforeRecord),
  );
  const makeAfter = await runConnectorStep(() =>
    subject.makeLocator(afterRecord),
  );
  const locatorChanged =
    beforeItem.locator !== afterItem.locator ||
    (makeBefore.ok && makeAfter.ok && makeBefore.value !== makeAfter.value);
  if (locatorChanged) {
    addUniqueFinding(
      findings,
      "scheduled-move",
      "scheduled-move-locator-changed",
    );
  }
  const beforeMs = Date.parse(beforeItem.occurred);
  const afterMs = Date.parse(afterItem.occurred);
  const occurredUnchanged =
    beforeItem.occurred === afterItem.occurred ||
    (!Number.isNaN(beforeMs) && !Number.isNaN(afterMs) && beforeMs === afterMs);
  if (occurredUnchanged) {
    addUniqueFinding(
      findings,
      "scheduled-move",
      "scheduled-move-occurred-unchanged",
    );
  }
}

export async function checkScheduledMove<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const findings: ConnectorConformanceFinding[] = [];
  const declaredSource = declaredSourceOf(subject.declarations, subject.source);
  if (declaredSource === null || declaredSource.scheduled !== true) {
    return findings;
  }
  const fixture = subject.scheduledMoveFixture;
  if (fixture === undefined) {
    addUniqueFinding(
      findings,
      "scheduled-move",
      "scheduled-move-fixture-missing",
    );
    return findings;
  }
  const beforeStep = await runConnectorStep(() =>
    fixture.itemOf(fixture.before),
  );
  const afterStep = await runConnectorStep(() => fixture.itemOf(fixture.after));
  const beforeItem = beforeStep.ok ? parseMoveItem(beforeStep.value) : null;
  const afterItem = afterStep.ok ? parseMoveItem(afterStep.value) : null;
  if (beforeItem === null || afterItem === null) {
    addUniqueFinding(
      findings,
      "scheduled-move",
      "scheduled-move-item-of-threw",
    );
    return findings;
  }
  await validateMoveBatches({
    source: subject.source,
    declarations: subject.declarations,
    items: [beforeItem, afterItem],
    findings,
  });
  await checkMoveInvariants({
    subject,
    beforeRecord: fixture.before,
    afterRecord: fixture.after,
    beforeItem,
    afterItem,
    findings,
  });
  return findings;
}
