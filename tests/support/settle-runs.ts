import { generatedRecordId } from "./block-marker-notes.ts";
import { markerNotePath } from "./block-marker-checks.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type { NoteSurface, SurfaceMount } from "agent-wiki-core/notes";
import { parseBlockMarker } from "../../src/block-marker/rules.ts";
import type { ObsidianSurfaceSeam } from "../../src/note-surface/obsidian.ts";
import { readItemStore } from "../../src/shared/item-store/read.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { independentApprovedTextFailures } from "./approved-texts.ts";
import { endMarker, seededRandom, startMarker } from "./block-marker-notes.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  storePathIn,
  storeSelectionIn,
} from "./ingestion-wiki.ts";
import { faultingFileSeam } from "./obsidian-write-faults.ts";
import type { ObsidianWriteFaultPoint } from "./obsidian-write-faults.ts";

type SurfaceWithSeam = (
  mount: SurfaceMount,
  seam: ObsidianSurfaceSeam,
) => NoteSurface;

type KillPoint = ObsidianWriteFaultPoint | "none";

type SettleStep =
  | {
      readonly kind: "write";
      readonly section: string;
      readonly key: string;
      readonly version: number;
      readonly killAt: KillPoint;
      readonly omitOther: boolean;
    }
  | { readonly kind: "repeat-write"; readonly section: string }
  | {
      readonly kind: "header-only";
      readonly section: string;
      readonly killAt: KillPoint;
    }
  | { readonly kind: "owner-edits-block" }
  | { readonly kind: "owner-deletes-block" }
  | { readonly kind: "owner-edits-text" };

const recordId = generatedRecordId;
const notePath = markerNotePath;
export const sectionA = "Fixture blocks";
export const sectionB = "Relationship";

const keysBySection: Readonly<Record<string, readonly string[]>> = {
  [sectionA]: ["Standing facts", "2026-11 November"],
  [sectionB]: ["2026-10 October", "Topics"],
};

function isApproved(key: string): boolean {
  return /^\d{4}-\d{2} /.test(key);
}

function plainFor(key: string, version: number): string {
  return isApproved(key)
    ? `### ${key}\nChapter text ${String(version)}.`
    : `### ${key}\n- Fact ${String(version)}`;
}

type Run = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly path: string;
  readonly surfaceFor: SurfaceWithSeam;
  readonly landed: Map<string, Set<string>>;
  readonly lastWrite: Map<string, { key: string; version: number }>;
  ownerProjection: readonly string[];
  readonly failures: string[];
  otherRowFilesSeen: number;
  headerWrites: number;
  headerWritesLanded: number;
};

type SettleSequence = {
  readonly failures: readonly string[];
  readonly approvedTextsLanded: number;
  readonly otherRowFilesSeen: number;
  readonly headerWritesLanded: number;
};

const commandSummary = "Ada changed by a command.";
const writtenHeaderLine = "summary:";

function ownerProjection(text: string): readonly string[] {
  const kept: string[] = [];
  let open: string | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    const marker = parseBlockMarker(line);
    if (open === null && marker?.kind === "start") {
      open = marker.key;
      continue;
    }
    if (open !== null) {
      if (marker?.kind === "end" && marker.key === open) open = null;
      continue;
    }
    if (line.trim() !== "" && !line.startsWith(writtenHeaderLine)) {
      kept.push(line);
    }
  }
  return kept;
}

function settleNote(): string {
  return [
    personNote(recordId).trimEnd(),
    "",
    `## ${sectionA}`,
    "",
    `## ${sectionB}`,
    "",
    "## My notes",
    "",
    "Owner notes stay put.",
    "",
  ].join("\n");
}

function cliFor(run: Run, killAt: KillPoint) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: run.stateHome },
    ingestion: true,
    commandOwnedSections: [sectionA, sectionB],
    noteSurface: (mount) =>
      run.surfaceFor(mount, {
        fileSeam: faultingFileSeam((faultPoint) => faultPoint === killAt),
      }),
  });
}

function blocksIn(run: Run): readonly string[] {
  return readFileSync(run.path, "utf8")
    .split("\n")
    .flatMap((line) => {
      const marker = parseBlockMarker(line.replace(/\r$/, ""));
      return marker?.kind === "start" ? [marker.key] : [];
    });
}

