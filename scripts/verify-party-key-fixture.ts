import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { refusalDocsUrl, runEntry } from "./refusal-entry.ts";
import { writeExampleFlowFixture } from "./verify-party-key-example.ts";

const partyA =
  "pk1_a873f72d1f1a3d55acf3e43245f212956e431f95e01bc9a48598af6472ed68f2";
const partyB =
  "pk1_ef415f7950033fb6dfd17f790bd003f5803d12f88c22153d7c4d460d5bfbe853";
const storeId = "11111111-1111-4111-8111-111111111111";

const familyTable = {
  baseTag: "example-wiki",
  discoveryTags: ["general"],
  tagLimit: 2,
  summaryMaxLength: 200,
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/notes/"],
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
  ],
};

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function writePeopleList(scratch: string, rows: readonly unknown[]): void {
  writeJson(join(scratch, "wiki", "people-list.json"), { version: 1, rows });
}

function interaction(
  id: string,
  occurred: string,
  target: { readonly party: string } | { readonly record: string },
) {
  return {
    id,
    kind: "interaction",
    ...target,
    locator: `chat:${id}`,
    occurred,
    channel: "direct",
  };
}

function personNote(recordId: string, title: string): string {
  return [
    "---",
    "family: person",
    `title: "${title}"`,
    'summary: "Fictional person record."',
    'created: "2026-06-15"',
    "tags: [example-wiki]",
    `record_id: "${recordId}"`,
    "---",
    "",
    `# ${title}`,
    "",
    "## Overview",
    "",
    "Fictional overview.",
    "",
  ].join("\n");
}

function writeBaseWiki(scratch: string): string {
  const wiki = join(scratch, "wiki");
  mkdirSync(join(wiki, "wiki", "people"), { recursive: true });
  mkdirSync(join(wiki, "wiki", "inbox"), { recursive: true });
  mkdirSync(join(wiki, "wiki", "notes"), { recursive: true });
  writeJson(join(wiki, "family-table.json"), familyTable);
  writeJson(join(wiki, "item-store-id.json"), { version: 1, storeId });
  writeFileSync(
    join(wiki, "wiki", "people", "ada-example.md"),
    personNote("person_ada_example", "Ada Example"),
  );
  return wiki;
}

function writeTwoRecordWiki(scratch: string, rows: readonly unknown[]): string {
  const wiki = writeBaseWiki(scratch);
  writeFileSync(
    join(wiki, "wiki", "people", "grace-example.md"),
    personNote("person_grace_example", "Grace Example"),
  );
  writePeopleList(scratch, rows);
  return wiki;
}

