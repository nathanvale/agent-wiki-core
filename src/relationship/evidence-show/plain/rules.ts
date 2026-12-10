import {
  readPlainRecord,
  readPlainStringField,
} from "../../chapter-plan/plain/rules.ts";

function readPlainBooleanField(
  record: Readonly<Record<string, unknown>>,
  key: string,
): boolean | null {
  const value = record[key];
  return typeof value === "boolean" ? value : null;
}

function readPlainNumberField(
  record: Readonly<Record<string, unknown>>,
  key: string,
): number | null {
  const value = record[key];
  return typeof value === "number" ? value : null;
}

function readPlainStringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => (typeof item === "string" ? [item] : []));
}

function readPlainRecordArray(
  value: unknown,
): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = readPlainRecord(item);
    return parsed === null ? [] : [parsed];
  });
}

function formatLocatorEntryLines(
  entry: Readonly<Record<string, unknown>>,
  raw: string,
  indent: string,
): readonly string[] {
  const localDay = readPlainStringField(entry, "localDay") ?? "";
  const source = readPlainStringField(entry, "source") ?? "";
  const itemKind = readPlainStringField(entry, "itemKind") ?? "";
  const channel = readPlainStringField(entry, "channel");
  const original = readPlainStringField(entry, "original");
  const text = readPlainStringField(entry, "text");
  const channelPart = channel === null ? "" : ` · ${channel}`;
  const originalPart = original === null ? "" : ` · original: ${original}`;
  return [
    `${indent}- ${raw} (${localDay} · ${source}${channelPart} · ${itemKind}${originalPart})`,
    ...(text === null ? [] : [`${indent}  Text: ${text}`]),
  ];
}

function formatChapterEntryLines(
  entry: Readonly<Record<string, unknown>>,
  raw: string,
  indent: string,
): readonly string[] {
  const chapterKey = readPlainStringField(entry, "chapterKey") ?? "";
  const title = readPlainStringField(entry, "title") ?? "";
  const summaryLine = readPlainStringField(entry, "summaryLine") ?? "";
  return [
    `${indent}- ${raw} (${chapterKey}: ${title})`,
    ...(summaryLine === "" ? [] : [`${indent}  Summary: ${summaryLine}`]),
  ];
}

function formatLogEntryLines(
  entry: Readonly<Record<string, unknown>>,
  raw: string,
  indent: string,
): readonly string[] {
  const row = readPlainRecord(entry["row"]);
  if (row === null) return [`${indent}- ${raw}`];
  const id = readPlainStringField(row, "id") ?? "";
  const date = readPlainStringField(row, "date") ?? "";
  const rowKind = readPlainStringField(row, "kind") ?? "";
  const level = readPlainStringField(row, "level") ?? "";
  const what = readPlainStringField(row, "what") ?? "";
  const evidence = readPlainStringArray(row["evidence"]);
  const refs = readPlainStringArray(row["refs"]);
  return [
    `${indent}- ${id} (${date} · ${rowKind} · ${level}): ${what}`,
    ...(evidence.length === 0
      ? []
      : [`${indent}  Evidence: ${evidence.join(", ")}`]),
    ...(refs.length === 0 ? [] : [`${indent}  Refs: ${refs.join(", ")}`]),
  ];
}

function formatWithheldLogLines(
  entry: Readonly<Record<string, unknown>>,
  raw: string,
  indent: string,
): readonly string[] {
  const row = readPlainRecord(entry["row"]);
  if (row === null) return [`${indent}- ${raw} (withheld)`];
  const id = readPlainStringField(row, "id") ?? "";
  const date = readPlainStringField(row, "date") ?? "";
  const rowKind = readPlainStringField(row, "kind") ?? "";
  return [`${indent}- ${id} (${date} · ${rowKind} · withheld)`];
}

function formatLinkEntryLines(
  entry: Readonly<Record<string, unknown>>,
  indent: string,
): readonly string[] {
  const reference = readPlainStringField(entry, "reference") ?? "";
  const releasedForm = readPlainStringField(entry, "releasedForm") ?? "";
  const note = readPlainStringField(entry, "note");
  return [
    `${indent}- link ${reference}: ${releasedForm}`,
    ...(note === null ? [] : [`${indent}  Note: ${note}`]),
  ];
}

