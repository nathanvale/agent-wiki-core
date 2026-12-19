import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurfaceFactory } from "../src/note-surface/rules.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  makeRecordIdCli,
  makeRecordIdWiki,
  noteWith,
  readDataStatus,
  readPlanEntries,
  sha256Of,
} from "./support/note-record-id.ts";

function listMarkdownFiles(dir: string, prefix = ""): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      found.push(...listMarkdownFiles(join(dir, entry.name), rel));
    } else if (entry.name.endsWith(".md")) {
      found.push(rel);
    }
  }
  return found.toSorted();
}

describe("AC-18: whole-wiki apply binding to plan fingerprint", () => {
  test("writes every entry to its afterFingerprint and refuses any change between plan and apply", async () => {
    const alpha = noteWith({ family: "area", title: "Alpha" });
    const beta = noteWith({ family: "project", title: "Beta" });
    const wiki = makeRecordIdWiki({
      "wiki/areas/alpha.md": alpha,
      "wiki/projects/beta.md": beta,
    });
    const cli = makeRecordIdCli();

    const planned = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    expect(planned.exitCode, planned.envelope.message).toBe(0);
    const plan = readPlanEntries(planned.envelope.result.data);
    expect(plan.entries.length).toBe(2);

    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--plan-fingerprint",
      plan.planFingerprint,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    for (const entry of plan.entries) {
      expect(sha256Of(readFileSync(join(wiki, entry.note))), entry.note).toBe(
        entry.afterFingerprint,
      );
    }

    const perturbations: readonly {
      readonly label: string;
      readonly mutate: (root: string) => void;
      readonly expectedText: string;
    }[] = [
      {
        label: "holder planted",
        mutate: (root) =>
          writeFileSync(
            join(root, "wiki/areas/planted.md"),
            noteWith({
              family: "area",
              title: "Planted",
              recordId: "area_alpha",
            }),
            "utf8",
          ),
        expectedText: "record-id-held",
      },
      {
        label: "one note bytes changed",
        mutate: (root) =>
          writeFileSync(
            join(root, "wiki/areas/alpha.md"),
            `${alpha}- Edited.\n`,
            "utf8",
          ),
        expectedText: "wiki/areas/alpha.md (area_alpha)",
      },
      {
        label: "note moved into nested folder",
        mutate: (root) => {
          mkdirSync(join(root, "wiki/areas/nested"), { recursive: true });
          renameSync(
            join(root, "wiki/areas/alpha.md"),
            join(root, "wiki/areas/nested/alpha.md"),
          );
        },
        expectedText: "wiki/projects/beta.md (project_beta)",
      },
      {
        label: "new target added",
        mutate: (root) =>
          writeFileSync(
            join(root, "wiki/projects/gamma.md"),
            noteWith({ family: "project", title: "Gamma" }),
            "utf8",
          ),
        expectedText: "wiki/projects/gamma.md (project_gamma)",
      },
    ];

    for (const item of perturbations) {
      const freshWiki = makeRecordIdWiki({
        "wiki/areas/alpha.md": alpha,
        "wiki/projects/beta.md": beta,
      });
      const freshCli = makeRecordIdCli();
      const firstPlan = await freshCli.inProcess([
        "note",
        "record-id",
        "plan",
        "--wiki",
        freshWiki,
      ]);
      expect(firstPlan.kind, item.label).toBe("envelope");
      if (firstPlan.kind !== "envelope") continue;
      const fp = readPlanEntries(
        firstPlan.envelope.result.data,
      ).planFingerprint;

      item.mutate(freshWiki);
      const betaBefore = readFileSync(
        join(freshWiki, "wiki/projects/beta.md"),
        "utf8",
      );

      const res = await freshCli.inProcess([
        "note",
        "record-id",
        "apply",
        "--wiki",
        freshWiki,
        "--plan-fingerprint",
        fp,
      ]);
      expect(res.kind, item.label).toBe("envelope");
      if (res.kind !== "envelope") continue;
      expect(res.exitCode, `${item.label}: ${res.envelope.message}`).toBe(3);
      expect(res.envelope.message, item.label).toContain(
        "record-id-plan-changed",
      );
      expect(res.envelope.message, item.label).toContain(item.expectedText);
      expect(
        readFileSync(join(freshWiki, "wiki/projects/beta.md"), "utf8"),
        item.label,
      ).toBe(betaBefore);
    }
  });
});

