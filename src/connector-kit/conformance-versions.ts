import {
  locatorSchemeFinding,
  locatorSchemeVersion,
} from "../ingestion/locator/rules.ts";
import {
  addUniqueFinding,
  declaredSourceOf,
  parseReadIdentityOutcome,
  runConnectorStep,
} from "./conformance-core.ts";
import type {
  ConnectorConformanceFinding,
  ConnectorConformanceSubject,
} from "./conformance-core.ts";

type RepeatCheckMode = "check" | "skip";

async function resolveRecordIdentityAndLocator<RecordFixture>(options: {
  readonly record: RecordFixture;
  readonly subject: ConnectorConformanceSubject<RecordFixture>;
  readonly findings: ConnectorConformanceFinding[];
  readonly repeatCheck: RepeatCheckMode;
}): Promise<{ readonly identity: string; readonly locator: string } | null> {
  const identity = await runConnectorStep(() =>
    options.subject.identityOf(options.record),
  );
  if (!identity.ok || typeof identity.value !== "string") {
    addUniqueFinding(
      options.findings,
      "export-stability-and-distinctness",
      "identity-of-threw",
    );
    return null;
  }
  const first = await runConnectorStep(() =>
    options.subject.makeLocator(options.record),
  );
  if (!first.ok || typeof first.value !== "string") {
    addUniqueFinding(
      options.findings,
      "export-stability-and-distinctness",
      "make-locator-threw",
    );
    return null;
  }
  if (options.repeatCheck === "check") {
    const second = await runConnectorStep(() =>
      options.subject.makeLocator(options.record),
    );
    if (!second.ok || typeof second.value !== "string") {
      addUniqueFinding(
        options.findings,
        "export-stability-and-distinctness",
        "make-locator-threw",
      );
      return null;
    }
    if (first.value !== second.value) {
      addUniqueFinding(
        options.findings,
        "export-stability-and-distinctness",
        "locator-unstable",
      );
    }
  }
  return { identity: identity.value, locator: first.value };
}

async function collectReadMap<RecordFixture>(options: {
  readonly records: readonly RecordFixture[];
  readonly subject: ConnectorConformanceSubject<RecordFixture>;
  readonly findings: ConnectorConformanceFinding[];
  readonly repeatCheck: RepeatCheckMode;
}): Promise<ReadonlyMap<string, string> | null> {
  const byIdentity = new Map<string, string>();
  const byLocator = new Map<string, string>();
  for (const record of options.records) {
    const entry = await resolveRecordIdentityAndLocator({
      record,
      subject: options.subject,
      findings: options.findings,
      repeatCheck: options.repeatCheck,
    });
    if (entry === null) return null;
    const priorForIdentity = byIdentity.get(entry.identity);
    if (priorForIdentity !== undefined && priorForIdentity !== entry.locator) {
      addUniqueFinding(
        options.findings,
        "export-stability-and-distinctness",
        "locator-unstable",
      );
    }
    const priorForLocator = byLocator.get(entry.locator);
    if (priorForLocator !== undefined && priorForLocator !== entry.identity) {
      addUniqueFinding(
        options.findings,
        "export-stability-and-distinctness",
        "locator-collision",
      );
    }
    byIdentity.set(entry.identity, entry.locator);
    byLocator.set(entry.locator, entry.identity);
  }
  return byIdentity;
}

function mapsMatch(
  left: ReadonlyMap<string, string>,
  right: ReadonlyMap<string, string>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [identity, locator] of left) {
    if (right.get(identity) !== locator) return false;
  }
  return true;
}

async function checkContentDistinctBytes<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
  findings: ConnectorConformanceFinding[],
): Promise<void> {
  if (subject.identityFixture.kind !== "content") return;
  const { first, second } = subject.identityFixture.distinctBytes;
  const firstDistinct = await runConnectorStep(() =>
    subject.makeLocator(first),
  );
  const secondDistinct = await runConnectorStep(() =>
    subject.makeLocator(second),
  );
  if (!firstDistinct.ok || !secondDistinct.ok) {
    addUniqueFinding(
      findings,
      "export-stability-and-distinctness",
      "make-locator-threw",
    );
  } else if (firstDistinct.value === secondDistinct.value) {
    addUniqueFinding(
      findings,
      "export-stability-and-distinctness",
      "locator-collision",
    );
  }
}

export async function checkSourceReadLocators<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const findings: ConnectorConformanceFinding[] = [];
  if (
    subject.sourceReads.first.length === 0 ||
    subject.sourceReads.reorderedMoved.length === 0
  ) {
    addUniqueFinding(
      findings,
      "export-stability-and-distinctness",
      "empty-fixture",
    );
    return findings;
  }
  const firstMap = await collectReadMap({
    records: subject.sourceReads.first,
    subject,
    findings,
    repeatCheck: "check",
  });
  const reorderedMap = await collectReadMap({
    records: subject.sourceReads.reorderedMoved,
    subject,
    findings,
    repeatCheck: "skip",
  });
  if (
    firstMap !== null &&
    reorderedMap !== null &&
    !mapsMatch(firstMap, reorderedMap)
  ) {
    addUniqueFinding(
      findings,
      "export-stability-and-distinctness",
      "export-locator-mismatch",
    );
  }
  await checkContentDistinctBytes(subject, findings);
  return findings;
}

