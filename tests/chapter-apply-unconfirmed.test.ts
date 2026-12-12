import { describe, expect, test } from "bun:test";
import type { NoteSurface } from "agent-wiki-core/notes";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
  draftAuditClosingDay,
  pushAprilChatBatch,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
} from "./support/chapter-apply.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";

function createMemorySurface(wikiRoot: string) {
  return memoryNoteSurface({
    wikiRoot,
    adapterKeys: true,
    records: [
      {
        recordId: "person_ada",
        family: "person",
        location: { label: "wiki/people/ada-mercer.md", href: null },
        title: "Ada Mercer",
        headerFields: {
          family: "person",
          summary: "Ada is a friend from the allotment garden.",
          created: "2026-01-10",
          tags: ["wiki", "people"],
          record_id: "person_ada",
          contact_sources: ["apple:ada-mercer"],
          status: "active",
          relationship_types: ["friend"],
          chapter_closes: "2026-05-01",
        },
        sections: {
          Relationship: [],
          "My notes": [],
        },
      },
    ],
  });
}

function surfaceFailingReadBackAfterPublish(
  base: NoteSurface,
  shouldFailReadBack: () => boolean,
): NoteSurface {
  let failNextRead = false;
  return {
    profile: base.profile,
    list: () => base.list(),
    read: (recordId, section, options) => {
      if (failNextRead) {
        failNextRead = false;
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "unavailable",
            repair: "Wait for the note surface to respond.",
          },
        });
      }
      return base.read(recordId, section, options);
    },
    prepare: (input) => base.prepare(input),
    preflight: (prepared, signal) => base.preflight(prepared, signal),
    publish: async (prepared, run) => {
      const outcome = await base.publish(prepared, run);
      if (shouldFailReadBack() && outcome.kind === "written") {
        failNextRead = true;
      }
      return outcome;
    },
    removeSavedFile: (savedName) => base.removeSavedFile(savedName),
    landed: (savedName) => base.landed(savedName),
  };
}

