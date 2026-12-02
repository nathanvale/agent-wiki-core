import type { HeaderFieldWrite } from "agent-wiki-core/notes";
import { seededRandom } from "./block-marker-notes.ts";

export const headerRecordId = "person_ada_mercer";
export const headerSection = "Fixture blocks";
export const headerBody = [
  "",
  `## ${headerSection}`,
  "",
  "Owner body line.",
  "",
];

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

type TextValue = {
  readonly kind: "text";
  readonly value: string;
  readonly written: string;
};
type ListValue = {
  readonly kind: "list";
  readonly value: readonly string[];
  readonly flow: string;
  readonly block: readonly string[];
};

type OwnedField =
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

const quoted = (text: string): string => JSON.stringify(text);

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

export type OldForm = "plain" | "quoted" | "flow" | "block" | "empty";
export type HandShape =
  | "single-quoted"
  | "trailing-comment"
  | "multi-line"
  | "wide-block-list"
  | "unindented-block-list"
  | "quoted-key"
  | "present-twice";
export type WriteKind = "update" | "same" | "remove" | "insert";

export type HeaderUnit = {
  readonly key: string | null;
  readonly lines: readonly string[];
};

export type HeaderCase = {
  readonly index: number;
  readonly eol: "\n" | "\r\n";
  readonly units: readonly HeaderUnit[];
  readonly writes: readonly HeaderFieldWrite[];
  readonly expected:
    | { readonly kind: "written"; readonly units: readonly HeaderUnit[] }
    | { readonly kind: "unchanged" }
    | { readonly kind: "refused"; readonly naming: string | null };
  readonly oldForms: readonly OldForm[];
  readonly writeKinds: readonly WriteKind[];
  readonly handShape: HandShape | "unparsed" | null;
};

export function noteTextOf(units: readonly HeaderUnit[], eol: string): string {
  return [
    "---",
    ...units.flatMap((unit) => unit.lines),
    "---",
    ...headerBody,
  ].join(eol);
}

const ownerUnits: readonly HeaderUnit[] = [
  { key: "owner note", lines: ["owner note: kept as typed"] },
  { key: "owner_wide", lines: ["owner_wide:    wide   value"] },
  { key: "quoted owner", lines: ['"quoted owner": "kept"'] },
  { key: "single owner", lines: ["'single owner': kept"] },
  { key: "café_owner", lines: ["café_owner: crème brûlée"] },
  { key: "ключ", lines: ["ключ: значение"] },
  { key: "owner_c", lines: ["owner_c: value # trailing owner comment"] },
  {
    key: "owner_story",
    lines: ["owner_story: |", "  First line", "", "  After a blank line"],
  },
  {
    key: "owner_fold",
    lines: ["owner_fold: >-", "  folded one", "", "  folded two"],
  },
  {
    key: "owner_wrap",
    lines: ["owner_wrap: first part", "  second part", "", "  third part"],
  },
  { key: "owner_map", lines: ["owner_map:", "  inner: 1", "  other: two"] },
  { key: "owner_list", lines: ["owner_list:", "    - x", "    - y"] },
];

const triviaUnits: readonly HeaderUnit[] = [
  { key: null, lines: ["# Owner comment line"] },
  { key: null, lines: [""] },
  { key: null, lines: ["# Another note, with: colons"] },
];

const handTypedChapterLength: HeaderUnit = {
  key: "chapter_length",
  lines: ["chapter_length: |", "  monthly", "", "  maybe quarterly"],
};

function baseUnit(key: string): HeaderUnit {
  const lines: Readonly<Record<string, string>> = {
    family: "family: person",
    summary: 'summary: "Ada climbs on Sundays."',
    created: 'created: "2024-01-14"',
    tags: "tags: [wiki, people]",
    record_id: "record_id: person_ada_mercer",
    status: "status: active",
  };
  return { key, lines: [lines[key] ?? `${key}: kept`] };
}

function oldFormsFor(
  field: OwnedField,
  value: TextValue | ListValue,
): readonly OldForm[] {
  if (field.kind === "list" || value.kind === "list") {
    return ["flow", "block", "empty"];
  }
  const forms: OldForm[] = ["quoted"];
  if (!value.written.startsWith('"')) forms.push("plain");
  if (!field.required) forms.push("empty");
  return forms;
}

function renderOld(
  field: OwnedField,
  value: TextValue | ListValue,
  form: OldForm,
): readonly string[] {
  if (form === "empty") return [`${field.name}:`];
  if (value.kind === "list") {
    return form === "block"
      ? [`${field.name}:`, ...value.block.map((item) => `  - ${item}`)]
      : [`${field.name}: ${value.flow}`];
  }
  return form === "plain"
    ? [`${field.name}: ${value.written}`]
    : [`${field.name}: ${quoted(value.value)}`];
}

