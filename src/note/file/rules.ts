import {
  placementOf,
  type Family,
  type FamilyTable,
} from "../../family-table/rules.ts";
import {
  renderFamilyFieldValue,
  selectFamily,
  selectFamilyVariant,
} from "../../family/template/rules.ts";
import {
  checkDescriptorValue,
  checkPersonSummaryFirstWord,
  familyOmitsTitle,
  headerKeyOrderFor,
  singleLineText,
} from "../../note-contract/header/rules.ts";
import {
  checkNoteNameBytes,
  expectedNotePath,
  firstHeading,
  isRecordId,
  recordIdFromTitle,
} from "../../note-name/rules.ts";
import type { RecordId } from "../../note-surface/rules.ts";
import type { RecordIdReading } from "../../shared/rules.ts";
import {
  initialSummaryFor,
  noteWritePlainLines,
  ownString,
} from "../write/rules.ts";
import {
  resolveUnfiledCreated,
  type CreatedDateSource,
} from "./created/rules.ts";
import {
  hasHeaderValue,
  otherHeaderKeys,
  formatFlowItem,
  formatHeaderKey,
  formatHeaderValue,
  renderFiledContent,
} from "./header/rules.ts";
import { updateRelativeMarkdownLinks } from "./links/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

function refused(
  problem: string,
  repair: string,
): { readonly ok: false; readonly message: string } {
  return { ok: false, message: refusalLine({ problem, repair }) };
}

type ParsedUnfiledNote = {
  readonly sourcePath: string;
  readonly text: string;
  readonly body: string;
  readonly title: string | null;
  readonly summary: string | null;
  readonly created: string | null;
  readonly recordIdReading: RecordIdReading;
  readonly variant: string | null;
  readonly headerFields: Readonly<Record<string, unknown>>;
};

export type NoteFileRequest = {
  readonly note: ParsedUnfiledNote;
  readonly family: string;
  readonly variant?: string;
  readonly date: string;
};

export type NoteFilePlan = {
  readonly sourcePath: string;
  readonly family: string;
  readonly variant?: string;
  readonly title: string;
  readonly path: string;
  readonly created: string;
  readonly createdFrom: CreatedDateSource;
  readonly recordId?: RecordId;
  readonly content: string;
};

type NoteFilePlanOutcome =
  | { readonly ok: true; readonly plan: NoteFilePlan }
  | { readonly ok: false; readonly message: string };

function titleFromFileName(sourcePath: string): string {
  const slash = sourcePath.lastIndexOf("/");
  const fileName = slash === -1 ? sourcePath : sourcePath.slice(slash + 1);
  return fileName.replace(/\.md$/i, "").replaceAll(/[-_]+/g, " ").trim();
}

function resolveUnfiledTitle(
  note: ParsedUnfiledNote,
):
  | { readonly ok: true; readonly title: string }
  | { readonly ok: false; readonly message: string } {
  if (hasHeaderValue(note.headerFields, "title")) {
    const raw = singleLineText(note.headerFields["title"]);
    if (raw === null) {
      return refused(
        `Unfiled note "${note.sourcePath}" has an invalid title header field.`,
        `set title to non-empty single-line text in ${note.sourcePath} and run note file again.`,
      );
    }
    return { ok: true, title: raw.trim() };
  }
  const heading = firstHeading(note.text);
  const candidate = heading ?? titleFromFileName(note.sourcePath);
  const valid = singleLineText(candidate);
  if (valid === null) {
    return refused(
      `Unfiled note "${note.sourcePath}" has no usable title.`,
      `add a title header field or level-1 heading to ${note.sourcePath} and run note file again.`,
    );
  }
  return { ok: true, title: valid.trim() };
}

function mergedTags(
  existingTags: readonly string[],
  baseTag: string | null,
): readonly string[] {
  const ordered =
    baseTag !== null && !existingTags.includes(baseTag)
      ? [baseTag, ...existingTags]
      : [...existingTags];
  return [...new Set(ordered)];
}

