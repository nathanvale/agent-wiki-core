import type {
  OriginalOutcome,
  OriginalResolver,
} from "../ingestion/locator/rules.ts";
import { assertIngestionDeclarations } from "../ingestion/rules.ts";
import type { IngestionDeclarations } from "../ingestion/rules.ts";

export type ReadIdentityOutcome =
  | { readonly status: "ok"; readonly identity: string }
  | { readonly status: "version-unknown" }
  | { readonly status: "malformed" };

export type ConnectorIdentityFixture<RecordFixture> =
  | {
      readonly kind: "source-id";
      readonly sameIdentityEditedContent: {
        readonly original: RecordFixture;
        readonly edited: RecordFixture;
      };
    }
  | {
      readonly kind: "content";
      readonly identicalBytesAtDifferentPaths: {
        readonly first: RecordFixture;
        readonly second: RecordFixture;
      };
      readonly distinctBytes: {
        readonly first: RecordFixture;
        readonly second: RecordFixture;
      };
    };

export type ConnectorConformanceCheck =
  | "scheme-declaration"
  | "locator-grammar-and-contact"
  | "identity-round-trip"
  | "export-stability-and-distinctness"
  | "prefix-resistance"
  | "version-compatibility"
  | "original-resolver"
  | "sample-batches"
  | "scheduled-move";

export type ConnectorConformanceFindingKind =
  | "declarations-invalid"
  | "source-undeclared"
  | "scheme-missing"
  | "identity-kind-mismatch"
  | "count-name-missing"
  | "source-id-changed-on-edit"
  | "content-identity-changed-on-path"
  | "content-identity-collided"
  | "empty-fixture"
  | "make-locator-threw"
  | "read-identity-threw"
  | "identity-of-threw"
  | "locator-prefix"
  | "locator-scheme"
  | "contact-value"
  | "round-trip-mismatch"
  | "recorded-locator-mismatch"
  | "locator-unstable"
  | "locator-collision"
  | "export-locator-mismatch"
  | "prefix-collision"
  | "declared-version-uncovered"
  | "declared-version-unreadable"
  | "undeclared-version-accepted"
  | "unknown-version-locator-declared"
  | "resolver-threw"
  | "resolver-existing-not-found"
  | "resolver-text-mismatch"
  | "resolver-deleted-unexpected"
  | "resolver-unknown-version-unexpected"
  | "resolver-unreachable-unexpected"
  | "sample-batch-invalid"
  | "scheduled-move-fixture-missing"
  | "scheduled-move-item-of-threw"
  | "scheduled-move-batch-invalid"
  | "scheduled-move-id-changed"
  | "scheduled-move-locator-changed"
  | "scheduled-move-occurred-unchanged";

export type LaterConnectorConformanceFindingKind = string &
  Record<never, never>;

export type ConnectorConformanceFinding = {
  readonly check: ConnectorConformanceCheck;
  readonly kind:
    | ConnectorConformanceFindingKind
    | LaterConnectorConformanceFindingKind;
};

export type ConnectorConformanceSubject<RecordFixture> = {
  readonly source: string;
  readonly declarations: IngestionDeclarations;
  readonly summaryCounted: "counted" | "uncounted";
  readonly identityFixture: ConnectorIdentityFixture<RecordFixture>;
  readonly makeLocator: (record: RecordFixture) => string;
  readonly readIdentity: (locator: string) => ReadIdentityOutcome;
  readonly identityOf: (record: RecordFixture) => string;
  readonly sourceReads: {
    readonly first: readonly [RecordFixture, ...RecordFixture[]];
    readonly reorderedMoved: readonly [RecordFixture, ...RecordFixture[]];
  };
  readonly longPrefixRecords: {
    readonly first: RecordFixture;
    readonly second: RecordFixture;
  };
  readonly recordedLocators: readonly [
    {
      readonly version: number;
      readonly locator: string;
      readonly identity: string;
    },
    ...{
      readonly version: number;
      readonly locator: string;
      readonly identity: string;
    }[],
  ];
  readonly sampleBatches: readonly [unknown, ...unknown[]];
  readonly scheduledMoveFixture?: {
    readonly before: RecordFixture;
    readonly after: RecordFixture;
    readonly itemOf: (record: RecordFixture) => {
      readonly id: string;
      readonly occurred: string;
      readonly locator: string;
    };
  };
  readonly resolver: {
    readonly live: OriginalResolver;
    readonly unreachable: OriginalResolver;
    readonly existingLocator: string;
    readonly expectedText: string;
    readonly deletedLocator: string;
    readonly unknownVersionLocator: string;
  };
};

