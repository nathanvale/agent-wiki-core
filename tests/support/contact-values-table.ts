import type { ContactValue } from "agent-wiki-core/notes";

export type ModeTableRow = {
  readonly label: string;
  readonly text: string;
  readonly noteBody: readonly ContactValue[];
  readonly noteBodyRule: string;
  readonly strict: readonly ContactValue[];
  readonly strictRule: string;
};

const phone = (value: string): ContactValue => ({ kind: "phone", value });
const email = (value: string): ContactValue => ({ kind: "email", value });

const row = (
  label: string,
  text: string,
  noteBody: readonly ContactValue[],
  noteBodyRule: string,
  strict: readonly ContactValue[],
  strictRule: string,
): ModeTableRow => ({
  label,
  text,
  noteBody,
  noteBodyRule,
  strict,
  strictRule,
});

const both = (
  label: string,
  text: string,
  expected: readonly ContactValue[],
  rule = "found",
): ModeTableRow => row(label, text, expected, rule, expected, rule);

const sampleEmail = "jane@example.com";

type PhoneShapeSample = {
  readonly name: string;
  readonly value: string;
  readonly trailingDigitFitsNoteBody: boolean;
  readonly leadingPlusFitsNoteBody: boolean;
};

const phoneShapes: readonly PhoneShapeSample[] = [
  {
    name: "+ international",
    value: "+61412345678",
    trailingDigitFitsNoteBody: true,
    leadingPlusFitsNoteBody: true,
  },
  {
    name: "00 international",
    value: "0061412345678",
    trailingDigitFitsNoteBody: true,
    leadingPlusFitsNoteBody: false,
  },
  {
    name: "04 mobile",
    value: "0412345678",
    trailingDigitFitsNoteBody: false,
    leadingPlusFitsNoteBody: false,
  },
  {
    name: "02 landline",
    value: "0298765432",
    trailingDigitFitsNoteBody: false,
    leadingPlusFitsNoteBody: false,
  },
  {
    name: "1300 service",
    value: "1300123456",
    trailingDigitFitsNoteBody: false,
    leadingPlusFitsNoteBody: true,
  },
  {
    name: "07 11-digit mobile",
    value: "07700900123",
    trailingDigitFitsNoteBody: false,
    leadingPlusFitsNoteBody: false,
  },
  {
    name: "North American",
    value: "212-555-1234",
    trailingDigitFitsNoteBody: false,
    leadingPlusFitsNoteBody: true,
  },
];

const neutralBoundaries: readonly (readonly [
  name: string,
  before: string,
  after: string,
])[] = [
  ["start and end of text", "", ""],
  ["start of line", "note\n", ""],
  ["end of line", "", "\nnote"],
  ["space before", " ", ""],
  ["space after", "", " "],
  ["tab before", "\t", ""],
  ["tab after", "", "\t"],
  ["dot before", ".", ""],
  ["dot after", "", "."],
  ["brackets around", "(", ")"],
  ["open bracket before", "(", ""],
  ["close bracket after", "", ")"],
  ["square brackets around", "[", "]"],
  ["double quotes around", '"', '"'],
  ["single quotes around", "'", "'"],
  ["comma before", ",", ""],
  ["comma after", "", ","],
  ["semicolon before", ";", ""],
  ["semicolon after", "", ";"],
  ["colon before", ":", ""],
  ["colon after", "", ":"],
  ["slash before", "/", ""],
  ["slash after", "", "/"],
  ["angle brackets around", "<", ">"],
  ["markdown link label", "[", "](https://example.com)"],
];

function emailBoundaryRows(): ModeTableRow[] {
  return [
    ...neutralBoundaries.map(([name, before, after]) =>
      both(`email: ${name}`, `${before}${sampleEmail}${after}`, [
        email(sampleEmail),
      ]),
    ),
    both("email: markdown mailto link", `[text](mailto:${sampleEmail})`, [
      email(sampleEmail),
    ]),
    both("email: letter before", `x${sampleEmail}`, [email(`x${sampleEmail}`)]),
    both("email: letter after", `${sampleEmail}x`, [email(`${sampleEmail}x`)]),
    both("email: digit before", `1${sampleEmail}`, [email(`1${sampleEmail}`)]),
    both("email: digit after", `${sampleEmail}1`, [email(sampleEmail)]),
    both("email: underscore before", `_${sampleEmail}`, [
      email(`_${sampleEmail}`),
    ]),
    both("email: underscore after", `${sampleEmail}_1`, [email(sampleEmail)]),
    both("email: hyphen before", `-${sampleEmail}`, [email(`-${sampleEmail}`)]),
    both("email: hyphen after", `${sampleEmail}-1`, [email(sampleEmail)]),
    both("email: plus before", `+${sampleEmail}`, [email(`+${sampleEmail}`)]),
    both("email: plus after", `${sampleEmail}+`, [email(sampleEmail)]),
  ];
}

