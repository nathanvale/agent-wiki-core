import { describe, expect, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PrivacyLevel } from "../src/note-surface/rules.ts";
import {
  appliedBriefWiki,
  fieldAt,
  handEditBrief,
  handEditedPlainLine,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";

const uncitedWords = "UNCITED_OWN_WORDS_SENTINEL_6107";

function writeAdaLayer(wiki: string, level: PrivacyLevel): void {
  writeFileSync(
    join(wiki, "archetypes.json"),
    JSON.stringify({
      formatVersion: 1,
      archetypes: {
        "ada-layer": {
          version: 1,
          about: "Ada's layer.",
          privacyLevel: level,
          sections: [],
          kinds: [],
          questions: [],
        },
      },
    }),
    "utf8",
  );
}

async function rescuedFromHighNote() {
  const fixture = await appliedBriefWiki();
  const before = readFileSync(fixture.notePath, "utf8");
  const after = before.replace(
    "record_id: person_ada\n",
    "record_id: person_ada\narchetypes:\n  - ada-layer\n",
  );
  if (after === before) throw new Error("Expected Ada's front matter.");
  writeFileSync(fixture.notePath, after, "utf8");
  writeAdaLayer(fixture.wiki, "high");
  handEditBrief(fixture.notePath);
  const rescue = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
    "--record",
    "person_ada",
    "--rescue",
  ]);
  expect(rescue.exitCode, rescue.envelope.message).toBe(0);
  const locator = fieldAt(rescue.envelope.result.data, [
    "records",
    0,
    "kept",
    0,
    "locator",
  ]);
  return { fixture, locator };
}

async function capturedAt(
  rescued: Awaited<ReturnType<typeof rescuedFromHighNote>>,
  level: PrivacyLevel,
) {
  writeAdaLayer(rescued.fixture.wiki, level);
  const checkIn = await rescued.fixture.cli.inProcess([
    "weekly-log",
    "plan",
    "--wiki",
    rescued.fixture.wiki,
    "--check-in",
  ]);
  if (checkIn.kind !== "envelope") throw new Error("Expected an envelope.");
  expect(checkIn.exitCode, checkIn.envelope.message).toBe(0);
  return {
    captured: fieldAt(checkIn.envelope.result.data, ["seen", 0, "captured"]),
    envelopeText: JSON.stringify(checkIn.envelope),
  };
}

describe("weekly check-in privacy of a rescued reflection", () => {
  test("a reflection rescued from a high note is withheld at a normal check-in and shown at high", async () => {
    const rescued = await rescuedFromHighNote();

    const normal = await capturedAt(rescued, "normal");
    expect(normal.envelopeText).not.toContain(handEditedPlainLine);
    expect(normal.captured).toEqual([
      {
        localDay: fieldAt(normal.captured, [0, "localDay"]),
        source: "reflection",
        kind: "own-words",
        locator: rescued.locator,
        withheld: true,
      },
    ]);

    const high = await capturedAt(rescued, "high");
    expect(high.captured).toEqual([
      {
        localDay: fieldAt(high.captured, [0, "localDay"]),
        source: "reflection",
        kind: "own-words",
        locator: rescued.locator,
        text: handEditedPlainLine,
      },
    ]);
  });

  test("a reflection no owner-note row cites keeps its kind's rule at a normal check-in, even when a withheld care row cites it", async () => {
    const rescued = await rescuedFromHighNote();
    const localDay = fieldAt((await capturedAt(rescued, "high")).captured, [
      0,
      "localDay",
    ]);
    await pushBatchInProcess(rescued.fixture.cli, rescued.fixture.wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: `${String(localDay)}T00:00:00Z`,
        through: `${String(localDay)}T23:00:00Z`,
      },
      records: ["person_ada"],
      items: [
        {
          id: "uncited-1",
          kind: "own-words",
          record: "person_ada",
          locator: "reflection:uncited-1",
          occurred: `${String(localDay)}T22:00:00Z`,
          text: uncitedWords,
        },
      ],
    });

    appendFileSync(
      join(rescued.fixture.wiki, "weekly-log", "2026.tsv"),
      `L2\t${String(localDay)}\t2026-W20\tperson_ada\tcare\tWent gently.\t-\treflection:uncited-1\t-\t-\thigh\t-\n`,
      "utf8",
    );

    const normal = await capturedAt(rescued, "normal");
    expect(normal.envelopeText).not.toContain(handEditedPlainLine);
    expect(normal.captured).toEqual([
      {
        localDay,
        source: "reflection",
        kind: "own-words",
        locator: rescued.locator,
        withheld: true,
      },
      {
        localDay,
        source: "reflection",
        kind: "own-words",
        locator: "reflection:uncited-1",
        text: uncitedWords,
      },
    ]);
  });
});
