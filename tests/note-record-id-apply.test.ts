import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurfaceFactory } from "../src/note-surface/rules.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  exampleAreaNote,
  exampleAreaNoteWithRecordId,
  makeRecordIdCli,
  makeRecordIdWiki,
  readDataStatus,
  readPlanFingerprint as planFingerprintFrom,
} from "./support/note-record-id.ts";

describe("AC-20: apply follows its re-plan and requires the owner", () => {
  test("complete reports complete for any valid fingerprint; refused re-plan refuses record-id-plan-changed carrying refusals; unattended refuses owner-required", async () => {
    const wikiComplete = makeRecordIdWiki({
      "wiki/areas/example.md": exampleAreaNoteWithRecordId,
    });
    let renameCalls = 0;
    const cli = makeRecordIdCli({
      fileSeam: {
        rename(from, to) {
          renameCalls += 1;
          renameSync(from, to);
        },
      },
    });
    const completeApply = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wikiComplete,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      "a".repeat(64),
    ]);
    expect(completeApply.kind).toBe("envelope");
    if (completeApply.kind !== "envelope") return;
    expect(completeApply.exitCode, completeApply.envelope.message).toBe(0);
    expect(readDataStatus(completeApply.envelope.result.data)).toBe("complete");
    expect(renameCalls).toBe(0);

    const wikiRefused = makeRecordIdWiki({
      "wiki/areas/example.md": exampleAreaNote.replace(
        "status: active",
        "record_id:\nstatus: active",
      ),
    });
    const refusedApply = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wikiRefused,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      "b".repeat(64),
    ]);
    expect(refusedApply.kind).toBe("envelope");
    if (refusedApply.kind !== "envelope") return;
    expect(refusedApply.exitCode, refusedApply.envelope.message).toBe(3);
    expect(refusedApply.envelope.message).toContain("record-id-plan-changed");
    expect(refusedApply.envelope.message).toContain("wiki/areas/example.md");
    expect(refusedApply.envelope.message).toContain("record-id-not-assignable");
    expect(refusedApply.envelope.message).toContain("blank record_id");
    expect(renameCalls).toBe(0);

    const wikiUnattended = makeRecordIdWiki();
    const unattendedApply = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wikiUnattended,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      "c".repeat(64),
      "--unattended",
    ]);
    expect(unattendedApply.kind).toBe("envelope");
    if (unattendedApply.kind !== "envelope") return;
    expect(unattendedApply.exitCode, unattendedApply.envelope.message).toBe(3);
    expect(unattendedApply.envelope.result.causeCode).toBe(
      "DOMAIN_OWNER_REQUIRED",
    );
  });
});

