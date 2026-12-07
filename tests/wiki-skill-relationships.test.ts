import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseChapterTitle } from "../src/relationship/section/title/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  parseJsonRecord,
  readObject,
  readStringArray,
} from "./support/json.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheck,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { root } from "./support/wiki.ts";
import {
  formatReferenceDriftFindings,
  formatReferenceProse,
  liveFormatReferenceLabels,
  removeFormatReferenceCodeSpan,
} from "./support/wiki-skill-format-reference.ts";
import {
  expectedLensWordingOracle,
  expectedRelationalAnglesOracle,
  expectedThreeStepsOracle,
  expectedVoiceRulesOracle,
  extractWorkedExampleMarkdown,
  fixtureLensBookTitles,
  fullSkillPath,
  handEditInstructionFindings,
  markdownTableUnder,
  publicSurfacePath,
  readRelationshipsReference,
  requiredPagePatternsOracle,
  requiredPageTokensOracle,
  sectionLinesUnder,
} from "./support/wiki-skill-relationships.ts";

describe("spec E check 1: relationships page", () => {
  test("covers angles, voice rules, five steps, rules, and zero em or en dashes", () => {
    const page = readRelationshipsReference();
    expect(page).not.toMatch(/[\u2013\u2014]/);

    for (const angle of expectedRelationalAnglesOracle) {
      expect(page.toLowerCase()).toContain(angle);
    }
    for (const rule of expectedVoiceRulesOracle) {
      expect(page.toLowerCase()).toContain(rule);
    }

    const stepsSection = sectionLinesUnder(page, "Five steps").join("\n");
    for (const stepPrefix of ["1.", "2.", "3.", "4.", "5."]) {
      expect(stepsSection).toContain(stepPrefix);
    }
    for (const token of requiredPageTokensOracle) {
      expect(page).toContain(token);
    }
    for (const pattern of requiredPagePatternsOracle) {
      expect(page).toMatch(pattern);
    }
  });

  test("repeats neither the archetype table lens wording nor any real lens book title", () => {
    const page = readRelationshipsReference();
    expect(page).not.toContain(expectedLensWordingOracle);
    const lensBooks = fixtureLensBookTitles();
    expect(lensBooks.length).toBeGreaterThan(0);
    for (const book of lensBooks) {
      expect(page).not.toContain(book);
    }
  });

  test("worked example holds two consecutive monthly chapters newest first and passes family check and note check with zero findings", async () => {
    const page = readRelationshipsReference();
    const workedExample = extractWorkedExampleMarkdown(page);
    const headings = workedExample
      .split("\n")
      .filter((line) => line.startsWith("### "))
      .map((line) => line.slice(4).trim());
    expect(headings).toHaveLength(2);

    const [firstTitle, secondTitle] = headings.map((heading) =>
      parseChapterTitle(heading),
    );
    expect(firstTitle?.kind).toBe("approved");
    expect(secondTitle?.kind).toBe("approved");
    if (firstTitle?.kind === "approved" && secondTitle?.kind === "approved") {
      expect(firstTitle.chapterLength).toBe("month");
      expect(secondTitle.chapterLength).toBe("month");
      const [firstYear, firstMonth] = firstTitle.key.split("-").map(Number);
      const [secondYear, secondMonth] = secondTitle.key.split("-").map(Number);
      expect(
        ((firstYear ?? 0) - (secondYear ?? 0)) * 12 +
          ((firstMonth ?? 0) - (secondMonth ?? 0)),
      ).toBe(1);
    }

    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: workedExample,
        }),
      },
    });

    expect(
      await runInProcessFamilyCheck(wiki, defaultRelationshipSettings),
    ).toEqual([]);

    const combinedCli = fixtureWiki({
      environment: {},
      ingestion: true,
      calendar: { timeZone: "Europe/Lisbon" },
      relationship: defaultCombinedRelationshipSettings,
    });
    const combinedRun = await combinedCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(combinedRun.kind).toBe("envelope");
    if (combinedRun.kind === "envelope") {
      expect(combinedRun.exitCode).toBe(0);
      expect(readFamilyCheckFindings(combinedRun.envelope.result.data)).toEqual(
        [],
      );
    }

    const noteCheckRun = await combinedCli.inProcess([
      "note",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(noteCheckRun.kind).toBe("envelope");
    if (noteCheckRun.kind === "envelope") {
      expect(noteCheckRun.exitCode).toBe(0);
      const data = readObject(
        noteCheckRun.envelope.result.data,
        "note check data",
        (record) => record,
      );
      expect(data["findings"]).toEqual([]);
    }
  });
});

