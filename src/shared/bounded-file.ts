import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { RootedRefusal } from "agent-cli-kernel/rooted-file";
import { errorCode } from "./rumdl-config.ts";

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

type BoundedFileRefusalReason =
  | RootedRefusal["reason"]
  | "missing"
  | "unreadable"
  | "invalid-utf8";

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
  try {
    return { ok: true, text: strictUtf8.decode(read.bytes) };
  } catch {
    return { ok: false, reason: "invalid-utf8" };
  }
}
