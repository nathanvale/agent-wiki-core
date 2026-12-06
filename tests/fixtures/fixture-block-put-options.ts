import { stringOption } from "agent-wiki-core/commands";
import type { BlockAppearance, PrivacyLevel } from "agent-wiki-core/notes";

export const recordOption = stringOption(
  "--record",
  "Record ID to write to.",
  true,
);
export const sectionOption = stringOption(
  "--section",
  "Section heading to write to.",
  false,
);
export const keyOption = stringOption("--key", "Block key to write.", true);
export const plainOption = stringOption(
  "--plain",
  "Plain form of the block.",
  true,
);
export const writtenOnOption = stringOption(
  "--written-on",
  "Date or timestamp for command or generated appearance.",
  false,
);
export const writtenAtOption = stringOption(
  "--written-at",
  "Instant to stamp on the block entry and generated appearance.",
  false,
);
export const fieldsOption = stringOption(
  "--fields",
  "Single-line provenance fields for the block entry.",
  false,
);
export const omitOption = {
  name: "--omit",
  aliases: [],
  summary:
    "Block key to leave out of the section edit; repeat to omit several.",
  required: false,
  repeatable: true,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 256,
    choices: null,
    pattern: null,
  },
} as const;
export const headerFieldsOption = stringOption(
  "--header-fields",
  "JSON array of header field writes.",
  false,
);

export const appearanceOption = {
  name: "--appearance",
  aliases: [],
  summary: "Block appearance kind.",
  required: false,
  repeatable: false,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 32,
    choices: ["command", "approved", "draft", "generated"],
    pattern: null,
  },
} as const;

export const privacyOption = {
  name: "--privacy",
  aliases: [],
  summary: "Privacy level of the target note.",
  required: false,
  repeatable: false,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 32,
    choices: ["normal", "high", "strictest"],
    pattern: null,
  },
} as const;

const defaultWrittenOn = "2027-03-01";
const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;
const dateMinutePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function instantFromWrittenOn(writtenOn: string): string {
  if (dateOnlyPattern.test(writtenOn)) return `${writtenOn}T00:00:00.000Z`;
  if (dateMinutePattern.test(writtenOn)) return `${writtenOn}:00.000Z`;
  const parsed = Date.parse(writtenOn);
  return Number.isNaN(parsed) ? writtenOn : new Date(parsed).toISOString();
}

function dayFromInstant(instant: string): string {
  const parsed = Date.parse(instant);
  return Number.isNaN(parsed)
    ? instant.slice(0, 10)
    : new Date(parsed).toISOString().slice(0, 10);
}

export function resolveBlockWriteTimes(
  rawWrittenOn: string | undefined,
  rawWrittenAt: string | undefined,
): {
  readonly writtenOn: string;
  readonly writtenAt: string;
  readonly rebuiltAt: string;
} {
  const writtenOn =
    rawWrittenOn ??
    (rawWrittenAt === undefined
      ? defaultWrittenOn
      : dayFromInstant(rawWrittenAt));
  const writtenAt = rawWrittenAt ?? instantFromWrittenOn(writtenOn);
  const rebuiltAt = rawWrittenAt ?? writtenOn;
  return { writtenOn, writtenAt, rebuiltAt };
}

export function buildAppearance(
  rawKind: string | undefined,
  writtenOn: string,
  rebuiltAt: string,
): BlockAppearance {
  switch (rawKind ?? "command") {
    case "approved":
      return { kind: "approved", folded: true };
    case "draft":
      return { kind: "draft" };
    case "generated":
      return { kind: "generated", rebuiltAt };
    default:
      return { kind: "command", writtenOn };
  }
}

export function parsePrivacyLevel(raw: string | undefined): PrivacyLevel {
  if (raw === "high" || raw === "strictest") return raw;
  return "normal";
}
