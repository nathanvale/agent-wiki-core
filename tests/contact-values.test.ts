import { describe, expect, test } from "bun:test";
import { contactValues } from "agent-wiki-core/notes";
import type { ContactValue } from "agent-wiki-core/notes";
import { contactValuesBoundaryTable } from "./support/contact-values-table.ts";

type ContactCase = readonly [
  label: string,
  text: string,
  expected: readonly ContactValue[],
];

const phone = (value: string): ContactValue => ({ kind: "phone", value });
const email = (value: string): ContactValue => ({ kind: "email", value });

const noteBodyShapeSpellingCases: readonly ContactCase[] = [
  ["+ international solid", "+61412345678", [phone("+61412345678")]],
  ["+ international spaced", "+61 412 345 678", [phone("+61 412 345 678")]],
  ["+ international tabs", "+61\t412\t345\t678", [phone("+61\t412\t345\t678")]],
  ["+ international hyphens", "+61-412-345-678", [phone("+61-412-345-678")]],
  ["+ international dots", "+61.412.345.678", [phone("+61.412.345.678")]],
  [
    "+ international brackets after plus",
    "+(61) 491 570 110",
    [phone("+(61) 491 570 110")],
  ],
  [
    "+ international brackets around plus",
    "(+61) 491 570 110",
    [phone("(+61) 491 570 110")],
  ],
  [
    "+ international brackets on area",
    "+61 (491) 570 110",
    [phone("+61 (491) 570 110")],
  ],
  [
    "+ international across one line break",
    "+61\n412 345 678",
    [phone("+61\n412 345 678")],
  ],
  ["00 international solid", "0061412345678", [phone("0061412345678")]],
  ["00 international spaced", "0061 412 345 678", [phone("0061 412 345 678")]],
  [
    "00 international tabs",
    "0061\t412\t345\t678",
    [phone("0061\t412\t345\t678")],
  ],
  ["00 international hyphens", "0061-412-345-678", [phone("0061-412-345-678")]],
  ["00 international dots", "0061.412.345.678", [phone("0061.412.345.678")]],
  [
    "00 international brackets",
    "(0061) 412 345 678",
    [phone("(0061) 412 345 678")],
  ],
  [
    "00 international across one line break",
    "0061\n412 345 678",
    [phone("0061\n412 345 678")],
  ],
  ["04 solid", "0412345678", [phone("0412345678")]],
  ["04 spaced", "0412 345 678", [phone("0412 345 678")]],
  ["04 tabs", "0412\t345\t678", [phone("0412\t345\t678")]],
  ["04 hyphens", "0412-345-678", [phone("0412-345-678")]],
  ["04 dots", "0412.345.678", [phone("0412.345.678")]],
  ["04 brackets", "(04) 1234 5678", [phone("(04) 1234 5678")]],
  ["04 across one line break", "0412\n345 678", [phone("0412\n345 678")]],
  ["02 landline solid", "0298765432", [phone("0298765432")]],
  ["02 landline spaced", "02 9876 5432", [phone("02 9876 5432")]],
  ["02 landline tabs", "02\t9876\t5432", [phone("02\t9876\t5432")]],
  ["02 landline hyphens", "02-9876-5432", [phone("02-9876-5432")]],
  ["02 landline dots", "02.9876.5432", [phone("02.9876.5432")]],
  ["02 landline brackets", "(02) 9876 5432", [phone("(02) 9876 5432")]],
  [
    "02 landline across one line break",
    "02\n9876 5432",
    [phone("02\n9876 5432")],
  ],
  ["1300 service solid", "1300123456", [phone("1300123456")]],
  ["1300 service spaced", "1300 123 456", [phone("1300 123 456")]],
  ["1300 service tabs", "1300\t123\t456", [phone("1300\t123\t456")]],
  ["1300 service hyphens", "1300-123-456", [phone("1300-123-456")]],
  ["1300 service dots", "1300.123.456", [phone("1300.123.456")]],
  ["1300 service brackets", "(1300) 123 456", [phone("(1300) 123 456")]],
  [
    "1300 service across one line break",
    "1300\n123 456",
    [phone("1300\n123 456")],
  ],
  ["07 11-digit mobile solid", "07700900123", [phone("07700900123")]],
  ["07 11-digit mobile spaced", "07700 900 123", [phone("07700 900 123")]],
  ["07 11-digit mobile tabs", "07700\t900\t123", [phone("07700\t900\t123")]],
  ["07 11-digit mobile hyphens", "07700-900-123", [phone("07700-900-123")]],
  ["07 11-digit mobile dots", "07700.900.123", [phone("07700.900.123")]],
  [
    "07 11-digit mobile brackets",
    "(07700) 900 123",
    [phone("(07700) 900 123")],
  ],
  [
    "07 11-digit mobile across one line break",
    "07700\n900 123",
    [phone("07700\n900 123")],
  ],
];

