import type {
  ArchetypeVersionEntry,
  ChapterWindowSpan,
  ParsedProvenanceWindow,
} from "../../section/provenance/fields/rules.ts";
import {
  parseArchetypeVersions,
  parseProvenanceSkipped,
} from "../../section/provenance/fields/rules.ts";
import {
  type LogRowsProvenance,
  parseLogRowsProvenance,
} from "../../section/provenance/log-rows/rules.ts";
import type { ParsedProvenance } from "../../section/provenance/rules.ts";
import type { CountedKindEntry } from "../../section/summary-line/rules.ts";
import type { ParsedVolumeBlock } from "../../volume/rules.ts";

export type BlockProvenanceFields = {
  readonly window?: ParsedProvenanceWindow;
  readonly skipped?: ChapterWindowSpan;
  readonly counted?: readonly CountedKindEntry[];
  readonly writtenEpisodes?: number;
  readonly otherEpisodes?: number;
  readonly reflections?: number;
  readonly rememberedLater?: number;
  readonly logRows?: Exclude<LogRowsProvenance, { readonly kind: "no-log" }>;
  readonly archetypeVersions?: readonly ArchetypeVersionEntry[];
  readonly coverageGaps?: readonly string[];
  readonly readThrough?: number;
  readonly evidenceBasis?: string;
  readonly approved?: {
    readonly date: string;
    readonly attribution: string;
  };
  readonly revised?: string;
  readonly replaces?: string;
  readonly links?: number;
  readonly read?: string;
  readonly foldedChapters?: readonly string[];
};

function parseOptionalCount(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseCoverageGapsField(
  raw: string | undefined,
): readonly string[] | undefined {
  if (raw === undefined) return undefined;
  if (raw === "none") return [];
  return raw.split(", ").filter((part) => part.length > 0);
}

export function extractRecalledIdeas(
  provenance: ParsedProvenance | null,
): readonly string[] | undefined {
  const raw = provenance?.fields.get("recalled ideas");
  if (raw === undefined || raw.length === 0) return undefined;
  const ideas = raw.split(" | ").filter((item) => item.length > 0);
  return ideas.length > 0 ? ideas : undefined;
}

function extractEpisodeAndLogFields(
  fields: ReadonlyMap<string, string>,
): Partial<BlockProvenanceFields> {
  const writtenEpisodes = parseOptionalCount(fields.get("written episodes"));
  const otherEpisodes = parseOptionalCount(fields.get("other episodes"));
  const reflections = parseOptionalCount(fields.get("reflections"));
  const rememberedLater = parseOptionalCount(fields.get("remembered later"));
  const logRowsRaw = fields.get("log rows");
  const logRowsOutcome =
    logRowsRaw === undefined ? undefined : parseLogRowsProvenance(logRowsRaw);
  const logRows =
    logRowsOutcome?.kind === "ok" ? logRowsOutcome.provenance : undefined;
  const archetypeRaw = fields.get("archetype versions");
  const archetypeOutcome =
    archetypeRaw === undefined
      ? undefined
      : parseArchetypeVersions(archetypeRaw);
  const archetypeVersions =
    archetypeOutcome?.kind === "ok" ? archetypeOutcome.entries : undefined;
  return {
    ...(writtenEpisodes === undefined ? {} : { writtenEpisodes }),
    ...(otherEpisodes === undefined ? {} : { otherEpisodes }),
    ...(reflections === undefined ? {} : { reflections }),
    ...(rememberedLater === undefined ? {} : { rememberedLater }),
    ...(logRows === undefined ? {} : { logRows }),
    ...(archetypeVersions === undefined ? {} : { archetypeVersions }),
  };
}

function extractApprovalAndRevisionFields(
  provenance: ParsedProvenance,
  isDraft: boolean,
): Partial<BlockProvenanceFields> {
  const fields = provenance.fields;
  const approved =
    !isDraft &&
    provenance.approved &&
    provenance.approvedDate !== null &&
    provenance.attribution !== null
      ? { date: provenance.approvedDate, attribution: provenance.attribution }
      : undefined;
  const revised = fields.get("revised");
  const replaces = fields.get("replaces");
  const links = parseOptionalCount(fields.get("links"));
  const read = fields.get("read");
  return {
    ...(approved === undefined ? {} : { approved }),
    ...(revised === undefined ? {} : { revised }),
    ...(replaces === undefined ? {} : { replaces }),
    ...(links === undefined ? {} : { links }),
    ...(read === undefined ? {} : { read }),
  };
}

export function provenanceFieldsFrom(
  provenance: ParsedProvenance | null,
  options: { readonly isDraft: boolean },
): BlockProvenanceFields {
  if (provenance === null) return {};
  const fields = provenance.fields;
  const skippedRaw = fields.get("skipped");
  const skipped =
    skippedRaw === undefined
      ? undefined
      : (parseProvenanceSkipped(skippedRaw) ?? undefined);
  const coverageGaps = parseCoverageGapsField(fields.get("coverage gaps"));
  const evidenceBasis = fields.get("evidence basis");
  return {
    ...(provenance.window === null ? {} : { window: provenance.window }),
    ...(skipped === undefined ? {} : { skipped }),
    ...(provenance.counted === null ? {} : { counted: provenance.counted }),
    ...extractEpisodeAndLogFields(fields),
    ...(coverageGaps === undefined ? {} : { coverageGaps }),
    ...(provenance.readThrough === null
      ? {}
      : { readThrough: provenance.readThrough }),
    ...(evidenceBasis === undefined ? {} : { evidenceBasis }),
    ...extractApprovalAndRevisionFields(provenance, options.isDraft),
  };
}

export function provenanceFieldsForVolume(
  block: ParsedVolumeBlock,
): BlockProvenanceFields {
  if (block.blockEntry === null) return {};
  return {
    foldedChapters: [...block.blockEntry.foldedChapters],
  };
}
