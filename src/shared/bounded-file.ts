import { basename, dirname, resolve } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { RootedRefusal } from "agent-cli-kernel/rooted-file";
import { errorCode } from "./rumdl-config.ts";
import { decodeUtf8 } from "./strict-text.ts";
import { refusalLine } from "./refusal-line.ts";

type BoundedFileRefusalReason =
  | RootedRefusal["reason"]
  | "missing"
  | "unreadable"
  | "invalid-utf8"
  | "utf8-bom";

type BoundedFileRead =
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      readonly reason: BoundedFileRefusalReason;
      readonly detail?: string;
    };

export function readBoundedUtf8File(
  root: string,
  relativePath: string,
  limitBytes: number,
  options?: { readonly rejectBom?: true },
): BoundedFileRead {
  let read: ReturnType<typeof readRootedFile>;
  try {
    read = readRootedFile(root, relativePath, limitBytes);
  } catch (error) {
    const code = errorCode(error);
    return code === undefined
      ? { ok: false, reason: "unreadable" }
      : { ok: false, reason: "unreadable", detail: code };
  }
  if (read.kind === "missing") return { ok: false, reason: "missing" };
  if (read.kind === "refused") return { ok: false, reason: read.reason };
  const decoded =
    options?.rejectBom === true
      ? decodeUtf8(read.bytes)
      : decodeUtf8(read.bytes, { stripByteOrderMark: true });
  if (decoded.kind !== "ok") {
    return { ok: false, reason: "invalid-utf8" };
  }
  if (options?.rejectBom === true && decoded.text.startsWith("\uFEFF")) {
    return { ok: false, reason: "utf8-bom" };
  }
  return { ok: true, text: decoded.text };
}

export const noteEditFileLimitBytes = 256 * 1024;

type BoundedInputFileRequest = {
  readonly rawPath: string;
  readonly flagName: string;
  readonly label: string;
  readonly limitBytes: number;
  readonly rejectBom?: true;
};

type BoundedInputFileRead =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly message: string };

export function readBoundedInputUtf8File(
  request: BoundedInputFileRequest,
): BoundedInputFileRead {
  const trimmed = request.rawPath.trim();
  const repair = `pass ${request.flagName} one regular UTF-8 file of at most ${String(request.limitBytes)} bytes.`;
  const capitalizedLabel =
    request.label.length > 0
      ? `${request.label.slice(0, 1).toUpperCase()}${request.label.slice(1)}`
      : "File";
  if (trimmed === "") {
    return {
      ok: false,
      message: refusalLine({
        problem: `${capitalizedLabel} path cannot be blank.`,
        repair,
      }),
    };
  }
  const absolute = resolve(trimmed);
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    request.limitBytes,
    request.rejectBom === true ? { rejectBom: true } : undefined,
  );
  if (!read.ok) {
    const message =
      read.reason === "utf8-bom"
        ? refusalLine({
            problem: `The ${request.label} file starts with a UTF-8 BOM.`,
            repair: `save the ${request.label} file as UTF-8 without a BOM and run the command again.`,
          })
        : refusalLine({
            problem: `The ${request.label} file cannot be read (${read.reason}).`,
            repair,
          });
    return { ok: false, message };
  }
  return { ok: true, text: read.text };
}

export function readDraftUtf8File(
  rawDraftPath: string,
  limitBytes: number,
  options?: { readonly rejectBom?: true },
): BoundedInputFileRead {
  return readBoundedInputUtf8File({
    rawPath: rawDraftPath,
    flagName: "--draft",
    label: "draft",
    limitBytes,
    ...(options?.rejectBom === true ? { rejectBom: true } : {}),
  });
}
