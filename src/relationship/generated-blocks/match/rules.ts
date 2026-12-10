import {
  type PlainBlock,
  normalizePlainBlock,
} from "../../../note-surface/rules.ts";
import {
  type LocalDay,
  parseLocalDay,
} from "../../../shared/local-day/rules.ts";
import { sectionContentLines } from "../../../shared/rules.ts";
import type { ClaimEvidenceMap } from "../../section/claim-evidence/rules.ts";
import {
  parseBriefProvenance,
  parseComingUpProvenance,
} from "../../section/provenance/rules.ts";
import {
  comingUpHeading,
  parseComingUpBlock,
} from "../../shape/coming-up/rules.ts";
import { formatComingUpTable } from "../format/rules.ts";

type GeneratedBlockMatch = {
  readonly equal: boolean;
};

function serializeClaimEvidenceMap(map: ClaimEvidenceMap): string {
  const positions = [...map.keys()].toSorted((left, right) => left - right);
  if (positions.length === 0) return "none";
  return positions
    .map((position) => {
      const entries = map.get(position) ?? [];
      return `${String(position)}: ${entries.map((entry) => entry.raw).join(", ")}`;
    })
    .join(" | ");
}

function isContactBirthdayRow(
  whatCell: string,
  entries: readonly { readonly kind: string }[],
): boolean {
  return (
    whatCell.trim() === "Birthday" &&
    entries.length > 0 &&
    entries.every((entry) => entry.kind === "contact")
  );
}

function serializeRekeyedEvidence(
  rekeyed: ReadonlyMap<number, readonly string[]>,
): string {
  const positions = [...rekeyed.keys()].toSorted((left, right) => left - right);
  if (positions.length === 0) return "none";
  return positions
    .map(
      (position) =>
        `${String(position)}: ${(rekeyed.get(position) ?? []).join(", ")}`,
    )
    .join(" | ");
}

function projectComingUpWithoutBirthdays(input: {
  readonly plain: PlainBlock;
  readonly claimEvidence: ClaimEvidenceMap;
}): {
  readonly plain: string;
  readonly evidenceSignature: string;
} | null {
  const lines = sectionContentLines(input.plain);
  if ((lines[0]?.text ?? "") !== `### ${comingUpHeading}`) return null;
  const parsed = parseComingUpBlock({
    heading: comingUpHeading,
    headingLine: 1,
    bodyLines: lines.slice(1),
    entry: null,
  });
  if (parsed.shapeFaults.length > 0) return null;
  const keptRows: { readonly date: LocalDay | null; readonly what: string }[] =
    [];
  const rekeyed = new Map<number, readonly string[]>();
  for (const row of parsed.rows) {
    const entries = input.claimEvidence.get(row.position) ?? [];
    if (isContactBirthdayRow(row.whatCell, entries)) continue;
    const parsedDate =
      row.dateCell === "no date" ? null : parseLocalDay(row.dateCell);
    if (row.dateCell !== "no date" && parsedDate === null) return null;
    const newPosition = keptRows.length + 1;
    keptRows.push({ date: parsedDate, what: row.whatCell });
    if (entries.length > 0) {
      rekeyed.set(
        newPosition,
        entries.map((entry) => entry.raw),
      );
    }
  }
  return {
    plain: normalizePlainBlock(
      formatComingUpTable({ heading: comingUpHeading, rows: keptRows }),
    ),
    evidenceSignature: serializeRekeyedEvidence(rekeyed),
  };
}

export function generatedBlockMatch(input: {
  readonly existing: { readonly plain: PlainBlock; readonly fields: string };
  readonly rebuilt: { readonly plain: PlainBlock; readonly fields: string };
  readonly ignoreBirthdays: boolean;
}): GeneratedBlockMatch {
  const existingPlain = normalizePlainBlock(input.existing.plain);
  const rebuiltPlain = normalizePlainBlock(input.rebuilt.plain);
  const isComingUp =
    existingPlain.startsWith(`### ${comingUpHeading}`) &&
    rebuiltPlain.startsWith(`### ${comingUpHeading}`);
  const existingProv = isComingUp
    ? parseComingUpProvenance(input.existing.fields)
    : parseBriefProvenance(input.existing.fields);
  const rebuiltProv = isComingUp
    ? parseComingUpProvenance(input.rebuilt.fields)
    : parseBriefProvenance(input.rebuilt.fields);
  if (
    existingProv.claimEvidence === null ||
    rebuiltProv.claimEvidence === null
  ) {
    return { equal: false };
  }
  if (input.ignoreBirthdays && isComingUp) {
    const existingProjected = projectComingUpWithoutBirthdays({
      plain: existingPlain,
      claimEvidence: existingProv.claimEvidence,
    });
    const rebuiltProjected = projectComingUpWithoutBirthdays({
      plain: rebuiltPlain,
      claimEvidence: rebuiltProv.claimEvidence,
    });
    if (existingProjected === null || rebuiltProjected === null) {
      return { equal: false };
    }
    return {
      equal:
        existingProjected.plain === rebuiltProjected.plain &&
        existingProjected.evidenceSignature ===
          rebuiltProjected.evidenceSignature,
    };
  }
  return {
    equal:
      existingPlain === rebuiltPlain &&
      serializeClaimEvidenceMap(existingProv.claimEvidence) ===
        serializeClaimEvidenceMap(rebuiltProv.claimEvidence),
  };
}
