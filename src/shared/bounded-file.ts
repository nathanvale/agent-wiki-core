import { basename, dirname, resolve } from "node:path";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { RootedRefusal } from "agent-cli-kernel/rooted-file";
import { errorCode } from "./rumdl-config.ts";

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });
const strictUtf8PreserveBom = new TextDecoder("utf-8", {
  fatal: true,
  ignoreBOM: true,
});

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
  const decoder =
    options?.rejectBom === true ? strictUtf8PreserveBom : strictUtf8;
  let text: string;
  try {
    text = decoder.decode(read.bytes);
  } catch (error) {
    void error;
    return { ok: false, reason: "invalid-utf8" };
  }
  if (options?.rejectBom === true && text.startsWith("\uFEFF")) {
    return { ok: false, reason: "utf8-bom" };
  }
  return { ok: true, text };
}

export function readDraftUtf8File(
  rawDraftPath: string,
  limitBytes: number,
  options?: { readonly rejectBom?: true },
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly message: string } {
  const trimmed = rawDraftPath.trim();
  const repair = `Repair: pass --draft one regular UTF-8 file of at most ${String(limitBytes)} bytes.`;
  if (trimmed === "") {
    return { ok: false, message: `Draft path cannot be blank. ${repair}` };
  }
  const absolute = resolve(trimmed);
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    limitBytes,
    options,
  );
  if (!read.ok) {
    const message =
      read.reason === "utf8-bom"
        ? "The draft file starts with a UTF-8 BOM. Repair: save the draft file as UTF-8 without a BOM and run the command again."
        : `The draft file cannot be read (${read.reason}). ${repair}`;
    return { ok: false, message };
  }
  return { ok: true, text: read.text };
}