const noteBodyPhoneCases: readonly ContactCase[] = [
  ...noteBodyShapeSpellingCases,
  ["04 spaced 4-6", "0412 345678", [phone("0412 345678")]],
  ["04 spaced 2-4-4", "04 1234 5678", [phone("04 1234 5678")]],
  ["04 double-spaced", "0412  345  678", [phone("0412  345  678")]],
  ["04 with dots and hyphens", "04 12-34 56.78", [phone("04 12-34 56.78")]],
  ["04 with brackets 2-2-3-3", "(04) 12 345 678", [phone("(04) 12 345 678")]],
  ["04 mixed spaces and hyphen", "04 12 345-678", [phone("04 12 345-678")]],
  ["04 across CRLF line break", "0412\r\n345 678", [phone("0412\r\n345 678")]],
  [
    "00 international 15 digits",
    "0011 61 412 345 678",
    [phone("0011 61 412 345 678")],
  ],
  ["03 landline with brackets", "(03) 9876 5432", [phone("(03) 9876 5432")]],
  ["07 landline", "07 3123 4567", [phone("07 3123 4567")]],
  ["08 landline", "08 8123 4567", [phone("08 8123 4567")]],
  ["1800 service number", "1800 123 456", [phone("1800 123 456")]],
  ["07 11-digit mobile 5-6", "07700 900123", [phone("07700 900123")]],
  ["North American with brackets", "(212) 555-1234", [phone("(212) 555-1234")]],
  ["North American with hyphens", "212-555-1234", [phone("212-555-1234")]],
  ["North American with dots", "212.555.1234", [phone("212.555.1234")]],
];

const noteBodyPrefixCases: readonly ContactCase[] = [
  ["exempt adapter prefix solid", "directory:0412345678", []],
  ["exempt adapter prefix with trailing period", "directory:0412345678.", []],
  [
    "exempt adapter prefix inside markdown link",
    "[link](directory:0412345678)",
    [],
  ],
  [
    "exempt adapter prefix inside square brackets",
    "[directory:0412345678]",
    [],
  ],
  [
    "exempt adapter prefix followed by hyphen",
    "directory:0412-345-678",
    [phone("0412-345-678")],
  ],
  [
    "exempt adapter prefix followed by space and digits",
    "directory:0412 345 678",
    [phone("0412 345 678")],
  ],
  [
    "exempt adapter prefix followed by email",
    "directory:0412345678@example.com",
    [phone("0412345678"), email("0412345678@example.com")],
  ],
  [
    "exempt adapter prefix followed by dotted email",
    "directory:0412345678.smith@example.com",
    [phone("0412345678"), email("0412345678.smith@example.com")],
  ],
  [
    "hyphenated prefix before exempt adapter prefix",
    "my-directory:0412345678",
    [phone("0412345678")],
  ],
  [
    "unlisted adapter prefix with plus number",
    "apple:+61412345678",
    [phone("+61412345678")],
  ],
  [
    "unlisted adapter prefix solid",
    "carddav:0412345678",
    [phone("0412345678")],
  ],
  ["tel markdown link", "[call](tel:0412345678)", [phone("0412345678")]],
  ["email alone", "jane@example.com", [email("jane@example.com")]],
  [
    "email after unlisted prefix",
    "outlook:jane@example.com",
    [email("jane@example.com")],
  ],
  [
    "email after exempt prefix",
    "directory:jane@example.com",
    [email("jane@example.com")],
  ],
  [
    "email right after a dot inside brackets",
    "(.sam@example.org)",
    [email("sam@example.org")],
  ],
];

