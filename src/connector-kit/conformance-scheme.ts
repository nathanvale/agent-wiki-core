import { contactValues } from "../contact-values/rules.ts";
import { locatorSchemeFinding } from "../ingestion/locator/rules.ts";
import {
  addUniqueFinding,
  allSubjectRecords,
  declaredSourceOf,
  isValidDeclarations,
  parseReadIdentityOutcome,
  runConnectorStep,
} from "./conformance-core.ts";
import type {
  ConnectorConformanceFinding,
  ConnectorConformanceFindingKind,
  ConnectorConformanceSubject,
} from "./conformance-core.ts";

async function checkIdentityFixtureBehaviour<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
  findings: ConnectorConformanceFinding[],
): Promise<void> {
  if (subject.identityFixture.kind === "source-id") {
    const { original, edited } =
      subject.identityFixture.sameIdentityEditedContent;
    const originalOutcome = await runConnectorStep(() =>
      subject.makeLocator(original),
    );
    const editedOutcome = await runConnectorStep(() =>
      subject.makeLocator(edited),
    );
    if (!originalOutcome.ok || !editedOutcome.ok) {
      addUniqueFinding(findings, "scheme-declaration", "make-locator-threw");
      return;
    }
    if (originalOutcome.value !== editedOutcome.value) {
      addUniqueFinding(
        findings,
        "scheme-declaration",
        "source-id-changed-on-edit",
      );
    }
    return;
  }

  const { identicalBytesAtDifferentPaths, distinctBytes } =
    subject.identityFixture;
  const sameFirst = await runConnectorStep(() =>
    subject.makeLocator(identicalBytesAtDifferentPaths.first),
  );
  const sameSecond = await runConnectorStep(() =>
    subject.makeLocator(identicalBytesAtDifferentPaths.second),
  );
  if (!sameFirst.ok || !sameSecond.ok) {
    addUniqueFinding(findings, "scheme-declaration", "make-locator-threw");
  } else if (sameFirst.value !== sameSecond.value) {
    addUniqueFinding(
      findings,
      "scheme-declaration",
      "content-identity-changed-on-path",
    );
  }

  const distinctFirst = await runConnectorStep(() =>
    subject.makeLocator(distinctBytes.first),
  );
  const distinctSecond = await runConnectorStep(() =>
    subject.makeLocator(distinctBytes.second),
  );
  if (!distinctFirst.ok || !distinctSecond.ok) {
    addUniqueFinding(findings, "scheme-declaration", "make-locator-threw");
  } else if (distinctFirst.value === distinctSecond.value) {
    addUniqueFinding(
      findings,
      "scheme-declaration",
      "content-identity-collided",
    );
  }
}

export async function checkSchemeDeclaration<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const findings: ConnectorConformanceFinding[] = [];
  if (!isValidDeclarations(subject.declarations)) {
    addUniqueFinding(findings, "scheme-declaration", "declarations-invalid");
    return findings;
  }
  const source = declaredSourceOf(subject.declarations, subject.source);
  if (source === null) {
    addUniqueFinding(findings, "scheme-declaration", "source-undeclared");
    return findings;
  }
  if (source.locator === undefined) {
    addUniqueFinding(findings, "scheme-declaration", "scheme-missing");
  } else if (source.locator.identity !== subject.identityFixture.kind) {
    addUniqueFinding(findings, "scheme-declaration", "identity-kind-mismatch");
  }
  if (subject.summaryCounted === "counted" && source.countName === undefined) {
    addUniqueFinding(findings, "scheme-declaration", "count-name-missing");
  }
  await checkIdentityFixtureBehaviour(subject, findings);
  return findings;
}

export async function checkLocatorAndContact<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const findings: ConnectorConformanceFinding[] = [];
  if (
    subject.sourceReads.first.length === 0 ||
    subject.sourceReads.reorderedMoved.length === 0
  ) {
    addUniqueFinding(findings, "locator-grammar-and-contact", "empty-fixture");
    return findings;
  }
  const scheme = declaredSourceOf(
    subject.declarations,
    subject.source,
  )?.locator;
  const prefix = `${subject.source}:`;
  for (const record of allSubjectRecords(subject)) {
    const made = await runConnectorStep(() => subject.makeLocator(record));
    if (!made.ok || typeof made.value !== "string") {
      addUniqueFinding(
        findings,
        "locator-grammar-and-contact",
        "make-locator-threw",
      );
      continue;
    }
    const locator = made.value;
    if (!locator.startsWith(prefix)) {
      addUniqueFinding(
        findings,
        "locator-grammar-and-contact",
        "locator-prefix",
      );
    } else if (
      scheme !== undefined &&
      locatorSchemeFinding(locator.slice(prefix.length), scheme.versions) !==
        null
    ) {
      addUniqueFinding(
        findings,
        "locator-grammar-and-contact",
        "locator-scheme",
      );
    }
    if (contactValues(locator, { mode: "strict" }).length > 0) {
      addUniqueFinding(
        findings,
        "locator-grammar-and-contact",
        "contact-value",
      );
    }
  }
  return findings;
}

async function verifyReadIdentityMatch<RecordFixture>(options: {
  readonly subject: ConnectorConformanceSubject<RecordFixture>;
  readonly locator: string;
  readonly expectedIdentity: string;
  readonly mismatchKind: ConnectorConformanceFindingKind;
  readonly findings: ConnectorConformanceFinding[];
}): Promise<void> {
  const read = await runConnectorStep(() =>
    options.subject.readIdentity(options.locator),
  );
  if (!read.ok) {
    addUniqueFinding(
      options.findings,
      "identity-round-trip",
      "read-identity-threw",
    );
    return;
  }
  const parsedRead = parseReadIdentityOutcome(read.value);
  if (
    parsedRead === null ||
    parsedRead.status !== "ok" ||
    parsedRead.identity !== options.expectedIdentity
  ) {
    addUniqueFinding(
      options.findings,
      "identity-round-trip",
      options.mismatchKind,
    );
  }
}

async function checkRecordReadBacks<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
  findings: ConnectorConformanceFinding[],
): Promise<void> {
  for (const record of [
    ...subject.sourceReads.first,
    ...subject.sourceReads.reorderedMoved,
  ]) {
    const made = await runConnectorStep(() => subject.makeLocator(record));
    if (!made.ok || typeof made.value !== "string") {
      addUniqueFinding(findings, "identity-round-trip", "make-locator-threw");
      continue;
    }
    const expected = await runConnectorStep(() => subject.identityOf(record));
    if (!expected.ok || typeof expected.value !== "string") {
      addUniqueFinding(findings, "identity-round-trip", "identity-of-threw");
      continue;
    }
    await verifyReadIdentityMatch({
      subject,
      locator: made.value,
      expectedIdentity: expected.value,
      mismatchKind: "round-trip-mismatch",
      findings,
    });
  }
}

export async function checkIdentityReadBack<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const findings: ConnectorConformanceFinding[] = [];
  if (
    subject.sourceReads.first.length === 0 ||
    subject.recordedLocators.length === 0
  ) {
    addUniqueFinding(findings, "identity-round-trip", "empty-fixture");
    return findings;
  }
  await checkRecordReadBacks(subject, findings);
  for (const recorded of subject.recordedLocators) {
    await verifyReadIdentityMatch({
      subject,
      locator: recorded.locator,
      expectedIdentity: recorded.identity,
      mismatchKind: "recorded-locator-mismatch",
      findings,
    });
  }
  return findings;
}