function phoneBoundaryRowsFor(shape: PhoneShapeSample): ModeTableRow[] {
  const hasPlus = shape.value.startsWith("+");
  const prefixedPlusValue = hasPlus ? shape.value : `+${shape.value}`;
  return [
    ...neutralBoundaries.map(([name, before, after]) =>
      both(
        `phone (${shape.name}): ${name}`,
        `${before}${shape.value}${after}`,
        [phone(shape.value)],
      ),
    ),
    both(
      `phone (${shape.name}): markdown tel link`,
      `[call](tel:${shape.value})`,
      [phone(shape.value)],
    ),
    both(
      `phone (${shape.name}): letter before`,
      `x${shape.value}`,
      [],
      "not found: touches letter",
    ),
    both(
      `phone (${shape.name}): letter after`,
      `${shape.value}x`,
      [],
      "not found: touches letter",
    ),
    row(
      `phone (${shape.name}): digit before`,
      `1${shape.value}`,
      [],
      hasPlus
        ? "not found: leading + touches digit"
        : "not found: fits no note-body shape",
      hasPlus ? [] : [phone(`1${shape.value}`)],
      hasPlus ? "not found: leading + touches digit" : "found",
    ),
    row(
      `phone (${shape.name}): digit after`,
      `${shape.value}1`,
      shape.trailingDigitFitsNoteBody ? [phone(`${shape.value}1`)] : [],
      shape.trailingDigitFitsNoteBody
        ? "found"
        : "not found: fits no note-body shape",
      [phone(`${shape.value}1`)],
      "found",
    ),
    row(
      `phone (${shape.name}): underscore before`,
      `_${shape.value}`,
      [],
      "not found: note-body phone touches _",
      [phone(shape.value)],
      "found",
    ),
    row(
      `phone (${shape.name}): underscore after`,
      `${shape.value}_`,
      [],
      "not found: note-body phone touches _",
      [phone(shape.value)],
      "found",
    ),
    both(`phone (${shape.name}): hyphen before`, `-${shape.value}`, [
      phone(shape.value),
    ]),
    both(`phone (${shape.name}): hyphen after`, `${shape.value}-`, [
      phone(shape.value),
    ]),
    row(
      `phone (${shape.name}): plus before`,
      `+${shape.value}`,
      shape.leadingPlusFitsNoteBody ? [phone(prefixedPlusValue)] : [],
      shape.leadingPlusFitsNoteBody
        ? "found"
        : "not found: + international cannot start with 0",
      [phone(prefixedPlusValue)],
      "found",
    ),
    both(`phone (${shape.name}): plus after`, `${shape.value}+`, [
      phone(shape.value),
    ]),
  ];
}

