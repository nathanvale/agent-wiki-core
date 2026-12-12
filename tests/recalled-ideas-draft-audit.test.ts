import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildChapterBlock,
  buildDraftSection,
  createDraftAuditCli,
  draftAuditClock,
  draftAuditClosingDay,
  readDraftAudit,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  root,
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const realProcessTimeout = testTimeoutForCommands(6);

const bookA = "Porchlight Notes on Old Friendships";
const bookB = "Two Kettles on a Rainy Sill";
const bookC = "Lantern Almanac for Winter Walks";

const twoLensTableJson = JSON.stringify({
  formatVersion: 1,
  lensWording: "Use the lens of <BOOK> by <AUTHOR>.",
  archetypes: {
    alpha: {
      version: 1,
      about: "First lens archetype.",
      privacyLevel: "normal",
      chapterLength: "monthly",
      sections: [],
      kinds: [],
      questions: ["What shifted in alpha?"],
      lens: { book: bookA, author: "Bramwell Fenwick" },
    },
    beta: {
      version: 1,
      about: "Second lens archetype.",
      privacyLevel: "normal",
      chapterLength: "monthly",
      sections: [],
      kinds: [],
      questions: ["What shifted in beta?"],
      lens: {
        book: bookB,
        author: "Soraia Veldman",
        grounding: "ask what they would do again",
      },
    },
  },
});

function cliEnvFor(stateHome: string): Readonly<Record<string, string>> {
  return {
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: draftAuditClock,
    XDG_STATE_HOME: stateHome,
  };
}

