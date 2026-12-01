import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface, readSection } from "agent-wiki-core/notes";
import { normalizePlainBlock } from "../src/note-surface/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const noteRelativePath = "wiki/people/ada-example.md";
const fixedInstantUtc = "2026-11-30T15:15:00Z";

type BodySample = { readonly name: string; readonly body: string };
type AppearanceSample = {
  readonly name: string;
  readonly key: string;
  readonly heading: string;
  readonly appearance: "command" | "generated" | "approved" | "draft";
  readonly writtenOn?: string;
};
type PersonLayoutCase = {
  readonly name: string;
  readonly targetKey: string;
  readonly sectionBody: string;
  readonly expectWhole: boolean;
  readonly preservedSlice: string;
};

const bodyCorpus: readonly BodySample[] = [
  { name: "plain-lines", body: "First line.\nSecond line." },
  { name: "sub-heading", body: "Before sub.\n#### Sub heading\nAfter sub." },
  { name: "callout-opener-line", body: "[!note] Looks like a callout opener" },
  {
    name: "inline-code-comment",
    body: "Use `%%` inside inline code and `` `%%` `` too.",
  },
  {
    name: "fenced-code-closed",
    body: "Before fence.\n```markdown\n> [!note] Inside fence\n#### Heading in fence\n%% comment in fence %%\n```\nAfter fence.",
  },
  {
    name: "fenced-code-unclosed",
    body: "Before fence.\n```markdown\nunclosed code block",
  },
  { name: "block-quote", body: "> Plain quoted line\n> Second quoted line" },
  {
    name: "blank-lines",
    body: "First paragraph.\n\nSecond paragraph.\n\n- List item",
  },
  { name: "trailing-spaces", body: "Line with trailing spaces   \n   \nFinal line  " },
];

const appearanceCorpus: readonly AppearanceSample[] = [
  {
    name: "command-plus-11",
    key: "Standing facts",
    heading: "### Standing facts",
    appearance: "command",
    writtenOn: "2026-12-01T02:15:00+11:00",
  },
  {
    name: "command-minus-05",
    key: "Standing facts",
    heading: "### Standing facts",
    appearance: "command",
    writtenOn: "2026-11-30T10:15:00-05:00",
  },
  {
    name: "command-utc",
    key: "Standing facts",
    heading: "### Standing facts",
    appearance: "command",
    writtenOn: "2026-11-30T15:15:00Z",
  },
  {
    name: "command-display",
    key: "Standing facts",
    heading: "### Standing facts",
    appearance: "command",
    writtenOn: "30 Nov 2026",
  },
  {
    name: "generated-plus-11",
    key: "The story so far",
    heading: "### The story so far",
    appearance: "generated",
    writtenOn: "2026-12-01T02:15:00+11:00",
  },
  {
    name: "generated-minus-05",
    key: "The story so far",
    heading: "### The story so far",
    appearance: "generated",
    writtenOn: "2026-11-30T10:15:00-05:00",
  },
  {
    name: "generated-utc",
    key: "The story so far",
    heading: "### The story so far",
    appearance: "generated",
    writtenOn: "2026-11-30T15:15:00Z",
  },
  {
    name: "generated-display",
    key: "The story so far",
    heading: "### The story so far",
    appearance: "generated",
    writtenOn: "30 Nov 3:15 pm",
  },
  {
    name: "approved-chapter",
    key: "2027-02 February",
    heading: "### 2027-02 February · Winter walk",
    appearance: "approved",
  },
  {
    name: "draft-chapter",
    key: "2027-03 March",
    heading: "### 2027-03 March · draft, closes 1 Apr",
    appearance: "draft",
  },
  {
    name: "approved-volume",
    key: "2026",
    heading: "### 2026 · volume, 12 chapters · Year in review",
    appearance: "approved",
  },
];

