import { describe, expect, test } from "bun:test";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import {
  fixedTestDay,
  putFixtureBlock,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";

describe("spec X check 5: surface check findings and section read scope", () => {
  test("reports surface findings, title-note presentation mismatch, duplicate-block, and plain: null while still checking sibling blocks; never reads My notes, another section, or a note with no record", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/inbox/unfiled-note.md":
          "# Unfiled note\n\n## Fixture blocks\n\n### Stray\nNot a listed record.\n",
      },
    });
    const surface = memoryNoteSurface({
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          location: { label: "wiki/people/ada.md", href: null },
          title: "Ada Example",
          sections: {
            "Fixture blocks": [],
            "My notes": [
              {
                key: "Private scratch",
                plain: null,
                finding: {
                  block: "Private scratch",
                  kind: "presentation",
                  line: 1,
                  detail: "Finding inside My notes that must never be read.",
                },
              },
            ],
            "Another section": [
              {
                key: "Other block",
                plain: null,
                finding: {
                  block: "Other block",
                  kind: "unsupported-content",
                  line: 1,
                  detail:
                    "Finding inside Another section that must never be read.",
                },
              },
            ],
          },
          sectionFindings: {
            "Fixture blocks": [
              {
                block: null,
                kind: "presentation",
                line: 2,
                detail: "Unclosed callout marker in Fixture blocks.",
              },
            ],
            "My notes": [
              {
                block: null,
                kind: "presentation",
                line: 1,
                detail: "Section finding in My notes.",
              },
            ],
            "Another section": [
              {
                block: null,
                kind: "presentation",
                line: 1,
                detail: "Section finding in Another section.",
              },
            ],
          },
        },
      ],
    });

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: "### 2027-03 March\nCommand block body.",
      appearance: "command",
      writtenOn: fixedTestDay,
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-04 April",
      plain: "### 2027-04 April\nDraft block body.",
      appearance: "draft",
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-05 May",
      plain: "### 2027-05 May\nSibling block that will be hand-edited.",
      appearance: "command",
      writtenOn: fixedTestDay,
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-06 June",
      plain: "### 2027-06 June\nGenerated block body.",
      appearance: "generated",
      writtenAt: `${fixedTestDay}T00:00:00Z`,
    });

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-03 March", {
      appearance: {
        kind: "callout",
        callout: "command",
        titleNote: "2020-01-01",
        folded: false,
        hasClosingLine: false,
      },
    });
    surface.editBlock("person_ada_example", "Fixture blocks", "2027-06 June", {
      appearance: {
        kind: "callout",
        callout: "generated",
        titleNote: "2020-01-01T00:00",
        folded: false,
        hasClosingLine: false,
      },
    });
    surface.editBlock("person_ada_example", "Fixture blocks", "2027-04 April", {
      appearance: {
        kind: "callout",
        callout: "draft",
        titleNote: "2020-01-01",
        folded: false,
        hasClosingLine: false,
      },
    });
    surface.editBlock("person_ada_example", "Fixture blocks", "2027-05 May", {
      plain: "### 2027-05 May\nSibling block hand-edited!",
    });
    surface.addBlock("person_ada_example", "Fixture blocks", {
      key: "2027-03 March",
      plain: "### 2027-03 March\nDuplicate block.",
    });
    surface.addBlock("person_ada_example", "Fixture blocks", {
      key: "Embedded table",
      plain: null,
    });

    const beforeFixtureReads = surface.readCount(
      "person_ada_example",
      "Fixture blocks",
    );
    const beforeTotalReads = surface.readCount();
    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const surfaceFindings = findings.filter((item) => item.check === "surface");
    const sealFindings = findings.filter((item) => item.check === "seal");

    expect(surfaceFindings).toHaveLength(5);

    expect(
      surfaceFindings.some(
        (item) =>
          item.kind === "presentation" &&
          item.detail === "Unclosed callout marker in Fixture blocks.",
      ),
    ).toBe(true);
    expect(
      surfaceFindings.some(
        (item) =>
          item.kind === "presentation" &&
          item.detail.includes("2027-03 March") &&
          item.detail.includes("2020-01-01") &&
          item.detail.includes("fixture-block put"),
      ),
    ).toBe(true);
    expect(
      surfaceFindings.some(
        (item) =>
          item.kind === "presentation" &&
          item.detail.includes("2027-06 June") &&
          item.detail.includes("2020-01-01T00:00") &&
          item.detail.includes("fixture-block put"),
      ),
    ).toBe(true);
    expect(
      surfaceFindings.some(
        (item) =>
          item.kind === "presentation" && item.detail.includes("2027-04 April"),
      ),
    ).toBe(false);
    expect(
      surfaceFindings.some(
        (item) =>
          item.kind === "duplicate-block" &&
          item.detail.includes("2027-03 March"),
      ),
    ).toBe(true);
    expect(
      surfaceFindings.some(
        (item) =>
          item.kind === "unsupported-content" &&
          item.detail.includes("Embedded table"),
      ),
    ).toBe(true);
    expect(
      findings.some(
        (item) =>
          item.detail.includes("My notes") ||
          item.detail.includes("Another section"),
      ),
    ).toBe(false);

    expect(sealFindings).toHaveLength(1);
    expect(sealFindings[0]?.kind).toBe("seal-broken");
    expect(sealFindings[0]?.detail).toContain("2027-05 May");

    expect(surface.readCount("person_ada_example", "Fixture blocks")).toBe(
      beforeFixtureReads + 1,
    );
    expect(surface.readCount()).toBe(beforeTotalReads + 1);
    expect(surface.readCount("person_ada_example", "My notes")).toBe(0);
    expect(surface.readCount("person_ada_example", "Another section")).toBe(0);
    expect(surface.readCount("unfiled-note")).toBe(0);
  });

  test("does not report surface findings for a non-command-owned section that holds a block entry", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/inbox/unfiled-note.md":
          "# Unfiled note\n\n## Fixture blocks\n\n### Stray\nNot a listed record.\n",
      },
    });
    const surface = memoryNoteSurface({
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          location: { label: "wiki/people/ada.md", href: null },
          title: "Ada Example",
          sections: {
            "Fixture blocks": [],
            "Extra section": [],
          },
          sectionFindings: {
            "Extra section": [
              {
                block: null,
                kind: "presentation",
                line: 1,
                detail: "Ordinary callout in a non-command-owned section.",
              },
            ],
          },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    await putFixtureBlock(cli, wiki, {
      section: "Extra section",
      key: "2027-06 June",
      plain: "### 2027-06 June\nWritten into Extra section.",
      writtenOn: "2020-01-01",
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const findings = readFamilyCheckFindings(run.envelope.result.data);
    expect(findings.filter((item) => item.check === "surface")).toEqual([]);
    expect(findings.filter((item) => item.check === "seal")).toEqual([]);
  });

  test("reports presentation when a generated block carries a date-only title note on the day its entry was written", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = memoryNoteSurface({
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          location: { label: "wiki/people/ada.md", href: null },
          title: "Ada Example",
          sections: {
            "Fixture blocks": [],
          },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    await putFixtureBlock(cli, wiki, {
      key: "2027-07 July",
      plain: "### 2027-07 July\nGenerated block body.",
      appearance: "generated",
      writtenAt: `${fixedTestDay}T00:00:00Z`,
    });

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-07 July", {
      appearance: {
        kind: "callout",
        callout: "generated",
        titleNote: fixedTestDay,
        folded: false,
        hasClosingLine: false,
      },
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const surfaceFindings = findings.filter((item) => item.check === "surface");
    expect(surfaceFindings).toHaveLength(1);
    expect(surfaceFindings[0]?.kind).toBe("presentation");
    expect(surfaceFindings[0]?.detail).toContain("2027-07 July");
    expect(surfaceFindings[0]?.detail).toContain(fixedTestDay);
    expect(surfaceFindings[0]?.detail).toContain("fixture-block put");
    expect(findings.filter((item) => item.check === "seal")).toEqual([]);
  });
});
