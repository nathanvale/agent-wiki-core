import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { parseReopenReason } from "../src/relationship/chapter-reopen/rules.ts";
import {
  createChapterApplyCli,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import {
  readRawReopenRows,
  reopenProcessEnv,
  runChapterReopenInProcess,
  setupApprovedChapterForReopen,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import { runFixtureCliProcess } from "./support/fixture-process.ts";
import { fictionalPhone } from "./support/ingestion.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import {
  commandTimeoutMilliseconds,
  testTimeoutForCommands,
} from "./support/wiki.ts";

function reopenArgs(
  wiki: string,
  reference: string,
  extra: readonly string[],
): readonly string[] {
  return [
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--reference",
    reference,
    ...extra,
  ];
}

describe("spec W AC 2: chapter reopen refusals, boundaries, property checks, unattended, and plain", () => {
  test("refuses missing mode option and passes exact boundary reasons (200 non-BMP code points, trailing newline, 4096 bytes)", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });

    const noMode = await runChapterReopenInProcess(
      cli,
      reopenArgs(fixture.wiki, fixture.chapterKey, []),
    );
    expect(noMode.exitCode, noMode.envelope.message).toBe(3);
    expect(noMode.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(noMode.envelope.result.data).toBeNull();

    const exact200NonBmp = "🌿".repeat(200);
    const reason200Path = writeReasonFile(
      fixture.wiki,
      `${exact200NonBmp}\n`,
      "reason-200.txt",
    );
    const opened200 = await runChapterReopenInProcess(
      cli,
      reopenArgs(fixture.wiki, fixture.chapterKey, [
        "--because-file",
        reason200Path,
      ]),
    );
    expect(opened200.exitCode, opened200.envelope.message).toBe(0);
    expect(readRawReopenRows(fixture.storePath)[0]?.reason).toBe(
      exact200NonBmp,
    );

    const dismissed = await runChapterReopenInProcess(
      cli,
      reopenArgs(fixture.wiki, fixture.chapterKey, ["--dismiss"]),
    );
    expect(dismissed.exitCode, dismissed.envelope.message).toBe(0);

    const exact4096 = `${" ".repeat(4096 - 12)}Valid reason`;
    expect(Buffer.byteLength(exact4096, "utf8")).toBe(4096);
    const reason4096Path = writeReasonFile(
      fixture.wiki,
      exact4096,
      "reason-4096.txt",
    );
    const opened4096 = await runChapterReopenInProcess(
      cli,
      reopenArgs(fixture.wiki, fixture.chapterKey, [
        "--because-file",
        reason4096Path,
      ]),
    );
    expect(opened4096.exitCode, opened4096.envelope.message).toBe(0);
  });

  test("refuses every invalid reason guard alone without echoing sentinel values", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const sentinel = "SENTINEL_SECRET_99182";
    const cases: readonly {
      readonly name: string;
      readonly content: string | Uint8Array;
      readonly expectedPattern: RegExp;
    }[] = [
      { name: "empty", content: "   \n", expectedPattern: /empty/i },
      {
        name: "bom",
        content: Buffer.concat([
          Buffer.from([0xef, 0xbb, 0xbf]),
          Buffer.from(`Valid reason ${sentinel}`),
        ]),
        expectedPattern: /UTF-8 BOM/i,
      },
      {
        name: "newline",
        content: `Line one ${sentinel}\nLine two`,
        expectedPattern: /single line/i,
      },
      {
        name: "cr",
        content: `Line one ${sentinel}\rLine two`,
        expectedPattern: /single line/i,
      },
      {
        name: "ls",
        content: `Line one ${sentinel}\u2028Line two`,
        expectedPattern: /single line/i,
      },
      {
        name: "ps",
        content: `Line one ${sentinel}\u2029Line two`,
        expectedPattern: /single line/i,
      },
      {
        name: "control",
        content: `Bad ${sentinel}\u0007control`,
        expectedPattern: /single line/i,
      },
      {
        name: "201-code-points",
        content: `${"🌿".repeat(180)}${sentinel}`,
        expectedPattern: /exceeds 200/i,
      },
      {
        name: "4097-bytes",
        content: `${" ".repeat(4070)}Valid ${sentinel}`,
        expectedPattern: /cannot be read/i,
      },
      {
        name: "quote-run",
        content: `They said "one two three four" ${sentinel}`,
        expectedPattern: /quoted run/i,
      },
      {
        name: "blockquote",
        content: `> Quoted line ${sentinel}`,
        expectedPattern: /blockquote/i,
      },
      {
        name: "label-word",
        content: `Marked as flaky ${sentinel}`,
        expectedPattern: /label word/i,
      },
      {
        name: "phone",
        content: `Call ${fictionalPhone} about ${sentinel}`,
        expectedPattern: /contact value/i,
      },
      {
        name: "email",
        content: `Email ada@example.test about ${sentinel}`,
        expectedPattern: /contact value/i,
      },
    ];

    for (const item of cases) {
      const path = writeReasonFile(
        fixture.wiki,
        item.content,
        `bad-${item.name}.txt`,
      );
      const outcome = await runChapterReopenInProcess(cli, [
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--reference",
        fixture.chapterKey,
        "--because-file",
        path,
      ]);
      expect(
        outcome.exitCode,
        `${item.name}: ${outcome.envelope.message}`,
      ).toBe(3);
      expect(outcome.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(outcome.envelope.result.data).toBeNull();
      expect(outcome.envelope.message).toMatch(item.expectedPattern);
      expect(outcome.envelope.message).not.toContain(sentinel);
      expect(outcome.envelope.message).not.toContain(fictionalPhone);
      expect(outcome.envelope.message).not.toContain("ada@example.test");
    }
  });

  test("generated property check over parseReopenReason accepts valid lengths 1..200 and rejects every control/over-limit/contact class", () => {
    const labelWords = defaultCombinedRelationshipSettings.labelWords;
    const controls = [
      "\r",
      "\n",
      "\u2028",
      "\u2029",
      "\u0000",
      "\u0007",
      "\u001f",
      "\u007f",
    ];
    for (let len = 1; len <= 200; len += 19) {
      const valid = "a".repeat(len);
      const parsed = parseReopenReason({ rawText: valid, labelWords });
      expect(parsed.ok).toBe(true);
    }
    for (const control of controls) {
      const rejected = parseReopenReason({
        rawText: `before${control}after`,
        labelWords,
      });
      expect(rejected.ok).toBe(false);
    }
    for (let extra = 1; extra <= 5; extra += 1) {
      const over = "🌿".repeat(200 + extra);
      const rejected = parseReopenReason({ rawText: over, labelWords });
      expect(rejected.ok).toBe(false);
    }
  });

  test("refuses unknown, draft, hand-kept, folded, broken-seal, pending, second-open, and different-reason preconditions", async () => {
    const fixture = await setupApprovedChapterForReopen();
    const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
    const reasonPath = writeReasonFile(
      fixture.wiki,
      "New reflection arrived.",
      "valid-reason.txt",
    );

    const unknown = await runChapterReopenInProcess(
      cli,
      reopenArgs(fixture.wiki, "2024-01", ["--because-file", reasonPath]),
    );
    expect(unknown.exitCode, unknown.envelope.message).toBe(3);
    expect(unknown.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");

    const insertAt = fixture.cleanNoteText.indexOf("## My notes");
    const prefix =
      insertAt >= 0
        ? fixture.cleanNoteText.slice(0, insertAt)
        : `${fixture.cleanNoteText}\n`;
    const suffix = insertAt >= 0 ? fixture.cleanNoteText.slice(insertAt) : "";

    const handKeptNote = `${prefix}\n### 2025-10 October · Hand kept\n\nManual chapter text.\n\n${suffix}`;
    overwriteNoteFile(fixture.notePath, handKeptNote);
    const handKept = await runChapterReopenInProcess(
      cli,
      reopenArgs(fixture.wiki, "2025-10", ["--because-file", reasonPath]),
    );
    expect(handKept.exitCode, handKept.envelope.message).toBe(3);
    expect(handKept.envelope.message).toContain("hand-kept");

    const draftNote = `${prefix}\n### 2025-12 December · draft, closes 1 Jan\n\nDraft text.\n\n${suffix}`;
    overwriteNoteFile(fixture.notePath, draftNote);
    const draft = await runChapterReopenInProcess(
      cli,
      reopenArgs(fixture.wiki, "2025-12", ["--because-file", reasonPath]),
    );
    expect(draft.exitCode, draft.envelope.message).toBe(3);
    expect(draft.envelope.message).toContain("draft");

    overwriteNoteFile(fixture.notePath, fixture.cleanNoteText);
    const db = new Database(fixture.storePath, {
      create: false,
      readwrite: true,
    });
    try {
      db.query(
        "INSERT INTO block_entries (record_id, section, block_key, version, seal, fields, written_at, route, operation_id, state, adapter_key, plain_text) VALUES (?, 'Relationship', '2025-09 September', 1, ?, 'approved 2025-10-01', '2025-10-01T10:00:00.000Z', 'chapter apply', 'op_folded', 'left-note', '^c-2025-09', '### 2025-09 September')",
      ).run(
        "person_ada",
        "v1:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      );
    } finally {
      db.close();
    }
    const folded = await runChapterReopenInProcess(
      cli,
      reopenArgs(fixture.wiki, "2025-09", ["--because-file", reasonPath]),
    );
    expect(folded.exitCode, folded.envelope.message).toBe(3);
    expect(folded.envelope.message).toContain("folded");

    const brokenNote = fixture.cleanNoteText.replace(
      "approved by Ada",
      "approved by Adb",
    );
    overwriteNoteFile(fixture.notePath, brokenNote);
    const broken = await runChapterReopenInProcess(
      cli,
      reopenArgs(fixture.wiki, fixture.chapterKey, [
        "--because-file",
        reasonPath,
      ]),
    );
    expect(broken.exitCode, broken.envelope.message).toBe(3);
    expect(broken.envelope.message).toContain("--from-edit");
    overwriteNoteFile(fixture.notePath, fixture.cleanNoteText);
  });

  test(
    "refuses pending publication, second open chapter, different reason, and unattended mode",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const cli = createChapterApplyCli({ stateHome: fixture.stateHome });
      const reasonPath = writeReasonFile(
        fixture.wiki,
        "Reason one for reopen.",
        "r1.txt",
      );
      const otherReasonPath = writeReasonFile(
        fixture.wiki,
        "Reason two for reopen.",
        "r2.txt",
      );

      const dbPending = new Database(fixture.storePath, {
        create: false,
        readwrite: true,
      });
      try {
        dbPending
          .query(
            "INSERT INTO pending_publications (record_id, section, intent_key, command_identity, operation_id, base_blocks, target_blocks, step_state) VALUES (?, 'Relationship', 'pending_intent_test', 'fixture-wiki.chapter.apply', 'op_pending_test', '[]', '[]', NULL)",
          )
          .run("person_ada");
      } finally {
        dbPending.close();
      }

      const pendingRefusal = await runChapterReopenInProcess(
        cli,
        reopenArgs(fixture.wiki, fixture.chapterKey, [
          "--because-file",
          reasonPath,
        ]),
      );
      expect(pendingRefusal.exitCode, pendingRefusal.envelope.message).toBe(3);
      expect(pendingRefusal.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(pendingRefusal.envelope.message).toContain(
        'An earlier write to "Relationship"',
      );
      expect(pendingRefusal.envelope.message).toContain(
        "run the same command again to settle it",
      );

      const dbClear = new Database(fixture.storePath, {
        create: false,
        readwrite: true,
      });
      try {
        dbClear.run("DELETE FROM pending_publications");
      } finally {
        dbClear.close();
      }

      const opened = await runChapterReopenInProcess(
        cli,
        reopenArgs(fixture.wiki, fixture.chapterKey, [
          "--because-file",
          reasonPath,
        ]),
      );
      expect(opened.exitCode, opened.envelope.message).toBe(0);

      const diffReason = await runChapterReopenInProcess(
        cli,
        reopenArgs(fixture.wiki, fixture.chapterKey, [
          "--because-file",
          otherReasonPath,
        ]),
      );
      expect(diffReason.exitCode, diffReason.envelope.message).toBe(3);
      expect(diffReason.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(diffReason.envelope.message).toContain("different reason");
      expect(diffReason.envelope.message).toContain("--dismiss");

      const unattendedFlag = await runChapterReopenInProcess(
        cli,
        reopenArgs(fixture.wiki, fixture.chapterKey, [
          "--because-file",
          reasonPath,
          "--unattended",
        ]),
      );
      expect(unattendedFlag.exitCode, unattendedFlag.envelope.message).toBe(3);
      expect(unattendedFlag.envelope.result.causeCode).toBe(
        "DOMAIN_OWNER_REQUIRED",
      );
      expect(unattendedFlag.envelope.result.data).toBeNull();

      const unattendedDismiss = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "reopen",
          ...reopenArgs(fixture.wiki, fixture.chapterKey, [
            "--dismiss",
            "--json",
          ]),
        ],
        env: reopenProcessEnv(fixture.stateHome, { WIKI_UNATTENDED: "1" }),
      });
      expect(
        unattendedDismiss.kind,
        `${unattendedDismiss.stderr}${unattendedDismiss.stdout}`,
      ).toBe("exited");
      if (unattendedDismiss.kind !== "exited") return;
      expect(unattendedDismiss.exitCode, unattendedDismiss.stderr).toBe(3);
      expect(unattendedDismiss.stdout).toContain("DOMAIN_OWNER_REQUIRED");
    },
    testTimeoutForCommands(2),
  );

  test(
    "real-process refusals leak zero email, quoted-run, or label-word reason bytes on stdout or stderr",
    async () => {
      const fixture = await setupApprovedChapterForReopen();
      const env = reopenProcessEnv(fixture.stateHome);
      const cases = [
        {
          name: "email",
          content: "Contact ada.secret@example.test SENTINEL_EMAIL_4419",
          secrets: ["ada.secret@example.test", "SENTINEL_EMAIL_4419"],
        },
        {
          name: "quote-run",
          content:
            'Quoted "alpha beta gamma delta" SENTINEL_QUOTE_5520 in reason',
          secrets: ["alpha beta gamma delta", "SENTINEL_QUOTE_5520"],
        },
        {
          name: "label-word",
          content: "Marked as flaky SENTINEL_LABEL_6631 in reason",
          secrets: ["flaky", "SENTINEL_LABEL_6631"],
        },
      ] as const;

      for (const item of cases) {
        const path = writeReasonFile(
          fixture.wiki,
          item.content,
          `real-leak-${item.name}.txt`,
        );
        const run = await runFixtureCliProcess({
          script: "consumer-cli.ts",
          argv: [
            "chapter",
            "reopen",
            ...reopenArgs(fixture.wiki, fixture.chapterKey, [
              "--because-file",
              path,
            ]),
          ],
          env,
          timeoutMilliseconds: commandTimeoutMilliseconds,
        });
        if (run.kind !== "exited") {
          throw new Error(`Expected exited ${item.name}, got ${run.kind}`);
        }
        expect(run.exitCode, `${item.name}: ${run.stderr}`).toBe(3);
        expectNoLeak(`${run.stdout}${run.stderr}`, item.secrets, {
          context: `real-process ${item.name}`,
        });
      }
    },
    testTimeoutForCommands(4),
  );
});
