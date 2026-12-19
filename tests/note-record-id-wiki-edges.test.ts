import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkRecordId, recordIdFromTitle } from "agent-wiki-core/note-name";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurfaceFactory } from "../src/note-surface/rules.ts";
import { planRecordIds } from "../src/note/record-id/plan.ts";
import { captureProcess, exitCodeOf } from "./support/fixture-process.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readRecord } from "./support/json.ts";
import {
  exampleAreaNoteWithRecordId,
  makeRecordIdCli,
  makeRecordIdWiki,
  noteWith,
  readDataStatus,
  readPlanEntries,
  readUnfinishedOperationIds,
  sha256Of,
} from "./support/note-record-id.ts";

const cliEntry = resolve(import.meta.dir, "../src/cli.ts");

function runRealCli(args: readonly string[], stateHome: string) {
  const run = captureProcess({
    command: [process.execPath, "--no-env-file", cliEntry, ...args],
    label: `agent-wiki-core ${args.slice(0, 3).join(" ")}`,
    env: {
      ...process.env,
      XDG_STATE_HOME: stateHome,
    },
  });
  return {
    exitCode: exitCodeOf(run, "note record-id real CLI"),
    stdout: run.stdout,
    stderr: run.stderr,
  };
}

describe("C16, C17, C18: whole-wiki edge cases", () => {
  test("C16: after whole-wiki apply, line removal without marker re-lists and with marker refuses record-id-lost", async () => {
    const plain = noteWith({ family: "area", title: "Plain" });
    const marked = noteWith({ family: "project", title: "Marked" });
    const wiki = makeRecordIdWiki({
      "wiki/areas/plain.md": plain,
      "wiki/projects/marked.md": marked,
    });
    const cli = makeRecordIdCli();

    const planRes = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(planRes.kind).toBe("envelope");
    if (planRes.kind !== "envelope") return;
    const plan = readPlanEntries(planRes.envelope.result.data);

    const applyRes = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--plan-fingerprint",
      plan.planFingerprint,
    ]);
    expect(applyRes.kind).toBe("envelope");
    if (applyRes.kind !== "envelope") return;
    expect(applyRes.exitCode, applyRes.envelope.message).toBe(0);

    for (const entry of plan.entries) {
      expect(sha256Of(readFileSync(join(wiki, entry.note))), entry.note).toBe(
        entry.afterFingerprint,
      );
    }

    const completeRes = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(completeRes.kind).toBe("envelope");
    if (completeRes.kind !== "envelope") return;
    expect(readDataStatus(completeRes.envelope.result.data)).toBe("complete");

    writeFileSync(join(wiki, "wiki/areas/plain.md"), plain, "utf8");
    const relisted = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(relisted.kind).toBe("envelope");
    if (relisted.kind !== "envelope") return;
    expect(relisted.exitCode, relisted.envelope.message).toBe(0);
    expect(
      readPlanEntries(relisted.envelope.result.data).entries.map((entry) => ({
        note: entry.note,
        recordId: entry.recordId,
      })),
    ).toEqual([{ note: "wiki/areas/plain.md", recordId: "area_plain" }]);

    writeFileSync(
      join(wiki, "wiki/projects/marked.md"),
      noteWith({
        family: "project",
        title: "Marked",
        extraBody:
          "<!-- BEGIN:agent-wiki-core-block Brief -->\nWritten by route.\n<!-- END:agent-wiki-core-block Brief -->",
      }),
      "utf8",
    );
    const lost = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(lost.kind).toBe("envelope");
    if (lost.kind !== "envelope") return;
    expect(lost.exitCode, lost.envelope.message).toBe(3);
    expect(lost.envelope.message).toContain(
      "wiki/projects/marked.md [record-id-lost]:",
    );
  });

  test("C17: malformed record_id in a family folder refuses and never reports complete", async () => {
    const wiki = makeRecordIdWiki({
      "wiki/areas/good.md": exampleAreaNoteWithRecordId,
      "wiki/areas/malformed.md": noteWith({
        family: "area",
        title: "Malformed",
        recordId: "Bad-ID!",
      }),
    });
    const cli = makeRecordIdCli();

    const res = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(res.kind).toBe("envelope");
    if (res.kind !== "envelope") return;
    expect(res.exitCode, res.envelope.message).toBe(3);
    expect(res.envelope.message).toContain(
      "wiki/areas/malformed.md [record-id-not-assignable]:",
    );
    expect(res.envelope.message).toContain("malformed record_id");
  });

  test("AC-09 + C18: lists multiple refusals including unrelated drift refusal at once", async () => {
    const wiki = makeRecordIdWiki({
      "wiki/areas/a-drifted.md": noteWith({
        family: "area",
        title: "Drifted",
      }).replace("status: active\n", ""),
      "wiki/areas/b-blank.md": noteWith({
        family: "area",
        title: "Blank",
        recordId: "",
      }),
      "wiki/areas/c-good.md": noteWith({ family: "area", title: "Good" }),
    });
    const cli = makeRecordIdCli();

    const res = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(res.kind).toBe("envelope");
    if (res.kind !== "envelope") return;
    expect(res.exitCode, res.envelope.message).toBe(3);
    expect(res.envelope.message).toContain(
      "wiki/areas/a-drifted.md [record-id-not-assignable]:",
    );
    expect(res.envelope.message).toContain("record_id was not the cause");
    expect(res.envelope.message).toContain("status");
    expect(res.envelope.message).toContain(
      "wiki/areas/b-blank.md [record-id-not-assignable]:",
    );
    expect(res.envelope.message).toContain("blank record_id");
  });
});

