import { familyFolderFor, placementOf } from "../family-table/rules.ts";
import type { FamilyTable } from "../family-table/rules.ts";
import type { RecordId } from "../note-surface/rules.ts";
import {
  decodeEntities,
  headerPattern,
  unixLineEndings,
} from "../shared/rules.ts";
import { textOrder } from "../shared/text/rules.ts";
import type { Note } from "../shared/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export type RecordIdRefusalKind = "empty-family" | "empty-title";

export type RecordIdOutcome =
  | { readonly ok: true; readonly recordId: RecordId }
  | {
      readonly ok: false;
      readonly kind: RecordIdRefusalKind;
      readonly detail: string;
    };

type NoteNameFindingKind =
  | "name-mismatch"
  | "note-in-subfolder"
  | "shared-note-name"
  | "replaced-by-unresolved"
  | "created-missing";

type NoteNameFinding = {
  readonly path: string;
  readonly kind: NoteNameFindingKind;
  readonly detail: string;
};

const datedPrefixPattern = /^\d{4}-\d{2}-\d{2}-/;
const inertHtmlPatterns: readonly string[] = [
  "<!--[\\s\\S]*?(?:-->|$)",
  "<\\?[\\s\\S]*?(?:\\?>|$)",
  "<!\\[CDATA\\[[\\s\\S]*?(?:\\]\\]>|$)",
  "<![\\s\\S]*?(?:>|$)",
];
const inertHtmlPattern = new RegExp(inertHtmlPatterns.join("|"), "g");
const levelOneHeadingPattern = /<h1(?:\s[^>]*)?>([\s\S]*?)<\/h1>/i;

export type NoteNameBytesOutcome =
  | { readonly ok: true; readonly bytes: number }
  | {
      readonly ok: false;
      readonly bytes: number;
      readonly limit: number;
      readonly repair: string;
    };

const posixFileNameByteLimit = 255;
const savedNameOverheadBytes = 41;

export const noteNameByteLimit =
  posixFileNameByteLimit - savedNameOverheadBytes;

function fileNameOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? path : path.slice(slash + 1);
}

export function checkNoteNameBytes(
  fileNameOrPath: string,
): NoteNameBytesOutcome {
  const fileName = fileNameOf(fileNameOrPath);
  const bytes = Buffer.byteLength(fileName, "utf8");
  if (bytes <= noteNameByteLimit) {
    return { ok: true, bytes };
  }
  return {
    ok: false,
    bytes,
    limit: noteNameByteLimit,
    repair: refusalLine({
      problem: `Note file name is ${String(bytes)} UTF-8 bytes, exceeding the safe limit of ${String(noteNameByteLimit)} bytes.`,
      repair: `shorten the note title so its file name is at most ${String(noteNameByteLimit)} UTF-8 bytes and run the command again.`,
    }),
  };
}

function isSubfolderPath(path: string): boolean {
  return path.split("/").length > 3;
}

export function firstHeading(text: string): string | null {
  const body = unixLineEndings(text.replace(/^\uFEFF/, "")).replace(
    headerPattern,
    "",
  );
  const html = Bun.markdown.html(body).replace(inertHtmlPattern, "");
  const matched = levelOneHeadingPattern.exec(html);
  if (matched === null) return null;
  const heading = decodeEntities(
    (matched[1] ?? "").replace(/<[^>]+>/g, ""),
  ).trim();
  return heading === "" ? null : heading;
}

export function noteTitle(note: Pick<Note, "title" | "text">): string | null {
  if (note.title !== null && note.title.trim() !== "") {
    return note.title.trim();
  }
  return firstHeading(note.text);
}

function normalisedTokensFrom(text: string): readonly string[] {
  const cleaned = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return cleaned === "" ? [] : cleaned.split(" ");
}

export function noteNameFromTitle(title: string): string {
  return normalisedTokensFrom(title).join("-");
}

const recordIdPattern = /^[a-z0-9]+(?:_[a-z0-9]+)+$/;

export function isRecordId(value: string): boolean {
  return recordIdPattern.test(value);
}

export function recordIdFromTitle(input: {
  readonly family: string;
  readonly title: string;
}): RecordIdOutcome {
  const familyTokens = normalisedTokensFrom(input.family);
  if (familyTokens.length === 0) {
    return {
      ok: false,
      kind: "empty-family",
      detail: refusalLine({
        problem: "Family name holds no letter or digit after normalisation.",
        repair: "pass a family name containing at least one letter or digit.",
      }),
    };
  }
  const titleTokens = normalisedTokensFrom(input.title);
  if (titleTokens.length === 0) {
    return {
      ok: false,
      kind: "empty-title",
      detail: refusalLine({
        problem: "Title holds no letter or digit after normalisation.",
        repair: "pass a title containing at least one letter or digit.",
      }),
    };
  }
  const recordId = `${familyTokens.join("_")}_${titleTokens.join("_")}`;
  if (!isRecordId(recordId)) {
    throw new Error(
      `Formed record ID ${JSON.stringify(recordId)} does not match the record ID shape.`,
    );
  }
  return {
    ok: true,
    recordId,
  };
}

