import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
  writeFileSync(
    join(wiki, "family-table.json"),
    `${JSON.stringify(familyTable, null, 2)}\n`,
  );
  writeFileSync(
    join(wiki, "item-store-id.json"),
    `${JSON.stringify({ version: 1, storeId }, null, 2)}\n`,
  );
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
  writeFileSync(
    join(wiki, "people-list.json"),
    `${JSON.stringify({ version: 1, rows }, null, 2)}\n`,
  );
  return wiki;
}

if (import.meta.main) {
  const [action, scratch] = process.argv.slice(2);
  if (action === undefined || scratch === undefined) {
    throw new Error("Usage: verify-party-key-fixture.ts <action> <scratch>");
  }

  if (action === "init-one") {
    const wiki = writeBaseWiki(scratch);
    writeFileSync(
      join(wiki, "people-list.json"),
      `${JSON.stringify(
        { version: 1, rows: [{ party: partyA, record: "person_ada_example" }] },
        null,
        2,
      )}\n`,
    );
    const batch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "verify-h1-msg-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h1-msg-1",
          occurred: "2025-12-02T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h1-msg-2",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h1-msg-2",
          occurred: "2025-12-04T15:00:00Z",
          channel: "direct",
        },
      ],
    };
    writeFileSync(
      join(scratch, "batch.json"),
      `${JSON.stringify(batch, null, 2)}\n`,
    );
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
  } else if (action === "remove-people-list") {
    rmSync(join(scratch, "wiki", "people-list.json"), { force: true });
  } else if (action === "restore-people-list") {
    writeFileSync(
      join(scratch, "wiki", "people-list.json"),
      `${JSON.stringify(
        { version: 1, rows: [{ party: partyA, record: "person_ada_example" }] },
        null,
        2,
      )}\n`,
    );
  } else if (action === "write-invalid-people-list") {
    writeFileSync(
      join(scratch, "wiki", "people-list.json"),
      `${JSON.stringify(
        {
          version: 1,
          rows: [{ party: "not-a-party-key", record: "person_ada_example" }],
        },
        null,
        2,
      )}\n`,
    );
  } else if (action === "init-two") {
    writeTwoRecordWiki(scratch, [
      { party: partyA, record: "person_ada_example" },
    ]);
    const batchOne = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-10-01T00:00:00+01:00",
        through: "2025-11-15T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "verify-h2-msg-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h2-msg-1",
          occurred: "2025-10-10T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    const batchTwo = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-11-15T00:00:00Z",
        through: "2026-01-01T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "verify-h2-msg-2",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h2-msg-2",
          occurred: "2025-12-05T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    writeFileSync(
      join(scratch, "batch-1.json"),
      `${JSON.stringify(batchOne, null, 2)}\n`,
    );
    writeFileSync(
      join(scratch, "batch-2.json"),
      `${JSON.stringify(batchTwo, null, 2)}\n`,
    );
  } else if (action === "repoint-people-list") {
    writeFileSync(
      join(scratch, "wiki", "people-list.json"),
      `${JSON.stringify(
        {
          version: 1,
          rows: [{ party: partyA, record: "person_grace_example" }],
        },
        null,
        2,
      )}\n`,
    );
  } else if (action === "init-three") {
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
    const batch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-10-01T00:00:00+01:00",
        through: "2026-01-01T00:00:00Z",
      },
      records: [],
      parties: [partyA, partyB],
      items: [
        {
          id: "verify-h3-before-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h3-before-1",
          occurred: "2025-10-10T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h3-exact-2",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h3-exact-2",
          occurred: "2025-11-15T00:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h3-after-3",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h3-after-3",
          occurred: "2025-12-05T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h3-unlinked-1",
          kind: "interaction",
          party: partyB,
          locator: "chat:verify-h3-unlinked-1",
          occurred: "2025-10-20T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h3-unlinked-2",
          kind: "interaction",
          party: partyB,
          locator: "chat:verify-h3-unlinked-2",
          occurred: "2025-12-10T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    writeFileSync(
      join(scratch, "batch.json"),
      `${JSON.stringify(batch, null, 2)}\n`,
    );
  } else if (action === "write-overlapping-people-list") {
    writeFileSync(
      join(scratch, "wiki", "people-list.json"),
      `${JSON.stringify(
        {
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
        },
        null,
        2,
      )}\n`,
    );
  } else if (action === "init-four") {
    writeTwoRecordWiki(scratch, [
      { party: partyA, record: "person_grace_example" },
    ]);
    const batch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-10-01T00:00:00Z",
        through: "2025-12-01T00:00:00Z",
      },
      records: ["person_grace_example"],
      parties: [partyA],
      items: [
        {
          id: "verify-h4-rec-1",
          kind: "interaction",
          record: "person_grace_example",
          locator: "chat:verify-h4-rec-1",
          occurred: "2025-10-10T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h4-rec-2",
          kind: "interaction",
          record: "person_grace_example",
          locator: "chat:verify-h4-rec-2",
          occurred: "2025-10-12T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h4-party-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h4-party-1",
          occurred: "2025-10-15T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h4-party-2",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h4-party-2",
          occurred: "2025-10-18T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h4-party-3",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h4-party-3",
          occurred: "2025-10-20T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    writeFileSync(
      join(scratch, "batch.json"),
      `${JSON.stringify(batch, null, 2)}\n`,
    );
  } else if (action === "delete-grace-note") {
    rmSync(join(scratch, "wiki", "wiki", "people", "grace-example.md"), {
      force: true,
    });
  } else if (action === "file-grace-note") {
    writeFileSync(
      join(scratch, "wiki", "wiki", "people", "grace-example.md"),
      personNote("person_grace_example", "Grace Example"),
    );
  } else if (action === "init-five") {
    writeTwoRecordWiki(scratch, [
      { party: partyA, record: "person_ada_example" },
    ]);
    const validBatch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: ["person_ada_example"],
      parties: [partyA, partyB],
      items: [
        {
          id: "verify-h5-rec-1",
          kind: "interaction",
          record: "person_ada_example",
          locator: "chat:verify-h5-rec-1",
          occurred: "2025-12-02T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h5-party-a-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:verify-h5-party-a-1",
          occurred: "2025-12-03T09:00:00Z",
          channel: "direct",
        },
        {
          id: "verify-h5-party-b-1",
          kind: "interaction",
          party: partyB,
          locator: "chat:verify-h5-party-b-1",
          occurred: "2025-12-04T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    const unknownRecordBatch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: ["person_unknown_example"],
      items: [
        {
          id: "verify-h5-unknown-1",
          kind: "interaction",
          record: "person_unknown_example",
          locator: "chat:verify-h5-unknown-1",
          occurred: "2025-12-02T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    writeFileSync(
      join(scratch, "batch.json"),
      `${JSON.stringify(validBatch, null, 2)}\n`,
    );
    writeFileSync(
      join(scratch, "unknown-record-batch.json"),
      `${JSON.stringify(unknownRecordBatch, null, 2)}\n`,
    );
  } else if (action === "init-six") {
    writeExampleFlowFixture(scratch, writeBaseWiki(scratch));
  } else {
    throw new Error(`Unknown action: ${action}`);
  }
}