type SafeCallOutcome<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false };

export async function runConnectorStep<Value>(
  step: () => Value | Promise<Value>,
): Promise<SafeCallOutcome<Value>> {
  try {
    return { ok: true, value: await Promise.resolve(step()) };
  } catch (error) {
    void error;
    return { ok: false };
  }
}

export function isValidDeclarations(
  declarations: IngestionDeclarations,
): boolean {
  try {
    assertIngestionDeclarations(declarations);
    return true;
  } catch (error) {
    void error;
    return false;
  }
}

export function declaredSourceOf(
  declarations: IngestionDeclarations,
  source: string,
): IngestionDeclarations["sources"][string] | null {
  if (!isValidDeclarations(declarations)) return null;
  if (!Object.hasOwn(declarations.sources, source)) return null;
  return new Map(Object.entries(declarations.sources)).get(source) ?? null;
}

export function parseReadIdentityOutcome(
  value: unknown,
): ReadIdentityOutcome | null {
  if (typeof value !== "object" || value === null) return null;
  try {
    const status: unknown = Reflect.get(value, "status");
    if (status === "version-unknown" || status === "malformed") {
      return { status };
    }
    if (status === "ok") {
      const identity: unknown = Reflect.get(value, "identity");
      if (typeof identity === "string") {
        return { status: "ok", identity };
      }
    }
    return null;
  } catch (error) {
    void error;
    return null;
  }
}

export function parseOriginalOutcome(value: unknown): OriginalOutcome | null {
  if (typeof value !== "object" || value === null) return null;
  try {
    const status: unknown = Reflect.get(value, "status");
    if (
      status === "not-found" ||
      status === "unavailable" ||
      status === "version-unknown"
    ) {
      return { status };
    }
    if (status === "found") {
      const text: unknown = Reflect.get(value, "text");
      if (typeof text === "string") {
        return { status: "found", text };
      }
    }
    return null;
  } catch (error) {
    void error;
    return null;
  }
}

export function addUniqueFinding(
  findings: ConnectorConformanceFinding[],
  check: ConnectorConformanceCheck,
  kind: ConnectorConformanceFindingKind,
): void {
  if (
    !findings.some(
      (existing) => existing.check === check && existing.kind === kind,
    )
  ) {
    findings.push({ check, kind });
  }
}

export function allSubjectRecords<RecordFixture>(
  subject: ConnectorConformanceSubject<RecordFixture>,
): readonly RecordFixture[] {
  const identityRecords =
    subject.identityFixture.kind === "source-id"
      ? [
          subject.identityFixture.sameIdentityEditedContent.original,
          subject.identityFixture.sameIdentityEditedContent.edited,
        ]
      : [
          subject.identityFixture.identicalBytesAtDifferentPaths.first,
          subject.identityFixture.identicalBytesAtDifferentPaths.second,
          subject.identityFixture.distinctBytes.first,
          subject.identityFixture.distinctBytes.second,
        ];
  const scheduledMoveRecords =
    subject.scheduledMoveFixture === undefined
      ? []
      : [
          subject.scheduledMoveFixture.before,
          subject.scheduledMoveFixture.after,
        ];
  return [
    ...subject.sourceReads.first,
    ...subject.sourceReads.reorderedMoved,
    subject.longPrefixRecords.first,
    subject.longPrefixRecords.second,
    ...identityRecords,
    ...scheduledMoveRecords,
  ];
}