function buildSeededWiki(seed: number): {
  readonly wiki: string;
  readonly sortedExpected: readonly {
    readonly note: string;
    readonly recordId: string;
    readonly afterContent: string;
  }[];
} {
  const notes: Record<string, string> = {};
  const expectedTargets: {
    readonly note: string;
    readonly recordId: string;
    readonly afterContent: string;
  }[] = [];

  for (let index = 2 + seed; index >= 1; index -= 1) {
    const family: "area" | "project" =
      (index + seed) % 2 === 0 ? "area" : "project";
    const folder = family === "area" ? "wiki/areas" : "wiki/projects";
    const title = `Item ${String(seed)} ${String(index)}`;
    const derived = recordIdFromTitle({ family, title });
    if (!derived.ok) {
      throw new Error(`Expected valid derived ID for ${title}`);
    }
    const path = `${folder}/note-${String(index)}.md`;
    notes[path] = noteWith({ family, title });
    expectedTargets.push({
      note: path,
      recordId: derived.recordId,
      afterContent: noteWith({ family, title, recordId: derived.recordId }),
    });
  }

  notes["wiki/areas/held.md"] = noteWith({
    family: "area",
    title: `Held ${String(seed)}`,
    recordId: `area_held_${String(seed)}`,
  });
  notes["wiki/inbox/unfiled.md"] = "# Unfiled\n";
  notes["wiki/areas/nested/skip.md"] = noteWith({
    family: "area",
    title: `Nested ${String(seed)}`,
  });

  const sortedExpected = expectedTargets.toSorted((left, right) =>
    left.note < right.note ? -1 : left.note > right.note ? 1 : 0,
  );
  return { wiki: makeRecordIdWiki(notes), sortedExpected };
}

async function verifySeededWiki(seed: number): Promise<void> {
  const { wiki, sortedExpected } = buildSeededWiki(seed);
  const outcome1 = await planRecordIds({
    wikiRoot: wiki,
    noteSurface: obsidianNoteSurface,
    signal: new AbortController().signal,
  });
  const outcome2 = await planRecordIds({
    wikiRoot: wiki,
    noteSurface: obsidianNoteSurface,
    signal: new AbortController().signal,
  });
  expect(outcome1.kind, `seed ${String(seed)}`).toBe("planned");
  expect(outcome2.kind, `seed ${String(seed)}`).toBe("planned");
  if (outcome1.kind !== "planned" || outcome2.kind !== "planned") return;
  expect(outcome1.planFingerprint).toBe(outcome2.planFingerprint);
  expect(outcome1.entries.map((item) => item.note)).toEqual(
    sortedExpected.map((item) => item.note),
  );
  expect(new Set(outcome1.entries.map((item) => item.recordId)).size).toBe(
    sortedExpected.length,
  );

  const cli = makeRecordIdCli();
  const applied = await cli.inProcess([
    "note",
    "record-id",
    "apply",
    "--wiki",
    wiki,
    "--plan-fingerprint",
    outcome1.planFingerprint,
  ]);
  expect(applied.kind, `seed ${String(seed)} apply`).toBe("envelope");
  if (applied.kind !== "envelope") return;
  expect(applied.exitCode, applied.envelope.message).toBe(0);

  for (const expected of sortedExpected) {
    expect(readFileSync(join(wiki, expected.note), "utf8")).toBe(
      expected.afterContent,
    );
    const checked = await checkRecordId({
      wikiRoot: wiki,
      recordId: expected.recordId,
      noteSurface: obsidianNoteSurface,
      signal: new AbortController().signal,
    });
    expect(checked.kind, expected.recordId).toBe("held");
  }

  const rerun = await planRecordIds({
    wikiRoot: wiki,
    noteSurface: obsidianNoteSurface,
    signal: new AbortController().signal,
  });
  expect(rerun.kind, `seed ${String(seed)} rerun`).toBe("complete");
}

