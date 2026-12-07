import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

type SecretReadFailure = "missing" | "unreadable" | "permissions" | "format";

export type SecretReadOutcome =
  | { readonly ok: true; readonly secret: Uint8Array }
  | { readonly ok: false; readonly reason: SecretReadFailure };

type KeychainSecretGet = (options: {
  readonly service: string;
  readonly name: string;
}) => Promise<string | null>;

type KeychainSecretOptions = {
  readonly service: string;
  readonly name: string;
  readonly get?: KeychainSecretGet;
};

type SecretFileOps = {
  readonly openSync?: typeof openSync;
  readonly fstatSync?: typeof fstatSync;
  readonly readSync?: typeof readSync;
  readonly closeSync?: typeof closeSync;
};

const lowerHex64Pattern = /^[0-9a-f]{64}$/;
const maxSecretFileBytes = 65;

function errorCodeOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const code: unknown = Reflect.get(error, "code");
  return typeof code === "string" ? code : null;
}

export function decodePartyKeySecret(text: string): SecretReadOutcome {
  const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
  if (!lowerHex64Pattern.test(trimmed)) {
    return { ok: false, reason: "format" };
  }
  const secret = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) {
    secret[index] = Number.parseInt(
      trimmed.slice(index * 2, index * 2 + 2),
      16,
    );
  }
  return { ok: true, secret };
}

export async function readPartyKeySecretFromKeychain(
  options: KeychainSecretOptions,
): Promise<SecretReadOutcome> {
  const get =
    options.get ??
    ((request: { readonly service: string; readonly name: string }) =>
      Bun.secrets.get(request));
  let value: string | null;
  try {
    value = await get({ service: options.service, name: options.name });
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (value === null) return { ok: false, reason: "missing" };
  return decodePartyKeySecret(value);
}

function readBoundedSecretFd(
  fd: number,
  fstat: typeof fstatSync,
  readFromFd: typeof readSync,
): SecretReadOutcome {
  const stats = fstat(fd);
  if (!stats.isFile()) return { ok: false, reason: "unreadable" };
  if ((stats.mode & 0o077) !== 0) return { ok: false, reason: "permissions" };
  if (stats.size > maxSecretFileBytes) return { ok: false, reason: "format" };

  const buffer = new Uint8Array(maxSecretFileBytes + 1);
  let offset = 0;
  while (offset < buffer.byteLength) {
    const read = readFromFd(
      fd,
      buffer,
      offset,
      buffer.byteLength - offset,
      null,
    );
    if (read === 0) break;
    offset += read;
  }
  if (offset > maxSecretFileBytes) return { ok: false, reason: "format" };

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(
      buffer.subarray(0, offset),
    );
  } catch (error) {
    if (error instanceof TypeError) return { ok: false, reason: "format" };
    throw error;
  }
  return decodePartyKeySecret(text);
}

export function readPartyKeySecretFromFile(
  filePath: string,
  ops?: SecretFileOps,
): SecretReadOutcome {
  const open = ops?.openSync ?? openSync;
  const fstat = ops?.fstatSync ?? fstatSync;
  const readFromFd = ops?.readSync ?? readSync;
  const close = ops?.closeSync ?? closeSync;
  let fd: number;
  try {
    fd = open(
      filePath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    return errorCodeOf(error) === "ENOENT"
      ? { ok: false, reason: "missing" }
      : { ok: false, reason: "unreadable" };
  }
  try {
    return readBoundedSecretFd(fd, fstat, readFromFd);
  } catch (error) {
    if (errorCodeOf(error) !== null) {
      return { ok: false, reason: "unreadable" };
    }
    throw error;
  } finally {
    close(fd);
  }
}