async function setupApprovedChapterOnMemorySurface(
  options: { readonly failReadBackOnTargetWrite?: () => boolean } = {},
) {
  const stateHome = newStateHome();
  const wiki = createChapterApplyWiki();
  const baseSurface = createMemorySurface(wiki);
  const surface: NoteSurface =
    options.failReadBackOnTargetWrite === undefined
      ? baseSurface
      : surfaceFailingReadBackAfterPublish(
          baseSurface,
          options.failReadBackOnTargetWrite,
        );
  const cli = createChapterApplyCli({
    stateHome,
    clock: draftAuditClock,
    noteSurface: () => surface,
  });
  await pushAprilChatBatch(cli, wiki);
  const stems = await readPlanStems(cli, wiki);
  const chapterKey = stems.chapterKey;
  const chapterBlockKey = `${chapterKey} ${chapterKey === "2025-11" ? "November" : "April"}`;
  const chapterPlain = [
    `### ${chapterBlockKey} · Seedlings planted`,
    "",
    `${stems.summaryStem} · approved by Ada`,
    "",
    "- Observed: We traded tomato seedlings on Saturday morning.",
  ].join("\n");
  const draftPath = writeDraftFile(
    buildDraftWithFrontMatter(
      "Ada is a friend from the allotment who traded tomato seedlings in spring.",
      [
        buildChapterBlock({
          heading: `${chapterBlockKey} · Seedlings planted`,
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We traded tomato seedlings on Saturday morning.",
          ],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
      ],
    ),
  );
  return {
    wiki,
    cli,
    baseSurface,
    draftPath,
    chapterBlockKey,
    chapterPlain,
  };
}

describe("spec O check 10: unconfirmed repair text is mode-aware", () => {
  test("an unconfirmed repair run from a surface fault names chapter apply --repair with wiki and record and no draft", async () => {
    const setup = await setupApprovedChapterOnMemorySurface();
    const applied = await runChapterApplyInProcess(
      setup.cli,
      setup.wiki,
      setup.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    setup.baseSurface.editBlock(
      "person_ada",
      "Relationship",
      setup.chapterBlockKey,
      {
        plain: setup.chapterPlain.replace("morning.", "morninh."),
      },
    );
    const faultPoint = setup.baseSurface.faultPoints()[0] ?? null;
    expect(faultPoint).not.toBeNull();
    setup.baseSurface.failNextPublishAt(faultPoint);

    const repairOutcome = await runChapterApplyRepairInProcess(
      setup.cli,
      setup.wiki,
    );
    expect(repairOutcome.exitCode, repairOutcome.envelope.message).toBe(3);
    expect(repairOutcome.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(repairOutcome.envelope.result.transactionState).toBe("unknown");
    expect(repairOutcome.envelope.message).toContain("chapter apply --repair");
    expect(repairOutcome.envelope.message).toContain("same wiki and record");
    expect(repairOutcome.envelope.message.toLowerCase()).not.toContain("draft");
    expect(repairOutcome.envelope.result.repairAction).toContain(
      "chapter apply --repair",
    );
    expect(repairOutcome.envelope.result.repairAction).toContain("same draft");
  });

  test("an unconfirmed repair run whose read-back fails uses the repair fallback with no draft", async () => {
    let armReadBackFailure = false;
    const setup = await setupApprovedChapterOnMemorySurface({
      failReadBackOnTargetWrite: () => armReadBackFailure,
    });
    const applied = await runChapterApplyInProcess(
      setup.cli,
      setup.wiki,
      setup.draftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    setup.baseSurface.editBlock(
      "person_ada",
      "Relationship",
      setup.chapterBlockKey,
      {
        plain: setup.chapterPlain.replace("morning.", "morninh."),
      },
    );
    armReadBackFailure = true;

    const repairOutcome = await runChapterApplyRepairInProcess(
      setup.cli,
      setup.wiki,
    );
    expect(repairOutcome.exitCode, repairOutcome.envelope.message).toBe(3);
    expect(repairOutcome.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(repairOutcome.envelope.result.transactionState).toBe("unknown");
    expect(repairOutcome.envelope.message).toBe(
      "Chapter apply started and did not confirm. Repair: Run state report and run chapter apply --repair again with the same wiki and record.",
    );
    expect(repairOutcome.envelope.message.toLowerCase()).not.toContain("draft");
    expect(repairOutcome.envelope.result.repairAction).toContain(
      "chapter apply --repair",
    );
    expect(repairOutcome.envelope.result.repairAction).toContain("same draft");
  });

  test("an unconfirmed draft run keeps the same-draft repair text without naming --repair", async () => {
    let armReadBackFailure = true;
    const setup = await setupApprovedChapterOnMemorySurface({
      failReadBackOnTargetWrite: () => armReadBackFailure,
    });

    const draftOutcome = await runChapterApplyInProcess(
      setup.cli,
      setup.wiki,
      setup.draftPath,
    );
    expect(draftOutcome.exitCode, draftOutcome.envelope.message).toBe(3);
    expect(draftOutcome.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(draftOutcome.envelope.result.transactionState).toBe("unknown");
    expect(draftOutcome.envelope.message).toBe(
      "Chapter apply started and did not confirm. Repair: Run state report and run chapter apply again with the same draft.",
    );
    expect(draftOutcome.envelope.message).not.toContain("--repair");

    armReadBackFailure = false;
    const secondSetup = await setupApprovedChapterOnMemorySurface();
    const faultPoint = secondSetup.baseSurface.faultPoints()[0] ?? null;
    expect(faultPoint).not.toBeNull();
    secondSetup.baseSurface.failNextPublishAt(faultPoint);

    const surfaceFaultDraft = await runChapterApplyInProcess(
      secondSetup.cli,
      secondSetup.wiki,
      secondSetup.draftPath,
    );
    expect(surfaceFaultDraft.exitCode, surfaceFaultDraft.envelope.message).toBe(
      3,
    );
    expect(surfaceFaultDraft.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(surfaceFaultDraft.envelope.message).toContain("same draft");
    expect(surfaceFaultDraft.envelope.message).not.toContain("--repair");
  });
});
