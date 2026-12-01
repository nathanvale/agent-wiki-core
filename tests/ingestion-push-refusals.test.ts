import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  chatBatch,
  chatItem,
  fictionalEmail,
  fictionalPhone,
  ownWordsBatch,
} from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  noteOfFamily,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  secondStoreId,
  storeExists,
  storeFolderIn,
  storePathIn,
  writeBatchFile,
} from "./support/ingestion-wiki.ts";
import { testFolder } from "./support/test-folder.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function allTextUnder(folder: string): string {
  const chunks: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) chunks.push(readFileSync(full, "utf8"));
    }
  };
  walk(folder);
  return chunks.join("\n");
}

function diagnosticsLinesIn(stateHome: string): string {
  return allTextUnder(stateHome);
}

describe("spec B checks 5 and 6: refusals, diagnostics and privacy", () => {
  test("check 5a: record resolution refusals leave no store created and print findings on stderr", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": personNote("person_ada_example", "Ada"),
        "wiki/people/dup-1.md": personNote("person_shared", "Dup 1"),
        "wiki/people/dup-2.md": personNote("person_shared", "Dup 2"),
        "wiki/people/cross-1.md": personNote("person_cross_family", "Cross 1"),
        "wiki/projects/cross-2.md": noteOfFamily(
          "project",
          "person_cross_family",
          "Cross 2",
        ),
        "wiki/people/sub/nested.md": personNote("person_in_subfolder"),
        "wiki/inbox/waiting.md": personNote("person_in_unfiled"),
        "wiki/root-level.md": personNote("person_in_wiki_root"),
        "wiki/unknown/stray.md": personNote("person_in_unknown_folder"),
        "wiki/projects/disabled.md": noteOfFamily(
          "project",
          "project_disabled",
          "Disabled",
        ),
        "wiki/notes/free-ok.md": personNote("person_in_family_free"),
        "wiki/notes/sub/free-nested.md": personNote("person_in_free_sub"),
      },
    });

    const cases: readonly [string, string][] = [
      ["person_unknown", "record-not-filed"],
      ["person_shared", "record-shared"],
      ["person_cross_family", "record-shared"],
      ["person_in_subfolder", "record-not-filed"],
      ["person_in_unfiled", "record-not-filed"],
      ["person_in_wiki_root", "record-not-filed"],
      ["person_in_unknown_folder", "record-not-filed"],
      ["project_disabled", "record-not-filed"],
      ["person_in_free_sub", "record-not-filed"],
    ];

    for (const [recordId, expectedKind] of cases) {
      const batch = chatBatch([chatItem("m1", { record: recordId })], {
        records: [recordId],
      });
      const res = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, batch),
      );
      expect(res.kind).toBe("envelope");
      if (res.kind === "envelope") {
        expect(res.exitCode).toBe(3);
        expect(res.envelope.result.causeCode).toBe(
          "DOMAIN_INGESTION_BATCH_REFUSED",
        );
        expect(res.envelope.result.data).toEqual({
          findings: [{ position: "records.0", kind: expectedKind }],
          accepts: { version: 1, addition: 0 },
        });
      }
      expect(storeExists(stateHome)).toBe(false);
    }

    const emptyRecordRes = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([chatItem("m-empty", { record: "" })], { records: [""] }),
      ),
    );
    expect(emptyRecordRes.kind).toBe("envelope");
    if (emptyRecordRes.kind === "envelope") {
      expect(emptyRecordRes.exitCode).toBe(3);
      expect(emptyRecordRes.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_BATCH_REFUSED",
      );
    }
    expect(storeExists(stateHome)).toBe(false);

    const freeBatch = chatBatch(
      [chatItem("m-free", { record: "person_in_family_free" })],
      { records: ["person_in_family_free"] },
    );
    const freeRes = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, freeBatch),
    );
    expect(freeRes.kind === "envelope" && freeRes.exitCode === 0).toBe(true);
  });

  test(
    "check 5b: file, JSON, UTF-8, 5,001 items and identity refusals exit 3 with diagnostics and no store change",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();

      const folderAsBatch = testFolder("dir-batch-");
      const symlinkFolder = testFolder("sym-batch-");
      const realBatch = writeBatchFile(chatBatch());
      const linkedBatch = join(symlinkFolder, "link.json");
      symlinkSync(realBatch, linkedBatch);

      const oversizedPath = writeBatchFile("a".repeat(4 * 1024 * 1024 + 10));
      const malformedPath = writeBatchFile("{not-json");
      const invalidUtf8Path = join(testFolder("utf8-"), "bad.json");
      writeFileSync(invalidUtf8Path, Buffer.from([0xff, 0xfe, 0x00]));
      const unreadablePath = writeBatchFile(chatBatch());
      chmodSync(unreadablePath, 0o000);

      try {
        for (const badPath of [
          folderAsBatch,
          linkedBatch,
          oversizedPath,
          malformedPath,
          invalidUtf8Path,
          unreadablePath,
        ]) {
          const ran = runFixtureProcess(stateHome, [
            "ingestion-batch",
            "push",
            "--wiki",
            wiki,
            "--batch",
            badPath,
          ]);
          expect(ran.exitCode).toBe(3);
          expect(storeExists(stateHome)).toBe(false);
        }
      } finally {
        chmodSync(unreadablePath, 0o644);
      }

      const tooManyItems = Array.from({ length: 5001 }, (_, index) =>
        chatItem(`m-${String(index)}`),
      );
      const tooManyRun = runFixtureProcess(
        stateHome,
        pushArguments(wiki, chatBatch(tooManyItems)),
      );
      expect(tooManyRun.exitCode).toBe(3);
      expect(tooManyRun.stderr).toContain("items (too-many-items)");
      expect(tooManyRun.stderr).toContain("Repair:");
      expect(storeExists(stateHome)).toBe(false);

      const missingIdWiki = ingestionWiki({ storeId: null });
      const invalidIdWiki = ingestionWiki({
        rawIdentity: JSON.stringify({ version: 1, storeId: "not-a-uuid" }),
      });
      const unreadableIdWiki = ingestionWiki();
      chmodSync(join(unreadableIdWiki, "item-store-id.json"), 0o000);
      try {
        for (const badWiki of [
          missingIdWiki,
          invalidIdWiki,
          unreadableIdWiki,
        ]) {
          const ran = runFixtureProcess(
            stateHome,
            pushArguments(badWiki, chatBatch()),
          );
          expect(ran.exitCode).toBe(3);
        }
      } finally {
        chmodSync(join(unreadableIdWiki, "item-store-id.json"), 0o644);
      }

      expect(diagnosticsLinesIn(stateHome)).toContain(
        "ingestion.batch.refused",
      );
    },
    testTimeoutForCommands(10),
  );

  test("check 5c: wrong store ID, valid DB with no identity and corrupt file are refused; zero-byte file is a new store", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({ storeId: firstStoreId });
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    const dbPath = storePathIn(stateHome, firstStoreId);

    const wrongIdDb = new Database(dbPath, { create: true, readwrite: true });
    wrongIdDb.run("PRAGMA user_version = 1");
    wrongIdDb.run(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
    wrongIdDb.run("INSERT INTO meta VALUES ('store_id', ?)", [secondStoreId]);
    wrongIdDb.run("INSERT INTO meta VALUES ('fingerprint_algorithm', '1')");
    wrongIdDb.close();
    const wrongBytes = readFileSync(dbPath);
    const wrongRes = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch()),
    );
    expect(wrongRes.kind === "envelope" && wrongRes.exitCode === 3).toBe(true);
    expect(readFileSync(dbPath)).toEqual(wrongBytes);

    const noIdHome = newStateHome();
    mkdirSync(storeFolderIn(noIdHome), { recursive: true });
    const noIdPath = storePathIn(noIdHome, firstStoreId);
    const noIdDb = new Database(noIdPath, { create: true, readwrite: true });
    noIdDb.run("CREATE TABLE unrelated (id INTEGER PRIMARY KEY)");
    noIdDb.close();
    const noIdBytes = readFileSync(noIdPath);
    const noIdRes = await runFixtureInProcess(
      noIdHome,
      pushArguments(wiki, chatBatch()),
    );
    expect(noIdRes.kind === "envelope" && noIdRes.exitCode === 3).toBe(true);
    expect(readFileSync(noIdPath)).toEqual(noIdBytes);

    const corruptHome = newStateHome();
    mkdirSync(storeFolderIn(corruptHome), { recursive: true });
    const corruptPath = storePathIn(corruptHome, firstStoreId);
    const garbage = Buffer.from("definitely not a sqlite database");
    writeFileSync(corruptPath, garbage);
    const corruptRes = await runFixtureInProcess(
      corruptHome,
      pushArguments(wiki, chatBatch()),
    );
    expect(corruptRes.kind === "envelope" && corruptRes.exitCode === 3).toBe(
      true,
    );
    expect(readFileSync(corruptPath)).toEqual(garbage);

    const zeroHome = newStateHome();
    mkdirSync(storeFolderIn(zeroHome), { recursive: true });
    writeFileSync(storePathIn(zeroHome, firstStoreId), "");
    const zeroRes = await runFixtureInProcess(
      zeroHome,
      pushArguments(wiki, chatBatch()),
    );
    expect(zeroRes.kind === "envelope" && zeroRes.exitCode === 0).toBe(true);
  });

  test(
    "check 6: contact values and item text never leak to stdout, stderr, JSON envelope or any file under state home",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const secretText = "PRIVATE_REFLECTION_BODY_TOKEN_98765";
      const emailWithSuffix = `${fictionalEmail}.png`;

      const badBatches = [
        ownWordsBatch(secretText, {
          locator: `reflection:https://example.test/call/${fictionalPhone.replaceAll(" ", "")}`,
        }),
        chatBatch([
          chatItem(emailWithSuffix, {
            locator: "chat:clean-loc",
          }),
        ]),
        chatBatch([chatItem("m-clean", { record: fictionalEmail })], {
          records: [fictionalEmail],
        }),
      ];

      for (const batch of badBatches) {
        const plainRun = runFixtureProcess(
          stateHome,
          pushArguments(wiki, batch),
        );
        expect(plainRun.exitCode).toBe(3);

        const jsonRun = runFixtureProcess(stateHome, [
          ...pushArguments(wiki, batch),
          "--json",
        ]);
        expect(jsonRun.exitCode).toBe(3);
        const envelope = parseProcessEnvelope(jsonRun);
        expect(envelope["result"]).toMatchObject({
          causeCode: "DOMAIN_INGESTION_BATCH_REFUSED",
        });

        const combined = [
          plainRun.stdout,
          plainRun.stderr,
          jsonRun.stdout,
          jsonRun.stderr,
          allTextUnder(stateHome),
        ].join("\n");
        expect(combined).not.toContain(secretText);
        expect(combined).not.toContain(fictionalPhone.replaceAll(" ", ""));
        expect(combined).not.toContain(fictionalEmail);
      }
    },
    testTimeoutForCommands(6),
  );
});
