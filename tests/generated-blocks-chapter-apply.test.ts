import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseHeader } from "../src/shared/markdown-sections.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  buildDraftWithFrontMatter,
  chapterApplyPersonNote,
  createChapterApplyWiki,
  draftAuditClosingDay,
  overwriteNoteFile,
  pushAprilChatBatch,
  readLatestBlockEntries,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
  standingFactsBlock,
} from "./support/chapter-apply.ts";
import {
  buildChapterBlock,
  readPlanStems,
  runChapterPlanDraftInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { cleanDraftRow } from "./support/weekly-log-apply.ts";

function makeApplyCli(options: {
  readonly stateHome: string;
  readonly clock?: string;
  readonly birthdays?: (
    recordId: string,
    from: string,
    to: string,
  ) => Promise<
    readonly { readonly date: string; readonly contactSource: string }[]
  >;
}) {
  const clock = options.clock ?? "2026-05-15T12:03:45Z";
  return fixtureWiki({
    environment: { XDG_STATE_HOME: options.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clock),
      ...(options.birthdays === undefined
        ? {}
        : { birthdays: options.birthdays }),
    },
  });
}

function writeLogRows(wiki: string, rows: readonly string[]): void {
  mkdirSync(join(wiki, "weekly-log"), { recursive: true });
  writeFileSync(
    join(wiki, "weekly-log", "2026.tsv"),
    `${weeklyLogHeader}\n${rows.join("\n")}\n`,
    "utf8",
  );
}

