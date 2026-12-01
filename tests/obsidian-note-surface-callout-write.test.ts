import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { readSection } from "agent-wiki-core/notes";
import { setupObsidianFixtureWiki } from "./support/obsidian-note-surface.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const fixedInstantUtc = "2026-11-30T15:15:00Z";

type BodySample = {
  readonly name: string;
  readonly body: string;
  readonly expectOutcome: "written" | "refused";
};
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
  {
    name: "plain-lines",
    body: "First line.\nSecond line.",
    expectOutcome: "written",
  },
  {
    name: "sub-heading",
    body: "Before sub.\n#### Sub heading\nAfter sub.",
    expectOutcome: "refused",
  },
  {
    name: "callout-opener-line",
    body: "[!note] Looks like a callout opener",
    expectOutcome: "refused",
  },
  {
    name: "inline-code-comment",
    body: "Use `%%` inside inline code and `` `%%` `` too.",
    expectOutcome: "written",
  },
  {
    name: "fenced-code-closed",
    body: "Before fence.\n```markdown\n> [!note] Inside fence\n#### Heading in fence\n%% comment in fence %%\n```\nAfter fence.",
    expectOutcome: "written",
  },
  {
    name: "fenced-code-unclosed",
    body: "Before fence.\n```markdown\nunclosed code block",
    expectOutcome: "refused",
  },
  {
    name: "block-quote",
    body: "> Plain quoted line\n> Second quoted line",
    expectOutcome: "written",
  },
  {
    name: "blank-lines",
    body: "First paragraph.\n\nSecond paragraph.\n\n- List item",
    expectOutcome: "written",
  },
  {
    name: "trailing-spaces",
    body: "Line with trailing spaces   \n   \nFinal line  ",
    expectOutcome: "written",
  },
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

beforeEach(() => {
  setSystemTime(new Date(fixedInstantUtc));
});

afterEach(() => {
  setSystemTime();
});

async function runCorpusCase(
  appearanceSample: AppearanceSample,
  bodySample: BodySample,
): Promise<{
  readonly outcome: "written" | "refused";
  readonly failure: string | null;
}> {
  const label = `${appearanceSample.name}/${bodySample.name}`;
  const { wiki, noteFullPath, cli } = setupObsidianFixtureWiki("");
  const beforeBytes = readFileSync(noteFullPath, "utf8");
  const expectedPlain = `${appearanceSample.heading}\n${bodySample.body}`;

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
    expectedPlain,
    "--appearance",
    appearanceSample.appearance,
    ...(appearanceSample.writtenOn === undefined
      ? []
      : ["--written-on", appearanceSample.writtenOn]),
    "--fields",
    "counted=1",
  ]);
  if (putRun.kind !== "envelope") {
    return { outcome: "refused", failure: `${label}: no envelope` };
  }
  if (putRun.exitCode !== 0) {
    const message = putRun.envelope.message;
    const unchanged = readFileSync(noteFullPath, "utf8") === beforeBytes;
    const okRefusal =
      bodySample.expectOutcome === "refused" &&
      message.includes(appearanceSample.key) &&
      unchanged;
    return {
      outcome: "refused",
      failure: okRefusal ? null : `${label}: unexpected refusal (${message})`,
    };
  }
  if (bodySample.expectOutcome === "refused") {
    return { outcome: "written", failure: `${label}: expected refusal` };
  }

  const readOutcome = await readSection(
    cli.sectionAccessFor(wiki),
    "person_ada_example",
    "Fixture blocks",
  );
  if (readOutcome.kind !== "read") {
    return { outcome: "written", failure: `${label}: readSection refused` };
  }
  const readBlock = readOutcome.section.note.blocks.find(
    (block) => block.key === appearanceSample.key,
  );
  const readPres = readOutcome.section.note.findings.filter(
    (finding) => finding.kind === "presentation",
  );
  const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
  if (checkRun.kind !== "envelope") {
    return { outcome: "written", failure: `${label}: check no envelope` };
  }
  const badFindings = readFamilyCheckFindings(
    checkRun.envelope.result.data,
  ).filter(
    (item) => item.kind === "presentation" || item.kind === "seal-broken",
  );
  const okWrite =
    readBlock?.plain === expectedPlain &&
    readPres.length === 0 &&
    badFindings.length === 0;
  return {
    outcome: "written",
    failure: okWrite
      ? null
      : `${label}: plainMatch=${String(readBlock?.plain === expectedPlain)} readPres=${String(readPres.length)} checkBad=${String(badFindings.length)}`,
  };
}

