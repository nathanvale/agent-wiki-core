import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type {
  HeaderFieldWrite,
  NoteSurfaceFactory,
  SurfaceFault,
} from "agent-wiki-core/notes";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  headerRecordId,
  headerSection,
  noteTextOf,
} from "./header-field-cases.ts";
import type { HeaderCase } from "./header-field-cases.ts";
import { fixtureCommandIdentity, personHeaderWiki } from "./header-writes.ts";
import { newStateHome } from "./ingestion-wiki.ts";
import { personNoteFiles } from "./person-note.ts";

type HeaderRun = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly notePath: string;
  readonly noteSurface: NoteSurfaceFactory | undefined;
};

type HeaderWriteReply =
  | {
      readonly kind: "written" | "unchanged" | "unconfirmed";
      readonly text: string;
    }
  | {
      readonly kind: "refused";
      readonly fault: SurfaceFault;
      readonly text: string;
    };

export function headerRun(noteSurface?: NoteSurfaceFactory): HeaderRun {
  const wiki = personHeaderWiki("header-field-run-");
  return {
    wiki,
    stateHome: newStateHome(),
    notePath: join(wiki, personNoteFiles.ada),
    noteSurface,
  };
}

function accessFor(run: HeaderRun) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: run.stateHome },
    ingestion: true,
    commandOwnedSections: [headerSection],
    ...(run.noteSurface === undefined ? {} : { noteSurface: run.noteSurface }),
  }).sectionAccessFor(run.wiki);
}

export async function writeHeaderFields(
  run: HeaderRun,
  writes: readonly HeaderFieldWrite[],
  commandIdentity: string = fixtureCommandIdentity,
): Promise<HeaderWriteReply> {
  const access = accessFor(run);
  const read = await readSection(access, headerRecordId, headerSection);
  const text = () => readFileSync(run.notePath, "utf8");
  if (read.kind === "refused") {
    return { kind: "refused", fault: read.fault, text: text() };
  }
  const outcome = publishSection(access, {
    base: read.section,
    edit: read.section.note.blocks.map((block) => ({ kind: "keep", block })),
    headerFields: writes,
    fields: {},
    privacy: "normal",
    commandIdentity,
  });
  if (outcome.kind === "refused") {
    return { kind: "refused", fault: outcome.fault, text: text() };
  }
  const preflight = await outcome.publication.preflight();
  if (preflight.kind === "refused") {
    return { kind: "refused", fault: preflight.fault, text: text() };
  }
  const published = await outcome.publication.commit({
    operationId: `header-${String(Date.now())}`,
  });
  return published.kind === "refused"
    ? { kind: "refused", fault: published.fault, text: text() }
    : { kind: published.kind, text: text() };
}

function parsedHeaderOf(text: string): unknown {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const closing = lines.indexOf("---", 1);
  return Bun.YAML.parse(lines.slice(1, closing).join("\n"));
}

function expectedParse(
  before: unknown,
  writes: readonly HeaderFieldWrite[],
): Record<string, unknown> {
  const fields: Record<string, unknown> =
    typeof before === "object" && before !== null ? { ...before } : {};
  for (const write of writes) {
    if (write.value === null) Reflect.deleteProperty(fields, write.name);
    else Reflect.set(fields, write.name, write.value);
  }
  return fields;
}

function sortedJson(value: unknown): string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return JSON.stringify(value);
  }
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(value).toSorted(([left], [right]) =>
        left < right ? -1 : 1,
      ),
    ),
  );
}

function refusalFailures(
  label: string,
  headerCase: HeaderCase,
  reply: HeaderWriteReply,
  before: string,
): readonly string[] {
  if (headerCase.expected.kind !== "refused") return [];
  const failures: string[] = [];
  const expectedFaultKind =
    headerCase.handShape === "unparsed"
      ? "unsupported-content"
      : "invalid-edit";
  if (reply.kind !== "refused" || reply.fault.kind !== expectedFaultKind) {
    failures.push(
      `${label}: expected an ${expectedFaultKind} refusal, got ${reply.kind === "refused" ? reply.fault.kind : reply.kind}`,
    );
  } else if (
    headerCase.expected.naming !== null &&
    !reply.fault.repair.includes(`"${headerCase.expected.naming}"`)
  ) {
    failures.push(
      `${label}: the refusal does not name "${headerCase.expected.naming}": ${reply.fault.repair}`,
    );
  }
  if (reply.text !== before) {
    failures.push(`${label}: a refused write changed the note`);
  }
  return failures;
}

export async function headerCaseFailures(
  run: HeaderRun,
  headerCase: HeaderCase,
): Promise<readonly string[]> {
  const label = `case ${String(headerCase.index)}${headerCase.handShape === null ? "" : ` (${headerCase.handShape})`}`;
  const before = noteTextOf(headerCase.units, headerCase.eol);
  writeFileSync(run.notePath, before);
  const reply = await writeHeaderFields(run, headerCase.writes);
  const expected = headerCase.expected;
  if (expected.kind === "refused") {
    return refusalFailures(label, headerCase, reply, before);
  }
  if (reply.kind === "refused") {
    return [`${label}: refused ${reply.fault.kind}: ${reply.fault.repair}`];
  }
  const failures: string[] = [];
  if (reply.kind !== expected.kind) {
    failures.push(`${label}: ended ${reply.kind}, not ${expected.kind}`);
  }
  const wanted =
    expected.kind === "written"
      ? noteTextOf(expected.units, headerCase.eol)
      : before;
  if (reply.text !== wanted) {
    failures.push(
      `${label}: bytes outside the written fields changed or a field was not written in the adapter's form\n--- expected\n${wanted}\n--- actual\n${reply.text}`,
    );
  }
  try {
    const after = parsedHeaderOf(reply.text);
    const planned = expectedParse(parsedHeaderOf(before), headerCase.writes);
    if (sortedJson(after) !== sortedJson(planned)) {
      failures.push(
        `${label}: the header's parse changed more than the written fields`,
      );
    }
  } catch (error) {
    failures.push(`${label}: the header no longer parses: ${String(error)}`);
  }
  return failures;
}
