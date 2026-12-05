import { formatBlockMarkers } from "../../src/block-marker/rules.ts";
type MarkerFaultKind = "missing-end" | "end-first" | "nested" | "twice";

export type ExpectedMarkedBlock = {
  readonly key: string;
  readonly plain: string;
  readonly interiorStart: number;
  readonly interiorEnd: number;
};

type ExpectedMarkerFault = {
  readonly key: string;
  readonly kind: MarkerFaultKind;
  readonly findingKind: "presentation" | "duplicate-block";
};

export type GeneratedSection = {
  readonly heading: string;
  readonly blocks: readonly ExpectedMarkedBlock[];
  readonly faults: readonly ExpectedMarkerFault[];
};

export type GeneratedNote = {
  readonly index: number;
  readonly eol: "\n" | "\r\n";
  readonly lines: readonly string[];
  readonly text: string;
  readonly sections: readonly GeneratedSection[];
};

export const generatedRecordId = "person_ada_example";

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function startMarker(key: string): string {
  return formatBlockMarkers(key).start;
}

export function endMarker(key: string): string {
  return formatBlockMarkers(key).end;
}

const looseKey = "Loose key";
const looseStart = startMarker(looseKey);
const looseEnd = endMarker(looseKey);

const inexactAgentComments: readonly string[] = [
  looseStart.replace(" -->", "-->"),
  looseStart.replace("<!-- ", "<!--"),
  ` ${looseStart}`,
  `${looseEnd} trailing`,
  looseStart.replace(looseKey, ` ${looseKey}`),
  looseStart.replace(looseKey, `${looseKey} `),
  looseEnd.replace(looseKey, ` ${looseKey}`),
  startMarker("Loose--key"),
  startMarker("Loose>key"),
  endMarker(""),
  looseStart.slice(0, -1),
  looseStart.toUpperCase(),
  looseStart.replace("BEGIN:", "begin:"),
  looseEnd.replace("END:", "End:"),
  looseStart.replace("BEGIN:", "BEGIN: "),
  looseStart.replace("-block ", "-block  "),
  looseStart.replace("agent-wiki-core-block", "agent-wiki-core"),
  looseStart.replace("agent-wiki-core-block", "turborepo-agent-rules"),
  `<!-- agent:start v1 ${looseKey} -->`,
  `<!-- agent:end ${looseKey} -->`,
];

const ownerWords = [
  "kettle",
  "harbour",
  "ridge",
  "lantern",
  "orchard",
  "pebble",
  "studio",
  "ferry",
  "maple",
  "compass",
] as const;

type Pick = <Item>(items: readonly Item[]) => Item;

function pickerFor(random: () => number): Pick {
  return <Item>(items: readonly Item[]): Item => {
    const item = items[Math.floor(random() * items.length)];
    if (item === undefined) throw new Error("Cannot pick from an empty list.");
    return item;
  };
}

function ownerSentence(pick: Pick, random: () => number): string {
  const length = 2 + Math.floor(random() * 5);
  const words = Array.from({ length }, () => pick(ownerWords));
  return `${words.join(" ")}.`;
}

function ownerPiece(pick: Pick, random: () => number): readonly string[] {
  const choice = Math.floor(random() * 11);
  switch (choice) {
    case 0:
      return [ownerSentence(pick, random), ownerSentence(pick, random)];
    case 1:
      return [
        `- ${ownerSentence(pick, random)}`,
        `- ${ownerSentence(pick, random)}`,
      ];
    case 2:
      return [
        "```text",
        "## Not a section heading",
        pick(inexactAgentComments),
        "> [!info] Inside a fence",
        "```",
      ];
    case 3:
      return ["~~~", "%% inside tildes %%", "~~~"];
    case 4:
      return [`%% ${ownerSentence(pick, random)} %%`];
    case 5:
      return ["%%", ownerSentence(pick, random), "%%"];
    case 6:
      return [pick(inexactAgentComments)];
    case 7:
      return ["> [!note] Owner callout", `> ${ownerSentence(pick, random)}`];
    case 8:
      return [
        `### Owner heading ${pick(ownerWords)}`,
        ownerSentence(pick, random),
      ];
    case 9:
      return ["<!-- owner comment -->", ownerSentence(pick, random)];
    default:
      return [ownerSentence(pick, random)];
  }
}