async function runPersonLayoutCase(
  layout: PersonLayoutCase,
): Promise<string | null> {
  const { wiki, noteFullPath, cli } = setupObsidianFixtureWiki(
    layout.sectionBody,
  );
  const beforeText = readFileSync(noteFullPath, "utf8");
  const readBefore = await readSection(
    cli.sectionAccessFor(wiki),
    "person_ada_example",
    "Fixture blocks",
  );
  if (readBefore.kind !== "read") return `${layout.name}: readSection failed`;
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
  if (putRun.kind !== "envelope") return `${layout.name}: no envelope`;
  const afterText = readFileSync(noteFullPath, "utf8");

  if (!layout.expectWhole) {
    const hasFinding = presentationBefore.some((finding) =>
      finding.detail.includes(layout.targetKey),
    );
    const okNonWhole =
      targetBefore?.plain === null &&
      hasFinding &&
      putRun.exitCode !== 0 &&
      putRun.envelope.message.includes(layout.targetKey) &&
      afterText === beforeText;
    return okNonWhole
      ? null
      : `${layout.name}: plain=${JSON.stringify(targetBefore?.plain)} exit=${String(putRun.exitCode)} unchanged=${String(afterText === beforeText)}`;
  }
  const okWhole =
    targetBefore !== undefined &&
    targetBefore.plain !== null &&
    putRun.exitCode === 0 &&
    !afterText.includes("Target body.") &&
    afterText.includes("> Rewritten body.") &&
    afterText.includes(layout.preservedSlice);
  return okWhole
    ? null
    : `${layout.name}: plain=${JSON.stringify(targetBefore?.plain)} exit=${String(putRun.exitCode)} replaced=${String(!afterText.includes("Target body."))}`;
}

describe("Obsidian callout grammar and write round-trip", () => {
  test("generated command block corpus either refuses up front naming the block or round-trips cleanly with zero presentation and seal findings", async () => {
    const failedCases: string[] = [];
    let writtenCount = 0;
    let refusedCount = 0;

    for (const appearanceSample of appearanceCorpus) {
      for (const bodySample of bodyCorpus) {
        const result = await runCorpusCase(appearanceSample, bodySample);
        if (result.outcome === "written") writtenCount += 1;
        else refusedCount += 1;
        if (result.failure !== null) failedCases.push(result.failure);
      }
    }

    expect(writtenCount).toBe(66);
    expect(refusedCount).toBe(33);
    expect(failedCases).toEqual([]);
  });

  test("generated person layouts around a command block never change bytes outside the block and refuse puts on non-whole blocks", async () => {
    const failedCases: string[] = [];

    for (const layout of personLayoutCases) {
      const failure = await runPersonLayoutCase(layout);
      if (failure !== null) failedCases.push(failure);
    }

    expect(personLayoutCases).toHaveLength(12);
    expect(failedCases).toEqual([]);
  });

  test("putting a whole sibling block preserves adjacent non-whole person callouts byte-for-byte", async () => {
    const personChunk =
      "> [!info] Adjacent one · written 30 Nov 2026\n>\n> Body one.\n> [!note] Person note\n> Keep this note.";
    const sectionBody = `${personChunk}\n\n> [!info] Whole sibling · written 30 Nov 2026\n>\n> Original sibling body.\n\nPerson paragraph below.`;
    const { wiki, noteFullPath, cli } = setupObsidianFixtureWiki(sectionBody);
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
