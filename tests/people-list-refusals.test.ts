import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index),
);
const secretHex = Buffer.from(fixedSecret).toString("hex");
const secretBase64 = Buffer.from(fixedSecret).toString("base64");
const fictionalPhone = "+61 491 570 156";
const fictionalEmail = "ada.example@example.com";

const derivedKey = partyKey({
  kind: "phone",
  handle: fictionalPhone,
  defaultCallingCode: "+61",
  secret: fixedSecret,
});
if (!derivedKey.ok) {
  throw new Error("Expected valid fictional party key.");
}
const partyA = derivedKey.key;

const fixedPlanClock = () => new Date(`${fixedTestDay}T12:00:00Z`);
const oneMiB = 1024 * 1024;

type RefusalCase = {
  readonly name: string;
  readonly content: string;
  readonly position: string;
  readonly kind: string;
  readonly leakValues: readonly string[];
};

const refusalCases: readonly RefusalCase[] = [
  {
    name: "unknown key on root",
    content: JSON.stringify({
      version: 1,
      extraSecretField: "LEAK_EXTRA_KEY_VAL",
      rows: [{ party: partyA, record: "person_ada_example" }],
    }),
    position: "$",
    kind: "unknown-key",
    leakValues: ["LEAK_EXTRA_KEY_VAL", partyA],
  },
  {
    name: "wrong version",
    content: JSON.stringify({
      version: 2,
      rows: [{ party: partyA, record: "person_ada_example" }],
    }),
    position: "version",
    kind: "version",
    leakValues: [partyA],
  },
  {
    name: "bad party key shape",
    content: JSON.stringify({
      version: 1,
      rows: [
        { party: "not-a-valid-party-key-value", record: "person_ada_example" },
      ],
    }),
    position: "rows.0.party",
    kind: "shape",
    leakValues: ["not-a-valid-party-key-value"],
  },
  {
    name: "bad record shape",
    content: JSON.stringify({
      version: 1,
      rows: [{ party: partyA, record: "  BAD_RECORD_SHAPE  " }],
    }),
    position: "rows.0.record",
    kind: "shape",
    leakValues: ["BAD_RECORD_SHAPE", partyA],
  },
  {
    name: "bad instant",
    content: JSON.stringify({
      version: 1,
      rows: [
        {
          party: partyA,
          record: "person_ada_example",
          from: "not-an-iso-instant",
        },
      ],
    }),
    position: "rows.0.from",
    kind: "instant",
    leakValues: ["not-an-iso-instant", partyA],
  },
  {
    name: "from equal to through",
    content: JSON.stringify({
      version: 1,
      rows: [
        {
          party: partyA,
          record: "person_ada_example",
          from: "2025-11-15T00:00:00Z",
          through: "2025-11-15T00:00:00Z",
        },
      ],
    }),
    position: "rows.0",
    kind: "date-order",
    leakValues: [partyA],
  },
  {
    name: "overlapping rows for one party key",
    content: JSON.stringify({
      version: 1,
      rows: [
        {
          party: partyA,
          record: "person_ada_example",
          through: "2025-11-20T00:00:00Z",
        },
        {
          party: partyA,
          record: "person_grace_example",
          from: "2025-11-15T00:00:00Z",
        },
      ],
    }),
    position: "rows.1",
    kind: "overlap",
    leakValues: [partyA, "person_ada_example", "person_grace_example"],
  },
  {
    name: "email contact value in record that also fails shape",
    content: JSON.stringify({
      version: 1,
      rows: [{ party: partyA, record: `  ${fictionalEmail}  ` }],
    }),
    position: "rows.0.record",
    kind: "contact-value",
    leakValues: [fictionalEmail, partyA],
  },
  {
    name: "phone contact value in record",
    content: JSON.stringify({
      version: 1,
      rows: [{ party: partyA, record: fictionalPhone }],
    }),
    position: "rows.0.record",
    kind: "contact-value",
    leakValues: [fictionalPhone, partyA],
  },
  {
    name: "not JSON",
    content: "{ not json at all: LEAK_RAW_JSON_TOKEN",
    position: "$",
    kind: "json",
    leakValues: ["LEAK_RAW_JSON_TOKEN"],
  },
];

function makeReadersCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      clock: fixedPlanClock,
    },
  });
}

function paddedPeopleList(targetBytes: number): string {
  const base = JSON.stringify({
    version: 1,
    rows: [{ party: partyA, record: "person_ada_example" }],
  });
  const paddingLength = targetBytes - Buffer.byteLength(base, "utf8");
  return `${base}${" ".repeat(paddingLength)}`;
}

async function runAllThreeReaders(
  cli: ReturnType<typeof makeReadersCli>,
  wiki: string,
) {
  const plan = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada_example",
  ]);
  const summary = await cli.inProcess([
    "item-store",
    "summary",
    "--wiki",
    wiki,
  ]);
  const family = await cli.inProcess(["family", "check", "--wiki", wiki]);
  return { plan, summary, family };
}