function targetFolderFor(
  familyName: string | null,
  currentPath: string | null,
  table: FamilyTable,
): string | null {
  const currentPlacement =
    currentPath === null
      ? null
      : placementOf({ path: currentPath, family: familyName }, table);
  if (
    currentPlacement !== null &&
    (currentPlacement.kind === "family-free" ||
      currentPlacement.kind === "unfiled")
  ) {
    return currentPlacement.folder;
  }
  const familyFolder =
    familyName === null ? null : familyFolderFor(familyName, table);
  return familyFolder ?? currentPlacement?.folder ?? null;
}

function acceptedFileNames(
  noteNames: FamilyTable["noteNames"],
  name: string,
  created: string | null,
): { readonly undated: string; readonly dated: string | null } {
  const undated = `${name}.md`;
  const dated =
    noteNames === "dated-title" && created !== null
      ? `${created}-${name}.md`
      : null;
  return { undated, dated };
}

function expectedFileNameFor(
  noteNames: FamilyTable["noteNames"],
  title: string,
  currentPath: string | null,
  created: string | null,
): string | null {
  if (noteNames === "any" && currentPath !== null) {
    const current = fileNameOf(currentPath);
    if (current !== "") return current;
  }
  const name = noteNameFromTitle(title);
  if (name === "") return null;
  const { undated, dated } = acceptedFileNames(noteNames, name, created);
  if (dated === null || created === null) return undated;
  const current = currentPath === null ? null : fileNameOf(currentPath);
  if (current === undated) return undated;
  if (name === created || name.startsWith(`${created}-`)) return undated;
  if (current === null || datedPrefixPattern.test(current)) return dated;
  return undated;
}

export function expectedNotePath(
  input: {
    readonly family: string | null;
    readonly title: string;
    readonly currentPath?: string | null;
    readonly created?: string | null;
  },
  table: FamilyTable,
): string | null {
  const currentPath = input.currentPath ?? null;
  const folder = targetFolderFor(input.family, currentPath, table);
  if (folder === null) return null;
  const plannedPlacement = placementOf(
    { path: `${folder}note.md`, family: input.family },
    table,
  );
  const noteNames =
    plannedPlacement.effectiveFamily?.noteNames ?? table.noteNames;
  const fileName = expectedFileNameFor(
    noteNames,
    input.title,
    currentPath,
    input.created ?? null,
  );
  return fileName === null ? null : `${folder}${fileName}`;
}

function nameMismatchFinding(
  note: Note,
  noteNames: FamilyTable["noteNames"],
): NoteNameFinding | null {
  if (noteNames === "any") return null;
  const title = noteTitle(note);
  if (title === null) return null;
  const name = noteNameFromTitle(title);
  if (name === "") return null;
  const actual = fileNameOf(note.path);
  const { undated, dated } = acceptedFileNames(noteNames, name, note.created);
  if (actual === undated || (dated !== null && actual === dated)) return null;
  const expectedDetail =
    dated !== null ? `"${undated}" or "${dated}"` : `"${undated}"`;
  return {
    path: note.path,
    kind: "name-mismatch",
    detail: `Note file name "${actual}" does not match expected ${expectedDetail}.`,
  };
}

export function noteNameFindings(
  note: Note,
  table: FamilyTable,
): NoteNameFinding[] {
  const placement = placementOf(note, table);
  if (placement.kind === "unfiled") return [];

  const findings: NoteNameFinding[] = [];
  if (
    (placement.kind === "family-folder" || placement.kind === "family-free") &&
    isSubfolderPath(note.path)
  ) {
    findings.push({
      path: note.path,
      kind: "note-in-subfolder",
      detail: `Note sits in a subfolder below ${placement.folder}.`,
    });
  }

  const noteNames = placement.effectiveFamily?.noteNames ?? table.noteNames;
  const mismatch = nameMismatchFinding(note, noteNames);
  if (mismatch !== null) findings.push(mismatch);

  return findings;
}

export function noteNameNotApplicableCount(
  records: readonly Note[],
  table: FamilyTable,
): number {
  let count = 0;
  for (const note of records) {
    const placement = placementOf(note, table);
    if (placement.kind === "unfiled") continue;
    const noteNames = placement.effectiveFamily?.noteNames ?? table.noteNames;
    if (noteNames === "any") continue;
    if (noteTitle(note) === null) count += 1;
  }
  return count;
}

function sharedNoteNameFindings(
  byName: ReadonlyMap<string, readonly Note[]>,
  replacedByTargets: ReadonlySet<string>,
  table: FamilyTable,
): NoteNameFinding[] {
  const findings: NoteNameFinding[] = [];
  for (const [nameKey, group] of byName) {
    if (group.length < 2) continue;
    if (!table.uniqueNoteNames && !replacedByTargets.has(nameKey)) continue;
    const sorted = group.toSorted((left, right) =>
      textOrder(left.path, right.path),
    );
    const first = sorted[0];
    if (first === undefined) continue;
    const paths = sorted.map((note) => note.path);
    findings.push({
      path: first.path,
      kind: "shared-note-name",
      detail: `shared note name ${fileNameOf(first.path)}: ${paths.join(", ")}`,
    });
  }
  return findings;
}

