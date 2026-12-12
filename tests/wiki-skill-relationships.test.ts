import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseChapterTitle } from "../src/relationship/section/title/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  parseJsonRecord,
  readNumber,
  readObject,
  readStringArray,
} from "./support/json.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheckOutcome,
} from "./support/relationship.ts";
import { readFamilyCheckOutcome } from "./support/seal-check.ts";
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

    const stepNumbers = sectionLinesUnder(page, "Five steps").flatMap(
      (line) => {
        const match = /^(\d+)\.\s+/.exec(line);
        return match?.[1] === undefined ? [] : [match[1]];
      },
    );
    expect(stepNumbers).toEqual(["1", "2", "3", "4", "5"]);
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

  test("spec L2 ticket 3: lenses section requires checking a real lens against the book before citing recalled ideas while keeping the three ideas first rule", () => {
    const page = readRelationshipsReference();
    const lensesSection = sectionLinesUnder(page, "Lenses").join("\n");
    expect(lensesSection).toMatch(/three core ideas.*one line each/i);
    expect(lensesSection).toContain("`recalled ideas`");
    expect(lensesSection).toMatch(
      /check.*real lens.*against the book.*before.*recalled ideas/i,
    );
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

    const aloneOutcome = await runInProcessFamilyCheckOutcome(
      wiki,
      defaultRelationshipSettings,
    );
    expect(aloneOutcome.notes).toBe(1);
    expect(aloneOutcome.findings).toEqual([]);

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
      expect(combinedRun.exitCode, combinedRun.envelope.message).toBe(0);
      const combinedOutcome = readFamilyCheckOutcome(
        combinedRun.envelope.result.data,
      );
      expect(combinedOutcome.notes).toBe(1);
      expect(combinedOutcome.findings).toEqual([]);
    }

    const noteCheckRun = await combinedCli.inProcess([
      "note",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(noteCheckRun.kind).toBe("envelope");
    if (noteCheckRun.kind === "envelope") {
      expect(noteCheckRun.exitCode, noteCheckRun.envelope.message).toBe(0);
      const data = readObject(
        noteCheckRun.envelope.result.data,
        "note check data",
        (record) => ({
          filesChecked: readNumber(
            record["filesChecked"],
            "note check data.filesChecked",
          ),
          findings: record["findings"],
        }),
      );
      expect(data.filesChecked).toBeGreaterThanOrEqual(1);
      expect(data.findings).toEqual([]);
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
    expect(step5Text).toMatch(/when a chapter is due/i);
    expect(step5Text).toMatch(/when no chapter is due/i);
    expect(handEditInstructionFindings(page)).toEqual([]);
  });

  test("hand-edit detector catches single-clause and mixed-clause instructions while allowing negated clauses", () => {
    for (const planted of [
      "Open the note directly and add the chapter.",
      "Edit the note file by hand to fix the finding.",
      "Append the chapter directly to the note file.",
      "Write the section directly into the note by hand.",
      "Paste the chapter directly into the note.",
      "Never edit the note; open the note directly and add the chapter.",
      "Do not edit the note. Edit the note file by hand to fix the finding.",
      "Don't touch the note! Append the chapter directly to the note file.",
      "Never change the note? Paste the chapter directly into the note.",
    ]) {
      expect(handEditInstructionFindings(planted).length).toBeGreaterThan(0);
    }
    expect(
      handEditInstructionFindings(
        "Never open the note directly; run chapter apply instead.",
      ),
    ).toEqual([]);
  });

  test("spec P AC 9: relationships page states the weekly-log apply rule and hand-edit detector catches log edits while allowing negated weekly-log/2026.tsv", () => {
    const page = readRelationshipsReference();
    expect(page).toContain("weekly-log apply");
    expect(page).toMatch(/never edit a weekly log file/i);
    expect(page).toMatch(/row finding.*command it names/i);
    expect(handEditInstructionFindings(page)).toEqual([]);

    for (const planted of [
      "Edit the weekly log by hand to add the event.",
      "Open a log file directly and add the row.",
      "Append rows directly to the weekly log file.",
      "Write a row directly into weekly-log/2026.tsv by hand.",
      "Paste rows directly into the log.",
    ]) {
      expect(handEditInstructionFindings(planted).length).toBeGreaterThan(0);
    }
    expect(
      handEditInstructionFindings("Never edit weekly-log/2026.tsv by hand."),
    ).toEqual([]);
  });

  test("wiki SKILL.md keeps its three steps with the step 2 agent-guard finality rule, adds one relationships reference line, and ships no second skill folder or pointer", () => {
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
  test("flow table holds all five place columns, both example source rows, weekly log rules, unlisted-source default and consumer precedence", () => {
    const page = readRelationshipsReference();
    const table = markdownTableUnder(page, "Flow table");
    expect(table.headers).toEqual([
      "Source",
      "Item store",
      "Weekly log",
      "Chapter plan output",
      "Model prompt",
      "Note",
    ]);
    expect(table.rows.length).toBeGreaterThanOrEqual(2);
    expect(table.rows[0]?.[0]).toContain("`chat`");
    expect(table.rows[0]?.[0]).toContain("`mail`");
    const writtenWeeklyLogCell = table.rows[0]?.[2] ?? "";
    expect(writtenWeeklyLogCell).toMatch(/event or fact/i);
    expect(writtenWeeklyLogCell).toMatch(/plain words/i);
    expect(writtenWeeklyLogCell).toMatch(/locator/i);
    expect(writtenWeeklyLogCell).toMatch(/never quotes a message/i);
    expect(writtenWeeklyLogCell).toMatch(/never reads tone/i);
    expect(table.rows[1]?.[0]).toContain("`reflection`");
    expect(table.rows[1]?.[2] ?? "").toMatch(/owner's words/i);

    const flowSection = sectionLinesUnder(page, "Flow table").join("\n");
    expect(flowSection).toMatch(/item store.*nowhere else/i);
    expect(flowSection).toMatch(/consumer/i);
    expect(flowSection).toContain("`draftLevel`");
    expect(flowSection).toMatch(
      /plan output and a draft go only where `draftLevel` allows/i,
    );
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

  test("spec K ticket 2 & 3: relationships page states the weekly step, copy-facts rule, January fold, and chapter show", () => {
    const page = readRelationshipsReference();
    const weeklyStepSection = sectionLinesUnder(page, "Weekly step").join("\n");
    expect(weeklyStepSection).toContain("weekly-log apply");
    expect(weeklyStepSection).toMatch(/fact tables/i);
    expect(weeklyStepSection).toMatch(/copy facts/i);
    expect(weeklyStepSection).toMatch(/rewrite only interpretation/i);

    const foldSection = sectionLinesUnder(page, "January fold").join("\n");
    expect(foldSection).toContain("foldDue");
    expect(foldSection).toContain("volumeStems");
    expect(foldSection).toContain("chapter show");
    expect(foldSection).toContain("--chapter-key");
    expect(foldSection).toContain("^v-<volume>");
    expect(foldSection).toContain("left-note");
    expect(handEditInstructionFindings(page)).toEqual([]);
  });

  test("spec M ticket 4: relationships page states the evidence show chat-only rule", () => {
    const page = readRelationshipsReference();
    const inspectSection = sectionLinesUnder(page, "Inspecting evidence").join(
      "\n",
    );
    expect(inspectSection).toContain("evidence show");
    expect(inspectSection).toContain("--reference");
    expect(inspectSection).toContain("`draftLevel`");
    expect(inspectSection).toMatch(/answer in chat/i);
    expect(inspectSection).toMatch(
      /never write an evidence entry or message text into a note/i,
    );
    expect(handEditInstructionFindings(page)).toEqual([]);
  });

  test("spec N ticket 3: relationships page states the pattern closing order and before-first rule", () => {
    const page = readRelationshipsReference();
    expect(page).toMatch(/between us.*not a trait inside one person/i);

    const closingSection = sectionLinesUnder(page, "Pattern closing order");
    const numberedSteps = closingSection.flatMap((line) => {
      const match = /^(\d+)\.\s+(.+)$/.exec(line);
      return match?.[1] === undefined || match[2] === undefined
        ? []
        : [{ step: match[1], text: match[2] }];
    });
    expect(numberedSteps.map((entry) => entry.step)).toEqual(["1", "2", "3"]);

    const step1 = numberedSteps[0]?.text ?? "";
    expect(step1).toContain("weekly-log apply");
    expect(step1).toContain("`pattern-confirmed`");
    expect(step1).toContain("`pattern-dismissed`");
    expect(step1).toMatch(/deduplicated evidence/i);
    expect(step1).toMatch(/never citing the open window as a chapter/i);
    expect(step1).toContain("`log rows`");

    const step2 = numberedSteps[1]?.text ?? "";
    expect(step2).toContain("chapter plan --draft");
    expect(step2).toContain("`log <id>`");
    expect(step2).toContain("`Pattern:`");
    expect(step2).toMatch(/two non-overlapping chapters/i);
    expect(step2).toMatch(/before-first/i);
    expect(step2).toMatch(/second chapter/i);

    const step3 = numberedSteps[2]?.text ?? "";
    expect(step3).toContain("chapter apply");
    expect(handEditInstructionFindings(page)).toEqual([]);
  });

  test("spec T ticket 3: relationships page states reflection add, capture log kinds, owner-kind rule, and suggestion rule", () => {
    const page = readRelationshipsReference();
    const captureSection = sectionLinesUnder(page, "Capture and check-in").join(
      "\n",
    );
    expect(captureSection).toContain("reflection add");
    expect(captureSection).toContain("weekly-log plan --check-in");
    expect(captureSection).toContain("`next-time`");
    expect(captureSection).toContain("`done`");
    expect(captureSection).toContain("`care`");
    expect(captureSection).toContain("`suggestion`");
    expect(captureSection).toMatch(/owner('s| )approval|owner kind/i);
    expect(captureSection).toMatch(/accept.*refs|matching.*kind.*refs/i);
    expect(captureSection).toMatch(/declin.*`correction`|`correction`/i);
    expect(captureSection).toMatch(/never edit/i);
    expect(handEditInstructionFindings(page)).toEqual([]);
  });

  test("recorded-surface.json lists skills/wiki/references/relationships.md under skills", () => {
    const surface = parseJsonRecord(
      readFileSync(publicSurfacePath, "utf8"),
      "recorded-surface.json",
    );
    const skills = readStringArray(surface["skills"], "public-surface.skills");
    expect(skills).toContain("skills/wiki/references/relationships.md");
  });
});

describe("spec U: generated blocks on the relationships page", () => {
  test("states the three generated-block rules and drops stale drafted-brief guidance", () => {
    const page = readRelationshipsReference();
    const generated = sectionLinesUnder(page, "Generated blocks").join("\n");
    expect(generated).toContain("Never draft or hand-edit a generated block");
    expect(generated).toContain(
      "change the log (a row, `done`, or a capture) and run `brief refresh`",
    );
    expect(generated).toContain(
      "push the scheduled source first, then run `brief refresh`",
    );
    expect(page).not.toContain(
      "Update brief links pointing to folded chapters",
    );
    expect(page).not.toContain(
      "review every read-model line that cites a listed chapter",
    );
    expect(generated).toContain(
      "run the `brief refresh --wiki <root> --record <ID> --rescue` it names",
    );
    const blockOrder = page
      .split("\n")
      .find((line) => line.startsWith("- **Block order**"));
    expect(blockOrder).toContain("`### Coming up`");
    expect(blockOrder).toContain("generated blocks, never drafted");
  });
});
