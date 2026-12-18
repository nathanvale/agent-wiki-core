import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readGlossary } from "../scripts/glossary.ts";
import { namedThingsIn } from "./support/nightly-run.ts";
import { root } from "./support/wiki.ts";

const skillPath = join(root, "skills/wiki/SKILL.md");
const rhythmsPath = join(root, "skills/wiki/references/rhythms.md");
const rhythmsGlossaryPath = join(root, "docs/rhythms/GLOSSARY.md");

const rhythmsLine =
  "- **Running or scheduling the nightly run, running the weekly check-in, closing a chapter, or capturing something on the spot**: read [rhythms](references/rhythms.md) for the nightly order, what unattended mode refuses, the weekly check-in, the chapter's monthly or quarterly close, and ad hoc capture.";

const requiredPhrases: readonly (readonly [string, string])[] = [
  ["the nightly rhythm", "**Nightly**"],
  ["the weekly rhythm", "**Weekly**"],
  ["the chapter rhythm", "**By chapter**"],
  [
    "ad hoc capture, which is not a rhythm",
    "Capture has no time and is not a rhythm",
  ],
  ["the nightly order", "## The nightly order"],
  ["the self-test", "Self-test, before step 1"],
  ["the uncited read after the push", "read after the push"],
  ["no rescue at night", "never with `--rescue`"],
  ["the nightly writer is not built", "the nightly writer, is not built yet"],
  ["erasing is refused", "erasing evidence"],
  ["an own-words push is refused", "own-words source"],
  ["chapter writing is refused", "writing a chapter"],
  [
    "capture is refused",
    "capture by `reflection add`, or by `brief refresh --rescue`",
  ],
  ["owner-kind rows are refused", "log rows of an owner kind"],
  ["next-time notes are refused", "next-time notes"],
  ["rows without pushed evidence are refused", "do not cite pushed evidence"],
  ["the refusal cause", "`DOMAIN_OWNER_REQUIRED`"],
  [
    "the finding kinds",
    "`owner-kind-unattended`, `next-time-unattended` or `pushed-evidence-missing`",
  ],
  [
    "the variable passed to every process",
    "`WIKI_UNATTENDED=1` to every process",
  ],
  ["the whole-environment rule", "whole process environment as `environment`"],
  ["no environment file", "`env = false`"],
  ["the drafting-agent limit", "not a drafting agent that clears the variable"],
  ["the hand-edit rule", "left as it is at night"],
  ["the run day rule", "after local midnight"],
  ["note titles in the morning line", "only by note title"],
  ["notifying the owner", "Notify the owner when no morning line arrives"],
  ["the weekly check-in command", "`weekly-log plan --check-in`"],
  ["the check-in takes about three minutes", "about three minutes"],
  ["correcting a row", "`correction` row"],
  [
    "monthly or quarterly chapters",
    "monthly or quarterly by the record's chapter length",
  ],
  ["the draft chapter", "draft chapter"],
  ["the moment title", "picks the moment title"],
  ["capture at any time", "at any time with `reflection add`"],
  [
    "the private settings sentence",
    "The consumer's schedule, machine and connector list sit in its private settings",
  ],
  ["the pointer to relationships", "[relationships](relationships.md)"],
];

function readRhythmsPage(): string {
  expect(existsSync(rhythmsPath), `Expected ${rhythmsPath}.`).toBe(true);
  return readFileSync(rhythmsPath, "utf8");
}

function enforcedAvoidWords(): readonly string[] {
  return readGlossary(
    readFileSync(rhythmsGlossaryPath, "utf8"),
    "docs/rhythms/GLOSSARY.md",
  ).terms.flatMap((term) => term.avoid);
}

function avoidWordsIn(text: string): readonly string[] {
  return enforcedAvoidWords().filter((word) =>
    new RegExp(
      `\\b${word.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\b`,
      "iu",
    ).test(text),
  );
}

describe("the rhythms page", () => {
  test("the wiki skill's References list has the rhythms line with its when-to-read text", () => {
    expect(readFileSync(skillPath, "utf8").split("\n")).toContain(rhythmsLine);
  });

  test("the page holds each rhythm, the nightly order, every refusal, the environment rules, the run day, the check-in, the chapter and capture", () => {
    const page = readRhythmsPage().replaceAll(/\s+/gu, " ");
    const missing = requiredPhrases
      .filter(([, phrase]) => !page.includes(phrase))
      .map(([what]) => what);
    expect(missing).toEqual([]);
  });

  test("the page names no product, machine or person and none of the rhythms glossary's enforced avoided words", () => {
    const page = readRhythmsPage();
    expect(namedThingsIn(page)).toEqual([]);
    expect(enforcedAvoidWords()).toContain("cron");
    expect(avoidWordsIn(page)).toEqual([]);
  });

  test("a planted avoided word is caught by the scan", () => {
    expect(avoidWordsIn(`${readRhythmsPage()} Run it from cron. `)).toEqual([
      "cron",
    ]);
  });
});