const personLayoutCases: readonly PersonLayoutCase[] = [
  {
    name: "callout-directly-below-no-blank-line",
    targetKey: "Target block",
    sectionBody:
      "> [!info] Target block · written 30 Nov 2026\n>\n> Target body.\n> [!note] Person note\n> Keep my note.",
    expectWhole: false,
    preservedSlice: "> [!note] Person note\n> Keep my note.",
  },
  {
    name: "adjacent-command-callouts-first",
    targetKey: "First block",
    sectionBody:
      "> [!info] First block · written 30 Nov 2026\n>\n> First body.\n> [!info] Second block · written 30 Nov 2026\n>\n> Second body.",
    expectWhole: false,
    preservedSlice:
      "> [!info] Second block · written 30 Nov 2026\n>\n> Second body.",
  },
  {
    name: "adjacent-command-callouts-second",
    targetKey: "Second block",
    sectionBody:
      "> [!info] First block · written 30 Nov 2026\n>\n> First body.\n> [!info] Second block · written 30 Nov 2026\n>\n> Second body.",
    expectWhole: false,
    preservedSlice:
      "> [!info] First block · written 30 Nov 2026\n>\n> First body.",
  },
  {
    name: "text-immediately-before-callout",
    targetKey: "Target block",
    sectionBody:
      "Person text joining callout.\n> [!info] Target block · written 30 Nov 2026\n>\n> Target body.",
    expectWhole: false,
    preservedSlice: "Person text joining callout.",
  },
  {
    name: "plain-quote-immediately-before-callout",
    targetKey: "Target block",
    sectionBody:
      "> Person plain quote.\n> [!info] Target block · written 30 Nov 2026\n>\n> Target body.",
    expectWhole: false,
    preservedSlice: "> Person plain quote.",
  },
  {
    name: "nested-callout-in-blockquote",
    targetKey: "Target block",
    sectionBody:
      "> [!info] Target block · written 30 Nov 2026\n>\n> > [!note] Nested callout\n> > Nested body.",
    expectWhole: false,
    preservedSlice: "> > [!note] Nested callout\n> > Nested body.",
  },
  {
    name: "nested-callout-in-list-item",
    targetKey: "Target block",
    sectionBody:
      "> [!info] Target block · written 30 Nov 2026\n>\n> - > [!note] Nested in list\n>   > Nested list body.",
    expectWhole: false,
    preservedSlice: "> - > [!note] Nested in list\n>   > Nested list body.",
  },
  {
    name: "leading-spaces-whole-callout-with-following-paragraph",
    targetKey: "Target block",
    sectionBody:
      "   > [!info] Target block · written 30 Nov 2026\n   >\n   > Target body.\n\nPerson paragraph after blank line.",
    expectWhole: true,
    preservedSlice: "\n\nPerson paragraph after blank line.\n",
  },
  {
    name: "hand-changed-command-to-success-with-note",
    targetKey: "Standing facts",
    sectionBody:
      "> [!success] Standing facts · written 30 Nov 2026\n>\n> - Fact one",
    expectWhole: false,
    preservedSlice: "> [!success] Standing facts · written 30 Nov 2026",
  },
  {
    name: "hand-changed-command-to-example-with-note",
    targetKey: "Standing facts",
    sectionBody:
      "> [!example] Standing facts · written 30 Nov 2026\n>\n> - Fact one",
    expectWhole: false,
    preservedSlice: "> [!example] Standing facts · written 30 Nov 2026",
  },
  {
    name: "hand-changed-command-to-success-bare",
    targetKey: "Standing facts",
    sectionBody: "> [!success]- Standing facts\n>\n> - Fact one",
    expectWhole: false,
    preservedSlice: "> [!success]- Standing facts",
  },
  {
    name: "hand-changed-command-to-example-bare",
    targetKey: "Standing facts",
    sectionBody: "> [!example] Standing facts\n>\n> - Fact one",
    expectWhole: false,
    preservedSlice: "> [!example] Standing facts",
  },
];

function setupRoundTripWiki(sectionBody: string) {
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
  return { wiki, noteFullPath, cli };
}

beforeEach(() => {
  setSystemTime(new Date(fixedInstantUtc));
});

afterEach(() => {
  setSystemTime();
});