function renderNew(
  field: OwnedField,
  value: TextValue | ListValue,
  oldForm: OldForm | null,
): readonly string[] {
  if (value.kind === "list") {
    return oldForm === "block"
      ? [`${field.name}:`, ...value.block.map((item) => `  - ${item}`)]
      : [`${field.name}: ${value.flow}`];
  }
  return [`${field.name}: ${value.written}`];
}

function handShaped(
  field: OwnedField,
  value: TextValue | ListValue,
  shape: HandShape,
): readonly HeaderUnit[] {
  const name = field.name;
  const items = value.kind === "list" ? value.value : [value.value];
  const first = items[0] ?? "";
  const single = (text: string) => `'${text.replaceAll("'", "''")}'`;
  switch (shape) {
    case "single-quoted":
      return [
        {
          key: name,
          lines: [
            field.kind === "list"
              ? `${name}: [${items.map(single).join(", ")}]`
              : `${name}: ${single(first)}`,
          ],
        },
      ];
    case "trailing-comment":
      return [
        {
          key: name,
          lines: [`${renderOld(field, value, "quoted")[0] ?? ""} # by hand`],
        },
      ];
    case "multi-line":
      return [
        {
          key: name,
          lines:
            field.kind === "list"
              ? [`${name}: [${quoted(first)},`, `  ${quoted("Extra")}]`]
              : [`${name}: >-`, `  ${quoted(first).slice(1, -1)}`],
        },
      ];
    case "wide-block-list":
      return [
        {
          key: name,
          lines: [`${name}:`, ...items.map((item) => `    - ${quoted(item)}`)],
        },
      ];
    case "unindented-block-list":
      return [
        {
          key: name,
          lines: [`${name}:`, ...items.map((item) => `- ${quoted(item)}`)],
        },
      ];
    case "quoted-key":
      return [
        {
          key: name,
          lines: [`${quoted(name)}: ${quoted(first)}`],
        },
      ];
    case "present-twice":
      return [
        { key: name, lines: renderOld(field, value, "quoted") },
        { key: null, lines: renderOld(field, value, "quoted") },
      ];
  }
}

function contractIndex(key: string): number {
  return personContractOrder.indexOf(key);
}

function insertAt(units: readonly HeaderUnit[], name: string): number {
  const position = contractIndex(name);
  const at = units.findIndex((unit) => {
    if (unit.key === null) return false;
    const other = contractIndex(unit.key);
    return other === -1 || other > position;
  });
  return at === -1 ? units.length : at;
}

type Picker = {
  readonly random: () => number;
  readonly pick: <Item>(items: readonly Item[]) => Item;
};

function pickerFor(seed: number, index: number): Picker {
  const random = seededRandom(seed * 7_919 + index);
  return {
    random,
    pick: <Item>(items: readonly Item[]): Item => {
      const item = items[Math.floor(random() * items.length)];
      if (item === undefined)
        throw new Error("Cannot pick from an empty list.");
      return item;
    },
  };
}

type Chosen = {
  readonly field: OwnedField;
  readonly present: boolean;
  readonly oldValue: TextValue | ListValue;
  readonly oldForm: OldForm;
  readonly writeKind: WriteKind;
  readonly newValue: TextValue | ListValue;
};

function choose(field: OwnedField, picker: Picker): Chosen {
  const oldValue = picker.pick<TextValue | ListValue>(field.values);
  const oldForm = picker.pick(oldFormsFor(field, oldValue));
  const optional = field.kind === "list" || !field.required;
  const kinds: WriteKind[] = optional
    ? ["update", "update", "same", "insert", "remove"]
    : ["update", "update", "same"];
  const writeKind =
    oldForm === "empty" && picker.pick(kinds) === "same"
      ? "update"
      : picker.pick(kinds);
  const present =
    writeKind !== "insert" &&
    !(writeKind === "remove" && picker.random() < 0.25);
  const newValue =
    writeKind === "same"
      ? oldValue
      : picker.pick<TextValue | ListValue>(field.values);
  return { field, present, oldValue, oldForm, writeKind, newValue };
}

function keepsBytes(item: Chosen): boolean {
  if (item.writeKind === "remove") return !item.present;
  if (item.writeKind === "insert") return false;
  return (
    item.present &&
    item.oldForm !== "empty" &&
    JSON.stringify(item.oldValue.value) === JSON.stringify(item.newValue.value)
  );
}

function writeOf(chosen: Chosen): HeaderFieldWrite {
  if (chosen.writeKind === "remove") {
    return { name: chosen.field.name, value: null };
  }
  const value = chosen.newValue.value;
  return {
    name: chosen.field.name,
    value: typeof value === "string" ? value : [...value],
  };
}

const baseKeys: ReadonlySet<string> = new Set([
  "family",
  "summary",
  "created",
  "tags",
  "record_id",
  "status",
]);

