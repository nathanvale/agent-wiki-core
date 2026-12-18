import { chmodSync, copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import type { PartyKeyOptions } from "agent-wiki-core/ingestion";
import { readPartyKeySecretFromFile } from "../examples/ingestion/party-key-secret.ts";
import { refusalDocsUrl, refusalLine, runEntry } from "./refusal-entry.ts";

const partyKeyExampleDocs = refusalDocsUrl({ page: "entry-refusal" });

const exampleSecretHex =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const linkedParty =
  "pk1_020e0d0e43e7650fce442e155a00d36cf1214025cb787c1f83f3dbc2e258afcf";
const unlinkedParty =
  "pk1_95e02f01cbf23ae2ae4f06011b3ec7c20681e0a19fc48e6779d9a28396d29af9";

export function writeExampleFlowFixture(scratch: string, wiki: string): void {
  const exampleDir = join(import.meta.dir, "..", "examples", "ingestion");
  copyFileSync(
    join(exampleDir, "item-store-id.json"),
    join(wiki, "item-store-id.json"),
  );
  copyFileSync(
    join(exampleDir, "people-list.json"),
    join(wiki, "people-list.json"),
  );
  const secretPath = join(scratch, "party-key-secret.hex");
  writeFileSync(secretPath, `${exampleSecretHex}\n`, { mode: 0o600 });
  chmodSync(secretPath, 0o600);
  const batch = {
    version: 1,
    source: "chat",
    window: {
      from: "2025-12-01T00:00:00Z",
      through: "2025-12-08T00:00:00Z",
    },
    records: [],
    parties: [linkedParty, unlinkedParty],
    items: [
      {
        id: "verify-h6-ada-1",
        kind: "interaction",
        party: linkedParty,
        locator: "chat:verify-h6-ada-1",
        occurred: "2025-12-02T09:00:00Z",
        channel: "direct",
      },
      {
        id: "verify-h6-ada-2",
        kind: "interaction",
        party: linkedParty,
        locator: "chat:verify-h6-ada-2",
        occurred: "2025-12-04T15:00:00Z",
        channel: "direct",
      },
      {
        id: "verify-h6-unlinked-1",
        kind: "interaction",
        party: unlinkedParty,
        locator: "chat:verify-h6-unlinked-1",
        occurred: "2025-12-05T10:00:00Z",
        channel: "direct",
      },
    ],
  };
  writeFileSync(
    join(scratch, "batch.json"),
    `${JSON.stringify(batch, null, 2)}\n`,
  );
}

function buildOptions(
  kind: string,
  handle: string,
  secret: Uint8Array,
  defaultCallingCode: string | undefined,
): PartyKeyOptions | null {
  if (kind === "phone") {
    if (defaultCallingCode === undefined || defaultCallingCode.length === 0) {
      return null;
    }
    return { kind: "phone", handle, defaultCallingCode, secret };
  }
  if (kind === "email" || kind === "name") {
    return { kind, handle, secret };
  }
  return null;
}

function runPartyKeyExample(argv: readonly string[]): number {
  if (argv.length > 4) {
    process.stderr.write(
      `${refusalLine({
        cause: `Too many arguments (got ${String(argv.length)}, expected 3 or 4).`,
        repair:
          "pass secret file, handle kind, handle and optional default calling code.",
        docs: partyKeyExampleDocs,
      })}\nUsage: verify-party-key-example.ts <secret-file> <phone|email|name> <handle> [default-calling-code]\n`,
    );
    return 2;
  }
  const [secretFile, kind, handle, defaultCallingCode] = argv;
  if (secretFile === undefined || kind === undefined || handle === undefined) {
    const missing =
      secretFile === undefined
        ? "secret file, handle kind and handle"
        : kind === undefined
          ? "handle kind and handle"
          : "handle";
    process.stderr.write(
      `${refusalLine({
        cause: `Missing required arguments (${missing}).`,
        repair:
          "pass secret file, handle kind, handle and optional default calling code.",
        docs: partyKeyExampleDocs,
      })}\nUsage: verify-party-key-example.ts <secret-file> <phone|email|name> <handle> [default-calling-code]\n`,
    );
    return 2;
  }
  const secretOutcome = readPartyKeySecretFromFile(secretFile);
  if (!secretOutcome.ok) {
    process.stderr.write(
      `${refusalLine({
        cause: `Secret cannot be read (${secretOutcome.reason}).`,
        repair:
          "pass an owner-only file (0600) holding 64 lower-case hexadecimal characters.",
        docs: partyKeyExampleDocs,
      })}\n`,
    );
    return 1;
  }
  const input = buildOptions(
    kind,
    handle,
    secretOutcome.secret,
    defaultCallingCode,
  );
  if (input === null) {
    process.stderr.write(
      `${refusalLine({
        cause: "Invalid handle kind or missing calling code.",
        repair: "pass phone (with calling code), email or name.",
        docs: partyKeyExampleDocs,
      })}\n`,
    );
    return 2;
  }
  const outcome = partyKey(input);
  if (!outcome.ok) {
    process.stderr.write(
      `${refusalLine({
        cause: `Party key refused (${outcome.unusable}).`,
        repair: "supply a valid handle and 32-byte secret.",
        docs: partyKeyExampleDocs,
      })}\n`,
    );
    return 1;
  }
  process.stdout.write(`${outcome.key}\n`);
  return 0;
}

if (import.meta.main)
  await runEntry(
    {
      check: "verify-party-key-example",
      repair:
        "pass secret file, handle kind, handle and optional default calling code, then rerun scripts/verify-party-key-example.ts.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    () => runPartyKeyExample(process.argv.slice(2)),
  );