function otherRowFiles(run: Run, section: string): readonly string[] {
  const read = readItemStore(storeSelectionIn(run.stateHome));
  if (read.kind !== "ok") return [];
  return read.value.pendingPublications.flatMap((row) =>
    row.section !== section &&
    row.stepState !== null &&
    existsSync(join(run.wiki, row.stepState))
      ? [row.stepState]
      : [],
  );
}

function markLanded(run: Run, key: string, version: number): void {
  if (!isApproved(key)) return;
  const texts = run.landed.get(key) ?? new Set<string>();
  texts.add(plainFor(key, version));
  run.landed.set(key, texts);
}

async function commandWrite(
  run: Run,
  section: string,
  key: string,
  version: number,
  killAt: KillPoint,
  omit: readonly string[],
): Promise<string> {
  const outcome = await cliFor(run, killAt).inProcess([
    "fixture-block",
    "put",
    "--wiki",
    run.wiki,
    "--record",
    recordId,
    "--section",
    section,
    "--key",
    key,
    "--plain",
    plainFor(key, version),
    "--appearance",
    isApproved(key) ? "approved" : "command",
    "--written-on",
    "2026-12-01",
    ...omit.flatMap((omitted) => ["--omit", omitted]),
  ]);
  if (outcome.kind !== "envelope") return "no envelope";
  const cause = outcome.envelope.result.causeCode;
  const succeeded = cause === "SUCCESS_COMPLETED";
  if (
    succeeded ||
    (killAt === "after-rename" && cause === "DOMAIN_INGESTION_UNCONFIRMED")
  ) {
    markLanded(run, key, version);
  }
  if (succeeded) run.lastWrite.set(section, { key, version });
  return outcome.envelope.message;
}

async function headerOnlyWrite(
  run: Run,
  section: string,
  killAt: KillPoint,
): Promise<string> {
  const access = cliFor(run, killAt).sectionAccessFor(run.wiki);
  const read = await readSection(access, recordId, section);
  if (read.kind !== "read") return `${read.fault.kind}: ${read.fault.repair}`;
  const outcome = publishSection(access, {
    base: read.section,
    edit: read.section.note.blocks.map((block) => ({ kind: "keep", block })),
    headerFields: [{ name: "summary", value: commandSummary }],
    fields: {},
    privacy: "normal",
    commandIdentity: "fixture-wiki.fixture-block.put",
  });
  if (outcome.kind === "refused") {
    return `${outcome.fault.kind}: ${outcome.fault.repair}`;
  }
  const preflight = await outcome.publication.preflight();
  if (preflight.kind === "refused") {
    return `${preflight.fault.kind}: ${preflight.fault.repair}`;
  }
  const published = await outcome.publication.commit({
    operationId: `header-only-${String(run.headerWrites)}`,
  });
  run.headerWrites += 1;
  switch (published.kind) {
    case "written":
    case "unchanged":
      run.headerWritesLanded += 1;
      return published.kind;
    case "unconfirmed":
      return published.repair;
    case "refused":
      return `${published.fault.kind}: ${published.fault.repair}`;
    default: {
      const unhandled: never = published;
      return unhandled;
    }
  }
}

function ownerChange(run: Run, step: SettleStep, pick: number): void {
  const lines = readFileSync(run.path, "utf8").split("\n");
  const keys = blocksIn(run);
  const key = keys[pick % Math.max(keys.length, 1)];
  if (step.kind === "owner-edits-text") {
    lines.push("Owner line added by hand.", "");
  } else if (key !== undefined && step.kind === "owner-edits-block") {
    const at = lines.indexOf(startMarker(key)) + 1;
    lines.splice(at + 1, 0, "> Owner words typed inside.");
  } else if (key !== undefined) {
    const start = lines.indexOf(startMarker(key));
    const end = lines.indexOf(endMarker(key), start);
    lines.splice(start, end - start + 1);
  }
  writeFileSync(run.path, lines.join("\n"));
  run.ownerProjection = ownerProjection(lines.join("\n"));
}