describe("Obsidian callout grammar and write round-trip", () => {
  test("generated command block corpus either refuses up front naming the block or round-trips cleanly with zero presentation and seal findings", async () => {
    const failedCases: string[] = [];
    let caseCount = 0;

    for (const appearanceSample of appearanceCorpus) {
      for (const bodySample of bodyCorpus) {
        caseCount += 1;
        const label = `${appearanceSample.name}/${bodySample.name}`;
        const { wiki, noteFullPath, cli } = setupRoundTripWiki("");
        const beforeBytes = readFileSync(noteFullPath, "utf8");
        const plain = `${appearanceSample.heading}\n${bodySample.body}`;
        const expectedPlain = normalizePlainBlock(plain);

        const putRun = await cli.inProcess([
          "fixture-block",
          "put",
          "--wiki",
          wiki,
          "--record",
          "person_ada_example",
          "--key",
          appearanceSample.key,
          "--plain",
          plain,
          "--appearance",
          appearanceSample.appearance,
          ...(appearanceSample.writtenOn === undefined
            ? []
            : ["--written-on", appearanceSample.writtenOn]),
          "--fields",
          "counted=1",
        ]);
        if (putRun.kind !== "envelope") {
          failedCases.push(`${label}: no envelope`);
          continue;
        }
        if (putRun.exitCode !== 0) {
          const message = putRun.envelope.result.message;
          if (
            !message.includes(appearanceSample.key) ||
            readFileSync(noteFullPath, "utf8") !== beforeBytes
          ) {
            failedCases.push(`${label}: bad refusal (${message})`);
          }
          continue;
        }

        const readOutcome = await readSection(
          cli.sectionAccessFor(wiki),
          "person_ada_example",
          "Fixture blocks",
        );
        if (readOutcome.kind !== "read") {
          failedCases.push(`${label}: readSection refused`);
          continue;
        }
        const readBlock = readOutcome.section.note.blocks.find(
          (block) => block.key === appearanceSample.key,
        );
        const readPresentation = readOutcome.section.note.findings.filter(
          (finding) => finding.kind === "presentation",
        );
        const checkRun = await cli.inProcess([
          "family",
          "check",
          "--wiki",
          wiki,
        ]);
        if (checkRun.kind !== "envelope") {
          failedCases.push(`${label}: check no envelope`);
          continue;
        }
        const badFindings = readFamilyCheckFindings(
          checkRun.envelope.result.data,
        ).filter(
          (item) => item.kind === "presentation" || item.kind === "seal-broken",
        );
        if (
          readBlock?.plain !== expectedPlain ||
          readPresentation.length > 0 ||
          badFindings.length > 0
        ) {
          failedCases.push(
            `${label}: plainMatch=${String(readBlock?.plain === expectedPlain)} readPres=${String(readPresentation.length)} checkBad=${String(badFindings.length)}`,
          );
        }
      }
    }

    expect(caseCount).toBe(99);
    expect(failedCases).toEqual([]);
  });

  test("generated person layouts around a command block never change bytes outside the block and refuse puts on non-whole blocks", async () => {
    const failedCases: string[] = [];

    for (const layout of personLayoutCases) {
      const { wiki, noteFullPath, cli } = setupRoundTripWiki(
        layout.sectionBody,
      );
      const beforeText = readFileSync(noteFullPath, "utf8");
      const readBefore = await readSection(
        cli.sectionAccessFor(wiki),
        "person_ada_example",
        "Fixture blocks",
      );
      if (readBefore.kind !== "read") {
        failedCases.push(`${layout.name}: readSection failed`);
        continue;
      }
      const targetBefore = readBefore.section.note.blocks.find(
        (block) => block.key === layout.targetKey,
      );
      const presentationBefore = readBefore.section.note.findings.filter(
        (finding) => finding.kind === "presentation",
      );
      const putRun = await cli.inProcess([
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
        "--key",
        layout.targetKey,
        "--plain",
        `### ${layout.targetKey}\nRewritten body.`,
        "--appearance",
        "command",
        "--written-on",
        "2026-11-30T15:15:00Z",
        "--fields",
        "counted=1",
      ]);
      if (putRun.kind !== "envelope") {
        failedCases.push(`${layout.name}: no envelope`);
        continue;
      }
      const afterText = readFileSync(noteFullPath, "utf8");

      if (!layout.expectWhole) {
        const okNonWhole =
          targetBefore !== undefined &&
          targetBefore.plain === null &&
          presentationBefore.some((finding) =>
            finding.detail.includes(layout.targetKey),
          ) &&
          putRun.exitCode !== 0 &&
          putRun.envelope.result.message.includes(layout.targetKey) &&
          afterText === beforeText;
        if (!okNonWhole) {
          failedCases.push(
            `${layout.name}: plain=${JSON.stringify(targetBefore?.plain)} exit=${String(putRun.exitCode)} unchanged=${String(afterText === beforeText)}`,
          );
        }
      } else {
        const okWhole =
          targetBefore !== undefined &&
          targetBefore.plain !== null &&
          putRun.exitCode === 0 &&
          !afterText.includes("Target body.") &&
          afterText.includes("> Rewritten body.") &&
          afterText.includes(layout.preservedSlice);
        if (!okWhole) {
          failedCases.push(
            `${layout.name}: plain=${JSON.stringify(targetBefore?.plain)} exit=${String(putRun.exitCode)} replaced=${String(!afterText.includes("Target body."))}`,
          );
        }
      }
    }

    expect(personLayoutCases).toHaveLength(12);
    expect(failedCases).toEqual([]);
  });

  test("putting a whole sibling block preserves adjacent non-whole person callouts byte-for-byte", async () => {
    const personChunk =
      "> [!info] Adjacent one · written 30 Nov 2026\n>\n> Body one.\n> [!note] Person note\n> Keep this note.";
    const sectionBody = `${personChunk}\n\n> [!info] Whole sibling · written 30 Nov 2026\n>\n> Original sibling body.\n\nPerson paragraph below.`;
    const { wiki, noteFullPath, cli } = setupRoundTripWiki(sectionBody);
    const beforeText = readFileSync(noteFullPath, "utf8");
    const siblingStart = beforeText.indexOf(
      "> [!info] Whole sibling · written 30 Nov 2026",
    );
    const afterSibling = "\n\nPerson paragraph below.\n";

    const putRun = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "Whole sibling",
      "--plain",
      "### Whole sibling\nUpdated sibling body.",
      "--appearance",
      "command",
      "--written-on",
      "2026-11-30T15:15:00Z",
      "--fields",
      "counted=1",
    ]);
    expect(putRun.kind).toBe("envelope");
    if (putRun.kind !== "envelope") return;
    expect(putRun.exitCode).toBe(0);

    const afterText = readFileSync(noteFullPath, "utf8");
    expect(afterText.slice(0, siblingStart)).toBe(
      beforeText.slice(0, siblingStart),
    );
    expect(afterText.endsWith(afterSibling)).toBe(true);
    expect(afterText).toContain("> Updated sibling body.");
  });
});
