import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  memoryNoteSurface,
  noteSurfaceConformance,
} from "agent-wiki-core/note-surface-kit";
import { collectFilesRecursively } from "./support/files.ts";
import {
  baseMemorySurfaceSeed,
  conformanceSubjectFor,
} from "./support/note-surface.ts";
import { root } from "./support/wiki.ts";

describe("spec X check 2: in-memory surface, conformance kit and import boundary", () => {
  test("in-memory surface parses block keys before the first middle dot and normalizes plain forms", async () => {
    const surface = memoryNoteSurface({
      records: [
        {
          recordId: "rec-1",
          family: "people",
          sections: {
            Relationship: [
              "### 2027-03 March · The third anniversary · extra\r",
              "\r",
              "\r",
              "First paragraph.\r",
              "\r",
              "Second paragraph.\r",
              "\r",
              "### Plain heading   ",
              "",
              "One line.",
              "",
            ].join("\n"),
          },
        },
      ],
    });

    const outcome = await surface.read("rec-1", "Relationship");
    expect(outcome.kind).toBe("read");
    if (outcome.kind !== "read") return;
    expect(outcome.note.findings).toEqual([]);
    expect(outcome.note.blocks.map((block) => block.key)).toEqual([
      "2027-03 March",
      "Plain heading",
    ]);
    expect(outcome.note.blocks.map((block) => block.plain)).toEqual([
      "### 2027-03 March · The third anniversary · extra\nFirst paragraph.\n\nSecond paragraph.",
      "### Plain heading\nOne line.",
    ]);
  });

  test("in-memory surface reports duplicate-block for a repeated key and plain: null with a finding for an unreadable block", async () => {
    const surface = memoryNoteSurface({
      records: [
        {
          recordId: "rec-1",
          family: "people",
          sections: {
            Relationship: [
              {
                plain: "### 2027-03 March · First title\nBody one.",
              },
              {
                plain: "### 2027-03 March · Second title\nBody two.",
              },
              {
                key: "2027-04 April",
                plain: null,
              },
              {
                plain: "### 2027-05 May\nStill read.",
              },
            ],
          },
        },
      ],
    });

    const outcome = await surface.read("rec-1", "Relationship");
    expect(outcome.kind).toBe("read");
    if (outcome.kind !== "read") return;
    expect(outcome.note.blocks.map((block) => block.key)).toEqual([
      "2027-03 March",
      "2027-03 March",
      "2027-04 April",
      "2027-05 May",
    ]);
    expect(outcome.note.blocks[2]?.plain).toBeNull();
    expect(outcome.note.blocks[3]?.plain).toBe("### 2027-05 May\nStill read.");
    expect(
      outcome.note.findings.some(
        (finding) =>
          finding.kind === "duplicate-block" &&
          finding.block === "2027-03 March",
      ),
    ).toBe(true);
    expect(
      outcome.note.findings.some(
        (finding) =>
          finding.kind === "unsupported-content" &&
          finding.block === "2027-04 April",
      ),
    ).toBe(true);
  });

  test("in-memory surface takes a settable profile and lets a test edit a block as a person would", async () => {
    const surface = memoryNoteSurface(
      baseMemorySurfaceSeed({
        profile: {
          publication: "recoverable-steps",
          highestLevel: "normal",
        },
      }),
    );
    expect(surface.profile.publication).toBe("recoverable-steps");
    expect(surface.profile.highestLevel).toBe("normal");

    surface.setProfile({ highestLevel: "high" });
    expect(surface.profile.highestLevel).toBe("high");

    const before = await surface.read("rec-jordan", "Relationship");
    expect(before.kind).toBe("read");
    if (before.kind !== "read") return;

    surface.editBlock("rec-jordan", "Relationship", "2027-02 February", {
      plain: "### 2027-02 February\nEdited by hand.",
    });

    const after = await surface.read("rec-jordan", "Relationship");
    expect(after.kind).toBe("read");
    if (after.kind !== "read") return;
    expect(after.note.blocks[1]?.plain).toBe(
      "### 2027-02 February\nEdited by hand.",
    );
  });

  test("in-memory surface copies handles on read so a hand rename before prepare reaches preflight conflict instead of invalid-edit", async () => {
    const surface = memoryNoteSurface(baseMemorySurfaceSeed());
    const before = await surface.read("rec-jordan", "Relationship");
    expect(before.kind).toBe("read");
    if (before.kind !== "read") return;
    const kept = before.note.blocks[0];
    expect(kept).toBeDefined();
    if (kept === undefined) return;

    surface.editBlock("rec-jordan", "Relationship", kept.key, {
      key: `${kept.key} Renamed`,
      plain: `### ${kept.key} Renamed\nRenamed by hand after read.`,
    });

    const prepared = surface.prepare({
      base: before.note,
      edit: [{ kind: "keep", block: kept }],
      headerFields: [],
      privacy: "normal",
      intentKey: "stale-keep-after-rename",
      commandIdentity: "test.write",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;

    const preflight = await surface.preflight(prepared.prepared);
    expect(preflight.kind).toBe("refused");
    if (preflight.kind !== "refused") return;
    expect(preflight.fault.kind).toBe("conflict");
  });

  test("conformance kit reports zero findings for the in-memory surface under atomic-file and recoverable-steps profiles", async () => {
    const atomicFindings = await noteSurfaceConformance(
      conformanceSubjectFor(
        { profile: { publication: "atomic-file" } },
        undefined,
        (fixture) => ({ ...fixture, checkBooleanAndNumberScalars: true }),
      ),
    );
    expect(atomicFindings).toEqual([]);

    const stepFindings = await noteSurfaceConformance(
      conformanceSubjectFor(
        { profile: { publication: "recoverable-steps" } },
        undefined,
        (fixture) => ({ ...fixture, checkBooleanAndNumberScalars: true }),
      ),
    );
    expect(stepFindings).toEqual([]);
  });

  test("recoverable-steps in-memory surface lists after-header in faultPoints and resumes cleanly after stopping there", async () => {
    const surface = memoryNoteSurface(
      baseMemorySurfaceSeed({ profile: { publication: "recoverable-steps" } }),
    );
    expect(surface.faultPoints()).toContain("after-header");
    const base = await surface.read("rec-jordan", "Relationship");
    expect(base.kind).toBe("read");
    if (base.kind !== "read") return;
    const prepared = surface.prepare({
      base: base.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "2027-03 March",
            plain: "### 2027-03 March\nHeader write test.",
            appearance: { kind: "draft" },
          },
        },
      ],
      headerFields: [{ name: "status", value: "updated" }],
      privacy: "normal",
      intentKey: "after-header-fault-resume",
      commandIdentity: "test.write",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;
    let savedStepState: string | null = null;
    surface.failNextPublishAt("after-header");
    const first = await surface.publish(prepared.prepared, {
      operationId: "op-after-header-1",
      commandIdentity: "test.write",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: (stepState) => {
        savedStepState = stepState;
        return Promise.resolve();
      },
    });
    expect(first.kind).toBe("unconfirmed");
    expect(savedStepState).not.toBeNull();

    const resumed = await surface.publish(prepared.prepared, {
      operationId: "op-after-header-2",
      commandIdentity: "test.write",
      signal: new AbortController().signal,
      resume: savedStepState,
      checkpoint: (stepState) => {
        savedStepState = stepState;
        return Promise.resolve();
      },
    });
    expect(resumed.kind).toBe("written");
    if (resumed.kind !== "written") return;
    expect(resumed.after.context.headerFields["status"]).toBe("updated");
  });

  test("import scan finds no import of the item-store module in the surface or the kit", () => {
    const folders = [
      join(root, "src/note-surface"),
      join(root, "src/note-surface-kit"),
    ];
    const files: string[] = [];
    for (const folder of folders) {
      expect(existsSync(folder)).toBe(true);
      files.push(
        ...collectFilesRecursively(folder)
          .filter((file) => file.endsWith(".ts"))
          .map((file) => join(folder, file)),
      );
    }
    expect(files.length).toBeGreaterThan(0);

    const itemStoreImportPattern =
      /(?:from\s+["'][^"']*item-store[^"']*["']|import\s*\(\s*["'][^"']*item-store[^"']*["']\s*\)|require\s*\(\s*["'][^"']*item-store[^"']*["']\s*\))/;
    const offendingFiles: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (itemStoreImportPattern.test(source)) {
        offendingFiles.push(file);
      }
    }
    expect(offendingFiles).toEqual([]);
  });
});
