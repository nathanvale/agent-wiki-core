import { describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  createNoteCli,
  createWikiTable,
  noteCreateArgs,
  unconfirmedNoteCli,
} from "./support/note-create.ts";
import { root, spawnCliPlain } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

describe("state report for unfinished note create", () => {
  test("reports the note resource kind and path in JSON and plain output with note-specific advice", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const stateHome = newStateHome();
    const unconfirmed = await unconfirmedNoteCli(stateHome).inProcess(
      noteCreateArgs(wiki, "project", "Report Target"),
    );
    expect(unconfirmed.kind).toBe("envelope");
    if (unconfirmed.kind !== "envelope") return;
    expect(unconfirmed.exitCode, unconfirmed.envelope.message).toBe(3);
    expect(unconfirmed.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_CREATE_UNCONFIRMED",
    );

    const expectedNotePath = join(
      realpathSync.native(wiki),
      "wiki/projects/report-target.md",
    );

    const cli = createNoteCli(stateHome);
    const jsonRun = await cli.inProcess(["state", "report"]);
    expect(jsonRun.kind).toBe("envelope");
    if (jsonRun.kind !== "envelope") return;
    expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
    const data = readObject(
      jsonRun.envelope.result.data,
      "state report data",
      (record) => record,
    );
    const rawUnfinished = Array.isArray(data["unfinished"])
      ? data["unfinished"]
      : [];
    const entries = rawUnfinished.map((item) =>
      readObject(item, "unfinished entry", (record) => record),
    );
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry).toBeDefined();
    if (entry === undefined) return;
    const operationId = readString(entry["operationId"], "operationId");
    expect(entry["commandIdentity"]).toBe("fixture-wiki.note.create");
    expect(entry["store"]).toBeNull();
    expect(entry["resource"]).toEqual({
      kind: "note",
      path: expectedNotePath,
    });

    const plainRun = spawnCliPlain(consumerCliPath, ["state", "report"], {
      extraEnv: {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
      },
    });
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).toContain(operationId);
    expect(plainRun.stdout).toContain(`note ${expectedNotePath}`);
    expect(plainRun.stdout).not.toContain("unknown store");
    expect(plainRun.stdout).not.toContain("push the same batch again");
  });
});