function resolveUnfiledTags(
  note: ParsedUnfiledNote,
  baseTag: string | null,
):
  | { readonly ok: true; readonly tags: readonly string[] }
  | { readonly ok: false; readonly message: string } {
  if (!hasHeaderValue(note.headerFields, "tags")) {
    return { ok: true, tags: mergedTags([], baseTag) };
  }
  const raw = note.headerFields["tags"];
  if (!Array.isArray(raw)) {
    return refused(
      `Unfiled note "${note.sourcePath}" has an invalid tags header field: expected a list of non-empty single-line strings.`,
      `set tags to a list of non-empty strings or remove it in ${note.sourcePath}, then run note file again.`,
    );
  }
  const existing: string[] = [];
  for (const item of raw) {
    const text = singleLineText(item);
    if (text === null) {
      return refused(
        `Unfiled note "${note.sourcePath}" has an invalid tags header field: every item must be a non-empty single-line string.`,
        `fix or remove tags in ${note.sourcePath}, then run note file again.`,
      );
    }
    existing.push(text);
  }
  return { ok: true, tags: mergedTags(existing, baseTag) };
}

function checkRecordIdText(
  raw: string,
  sourcePath: string,
):
  | { readonly ok: true; readonly recordId: RecordId }
  | { readonly ok: false; readonly message: string } {
  if (!isRecordId(raw)) {
    return refused(
      `Record ID ${JSON.stringify(raw)} is malformed: expected lower-case letters and digits in two or more runs joined by single underscores.`,
      `fix or remove record_id in ${sourcePath} and run note file again.`,
    );
  }
  return { ok: true, recordId: raw };
}

function resolveRecordId(
  note: ParsedUnfiledNote,
  family: Family,
  title: string,
):
  | { readonly ok: true; readonly recordId: RecordId | undefined }
  | { readonly ok: false; readonly message: string } {
  switch (note.recordIdReading.kind) {
    case "id":
      return checkRecordIdText(note.recordIdReading.recordId, note.sourcePath);
    case "unclear":
      return refused(
        `Unfiled note "${note.sourcePath}" has an unclear record_id header field.`,
        `fix or remove record_id in ${note.sourcePath} so it holds one valid record ID, then run note file again.`,
      );
    case "absent":
    case "blank":
      if (family.recordIdRequired === true) {
        const derived = recordIdFromTitle({ family: family.family, title });
        if (!derived.ok) {
          return { ok: false, message: derived.detail };
        }
        return { ok: true, recordId: derived.recordId };
      }
      return { ok: true, recordId: undefined };
    default: {
      const unhandled: never = note.recordIdReading;
      return unhandled;
    }
  }
}

function checkKeptFamilyFields(
  note: ParsedUnfiledNote,
  family: Family,
): string | null {
  for (const field of family.familyFields) {
    if (!hasHeaderValue(note.headerFields, field.name)) continue;
    const findings = checkDescriptorValue(
      note.sourcePath,
      field,
      note.headerFields[field.name],
    );
    const first = findings[0];
    if (first !== undefined) {
      return refusalLine({
        problem: `Unfiled note "${note.sourcePath}" has an invalid family field "${field.name}": ${first.detail}`,
        repair: `fix or remove ${field.name} in ${note.sourcePath} and run note file again.`,
      });
    }
  }
  return null;
}

function applyFamilyFields(
  rendered: Map<string, string>,
  family: Family,
  headerFields: Readonly<Record<string, unknown>>,
  fill: { readonly date: string; readonly title: string },
): void {
  for (const field of family.familyFields) {
    if (hasHeaderValue(headerFields, field.name)) {
      rendered.set(field.name, formatHeaderValue(headerFields[field.name]));
    } else if (field.required !== false && field.value !== undefined) {
      rendered.set(field.name, renderFamilyFieldValue(field.value, fill));
    }
  }
}