describe("AC-19: kill seam partway through whole-wiki apply", () => {
  test("kill after entry 2 of 4 leaves 1..2 applied, 3..4 unchanged, no stray .md, and rerun completes 3..4", async () => {
    const notes = {
      "wiki/areas/a-one.md": noteWith({ family: "area", title: "One" }),
      "wiki/areas/b-two.md": noteWith({ family: "area", title: "Two" }),
      "wiki/projects/c-three.md": noteWith({
        family: "project",
        title: "Three",
      }),
      "wiki/projects/d-four.md": noteWith({ family: "project", title: "Four" }),
    };
    const wiki = makeRecordIdWiki(notes);
    const stateHome = newStateHome();

    const planCli = makeRecordIdCli({ stateHome });
    const initialPlanRes = await planCli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(initialPlanRes.kind).toBe("envelope");
    if (initialPlanRes.kind !== "envelope") return;
    expect(initialPlanRes.exitCode, initialPlanRes.envelope.message).toBe(0);
    const initialPlan = readPlanEntries(initialPlanRes.envelope.result.data);
    expect(initialPlan.entries.length).toBe(4);

    let renameCount = 0;
    const killCli = makeRecordIdCli({
      stateHome,
      fileSeam: {
        rename(from, to) {
          renameCount += 1;
          if (renameCount === 3) {
            unlinkSync(from);
            throw new Error("Simulated kill before entry 3 rename.");
          }
          renameSync(from, to);
        },
      },
    });

    const killed = await killCli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--plan-fingerprint",
      initialPlan.planFingerprint,
    ]);
    expect(killed.kind).toBe("envelope");
    if (killed.kind !== "envelope") return;
    expect(killed.exitCode, killed.envelope.message).not.toBe(0);

    const [firstEntry, secondEntry] = initialPlan.entries;
    expect(firstEntry).toBeDefined();
    expect(secondEntry).toBeDefined();
    if (firstEntry === undefined || secondEntry === undefined) return;
    expect(sha256Of(readFileSync(join(wiki, "wiki/areas/a-one.md")))).toBe(
      firstEntry.afterFingerprint,
    );
    expect(sha256Of(readFileSync(join(wiki, "wiki/areas/b-two.md")))).toBe(
      secondEntry.afterFingerprint,
    );
    expect(readFileSync(join(wiki, "wiki/projects/c-three.md"), "utf8")).toBe(
      notes["wiki/projects/c-three.md"],
    );
    expect(readFileSync(join(wiki, "wiki/projects/d-four.md"), "utf8")).toBe(
      notes["wiki/projects/d-four.md"],
    );
    expect(listMarkdownFiles(join(wiki, "wiki"))).toEqual([
      "areas/a-one.md",
      "areas/b-two.md",
      "projects/c-three.md",
      "projects/d-four.md",
    ]);

    const recoveryCli = makeRecordIdCli({ stateHome });
    const rerunPlanRes = await recoveryCli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(rerunPlanRes.kind).toBe("envelope");
    if (rerunPlanRes.kind !== "envelope") return;
    expect(rerunPlanRes.exitCode, rerunPlanRes.envelope.message).toBe(0);
    const rerunPlan = readPlanEntries(rerunPlanRes.envelope.result.data);
    expect(
      rerunPlan.entries.map((entry) => ({
        note: entry.note,
        recordId: entry.recordId,
      })),
    ).toEqual([
      { note: "wiki/projects/c-three.md", recordId: "project_three" },
      { note: "wiki/projects/d-four.md", recordId: "project_four" },
    ]);

    const completed = await recoveryCli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--plan-fingerprint",
      rerunPlan.planFingerprint,
    ]);
    expect(completed.kind).toBe("envelope");
    if (completed.kind !== "envelope") return;
    expect(completed.exitCode, completed.envelope.message).toBe(0);

    const finalPlan = await recoveryCli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(finalPlan.kind).toBe("envelope");
    if (finalPlan.kind !== "envelope") return;
    expect(readDataStatus(finalPlan.envelope.result.data)).toBe("complete");
  });
});

