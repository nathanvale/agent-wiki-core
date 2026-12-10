import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PrivacyLevel } from "../src/note-surface/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import {
  briefRefreshRecords,
  fieldAt,
  markedBlockText,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import {
  createChapterApplyCli,
  createChapterApplyWiki,
} from "./support/chapter-apply.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { cleanDraftRow } from "./support/weekly-log-apply.ts";

const withheldWords = "SENTINEL_WITHHELD_CARE_771";

function careTable(level: PrivacyLevel): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      "care-layer": {
        version: 1,
        about: "Care layer.",
        privacyLevel: level,
        sections: [],
        kinds: [],
        questions: [],
        cues: [{ label: "Go gently", kinds: ["care"] }],
      },
    },
  });
}

function careWiki(level: PrivacyLevel): string {
  const wiki = createChapterApplyWiki();
  writeFileSync(join(wiki, "archetypes.json"), careTable(level), "utf8");
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const before = readFileSync(notePath, "utf8");
  const after = before.replace(
    "record_id: person_ada\n",
    "record_id: person_ada\narchetypes:\n  - care-layer\n",
  );
  if (after === before) throw new Error("Expected Ada's front matter.");
  writeFileSync(notePath, after, "utf8");
  mkdirSync(join(wiki, "weekly-log"), { recursive: true });
  writeFileSync(
    join(wiki, "weekly-log", "2026.tsv"),
    `${weeklyLogHeader}\n${cleanDraftRow({
      kind: "care",
      what: withheldWords,
      level: "high",
    })}\n`,
    "utf8",
  );
  return wiki;
}

async function refreshedBrief(level: PrivacyLevel) {
  const wiki = careWiki(level);
  const cli = createChapterApplyCli({ stateHome: newStateHome() });
  const run = await runBriefRefreshInProcess(cli, wiki, [
    "--record",
    "person_ada",
  ]);
  const noteText = readFileSync(
    join(wiki, "wiki/people/ada-mercer.md"),
    "utf8",
  );
  return { run, noteText };
}

describe("brief refresh privacy", () => {
  test("a withheld high row never reaches a normal note and does reach a high note", async () => {
    const normal = await refreshedBrief("normal");
    expect(normal.run.exitCode, normal.run.envelope.message).toBe(0);
    expect(
      fieldAt(briefRefreshRecords(normal.run.envelope.result.data), [
        "records",
        0,
        "status",
      ]),
    ).toBe("written");
    expect(normal.noteText).not.toContain(withheldWords);
    expect(markedBlockText(normal.noteText, "The story so far")).toContain(
      "The story so far",
    );

    const high = await refreshedBrief("high");
    expect(high.run.exitCode, high.run.envelope.message).toBe(0);
    expect(markedBlockText(high.noteText, "The story so far")).toContain(
      `> - **Go gently:** ${withheldWords}`,
    );
  });
});
