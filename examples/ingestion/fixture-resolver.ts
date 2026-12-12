import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import type { ReadIdentityOutcome } from "agent-wiki-core/connector-kit";
import { opaqueBytes } from "agent-wiki-core/ingestion";
import type {
  OriginalOutcome,
  OriginalResolver,
} from "agent-wiki-core/ingestion";

const maxFixtureBytes = 65536;

export function readOpaqueV1Identity(
  locator: string,
  pattern: RegExp,
): ReadIdentityOutcome {
  const match = pattern.exec(locator);
  const versionText = match?.[1];
  const code = match?.[2];
  if (versionText === undefined || code === undefined) {
    return { status: "malformed" };
  }
  const version = Number(versionText);
  if (!Number.isSafeInteger(version) || version !== 1) {
    return { status: "version-unknown" };
  }
  const decoded = opaqueBytes(code);
  if (!decoded.ok) {
    return { status: "malformed" };
  }
  try {
    const identity = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(decoded.bytes);
    return { status: "ok", identity };
  } catch (error) {
    void error;
    return { status: "malformed" };
  }
}

function readBoundedUtf8Fd(fd: number): string | null {
  const stats = fstatSync(fd);
  if (!stats.isFile() || stats.size > maxFixtureBytes) {
    return null;
  }
  const buffer = new Uint8Array(maxFixtureBytes + 1);
  let offset = 0;
  while (offset < buffer.byteLength) {
    const bytesRead = readSync(
      fd,
      buffer,
      offset,
      buffer.byteLength - offset,
      null,
    );
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  if (offset > maxFixtureBytes) {
    return null;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      buffer.subarray(0, offset),
    );
  } catch (error) {
    void error;
    return null;
  }
}

function readBoundedFixtureText(fixturePath: string): string | null {
  let fd: number;
  try {
    fd = openSync(
      fixturePath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    void error;
    return null;
  }
  try {
    return readBoundedUtf8Fd(fd);
  } catch (error) {
    void error;
    return null;
  } finally {
    closeSync(fd);
  }
}

function parsePairEntries(
  text: string,
  idField: string,
  textField: string,
): ReadonlyMap<string, string> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    void error;
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const entries = new Map<string, string>();
  for (const raw of parsed) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return null;
    }
    const id: unknown = Reflect.get(raw, idField);
    const body: unknown = Reflect.get(raw, textField);
    if (typeof id !== "string" || typeof body !== "string") {
      return null;
    }
    if (entries.has(id)) return null;
    entries.set(id, body);
  }
  return entries;
}

type FixtureOriginalInput = {
  readonly fixturePath: string;
  readonly idField: string;
  readonly textField: string;
  readonly readIdentity: (locator: string) => ReadIdentityOutcome;
};

export function createFixtureOriginalResolver(
  input: FixtureOriginalInput,
): OriginalResolver {
  return (locator: string): Promise<OriginalOutcome> =>
    new Promise((resolve) => {
      resolve(fixtureOriginalOutcome(input, locator));
    });
}

function fixtureOriginalOutcome(
  input: FixtureOriginalInput,
  locator: string,
): OriginalOutcome {
  const read = input.readIdentity(locator);
  if (read.status === "version-unknown") {
    return { status: "version-unknown" };
  }
  if (read.status === "malformed") {
    return { status: "not-found" };
  }
  const rawText = readBoundedFixtureText(input.fixturePath);
  if (rawText === null) {
    return { status: "unavailable" };
  }
  const entries = parsePairEntries(rawText, input.idField, input.textField);
  if (entries === null) {
    return { status: "unavailable" };
  }
  const match = entries.get(read.identity);
  if (match === undefined) {
    return { status: "not-found" };
  }
  return { status: "found", text: match };
}
