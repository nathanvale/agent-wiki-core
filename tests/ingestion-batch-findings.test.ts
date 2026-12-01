import { describe, expect, test } from "bun:test";
import { batchContract, checkBatch } from "agent-wiki-core/ingestion";
import type {
  BatchFinding,
  IngestionDeclarations,
} from "agent-wiki-core/ingestion";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  fictionalEmail,
  fictionalPhone,
  fixtureNames,
  ownWordsBatch,
  positionsAndKinds,
  readFixture,
} from "./support/ingestion.ts";
import { parserOnlyCases } from "./support/ingestion-cases.ts";

const acceptsOracle = { version: 1, addition: 0 };

function findingsOf(
  raw: unknown,
  declarations: IngestionDeclarations = exampleDeclarationsOracle,
): readonly BatchFinding[] {
  const checked = checkBatch(raw, declarations);
  if (checked.ok) return [];
  expect<unknown>(checked.accepts).toEqual(acceptsOracle);
  return checked.findings;
}

const invalidFixtureFindingsOracle: Readonly<
  Record<string, readonly string[]>
> = {
  "instant-with-microseconds.json": ["items.0.occurred instant"],
  "instant-without-seconds.json": ["window.from instant"],
  "name-shape.json": [
    "items.0.channel shape",
    "items.0.kind shape",
    "items.0.locator shape",
    "source shape",
  ],
  "record-control-character.json": ["records.0 shape"],
  "refers-to-date-shape.json": ["items.0.refersTo.from shape"],
  "unknown-keys.json": ["$ unknown-key"],
  "version-2.json": ["version version"],
};

describe("spec A check 3: each invalid batch gives exactly its expected findings", () => {
  test("each shipped invalid fixture gives exactly its findings", () => {
    expect(fixtureNames("invalid")).toEqual(
      Object.keys(invalidFixtureFindingsOracle),
    );
    for (const [name, expected] of Object.entries(invalidFixtureFindingsOracle))
      expect([
        name,
        positionsAndKinds(findingsOf(readFixture("invalid", name))),
      ]).toEqual([name, [...expected]]);
  });

  for (const row of parserOnlyCases)
    test(`parser-only finding: ${row.title}`, () => {
      expect(
        positionsAndKinds(findingsOf(row.batch, row.declarations)),
      ).toEqual([...row.expected]);
    });

  test("text over the 2,000 ceiling gives one text-too-long finding", () => {
    expect(
      positionsAndKinds(findingsOf(ownWordsBatch("x".repeat(2001)))),
    ).toEqual(["items.0.text text-too-long"]);
  });

  test("over-long text on a no-text kind gives text-not-allowed only", () => {
    expect(
      positionsAndKinds(
        findingsOf(
          chatBatch([chatItem("message-1", { text: "x".repeat(2001) })]),
        ),
      ),
    ).toEqual(["items.0.text text-not-allowed"]);
  });

  test("5,001 items give one too-many-items finding and the items are not examined", () => {
    const items = Array.from({ length: 5001 }, () =>
      chatItem("message-1", { occurred: "2026-12-25T00:00:00Z" }),
    );
    expect(positionsAndKinds(findingsOf(chatBatch(items)))).toEqual([
      "items too-many-items",
    ]);
  });

  test("a reversed window gives window-order and no outside-window finding", () => {
    expect(
      positionsAndKinds(
        findingsOf(
          chatBatch([chatItem("message-1")], {
            window: {
              from: "2026-11-08T00:00:00+11:00",
              through: "2026-11-01T00:00:00+11:00",
            },
          }),
        ),
      ),
    ).toEqual(["window window-order"]);
  });

  test("a bad-shape record ID beside an unlisted one gives both findings", () => {
    expect(
      positionsAndKinds(
        findingsOf(
          chatBatch(
            [chatItem("message-1", { record: "person_grace_example" })],
            { records: ["person_ada_example", "person_ada\nexample"] },
          ),
        ),
      ),
    ).toEqual(["items.0.record record-not-listed", "records.1 shape"]);
  });

  test("records that are not a usable list skip the listed-record finding", () => {
    expect(
      positionsAndKinds(
        findingsOf(chatBatch([chatItem("message-1")], { records: [] })),
      ),
    ).toEqual(["records shape"]);
  });

  test("a contact value in a string that also fails its shape gives both findings", () => {
    expect(
      positionsAndKinds(
        findingsOf(chatBatch([], { records: [` ${fictionalEmail}`] })),
      ),
    ).toEqual(["records.0 contact-value", "records.0 shape"]);
  });

  test("a contact value finding carries only a clean item ID and the result never holds a value", () => {
    const checked = checkBatch(
      chatBatch([
        chatItem(`thread ${fictionalPhone}`, { locator: "chat:message-1" }),
        chatItem("message-2", { locator: `chat:${fictionalEmail}` }),
      ]),
      exampleDeclarationsOracle,
    );
    expect<unknown>(checked).toEqual({
      ok: false,
      findings: [
        { position: "items.0.id", kind: "contact-value" },
        { position: "items.1.locator", kind: "contact-value", id: "message-2" },
      ],
      accepts: acceptsOracle,
    });
    const printed = JSON.stringify(checked);
    for (const fragment of ["0491", "570", "ada@", "example.com", "thread"])
      expect([fragment, printed.includes(fragment)]).toEqual([fragment, false]);
  });

  test("findings never echo item text, a locator, an unknown key or an input value", () => {
    const checked = checkBatch(
      {
        ...chatBatch([
          chatItem("message-1", {
            text: "private words",
            locator: "chat:private-place",
            secretKey: "private value",
          }),
        ]),
        version: 7,
        otherSecret: true,
      },
      exampleDeclarationsOracle,
    );
    const printed = JSON.stringify(checked);
    for (const fragment of ["private", "secretKey", "otherSecret", "7"])
      expect([fragment, printed.includes(fragment)]).toEqual([fragment, false]);
    expect(positionsAndKinds(checked.ok ? [] : checked.findings)).toEqual([
      "$ unknown-key",
      "items.0 unknown-key",
      "items.0.text text-not-allowed",
      "version version",
    ]);
  });

  test("every fault in one batch is reported together", () => {
    expect(
      positionsAndKinds(
        findingsOf({
          ...chatBatch([
            chatItem("message-1", { kind: "voice-note", extra: true }),
            chatItem("message-1", { occurred: "2026-12-01T00:00:00+11:00" }),
          ]),
          version: 3,
        }),
      ),
    ).toEqual([
      "items.0 unknown-key",
      "items.0.kind undeclared-kind",
      "items.1.id duplicate-id",
      "items.1.occurred outside-window",
      "version version",
    ]);
  });

  test("the exported contract names version 1, addition 0", () => {
    expect<unknown>(batchContract).toEqual(acceptsOracle);
  });
});
