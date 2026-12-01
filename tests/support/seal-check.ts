import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { MemoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { fixtureWiki } from "../fixtures/consumer.ts";
import { readObject, readString } from "./json.ts";

export type FamilyCheckFinding = {
  readonly path: string;
  readonly check: string;
  readonly kind: string;
  readonly detail: string;
};

export function independentSha256Seal(plain: string): string {
  const hex = createHash("sha256").update(plain, "utf8").digest("hex");
  return `v1:sha256:${hex}`;
}

export function currentUtcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

export function readFamilyCheckFindings(
  data: unknown,
): readonly FamilyCheckFinding[] {
  const record = readObject(data, "family check data", (value) => value);
  const rawFindings = record["findings"];
  if (!Array.isArray(rawFindings)) {
    throw new Error("Expected findings array in family check data.");
  }
  return rawFindings.map((entry: unknown, index) =>
    readObject(entry, `family check findings[${String(index)}]`, (fields) => ({
      path: readString(fields["path"], "finding.path"),
      check: readString(fields["check"], "finding.check"),
      kind: readString(fields["kind"], "finding.kind"),
      detail: readString(fields["detail"], "finding.detail"),
    })),
  );
}

export function surfaceForSinglePerson(
  adapterKeys: boolean,
  options?: {
    readonly publication?: "atomic-file" | "recoverable-steps";
    readonly headerFields?: Readonly<Record<string, unknown>>;
  },
): MemoryNoteSurface {
  const headerFields = options?.headerFields ?? {
    family: "person",
    status: "active",
  };
  return memoryNoteSurface({
    ...(options?.publication === undefined
      ? {}
      : { profile: { publication: options.publication } }),
    adapterKeys,
    records: [
      {
        recordId: "person_ada_example",
        family: "person",
        location: { label: "wiki/people/ada.md", href: null },
        title: "Ada Example",
        headerFields,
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
    readonly fields?: string;
    readonly section?: string;
    readonly omit?: readonly string[];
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
    "--written-on",
    options.writtenOn ?? currentUtcDay(),
    "--fields",
    options.fields ?? "counted=1",
  ];
  if (options.section !== undefined) {
    argv.push("--section", options.section);
  }
  for (const omitted of options.omit ?? []) {
    argv.push("--omit", omitted);
  }
  const result = await cli.inProcess(argv);
  expect(result.kind).toBe("envelope");
  if (result.kind !== "envelope") return;
  expect(result.exitCode).toBe(0);
}