describe("Property-style class test and real-process CLI seam", () => {
  test("across generated multi-family wikis, entries are path-ordered, unique, deterministic, and apply cleanly", async () => {
    for (const seed of [1, 2, 3, 4] as const) {
      await verifySeededWiki(seed);
    }
  });

  test("real child process runs whole-wiki plan and apply without --note", () => {
    const wiki = makeRecordIdWiki({
      "wiki/areas/alpha.md": noteWith({ family: "area", title: "Alpha" }),
      "wiki/projects/beta.md": noteWith({ family: "project", title: "Beta" }),
    });
    const stateHome = newStateHome();

    const planned = runRealCli(
      ["note", "record-id", "plan", "--wiki", wiki, "--json"],
      stateHome,
    );
    expect(planned.exitCode, planned.stderr).toBe(0);
    const planEnvelope = readRecord(JSON.parse(planned.stdout), "plan");
    const planResult = readRecord(planEnvelope["result"], "plan.result");
    const planData = readPlanEntries(planResult["data"]);
    expect(planData.entries.map((entry) => entry.recordId)).toEqual([
      "area_alpha",
      "project_beta",
    ]);

    const applied = runRealCli(
      [
        "note",
        "record-id",
        "apply",
        "--wiki",
        wiki,
        "--plan-fingerprint",
        planData.planFingerprint,
        "--json",
      ],
      stateHome,
    );
    expect(applied.exitCode, applied.stderr).toBe(0);
    expect(readFileSync(join(wiki, "wiki/areas/alpha.md"), "utf8")).toBe(
      noteWith({ family: "area", title: "Alpha", recordId: "area_alpha" }),
    );
    expect(readFileSync(join(wiki, "wiki/projects/beta.md"), "utf8")).toBe(
      noteWith({ family: "project", title: "Beta", recordId: "project_beta" }),
    );

    const complete = runRealCli(
      ["note", "record-id", "plan", "--wiki", wiki, "--json"],
      stateHome,
    );
    expect(complete.exitCode, complete.stderr).toBe(0);
    const completeEnvelope = readRecord(
      JSON.parse(complete.stdout),
      "complete",
    );
    const completeResult = readRecord(
      completeEnvelope["result"],
      "complete.result",
    );
    expect(readDataStatus(completeResult["data"])).toBe("complete");
  });

  test("AC-21: refusal at entry 1 keeps outcome refused, unchanged state, and zero unresolved operations", async () => {
    const oneBytes = noteWith({ family: "area", title: "One" });
    const twoBytes = noteWith({ family: "area", title: "Two" });
    const wiki = makeRecordIdWiki({
      "wiki/areas/a-one.md": oneBytes,
      "wiki/areas/b-two.md": twoBytes,
    });
    const stateHome = newStateHome();
    const baseCli = makeRecordIdCli({ stateHome });
    const planned = await baseCli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    const plan = readPlanEntries(planned.envelope.result.data);

    let listCalls = 0;
    const plantingSurface: NoteSurfaceFactory = (mountInput) => {
      const inner = obsidianNoteSurface(mountInput);
      return {
        ...inner,
        list(listOptions) {
          listCalls += 1;
          if (listCalls === 2) {
            mkdirSync(join(wiki, "wiki/free"), { recursive: true });
            writeFileSync(
              join(wiki, "wiki/free/planted-first.md"),
              '---\ntitle: "Planted First"\nrecord_id: area_one\n---\n',
              "utf8",
            );
          }
          return inner.list(listOptions);
        },
      };
    };

    const applyCli = makeRecordIdCli({
      stateHome,
      noteSurface: plantingSurface,
    });
    const res = await applyCli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--plan-fingerprint",
      plan.planFingerprint,
    ]);
    expect(res.kind).toBe("envelope");
    if (res.kind !== "envelope") return;
    expect(res.exitCode, res.envelope.message).toBe(3);
    expect(res.envelope.result.outcome).toBe("refused");
    expect(res.envelope.result.transactionState).toBe("unchanged");
    expect(res.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(res.envelope.message).toContain("wiki/areas/a-one.md");
    expect(res.envelope.message).toContain("record-id-held");
    expect(await readUnfinishedOperationIds(baseCli)).toEqual([]);
    expect(readFileSync(join(wiki, "wiki/areas/a-one.md"), "utf8")).toBe(
      oneBytes,
    );
    expect(readFileSync(join(wiki, "wiki/areas/b-two.md"), "utf8")).toBe(
      twoBytes,
    );
  });
});
