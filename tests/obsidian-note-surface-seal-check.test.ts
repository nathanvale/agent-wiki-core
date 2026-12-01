import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import {
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";

const noteRelativePath = "wiki/people/ada-example.md";
const fixedWrittenDay = "2026-11-30";

beforeEach(() => {
  setSystemTime(new Date("2026-11-30T10:00:00Z"));
});

afterEach(() => {
  setSystemTime();
});

function setupObsidianWiki(sectionBody: string) {
  const stateHome = newStateHome();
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
  return { stateHome, wiki, noteFullPath, cli };
}

describe("spec Z check 3: seal check on real Obsidian note files", () => {
  test("reports seal-broken for a one-character edit to a written callout and for a retyped chapter moment title", async () => {
    const { wiki, noteFullPath, cli } = setupObsidianWiki("");

    await putFixtureBlock(cli, wiki, {
      key: "Standing facts",
      plain: "### Standing facts\n- Lives in Brampton Bay",
      appearance: "command",
      writtenOn: fixedWrittenDay,
      fields: "counted=1",
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-02 February",
      plain: "### 2027-02 February · Winter walk\nWalked along the river.",
      appearance: "approved",
      fields: "counted=1",
    });

    const edited = readFileSync(noteFullPath, "utf8")
      .replace("Brampton Bay", "Brampton bay")
      .replace("Winter walk", "Cold walk");
    writeFileSync(noteFullPath, edited, "utf8");

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(0);

    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const sealFindings = findings.filter((item) => item.check === "seal");
    expect(sealFindings).toHaveLength(2);
    expect(
      sealFindings.some(
        (item) =>
          item.kind === "seal-broken" &&
          item.detail.includes("Standing facts") &&
          item.detail.includes("fixture-block put"),
      ),
    ).toBe(true);
    expect(
      sealFindings.some(
        (item) =>
          item.kind === "seal-broken" &&
          item.detail.includes("2027-02 February · Cold walk") &&
          item.detail.includes("fixture-block put"),
      ),
    ).toBe(true);
    expect(findings.filter((item) => item.check === "surface")).toEqual([]);
  });

  test("reports seal-missing for a deleted callout and for the old key of a callout retyped before its first middle dot", async () => {
    const { wiki, noteFullPath, cli } = setupObsidianWiki("");

    await putFixtureBlock(cli, wiki, {
      key: "Standing facts",
      plain: "### Standing facts\n- Prefers oat flat white",
      appearance: "command",
      writtenOn: fixedWrittenDay,
      fields: "counted=1",
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-02 February",
      plain: "### 2027-02 February · Winter walk\nWalked along the river.",
      appearance: "approved",
      fields: "counted=1",
    });

    const original = readFileSync(noteFullPath, "utf8");
    const withoutStandingFacts = original.replace(
      /> \[!info\] Standing facts[\s\S]*?- Prefers oat flat white\n\n/,
      "",
    );
    expect(withoutStandingFacts).not.toBe(original);
    const withRetypedKey = withoutStandingFacts.replace(
      "> [!success]- 2027-02 February · Winter walk",
      "> [!success]- 2027-02 Feb · Winter walk",
    );
    expect(withRetypedKey).not.toBe(withoutStandingFacts);
    writeFileSync(noteFullPath, withRetypedKey, "utf8");

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(0);

    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const sealFindings = findings.filter((item) => item.check === "seal");
    expect(sealFindings).toHaveLength(2);
    expect(
      sealFindings.some(
        (item) =>
          item.kind === "seal-missing" &&
          item.detail.includes("Standing facts"),
      ),
    ).toBe(true);
    expect(
      sealFindings.some(
        (item) =>
          item.kind === "seal-missing" &&
          item.detail.includes("2027-02 February"),
      ),
    ).toBe(true);
    expect(sealFindings.some((item) => item.kind === "seal-broken")).toBe(
      false,
    );
  });

  test("reports nothing for a change of line endings alone or for an edit to a hand-kept block", async () => {
    const { wiki, noteFullPath, cli } = setupObsidianWiki(
      "### Hand-kept note\n\nOriginal hand-kept line.",
    );

    await putFixtureBlock(cli, wiki, {
      key: "Standing facts",
      plain: "### Standing facts\n- Lives in Brampton Bay",
      appearance: "command",
      writtenOn: fixedWrittenDay,
      fields: "counted=1",
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-02 February",
      plain: "### 2027-02 February · Winter walk\nWalked along the river.",
      appearance: "approved",
      fields: "counted=1",
    });

    const original = readFileSync(noteFullPath, "utf8");
    const crlfWithHandEdit = original
      .replace("Original hand-kept line.", "Edited hand-kept line.")
      .replaceAll("\n", "\r\n");
    writeFileSync(noteFullPath, crlfWithHandEdit, "utf8");

    const crlfRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(crlfRun.kind).toBe("envelope");
    if (crlfRun.kind !== "envelope") return;
    expect(crlfRun.exitCode).toBe(0);
    expect(readFamilyCheckFindings(crlfRun.envelope.result.data)).toEqual([]);

    const backToLf = crlfWithHandEdit.replaceAll("\r\n", "\n");
    writeFileSync(noteFullPath, backToLf, "utf8");

    const lfRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(lfRun.kind).toBe("envelope");
    if (lfRun.kind !== "envelope") return;
    expect(lfRun.exitCode).toBe(0);
    expect(readFamilyCheckFindings(lfRun.envelope.result.data)).toEqual([]);
  });

  test("preserves a spaces-only body line without breaking its seal after write and refuses non-date writtenOn at prepare", async () => {
    const { wiki, cli } = setupObsidianWiki("");

    await putFixtureBlock(cli, wiki, {
      key: "Standing facts",
      plain: "### Standing facts\nFirst line.\n   \nSecond line.",
      appearance: "command",
      writtenOn: fixedWrittenDay,
      fields: "counted=1",
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode).toBe(0);
    expect(readFamilyCheckFindings(run.envelope.result.data)).toEqual([]);

    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });
    const base = await surface.read("person_ada_example", "Fixture blocks");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;

    const badPrepared = surface.prepare({
      base: base.note,
      edit: [
        ...base.note.blocks.map((block) => ({ kind: "keep", block }) as const),
        {
          kind: "put",
          block: {
            key: "Bad date",
            plain: "### Bad date\nBody.",
            appearance: { kind: "command", writtenOn: "yesterday" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "bad-date-intent",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(badPrepared.kind).toBe("refused");
    if (badPrepared.kind === "refused") {
      expect(badPrepared.fault.kind).toBe("invalid-edit");
    }
  });
});
