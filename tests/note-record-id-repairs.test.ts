import { describe, expect, test } from "bun:test";
import { fsyncSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type NoteSurfaceFactory,
  obsidianNoteSurface,
} from "agent-wiki-core/notes";
import { noteRecordIdApplyStations } from "../src/note/record-id/stations.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  exampleAreaNote,
  makeRecordIdCli,
  makeRecordIdWiki,
  noteWith,
  readPlanEntries,
  readPlanFingerprint as planFingerprintFrom,
  readUnfinishedOperationIds,
} from "./support/note-record-id.ts";

function decodePosixWord(token: string): string {
  let result = "";
  for (let index = 0; index < token.length; index += 1) {
    const ch = token[index];
    if (ch === "'") {
      const closing = token.indexOf("'", index + 1);
      if (closing < 0) {
        throw new Error(`Unterminated single quote in: ${token}`);
      }
      result += token.slice(index + 1, closing);
      index = closing;
    } else if (ch === "\\" && index + 1 < token.length) {
      index += 1;
      result += token[index];
    } else {
      result += ch;
    }
  }
  return result;
}

function parsePosixSingleQuotedWords(command: string): readonly string[] {
  const tokens = command.match(/(?:'[^']*'|\\.|[^\s'\\])+|\S+/g) ?? [];
  return tokens.map(decodePosixWord);
}