function setArchetypesHeader(wiki: string, names: readonly string[]): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const noteText = readFileSync(notePath, "utf8");
  const block = names.map((name) => `  - ${name}`).join("\n");
  writeFileSync(
    notePath,
    noteText.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\narchetypes:\n${block}\n`,
    ),
    "utf8",
  );
}

async function setupWikiWithArchetypes(archetypes: readonly string[]) {
  const { wiki, stateHome } = await writeRecordedBlocks([]);
  if (archetypes.length > 0) {
    writeFileSync(join(wiki, "archetypes.json"), twoLensTableJson, "utf8");
    setArchetypesHeader(wiki, archetypes);
  }
  const cli = createDraftAuditCli(stateHome);
  const stems = await readPlanStems(cli, wiki);
  return { wiki, stateHome, cli, stems };
}

function writeChapterDraftWithProvenance(
  stems: {
    readonly chapterKey: string;
    readonly summaryStem: string;
    readonly provenanceStem: string;
  },
  provenanceLine: string,
): string {
  return writeDraftFile(
    buildDraftSection([
      buildChapterBlock({
        heading: `${stems.chapterKey} November · Quiet month`,
        summaryLine: `${stems.summaryStem} · approved by Ada`,
        claims: [],
        provenanceLine,
      }),
    ]),
  );
}

function writeChapterDraft(
  stems: {
    readonly chapterKey: string;
    readonly summaryStem: string;
    readonly provenanceStem: string;
  },
  recalledIdeasPart: string | null,
): string {
  const provenanceParts = [
    stems.provenanceStem,
    "claim evidence none",
    ...(recalledIdeasPart === null
      ? []
      : [`recalled ideas ${recalledIdeasPart}`]),
    `approved ${draftAuditClosingDay} by Ada`,
  ];
  return writeChapterDraftWithProvenance(stems, provenanceParts.join("; "));
}

describe("spec L2 ticket 4: recalled-ideas draft audit and chapter apply enforcement", () => {
  test("missing second active lens emits recalled-ideas-missing naming Book B and chapter apply leaves note unchanged", async () => {
    const { wiki, cli, stems } = await setupWikiWithArchetypes([
      "alpha",
      "beta",
    ]);
    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const noteBefore = readFileSync(notePath, "utf8");
    const draftPath = writeChapterDraft(
      stems,
      `${bookA}: keep cadence / name warmth / note pauses`,
    );

    const audit = await runChapterPlanDraftInProcess(cli, wiki, draftPath);
    expect(audit.status).toBe("findings");
    expect(audit.findings).toHaveLength(1);
    expect(audit.findings[0]?.kind).toBe("recalled-ideas-missing");
    expect(audit.findings[0]?.detail).toContain(bookB);
    expect(audit.findings[0]?.detail).toContain("Repair:");

    const applyRun = await cli.inProcess([
      "chapter",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(applyRun.kind).toBe("envelope");
    if (applyRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(applyRun.exitCode, applyRun.envelope.message).toBe(3);
    expect(applyRun.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    expect(readFileSync(notePath, "utf8")).toBe(noteBefore);
  });

  test("unlisted Book C emits recalled-ideas-unknown both with active lenses and with zero active lenses", async () => {
    const withActive = await setupWikiWithArchetypes(["alpha"]);
    const draftWithActive = writeChapterDraft(
      withActive.stems,
      `${bookA}: idea one / idea two / idea three | ${bookC}: unlisted one / unlisted two / unlisted three`,
    );
    const auditWithActive = await runChapterPlanDraftInProcess(
      withActive.cli,
      withActive.wiki,
      draftWithActive,
    );
    expect(auditWithActive.status).toBe("findings");
    expect(auditWithActive.findings).toHaveLength(1);
    expect(auditWithActive.findings[0]?.kind).toBe("recalled-ideas-unknown");
    expect(auditWithActive.findings[0]?.detail).toContain(bookC);
    expect(auditWithActive.findings[0]?.detail).toContain("Repair:");

    const withNone = await setupWikiWithArchetypes([]);
    const draftWithNone = writeChapterDraft(
      withNone.stems,
      `${bookC}: idea one / idea two / idea three`,
    );
    const auditWithNone = await runChapterPlanDraftInProcess(
      withNone.cli,
      withNone.wiki,
      draftWithNone,
    );
    expect(auditWithNone.status).toBe("findings");
    expect(auditWithNone.findings).toHaveLength(1);
    expect(auditWithNone.findings[0]?.kind).toBe("recalled-ideas-unknown");
    expect(auditWithNone.findings[0]?.detail).toContain(bookC);
  });

  test("malformed 2-idea recalled ideas emits shape-provenance-malformed without duplicate recalled-ideas-missing", async () => {
    const { wiki, cli, stems } = await setupWikiWithArchetypes([
      "alpha",
      "beta",
    ]);
    const draftPath = writeChapterDraft(stems, `${bookA}: only one / only two`);

    const audit = await runChapterPlanDraftInProcess(cli, wiki, draftPath);
    const kinds = audit.findings.map((finding) => finding.kind);
    expect(audit.status).toBe("findings");
    expect(kinds).toContain("shape-provenance-malformed");
    expect(kinds).not.toContain("recalled-ideas-missing");
    expect(kinds).not.toContain("recalled-ideas-unknown");
  });

  test("trailing space before '; ' on recalled ideas emits shape-provenance-malformed without recalled-ideas findings", async () => {
    const { wiki, cli, stems } = await setupWikiWithArchetypes([
      "alpha",
      "beta",
    ]);
    const draftPath = writeChapterDraftWithProvenance(
      stems,
      `${stems.provenanceStem}; claim evidence none; recalled ideas ${bookA}: a / b / c ; approved ${draftAuditClosingDay} by Ada`,
    );

    const audit = await runChapterPlanDraftInProcess(cli, wiki, draftPath);
    const kinds = audit.findings.map((finding) => finding.kind);
    expect(audit.status).toBe("findings");
    expect(kinds).toContain("shape-provenance-malformed");
    expect(kinds).not.toContain("recalled-ideas-missing");
    expect(kinds).not.toContain("recalled-ideas-unknown");
  });

  test("leading space on recalled ideas book title emits shape-provenance-malformed without recalled-ideas findings", async () => {
    const { wiki, cli, stems } = await setupWikiWithArchetypes(["alpha"]);
    const draftPath = writeChapterDraft(
      stems,
      ` ${bookA}: idea one / idea two / idea three`,
    );

    const audit = await runChapterPlanDraftInProcess(cli, wiki, draftPath);
    const kinds = audit.findings.map((finding) => finding.kind);
    expect(audit.status).toBe("findings");
    expect(kinds).toContain("shape-provenance-malformed");
    expect(kinds).not.toContain("recalled-ideas-missing");
    expect(kinds).not.toContain("recalled-ideas-unknown");
  });

  test("leading or trailing space on a recalled idea emits shape-provenance-malformed without recalled-ideas findings", async () => {
    const { wiki, cli, stems } = await setupWikiWithArchetypes(["alpha"]);

    const trailingDraft = writeChapterDraft(
      stems,
      `${bookA}: idea one  / idea two / idea three`,
    );
    const trailingAudit = await runChapterPlanDraftInProcess(
      cli,
      wiki,
      trailingDraft,
    );
    const trailingKinds = trailingAudit.findings.map((finding) => finding.kind);
    expect(trailingAudit.status).toBe("findings");
    expect(trailingKinds).toContain("shape-provenance-malformed");
    expect(trailingKinds).not.toContain("recalled-ideas-missing");
    expect(trailingKinds).not.toContain("recalled-ideas-unknown");

    const leadingDraft = writeChapterDraft(
      stems,
      `${bookA}: idea one /  idea two / idea three`,
    );
    const leadingAudit = await runChapterPlanDraftInProcess(
      cli,
      wiki,
      leadingDraft,
    );
    const leadingKinds = leadingAudit.findings.map((finding) => finding.kind);
    expect(leadingAudit.status).toBe("findings");
    expect(leadingKinds).toContain("shape-provenance-malformed");
    expect(leadingKinds).not.toContain("recalled-ideas-missing");
    expect(leadingKinds).not.toContain("recalled-ideas-unknown");
  });

  test("embedded semicolon inside recalled ideas emits shape-provenance-malformed without recalled-ideas findings", async () => {
    const { wiki, cli, stems } = await setupWikiWithArchetypes([
      "alpha",
      "beta",
    ]);
    const draftPath = writeChapterDraft(stems, `${bookA}: a;b / c / d`);

    const audit = await runChapterPlanDraftInProcess(cli, wiki, draftPath);
    const kinds = audit.findings.map((finding) => finding.kind);
    expect(audit.status).toBe("findings");
    expect(kinds).toContain("shape-provenance-malformed");
    expect(kinds).not.toContain("recalled-ideas-missing");
    expect(kinds).not.toContain("recalled-ideas-unknown");
  });

  test("duplicate recalled ideas field emits shape-provenance-order without recalled-ideas findings", async () => {
    const { wiki, cli, stems } = await setupWikiWithArchetypes([
      "alpha",
      "beta",
    ]);
    const draftPath = writeChapterDraftWithProvenance(
      stems,
      `${stems.provenanceStem}; claim evidence none; recalled ideas ${bookA}: a / b / c; recalled ideas ${bookB}: d / e / f; approved ${draftAuditClosingDay} by Ada`,
    );

    const audit = await runChapterPlanDraftInProcess(cli, wiki, draftPath);
    const kinds = audit.findings.map((finding) => finding.kind);
    expect(audit.status).toBe("findings");
    expect(kinds).toContain("shape-provenance-order");
    expect(kinds).not.toContain("recalled-ideas-missing");
    expect(kinds).not.toContain("recalled-ideas-unknown");
  });

  test("zero active lenses without recalled ideas and two active lenses covering both books both pass cleanly", async () => {
    const noLens = await setupWikiWithArchetypes([]);
    const noLensDraft = writeChapterDraft(noLens.stems, null);
    const noLensAudit = await runChapterPlanDraftInProcess(
      noLens.cli,
      noLens.wiki,
      noLensDraft,
    );
    expect(noLensAudit.status).toBe("awaiting-approval");
    expect(noLensAudit.findings).toEqual([]);

    const twoLens = await setupWikiWithArchetypes(["alpha", "beta"]);
    const twoLensDraft = writeChapterDraft(
      twoLens.stems,
      `${bookA}: idea one / idea two / idea three | ${bookB}: idea four / idea five / idea six`,
    );
    const twoLensAudit = await runChapterPlanDraftInProcess(
      twoLens.cli,
      twoLens.wiki,
      twoLensDraft,
    );
    expect(twoLensAudit.status).toBe("awaiting-approval");
    expect(twoLensAudit.findings).toEqual([]);
  });

  test(
    "real CLI refuses missing lens on chapter plan --draft and chapter apply leaving note byte-identical, and accepts both lenses",
    async () => {
      const { wiki, stateHome, stems } = await setupWikiWithArchetypes([
        "alpha",
        "beta",
      ]);
      const env = cliEnvFor(stateHome);
      const notePath = join(wiki, "wiki/people/ada-mercer.md");
      const noteBefore = readFileSync(notePath, "utf8");

      const missingDraft = writeChapterDraft(
        stems,
        `${bookA}: idea one / idea two / idea three`,
      );
      const planMissing = spawnCliJson(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          missingDraft,
        ],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(
        planMissing.exitCode,
        `${planMissing.stderr}${planMissing.stdout}`,
      ).toBe(0);
      const missingEnvelope = readObject(
        JSON.parse(planMissing.stdout),
        "planMissing",
        (fields) => fields,
      );
      const missingResult = readObject(
        missingEnvelope["result"],
        "planMissing.result",
        (fields) => fields,
      );
      const missingAudit = readDraftAudit(missingResult["data"]);
      expect(missingAudit.findings.map((finding) => finding.kind)).toEqual([
        "recalled-ideas-missing",
      ]);

      const applyMissing = spawnCliJson(
        consumerCliPath,
        [
          "chapter",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          missingDraft,
        ],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(
        applyMissing.exitCode,
        `${applyMissing.stderr}${applyMissing.stdout}`,
      ).toBe(3);
      expect(applyMissing.stdout).toContain("DOMAIN_WIKI_WRITE_REFUSED");
      expect(applyMissing.stdout).toContain("recalled-ideas-missing");
      expect(readFileSync(notePath, "utf8")).toBe(noteBefore);

      const fullDraft = writeChapterDraft(
        stems,
        `${bookA}: idea one / idea two / idea three | ${bookB}: idea four / idea five / idea six`,
      );
      const planPlain = spawnCliPlain(
        consumerCliPath,
        [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          fullDraft,
        ],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(planPlain.exitCode, planPlain.stderr).toBe(0);
      expect(planPlain.stdout).toContain("Draft awaits the owner's approval.");

      const applyFull = spawnCliJson(
        consumerCliPath,
        [
          "chapter",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          fullDraft,
        ],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: env },
      );
      expect(applyFull.exitCode, `${applyFull.stderr}${applyFull.stdout}`).toBe(
        0,
      );
      expect(readFileSync(notePath, "utf8")).not.toBe(noteBefore);
    },
    realProcessTimeout,
  );
});