type BlockBody = {
  readonly interior: readonly string[];
  readonly plain: string;
};

const chapterMonths = [
  ["01", "January"],
  ["02", "February"],
  ["03", "March"],
  ["04", "April"],
] as const;

function blockKeyFor(counter: number, pick: Pick): string {
  if (counter % 3 === 0) {
    const [month, name] = pick(chapterMonths);
    return `20${String(30 + (counter % 70))}-${month} ${name}`;
  }
  return `Topic ${String(counter)} ${pick(ownerWords)}`;
}

function blockBodyFor(
  key: string,
  pick: Pick,
  random: () => number,
): BlockBody {
  const bodyLines = [
    `- ${ownerSentence(pick, random)}`,
    ownerSentence(pick, random),
  ];
  const chapterMatch = /^(\d{4}-\d{2}) /.exec(key);
  const blockIdLines =
    chapterMatch?.[1] === undefined ? [] : ["", `^c-${chapterMatch[1]}`];
  const style = Math.floor(random() * 3);
  const title =
    style === 0
      ? `> [!info] ${key} · written 1 Dec 2026`
      : style === 1
        ? `> [!example] ${key}`
        : `> [!success]- ${key} · ${pick(ownerWords)}`;
  const heading = title
    .replace(/^> \[![a-z]+\]-? /, "")
    .replace(/ · written 1 Dec 2026$/, "");
  return {
    interior: [
      title,
      ">",
      ...bodyLines.map((line) => `> ${line}`),
      ...blockIdLines,
    ],
    plain: [`### ${heading}`, ...bodyLines].join("\n"),
  };
}

type SectionBuilder = {
  readonly lines: string[];
  readonly blocks: ExpectedMarkedBlock[];
  readonly faults: ExpectedMarkerFault[];
};

function pushMarkedBlock(
  builder: SectionBuilder,
  key: string,
  body: BlockBody,
  offset: number,
): void {
  builder.lines.push(startMarker(key));
  const interiorStart = offset + builder.lines.length;
  builder.lines.push(...body.interior);
  builder.blocks.push({
    key,
    plain: body.plain,
    interiorStart,
    interiorEnd: interiorStart + body.interior.length,
  });
  builder.lines.push(endMarker(key));
}

function pushFault(
  builder: SectionBuilder,
  kind: MarkerFaultKind,
  key: string,
  innerKey: string,
  pick: Pick,
  random: () => number,
  offset: number,
): void {
  const body = blockBodyFor(key, pick, random);
  switch (kind) {
    case "missing-end":
      builder.lines.push(startMarker(key), ...body.interior);
      builder.faults.push({ key, kind, findingKind: "presentation" });
      return;
    case "end-first":
      builder.lines.push(endMarker(key), ...body.interior, startMarker(key));
      builder.faults.push({ key, kind, findingKind: "presentation" });
      return;
    case "nested":
      builder.lines.push(startMarker(key), ...body.interior, "");
      pushMarkedBlock(
        builder,
        innerKey,
        blockBodyFor(innerKey, pick, random),
        offset,
      );
      builder.lines.push("", endMarker(key));
      builder.faults.push({ key, kind, findingKind: "presentation" });
      return;
    case "twice":
      builder.lines.push(
        startMarker(key),
        ...body.interior,
        endMarker(key),
        "",
      );
      builder.lines.push(startMarker(key), ...body.interior, endMarker(key));
      builder.faults.push({ key, kind, findingKind: "duplicate-block" });
      return;
  }
}

const faultKinds: readonly MarkerFaultKind[] = [
  "missing-end",
  "end-first",
  "nested",
  "twice",
];

function separator(random: () => number): readonly string[] {
  return random() < 0.8 ? [""] : [];
}

function headerLines(): readonly string[] {
  return [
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
    "## Overview",
    "",
    "Fictional overview.",
    "",
  ];
}

