import type { ContactValue } from "agent-wiki-core/notes";

export type ModeTableRow = {
  readonly label: string;
  readonly text: string;
  readonly noteBody: readonly ContactValue[];
  readonly noteBodyRule: string;
  readonly strict: readonly ContactValue[];
  readonly strictRule: string;
};

export const phone = (value: string): ContactValue => ({
  kind: "phone",
  value,
});

export const email = (value: string): ContactValue => ({
  kind: "email",
  value,
});

export const row = (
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

export const both = (
  label: string,
  text: string,
  expected: readonly ContactValue[],
  rule = "found",
): ModeTableRow => row(label, text, expected, rule, expected, rule);

export const falsePositiveRows: readonly ModeTableRow[] = [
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
