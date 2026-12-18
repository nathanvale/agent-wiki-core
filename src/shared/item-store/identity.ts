import { join } from "node:path";
import { readBoundedUtf8File } from "../bounded-file.ts";
import { refusalLine } from "../refusal-line.ts";

const itemStoreIdentityFile = "item-store-id.json";
const identityLimitBytes = 4096;
const lowerCaseUuidVersion4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type ItemStoreSelection = {
  readonly storeId: string;
  readonly folder: string;
  readonly path: string;
};

type ItemStoreSelected =
  | { readonly ok: true; readonly selection: ItemStoreSelection }
  | { readonly ok: false; readonly reason: string; readonly message: string };

const identityRepair = `create ${itemStoreIdentityFile} beside family-table.json, holding exactly "version": 1 and "storeId" (a lower-case UUID version 4). Never overwrite an existing one: a kept ID means the same store.`;

function unusable(reason: string): {
  readonly ok: false;
  readonly reason: string;
  readonly message: string;
} {
  return {
    ok: false,
    reason,
    message: refusalLine({
      problem: `${itemStoreIdentityFile} cannot be used (${reason}).`,
      repair: identityRepair,
    }),
  };
}

function storeIdFrom(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return null;
  const fields = new Map<string, unknown>(Object.entries(parsed));
  const storeId = fields.get("storeId");
  if (fields.size !== 2 || fields.get("version") !== 1) return null;
  return typeof storeId === "string" && lowerCaseUuidVersion4.test(storeId)
    ? storeId
    : null;
}

type ItemStoreIdRead =
  | { readonly ok: true; readonly storeId: string }
  | { readonly ok: false; readonly reason: string; readonly message: string };

export function readItemStoreId(wikiRoot: string): ItemStoreIdRead {
  const read = readBoundedUtf8File(
    wikiRoot,
    itemStoreIdentityFile,
    identityLimitBytes,
  );
  if (!read.ok) return unusable(read.reason);
  const storeId = storeIdFrom(read.text);
  if (storeId === null) return unusable("invalid");
  return { ok: true, storeId };
}

export function selectItemStore(
  wikiRoot: string,
  storeFolder: string,
): ItemStoreSelected {
  const identity = readItemStoreId(wikiRoot);
  if (!identity.ok) return identity;
  return {
    ok: true,
    selection: {
      storeId: identity.storeId,
      folder: storeFolder,
      path: join(storeFolder, `${identity.storeId}.sqlite`),
    },
  };
}