type NoteGeneration = {
  readonly random: () => number;
  readonly pick: Pick;
  counter: number;
  readonly validKeysSoFar: string[];
};

function pushBlockPiece(
  generation: NoteGeneration,
  builder: SectionBuilder,
  offset: number,
): void {
  const { pick, random } = generation;
  const reused = generation.validKeysSoFar.find(
    (key) => !builder.blocks.some((block) => block.key === key),
  );
  generation.counter += 1;
  const key =
    reused !== undefined && random() < 0.15
      ? reused
      : blockKeyFor(generation.counter, pick);
  pushMarkedBlock(builder, key, blockBodyFor(key, pick, random), offset);
}

function pushFaultPiece(
  generation: NoteGeneration,
  builder: SectionBuilder,
  offset: number,
): void {
  const { pick, random } = generation;
  const outerKey = blockKeyFor(generation.counter + 1, pick);
  const innerKey = blockKeyFor(generation.counter + 2, pick);
  generation.counter += 2;
  pushFault(
    builder,
    pick(faultKinds),
    outerKey,
    innerKey,
    pick,
    random,
    offset,
  );
}

function generatedSection(
  generation: NoteGeneration,
  offset: number,
): SectionBuilder {
  const { pick, random } = generation;
  const builder: SectionBuilder = { lines: [], blocks: [], faults: [] };
  const pieceCount = 2 + Math.floor(random() * 6);
  let faultPlanted = false;
  for (let piece = 0; piece < pieceCount; piece += 1) {
    const roll = random();
    if (roll < 0.4) {
      builder.lines.push(...ownerPiece(pick, random));
    } else if (roll < 0.8 || faultPlanted) {
      pushBlockPiece(generation, builder, offset);
    } else {
      pushFaultPiece(generation, builder, offset);
      faultPlanted = true;
    }
    builder.lines.push(...separator(random));
  }
  if (builder.lines[builder.lines.length - 1] !== "") builder.lines.push("");
  generation.validKeysSoFar.push(...builder.blocks.map((block) => block.key));
  return builder;
}

export function generatedMarkerNote(
  seed: number,
  index: number,
): GeneratedNote {
  const random = seededRandom(seed * 7_919 + index);
  const generation: NoteGeneration = {
    random,
    pick: pickerFor(random),
    counter: index * 100,
    validKeysSoFar: [],
  };
  const eol = random() < 0.25 ? "\r\n" : "\n";
  const lines: string[] = [...headerLines()];
  const sections: GeneratedSection[] = [];
  const sectionCount = 1 + Math.floor(random() * 3);
  for (let sectionIndex = 0; sectionIndex < sectionCount; sectionIndex += 1) {
    const heading = `Section ${String.fromCodePoint(65 + sectionIndex)}`;
    lines.push(`## ${heading}`, "");
    const builder = generatedSection(generation, lines.length);
    lines.push(...builder.lines);
    sections.push({ heading, blocks: builder.blocks, faults: builder.faults });
  }
  return {
    index,
    eol,
    lines,
    text: lines.map((line) => `${line}${eol}`).join(""),
    sections,
  };
}

export type CodeFenceCase = {
  readonly char: "`" | "~";
  readonly length: 3 | 4 | 5;
  readonly indent: "" | " " | "  " | "   ";
  readonly info: "" | "markdown";
  readonly eol: "\n" | "\r\n";
  readonly fence: string;
  readonly shorter: string | null;
};

export function codeFenceCases(): readonly CodeFenceCase[] {
  return (["`", "~"] as const).flatMap((char) =>
    ([3, 4, 5] as const).flatMap((length) =>
      (["", " ", "  ", "   "] as const).flatMap((indent) =>
        (["", "markdown"] as const).flatMap((info) =>
          (["\n", "\r\n"] as const).map((eol) => ({
            char,
            length,
            indent,
            info,
            eol,
            fence: char.repeat(length),
            shorter: length > 3 ? char.repeat(length - 1) : null,
          })),
        ),
      ),
    ),
  );
}
