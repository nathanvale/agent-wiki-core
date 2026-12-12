import { readFileSync } from "node:fs";
import { checkBatch } from "../../src/ingestion/batch/rules.ts";
import type { BatchV1 } from "../../src/ingestion/batch/rules.ts";
import type { ItemStoreSelection } from "../../src/shared/item-store/identity.ts";
import { writeBatchToItemStore } from "../../src/shared/item-store/push.ts";
import { exampleDeclarationsOracle } from "../support/ingestion.ts";
import { parseJsonRecord, readObject, readString } from "../support/json.ts";

type WriterRequest = {
  readonly selection: ItemStoreSelection;
  readonly batch: BatchV1;
  readonly operationId: string;
};

function parseRequest(filePath: string): WriterRequest {
  const root = parseJsonRecord(readFileSync(filePath, "utf8"), filePath);
  const selection = readObject(root["selection"], "selection", (record) => ({
    storeId: readString(record["storeId"], "selection.storeId"),
    folder: readString(record["folder"], "selection.folder"),
    path: readString(record["path"], "selection.path"),
  }));
  const checked = checkBatch(root["batch"], exampleDeclarationsOracle);
  if (!checked.ok) {
    throw new Error(
      `Invalid batch in writer request: ${JSON.stringify(checked.findings)}`,
    );
  }
  const operationId = readString(root["operationId"], "operationId");
  return { selection, batch: checked.value, operationId };
}

function runWriter(requestPath: string | undefined): number {
  if (requestPath === undefined) {
    process.stderr.write("Missing writer request path.\n");
    return 2;
  }

  const request = parseRequest(requestPath);
  const startedAt = performance.now();
  const written = writeBatchToItemStore(
    request.selection,
    request.batch,
    request.operationId,
    new Date().toISOString(),
  );
  const durationMilliseconds = Math.round(performance.now() - startedAt);
  if (written.kind === "ok") {
    process.stdout.write(
      `${JSON.stringify({
        ok: true,
        operationId: request.operationId,
        added: written.value.reply.added,
        readThrough: written.value.reply.readThrough,
        durationMilliseconds,
      })}\n`,
    );
    return 0;
  }
  const busy = written.kind === "refused" && written.reason === "busy";
  const code = written.kind === "refused" ? written.reason : written.kind;
  process.stdout.write(
    `${JSON.stringify({
      ok: false,
      operationId: request.operationId,
      busy,
      code,
      durationMilliseconds,
    })}\n`,
  );
  return busy ? 3 : 1;
}

if (import.meta.main) {
  process.exitCode = runWriter(process.argv[2]);
}