export async function checkPrefixLocators<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const findings: ConnectorConformanceFinding[] = [];
  const first = await runConnectorStep(() =>
    subject.makeLocator(subject.longPrefixRecords.first),
  );
  const second = await runConnectorStep(() =>
    subject.makeLocator(subject.longPrefixRecords.second),
  );
  if (!first.ok || !second.ok) {
    addUniqueFinding(findings, "prefix-resistance", "make-locator-threw");
    return findings;
  }
  if (first.value === second.value) {
    addUniqueFinding(findings, "prefix-resistance", "prefix-collision");
  }
  return findings;
}

async function checkDeclaredVersionEntries<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
  version: number,
  findings: ConnectorConformanceFinding[],
): Promise<void> {
  const entries = subject.recordedLocators.filter(
    (entry) => entry.version === version,
  );
  if (entries.length === 0) {
    addUniqueFinding(
      findings,
      "version-compatibility",
      "declared-version-uncovered",
    );
    return;
  }
  const prefix = `${subject.source}:`;
  for (const entry of entries) {
    if (
      !entry.locator.startsWith(prefix) ||
      locatorSchemeFinding(entry.locator.slice(prefix.length), [version]) !==
        null
    ) {
      addUniqueFinding(
        findings,
        "version-compatibility",
        "declared-version-unreadable",
      );
      continue;
    }
    const read = await runConnectorStep(() =>
      subject.readIdentity(entry.locator),
    );
    if (!read.ok) {
      addUniqueFinding(
        findings,
        "version-compatibility",
        "read-identity-threw",
      );
      continue;
    }
    const parsedRead = parseReadIdentityOutcome(read.value);
    if (
      parsedRead === null ||
      parsedRead.status !== "ok" ||
      parsedRead.identity !== entry.identity
    ) {
      addUniqueFinding(
        findings,
        "version-compatibility",
        "declared-version-unreadable",
      );
    }
  }
}

async function checkUnknownVersionLocator<RecordFixture>(options: {
  readonly subject: ConnectorConformanceSubject<RecordFixture>;
  readonly declaredVersions: readonly [number, ...number[]] | undefined;
  readonly findings: ConnectorConformanceFinding[];
}): Promise<void> {
  const { subject, declaredVersions, findings } = options;
  const prefix = `${subject.source}:`;
  if (!subject.resolver.unknownVersionLocator.startsWith(prefix)) {
    addUniqueFinding(findings, "version-compatibility", "locator-prefix");
  } else {
    const unknownVersion = locatorSchemeVersion(
      subject.resolver.unknownVersionLocator.slice(prefix.length),
    );
    if (unknownVersion === null) {
      addUniqueFinding(findings, "version-compatibility", "locator-scheme");
    } else if (
      declaredVersions !== undefined &&
      declaredVersions.includes(unknownVersion)
    ) {
      addUniqueFinding(
        findings,
        "version-compatibility",
        "unknown-version-locator-declared",
      );
    }
  }
  const unknownRead = await runConnectorStep(() =>
    subject.readIdentity(subject.resolver.unknownVersionLocator),
  );
  if (!unknownRead.ok) {
    addUniqueFinding(findings, "version-compatibility", "read-identity-threw");
    return;
  }
  const parsedUnknown = parseReadIdentityOutcome(unknownRead.value);
  if (parsedUnknown === null || parsedUnknown.status !== "version-unknown") {
    addUniqueFinding(
      findings,
      "version-compatibility",
      "undeclared-version-accepted",
    );
  }
}

export async function checkDeclaredVersions<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): Promise<readonly ConnectorConformanceFinding[]> {
  const findings: ConnectorConformanceFinding[] = [];
  if (subject.recordedLocators.length === 0) {
    addUniqueFinding(findings, "version-compatibility", "empty-fixture");
    return findings;
  }
  const scheme = declaredSourceOf(
    subject.declarations,
    subject.source,
  )?.locator;
  if (scheme !== undefined) {
    for (const version of scheme.versions) {
      await checkDeclaredVersionEntries(subject, version, findings);
    }
    for (const entry of subject.recordedLocators) {
      if (!scheme.versions.includes(entry.version)) {
        addUniqueFinding(findings, "version-compatibility", "locator-scheme");
      }
    }
  }
  await checkUnknownVersionLocator({
    subject,
    declaredVersions: scheme?.versions,
    findings,
  });
  return findings;
}