describe("spec E check 2: no hand edit and skill pointer", () => {
  test("step 5 names chapter apply and forbids direct note edits, with zero hand-edit instructions anywhere", () => {
    const page = readRelationshipsReference();
    const stepsSection = sectionLinesUnder(page, "Five steps").join("\n");
    const step5Match = /^5\.\s+([\s\S]*)$/m.exec(stepsSection);
    expect(step5Match).not.toBeNull();
    const step5Text = step5Match?.[1] ?? "";
    expect(step5Text).toContain("chapter apply");
    expect(step5Text).toMatch(/never edit the note/i);
    expect(handEditInstructionFindings(page)).toEqual([]);

    for (const planted of [
      "Open the note directly and add the chapter.",
      "Edit the note file by hand to fix the finding.",
      "Append the chapter directly to the note file.",
      "Write the section directly into the note by hand.",
      "Paste the chapter directly into the note.",
    ]) {
      expect(handEditInstructionFindings(planted).length).toBeGreaterThan(0);
    }
  });

  test("wiki SKILL.md keeps its three steps unchanged, adds one relationships reference line, and ships no second skill folder or pointer", () => {
    const fullSkill = readFileSync(fullSkillPath, "utf8");
    const steps = fullSkill
      .split("\n")
      .filter((line) => /^\d+\.\s+/.test(line));
    expect(steps).toEqual([...expectedThreeStepsOracle]);

    const referencesSection = sectionLinesUnder(fullSkill, "References").join(
      "\n",
    );
    expect(referencesSection).toContain("(references/relationships.md)");
    expect(referencesSection).toMatch(
      /drafting or changing a relationship section, or answering a question about one/i,
    );

    const skillDirs = readdirSync(join(root, "skills"), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(skillDirs).toEqual(["wiki"]);

    const wikiSubdirs = readdirSync(join(root, "skills", "wiki"), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();
    expect(wikiSubdirs).toEqual(["pointer", "references"]);
  });
});

describe("spec E check 3: flow table and memo marks", () => {
  test("flow table holds all four place columns, both example source rows, unlisted-source default and consumer precedence", () => {
    const page = readRelationshipsReference();
    const table = markdownTableUnder(page, "Flow table");
    expect(table.headers).toEqual([
      "Source",
      "Item store",
      "Chapter plan output",
      "Model prompt",
      "Note",
    ]);
    expect(table.rows.length).toBeGreaterThanOrEqual(2);
    expect(table.rows[0]?.[0]).toContain("`chat`");
    expect(table.rows[0]?.[0]).toContain("`mail`");
    expect(table.rows[1]?.[0]).toContain("`reflection`");

    const flowSection = sectionLinesUnder(page, "Flow table").join("\n");
    expect(flowSection).toMatch(/item store.*nowhere else/i);
    expect(flowSection).toMatch(/consumer/i);
  });

  test("memo discipline states all three memo marks plus Pattern with the separation rule", () => {
    const page = readRelationshipsReference();
    const memoSection = sectionLinesUnder(page, "Memo discipline").join("\n");
    for (const mark of [
      "`Observed:`",
      "`Inferred:`",
      "`Owner's word:`",
      "`Pattern:`",
    ]) {
      expect(memoSection).toContain(mark);
    }
    expect(memoSection).toMatch(/never merge|keep.*apart/i);
  });
});

describe("spec E check 4: format reference matches code", () => {
  test("every label in the format reference matches live constants from src/relationship/section/ and fails when any single backticked label drifts", () => {
    const page = readRelationshipsReference();
    const prose = formatReferenceProse(page);
    const workedExample = extractWorkedExampleMarkdown(page);
    expect(prose).not.toContain("### Worked example");
    expect(prose).not.toContain(workedExample);

    const expectedLabels = liveFormatReferenceLabels();
    expect(formatReferenceDriftFindings(page, expectedLabels)).toEqual([]);

    for (const label of expectedLabels) {
      const mutatedPage = removeFormatReferenceCodeSpan({
        markdown: page,
        label,
      });
      expect(extractWorkedExampleMarkdown(mutatedPage)).toBe(workedExample);
      expect(
        formatReferenceDriftFindings(mutatedPage, expectedLabels),
        `perturbation for ${label.scope} label: ${label.span}`,
      ).toContain(label.span);
    }
  });

  test("public-surface.json lists skills/wiki/references/relationships.md under skills", () => {
    const surface = parseJsonRecord(
      readFileSync(publicSurfacePath, "utf8"),
      "public-surface.json",
    );
    const skills = readStringArray(surface["skills"], "public-surface.skills");
    expect(skills).toContain("skills/wiki/references/relationships.md");
  });
});
