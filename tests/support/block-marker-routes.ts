import { generatedRecordId } from "./block-marker-notes.ts";
import { markerNotePath } from "./block-marker-checks.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type {
  NoteSurfaceFactory,
  SectionEditEntry,
} from "agent-wiki-core/notes";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { endMarker, seededRandom, startMarker } from "./block-marker-notes.ts";
import { ingestionWiki, newStateHome, personNote } from "./ingestion-wiki.ts";

export const routeRecordId = generatedRecordId;
const routeNotePath = markerNotePath;
export const factsSection = "Fixture blocks";
export const relationshipSection = "Relationship";
export const factsKey = "Standing facts";
export const chapterKey = "2026-10 October";

export type RouteKind =
  | "edited-leave-out"
  | "edited-replace"
  | "stray-fence"
  | "moved-end-marker";

export const routeKinds: readonly RouteKind[] = [
  "edited-leave-out",
  "stray-fence",
  "moved-end-marker",
];

export type RouteRequest = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly section: string;
  readonly key: string;
  readonly plain: string;
  readonly omit: readonly string[];
};

export type RouteReply = {
  readonly exitCode: number;
  readonly message: string;
};

export type RouteWriter = (request: RouteRequest) => Promise<RouteReply>;

export type RouteCase = {
  readonly kind: RouteKind;
  readonly ownerWords: readonly string[];
  readonly omittedKey: string;
};

export type RouteSetup = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly notePath: string;
};

function putArguments(request: RouteRequest): readonly string[] {
  return [
    "fixture-block",
    "put",
    "--wiki",
    request.wiki,
    "--record",
    routeRecordId,
    "--section",
    request.section,
    "--key",
    request.key,
    "--plain",
    request.plain,
    "--appearance",
    request.key === chapterKey ? "approved" : "command",
    "--written-on",
    "2026-12-01",
    ...request.omit.flatMap((key) => ["--omit", key]),
  ];
}

export function fixtureRouteWriter(
  noteSurface: NoteSurfaceFactory = obsidianNoteSurface,
): RouteWriter {
  return async (request) => {
    const outcome = await fixtureWiki({
      environment: { XDG_STATE_HOME: request.stateHome },
      ingestion: true,
      noteSurface,
      commandOwnedSections: [factsSection, relationshipSection],
    }).inProcess(putArguments(request));
    if (outcome.kind !== "envelope") return { exitCode: -1, message: "" };
    return {
      exitCode: outcome.exitCode,
      message: outcome.envelope.message,
    };
  };
}