async function commandStep(run: Run, step: SettleStep): Promise<string> {
  switch (step.kind) {
    case "write": {
      const others = blocksIn(run).filter((key) => key !== step.key);
      const omit = step.omitOther && others[0] !== undefined ? [others[0]] : [];
      return commandWrite(
        run,
        step.section,
        step.key,
        step.version,
        step.killAt,
        omit,
      );
    }
    case "repeat-write": {
      const last = run.lastWrite.get(step.section);
      if (last === undefined) return "nothing to repeat";
      return commandWrite(
        run,
        step.section,
        last.key,
        last.version,
        "none",
        [],
      );
    }
    case "header-only":
      return headerOnlyWrite(run, step.section, step.killAt);
    case "owner-edits-block":
    case "owner-deletes-block":
    case "owner-edits-text":
      return "owner step";
  }
}

async function runStep(
  run: Run,
  step: SettleStep,
  label: string,
  pick: number,
): Promise<void> {
  if (step.kind.startsWith("owner-")) {
    ownerChange(run, step, pick);
    return;
  }
  const section = "section" in step ? step.section : sectionA;
  const keptFiles = otherRowFiles(run, section);
  run.otherRowFilesSeen += keptFiles.length;
  const message = await commandStep(run, step);
  if (message.includes("pending-publication")) {
    run.failures.push(`${label}: pending-publication appeared: ${message}`);
  }
  for (const file of keptFiles) {
    if (!existsSync(join(run.wiki, file))) {
      run.failures.push(
        `${label}: another row's temporary file ${file} was removed`,
      );
    }
  }
  const projection = ownerProjection(readFileSync(run.path, "utf8"));
  if (JSON.stringify(projection) !== JSON.stringify(run.ownerProjection)) {
    run.failures.push(`${label}: an owner byte was overwritten`);
  }
  run.failures.push(
    ...independentApprovedTextFailures(
      storePathIn(run.stateHome),
      run.wiki,
      run.landed,
    ).map((failure) => `${label}: ${failure}`),
  );
}

export async function settleSequenceFailures(
  surfaceFor: SurfaceWithSeam,
  steps: readonly SettleStep[],
  label: string,
): Promise<SettleSequence> {
  const wiki = ingestionWiki({ notes: { [notePath]: settleNote() } });
  const path = join(wiki, notePath);
  const run: Run = {
    wiki,
    stateHome: newStateHome(),
    path,
    surfaceFor,
    landed: new Map(),
    lastWrite: new Map(),
    ownerProjection: ownerProjection(settleNote()),
    failures: [],
    otherRowFilesSeen: 0,
    headerWrites: 0,
    headerWritesLanded: 0,
  };
  for (const [index, step] of steps.entries()) {
    await runStep(
      run,
      step,
      `${label} step ${String(index)} ${step.kind}`,
      index,
    );
  }
  return {
    failures: run.failures,
    approvedTextsLanded: [...run.landed.values()].reduce(
      (total, texts) => total + texts.size,
      0,
    ),
    otherRowFilesSeen: run.otherRowFilesSeen,
    headerWritesLanded: run.headerWritesLanded,
  };
}

const killPoints: readonly KillPoint[] = [
  "none",
  "none",
  "before-temp-file",
  "after-temp-file",
  "after-rename",
];

export function generatedSettleSteps(
  seed: number,
  index: number,
  length: number,
): readonly SettleStep[] {
  const random = seededRandom(seed * 7_919 + index);
  const pick = <Item>(items: readonly Item[]): Item => {
    const item = items[Math.floor(random() * items.length)];
    if (item === undefined) throw new Error("Cannot pick from an empty list.");
    return item;
  };
  return Array.from({ length }, (_, position): SettleStep => {
    const section = pick([sectionA, sectionB]);
    const roll = random();
    if (roll < 0.5) {
      return {
        kind: "write",
        section,
        key: pick(keysBySection[section] ?? []),
        version: position,
        killAt: pick(killPoints),
        omitOther: random() < 0.2,
      };
    }
    if (roll < 0.6) return { kind: "repeat-write", section };
    if (roll < 0.65) {
      return { kind: "header-only", section, killAt: pick(killPoints) };
    }
    if (roll < 0.75) return { kind: "owner-edits-block" };
    if (roll < 0.9) return { kind: "owner-deletes-block" };
    return { kind: "owner-edits-text" };
  });
}
