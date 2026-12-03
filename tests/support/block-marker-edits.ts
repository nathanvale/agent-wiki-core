import { parseBlockMarker } from "../../src/block-marker/rules.ts";
import { readFileSync, writeFileSync } from "node:fs";
import type {
  NoteRead,
  NoteSurface,
  NoteSurfaceFactory,
  SectionEditEntry,
} from "agent-wiki-core/notes";
import {
  endMarker,
  generatedRecordId,
  seededRandom,
  startMarker,
} from "./block-marker-notes.ts";
import type { MarkerWiki } from "./block-marker-checks.ts";

export type EditStep =
  | { readonly kind: "keep"; readonly key: string }
  | { readonly kind: "put-existing"; readonly key: string }
  | { readonly kind: "put-new"; readonly key: string };

export type GeneratedEditCase = {
  readonly index: number;
  readonly text: string;
  readonly paragraphs: readonly (readonly string[])[];
  readonly steps: readonly EditStep[];
};

const sectionHeading = "Fixture blocks";

function existingBlockLines(key: string): readonly string[] {
  return [
    startMarker(key),
    `> [!info] ${key} · written 30 Nov 2026`,
    ">",
    `> - Body of ${key}.`,
    endMarker(key),
  ];
}

function paragraphFor(
  random: () => number,
  index: number,
  part: number,
): readonly string[] {
  const length = 1 + Math.floor(random() * 3);
  return Array.from(
    { length },
    (_, line) =>
      `Owner paragraph ${String(index)}.${String(part)} line ${String(line)}.`,
  );
}

function editStepsFor(
  random: () => number,
  index: number,
  existingKeys: readonly string[],
): readonly EditStep[] {
  const steps: EditStep[] = [];
  const newStep = (): EditStep => ({
    kind: "put-new",
    key: `New ${String(index)}.${String(steps.length)}`,
  });
  for (const key of existingKeys) {
    if (random() < 0.4) steps.push(newStep());
    steps.push({ kind: random() < 0.5 ? "keep" : "put-existing", key });
  }
  const hasNew = steps.some((step) => step.kind === "put-new");
  if (!hasNew || random() < 0.5) steps.push(newStep());
  return steps;
}

export function generatedEditCase(
  seed: number,
  index: number,
): GeneratedEditCase {
  const random = seededRandom(seed * 104_729 + index);
  const existingCount = Math.floor(random() * 4);
  const lines: string[] = [
    "---",
    "family: person",
    'title: "Ada Example"',
    'summary: "Fictional person record."',
    'created: "2026-11-01"',
    "tags: [example-wiki]",
    `record_id: "${generatedRecordId}"`,
    "---",
    "",
    "# Ada Example",
    "",
    `## ${sectionHeading}`,
    "",
  ];
  const paragraphs: (readonly string[])[] = [];
  const existingKeys: string[] = [];
  for (let part = 0; part <= existingCount; part += 1) {
    if (random() < 0.8) {
      const paragraph = paragraphFor(random, index, part);
      paragraphs.push(paragraph);
      lines.push(...paragraph, "");
    }
    if (part === existingCount) break;
    const key = `Existing ${String(index)}.${String(part)}`;
    existingKeys.push(key);
    lines.push(...existingBlockLines(key), ...(random() < 0.8 ? [""] : []));
  }
  if (random() < 0.5) lines.push("## My notes", "", "Next section text.", "");
  return {
    index,
    text: lines.join("\n"),
    paragraphs,
    steps: editStepsFor(random, index, existingKeys),
  };
}

function editEntriesFor(
  base: NoteRead,
  steps: readonly EditStep[],
): readonly SectionEditEntry[] {
  return steps.map((step) => {
    const existing = base.blocks.find((block) => block.key === step.key);
    if (step.kind === "keep" && existing !== undefined) {
      return { kind: "keep", block: existing };
    }
    return {
      kind: "put",
      block: {
        key: step.key,
        plain: `### ${step.key}\n- Written by the edit.`,
        appearance: { kind: "command", writtenOn: "2026-12-01" },
      },
    };
  });
}

function ownerLinesOf(text: string): readonly string[] {
  const owner: string[] = [];
  let inside = false;
  for (const line of text.split("\n")) {
    const marker = parseBlockMarker(line);
    if (marker?.kind === "start") inside = true;
    if (!inside && line.trim() !== "") owner.push(line);
    if (marker?.kind === "end") inside = false;
  }
  return owner;
}

function paragraphSplit(
  afterText: string,
  paragraph: readonly string[],
): boolean {
  const lines = afterText.split("\n");
  const first = lines.indexOf(paragraph[0] ?? "");
  return paragraph.some((line, offset) => lines[first + offset] !== line);
}

async function publishedCase(
  surface: NoteSurface,
  item: GeneratedEditCase,
): Promise<string | null> {
  const base = await surface.read(generatedRecordId, sectionHeading);
  if (base.kind !== "read") return "read refused";
  const prepared = surface.prepare({
    base: base.note,
    edit: editEntriesFor(base.note, item.steps),
    headerFields: [],
    privacy: "normal",
    intentKey: `placement-${String(item.index)}`,
    commandIdentity: "fixture-wiki.fixture-block.put",
  });
  if (prepared.kind !== "ok") {
    return `prepare refused ${prepared.fault.repair}`;
  }
  const published = await surface.publish(prepared.prepared, {
    operationId: `op-placement-${String(item.index)}`,
    commandIdentity: "fixture-wiki.fixture-block.put",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  return published.kind === "written" ? null : `publish ${published.kind}`;
}

async function caseFailures(
  surface: NoteSurface,
  item: GeneratedEditCase,
  notePath: string,
): Promise<readonly string[]> {
  const label = `case ${String(item.index)}`;
  writeFileSync(notePath, item.text);
  const refused = await publishedCase(surface, item);
  if (refused !== null) return [`${label}: ${refused}`];
  const afterText = readFileSync(notePath, "utf8");
  const reread = await surface.read(generatedRecordId, sectionHeading);
  const keys =
    reread.kind === "read" ? reread.note.blocks.map((block) => block.key) : [];
  const failures: string[] = [];
  if (JSON.stringify(keys) !== JSON.stringify(item.steps.map((s) => s.key))) {
    failures.push(
      `${label}: read back out of edit order ${JSON.stringify(keys)}`,
    );
  }
  if (
    JSON.stringify(ownerLinesOf(afterText)) !==
    JSON.stringify(ownerLinesOf(item.text))
  ) {
    failures.push(`${label}: owner lines changed value or order`);
  }
  for (const paragraph of item.paragraphs) {
    if (paragraphSplit(afterText, paragraph)) {
      failures.push(`${label}: paragraph "${paragraph[0] ?? ""}" was split`);
    }
  }
  return failures;
}

export async function placementFailures(
  surfaceFor: NoteSurfaceFactory,
  wiki: MarkerWiki,
  cases: readonly GeneratedEditCase[],
): Promise<readonly string[]> {
  const surface = surfaceFor({ wikiRoot: wiki.wiki, families: ["person"] });
  const failures: string[] = [];
  for (const item of cases) {
    failures.push(...(await caseFailures(surface, item, wiki.notePath)));
  }
  return failures;
}