function renderFiledHeaderLines(input: {
  readonly family: Family;
  readonly note: ParsedUnfiledNote;
  readonly title: string;
  readonly summary: string;
  readonly created: string;
  readonly fillDate: string;
  readonly tags: readonly string[];
  readonly variantName: string | undefined;
  readonly recordId: RecordId | undefined;
}): readonly string[] {
  const omitTitle = familyOmitsTitle(input.family);
  const rendered = new Map<string, string>([
    ["family", formatHeaderValue(input.family.family)],
    ...(omitTitle ? [] : ([["title", JSON.stringify(input.title)]] as const)),
    ["summary", JSON.stringify(input.summary)],
    ["created", JSON.stringify(input.created)],
    ["tags", `[${input.tags.map(formatFlowItem).join(", ")}]`],
    ...(input.variantName === undefined
      ? []
      : ([["variant", formatHeaderValue(input.variantName)]] as const)),
    ...(input.recordId === undefined
      ? []
      : ([["record_id", input.recordId]] as const)),
  ]);
  applyFamilyFields(rendered, input.family, input.note.headerFields, {
    date: input.fillDate,
    title: input.title,
  });
  const fixedKeys = headerKeyOrderFor(input.family);
  const extraKeys = otherHeaderKeys(
    rendered,
    input.note.headerFields,
    new Set<string>(fixedKeys),
    omitTitle,
  );
  return [
    "---",
    ...[...fixedKeys, ...extraKeys].flatMap((key) => {
      const value = rendered.get(key);
      return value === undefined ? [] : [`${formatHeaderKey(key)}: ${value}`];
    }),
    "---",
  ];
}

export function checkUnfiledPlacement(
  sourcePath: string,
  table: FamilyTable,
): string | null {
  if (table.unfiledFolder === null) {
    return refusalLine({
      problem:
        "This wiki has no unfiled folder configured in family-table.json.",
      repair: "set unfiledFolder in family-table.json and run note file again.",
    });
  }
  const unfiledFolderPath = table.unfiledFolder.replace(/\/+$/, "");
  if (sourcePath === unfiledFolderPath || sourcePath === table.unfiledFolder) {
    return refusalLine({
      problem: `"${sourcePath}" is the unfiled folder, not a note file.`,
      repair: `pass --record a note file inside ${table.unfiledFolder} and run note file again.`,
    });
  }
  const placement = placementOf({ path: sourcePath, family: null }, table);
  if (placement.kind !== "unfiled") {
    return refusalLine({
      problem: `Note "${sourcePath}" is outside the unfiled folder "${table.unfiledFolder}".`,
      repair: `move the note into ${table.unfiledFolder} or pass --record a note inside ${table.unfiledFolder}, then run note file again.`,
    });
  }
  if (!sourcePath.endsWith(".md")) {
    return refusalLine({
      problem: `Unfiled note "${sourcePath}" is not a Markdown (.md) file.`,
      repair: `pass --record a .md note inside ${table.unfiledFolder} and run note file again.`,
    });
  }
  return null;
}

function isBlankString(value: unknown): boolean {
  return typeof value === "string" && value.trim() === "";
}

function resolveUnfiledSummary(
  note: ParsedUnfiledNote,
  title: string,
  path: string,
  family: Family,
  table: FamilyTable,
):
  | { readonly ok: true; readonly summary: string }
  | { readonly ok: false; readonly message: string } {
  if (
    hasHeaderValue(note.headerFields, "summary") &&
    !isBlankString(note.headerFields["summary"])
  ) {
    const raw = singleLineText(note.headerFields["summary"]);
    if (raw === null) {
      return refused(
        `Unfiled note "${note.sourcePath}" has an invalid summary header field.`,
        `set summary to non-empty single-line text or remove it in ${note.sourcePath}, then run note file again.`,
      );
    }
    const findings = checkPersonSummaryFirstWord(
      { path, headerFields: { summary: raw } },
      family,
    );
    if (findings.length > 0) {
      return refused(
        `Unfiled note "${note.sourcePath}" has a summary that does not match the ${family.family} family rule.`,
        `change summary to start with the expected first word or remove it in ${note.sourcePath}, then run note file again.`,
      );
    }
    return { ok: true, summary: raw };
  }
  return { ok: true, summary: initialSummaryFor(title, path, family, table) };
}

