import type { ContactValue } from "agent-wiki-core/notes";
import {
  both,
  email,
  falsePositiveRows,
  phone,
  row,
} from "./contact-values-rows.ts";
import type { ModeTableRow } from "./contact-values-rows.ts";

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

const embeddedTokenEmails: readonly (readonly [
  label: string,
  address: string,
])[] = [
  ["email with UUID", "reply+550e8400-e29b-41d4-a716-446655440000@example.org"],
  ["email with YMD hyphen date", "digest.2026-11-30@example.org"],
  ["email with YMD dot date", "digest.2026.11.30@example.org"],
  ["email with DMY hyphen date", "jo.30-11-2026@example.org"],
  ["email with DMY dot date", "jo.30.11.2026@example.org"],
  ["email with YMD hyphen date in domain", "jo@2026-11-30.example.org"],
];

const emailAffixBoundaries: readonly (readonly [
  name: string,
  before: string,
  after: string,
  expectedBefore: string,
  expectedAfter: string,
])[] = [
  ["markdown mailto link", "[text](mailto:", ")", "", ""],
  ["letter before", "x", "", "x", ""],
  ["letter after", "", "x", "", "x"],
  ["digit before", "1", "", "1", ""],
  ["digit after", "", "1", "", ""],
  ["underscore before", "_", "", "_", ""],
  ["underscore after", "", "_1", "", ""],
  ["hyphen before", "-", "", "-", ""],
  ["hyphen after", "", "-1", "", ""],
  ["plus before", "+", "", "+", ""],
  ["plus after", "", "+", "", ""],
];

function emailBoundaryRowsFor(
  labelPrefix: string,
  address: string,
): ModeTableRow[] {
  return [
    ...neutralBoundaries.map(([name, before, after]) =>
      both(`${labelPrefix}: ${name}`, `${before}${address}${after}`, [
        email(address),
      ]),
    ),
    ...emailAffixBoundaries.map(
      ([name, before, after, expectedBefore, expectedAfter]) =>
        both(`${labelPrefix}: ${name}`, `${before}${address}${after}`, [
          email(`${expectedBefore}${address}${expectedAfter}`),
        ]),
    ),
  ];
}

function emailBoundaryRows(): ModeTableRow[] {
  return [
    ...emailBoundaryRowsFor("email", sampleEmail),
    ...embeddedTokenEmails.flatMap(([label, address]) =>
      emailBoundaryRowsFor(label, address),
    ),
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

const emailOrderAndBracketRunCases: readonly (readonly [
  label: string,
  text: string,
  expected: readonly ContactValue[],
])[] = [
  [
    "reproduced email with UUID after mail: and plus",
    "mail:reply+550e8400-e29b-41d4-a716-446655440000@reply.example.org",
    [email("reply+550e8400-e29b-41d4-a716-446655440000@reply.example.org")],
  ],
  [
    "reproduced email with bare UUID after chat:",
    "chat:550e8400-e29b-41d4-a716-446655440000@example.com",
    [email("550e8400-e29b-41d4-a716-446655440000@example.com")],
  ],
  [
    "reproduced email with ISO date in local part after dot",
    "mail:digest.2026-11-30@example.com",
    [email("digest.2026-11-30@example.com")],
  ],
  [
    "reproduced email with ISO date in local part after hyphen",
    "mail:release-2026-11-02@example.org",
    [email("release-2026-11-02@example.org")],
  ],
  [
    "reproduced email with ISO date in domain label",
    "mail:jo@2026-11-02.example.org",
    [email("jo@2026-11-02.example.org")],
  ],
  [
    "reproduced email with DMY dot date in local part",
    "jo.01.02.1990@example.org",
    [email("jo.01.02.1990@example.org")],
  ],
  [
    "reproduced multi-group brackets: (+61 2) 9876 5432",
    "(+61 2) 9876 5432",
    [phone("(+61 2) 9876 5432")],
  ],
  [
    "reproduced multi-group brackets: (+61 412) 345 678",
    "(+61 412) 345 678",
    [phone("(+61 412) 345 678")],
  ],
  [
    "reproduced multi-group brackets: (04 12) 345 678",
    "(04 12) 345 678",
    [phone("(04 12) 345 678")],
  ],
  [
    "multi-group brackets: +(61 2) 9876 5432",
    "+(61 2) 9876 5432",
    [phone("+(61 2) 9876 5432")],
  ],
  [
    "multi-group brackets: 0412 (345 678)",
    "0412 (345 678)",
    [phone("0412 (345 678)")],
  ],
  [
    "multi-group brackets: outer parens around multi-group bracketed phone",
    "((04 12) 345 678)",
    [phone("(04 12) 345 678")],
  ],
  [
    "multi-group brackets: inner bracket that never closes is still found as written",
    "0412 (345 678",
    [phone("0412 (345 678")],
  ],
  [
    "multi-group brackets: a balanced stretch is preferred over a longer unbalanced one",
    "0412 345 678 (02 9876 5432)",
    [phone("0412 345 678"), phone("02 9876 5432")],
  ],
  [
    "email inside a web address: found because emails are read before web addresses are blanked",
    "https://example.com/share?to=jo@example.org",
    [email("jo@example.org")],
  ],
  [
    "phone inside an email: not reported a second time",
    "jo.0412345678@example.com",
    [email("jo.0412345678@example.com")],
  ],
  [
    "phone only partly inside an email: still found",
    "+61 412 345 678.jo@example.com",
    [phone("+61 412 345 678"), email("678.jo@example.com")],
  ],
];

export const contactValuesBoundaryTable: readonly ModeTableRow[] = [
  ...emailBoundaryRows(),
  ...phoneShapes.flatMap(phoneBoundaryRowsFor),
  ...falsePositiveRows,
  ...bracketAndPlusRows,
  ...emailOrderAndBracketRunCases.map(([label, text, expected]) =>
    both(label, text, expected),
  ),
];
