import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { endMarker, startMarker } from "./support/block-marker-notes.ts";
import {
  chapterKey,
  factsKey,
  factsSection,
  fixedRouteCase,
  fixtureRouteWriter,
  relationshipSection,
  routeFailures,
  routeRecordId,
  runRoute,
  seededRoute,
  surfaceStepsWithoutPrecondition,
} from "./support/block-marker-routes.ts";
import type { RouteSetup } from "./support/block-marker-routes.ts";
import { storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const writer = fixtureRouteWriter();

async function findingKinds(setup: RouteSetup): Promise<readonly string[]> {
  const outcome = await fixtureWiki({
    environment: { XDG_STATE_HOME: setup.stateHome },
    ingestion: true,
    commandOwnedSections: [factsSection, relationshipSection],
  }).inProcess(["family", "check", "--wiki", setup.wiki]);
  if (outcome.kind !== "envelope") return ["no envelope"];
  return readFamilyCheckFindings(outcome.envelope.result.data).map(
    (finding) => `${finding.kind}:${finding.detail.split('"')[1] ?? ""}`,
  );
}

function put(
  setup: RouteSetup,
  key: string,
  plain: string,
  options: {
    readonly section?: string;
    readonly omit?: readonly string[];
  } = {},
) {
  return writer({
    wiki: setup.wiki,
    stateHome: setup.stateHome,
    section: options.section ?? factsSection,
    key,
    plain,
    omit: options.omit ?? [],
  });
}

function noteText(setup: RouteSetup): string {
  return readFileSync(setup.notePath, "utf8");
}

function editNote(
  setup: RouteSetup,
  change: (lines: readonly string[]) => readonly string[],
): void {
  writeFileSync(setup.notePath, change(noteText(setup).split("\n")).join("\n"));
}

function withoutBlock(lines: readonly string[], key: string): string[] {
  const start = lines.indexOf(startMarker(key));
  const end = lines.indexOf(endMarker(key), start);
  return [...lines.slice(0, start), ...lines.slice(end + 1)];
}

function blockLines(lines: readonly string[], key: string): string[] {
  const start = lines.indexOf(startMarker(key));
  const end = lines.indexOf(endMarker(key), start);
  return lines.slice(start, end + 1);
}

function latestEntry(setup: RouteSetup, key: string) {
  const read = readItemStore(storeSelectionIn(setup.stateHome));
  if (read.kind !== "ok") return null;
  return (
    read.value.blockEntries
      .filter((entry) => entry.blockKey === key)
      .toSorted((left, right) => right.version - left.version)[0] ?? null
  );
}

describe("block markers check 3: hand edits win", () => {
  test(
    "block markers check 3: putting over a block the owner edited inside its markers is refused naming the key with the bytes unchanged",
    async () => {
      const run = await runRoute(writer, fixedRouteCase("edited-replace"));
      expect(routeFailures(run)).toEqual([]);
    },
    testTimeoutForCommands(3),
  );

  test(
    "block markers check 3 negative control: a writer that writes over a broken seal fails the check",
    async () => {
      const run = await runRoute(
        surfaceStepsWithoutPrecondition,
        fixedRouteCase("edited-replace"),
      );
      expect(routeFailures(run).join("\n")).toContain(
        "the note's bytes changed",
      );
    },
    testTimeoutForCommands(3),
  );

  test(
    "block markers check 3: an edit inside markers is seal-broken",
    async () => {
      const setup = await seededRoute(writer);
      editNote(setup, (lines) =>
        lines.map((line) =>
          line === "> - Likes coffee" ? "> - Likes strong coffee" : line,
        ),
      );
      expect(await findingKinds(setup)).toEqual([
        `seal-broken:### ${factsKey}`,
      ]);
    },
    testTimeoutForCommands(3),
  );

  test(
    "block markers check 3: a seal-broken command block's repair offers removing it and rerunning its route, and an approved chapter's repair offers only putting back what the command wrote",
    async () => {
      const setup = await seededRoute(writer);
      editNote(setup, (lines) =>
        lines.map((line) =>
          line === "> - Likes coffee"
            ? "> - Likes strong coffee"
            : line.replace(
                "We met for coffee every week.",
                "We met for coffee most weeks.",
              ),
        ),
      );
      const facts = latestEntry(setup, factsKey);
      const chapter = latestEntry(setup, chapterKey);
      if (facts === null || chapter === null) throw new Error("no entries");
      const day = (writtenAt: string) =>
        new Date(writtenAt).toISOString().slice(0, 10);
      const outcome = await fixtureWiki({
        environment: { XDG_STATE_HOME: setup.stateHome },
        ingestion: true,
        commandOwnedSections: [factsSection, relationshipSection],
      }).inProcess(["family", "check", "--wiki", setup.wiki]);
      if (outcome.kind !== "envelope") throw new Error("no envelope");
      expect(
        readFamilyCheckFindings(outcome.envelope.result.data).map(
          (finding) => `${finding.kind}: ${finding.detail}`,
        ),
      ).toEqual([
        `seal-broken: Block "### ${factsKey}" in section "${factsSection}" (written ${day(facts.writtenAt)}) no longer matches its seal, so its text is the owner's and \`${facts.route}\` refuses to replace or leave it out. Repair: put back what the command wrote, or remove the block and its markers by hand, then run \`${facts.route}\` with the text you intend.`,
        `seal-broken: Block "### ${chapterKey}" in section "${relationshipSection}" (written ${day(chapter.writtenAt)}) no longer matches its seal, so its text is the owner's and \`${chapter.route}\` refuses to replace or leave it out. Repair: put back what the command wrote. Its approved text is kept in its block entry, and a command does not write it back.`,
      ]);
    },
    testTimeoutForCommands(3),
  );

  test(
    "block markers check 3: after the owner deletes a block and its markers, the next put writes the command's version",
    async () => {
      const setup = await seededRoute(writer);
      editNote(setup, (lines) => withoutBlock(lines, factsKey));
      expect(await findingKinds(setup)).toEqual([`seal-missing:${factsKey}`]);
      const reply = await put(setup, factsKey, `### ${factsKey}\n- Likes tea`);
      expect(reply.exitCode).toBe(0);
      expect(blockLines(noteText(setup).split("\n"), factsKey)).toContain(
        "> - Likes tea",
      );
      expect(await findingKinds(setup)).toEqual([]);
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 3: a deleted approved chapter keeps its text in its entry and a put of it is refused naming the key",
    async () => {
      const setup = await seededRoute(writer);
      editNote(setup, (lines) => withoutBlock(lines, chapterKey));
      const before = noteText(setup);
      const reply = await put(
        setup,
        chapterKey,
        `### ${chapterKey}\nWritten again.`,
        { section: relationshipSection },
      );
      expect(reply.message).toContain("invalid-edit");
      expect(reply.message).toContain(`"${chapterKey}"`);
      expect(noteText(setup)).toBe(before);
      expect(latestEntry(setup, chapterKey)).toMatchObject({
        state: "in-note",
        plainText: `### ${chapterKey}\nWe met for coffee every week.`,
      });
      expect(await findingKinds(setup)).toEqual([`seal-missing:${chapterKey}`]);
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 3: an untouched block left out is removed with its markers",
    async () => {
      const setup = await seededRoute(writer);
      const reply = await put(setup, "Fresh facts", "### Fresh facts\n- New", {
        omit: [factsKey],
      });
      expect(reply.exitCode).toBe(0);
      const lines = noteText(setup).split("\n");
      expect(lines).not.toContain(startMarker(factsKey));
      expect(lines).not.toContain(endMarker(factsKey));
      expect(lines).not.toContain("> - Likes coffee");
      const heading = lines.indexOf(`## ${factsSection}`);
      expect(lines.slice(heading + 1, heading + 3)).toEqual([
        "",
        startMarker("Fresh facts"),
      ]);
      expect(latestEntry(setup, factsKey)).toBeNull();
      expect(await findingKinds(setup)).toEqual([]);
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 3: a block moved within its section is written in place",
    async () => {
      const setup = await seededRoute(writer);
      editNote(setup, (lines) => {
        const block = blockLines(lines, factsKey);
        const rest = withoutBlock(lines, factsKey);
        const at = rest.indexOf(`## ${relationshipSection}`);
        return [
          ...rest.slice(0, at),
          "Owner paragraph above the moved block.",
          "",
          ...block,
          "",
          ...rest.slice(at),
        ];
      });
      const before = noteText(setup).split("\n");
      const reply = await put(setup, factsKey, `### ${factsKey}\n- Likes tea`);
      expect(reply.exitCode).toBe(0);
      const after = noteText(setup).split("\n");
      const ownerAt = after.indexOf("Owner paragraph above the moved block.");
      expect(after.indexOf(startMarker(factsKey))).toBe(ownerAt + 2);
      expect(withoutBlock(after, factsKey)).toEqual(
        withoutBlock(before, factsKey),
      );
      expect(blockLines(after, factsKey)).toContain("> - Likes tea");
    },
    testTimeoutForCommands(3),
  );

  test(
    "block markers check 3: a renamed section heading reads as a missing heading",
    async () => {
      const setup = await seededRoute(writer);
      editNote(setup, (lines) =>
        lines.map((line) =>
          line === `## ${factsSection}` ? "## Facts I keep" : line,
        ),
      );
      const surface = obsidianNoteSurface({
        wikiRoot: setup.wiki,
        families: ["person"],
      });
      const read = await surface.read(routeRecordId, factsSection);
      expect(read.kind === "read" ? read.note.blocks : null).toEqual([]);
      expect(
        read.kind === "read"
          ? read.note.context.headings.map((heading) => heading.name)
          : null,
      ).not.toContain(factsSection);
      expect(await findingKinds(setup)).toEqual([`seal-missing:${factsKey}`]);
    },
    testTimeoutForCommands(3),
  );

  test(
    "block markers check 3: line endings alone break no seal",
    async () => {
      const setup = await seededRoute(writer);
      writeFileSync(setup.notePath, noteText(setup).replace(/\n/g, "\r\n"));
      expect(await findingKinds(setup)).toEqual([]);
      const reply = await put(setup, factsKey, `### ${factsKey}\n- Likes tea`);
      expect(reply.exitCode).toBe(0);
    },
    testTimeoutForCommands(3),
  );
});
