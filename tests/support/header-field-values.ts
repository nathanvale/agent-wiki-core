export const personContractOrder: readonly string[] = [
  "family",
  "summary",
  "created",
  "tags",
  "record_id",
  "aliases",
  "contact_sources",
  "updated",
  "status",
  "relationship_types",
  "archetypes",
  "chapter_length",
  "next_time",
  "open_loops",
  "last_chapter",
  "chapter_closes",
  "last_on_record",
  "quiet_on_record",
];

export type TextValue = {
  readonly kind: "text";
  readonly value: string;
  readonly written: string;
};
export type ListValue = {
  readonly kind: "list";
  readonly value: readonly string[];
  readonly flow: string;
  readonly block: readonly string[];
};

export type OwnedField =
  | {
      readonly name: string;
      readonly kind: "text";
      readonly required: boolean;
      readonly values: readonly TextValue[];
    }
  | {
      readonly name: string;
      readonly kind: "list";
      readonly values: readonly ListValue[];
    };

export const quoted = (text: string): string => JSON.stringify(text);

export const ownedFields: readonly OwnedField[] = [
  {
    name: "summary",
    kind: "text",
    required: true,
    values: [
      {
        kind: "text",
        value: "Ada climbs on Sundays.",
        written: "Ada climbs on Sundays.",
      },
      {
        kind: "text",
        value: "Ada: met at [[Linden Hill]]",
        written: '"Ada: met at [[Linden Hill]]"',
      },
      {
        kind: "text",
        value: "Ada #1 at the gym",
        written: '"Ada #1 at the gym"',
      },
      {
        kind: "text",
        value: "Ada, Bea and Cleo walk",
        written: "Ada, Bea and Cleo walk",
      },
      {
        kind: "text",
        value: "Ada likes café nights",
        written: "Ada likes café nights",
      },
      { kind: "text", value: 'Ada said "yes"', written: 'Ada said "yes"' },
    ],
  },
  {
    name: "aliases",
    kind: "list",
    values: [
      { kind: "list", value: ["Ada"], flow: "[Ada]", block: ["Ada"] },
      {
        kind: "list",
        value: ["2024", "true", "null", "yes"],
        flow: '["2024", "true", "null", "yes"]',
        block: ['"2024"', '"true"', '"null"', '"yes"'],
      },
      {
        kind: "list",
        value: ["Ada M", "A, M"],
        flow: '[Ada M, "A, M"]',
        block: ["Ada M", "A, M"],
      },
      {
        kind: "list",
        value: ["[[Ada Mercer]]"],
        flow: '["[[Ada Mercer]]"]',
        block: ['"[[Ada Mercer]]"'],
      },
    ],
  },
  {
    name: "next_time",
    kind: "text",
    required: false,
    values: [
      { kind: "text", value: "2027-01-10", written: "2027-01-10" },
      {
        kind: "text",
        value: "2026-12-06 · Sunday coffee at Linden Hill",
        written: "2026-12-06 · Sunday coffee at Linden Hill",
      },
    ],
  },
  {
    name: "open_loops",
    kind: "list",
    values: [
      {
        kind: "list",
        value: ["Return the blue rain jacket"],
        flow: "[Return the blue rain jacket]",
        block: ["Return the blue rain jacket"],
      },
      {
        kind: "list",
        value: ["Ask: how was the move?", "Book the café"],
        flow: '["Ask: how was the move?", Book the café]',
        block: ['"Ask: how was the move?"', "Book the café"],
      },
      {
        kind: "list",
        value: ["Café #3 booking"],
        flow: '["Café #3 booking"]',
        block: ['"Café #3 booking"'],
      },
    ],
  },
  {
    name: "last_chapter",
    kind: "text",
    required: false,
    values: [
      { kind: "text", value: "2026-07", written: "2026-07" },
      { kind: "text", value: "2027-01", written: "2027-01" },
    ],
  },
  {
    name: "chapter_closes",
    kind: "text",
    required: false,
    values: [
      { kind: "text", value: "2027-01-01", written: "2027-01-01" },
      { kind: "text", value: "2027-04-01", written: "2027-04-01" },
    ],
  },
  {
    name: "quiet_on_record",
    kind: "text",
    required: false,
    values: [
      {
        kind: "text",
        value: "nothing recorded for 41 days, usually 30",
        written: "nothing recorded for 41 days, usually 30",
      },
      {
        kind: "text",
        value: "nothing recorded for 9 days, usually 14",
        written: "nothing recorded for 9 days, usually 14",
      },
    ],
  },
];
