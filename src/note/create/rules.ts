import type { Family, FamilyTable } from "../../family-table/rules.ts";
import {
  renderFamilyTemplateFor,
  selectFamily,
} from "../../family/template/rules.ts";
import {
  checkPersonSummaryFirstWord,
  firstWordOfPath,
  singleLineText,
} from "../../note-contract/header/rules.ts";
import { expectedNotePath, recordIdFromTitle } from "../../note-name/rules.ts";
import type { RecordId } from "../../note-surface/rules.ts";

type NoteCreateRequest = {
  readonly family: string;
  readonly variant?: string;
  readonly title: string;
  readonly date: string;
};

export type NoteCreatePlan = {
  readonly family: string;
  readonly variant?: string;
  readonly title: string;
  readonly path: string;
  readonly recordId?: RecordId;
  readonly content: string;
};

type NoteCreatePlanOutcome =
  | { readonly ok: true; readonly plan: NoteCreatePlan }
  | { readonly ok: false; readonly message: string };

function initialSummaryFor(
  title: string,
  path: string,
  family: Family,
  table: FamilyTable,
): string {
  let summary = title.trim();
  if (
    checkPersonSummaryFirstWord({ path, headerFields: { summary } }, family)
      .length > 0
  ) {
    const expected = firstWordOfPath(path);
    if (expected !== "") {
      const lower = summary.toLowerCase();
      if (
        lower.startsWith(expected) &&
        /^[-_]/.test(summary.slice(expected.length))
      ) {
        summary =
          `${summary.slice(0, expected.length)} ${summary.slice(expected.length).replace(/^[-_]+/, "")}`.trimEnd();
      } else {
        summary = `${expected}: ${summary}`;
      }
    }
  }
  if (
    table.summaryMaxLength !== null &&
    summary.length > table.summaryMaxLength
  ) {
    return summary.slice(0, table.summaryMaxLength).trimEnd();
  }
  return summary;
}

export function planNoteCreate(
  table: FamilyTable,
  request: NoteCreateRequest,
): NoteCreatePlanOutcome {
  const selectedFamily = selectFamily(table, request.family);
  if (!selectedFamily.ok) {
    return selectedFamily;
  }
  const { family } = selectedFamily;
  if (singleLineText(request.title) === null) {
    return {
      ok: false,
      message:
        "Title must be non-empty single-line text. Repair: pass a single-line --title without line breaks and run note create again.",
    };
  }
  const path = expectedNotePath(
    {
      family: family.family,
      title: request.title,
      created: request.date,
    },
    table,
  );
  if (path === null) {
    return {
      ok: false,
      message: `Title ${JSON.stringify(request.title)} forms an empty file name. Repair: pass a --title containing at least one letter or digit and run note create again.`,
    };
  }
  let recordId: RecordId | undefined;
  if (family.recordIdRequired === true) {
    const derived = recordIdFromTitle({
      family: family.family,
      title: request.title,
    });
    if (!derived.ok) {
      return { ok: false, message: derived.detail };
    }
    recordId = derived.recordId;
  }
  const summary = initialSummaryFor(request.title, path, family, table);
  const rendered = renderFamilyTemplateFor(table, {
    family: family.family,
    ...(request.variant === undefined ? {} : { variant: request.variant }),
    title: request.title,
    date: request.date,
    summary,
    ...(recordId === undefined ? {} : { recordId }),
    allowOmittedTitle: true,
  });
  if (!rendered.ok) {
    return {
      ok: false,
      message: rendered.message.replace("family render", "note create"),
    };
  }
  return {
    ok: true,
    plan: {
      family: family.family,
      ...(rendered.rendered.variant === undefined
        ? {}
        : { variant: rendered.rendered.variant }),
      title: request.title,
      path,
      ...(recordId === undefined ? {} : { recordId }),
      content: rendered.rendered.template,
    },
  };
}

function ownString(record: object, key: string): string | undefined {
  if (!Object.hasOwn(record, key)) return undefined;
  const value: unknown = Reflect.get(record, key);
  return typeof value === "string" ? value : undefined;
}

export function noteCreatePlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const status = ownString(data, "status");
  const family = ownString(data, "family");
  const title = ownString(data, "title");
  const path = ownString(data, "path");
  if (
    status === undefined ||
    family === undefined ||
    title === undefined ||
    path === undefined
  ) {
    throw new Error("Fall back to default kernel plain output.");
  }
  const variant = ownString(data, "variant");
  const recordId = ownString(data, "recordId");
  return [
    `Status: ${status}`,
    `Family: ${family}`,
    ...(variant === undefined ? [] : [`Variant: ${variant}`]),
    `Title: ${title}`,
    `Path: ${path}`,
    ...(recordId === undefined ? [] : [`Record ID: ${recordId}`]),
  ];
}