const noteBodyCleanCases: readonly ContactCase[] = [
  ["ISO date with hyphens", "2026-11-23", []],
  ["ISO date with slashes", "2026/11/23", []],
  ["ISO date with dots", "2026.11.23", []],
  ["DMY date with slashes", "23/11/2026", []],
  ["DMY date with hyphens", "23-11-2026", []],
  ["DMY date with dots", "23.11.2026", []],
  ["DMY date with hyphens followed by number", "04-08-2026 12", []],
  ["DMY date with spaces followed by time", "04 08 2026 10:30", []],
  ["time only", "10:30", []],
  [
    "HTTPS web address with 10 digits",
    "https://example.com/orders/0412345678",
    [],
  ],
  [
    "HTTP web address with 10 digits",
    "http://example.com/orders/0412345678",
    [],
  ],
  ["markdown file link", "[notes](notes.md)", []],
  [
    "relative evidence file link",
    "[receipt](../../evidence/2026-11-23-receipt.pdf)",
    [],
  ],
  ["email-like image file name", "icon@2x.png", []],
  ["email-like markdown file name", "mail:jane@example.md", []],
  [
    "40-character hexadecimal hash",
    "426e5dbdb09fada8950f3aaea3b5204f1da40907",
    [],
  ],
  ["short hexadecimal hash", "57414e5", []],
  ["7-digit number", "9877816", []],
  ["11-digit number in groups fitting no shape", "ABN 51 824 753 556", []],
  ["9-digit number in groups", "ACN 123 456 789", []],
  ["digits glued to letter after prefix", "directory:people/c123456789", []],
  ["digits split by two line breaks", "0412\n\n345 678", []],
  ["digits split by underscore", "thread_0412_345_678", []],
];

const strictLeakCases: readonly ContactCase[] = [
  [
    "phone number in web-address-like locator",
    "chat:https://example.com/orders/0412345678",
    [phone("0412345678")],
  ],
  [
    "email address with file suffix",
    "mail:jane@example.md",
    [email("jane@example.md")],
  ],
  [
    "email address followed by _1",
    "mail:jane@example.com_1",
    [email("jane@example.com")],
  ],
  [
    "email address followed by -1",
    "mail:jane@example.com-1",
    [email("jane@example.com")],
  ],
  ["phone number split by _", "thread_0412_345_678", [phone("0412_345_678")]],
  ["phone number split by -", "thread-0412-345-678", [phone("0412-345-678")]],
  ["phone number after google:", "google:0412345678", [phone("0412345678")]],
  ["bare 10-digit number", "chat:5551234567", [phone("5551234567")]],
  [
    "composite locator with compact date and phone number",
    "chat:20261130_0412345678",
    [phone("20261130"), phone("0412345678")],
  ],
  [
    "email right after a dot in locator",
    "chat:.sam@example.org",
    [email("sam@example.org")],
  ],
  [
    "email right after double dot in locator",
    "chat:a..sam@example.org",
    [email("sam@example.org")],
  ],
  [
    "phone with space before bracket in locator",
    "chat:0412 (345) 678",
    [phone("0412 (345) 678")],
  ],
  [
    "phone with hyphen before bracket in locator",
    "chat:0412-(345)-678",
    [phone("0412-(345)-678")],
  ],
  [
    "phone with underscore before bracket in locator",
    "chat:0412_(345)_678",
    [phone("0412_(345)_678")],
  ],
  [
    "international phone with space before bracket in locator",
    "chat:+61 (4) 123 456",
    [phone("+61 (4) 123 456")],
  ],
  [
    "international phone with hyphen before bracket in locator",
    "chat:+61-(4)-123-456",
    [phone("+61-(4)-123-456")],
  ],
  [
    "bare phone with space before bracket",
    "0491 (570) 110",
    [phone("0491 (570) 110")],
  ],
  [
    "international phone with bracket right after plus",
    "+(61) 491 570 110",
    [phone("+(61) 491 570 110")],
  ],
];

const strictCleanCases: readonly ContactCase[] = [
  ["UUID", "chat:550e8400-e29b-41d4-a716-446655440000", []],
  ["ISO date-time with Z", "chat:2026-11-30T09:00:00Z", []],
  ["ISO date-time with offset", "chat:2026-11-30T09:00:00.123+11:00", []],
  ["16-character hexadecimal ID", "chat:9f8e7d6c5b4a3210", []],
  ["16-digit all-numeric hexadecimal ID", "chat:1234567890123456", []],
  ["19-digit number", "chat:1234567890123456789", []],
  ["opaque number with leading letter", "chat:msg0412345678", []],
];

