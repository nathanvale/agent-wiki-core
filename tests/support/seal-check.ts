import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { MemoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { fixtureWiki } from "../fixtures/consumer.ts";
import { readNumber, readObject, readString } from "./json.ts";

export type FamilyCheckFinding = {
  readonly path: string;
  readonly check: string;
  readonly kind: string;
  readonly line?: number;
  readonly detail: string;
};

export function independentSha256Seal(plain: string): string {
  const hex = createHash("sha256").update(plain, "utf8").digest("hex");
  return `v1:sha256:${hex}`;
}

export const fixedTestDay = "2026-06-15";

export type FamilyCheckOutcome = {
  readonly notes: number;
  readonly findings: readonly FamilyCheckFinding[];
};

export function readFamilyCheckOutcome(data: unknown): FamilyCheckOutcome {
  const record = readObject(data, "family check data", (value) => value);
  const notes = readNumber(record["notes"], "family check data.notes");
  const rawFindings = record["findings"];
  if (!Array.isArray(rawFindings)) {
    throw new Error("Expected findings array in family check data.");
  }
  const findings = rawFindings.map((entry: unknown, index) =>
    readObject(entry, `family check findings[${String(index)}]`, (fields) => ({
      path: readString(fields["path"], "finding.path"),
      check: readString(fields["check"], "finding.check"),
      kind: readString(fields["kind"], "finding.kind"),
      ...(fields["line"] === undefined
        ? {}
        : { line: readNumber(fields["line"], "finding.line") }),
      detail: readString(fields["detail"], "finding.detail"),
    })),
  );
  return { notes, findings };
}

export function readFamilyCheckFindings(
  data: unknown,
): readonly FamilyCheckFinding[] {
  return readFamilyCheckOutcome(data).findings;
}

export function surfaceForSinglePerson(
  adapterKeys: boolean,
): MemoryNoteSurface {
  return memoryNoteSurface({
    adapterKeys,
    records: [
      {
        recordId: "person_ada_example",
        family: "person",
        location: { label: "wiki/people/ada.md", href: null },
        title: "Ada Example",
        sections: { "Fixture blocks": [] },
      },
    ],
  });
}

export async function putFixtureBlock(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  options: {
    readonly key: string;
    readonly plain: string;
    readonly appearance?: "command" | "approved" | "draft" | "generated";
    readonly writtenOn?: string;
    readonly writtenAt?: string;
    readonly fields?: string;
    readonly section?: string;
    readonly omit?: readonly string[];
    readonly refusedKey?: string;
  },
): Promise<void> {
  const argv = [
    "fixture-block",
    "put",
    "--wiki",
    wiki,
    "--record",
    "person_ada_example",
    "--key",
    options.key,
    "--plain",
    options.plain,
    "--appearance",
    options.appearance ?? "command",
    "--fields",
    options.fields ?? "counted=1",
  ];
  if (options.writtenAt !== undefined) {
    argv.push("--written-at", options.writtenAt);
    if (options.writtenOn !== undefined) {
      argv.push("--written-on", options.writtenOn);
    }
  } else {
    argv.push("--written-on", options.writtenOn ?? fixedTestDay);
  }
  if (options.section !== undefined) {
    argv.push("--section", options.section);
  }
  for (const omitted of options.omit ?? []) {
    argv.push("--omit", omitted);
  }
  const result = await cli.inProcess(argv);
  expect(result.kind).toBe("envelope");
  if (result.kind !== "envelope") return;
  if (options.refusedKey === undefined) {
    expect(result.exitCode, result.envelope.message).toBe(0);
    return;
  }
  expect(result.exitCode, result.envelope.message).not.toBe(0);
  expect(result.envelope.message).toContain("invalid-edit");
  expect(result.envelope.message).toContain(`"${options.refusedKey}"`);
}
