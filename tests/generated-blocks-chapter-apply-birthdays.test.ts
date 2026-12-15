import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { draftAuditClock } from "./support/draft-audit.ts";
import { parseJson, readObject } from "./support/json.ts";
import {
  root,
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

type BirthdaysReader = NonNullable<
  Parameters<typeof setupCleanFirstChapterWiki>[0]
>["birthdays"];

const contactLikeErrorText = "Ada Mercer +61 400 111 222";
const contactLikeEmail = "ada.mercer@example.com";

function comingUpBlockLines(noteText: string): readonly string[] {
  const begin = "<!-- BEGIN:agent-wiki-core-block Coming up -->";
  const end = "<!-- END:agent-wiki-core-block Coming up -->";
  const start = noteText.indexOf(begin);
  const stop = noteText.indexOf(end);
  if (start < 0 || stop < start) {
    throw new Error("Expected a marked Coming up block in the note.");
  }
  return noteText
    .slice(start + begin.length, stop)
    .trim()
    .split("\n");
}

async function applyWithReader(birthdays: BirthdaysReader) {
  const fixture = await setupCleanFirstChapterWiki({
    includeStandingFacts: true,
    ...(birthdays === undefined ? {} : { birthdays }),
  });
  const outcome = await runChapterApplyInProcess(
    fixture.cli,
    fixture.wiki,
    fixture.draftPath,
  );
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return { fixture, outcome };
}

describe("Spec U ticket 2: chapter apply birthdays window and refusal wording", () => {
  test(
    "a birthday on day 0 and on day 30 both reach Coming up while day 31 stays out",
    async () => {
      const calls: (readonly string[])[] = [];
      const known = [
        { date: "2026-05-15", contactSource: "google-contacts" },
        { date: "2026-06-14", contactSource: "google-contacts" },
        { date: "2026-06-15", contactSource: "google-contacts" },
      ];
      const { fixture } = await applyWithReader((recordId, from, to) => {
        calls.push([recordId, from, to]);
        return Promise.resolve(
          known.filter((row) => row.date >= from && row.date <= to),
        );
      });
      expect(calls).toEqual([["person_ada", "2026-05-15", "2026-06-14"]]);
      expect(
        comingUpBlockLines(readFileSync(fixture.notePath, "utf8")),
      ).toEqual([
        "> [!info] Coming up · rebuilt nightly, last 15 May 1:00 pm",
        ">",
        "> | Date | What |",
        "> | --- | --- |",
        "> | 2026-05-15 | Birthday |",
        "> | 2026-06-14 | Birthday |",
      ]);
    },
    testTimeoutForCommands(4),
  );

  test(
    "a reader that throws contact text or returns an email as contactSource is refused without echoing either value, in JSON and in plain output",
    async () => {
      const cases: readonly {
        readonly reader: Readonly<Record<string, unknown>>;
        readonly leaked: string;
        readonly reason: string;
      }[] = [
        {
          reader: { throws: `lookup failed for ${contactLikeErrorText}` },
          leaked: contactLikeErrorText,
          reason: "Birthdays reader threw.",
        },
        {
          reader: {
            rows: [{ date: "2026-05-20", contactSource: contactLikeEmail }],
          },
          leaked: contactLikeEmail,
          reason: "Birthdays reader row 1 has an invalid contactSource.",
        },
      ];
      for (const refusal of cases) {
        const fixture = await setupCleanFirstChapterWiki({
          includeStandingFacts: true,
        });
        const args = [
          "chapter",
          "apply",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          fixture.draftPath,
        ];
        const extraEnv = {
          XDG_STATE_HOME: fixture.stateHome,
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_CLOCK: draftAuditClock,
          FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
          FIXTURE_WIKI_BIRTHDAYS: JSON.stringify(refusal.reader),
        };
        const detail = `${refusal.reason} Coming up was left without fresh birthday rows. Repair: fix the contacts birthdays reader, then run brief refresh --wiki <root> --record person_ada.`;

        const plain = spawnCliPlain(consumerCliPath, args, { extraEnv });
        expect(plain.exitCode, plain.stderr).toBe(0);
        expect(`${plain.stdout}${plain.stderr}`).not.toContain(refusal.leaked);
        expect(
          plain.stdout
            .split("\n")
            .filter((line) => line.includes("birthdays-unavailable")),
        ).toEqual([`- (birthdays-unavailable): ${detail}`]);

        const json = spawnCliJson(consumerCliPath, args, { extraEnv });
        expect(json.exitCode, `${json.stderr}${json.stdout}`).toBe(0);
        expect(`${json.stdout}${json.stderr}`).not.toContain(refusal.leaked);
        const envelope = readObject(
          parseJson(json.stdout, "chapter apply --json"),
          "envelope",
          (r) => r,
        );
        const result = readObject(envelope["result"], "result", (r) => r);
        const data = readObject(result["data"], "data", (r) => r);
        expect(data["findings"]).toEqual([
          {
            path: "wiki/people/ada-mercer.md",
            check: "view",
            kind: "birthdays-unavailable",
            detail,
          },
        ]);
      }
    },
    testTimeoutForCommands(10),
  );

  test(
    "a reader whose resolved row throws when read still completes the apply with birthdays-unavailable",
    async () => {
      const { outcome } = await applyWithReader(() =>
        Promise.resolve([
          {
            contactSource: "google-contacts",
            get date(): string {
              throw new Error(contactLikeErrorText);
            },
          },
        ]),
      );
      expect(outcome.envelope.message).not.toContain(contactLikeErrorText);
      const data = readObject(outcome.envelope.result.data, "data", (r) => r);
      expect(data["findings"]).toEqual([
        {
          path: "wiki/people/ada-mercer.md",
          check: "view",
          kind: "birthdays-unavailable",
          detail:
            "Birthdays reader returned rows that threw when read. Coming up was left without fresh birthday rows. Repair: fix the contacts birthdays reader, then run brief refresh --wiki <root> --record person_ada.",
        },
      ]);
    },
    testTimeoutForCommands(3),
  );
});