function contractUnits(
  chosen: readonly Chosen[],
  picker: Picker,
  shaped: ReadonlyMap<string, readonly HeaderUnit[]>,
): HeaderUnit[] {
  const units: HeaderUnit[] = [];
  const byName = new Map(chosen.map((item) => [item.field.name, item]));
  for (const key of personContractOrder) {
    const hand = shaped.get(key);
    if (hand !== undefined) {
      units.push(...hand);
      continue;
    }
    const owned = byName.get(key);
    if (owned !== undefined) {
      if (owned.present) {
        units.push({
          key,
          lines: renderOld(owned.field, owned.oldValue, owned.oldForm),
        });
      }
      continue;
    }
    if (baseKeys.has(key)) {
      units.push(baseUnit(key));
    } else if (key === "chapter_length" && picker.random() < 0.4) {
      units.push(handTypedChapterLength);
    }
  }
  return units;
}

function sprinkle(units: readonly HeaderUnit[], picker: Picker): HeaderUnit[] {
  const result = [...units];
  for (const owner of ownerUnits.filter(() => picker.random() < 0.45)) {
    const at =
      picker.random() < 0.75
        ? result.length
        : Math.floor(picker.random() * (result.length + 1));
    result.splice(at, 0, owner);
  }
  for (const unit of triviaUnits.filter(() => picker.random() < 0.4)) {
    result.splice(Math.floor(picker.random() * (result.length + 1)), 0, unit);
  }
  return result;
}

function expectedUnits(
  units: readonly HeaderUnit[],
  chosen: readonly Chosen[],
): HeaderUnit[] {
  const changed = chosen.filter((item) => !keepsBytes(item));
  const removed = new Set(
    changed
      .filter((item) => item.writeKind === "remove")
      .map((item) => item.field.name),
  );
  const result = units.filter(
    (unit) => unit.key === null || !removed.has(unit.key),
  );
  for (const item of changed) {
    if (item.writeKind === "remove") continue;
    const name = item.field.name;
    const lines = renderNew(
      item.field,
      item.newValue,
      item.present ? item.oldForm : null,
    );
    const at = result.findIndex((unit) => unit.key === name);
    if (at === -1) {
      result.splice(insertAt(result, name), 0, { key: name, lines });
    } else {
      result[at] = { key: name, lines };
    }
  }
  return result;
}

function shuffled<Item>(items: readonly Item[], picker: Picker): Item[] {
  return items
    .map((item) => ({ item, order: picker.random() }))
    .toSorted((left, right) => left.order - right.order)
    .map((entry) => entry.item);
}

const handShapes: readonly HandShape[] = [
  "single-quoted",
  "trailing-comment",
  "multi-line",
  "wide-block-list",
  "unindented-block-list",
  "quoted-key",
  "present-twice",
];

function generatedCase(index: number, picker: Picker): HeaderCase {
  const count = 1 + Math.floor(picker.random() * 3);
  const chosen = shuffled(ownedFields, picker)
    .slice(0, count)
    .map((field) => choose(field, picker));
  const eol = picker.random() < 0.2 ? "\r\n" : "\n";
  const roll = picker.random();
  const target = chosen[0];
  if (roll < 0.25 && target !== undefined) {
    const shape = picker.pick(handShapes);
    const written: Chosen = {
      ...target,
      present: true,
      writeKind: "update",
    };
    const units = sprinkle(
      contractUnits(
        [written, ...chosen.slice(1)],
        picker,
        new Map([
          [target.field.name, handShaped(target.field, target.oldValue, shape)],
        ]),
      ),
      picker,
    );
    return {
      index,
      eol,
      units,
      writes: [written, ...chosen.slice(1)].map(writeOf),
      expected: { kind: "refused", naming: target.field.name },
      oldForms: [],
      writeKinds: ["update"],
      handShape: shape,
    };
  }
  const units = sprinkle(contractUnits(chosen, picker, new Map()), picker);
  if (roll < 0.3) {
    return {
      index,
      eol,
      units: [
        ...units,
        { key: "owner_broken", lines: ["owner_broken: [unclosed"] },
      ],
      writes: chosen.map(writeOf),
      expected: { kind: "refused", naming: null },
      oldForms: [],
      writeKinds: [],
      handShape: "unparsed",
    };
  }
  return {
    index,
    eol,
    units,
    writes: chosen.map(writeOf),
    expected: chosen.every(keepsBytes)
      ? { kind: "unchanged" }
      : { kind: "written", units: expectedUnits(units, chosen) },
    oldForms: chosen.filter((item) => item.present).map((item) => item.oldForm),
    writeKinds: chosen.map((item) => item.writeKind),
    handShape: null,
  };
}

export function generatedHeaderCases(
  seed: number,
  count: number,
): readonly HeaderCase[] {
  return Array.from({ length: count }, (_, index) =>
    generatedCase(index, pickerFor(seed, index)),
  );
}
