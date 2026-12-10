import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const fullSkillPath = join(root, "skills", "wiki", "SKILL.md");
const referencePath = join(
  root,
  "skills",
  "wiki",
  "references",
  "ingestion-and-connectors.md",
);

test("the wiki skill registers references/ingestion-and-connectors.md with its when-to-read line", () => {
  const skill = readFileSync(fullSkillPath, "utf8");
  expect(skill).toContain("references/ingestion-and-connectors.md");
  expect(skill).toMatch(
    /writing, checking or running a connector, or opening an original/i,
  );
});

test("ingestion-and-connectors reference covers live connector seams, grammar, kit, and resolver failures", () => {
  const page = readFileSync(referencePath, "utf8");

  expect(page).toMatch(/source locator/i);
  expect(page).toMatch(/original resolver/i);
  expect(page).toContain("source-id");
  expect(page).toContain("content");
  expect(page).toMatch(/row number/i);
  expect(page).toContain("opaqueCode");
  expect(page).toContain("opaqueBytes");
  expect(page).toMatch(/124/);
  expect(page).toMatch(/200/);
  expect(page).toContain("connectorConformance");
  expect(page).toMatch(/two.*machines/i);
  expect(page).toContain("not-found");
  expect(page).toContain("unavailable");
  expect(page).toContain("version-unknown");
});

test("ingestion-and-connectors reference carries the never-written sentence, ask-then-open guidance, three worked examples, and zero product names", () => {
  const page = readFileSync(referencePath, "utf8");

  expect(page).toMatch(
    /nothing a resolver returns is written to a note, the weekly log or the item store/i,
  );
  expect(page).toMatch(/message store/i);
  expect(page).toMatch(/meeting notes/i);
  expect(page).toMatch(/calendar/i);
  expect(page).toContain("UID");
  expect(page).not.toMatch(
    /\b(whatsapp|imessage|slack|gmail|outlook|notion|granola|linear|apple|google|zoom|teams|telegram|signal)\b/i,
  );
  expect(page).toMatch(/## Ask-then-open for source originals/);
  expect(page).toContain("evidence show");
  expect(page).toContain("OriginalAccess");
  expect(page).toContain('"open"');
  expect(page).toContain('"ask-owner"');
  expect(page).toContain('"none"');
  expect(page).toMatch(
    /1\.\s+`none`:[\s\S]*?2\.\s+`ask-owner`:[\s\S]*?3\.\s+`open`:/,
  );
});

test("ingestion-and-connectors reference covers item consent fields, opt-in kind declaration security note, retraction, and kit enforcement", () => {
  const page = readFileSync(referencePath, "utf8");

  expect(page).toMatch(/## Item consent/);
  expect(page).toContain("all-participants");
  expect(page).toContain("consent.recorded");
  expect(page).toContain("consent.reference");
  expect(page).toContain('consent: "required"');
  expect(page).toContain("consent-missing");
  expect(page).toContain("sample-batch-invalid");
  expect(page).toMatch(/opt-in/i);
  expect(page).toContain("ADR 0002");
  expect(page).toMatch(/retraction/i);
  expect(page).toMatch(/erasure/i);
  expect(page).toContain("chapter plan");
  expect(page).toMatch(/approved chapters.*claim evidence/i);
});

test("ingestion-and-connectors reference covers ownWordsSource enforcement, legacy text count, and transcript placement", () => {
  const page = readFileSync(referencePath, "utf8");

  expect(page).toMatch(/## Own-words source and transcripts/);
  expect(page).toContain("ownWordsSource");
  expect(page).toContain("text-not-own-words");
  expect(page).toContain("reflectionSource");
  expect(page).toContain("reflectionKind");
  expect(page).toMatch(
    /separate text-enabled kind without `consent: "required"`/i,
  );
  expect(page).toContain("nonOwnWordsTextRows");
  expect(page).toContain("sample-batch-invalid");
  expect(page).toMatch(/transcript.*beside.*audio.*source/i);
  expect(page).toMatch(/source locator/i);
});

test("ingestion-and-connectors reference covers scheduled sources, read-time late-item rule, chapter cutoff, moved events, and read-only rule", () => {
  const page = readFileSync(referencePath, "utf8");

  expect(page).toMatch(/## Scheduled sources/);
  expect(page).toContain("scheduled: true");
  expect(page).toContain("occurred > arrived");
  expect(page).toContain("occurred <= arrived");
  expect(page).toContain("ingestion-batch plan");
  expect(page).toContain("evidenceBasis");
  expect(page).toContain("chapter plan");
  expect(page).toContain("scheduledMoveFixture");
  expect(page).toContain("scheduled-move");
  expect(page).toMatch(/same item ID and source locator/i);
  expect(page).toMatch(/never write back to calendars or propose events/i);
});

test("ingestion-and-connectors reference documents holds strictest with wiki-that-may-hold-strictest-notes wording", () => {
  const page = readFileSync(referencePath, "utf8");

  expect(page).toMatch(/## Strictest-only item kinds/);
  expect(page).toContain('holds: "strictest"');
  expect(page).toContain("a wiki that may hold strictest notes");
  expect(page).toContain('relationship.highestLevel: "strictest"');
  expect(page).toContain("SurfaceProfile.highestLevel");
  expect(page).toMatch(/never echoes the item kind name/i);
  expect(page).not.toMatch(/not locked storage/i);
});