const fixtureActions = new Map<string, (scratch: string) => void>([
  [
    "init-one",
    (scratch) => {
      writeBaseWiki(scratch);
      writePeopleList(scratch, [
        { party: partyA, record: "person_ada_example" },
      ]);
      writeJson(join(scratch, "batch.json"), {
        version: 1,
        source: "chat",
        window: {
          from: "2025-12-01T00:00:00Z",
          through: "2025-12-08T00:00:00Z",
        },
        records: [],
        parties: [partyA],
        items: [
          interaction("verify-h1-msg-1", "2025-12-02T09:00:00Z", {
            party: partyA,
          }),
          interaction("verify-h1-msg-2", "2025-12-04T15:00:00Z", {
            party: partyA,
          }),
        ],
      });
      const draft = [
        "---",
        'summary: "Ada is a friend from the allotment garden."',
        "---",
        "",
        "## Relationship",
        "",
        "### 2025-10 Q4 Oct to Dec · Winter messages",
        "",
        "1 Oct to 31 Dec 2025 · 2 texts · 3 gaps · approved by Ada",
        "",
        "- Observed: We exchanged two direct messages in early December.",
        "provenance: window 2025-10-01 to 2025-12-31 Europe/Lisbon; counted 2 texts; written episodes 2; other episodes 0; reflections 0; coverage gaps chat 2025-10-01 to 2025-11-30, chat 2025-12-08 to 2025-12-31, mail 2025-10-01 to 2025-12-31; read-through 2; evidence basis v2:sha256:0803c1ded5884b6629d98907ede1198aabb4427f3741a0a42709c87507711e16; claim evidence 1: chat:verify-h1-msg-1; approved 2026-06-15 by Ada",
        "",
      ].join("\n");
      writeFileSync(join(scratch, "draft.md"), draft);
    },
  ],
  [
    "remove-people-list",
    (scratch) => {
      rmSync(join(scratch, "wiki", "people-list.json"), { force: true });
    },
  ],
  [
    "restore-people-list",
    (scratch) => {
      writePeopleList(scratch, [
        { party: partyA, record: "person_ada_example" },
      ]);
    },
  ],
  [
    "write-invalid-people-list",
    (scratch) => {
      writePeopleList(scratch, [
        { party: "not-a-party-key", record: "person_ada_example" },
      ]);
    },
  ],
  [
    "init-two",
    (scratch) => {
      writeTwoRecordWiki(scratch, [
        { party: partyA, record: "person_ada_example" },
      ]);
      writeJson(join(scratch, "batch-1.json"), {
        version: 1,
        source: "chat",
        window: {
          from: "2025-10-01T00:00:00+01:00",
          through: "2025-11-15T00:00:00Z",
        },
        records: [],
        parties: [partyA],
        items: [
          interaction("verify-h2-msg-1", "2025-10-10T09:00:00Z", {
            party: partyA,
          }),
        ],
      });
      writeJson(join(scratch, "batch-2.json"), {
        version: 1,
        source: "chat",
        window: {
          from: "2025-11-15T00:00:00Z",
          through: "2026-01-01T00:00:00Z",
        },
        records: [],
        parties: [partyA],
        items: [
          interaction("verify-h2-msg-2", "2025-12-05T09:00:00Z", {
            party: partyA,
          }),
        ],
      });
    },
  ],
  [
    "repoint-people-list",
    (scratch) => {
      writePeopleList(scratch, [
        { party: partyA, record: "person_grace_example" },
      ]);
    },
  ],
  [
    "init-three",
    (scratch) => {
      writeTwoRecordWiki(scratch, [
        {
          party: partyA,
          record: "person_ada_example",
          through: "2025-11-15T00:00:00Z",
        },
        {
          party: partyA,
          record: "person_grace_example",
          from: "2025-11-15T00:00:00Z",
        },
      ]);
      writeJson(join(scratch, "batch.json"), {
        version: 1,
        source: "chat",
        window: {
          from: "2025-10-01T00:00:00+01:00",
          through: "2026-01-01T00:00:00Z",
        },
        records: [],
        parties: [partyA, partyB],
        items: [
          interaction("verify-h3-before-1", "2025-10-10T09:00:00Z", {
            party: partyA,
          }),
          interaction("verify-h3-exact-2", "2025-11-15T00:00:00Z", {
            party: partyA,
          }),
          interaction("verify-h3-after-3", "2025-12-05T09:00:00Z", {
            party: partyA,
          }),
          interaction("verify-h3-unlinked-1", "2025-10-20T09:00:00Z", {
            party: partyB,
          }),
          interaction("verify-h3-unlinked-2", "2025-12-10T09:00:00Z", {
            party: partyB,
          }),
        ],
      });
    },
  ],
  [
    "write-overlapping-people-list",
    (scratch) => {
      writePeopleList(scratch, [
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
      ]);
    },
  ],
  [
    "init-four",
    (scratch) => {
      writeTwoRecordWiki(scratch, [
        { party: partyA, record: "person_grace_example" },
      ]);
      writeJson(join(scratch, "batch.json"), {
        version: 1,
        source: "chat",
        window: {
          from: "2025-10-01T00:00:00Z",
          through: "2025-12-01T00:00:00Z",
        },
        records: ["person_grace_example"],
        parties: [partyA],
        items: [
          interaction("verify-h4-rec-1", "2025-10-10T09:00:00Z", {
            record: "person_grace_example",
          }),
          interaction("verify-h4-rec-2", "2025-10-12T09:00:00Z", {
            record: "person_grace_example",
          }),
          interaction("verify-h4-party-1", "2025-10-15T09:00:00Z", {
            party: partyA,
          }),
          interaction("verify-h4-party-2", "2025-10-18T09:00:00Z", {
            party: partyA,
          }),
          interaction("verify-h4-party-3", "2025-10-20T09:00:00Z", {
            party: partyA,
          }),
        ],
      });
    },
  ],
  [
    "delete-grace-note",
    (scratch) => {
      rmSync(join(scratch, "wiki", "wiki", "people", "grace-example.md"), {
        force: true,
      });
    },
  ],
  [
    "file-grace-note",
    (scratch) => {
      writeFileSync(
        join(scratch, "wiki", "wiki", "people", "grace-example.md"),
        personNote("person_grace_example", "Grace Example"),
      );
    },
  ],
  [
    "init-five",
    (scratch) => {
      writeTwoRecordWiki(scratch, [
        { party: partyA, record: "person_ada_example" },
      ]);
      writeJson(join(scratch, "batch.json"), {
        version: 1,
        source: "chat",
        window: {
          from: "2025-12-01T00:00:00Z",
          through: "2025-12-08T00:00:00Z",
        },
        records: ["person_ada_example"],
        parties: [partyA, partyB],
        items: [
          interaction("verify-h5-rec-1", "2025-12-02T09:00:00Z", {
            record: "person_ada_example",
          }),
          interaction("verify-h5-party-a-1", "2025-12-03T09:00:00Z", {
            party: partyA,
          }),
          interaction("verify-h5-party-b-1", "2025-12-04T09:00:00Z", {
            party: partyB,
          }),
        ],
      });
      writeJson(join(scratch, "unknown-record-batch.json"), {
        version: 1,
        source: "chat",
        window: {
          from: "2025-12-01T00:00:00Z",
          through: "2025-12-08T00:00:00Z",
        },
        records: ["person_unknown_example"],
        items: [
          interaction("verify-h5-unknown-1", "2025-12-02T09:00:00Z", {
            record: "person_unknown_example",
          }),
        ],
      });
    },
  ],
  [
    "init-six",
    (scratch) => {
      writeExampleFlowFixture(scratch, writeBaseWiki(scratch));
    },
  ],
]);

function main(): number {
  const [action, scratch] = process.argv.slice(2);
  if (action === undefined || scratch === undefined) {
    throw new Error("Usage: verify-party-key-fixture.ts <action> <scratch>");
  }
  const runAction = fixtureActions.get(action);
  if (runAction === undefined) {
    throw new Error(`Unknown action: ${action}`);
  }
  runAction(scratch);
  return 0;
}

if (import.meta.main)
  await runEntry(
    {
      check: "verify:party-key-fixture",
      repair:
        "pass a valid action and scratch folder, then rerun scripts/verify-party-key-fixture.ts.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    main,
  );