describe("spec H check 5: people list refusal conditions across chapter plan, item-store summary and family check", () => {
  for (const testCase of refusalCases) {
    test(`refuses ${testCase.name} with ${testCase.position} (${testCase.kind}) across all three readers`, async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote(
            "person_ada_example",
            "Ada Example",
          ),
          "wiki/people/grace-example.md": personNote(
            "person_grace_example",
            "Grace Example",
          ),
        },
      });
      writeFileSync(join(wiki, "people-list.json"), testCase.content);

      const cli = makeReadersCli(stateHome);
      const { plan, summary, family } = await runAllThreeReaders(cli, wiki);

      const expectedToken = `${testCase.position} (${testCase.kind})`;
      const messages: string[] = [];
      for (const outcome of [plan, summary, family]) {
        expect(outcome.kind).toBe("envelope");
        if (outcome.kind !== "envelope") continue;
        expect(outcome.envelope.result.causeCode).toBe(
          "DOMAIN_PRECONDITION_UNMET",
        );
        expect(outcome.envelope.result.data).toBeNull();
        expect(outcome.envelope.message).toContain(expectedToken);
        expect(outcome.envelope.message).toContain("Repair:");
        messages.push(outcome.envelope.message);
      }
      expect(messages).toHaveLength(3);
      expect(messages[1]).toBe(messages[0]);
      expect(messages[2]).toBe(messages[0]);
    });
  }

  test("accepts a people-list.json of exactly 1 MiB and refuses 1 MiB plus 1 byte across all three readers", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote(
          "person_ada_example",
          "Ada Example",
        ),
      },
    });
    const peopleListPath = join(wiki, "people-list.json");
    const exactContent = paddedPeopleList(oneMiB);
    expect(Buffer.byteLength(exactContent, "utf8")).toBe(oneMiB);
    writeFileSync(peopleListPath, exactContent);

    const cli = makeReadersCli(stateHome);
    const accepted = await runAllThreeReaders(cli, wiki);
    for (const outcome of [accepted.plan, accepted.summary, accepted.family]) {
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind !== "envelope") continue;
      expect(outcome.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    }

    const oversizedContent = paddedPeopleList(oneMiB + 1);
    expect(Buffer.byteLength(oversizedContent, "utf8")).toBe(oneMiB + 1);
    writeFileSync(peopleListPath, oversizedContent);

    const refused = await runAllThreeReaders(cli, wiki);
    const messages: string[] = [];
    for (const outcome of [refused.plan, refused.summary, refused.family]) {
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind !== "envelope") continue;
      expect(outcome.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(outcome.envelope.message).toContain("$ (unreadable)");
      expect(outcome.envelope.message).toContain("Repair:");
      messages.push(outcome.envelope.message);
    }
    expect(messages).toHaveLength(3);
    expect(messages[1]).toBe(messages[0]);
    expect(messages[2]).toBe(messages[0]);
  });
});

describe("spec H check 9: people list refusal messages leak no file values or party keys", () => {
  test(
    "refusal envelopes, stdout and stderr contain no value from people-list.json, party key, handle or secret",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote(
            "person_ada_example",
            "Ada Example",
          ),
        },
      });
      const cli = makeReadersCli(stateHome);
      const baseLeaks = [
        partyA,
        fictionalPhone,
        fictionalEmail,
        secretHex,
        secretBase64,
      ];

      for (const testCase of refusalCases) {
        writeFileSync(join(wiki, "people-list.json"), testCase.content);
        const { plan, summary, family } = await runAllThreeReaders(cli, wiki);
        const leaks = [...new Set([...baseLeaks, ...testCase.leakValues])];
        for (const [label, outcome] of [
          ["chapter plan", plan],
          ["item-store summary", summary],
          ["family check", family],
        ] as const) {
          expect(outcome.kind).toBe("envelope");
          if (outcome.kind !== "envelope") continue;
          expectNoLeak(JSON.stringify(outcome.envelope), leaks, {
            context: `${label} refusal (${testCase.name})`,
          });
        }
      }

      writeFileSync(
        join(wiki, "people-list.json"),
        JSON.stringify({
          version: 1,
          rows: [{ party: partyA, record: fictionalEmail }],
        }),
      );
      const extraEnv = {
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: `${fixedTestDay}T12:00:00Z`,
      };
      for (const args of [
        [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "person_ada_example",
          "--json",
        ],
        ["item-store", "summary", "--wiki", wiki, "--json"],
        ["family", "check", "--wiki", wiki, "--json"],
      ]) {
        const run = runFixtureProcess(stateHome, args, { extraEnv });
        expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(3);
        expectNoLeak(`${run.stdout}\n${run.stderr}`, baseLeaks, {
          context: `real process ${args.slice(0, 2).join(" ")} refusal`,
        });
      }
    },
    testTimeoutForCommands(3),
  );
});
