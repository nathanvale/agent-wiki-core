import { readRootedFile } from "agent-cli-kernel/rooted-file";

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

export type BoundedFileRead =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string };

export function readBoundedUtf8File(
  root: string,
  relativePath: string,
  limitBytes: number,
): BoundedFileRead {
  let read: ReturnType<typeof readRootedFile>;
  try {
    read = readRootedFile(root, relativePath, limitBytes);
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (read.kind === "missing") return { ok: false, reason: "missing" };
  if (read.kind === "refused") return { ok: false, reason: read.reason };
  try {
    return { ok: true, text: strictUtf8.decode(read.bytes) };
  } catch {
    return { ok: false, reason: "invalid-utf8" };
  }
}