describe("note record-id repair actions", () => {
  test("invalid --plan-fingerprint repair includes --note with the given note path or <path>", async () => {
    const wiki = makeRecordIdWiki();
    const cli = makeRecordIdCli();

    const withNote = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      "not-a-sha256",
    ]);
    expect(withNote.kind).toBe("envelope");
    if (withNote.kind !== "envelope") return;
    expect(withNote.exitCode, withNote.envelope.message).toBe(3);
    expect(withNote.envelope.message).toContain(
      "Repair: run note record-id plan --wiki <root> --note wiki/areas/example.md and pass its planFingerprint to note record-id apply --wiki <root> --note wiki/areas/example.md --plan-fingerprint <sha256>.",
    );

    const withoutNote = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--plan-fingerprint",
      "not-a-sha256",
    ]);
    expect(withoutNote.kind).toBe("envelope");
    if (withoutNote.kind !== "envelope") return;
    expect(withoutNote.exitCode, withoutNote.envelope.message).toBe(3);
    expect(withoutNote.envelope.message).toContain(
      "Repair: run note record-id plan --wiki <root> and pass its planFingerprint to note record-id apply --wiki <root> --plan-fingerprint <sha256>.",
    );
  });

  test("blocked apply repair names --note with the target note path", async () => {
    const wiki = makeRecordIdWiki();
    const stateDir = newStateHome();
    const blockedStateFile = join(stateDir, "not-a-directory");
    writeFileSync(blockedStateFile, "block state folder creation", "utf8");
    const planCli = makeRecordIdCli();
    const planned = await planCli.inProcess([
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
    const fp = planFingerprintFrom(planned.envelope.result.data);

    const blockedCli = makeRecordIdCli({ stateHome: blockedStateFile });
    const blocked = await blockedCli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      fp,
    ]);
    expect(blocked.kind).toBe("envelope");
    if (blocked.kind !== "envelope") return;
    expect(blocked.exitCode, blocked.envelope.message).toBe(3);
    expect(blocked.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_EDIT_UNAVAILABLE",
    );
    expect(blocked.envelope.message).toContain(
      "Repair: inspect state report, then run note record-id plan --wiki <root> --note wiki/areas/example.md and note record-id apply --wiki <root> --note wiki/areas/example.md --plan-fingerprint <sha256> again.",
    );

    const wholePlanned = await planCli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
    ]);
    expect(wholePlanned.kind).toBe("envelope");
    if (wholePlanned.kind !== "envelope") return;
    const wholeFp = planFingerprintFrom(wholePlanned.envelope.result.data);
    const wholeBlocked = await blockedCli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--plan-fingerprint",
      wholeFp,
    ]);
    expect(wholeBlocked.kind).toBe("envelope");
    if (wholeBlocked.kind !== "envelope") return;
    expect(wholeBlocked.exitCode, wholeBlocked.envelope.message).toBe(3);
    expect(wholeBlocked.envelope.message).toContain(
      "Repair: inspect state report, then run note record-id plan --wiki <root> and note record-id apply --wiki <root> --plan-fingerprint <sha256> again.",
    );
  });

  test("unconfirmed apply reply and station repairs name --note and distinguish planned from complete", async () => {
    const wiki = makeRecordIdWiki();
    const stateHome = newStateHome();
    const targetPath = join(wiki, "wiki/areas/example.md");
    const mutated = `${exampleAreaNote}- Concurrent write.\n`;
    const cli = makeRecordIdCli({
      stateHome,
      fileSeam: {
        fsyncFile: (fd) => {
          fsyncSync(fd);
          writeFileSync(targetPath, mutated, "utf8");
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
    const fp = planFingerprintFrom(planned.envelope.result.data);

    const unconfirmed = await cli.inProcess([
      "note",
      "record-id",
      "apply",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
      "--plan-fingerprint",
      fp,
    ]);
    expect(unconfirmed.kind).toBe("envelope");
    if (unconfirmed.kind !== "envelope") return;
    expect(unconfirmed.exitCode, unconfirmed.envelope.message).toBe(3);
    expect(unconfirmed.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_EDIT_UNCONFIRMED",
    );
    expect(unconfirmed.envelope.message).toContain(
      "Repair: run state report to see the note path and operation id, then run note record-id plan --wiki <root> --note wiki/areas/example.md: if it reports planned, run note record-id apply --wiki <root> --note wiki/areas/example.md --plan-fingerprint <sha256> with the new fingerprint; if it reports complete, the write landed and nothing is left to apply (or restore the note from git).",
    );

    const stations = noteRecordIdApplyStations(
      "fixture-wiki",
      "fixture-wiki.note.record-id.apply",
    );
    const unresolvedStation = stations.find(
      (entry) => entry.causeCode === "DOMAIN_NOTE_EDIT_UNRESOLVED",
    );
    const unconfirmedStation = stations.find(
      (entry) => entry.causeCode === "DOMAIN_NOTE_EDIT_UNCONFIRMED",
    );
    expect(unresolvedStation?.repairAction).toBe(
      "Run state report to see the note path and operation id, then run note record-id plan --wiki <root> [--note <path>] and note record-id apply --wiki <root> [--note <path>] --plan-fingerprint <sha256> again or restore the note from git.",
    );
    expect(unconfirmedStation?.repairAction).toBe(
      "Run state report to see the note path and operation id, then run note record-id plan --wiki <root> [--note <path>]: if it reports planned, run note record-id apply --wiki <root> [--note <path>] --plan-fingerprint <sha256> with the new fingerprint; if it reports complete, the write landed and nothing is left to apply (or restore the note from git).",
    );
  });

  test("invalid archetype table keeps its own repair instead of naming a header field", async () => {
    const cli = makeRecordIdCli();
    const wiki = makeRecordIdWiki();
    writeFileSync(join(wiki, "archetypes.json"), "{invalid json", "utf8");

    const invalidTable = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      wiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(invalidTable.kind).toBe("envelope");
    if (invalidTable.kind !== "envelope") return;
    expect(invalidTable.exitCode, invalidTable.envelope.message).toBe(3);
    expect(invalidTable.envelope.message).toContain("record-id-not-assignable");
    expect(invalidTable.envelope.message).toContain("Invalid archetypes.json");
    expect(invalidTable.envelope.message).toContain(
      "Repair: fix the JSON syntax in archetypes.json and run again.",
    );
    expect(invalidTable.envelope.message).not.toContain("header field");

    const headerDriftedWiki = makeRecordIdWiki({
      "wiki/areas/example.md": exampleAreaNote.replace("status: active\n", ""),
    });
    const headerRefusal = await cli.inProcess([
      "note",
      "record-id",
      "plan",
      "--wiki",
      headerDriftedWiki,
      "--note",
      "wiki/areas/example.md",
    ]);
    expect(headerRefusal.kind).toBe("envelope");
    if (headerRefusal.kind !== "envelope") return;
    expect(headerRefusal.exitCode, headerRefusal.envelope.message).toBe(3);
    expect(headerRefusal.envelope.message).toContain(
      "Repair: fix the header field named above and run note record-id plan again.",
    );
  });

  test("record-id-lost shell-quotes note paths with spaces, apostrophes, and shell characters as one pathspec", async () => {
    const cli = makeRecordIdCli();
    const lostBody = `${exampleAreaNote}\n<!-- BEGIN:agent-wiki-core-block Brief -->\nLine.\n<!-- END:agent-wiki-core-block Brief -->\n`;
    const cases: readonly {
      readonly notePath: string;
      readonly expectedQuoted: string;
    }[] = [
      {
        notePath: "wiki/areas/My Note.md",
        expectedQuoted: "'wiki/areas/My Note.md'",
      },
      {
        notePath: "wiki/areas/Team's Notes.md",
        expectedQuoted: "'wiki/areas/Team'\\''s Notes.md'",
      },
      {
        notePath: "wiki/areas/O'Brien's Plan ($2026).md",
        expectedQuoted: "'wiki/areas/O'\\''Brien'\\''s Plan ($2026).md'",
      },
    ];

    for (const item of cases) {
      const wiki = makeRecordIdWiki({ [item.notePath]: lostBody });
      const res = await cli.inProcess([
        "note",
        "record-id",
        "plan",
        "--wiki",
        wiki,
        "--note",
        item.notePath,
      ]);
      expect(res.kind, item.notePath).toBe("envelope");
      if (res.kind !== "envelope") continue;
      expect(res.exitCode, `${item.notePath}: ${res.envelope.message}`).toBe(3);
      expect(res.envelope.message, item.notePath).toContain("record-id-lost");
      const expectedCommand = `git log --follow -p -S 'record_id:' -- ${item.expectedQuoted}`;
      expect(res.envelope.message, item.notePath).toContain(expectedCommand);

      const prefix = "for a lost line, run ";
      const suffix = " and restore the record_id line in Obsidian";
      const start = res.envelope.message.indexOf(prefix);
      const end = res.envelope.message.indexOf(suffix, start);
      expect(start, item.notePath).toBeGreaterThan(-1);
      expect(end, item.notePath).toBeGreaterThan(start);
      const extracted = res.envelope.message.slice(start + prefix.length, end);
      const words = parsePosixSingleQuotedWords(extracted);
      expect(words, item.notePath).toEqual([
        "git",
        "log",
        "--follow",
        "-p",
        "-S",
        "record_id:",
        "--",
        item.notePath,
      ]);
    }
  });

  test("whole-wiki apply stop on listing surface fault at entry 2 names stopped note, fault kind, repair, and written entry", async () => {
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

    let listCalls = 0;
    const faultingSurface: NoteSurfaceFactory = (mountInput) => {
      const inner = obsidianNoteSurface(mountInput);
      return {
        ...inner,
        async *list(listOptions) {
          listCalls += 1;
          if (listCalls === 3) {
            yield {
              kind: "refused",
              recordId: null,
              fault: {
                kind: "unavailable",
                repair: "Vault index is offline.",
              },
            };
            return;
          }
          yield* inner.list(listOptions);
        },
      };
    };

    const applyCli = makeRecordIdCli({
      stateHome,
      noteSurface: faultingSurface,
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
    expect({
      outcome: res.envelope.result.outcome,
      transactionState: res.envelope.result.transactionState,
      causeCode: res.envelope.result.causeCode,
      hasHandoff: res.envelope.result.handoff !== undefined,
    }).toEqual({
      outcome: "failed",
      transactionState: "completed",
      causeCode: "DOMAIN_NOTE_RECORD_ID_STOPPED",
      hasHandoff: true,
    });
    expect(res.envelope.message).toContain("wiki/areas/a-one.md (area_one)");
    expect(res.envelope.message).toContain(
      "wiki/areas/b-two.md [unavailable]: Vault index is offline.",
    );
    expect(res.envelope.message).toContain(
      "Repair: check the wiki notes and run note record-id plan --wiki <root> again.",
    );
    expect(await readUnfinishedOperationIds(baseCli)).toEqual([]);
    expect(readFileSync(join(wiki, "wiki/areas/a-one.md"), "utf8")).toBe(
      noteWith({ family: "area", title: "One", recordId: "area_one" }),
    );
    expect(readFileSync(join(wiki, "wiki/areas/b-two.md"), "utf8")).toBe(
      notes["wiki/areas/b-two.md"],
    );
    expect(readFileSync(join(wiki, "wiki/areas/c-three.md"), "utf8")).toBe(
      notes["wiki/areas/c-three.md"],
    );
  });
});
