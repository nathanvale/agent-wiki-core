import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
  draftAuditClosingDay,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { expectNoLeak } from "./support/output-checks.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index),
);
const derivedKey = partyKey({
  kind: "phone",
  handle: "+61 491 570 156",
  defaultCallingCode: "+61",
  secret: fixedSecret,
});
if (!derivedKey.ok) {
  throw new Error("Expected valid fictional party key.");
}
const partyA = derivedKey.key;

async function setupPartyLinkedChapterWiki() {
  const stateHome = newStateHome();
  const wiki = createChapterApplyWiki();
  const cli = createChapterApplyCli({ stateHome, clock: draftAuditClock });
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2025-11-01T00:00:00Z",
      through: "2025-12-01T00:00:00Z",
    },
    records: [],
    parties: [partyA],
    items: [
      {
        id: "party-chat-1",
        kind: "interaction",
        party: partyA,
        channel: "direct",
        locator: "chat:party-1",
        occurred: "2025-11-10T10:00:00Z",
      },
      {
        id: "party-chat-2",
        kind: "interaction",
        party: partyA,
        channel: "direct",
        locator: "chat:party-2",
        occurred: "2025-11-12T10:00:00Z",
      },
    ],
  });
  const peopleListPath = join(wiki, "people-list.json");
  writeFileSync(
    peopleListPath,
    JSON.stringify({
      version: 1,
      rows: [{ party: partyA, record: "person_ada" }],
    }),
  );
  const stems = await readPlanStems(cli, wiki, "person_ada");
  const chapterMonth = stems.chapterKey === "2025-11" ? "November" : "April";
  const chapterBlock = buildChapterBlock({
    heading: `${stems.chapterKey} ${chapterMonth} · Seedlings planted`,
    summaryLine: `${stems.summaryStem} · approved by Ada`,
    claims: ["- Observed: We traded tomato seedlings on Saturday morning."],
    provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:party-1; approved ${draftAuditClosingDay} by Ada`,
  });
  const draftPath = writeDraftFile(
    buildDraftWithFrontMatter(
      "Ada is a friend from the allotment who traded tomato seedlings in spring.",
      [chapterBlock],
    ),
  );
  return {
    stateHome,
    wiki,
    cli,
    stems,
    draftPath,
    peopleListPath,
    notePath: join(wiki, "wiki/people/ada-mercer.md"),
  };
}

function readFindingKinds(data: unknown): readonly string[] {
  const root = readObject(data, "chapter apply refusal data", (r) => r);
  const rawFindings = root["findings"];
  if (!Array.isArray(rawFindings)) {
    throw new Error("Expected findings array in chapter apply refusal data.");
  }
  return rawFindings.map((entry: unknown, index) => {
    const item = readObject(entry, `findings[${String(index)}]`, (fields) => ({
      kind: readString(fields["kind"], "finding.kind"),
    }));
    return item.kind;
  });
}

describe("spec H check 4: chapter apply resolves linked party keys through people-list.json", () => {
  test("applies a draft built from chapter plan stems for a record linked by one undated row and writes the chapter to disk", async () => {
    const fixture = await setupPartyLinkedChapterWiki();

    const outcome = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
      "person_ada",
    );
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(outcome.envelope.result.data).toMatchObject({
      status: "written",
      record: "person_ada",
      chapterKey: fixture.stems.chapterKey,
      location: "wiki/people/ada-mercer.md",
    });

    const noteText = readFileSync(fixture.notePath, "utf8");
    const chapterMonth =
      fixture.stems.chapterKey === "2025-11" ? "November" : "April";
    expect(noteText).toContain(
      `> [!success]- ${fixture.stems.chapterKey} ${chapterMonth} · Seedlings planted`,
    );
    expect(noteText).toContain(`^c-${fixture.stems.chapterKey}`);
  });

  test("refuses with provenance-differs after the people-list row is re-pointed to another record", async () => {
    const fixture = await setupPartyLinkedChapterWiki();

    writeFileSync(
      fixture.peopleListPath,
      JSON.stringify({
        version: 1,
        rows: [{ party: partyA, record: "person_grace" }],
      }),
    );

    const outcome = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
      "person_ada",
    );
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(readFindingKinds(outcome.envelope.result.data)).toContain(
      "provenance-differs",
    );
  });

  test("refuses when people-list.json is invalid, naming position and kind with no value echoed", async () => {
    const fixture = await setupPartyLinkedChapterWiki();
    const badKey = "not-a-valid-party-key-secret-value";

    writeFileSync(
      fixture.peopleListPath,
      JSON.stringify({
        version: 1,
        rows: [{ party: badKey, record: "person_ada" }],
      }),
    );

    const outcome = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
      "person_ada",
    );
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_PRECONDITION_UNMET",
    );
    expect(outcome.envelope.message).toContain("rows.0.party");
    expect(outcome.envelope.message).toContain("shape");
    expectNoLeak(outcome.envelope.message, [badKey], {
      context: "chapter apply invalid people-list refusal",
    });
  });

  test("still applies a record-keyed draft when no people-list.json is present", async () => {
    const fixture = await setupCleanFirstChapterWiki();

    const outcome = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
      "person_ada",
    );
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const noteText = readFileSync(fixture.notePath, "utf8");
    const chapterMonth =
      fixture.stems.chapterKey === "2025-11" ? "November" : "April";
    expect(noteText).toContain(
      `> [!success]- ${fixture.stems.chapterKey} ${chapterMonth} · Seedlings planted`,
    );
    expect(noteText).toContain(`^c-${fixture.stems.chapterKey}`);
  });
});