function formatResolvedEntryLines(
  entry: Readonly<Record<string, unknown>>,
  indent: string,
): readonly string[] {
  const kind = readPlainStringField(entry, "kind") ?? "";
  const raw = readPlainStringField(entry, "raw") ?? "";
  switch (kind) {
    case "locator":
      return formatLocatorEntryLines(entry, raw, indent);
    case "chapter":
      return formatChapterEntryLines(entry, raw, indent);
    case "log":
      return formatLogEntryLines(entry, raw, indent);
    case "log-withheld":
      return formatWithheldLogLines(entry, raw, indent);
    case "link":
      return formatLinkEntryLines(entry, indent);
    case "contact": {
      const source = readPlainStringField(entry, "source") ?? "";
      return [`${indent}- ${raw} (contact source: ${source})`];
    }
    case "link-unavailable": {
      const reference = readPlainStringField(entry, "reference") ?? "";
      const display = readPlainStringField(entry, "display") ?? "(unavailable)";
      return [`${indent}- link ${reference}: ${display}`];
    }
    case "ambiguous": {
      const entryKind = readPlainStringField(entry, "entryKind") ?? "chapter";
      return [`${indent}- ${raw} (ambiguous: ${entryKind})`];
    }
    case "not-held": {
      const entryKind = readPlainStringField(entry, "entryKind") ?? "unknown";
      const original = readPlainStringField(entry, "original");
      const originalPart = original === null ? "" : ` · original: ${original}`;
      return [`${indent}- ${raw} (not held: ${entryKind}${originalPart})`];
    }
    default:
      return [`${indent}- ${raw}`];
  }
}

function formatClaimLines(
  claim: Readonly<Record<string, unknown>>,
  indent: string,
): readonly string[] {
  const position = readPlainNumberField(claim, "position");
  const line = readPlainStringField(claim, "line") ?? "";
  const entries = readPlainRecordArray(claim["entries"]);
  const header =
    position === null
      ? `${indent}${line}`
      : `${indent}[${String(position)}] ${line}`;
  return [
    header,
    ...entries.flatMap((entry) =>
      formatResolvedEntryLines(entry, `${indent}  `),
    ),
  ];
}

function formatProvenanceCountedLine(
  provenance: Readonly<Record<string, unknown>>,
): readonly string[] {
  const raw = provenance["counted"];
  if (!Array.isArray(raw)) return [];
  const entries = readPlainRecordArray(raw).flatMap((entry) => {
    const count = readPlainNumberField(entry, "count");
    const name = readPlainStringField(entry, "name");
    return count === null || name === null ? [] : [`${String(count)} ${name}`];
  });
  return [`  Counted: ${entries.length === 0 ? "none" : entries.join(", ")}`];
}

function formatProvenanceWindowAndEpisodes(
  provenance: Readonly<Record<string, unknown>>,
): readonly string[] {
  const lines: string[] = [];
  const window = readPlainRecord(provenance["window"]);
  if (window !== null) {
    const first = readPlainStringField(window, "firstLocalDate") ?? "";
    const last = readPlainStringField(window, "lastLocalDate") ?? "";
    const timeZone = readPlainStringField(window, "timeZone") ?? "";
    lines.push(`  Window: ${first} to ${last} (${timeZone})`);
  }
  const skipped = readPlainRecord(provenance["skipped"]);
  if (skipped !== null) {
    const first = readPlainStringField(skipped, "firstLocalDate") ?? "";
    const last = readPlainStringField(skipped, "lastLocalDate") ?? "";
    lines.push(`  Skipped: ${first} to ${last}`);
  }
  lines.push(...formatProvenanceCountedLine(provenance));
  const writtenEpisodes = readPlainNumberField(provenance, "writtenEpisodes");
  const otherEpisodes = readPlainNumberField(provenance, "otherEpisodes");
  const reflections = readPlainNumberField(provenance, "reflections");
  const episodeParts: string[] = [];
  if (writtenEpisodes !== null) {
    episodeParts.push(`written ${String(writtenEpisodes)}`);
  }
  if (otherEpisodes !== null) {
    episodeParts.push(`other ${String(otherEpisodes)}`);
  }
  if (reflections !== null) {
    episodeParts.push(`reflections ${String(reflections)}`);
  }
  if (episodeParts.length > 0) {
    lines.push(`  Episodes: ${episodeParts.join(", ")}`);
  }
  const rememberedLater = readPlainNumberField(provenance, "rememberedLater");
  if (rememberedLater !== null) {
    lines.push(`  Remembered later: ${String(rememberedLater)}`);
  }
  return lines;
}

function formatProvenanceLogAndCoverage(
  provenance: Readonly<Record<string, unknown>>,
): readonly string[] {
  const lines: string[] = [];
  const logRows = readPlainRecord(provenance["logRows"]);
  if (logRows !== null) {
    const logKind = readPlainStringField(logRows, "kind");
    if (logKind === "empty") {
      lines.push("  Log rows: 0");
    } else if (logKind === "through") {
      const count = readPlainNumberField(logRows, "inWindowCount") ?? 0;
      const throughId = readPlainStringField(logRows, "throughId") ?? "";
      lines.push(`  Log rows: ${String(count)} through ${throughId}`);
    }
  }
  const archetypeEntries = readPlainRecordArray(
    provenance["archetypeVersions"],
  ).flatMap((entry) => {
    const name = readPlainStringField(entry, "name");
    const version = readPlainNumberField(entry, "version");
    return name === null || version === null
      ? []
      : [`${name}@${String(version)}`];
  });
  if (archetypeEntries.length > 0) {
    lines.push(`  Archetype versions: ${archetypeEntries.join(", ")}`);
  }
  if (Array.isArray(provenance["coverageGaps"])) {
    const gaps = readPlainStringArray(provenance["coverageGaps"]);
    lines.push(
      `  Coverage gaps: ${gaps.length === 0 ? "none" : gaps.join(", ")}`,
    );
  }
  return lines;
}