async function setupFirstApplyDraft(
  options: {
    readonly clock?: string;
    readonly birthdays?: Parameters<typeof makeApplyCli>[0]["birthdays"];
    readonly noteText?: string;
    readonly logRows?: readonly string[];
  } = {},
) {
  const stateHome = newStateHome();
  const wiki = createChapterApplyWiki(
    options.noteText === undefined ? {} : { noteText: options.noteText },
  );
  if (options.logRows !== undefined && options.logRows.length > 0) {
    writeLogRows(wiki, options.logRows);
  }
  const cli = makeApplyCli({
    stateHome,
    ...(options.clock === undefined ? {} : { clock: options.clock }),
    ...(options.birthdays === undefined
      ? {}
      : { birthdays: options.birthdays }),
  });
  await pushAprilChatBatch(cli, wiki);
  const stems = await readPlanStems(cli, wiki);
  const closingDay = (options.clock ?? "2026-05-15T12:03:45Z").slice(0, 10);
  const chapterHeading = `${stems.chapterKey} ${stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`;
  const chapterBlock = buildChapterBlock({
    heading: chapterHeading,
    summaryLine: `${stems.summaryStem} · approved by Ada`,
    claims: ["- Observed: We traded tomato seedlings on Saturday morning."],
    provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${closingDay} by Ada`,
  });
  const summary =
    "Ada is a friend from the allotment who traded tomato seedlings in spring.";
  const draftPath = writeDraftFile(
    buildDraftWithFrontMatter(summary, [standingFactsBlock(), chapterBlock]),
  );
  return {
    stateHome,
    wiki,
    cli,
    stems,
    chapterHeading,
    chapterBlock,
    summary,
    draftPath,
    notePath: join(wiki, "wiki/people/ada-mercer.md"),
  };
}

function standingFactsWithExtraRow(extraRow: string): string {
  return [
    "### Standing facts",
    "",
    "| Fact | Value | Since | As of |",
    "| --- | --- | --- | --- |",
    "| Meeting spot | Saturday morning at the allotment gate | 2026-04-10 | 2026-04-12 |",
    extraRow,
    "provenance: row 1: group=preferences; known-by=said; evidence=chat:1 | row 2: group=preferences; known-by=said; evidence=chat:2",
  ].join("\n");
}

function commitmentRow(input: {
  readonly date: string;
  readonly week: string;
  readonly what: string;
  readonly event: string;
}): string {
  return cleanDraftRow({
    id: "L1",
    date: input.date,
    week: input.week,
    record: "person_ada",
    kind: "commitment",
    what: input.what,
    event: input.event,
    evidence: "chat:1",
    refs: "-",
    archetype: "-",
    level: "normal",
  });
}

async function applyOkData(
  cli: ReturnType<typeof makeApplyCli>,
  wiki: string,
  draftPath: string,
) {
  const outcome = await runChapterApplyInProcess(cli, wiki, draftPath);
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
  return readObject(outcome.envelope.result.data, "applyData", (r) => r);
}

describe("Spec U ticket 2: draft audit view-drafted and chapter apply generated blocks", () => {
  test("draft carrying The story so far or Coming up emits view-drafted; clean draft against hand-edited generated blocks emits zero findings", async () => {
    const fixture = await setupFirstApplyDraft();
    const first = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(first.exitCode, first.envelope.message).toBe(0);

    const draftedBriefPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        "### The story so far\n\n- **Next:** Nothing booked yet\nprovenance: claim evidence none",
        standingFactsBlock(),
        fixture.chapterBlock,
      ]),
    );
    const briefAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      draftedBriefPath,
    );
    expect(briefAudit.status).toBe("findings");
    expect(briefAudit.findings.map((f) => f.kind)).toContain("view-drafted");

    const draftedComingUpPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        "### Coming up\n\n| Date | What |\n| --- | --- |\nprovenance: claim evidence none",
        standingFactsBlock(),
        fixture.chapterBlock,
      ]),
    );
    const comingUpAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      draftedComingUpPath,
    );
    expect(comingUpAudit.status).toBe("findings");
    expect(comingUpAudit.findings.map((f) => f.kind)).toContain("view-drafted");

    const noteBefore = readFileSync(fixture.notePath, "utf8");
    const handEdited = noteBefore.replace(
      "> - **Next:** Nothing booked yet",
      "> - **Next:** Nothing booked yet\n> - **Note:** Flaky unmapped hand edit with 2026-09-19.",
    );
    expect(handEdited).not.toBe(noteBefore);
    overwriteNoteFile(fixture.notePath, handEdited);

    const cleanDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        standingFactsWithExtraRow(
          "| Tea spot | Mint tea at the shed | 2026-04-12 | 2026-04-12 |",
        ),
        fixture.chapterBlock,
      ]),
    );
    const cleanAudit = await runChapterPlanDraftInProcess(
      fixture.cli,
      fixture.wiki,
      cleanDraftPath,
    );
    expect(cleanAudit).toEqual({ status: "awaiting-approval", findings: [] });
  });

  test("first apply writes both generated blocks with rounded minute, birthdays, post-apply links, zero birthday header/row, and passes checks", async () => {
    const fixture = await setupFirstApplyDraft({
      clock: "2026-05-15T12:03:45Z",
      birthdays: () =>
        Promise.resolve([
          { date: "2026-05-25", contactSource: "google-contacts" },
        ]),
      logRows: [
        commitmentRow({
          date: "2025-11-12",
          week: "2025-W46",
          what: "Return seed packets",
          event: "2026-05-20",
        }),
      ],
    });
    const applied = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: [
        "The story so far",
        "Coming up",
        "Standing facts",
        fixture.chapterHeading,
      ],
      chapterKey: fixture.stems.chapterKey,
      location: "wiki/people/ada-mercer.md",
    });

    const noteText = readFileSync(fixture.notePath, "utf8");
    expect(noteText).toContain(
      "> [!info] The story so far · rebuilt nightly, last 15 May 1:03 pm",
    );
    expect(noteText).toContain(
      "> [!info] Coming up · rebuilt nightly, last 15 May 1:03 pm",
    );
    expect(noteText).toContain(
      `- **Open loop:** Return seed packets ([${fixture.stems.chapterKey}](#^c-${fixture.stems.chapterKey}))`,
    );
    expect(noteText).toContain("| 2026-05-25 | Birthday |");
    const { properties } = parseHeader(noteText);
    expect(Object.hasOwn(properties, "birthday")).toBe(false);
    const standingSlice = noteText.slice(noteText.indexOf("Standing facts"));
    expect(standingSlice).not.toContain("| Birthday |");

    const entries = readLatestBlockEntries(fixture.stateHome);
    const briefEntry = entries.find((e) => e.blockKey === "The story so far");
    const comingUpEntry = entries.find((e) => e.blockKey === "Coming up");
    expect(briefEntry?.writtenAt).toBe("2026-05-15T12:03:00.000Z");
    expect(comingUpEntry?.writtenAt).toBe("2026-05-15T12:03:00.000Z");
    expect(comingUpEntry?.fields).toContain("contact google-contacts");

    const familyCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind === "envelope") {
      expect(readFamilyCheckFindings(familyCheck.envelope.result.data)).toEqual(
        [],
      );
    }
    const noteCheck = await fixture.cli.inProcess([
      "note",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(noteCheck.kind).toBe("envelope");
    if (noteCheck.kind === "envelope") {
      const data = readObject(noteCheck.envelope.result.data, "data", (r) => r);
      expect(data["findings"]).toEqual([]);
    }
  });

  test("applying clean draft twice gives written then unchanged byte-identical; new log row triggers written for generated headings", async () => {
    const fixture = await setupFirstApplyDraft();
    await applyOkData(fixture.cli, fixture.wiki, fixture.draftPath);
    const bytesAfterFirst = readFileSync(fixture.notePath);

    expect(
      await applyOkData(fixture.cli, fixture.wiki, fixture.draftPath),
    ).toEqual({
      status: "unchanged",
      record: "person_ada",
      headingsWritten: [],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });
    expect(readFileSync(fixture.notePath)).toEqual(bytesAfterFirst);

    writeLogRows(fixture.wiki, [
      commitmentRow({
        date: "2026-05-10",
        week: "2026-W19",
        what: "Drop off compost bin lid",
        event: "2026-05-18",
      }),
    ]);
    expect(
      await applyOkData(fixture.cli, fixture.wiki, fixture.draftPath),
    ).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: ["The story so far", "Coming up"],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });
    expect(
      await applyOkData(fixture.cli, fixture.wiki, fixture.draftPath),
    ).toEqual({
      status: "unchanged",
      record: "person_ada",
      headingsWritten: [],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });
  });

  test("failing birthdays reader writes Coming up without birthdays on first apply and keeps existing Coming up on later apply, carrying a finding", async () => {
    const firstFixture = await setupFirstApplyDraft({
      birthdays: () => Promise.reject(new Error("contacts offline")),
    });
    const firstData = await applyOkData(
      firstFixture.cli,
      firstFixture.wiki,
      firstFixture.draftPath,
    );
    expect(firstData["status"]).toBe("written");
    expect(firstData["headingsWritten"]).toContain("Coming up");
    expect(JSON.stringify(firstData["findings"])).toContain(
      "birthdays-unavailable",
    );
    expect(readFileSync(firstFixture.notePath, "utf8")).toContain(
      "> [!info] Coming up",
    );

    const seededFixture = await setupFirstApplyDraft({
      birthdays: () =>
        Promise.resolve([
          { date: "2026-05-25", contactSource: "google-contacts" },
        ]),
    });
    await applyOkData(
      seededFixture.cli,
      seededFixture.wiki,
      seededFixture.draftPath,
    );
    expect(readFileSync(seededFixture.notePath, "utf8")).toContain(
      "| 2026-05-25 | Birthday |",
    );

    const offlineCli = makeApplyCli({
      stateHome: seededFixture.stateHome,
      birthdays: () => Promise.reject(new Error("contacts outage")),
    });
    const secondData = await applyOkData(
      offlineCli,
      seededFixture.wiki,
      seededFixture.draftPath,
    );
    expect(secondData["status"]).toBe("unchanged");
    expect(JSON.stringify(secondData["findings"])).toContain(
      "birthdays-unavailable",
    );
    expect(readFileSync(seededFixture.notePath, "utf8")).toContain(
      "| 2026-05-25 | Birthday |",
    );
  });

  test("hand-edited generated block is preserved verbatim with view-differs on first write and unchanged on second run, while hand-kept brief has zero findings", async () => {
    const fixture = await setupFirstApplyDraft();
    await applyOkData(fixture.cli, fixture.wiki, fixture.draftPath);

    const editedLine = "> - **Owner note:** Hand-edited unmapped brief line.";
    overwriteNoteFile(
      fixture.notePath,
      readFileSync(fixture.notePath, "utf8").replace(
        "> - **Next:** Nothing booked yet",
        `> - **Next:** Nothing booked yet\n${editedLine}`,
      ),
    );
    const updatedDraft = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        standingFactsWithExtraRow(
          "| Bench | South gate wooden bench | 2026-04-12 | 2026-04-12 |",
        ),
        fixture.chapterBlock,
      ]),
    );

    const writeData = await applyOkData(
      fixture.cli,
      fixture.wiki,
      updatedDraft,
    );
    expect(writeData["status"]).toBe("written");
    expect(writeData["headingsWritten"]).toEqual(["Standing facts"]);
    expect(JSON.stringify(writeData["findings"])).toContain("view-differs");
    expect(readFileSync(fixture.notePath, "utf8")).toContain(editedLine);

    const secondData = await applyOkData(
      fixture.cli,
      fixture.wiki,
      updatedDraft,
    );
    expect(secondData["status"]).toBe("unchanged");
    expect(JSON.stringify(secondData["findings"])).toContain("view-differs");
    expect(readFileSync(fixture.notePath, "utf8")).toContain(editedLine);

    const handKeptFixture = await setupFirstApplyDraft({
      noteText: chapterApplyPersonNote({
        chapterCloses: "2026-05-01",
        relationship: [
          "<!-- BEGIN:agent-wiki-core-block The story so far -->",
          "> [!info] The story so far",
          ">",
          "> - **Next:** Owner hand-kept brief line.",
          "<!-- END:agent-wiki-core-block The story so far -->",
        ].join("\n"),
      }),
    });
    const handKeptData = await applyOkData(
      handKeptFixture.cli,
      handKeptFixture.wiki,
      handKeptFixture.draftPath,
    );
    expect(handKeptData["findings"]).toBeUndefined();
    expect(readFileSync(handKeptFixture.notePath, "utf8")).toContain(
      "Owner hand-kept brief line.",
    );
  });

  test("chapter apply --repair leaves generated blocks untouched", async () => {
    const fixture = await setupFirstApplyDraft();
    const initial = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(initial.exitCode, initial.envelope.message).toBe(0);

    const noteBefore = readFileSync(fixture.notePath, "utf8");
    const tampered = noteBefore
      .replace(
        "> - **Next:** Nothing booked yet",
        "> - **Next:** Hand-edited brief during repair.",
      )
      .replace(
        "We traded tomato seedlings on Saturday morning.",
        "We traded tomato seedlings on Saturday morninh.",
      );
    overwriteNoteFile(fixture.notePath, tampered);

    const repaired = await runChapterApplyRepairInProcess(
      fixture.cli,
      fixture.wiki,
    );
    expect(repaired.exitCode, repaired.envelope.message).toBe(0);
    const noteAfter = readFileSync(fixture.notePath, "utf8");
    expect(noteAfter).toContain(
      "We traded tomato seedlings on Saturday morning.",
    );
    expect(noteAfter).toContain("Hand-edited brief during repair.");
    expect(draftAuditClosingDay).toBe("2026-05-15");
  });
});