export const surfaceStepsWithoutPrecondition: RouteWriter = async (request) => {
  const surface = obsidianNoteSurface({
    wikiRoot: request.wiki,
    families: ["person"],
  });
  const read = await surface.read(routeRecordId, request.section);
  if (read.kind !== "read") return { exitCode: 1, message: read.fault.kind };
  const edit: SectionEditEntry[] = read.note.blocks
    .filter((block) => !request.omit.includes(block.key))
    .map((block) =>
      block.key === request.key
        ? {
            kind: "put",
            block: {
              key: request.key,
              plain: request.plain,
              appearance: { kind: "command", writtenOn: "2026-12-01" },
            },
          }
        : { kind: "keep", block },
    );
  if (!read.note.blocks.some((block) => block.key === request.key)) {
    edit.push({
      kind: "put",
      block: {
        key: request.key,
        plain: request.plain,
        appearance: { kind: "command", writtenOn: "2026-12-01" },
      },
    });
  }
  const prepared = surface.prepare({
    base: read.note,
    edit,
    headerFields: [],
    privacy: "normal",
    intentKey: `steps-${request.key}`,
    commandIdentity: "fixture-wiki.fixture-block.put",
  });
  if (prepared.kind !== "ok") {
    return { exitCode: 1, message: prepared.fault.repair };
  }
  const published = await surface.publish(prepared.prepared, {
    operationId: `steps-${request.key}`,
    commandIdentity: "fixture-wiki.fixture-block.put",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  return { exitCode: published.kind === "written" ? 0 : 1, message: "" };
};

function routeNote(): string {
  return [
    personNote(routeRecordId).trimEnd(),
    "",
    `## ${factsSection}`,
    "",
    `## ${relationshipSection}`,
    "",
    "## My notes",
    "",
    "Owner notes stay put.",
    "",
  ].join("\n");
}

export async function seededRoute(writer: RouteWriter): Promise<RouteSetup> {
  const stateHome = newStateHome();
  const wiki = ingestionWiki({ notes: { [routeNotePath]: routeNote() } });
  const seeds = [
    {
      section: factsSection,
      key: factsKey,
      plain: `### ${factsKey}\n- Likes coffee`,
    },
    {
      section: relationshipSection,
      key: chapterKey,
      plain: `### ${chapterKey}\nWe met for coffee every week.`,
    },
  ];
  for (const seed of seeds) {
    const reply = await writer({ wiki, stateHome, ...seed, omit: [] });
    if (reply.exitCode !== 0) {
      throw new Error(`Seeding "${seed.key}" failed: ${reply.message}`);
    }
  }
  return { wiki, stateHome, notePath: join(wiki, routeNotePath) };
}

function replaceLine(
  lines: readonly string[],
  match: string,
  replacement: readonly string[],
): string[] {
  const index = lines.indexOf(match);
  if (index === -1) throw new Error(`Route note lacks the line ${match}.`);
  return [...lines.slice(0, index), ...replacement, ...lines.slice(index + 1)];
}

function plantRoute(text: string, routeCase: RouteCase): string {
  const lines = text.split("\n");
  const owner = routeCase.ownerWords.map((word) => `Owner ${word}.`);
  switch (routeCase.kind) {
    case "edited-leave-out":
    case "edited-replace":
      return replaceLine(lines, "> - Likes coffee", [
        "> - Likes coffee, tea after six",
        ...owner.map((line) => `> ${line}`),
      ]).join("\n");
    case "stray-fence": {
      const fenced = replaceLine(lines, `## ${relationshipSection}`, [
        "```",
        ...owner,
        `## ${relationshipSection}`,
      ]);
      return replaceLine(fenced, "## My notes", [
        "```",
        "",
        "## My notes",
      ]).join("\n");
    }
    case "moved-end-marker": {
      const withoutEnd = replaceLine(lines, endMarker(factsKey), []);
      return replaceLine(withoutEnd, startMarker(chapterKey), [
        ...owner,
        "",
        "> [!success]- 2026-09 September",
        "> The chapter I wrote myself.",
        "",
        endMarker(factsKey),
        "",
        startMarker(chapterKey),
      ]).join("\n");
    }
  }
}

function routeEdit(routeCase: RouteCase): {
  readonly section: string;
  readonly key: string;
  readonly plain: string;
  readonly omit: readonly string[];
} {
  const key = routeCase.kind === "edited-replace" ? factsKey : "Fresh facts";
  return {
    section: factsSection,
    key,
    plain: `### ${key}\n- Written by the command`,
    omit: routeCase.kind === "edited-replace" ? [] : [routeCase.omittedKey],
  };
}

export type RouteRun = {
  readonly routeCase: RouteCase;
  readonly before: string;
  readonly after: string;
  readonly reply: RouteReply;
};

export async function runRoute(
  writer: RouteWriter,
  routeCase: RouteCase,
  seedWriter: RouteWriter = fixtureRouteWriter(),
): Promise<RouteRun> {
  const setup = await seededRoute(seedWriter);
  const before = plantRoute(readFileSync(setup.notePath, "utf8"), routeCase);
  writeFileSync(setup.notePath, before);
  const reply = await writer({
    wiki: setup.wiki,
    stateHome: setup.stateHome,
    ...routeEdit(routeCase),
  });
  return {
    routeCase,
    before,
    after: readFileSync(setup.notePath, "utf8"),
    reply,
  };
}

export function routeFailures(run: RouteRun): readonly string[] {
  const label = `${run.routeCase.kind} of "${run.routeCase.omittedKey}"`;
  const failures: string[] = [];
  if (run.after !== run.before) {
    const lost = run.before
      .split("\n")
      .filter((line) => line !== "" && !run.after.split("\n").includes(line));
    failures.push(
      `${label}: the note's bytes changed; lines removed ${JSON.stringify(lost)}`,
    );
  }
  if (run.reply.exitCode === 0) {
    failures.push(`${label}: the write was not refused`);
  } else if (
    !run.reply.message.includes("invalid-edit") ||
    !run.reply.message.includes(`"${run.routeCase.omittedKey}"`)
  ) {
    failures.push(
      `${label}: the refusal did not name the key as invalid-edit: ${run.reply.message}`,
    );
  }
  return failures;
}

export function fixedRouteCase(kind: RouteKind): RouteCase {
  return {
    kind,
    ownerWords: ["kettle"],
    omittedKey: kind === "stray-fence" ? chapterKey : factsKey,
  };
}

const generatedOwnerWords = [
  "kettle",
  "harbour",
  "ridge",
  "lantern",
  "orchard",
  "pebble",
] as const;

export function generatedRouteCase(seed: number, index: number): RouteCase {
  const random = seededRandom(seed * 7_919 + index);
  const kind = routeKinds[index % routeKinds.length] ?? "edited-leave-out";
  const count = 1 + Math.floor(random() * 4);
  const ownerWords = Array.from(
    { length: count },
    () =>
      generatedOwnerWords[Math.floor(random() * generatedOwnerWords.length)] ??
      "kettle",
  );
  return {
    kind,
    ownerWords,
    omittedKey: kind === "stray-fence" ? chapterKey : factsKey,
  };
}