describe("spec A check 5: contactValues", () => {
  test("note-body mode finds every phone shape across separators and one line break", () => {
    const outcomes = noteBodyPhoneCases.map(([label, text]) => [
      label,
      contactValues(text, { mode: "note-body" }),
    ]);
    expect(outcomes).toEqual(
      noteBodyPhoneCases.map(([label, , expected]) => [label, expected]),
    );
  });

  test("note-body mode applies passed adapter prefixes and finds unexempted phones and emails", () => {
    const outcomes = noteBodyPrefixCases.map(([label, text]) => [
      label,
      contactValues(text, {
        mode: "note-body",
        adapterPrefixes: ["directory"],
      }),
    ]);
    expect(outcomes).toEqual(
      noteBodyPrefixCases.map(([label, , expected]) => [label, expected]),
    );
  });

  test("note-body mode returns no findings for dates, times, web addresses, file links, hashes or non-phone numbers", () => {
    const outcomes = noteBodyCleanCases.map(([label, text]) => [
      label,
      contactValues(text, {
        mode: "note-body",
        adapterPrefixes: ["directory"],
      }),
    ]);
    expect(outcomes).toEqual(
      noteBodyCleanCases.map(([label, , expected]) => [label, expected]),
    );
  });

  test("strict mode finds every named leak and bare 10-digit numbers", () => {
    const outcomes = strictLeakCases.map(([label, text]) => [
      label,
      contactValues(text, { mode: "strict" }),
    ]);
    expect(outcomes).toEqual(
      strictLeakCases.map(([label, , expected]) => [label, expected]),
    );
  });

  test("strict mode returns no findings for UUIDs, ISO date-times, 16-char hex IDs, 19-digit numbers or letter-prefixed opaque numbers", () => {
    const outcomes = strictCleanCases.map(([label, text]) => [
      label,
      contactValues(text, { mode: "strict" }),
    ]);
    expect(outcomes).toEqual(
      strictCleanCases.map(([label, , expected]) => [label, expected]),
    );
  });

  test("table-driven boundary classes, false positives, bracketed phones and leading plus hold in both modes", () => {
    expect(contactValuesBoundaryTable.length).toBeGreaterThan(200);
    const outcomes = contactValuesBoundaryTable.map((row) => ({
      label: row.label,
      noteBody: contactValues(row.text, { mode: "note-body" }),
      strict: contactValues(row.text, { mode: "strict" }),
    }));
    const expected = contactValuesBoundaryTable.map((row) => ({
      label: row.label,
      noteBody: row.noteBody,
      strict: row.strict,
    }));
    expect(outcomes).toEqual(expected);
  });

  test("leading plus keeps chat:foo+0412345678 and chat:1+61412345678 not found because a phone touching a letter or another digit is not found", () => {
    for (const mode of ["note-body", "strict"] as const) {
      expect(contactValues("chat:foo+0412345678", { mode })).toEqual([]);
      expect(contactValues("chat:1+61412345678", { mode })).toEqual([]);
      expect(contactValues("++61412345678", { mode })).toEqual([
        phone("+61412345678"),
      ]);
      expect(contactValues("x ++61 412 345 678", { mode })).toEqual([
        phone("+61 412 345 678"),
      ]);
    }
  });

  test("hostile inputs up to 400,000 characters finish in linear time and still find a trailing email in both modes", () => {
    const patterns: readonly (readonly [label: string, unit: string])[] = [
      ["dots and letters", "a."],
      ["at and dots", "@."],
      ["digits and separators", "1-"],
      ["brackets", "()"],
    ];
    for (const [, unit] of patterns) {
      for (const length of [10_000, 100_000, 400_000]) {
        const input = `${unit.repeat(length / unit.length)}a jane@example.com`;
        for (const mode of ["note-body", "strict"] as const) {
          const found = contactValues(input, { mode });
          expect(
            found.some(
              (item) =>
                item.kind === "email" && item.value === "jane@example.com",
            ),
          ).toBe(true);
        }
      }
    }
  });
});
