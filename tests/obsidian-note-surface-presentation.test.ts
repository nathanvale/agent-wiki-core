import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  noteWithRawBody,
  noteWithSection,
} from "./support/obsidian-note-surface.ts";
import {
  currentUtcDay,
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";

const noteRelativePath = "wiki/people/ada-example.md";

function independentDisplayTime(isoTimestamp: string): string {
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const date = new Date(isoTimestamp);
  const day = date.getUTCDate();
  const month = months[date.getUTCMonth()] ?? "";
  const hour24 = date.getUTCHours();
  const minute = String(date.getUTCMinutes()).padStart(2, "0");
  const period = hour24 >= 12 ? "pm" : "am";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(day)} ${month} ${String(hour12)}:${minute} ${period}`;
}

describe("spec Z check 4: presentation findings on real Obsidian note files and untouched personal callouts", () => {
  test("reports presentation for each of the four adapter faults and reads a half-wrapped callout as plain: null while checking sibling blocks", async () => {
    const stateHome = newStateHome();
    const sectionBody = [
      "> [!warning] Watch out",
      ">",
      "> A disallowed callout type in the command-owned section.",
      "",
      "> [!info] Half wrapped · written 2 Dec 2026",
      ">",
      "> - Inside callout",
      "- Left outside callout without quote prefix",
      "",
      "%% hidden comment in command section %%",
      "",
      "> [!success]- 2027-02 February · Missing ID",
      ">",
      "> Chapter missing its block ID line.",
      "",
      "> [!example] 2027-03 March · draft, closes 1 Apr",
      ">",
      "> Draft with mismatched block ID line.",
      "",
      "^c-2027-01",
      "",
      "> [!success]- 2026 · volume, 12 chapters · Wrong volume ID",
      ">",
      "> Volume with mismatched block ID line.",
      "",
      "^v-2025",
    ].join("\n");

    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          sectionBody,
        ),
      },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: obsidianNoteSurface,
      commandOwnedSections: ["Fixture blocks"],
    });

    await putFixtureBlock(cli, wiki, {
      key: "Standing facts",
      plain: "### Standing facts\n- Lives in Brampton Bay",
      appearance: "command",
      writtenOn: currentUtcDay(),
      fields: "counted=1",
    });

    const edited = readFileSync(noteFullPath, "utf8").replace(
      "Brampton Bay",
      "Brampton bay",
    );
    writeFileSync(noteFullPath, edited, "utf8");

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const readOutcome = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readOutcome.kind).toBe("read");
    if (readOutcome.kind !== "read") return;

    const halfWrapped = readOutcome.note.blocks.find(
      (block) => block.key === "Half wrapped",
    );
    expect(halfWrapped).toBeDefined();
    expect(halfWrapped?.plain).toBeNull();
    expect(halfWrapped?.appearance.kind).toBe("malformed");

    const sibling = readOutcome.note.blocks.find(
      (block) => block.key === "Standing facts",
    );
    expect(sibling?.plain).toBe("### Standing facts\n- Lives in Brampton bay");

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(0);

    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const presentationFindings = findings.filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    const sealFindings = findings.filter((item) => item.check === "seal");

    expect(presentationFindings).toHaveLength(6);
    expect(
      presentationFindings.some((item) => item.detail.includes("warning")),
    ).toBe(true);
    expect(
      presentationFindings.some((item) => item.detail.includes("Half wrapped")),
    ).toBe(true);
    expect(
      presentationFindings.some((item) => item.detail.includes("%%")),
    ).toBe(true);
    expect(
      presentationFindings.some(
        (item) =>
          item.detail.includes("2027-02 February") &&
          item.detail.includes("^c-2027-02"),
      ),
    ).toBe(true);
    expect(
      presentationFindings.some(
        (item) =>
          item.detail.includes("2027-03 March") &&
          item.detail.includes("^c-2027-01") &&
          item.detail.includes("^c-2027-03"),
      ),
    ).toBe(true);
    expect(
      presentationFindings.some(
        (item) =>
          item.detail.includes("2026") &&
          item.detail.includes("^v-2025") &&
          item.detail.includes("^v-2026"),
      ),
    ).toBe(true);

    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.detail).toContain("Standing facts");
  });

  test("ignores note, tip and warning callouts and %% comments under My notes, in another section, and in another family; pre-existing fixture wiki gets the same family check result", async () => {
    const personalCallouts = [
      "> [!note] Personal note",
      ">",
      "> Kept by the owner.",
      "",
      "> [!tip] Helpful tip",
      ">",
      "> Also kept by the owner.",
      "",
      "> [!warning] Personal warning",
      ">",
      "> Owner warning.",
      "",
      "%% owner comment %%",
    ].join("\n");

    const personNote = noteWithRawBody(
      [
        "## Overview",
        "",
        personalCallouts,
        "",
        "## Fixture blocks",
        "",
        "### Hand-kept note",
        "",
        "```markdown",
        "%% comment inside fence %%",
        "```",
        "",
        "## My notes",
        "",
        personalCallouts,
      ].join("\n"),
    );

    const projectNote = [
      "---",
      "family: project",
      'title: "Kestrel Project"',
      'summary: "Fictional project note with personal callouts."',
      'created: "2026-01-10"',
      "tags: [example-wiki]",
      'record_id: "project_kestrel"',
      "status: active",
      "---",
      "",
      "# Kestrel Project",
      "",
      "## Overview",
      "",
      personalCallouts,
      "",
      "## My notes",
      "",
      personalCallouts,
      "",
    ].join("\n");

    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: personNote,
        "wiki/projects/kestrel-project.md": projectNote,
      },
    });

    const beforeCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
    });
    const afterCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: obsidianNoteSurface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const beforeRun = await beforeCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    const afterRun = await afterCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);

    expect(beforeRun.kind).toBe("envelope");
    expect(afterRun.kind).toBe("envelope");
    if (beforeRun.kind !== "envelope" || afterRun.kind !== "envelope") return;

    const beforeFindings = readFamilyCheckFindings(
      beforeRun.envelope.result.data,
    );
    const afterFindings = readFamilyCheckFindings(
      afterRun.envelope.result.data,
    );

    expect(afterRun.exitCode).toBe(beforeRun.exitCode);
    expect(afterFindings).toEqual(beforeFindings);
    expect(afterFindings.filter((item) => item.check === "surface")).toEqual(
      [],
    );
  });

  test("reports presentation through family check when an Obsidian info callout display title note differs from its block entry writtenAt or is removed", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const noteFullPath = join(wiki, noteRelativePath);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: obsidianNoteSurface,
      commandOwnedSections: ["Fixture blocks"],
    });

    await putFixtureBlock(cli, wiki, {
      key: "Standing facts",
      plain: "### Standing facts\n- Prefers oat flat white",
      appearance: "command",
      writtenOn: currentUtcDay(),
      fields: "counted=1",
    });
    await putFixtureBlock(cli, wiki, {
      key: "The story so far",
      plain: "### The story so far\n- Coffee on Sunday",
      appearance: "generated",
      writtenOn: new Date().toISOString(),
      fields: "counted=1",
    });

    const stored = readItemStore(storeSelectionIn(stateHome));
    expect(stored.kind).toBe("ok");
    if (stored.kind !== "ok") return;
    const generatedEntry = stored.value.blockEntries.find(
      (entry) => entry.blockKey === "The story so far",
    );
    expect(generatedEntry).toBeDefined();
    if (generatedEntry === undefined) return;

    const alignedText = readFileSync(noteFullPath, "utf8").replace(
      /rebuilt nightly, last \d{1,2} [A-Z][a-z]{2} \d{1,2}:\d{2} (?:am|pm)/,
      `rebuilt nightly, last ${independentDisplayTime(generatedEntry.writtenAt)}`,
    );
    writeFileSync(noteFullPath, alignedText, "utf8");

    const cleanRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanRun.kind).toBe("envelope");
    if (cleanRun.kind !== "envelope") return;
    expect(readFamilyCheckFindings(cleanRun.envelope.result.data)).toEqual([]);

    const staleText = alignedText
      .replace(/written \d{1,2} [A-Z][a-z]{2} \d{4}/, "written 1 Jan 2020")
      .replace(
        /rebuilt nightly, last \d{1,2} [A-Z][a-z]{2} \d{1,2}:\d{2} (?:am|pm)/,
        "rebuilt nightly, last 1 Jan 2:15 am",
      );
    writeFileSync(noteFullPath, staleText, "utf8");

    const staleRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(staleRun.kind).toBe("envelope");
    if (staleRun.kind !== "envelope") return;
    const staleFindings = readFamilyCheckFindings(
      staleRun.envelope.result.data,
    );
    const staleSurface = staleFindings.filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    expect(staleSurface).toHaveLength(2);
    expect(
      staleSurface.some(
        (item) =>
          item.detail.includes("Standing facts") &&
          item.detail.includes("written 1 Jan 2020") &&
          item.detail.includes("fixture-block put"),
      ),
    ).toBe(true);
    expect(
      staleSurface.some(
        (item) =>
          item.detail.includes("The story so far") &&
          item.detail.includes("rebuilt nightly, last 1 Jan 2:15 am") &&
          item.detail.includes("fixture-block put"),
      ),
    ).toBe(true);
    expect(staleFindings.filter((item) => item.check === "seal")).toEqual([]);

    const missingTitleNoteText = alignedText.replace(
      / · written \d{1,2} [A-Z][a-z]{2} \d{4}/,
      "",
    );
    writeFileSync(noteFullPath, missingTitleNoteText, "utf8");

    const missingRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(missingRun.kind).toBe("envelope");
    if (missingRun.kind !== "envelope") return;
    const missingFindings = readFamilyCheckFindings(
      missingRun.envelope.result.data,
    );
    const missingSurface = missingFindings.filter(
      (item) => item.check === "surface" && item.kind === "presentation",
    );
    expect(missingSurface).toHaveLength(1);
    expect(missingSurface[0]?.detail).toContain("Standing facts");
    expect(missingSurface[0]?.detail).toContain("(missing)");
    expect(missingFindings.filter((item) => item.check === "seal")).toEqual([]);
  });

  test("reports presentation for callouts wrapping headings, empty-title callouts, and multi-line comments while ignoring fenced comments", async () => {
    const sectionBody = [
      "> [!info] Wraps heading · written 2 Dec 2026",
      ">",
      "> - Line one",
      "> ### Inner heading",
      "> - Line two",
      "",
      "> [!info]",
      "> Body without a title.",
      "",
      "%%",
      "multi-line comment",
      "%%",
      "",
      "> [!info] Fenced comment · written 2 Dec 2026",
      ">",
      "> ```markdown",
      "> %% inside fence inside callout %%",
      "> ```",
    ].join("\n");

    const wiki = ingestionWiki({
      notes: {
        [noteRelativePath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          sectionBody,
        ),
      },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const outcome = await surface.read("person_ada_example", "Fixture blocks");
    expect(outcome.kind).toBe("read");
    if (outcome.kind !== "read") return;

    const wrapsHeading = outcome.note.blocks.find(
      (block) => block.key === "Wraps heading",
    );
    expect(wrapsHeading?.plain).toBeNull();
    expect(wrapsHeading?.appearance.kind).toBe("malformed");

    const emptyTitle = outcome.note.blocks.find((block) => block.key === "");
    expect(emptyTitle?.plain).toBeNull();
    expect(emptyTitle?.appearance.kind).toBe("malformed");

    const fenced = outcome.note.blocks.find(
      (block) => block.key === "Fenced comment",
    );
    expect(fenced?.plain).toBe(
      "### Fenced comment\n```markdown\n%% inside fence inside callout %%\n```",
    );

    const presentation = outcome.note.findings.filter(
      (finding) => finding.kind === "presentation",
    );
    expect(presentation).toHaveLength(3);
    expect(
      presentation.filter((finding) => finding.detail.includes("%%")),
    ).toHaveLength(1);
  });
});