describe("C7, C12, C13: non-string title, unrelated required field drift, and moved target", () => {
  test("C7: non-string header title (2024, true, ~, list) with heading present refuses record-id-not-assignable naming title", async () => {
    const cli = makeRecordIdCli();
    for (const rawTitle of [
      "title: 2024",
      "title: true",
      "title: ~",
      "title: [Alpha, Beta]",
    ] as const) {
      const note = exampleAreaNote
        .replace('title: "Example"', rawTitle)
        .replace("## Overview", "# Fallback Heading\n\n## Overview");
      const wiki = makeRecordIdWiki({ "wiki/areas/example.md": note });
      const res = await cli.inProcess([
        "note",
        "record-id",
        "plan",
        "--wiki",
        wiki,
        "--note",
        "wiki/areas/example.md",
      ]);
      expect(res.kind, rawTitle).toBe("envelope");
      if (res.kind !== "envelope") continue;
      expect(res.exitCode, `${rawTitle}: ${res.envelope.message}`).toBe(3);
      expect(res.envelope.message, rawTitle).toContain(
        "record-id-not-assignable",
      );
      expect(res.envelope.message, rawTitle).toContain("title");
    }
  });

  test("C12: target missing an unrelated required family field refuses record-id-not-assignable naming the field and saying record_id was not the cause", async () => {
    const cli = makeRecordIdCli();
    const drifted = exampleAreaNote.replace("status: active\n", "");
    const wiki = makeRecordIdWiki({ "wiki/areas/example.md": drifted });
    const res = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(res.kind).toBe("envelope");
    if (res.kind !== "envelope") return;
    expect(res.exitCode, res.envelope.message).toBe(3);
    expect(res.envelope.message).toContain("record-id-not-assignable");
    expect(res.envelope.message).toContain("status");
    expect(res.envelope.message).toContain("record_id was not the cause");
  });

  test("C13: note renamed or moved into a nested folder between plan and apply refuses record-id-plan-changed and writes nothing at either path", async () => {
    const cli = makeRecordIdCli();
    const wikiRenamed = makeRecordIdWiki();
    const plan1 = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wikiRenamed,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(plan1.kind).toBe("envelope");
    if (plan1.kind !== "envelope") return;
    const fp1 = planFingerprintFrom(plan1.envelope.result.data);
    renameSync(
      join(wikiRenamed, "wiki/areas/example.md"),
      join(wikiRenamed, "wiki/areas/renamed.md"),
    );
    const apply1 = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wikiRenamed,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      fp1,
    ]);
    expect(apply1.kind).toBe("envelope");
    if (apply1.kind !== "envelope") return;
    expect(apply1.exitCode, apply1.envelope.message).toBe(3);
    expect(apply1.envelope.message).toContain("record-id-plan-changed");
    expect(
      readFileSync(join(wikiRenamed, "wiki/areas/renamed.md"), "utf8"),
    ).toBe(exampleAreaNote);

    const wikiNested = makeRecordIdWiki();
    const plan2 = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wikiNested,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(plan2.kind).toBe("envelope");
    if (plan2.kind !== "envelope") return;
    const fp2 = planFingerprintFrom(plan2.envelope.result.data);
    mkdirSync(join(wikiNested, "wiki/areas/sub"), { recursive: true });
    renameSync(
      join(wikiNested, "wiki/areas/example.md"),
      join(wikiNested, "wiki/areas/sub/example.md"),
    );
    const apply2 = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wikiNested,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      fp2,
    ]);
    expect(apply2.kind).toBe("envelope");
    if (apply2.kind !== "envelope") return;
    expect(apply2.exitCode, apply2.envelope.message).toBe(3);
    expect(apply2.envelope.message).toContain("record-id-plan-changed");
    expect(
      readFileSync(join(wikiNested, "wiki/areas/sub/example.md"), "utf8"),
    ).toBe(exampleAreaNote);
  });
});

