import { stringOption } from "agent-wiki-core/commands";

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
