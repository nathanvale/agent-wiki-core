import { readRootedFile } from "agent-cli-kernel/rooted-file";
import type { FamilyTable } from "../../family-table/rules.ts";
import {
  archetypeTableFileName,
  archetypeTableLimitBytes,
} from "../../relationship/archetypes/table/rules.ts";
import { familyTableFileName } from "../../shared/family-table.ts";
import { refusalLine } from "../../shared/refusal-line.ts";
import { errorCode } from "../../shared/rumdl-config.ts";
import { decodeUtf8 } from "../../shared/strict-text.ts";
import { withRepair } from "../write.ts";
import { parseFamilyTableText } from "./rules.ts";

const familyTableLimitBytes = 4 * 1024 * 1024;

type TableReadOutcome =
  | { readonly kind: "present"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "refused"; readonly message: string };

type TableResolveOutcome<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly message: string };

type TableRoute =
  | "note edit plan"
  | "note edit apply"
  | "note record-id plan"
  | "note record-id apply";

function readRootedTableText(input: {
  readonly wikiRoot: string;
  readonly fileName: string;
  readonly limitBytes: number;
  readonly route: TableRoute;
}): TableReadOutcome {
  let read: ReturnType<typeof readRootedFile>;
  try {
    read = readRootedFile(input.wikiRoot, input.fileName, input.limitBytes);
  } catch (error) {
    const code = errorCode(error);
    const detail = code === undefined ? "unreadable" : code;
    return {
      kind: "refused",
      message: refusalLine({
        problem: `${input.fileName} cannot be read (${detail}).`,
        repair: `check file permissions on ${input.fileName} and run ${input.route} again.`,
      }),
    };
  }
  switch (read.kind) {
    case "missing":
      return { kind: "missing" };
    case "refused":
      return {
        kind: "refused",
        message: withRepair(
          read.message,
          `fix or replace ${input.fileName} and run ${input.route} again.`,
        ),
      };
    case "read": {
      const decoded = decodeUtf8(read.bytes, { stripByteOrderMark: true });
      if (decoded.kind === "ok") {
        return { kind: "present", text: decoded.text };
      }
      return {
        kind: "refused",
        message: refusalLine({
          problem: `${input.fileName} is not valid UTF-8.`,
          repair: `save ${input.fileName} as valid UTF-8 and run ${input.route} again.`,
        }),
      };
    }
    default: {
      const unhandled: never = read;
      return unhandled;
    }
  }
}

export function readEditFamilyTable(input: {
  readonly wikiRoot: string;
  readonly route: TableRoute;
}): TableResolveOutcome<{
  readonly table: FamilyTable;
  readonly text: string;
}> {
  const read = readRootedTableText({
    wikiRoot: input.wikiRoot,
    fileName: familyTableFileName,
    limitBytes: familyTableLimitBytes,
    route: input.route,
  });
  switch (read.kind) {
    case "missing":
      return {
        ok: false,
        message: refusalLine({
          problem: `${familyTableFileName} does not exist.`,
          repair: `create ${familyTableFileName} in the wiki root and run ${input.route} again.`,
        }),
      };
    case "refused":
      return { ok: false, message: read.message };
    case "present": {
      const parsed = parseFamilyTableText(read.text);
      if (!parsed.ok) return parsed;
      return {
        ok: true,
        value: { table: parsed.table, text: read.text },
      };
    }
    default: {
      const unhandled: never = read;
      return unhandled;
    }
  }
}

export function readOptionalArchetypeTableText(input: {
  readonly wikiRoot: string;
  readonly route: TableRoute;
}): TableResolveOutcome<string | undefined> {
  const read = readRootedTableText({
    wikiRoot: input.wikiRoot,
    fileName: archetypeTableFileName,
    limitBytes: archetypeTableLimitBytes,
    route: input.route,
  });
  switch (read.kind) {
    case "missing":
      return { ok: true, value: undefined };
    case "refused":
      return { ok: false, message: read.message };
    case "present":
      return { ok: true, value: read.text };
    default: {
      const unhandled: never = read;
      return unhandled;
    }
  }
}