function formatProvenanceApprovalAndMeta(
  provenance: Readonly<Record<string, unknown>>,
): readonly string[] {
  const lines: string[] = [];
  const readThrough = readPlainNumberField(provenance, "readThrough");
  if (readThrough !== null)
    lines.push(`  Read-through: ${String(readThrough)}`);
  const evidenceBasis = readPlainStringField(provenance, "evidenceBasis");
  if (evidenceBasis !== null) lines.push(`  Evidence basis: ${evidenceBasis}`);
  const approved = readPlainRecord(provenance["approved"]);
  if (approved !== null) {
    const date = readPlainStringField(approved, "date") ?? "";
    const attribution = readPlainStringField(approved, "attribution") ?? "";
    lines.push(`  Approved: ${date} by ${attribution}`);
  }
  const revised = readPlainStringField(provenance, "revised");
  if (revised !== null) lines.push(`  Revised: ${revised}`);
  const replaces = readPlainStringField(provenance, "replaces");
  if (replaces !== null) lines.push(`  Replaces: ${replaces}`);
  const links = readPlainNumberField(provenance, "links");
  if (links !== null) lines.push(`  Links: ${String(links)}`);
  const read = readPlainStringField(provenance, "read");
  if (read !== null) lines.push(`  Read: ${read}`);
  const foldedChapters = readPlainStringArray(provenance["foldedChapters"]);
  if (foldedChapters.length > 0) {
    lines.push(`  Folded chapters: ${foldedChapters.join(", ")}`);
  }
  return lines;
}

function formatBlockLines(
  block: Readonly<Record<string, unknown>>,
): readonly string[] {
  const heading = readPlainStringField(block, "heading") ?? "";
  if (readPlainBooleanField(block, "recorded") !== true) {
    return [`### ${heading}`, "  Status: unrecorded"];
  }
  const seal = readPlainStringField(block, "seal") ?? "";
  const writtenDay = readPlainStringField(block, "writtenDay") ?? "";
  const sealMatches = readPlainBooleanField(block, "sealMatches") === true;
  const draft = readPlainBooleanField(block, "draft") === true;
  const provenance = readPlainRecord(block["provenance"]);
  const hasApproved =
    provenance !== null && readPlainRecord(provenance["approved"]) !== null;
  const approvalState = draft ? "draft, " : hasApproved ? "approved, " : "";
  const recalledIdeas = readPlainStringArray(block["recalledIdeas"]);
  const claims = readPlainRecordArray(block["claims"]);
  return [
    `### ${heading}`,
    `  Status: recorded (${approvalState}seal ${sealMatches ? "ok" : "mismatch"}, written ${writtenDay})`,
    `  Seal: ${seal}`,
    ...(provenance === null
      ? []
      : [
          ...formatProvenanceWindowAndEpisodes(provenance),
          ...formatProvenanceLogAndCoverage(provenance),
          ...formatProvenanceApprovalAndMeta(provenance),
        ]),
    ...(recalledIdeas.length === 0
      ? []
      : [`  Recalled ideas: ${recalledIdeas.join(" | ")}`]),
    ...claims.flatMap((claim) => formatClaimLines(claim, "  ")),
  ];
}

export function evidenceShowPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = readPlainRecord(envelope.result.data);
  if (data === null) return [];
  const kind = readPlainStringField(data, "kind");
  const record = readPlainStringField(data, "record");
  const draftLevel = readPlainStringField(data, "draftLevel");
  if (kind === null || record === null || draftLevel === null) return [];
  const header = [`Record: ${record}`, `Draft level: ${draftLevel}`];
  switch (kind) {
    case "whole-note":
      return [
        ...header,
        ...readPlainRecordArray(data["blocks"]).flatMap((block) =>
          formatBlockLines(block),
        ),
      ];
    case "chapter": {
      const block = readPlainRecord(data["block"]);
      return block === null ? header : [...header, ...formatBlockLines(block)];
    }
    case "claim": {
      const address = readPlainStringField(data, "address") ?? "";
      const heading = readPlainStringField(data, "heading") ?? "";
      const claim = readPlainRecord(data["claim"]);
      return [
        ...header,
        `Claim: ${address} (${heading})`,
        ...(claim === null ? [] : formatClaimLines(claim, "")),
      ];
    }
    case "entry": {
      const entry = readPlainRecord(data["entry"]);
      return entry === null
        ? header
        : [...header, ...formatResolvedEntryLines(entry, "")];
    }
    default:
      return header;
  }
}
