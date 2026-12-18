import type { FamilyTable } from "../../family-table/rules.ts";
import {
  renderFamilyTemplateFor,
  selectFamily,
} from "../../family/template/rules.ts";
import { singleLineText } from "../../note-contract/header/rules.ts";
import {
  checkNoteNameBytes,
  expectedNotePath,
  recordIdFromTitle,
} from "../../note-name/rules.ts";
import type { RecordId } from "../../note-surface/rules.ts";
import { initialSummaryFor, noteWritePlainLines } from "../write/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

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
      message: refusalLine({
        problem: "Title must be non-empty single-line text.",
        repair:
          "pass a single-line --title without line breaks and run note create again.",
      }),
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
      message: refusalLine({
        problem: `Title ${JSON.stringify(request.title)} forms an empty file name.`,
        repair:
          "pass a --title containing at least one letter or digit and run note create again.",
      }),
    };
  }
  const pathBytes = checkNoteNameBytes(path);
  if (!pathBytes.ok) {
    return { ok: false, message: pathBytes.repair };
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
    renderTarget: "record",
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

export function noteCreatePlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  return noteWritePlainLines(envelope, false);
}