function recordMissingCreated(
  note: Pick<Note, "path" | "created">,
  table: FamilyTable,
  missingPaths: Set<string>,
): void {
  if (!table.createdRequired && note.created === null) {
    missingPaths.add(note.path);
  }
}

function replacedByFindingFor(
  source: Pick<Note, "path" | "created" | "replacedBy">,
  matches: readonly Pick<Note, "path" | "created">[],
  table: FamilyTable,
  missingCreatedPaths: Set<string>,
): NoteNameFinding | null {
  const targetName = source.replacedBy ?? "";
  if (matches.length === 0) {
    recordMissingCreated(source, table, missingCreatedPaths);
    return {
      path: source.path,
      kind: "replaced-by-unresolved",
      detail: `replaced_by target "${targetName}" does not match any filed note.`,
    };
  }
  if (matches.length > 1) {
    recordMissingCreated(source, table, missingCreatedPaths);
    return {
      path: source.path,
      kind: "replaced-by-unresolved",
      detail: `replaced_by target "${targetName}" matches multiple filed notes.`,
    };
  }
  const target = matches[0];
  if (target === undefined || target.path === source.path) {
    recordMissingCreated(source, table, missingCreatedPaths);
    return {
      path: source.path,
      kind: "replaced-by-unresolved",
      detail: `replaced_by target "${targetName}" cannot point to the note itself.`,
    };
  }
  if (source.created === null || target.created === null) {
    recordMissingCreated(source, table, missingCreatedPaths);
    recordMissingCreated(target, table, missingCreatedPaths);
    return {
      path: source.path,
      kind: "replaced-by-unresolved",
      detail: `replaced_by target "${targetName}" cannot be ordered without created dates on both notes.`,
    };
  }
  if (target.created < source.created) {
    return {
      path: source.path,
      kind: "replaced-by-unresolved",
      detail: `replaced_by target "${targetName}" (${target.created}) is earlier than this note (${source.created}).`,
    };
  }
  return null;
}

export function replacedByFinding(input: {
  readonly source: Pick<Note, "path" | "family" | "created" | "replacedBy">;
  readonly records: readonly Note[];
  readonly table: FamilyTable;
}): NoteNameFinding | null {
  if (input.source.replacedBy === null) return null;
  const targetKey = input.source.replacedBy.toLowerCase();
  const matches: Pick<Note, "path" | "created">[] = input.records.filter(
    (note) =>
      note.path !== input.source.path &&
      placementOf(note, input.table).kind !== "unfiled" &&
      fileNameOf(note.path).toLowerCase() === targetKey,
  );
  if (
    placementOf(input.source, input.table).kind !== "unfiled" &&
    fileNameOf(input.source.path).toLowerCase() === targetKey
  ) {
    matches.push(input.source);
  }
  return replacedByFindingFor(input.source, matches, input.table, new Set());
}

export function sharedNoteNamePath(
  records: readonly Note[],
  table: FamilyTable,
  plannedPath: string,
): string | null {
  const plannedKey = fileNameOf(plannedPath).toLowerCase();
  const filed = records.filter(
    (note) => placementOf(note, table).kind !== "unfiled",
  );
  const isReplacedByTarget = filed.some(
    (note) => note.replacedBy?.toLowerCase() === plannedKey,
  );
  if (!table.uniqueNoteNames && !isReplacedByTarget) return null;
  const conflicting = filed
    .filter(
      (note) =>
        note.path !== plannedPath &&
        fileNameOf(note.path).toLowerCase() === plannedKey,
    )
    .map((note) => note.path)
    .toSorted(textOrder);
  return conflicting[0] ?? null;
}

export function crossRecordNoteNameFindings(
  records: readonly Note[],
  table: FamilyTable,
): NoteNameFinding[] {
  const filed = records.filter(
    (note) => placementOf(note, table).kind !== "unfiled",
  );
  const byName = new Map<string, Note[]>();
  const replacedByTargets = new Set<string>();
  for (const note of filed) {
    const key = fileNameOf(note.path).toLowerCase();
    const list = byName.get(key) ?? [];
    list.push(note);
    byName.set(key, list);
    if (note.replacedBy !== null) {
      replacedByTargets.add(note.replacedBy.toLowerCase());
    }
  }

  const findings: NoteNameFinding[] = sharedNoteNameFindings(
    byName,
    replacedByTargets,
    table,
  );
  const missingCreatedPaths = new Set<string>();

  for (const source of filed) {
    if (source.replacedBy === null) continue;
    const matches = byName.get(source.replacedBy.toLowerCase()) ?? [];
    const finding = replacedByFindingFor(
      source,
      matches,
      table,
      missingCreatedPaths,
    );
    if (finding !== null) findings.push(finding);
  }

  for (const path of missingCreatedPaths) {
    findings.push({
      path,
      kind: "created-missing",
      detail:
        "Missing or invalid ISO created date (YYYY-MM-DD) required for replaced_by ordering.",
    });
  }

  return findings.toSorted(
    (left, right) =>
      textOrder(left.path, right.path) || textOrder(left.kind, right.kind),
  );
}