describe("C8 & C9: in-transaction holder listing checks", () => {
  test("C8: refused listing inside apply transaction refuses with surface fault, bytes unchanged, rename spy 0", async () => {
    const wiki = makeRecordIdWiki();
    const stateHome = newStateHome();
    let listCalls = 0;
    let renameCalls = 0;

    const surfaceFactory: NoteSurfaceFactory = (mount) => {
      const inner = obsidianNoteSurface(mount);
      return {
        ...inner,
        list(options) {
          listCalls += 1;
          if (listCalls === 3) {
            return {
              [Symbol.asyncIterator]() {
                let done = false;
                return {
                  next() {
                    if (done) {
                      return Promise.resolve({ done: true, value: undefined });
                    }
                    done = true;
                    return Promise.resolve({
                      done: false,
                      value: {
                        kind: "refused" as const,
                        recordId: null,
                        fault: {
                          kind: "unavailable" as const,
                          repair:
                            "Injected C8 surface listing fault inside transaction.",
                        },
                      },
                    });
                  },
                };
              },
            };
          }
          return inner.list(options);
        },
      };
    };

    const cli = makeRecordIdCli({
      stateHome,
      noteSurface: surfaceFactory,
      fileSeam: {
        rename(from, to) {
          renameCalls += 1;
          renameSync(from, to);
        },
      },
    });

    const planned = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    const planFp = planFingerprintFrom(planned.envelope.result.data);

    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      planFp,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(3);
    expect(applied.envelope.message).toContain(
      "Injected C8 surface listing fault",
    );
    expect(renameCalls).toBe(0);
    expect(readFileSync(join(wiki, "wiki/areas/example.md"), "utf8")).toBe(
      exampleAreaNote,
    );
  });

  test("C9: holder planted after apply re-plan and before transaction body refuses record-id-held with one listing inside transaction", async () => {
    const wiki = makeRecordIdWiki();
    const stateHome = newStateHome();
    let listCalls = 0;
    let renameCalls = 0;

    const surfaceFactory: NoteSurfaceFactory = (mount) => {
      const inner = obsidianNoteSurface(mount);
      return {
        ...inner,
        list(options) {
          listCalls += 1;
          if (listCalls === 3) {
            writeFileSync(
              join(wiki, "wiki/areas/holder.md"),
              exampleAreaNoteWithRecordId.replace(
                'title: "Example"',
                'title: "Holder"',
              ),
              "utf8",
            );
          }
          return inner.list(options);
        },
      };
    };

    const cli = makeRecordIdCli({
      stateHome,
      noteSurface: surfaceFactory,
      fileSeam: {
        rename(from, to) {
          renameCalls += 1;
          renameSync(from, to);
        },
      },
    });

    const planned = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    const planFp = planFingerprintFrom(planned.envelope.result.data);

    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      planFp,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(3);
    expect(applied.envelope.message).toContain("record-id-held");
    expect(applied.envelope.message).toContain("wiki/areas/holder.md");
    expect(listCalls).toBe(3);
    expect(renameCalls).toBe(0);
    expect(readFileSync(join(wiki, "wiki/areas/example.md"), "utf8")).toBe(
      exampleAreaNote,
    );
  });

  test("C9: family-free holder without a family header planted after apply re-plan and before transaction body refuses record-id-held with one listing inside transaction", async () => {
    const wiki = makeRecordIdWiki();
    const stateHome = newStateHome();
    let listCalls = 0;
    let renameCalls = 0;
    const familyFreeHolder = [
      "---",
      'title: "Outside"',
      'summary: "Family-free holder without a family header."',
      'created: "2026-10-01"',
      "tags: [example-wiki]",
      "record_id: area_example",
      "---",
      "",
      "# Outside",
      "",
    ].join("\n");

    const surfaceFactory: NoteSurfaceFactory = (mount) => {
      const inner = obsidianNoteSurface(mount);
      return {
        ...inner,
        list(options) {
          listCalls += 1;
          if (listCalls === 3) {
            mkdirSync(join(wiki, "wiki/free"), { recursive: true });
            writeFileSync(
              join(wiki, "wiki/free/outside.md"),
              familyFreeHolder,
              "utf8",
            );
          }
          return inner.list(options);
        },
      };
    };

    const cli = makeRecordIdCli({
      stateHome,
      noteSurface: surfaceFactory,
      fileSeam: {
        rename(from, to) {
          renameCalls += 1;
          renameSync(from, to);
        },
      },
    });

    const planned = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(planned.kind).toBe("envelope");
    if (planned.kind !== "envelope") return;
    const planFp = planFingerprintFrom(planned.envelope.result.data);

    const applied = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      planFp,
    ]);
    expect(applied.kind).toBe("envelope");
    if (applied.kind !== "envelope") return;
    expect(applied.exitCode, applied.envelope.message).toBe(3);
    expect(applied.envelope.message).toContain("record-id-held");
    expect(applied.envelope.message).toContain("wiki/free/outside.md");
    expect(listCalls).toBe(3);
    expect(renameCalls).toBe(0);
    expect(readFileSync(join(wiki, "wiki/areas/example.md"), "utf8")).toBe(
      exampleAreaNote,
    );
  });
});