const falsePositiveRows: readonly ModeTableRow[] = [
  both("false positive: version 1.2.3", "1.2.3", [], "not found: < 8 digits"),
  both(
    "false positive: version v10.0.4",
    "v10.0.4",
    [],
    "not found: letter and < 8 digits",
  ),
  row(
    "false positive: file name photo@2x.png",
    "photo@2x.png",
    [],
    "not found: note-body file-suffix exemption",
    [email("photo@2x.png")],
    "found: strict has no file-suffix exemption",
  ),
  row(
    "false positive: file name logo@3x.svg",
    "logo@3x.svg",
    [],
    "not found: note-body file-suffix exemption",
    [email("logo@3x.svg")],
    "found: strict has no file-suffix exemption",
  ),
  both(
    "false positive: at-mention @sam",
    "@sam",
    [],
    "not found: no local/domain",
  ),
  both("false positive: git user@host", "user@host", [], "not found: no dot"),
  row(
    "false positive: ISO date 2026-11-30",
    "2026-11-30",
    [],
    "not found: note-body date blanking",
    [],
    "not found: strict ISO date blanking",
  ),
  row(
    "false positive: YMD slash date 2026/11/30",
    "2026/11/30",
    [],
    "not found: note-body date blanking",
    [],
    "not found: slash is not a separator",
  ),
  row(
    "false positive: YMD dot date 2026.11.30",
    "2026.11.30",
    [],
    "not found: note-body date blanking",
    [phone("2026.11.30")],
    "found: strict blanks ISO YYYY-MM-DD only",
  ),
  row(
    "false positive: DMY slash date 30/11/2026",
    "30/11/2026",
    [],
    "not found: note-body date blanking",
    [],
    "not found: slash is not a separator",
  ),
  row(
    "false positive: DMY hyphen date 30-11-2026",
    "30-11-2026",
    [],
    "not found: note-body date blanking",
    [phone("30-11-2026")],
    "found: strict blanks ISO YYYY-MM-DD only",
  ),
  row(
    "false positive: DMY dot date 30.11.2026",
    "30.11.2026",
    [],
    "not found: note-body date blanking",
    [phone("30.11.2026")],
    "found: strict blanks ISO YYYY-MM-DD only",
  ),
  row(
    "false positive: DMY space date 30 11 2026",
    "30 11 2026",
    [],
    "not found: note-body date blanking",
    [phone("30 11 2026")],
    "found: strict blanks ISO YYYY-MM-DD only",
  ),
  row(
    "false positive: ISO date-time Z",
    "2026-11-30T09:00:00Z",
    [],
    "not found: note-body date blanking",
    [],
    "not found: strict ISO date-time blanking",
  ),
  row(
    "false positive: ISO date-time offset",
    "2026-11-30T09:00:00.123+11:00",
    [],
    "not found: note-body date blanking",
    [],
    "not found: strict ISO date-time blanking",
  ),
  both("false positive: time 09:30:00", "09:30:00", [], "not found: colon"),
  row(
    "false positive: UUID",
    "550e8400-e29b-41d4-a716-446655440000",
    [],
    "not found: touches hex letters",
    [],
    "not found: strict UUID blanking",
  ),
  both(
    "false positive: 40-character hexadecimal hash",
    "426e5dbdb09fada8950f3aaea3b5204f1da40907",
    [],
    "not found: touches hex letters",
  ),
  row(
    "false positive: 19-digit number",
    "1234567890123456789",
    [],
    "not found: exceeds 17-digit limit",
    [],
    "not found: exceeds 15-digit limit",
  ),
];

const bracketAndPlusRows: readonly ModeTableRow[] = [
  both("brackets: (0412) (345) 678", "(0412) (345) 678", [
    phone("(0412) (345) 678"),
  ]),
  both("brackets: (0412)(345)678", "(0412)(345)678", [phone("(0412)(345)678")]),
  both("brackets: (0412)-(345)-678", "(0412)-(345)-678", [
    phone("(0412)-(345)-678"),
  ]),
  both("brackets: +(61) (4) 123 456", "+(61) (4) 123 456", [
    phone("+(61) (4) 123 456"),
  ]),
  both("brackets: +(61)-(4)-123-456", "+(61)-(4)-123-456", [
    phone("+(61)-(4)-123-456"),
  ]),
  both("brackets: 0412 (345) (678)", "0412 (345) (678)", [
    phone("0412 (345) (678)"),
  ]),
  both(
    "brackets: outer parens around bracketed phone",
    "((0412) 345 678)",
    [phone("(0412) 345 678")],
    "found without unmatched outer bracket",
  ),
  both(
    "leading plus: ++61412345678",
    "++61412345678",
    [phone("+61412345678")],
    "found: first + is punctuation",
  ),
  both(
    "leading plus: x ++61 412 345 678",
    "x ++61 412 345 678",
    [phone("+61 412 345 678")],
    "found: first + is punctuation",
  ),
  both(
    "leading plus: chat:foo+0412345678",
    "chat:foo+0412345678",
    [],
    "not found: leading + touches letter",
  ),
  both(
    "leading plus: chat:1+61412345678",
    "chat:1+61412345678",
    [],
    "not found: leading + touches digit",
  ),
  row(
    "adjacent token: phone after letter-prefixed digit in locator",
    "chat:msg1_0412345678",
    [],
    "not found: note-body phone touches _",
    [phone("0412345678")],
    "found: strict phone touches no letter or digit",
  ),
  both("adjacent token: phone before time token in prose", "0412 345 678 2pm", [
    phone("0412 345 678"),
  ]),
];

export const contactValuesBoundaryTable: readonly ModeTableRow[] = [
  ...emailBoundaryRows(),
  ...phoneShapes.flatMap(phoneBoundaryRowsFor),
  ...falsePositiveRows,
  ...bracketAndPlusRows,
];