function selectNoteFileFamily(
  table: FamilyTable,
  request: NoteFileRequest,
):
  | {
      readonly ok: true;
      readonly family: Family;
      readonly variantName: string | undefined;
    }
  | { readonly ok: false; readonly message: string } {
  const selectedFamily = selectFamily(table, request.family);
  if (!selectedFamily.ok) return selectedFamily;
  const { family } = selectedFamily;
  if (family.variants === undefined && request.variant !== undefined) {
    return refused(
      `Family "${family.family}" has no variants, so --variant "${request.variant}" cannot be used.`,
      `run note file --wiki <root> --record ${request.note.sourcePath} --family ${family.family} without --variant.`,
    );
  }
  const chosenVariant =
    request.variant ??
    (family.variants === undefined
      ? undefined
      : (request.note.variant ?? undefined));
  const selectedVariant = selectFamilyVariant(family, chosenVariant);
  if (!selectedVariant.ok) return selectedVariant;
  return { ok: true, family, variantName: selectedVariant.variant?.name };
}

export function planNoteFile(
  table: FamilyTable,
  request: NoteFileRequest,
): NoteFilePlanOutcome {
  const placementRefusal = checkUnfiledPlacement(
    request.note.sourcePath,
    table,
  );
  if (placementRefusal !== null)
    return { ok: false, message: placementRefusal };
  const targetFamily = selectNoteFileFamily(table, request);
  if (!targetFamily.ok) return targetFamily;
  const { family, variantName } = targetFamily;
  const titleOutcome = resolveUnfiledTitle(request.note);
  if (!titleOutcome.ok) return titleOutcome;
  const { title } = titleOutcome;
  const createdOutcome = resolveUnfiledCreated(request.note, request.date);
  if (!createdOutcome.ok) return createdOutcome;
  const { created, createdFrom } = createdOutcome;
  const path = expectedNotePath(
    { family: family.family, title, created },
    table,
  );
  if (path === null) {
    return refused(
      `Title ${JSON.stringify(title)} forms an empty file name.`,
      "give the note a title containing at least one letter or digit and run note file again.",
    );
  }
  const pathBytes = checkNoteNameBytes(path);
  if (!pathBytes.ok) {
    return { ok: false, message: pathBytes.repair };
  }
  const recordIdOutcome = resolveRecordId(request.note, family, title);
  if (!recordIdOutcome.ok) return recordIdOutcome;
  const summaryOutcome = resolveUnfiledSummary(
    request.note,
    title,
    path,
    family,
    table,
  );
  if (!summaryOutcome.ok) return summaryOutcome;
  const familyFieldRefusal = checkKeptFamilyFields(request.note, family);
  if (familyFieldRefusal !== null) {
    return { ok: false, message: familyFieldRefusal };
  }
  const tagsOutcome = resolveUnfiledTags(request.note, table.baseTag);
  if (!tagsOutcome.ok) return tagsOutcome;
  const headerLines = renderFiledHeaderLines({
    family,
    note: request.note,
    title,
    summary: summaryOutcome.summary,
    created,
    fillDate: request.date,
    tags: tagsOutcome.tags,
    variantName,
    recordId: recordIdOutcome.recordId,
  });
  const rebasedBody = updateRelativeMarkdownLinks(
    request.note.body,
    request.note.sourcePath,
    path,
  );
  if (rebasedBody.kind === "refused") {
    return refused(
      `Unfiled note "${request.note.sourcePath}" contains relative link "${rebasedBody.destination}" that resolves outside the wiki root.`,
      `replace the escaping link in ${request.note.sourcePath} with an in-wiki relative link or URL, then run note file again.`,
    );
  }
  return {
    ok: true,
    plan: {
      sourcePath: request.note.sourcePath,
      family: family.family,
      ...(variantName === undefined ? {} : { variant: variantName }),
      title,
      path,
      created,
      createdFrom,
      ...(recordIdOutcome.recordId === undefined
        ? {}
        : { recordId: recordIdOutcome.recordId }),
      content: renderFiledContent(headerLines, rebasedBody.body),
    },
  };
}

export function noteFilePlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const lines = noteWritePlainLines(envelope, true);
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const created = ownString(data, "created");
  const createdFrom = ownString(data, "createdFrom");
  if (created === undefined || createdFrom === undefined) {
    throw new Error("Fall back to default kernel plain output.");
  }
  return [...lines, `Created: ${created} (from ${createdFrom})`];
}