describe("AC-21: whole-wiki apply stops at the first refused entry", () => {
  test("holder planted after re-plan for entry 2 leaves entry 1 applied, 2..3 unchanged, refuses naming entry 1 and entry 2", async () => {
    const notes = {
      "wiki/areas/a-one.md": noteWith({ family: "area", title: "One" }),
      "wiki/areas/b-two.md": noteWith({ family: "area", title: "Two" }),
      "wiki/areas/c-three.md": noteWith({ family: "area", title: "Three" }),
    };
    const wiki = makeRecordIdWiki(notes);
    const stateHome = newStateHome();

    const baseCli = makeRecordIdCli({ stateHome });
    const planRes = await baseCli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(planRes.kind).toBe("envelope");
    if (planRes.kind !== "envelope") return;
    const plan = readPlanEntries(planRes.envelope.result.data);
    expect(plan.entries.length).toBe(3);

    let listCalls = 0;
    const plantedHolderPath = join(wiki, "wiki/free/planted-holder.md");
    const plantingSurface: NoteSurfaceFactory = (mountInput) => {
      const inner = obsidianNoteSurface(mountInput);
      return {
        ...inner,
        list(listOptions) {
          listCalls += 1;
          if (listCalls === 3) {
            mkdirSync(join(wiki, "wiki/free"), { recursive: true });
            writeFileSync(
              plantedHolderPath,
              '---\ntitle: "Planted"\nrecord_id: area_two\n---\n',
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
    expect(res.envelope.result.causeCode).toBe("DOMAIN_NOTE_EDIT_UNCONFIRMED");
    expect(res.envelope.message).toContain("refused");
    expect(res.envelope.message).toContain("wiki/areas/b-two.md");
    expect(res.envelope.message).toContain("record-id-held");
    expect(res.envelope.message).toContain("wiki/free/planted-holder.md");
    expect(res.envelope.message).toContain("wiki/areas/a-one.md");

    const [firstPlanEntry] = plan.entries;
    expect(firstPlanEntry).toBeDefined();
    if (firstPlanEntry === undefined) return;
    expect(sha256Of(readFileSync(join(wiki, "wiki/areas/a-one.md")))).toBe(
      firstPlanEntry.afterFingerprint,
    );
    expect(readFileSync(join(wiki, "wiki/areas/b-two.md"), "utf8")).toBe(
      notes["wiki/areas/b-two.md"],
    );
    expect(readFileSync(join(wiki, "wiki/areas/c-three.md"), "utf8")).toBe(
      notes["wiki/areas/c-three.md"],
    );

    const rerunRefused = await baseCli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(rerunRefused.kind).toBe("envelope");
    if (rerunRefused.kind !== "envelope") return;
    expect(rerunRefused.exitCode, rerunRefused.envelope.message).toBe(3);
    expect(rerunRefused.envelope.message).toContain(
      "wiki/free/planted-holder.md",
    );

    unlinkSync(plantedHolderPath);
    const rerunPlanned = await baseCli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(rerunPlanned.kind).toBe("envelope");
    if (rerunPlanned.kind !== "envelope") return;
    expect(rerunPlanned.exitCode, rerunPlanned.envelope.message).toBe(0);
    expect(
      readPlanEntries(rerunPlanned.envelope.result.data).entries.map(
        (item) => item.note,
      ),
    ).toEqual(["wiki/areas/b-two.md", "wiki/areas/c-three.md"]);
  });
});
