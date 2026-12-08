import { checkBatch } from "../ingestion/batch/rules.ts";
import type { OriginalResolver } from "../ingestion/locator/rules.ts";
import {
  addUniqueFinding,
  isValidDeclarations,
  parseOriginalOutcome,
  runConnectorStep,
} from "./conformance-core.ts";
import type {
  ConnectorConformanceFinding,
  ConnectorConformanceFindingKind,
  ConnectorConformanceSubject,
} from "./conformance-core.ts";

async function checkResolverStatus(options: {
  readonly resolver: OriginalResolver;
  readonly locator: string;
  readonly expectedStatus: "not-found" | "unavailable" | "version-unknown";
  readonly mismatchKind: ConnectorConformanceFindingKind;
  readonly findings: ConnectorConformanceFinding[];
}): Promise<void> {
  const outcome = await runConnectorStep(() =>
    options.resolver(options.locator),
  );
  if (!outcome.ok) {
    addUniqueFinding(options.findings, "original-resolver", "resolver-threw");
    return;
  }
  const parsed = parseOriginalOutcome(outcome.value);
  if (parsed === null || parsed.status !== options.expectedStatus) {
    addUniqueFinding(
      options.findings,
      "original-resolver",
      options.mismatchKind,
    );
  }
}

async function checkResolverExisting<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
  findings: ConnectorConformanceFinding[],
): Promise<void> {
  const { resolver } = subject;
  const existing = await runConnectorStep(() =>
    resolver.live(resolver.existingLocator),
  );
  if (!existing.ok) {
    addUniqueFinding(findings, "original-resolver", "resolver-threw");
    return;
  }
  const parsedExisting = parseOriginalOutcome(existing.value);
  if (parsedExisting === null || parsedExisting.status !== "found") {
    addUniqueFinding(
      findings,
      "original-resolver",
      "resolver-existing-not-found",
    );
  } else if (
    parsedExisting.text.length === 0 ||
    parsedExisting.text !== resolver.expectedText
  ) {
    addUniqueFinding(findings, "original-resolver", "resolver-text-mismatch");
  }
}

export async function checkOriginalResolver<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const findings: ConnectorConformanceFinding[] = [];
  const { resolver } = subject;
  await checkResolverExisting(subject, findings);
  await checkResolverStatus({
    resolver: resolver.live,
    locator: resolver.deletedLocator,
    expectedStatus: "not-found",
    mismatchKind: "resolver-deleted-unexpected",
    findings,
  });
  await checkResolverStatus({
    resolver: resolver.live,
    locator: resolver.unknownVersionLocator,
    expectedStatus: "version-unknown",
    mismatchKind: "resolver-unknown-version-unexpected",
    findings,
  });
  await checkResolverStatus({
    resolver: resolver.unreachable,
    locator: resolver.existingLocator,
    expectedStatus: "unavailable",
    mismatchKind: "resolver-unreachable-unexpected",
    findings,
  });
  return findings;
}

export async function checkSampleBatches<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const findings: ConnectorConformanceFinding[] = [];
  if (subject.sampleBatches.length === 0) {
    addUniqueFinding(findings, "sample-batches", "empty-fixture");
    return findings;
  }
  if (!isValidDeclarations(subject.declarations)) {
    addUniqueFinding(findings, "sample-batches", "declarations-invalid");
    return findings;
  }
  for (const batch of subject.sampleBatches) {
    const checked = await runConnectorStep(() =>
      checkBatch(batch, subject.declarations),
    );
    if (!checked.ok || !checked.value.ok) {
      addUniqueFinding(findings, "sample-batches", "sample-batch-invalid");
    }
  }
  return findings;
}
