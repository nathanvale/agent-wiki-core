import { Database } from "bun:sqlite";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { storeUpgradeSteps } from "../../src/shared/item-store/database.ts";

function nextInteger(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1_664_525) + 1_013_904_223) >>> 0;
  return state.value;
}

function randomUuid(state: { value: number }): string {
  const part = (length: number): string => {
    let text = "";
    while (text.length < length) {
      text += nextInteger(state).toString(16).padStart(8, "0");
    }
    return text.slice(0, length);
  };
  return `${part(8)}-${part(4)}-4${part(3)}-a${part(3)}-${part(12)}`;
}

export const expectedStoreFormatVersion = 9;

export function writeEmptySqliteFile(storePath: string): void {
  const db = new Database(storePath, { create: true, readwrite: true });
  try {
    db.run("CREATE TABLE temp_init (id INTEGER PRIMARY KEY)");
    db.run("DROP TABLE temp_init");
  } finally {
    db.close();
  }
}

export function writeEmptyItemStore(
  storePath: string,
  storeId: string,
  formatVersion = expectedStoreFormatVersion,
): void {
  const db = new Database(storePath, { create: true, readwrite: true });
  try {
    for (const step of storeUpgradeSteps) {
      if (step.version > formatVersion) break;
      step.apply(db);
    }
    db.query("INSERT INTO meta (key, value) VALUES (?, ?)").run(
      "store_id",
      storeId,
    );
    db.query("INSERT INTO meta (key, value) VALUES (?, ?)").run(
      "fingerprint_algorithm",
      "1",
    );
    db.run(`PRAGMA user_version = ${String(formatVersion)}`);
  } finally {
    db.close();
  }
}

export function writeWrongIdentityStore(
  storePath: string,
  wrongStoreId: string,
  formatVersion = expectedStoreFormatVersion,
): void {
  const db = new Database(storePath, { create: true, readwrite: true });
  try {
    db.run("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    db.query("INSERT INTO meta (key, value) VALUES (?, ?)").run(
      "store_id",
      wrongStoreId,
    );
    db.query("INSERT INTO meta (key, value) VALUES (?, ?)").run(
      "fingerprint_algorithm",
      "1",
    );
    db.run(`PRAGMA user_version = ${String(formatVersion)}`);
  } finally {
    db.close();
  }
}

export function writeNewerFormatStore(
  storePath: string,
  formatVersion = expectedStoreFormatVersion + 1,
): void {
  const db = new Database(storePath, { create: true, readwrite: true });
  try {
    db.run(`PRAGMA user_version = ${String(formatVersion)}`);
  } finally {
    db.close();
  }
}

function writeMissingIdentityStore(storePath: string): void {
  const db = new Database(storePath, { create: true, readwrite: true });
  try {
    db.run("CREATE TABLE unrelated (id INTEGER PRIMARY KEY)");
  } finally {
    db.close();
  }
}

export function dropStoreTable(storePath: string, tableName: string): void {
  const db = new Database(storePath, { create: false, readwrite: true });
  try {
    db.run(`DROP TABLE "${tableName}"`);
  } finally {
    db.close();
  }
}

export function dropReceiptsColumn(storePath: string): void {
  const db = new Database(storePath, { create: false, readwrite: true });
  try {
    db.run("DROP TABLE receipts");
    db.run(
      "CREATE TABLE receipts (operation_id TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, batch_fingerprint TEXT NOT NULL, added INTEGER NOT NULL, revised INTEGER NOT NULL, unchanged INTEGER NOT NULL)",
    );
  } finally {
    db.close();
  }
}

export function setStoreEpochForTest(storePath: string, epoch: number): void {
  if (!Number.isInteger(epoch) || epoch < 0) {
    throw new Error(`Invalid test storeEpoch: ${String(epoch)}`);
  }
  const db = new Database(storePath, { create: false, readwrite: true });
  try {
    db.query(
      "INSERT INTO meta (key, value) VALUES ('store_epoch', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(String(epoch));
  } finally {
    db.close();
  }
  if (epoch > 0 && storePath.endsWith(".sqlite")) {
    writeFileSync(
      `${storePath.slice(0, -".sqlite".length)}.epoch-floor`,
      `${String(epoch)}\n`,
    );
  }
}

type GeneratedFaultCase = {
  readonly label: string;
  readonly expectedCauseCode:
    | "DOMAIN_PRECONDITION_UNMET"
    | "DOMAIN_INGESTION_HELD";
  readonly expectedCausePattern: RegExp;
  readonly seedBeforePush: boolean;
  readonly injectInsideTransaction: (
    storeFolder: string,
    storePath: string,
  ) => () => void;
};

const droppableTables = [
  "revisions",
  "coverage",
  "record_marks",
  "receipts",
  "block_entries",
  "pending_publications",
  "reopen_requests",
] as const;

export function generateInTransactionFaultCases(
  seed: number,
): readonly GeneratedFaultCase[] {
  const rng = { value: seed };
  const cases: GeneratedFaultCase[] = [];

  for (let round = 0; round < 3; round += 1) {
    const wrongId = randomUuid(rng);
    const newerVersion =
      expectedStoreFormatVersion + 1 + (nextInteger(rng) % 50);
    const corruptText = `corrupt-bytes-${String(nextInteger(rng))}`;
    const missingTable =
      droppableTables[nextInteger(rng) % droppableTables.length] ?? "revisions";

    cases.push(
      {
        label: `round ${String(round)}: read-only folder (0555) with no store file`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /not writable/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder) => {
          mkdirSync(folder, { recursive: true });
          chmodSync(folder, 0o555);
          return () => {
            chmodSync(folder, 0o755);
          };
        },
      },
      {
        label: `round ${String(round)}: read-only store file (0444)`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /not writable/i,
        seedBeforePush: true,
        injectInsideTransaction: (_folder, storePath) => {
          chmodSync(storePath, 0o444);
          return () => {
            chmodSync(storePath, 0o644);
          };
        },
      },
      {
        label: `round ${String(round)}: wrong store ID (${wrongId})`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /another store ID/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder, storePath) => {
          mkdirSync(folder, { recursive: true });
          writeWrongIdentityStore(storePath, wrongId);
          return () => {};
        },
      },
      {
        label: `round ${String(round)}: missing store identity`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /no store identity/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder, storePath) => {
          mkdirSync(folder, { recursive: true });
          writeMissingIdentityStore(storePath);
          return () => {};
        },
      },
      {
        label: `round ${String(round)}: newer store format version (${String(newerVersion)})`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /newer than this core/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder, storePath) => {
          mkdirSync(folder, { recursive: true });
          writeNewerFormatStore(storePath, newerVersion);
          return () => {};
        },
      },
      {
        label: `round ${String(round)}: corrupt store bytes`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /corrupt/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder, storePath) => {
          mkdirSync(folder, { recursive: true });
          writeFileSync(storePath, corruptText);
          return () => {};
        },
      },
      {
        label: `round ${String(round)}: missing required table (${missingTable})`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: new RegExp(
          `missing required table "${missingTable}"`,
          "i",
        ),
        seedBeforePush: true,
        injectInsideTransaction: (_folder, storePath) => {
          dropStoreTable(storePath, missingTable);
          return () => {};
        },
      },
      {
        label: `round ${String(round)}: missing required column (receipts.highest_arrival)`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /missing required column "highest_arrival"/i,
        seedBeforePush: true,
        injectInsideTransaction: (_folder, storePath) => {
          dropReceiptsColumn(storePath);
          return () => {};
        },
      },
    );
  }

  return cases;
}
