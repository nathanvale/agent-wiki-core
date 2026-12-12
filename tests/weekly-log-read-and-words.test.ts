import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const validHeader =
  "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal";

const fourMiB = 4 * 1024 * 1024;

function makeRow(overrides: Readonly<Record<string, string>> = {}): string {
  const fields: Readonly<Record<string, string>> = {
    id: "L1",
    date: "2026-05-04",
    week: "2026-W19",
    record: "person_ada_mercer",
    kind: "interaction",
    what: "Met at the community garden gate.",
    event: "-",
    evidence: "chat:msg-1",
    refs: "-",
    archetype: "-",
    level: "normal",
    seal: "-",
    ...overrides,
  };
  return [
    fields["id"],
    fields["date"],
    fields["week"],
    fields["record"],
    fields["kind"],
    fields["what"],
    fields["event"],
    fields["evidence"],
    fields["refs"],
    fields["archetype"],
    fields["level"],
    fields["seal"],
  ].join("\t");
}

function baseWiki(): string {
  return familyWikiFixture({
    table: {
      ...relationshipPersonTable,
      families: [
        ...relationshipPersonTable.families,
        {
          family: "project",
          folder: "wiki/projects/",
          headings: [
            { name: "Context", hint: "Project context.", optional: false },
          ],
        },
      ],
    },
    notes: {
      "wiki/people/ada-mercer.md": relationshipPersonNote({
        recordId: "person_ada_mercer",
      }),
      "wiki/projects/garden-shed.md": [
        "---",
        "family: project",
        'title: "Garden Shed"',
        'summary: "Shared shed rebuild plan."',
        'created: "2026-01-01"',
        "tags: [example-wiki]",
        'record_id: "project_garden_shed"',
        "---",
        "",
        "# Garden Shed",
        "",
        "## Context",
        "",
        "Roof repair project.",
        "",
      ].join("\n"),
    },
  });
}

async function runFamilyCheck(options: {
  readonly wiki: string;
  readonly ingestion: boolean;
}) {
  const cli = fixtureWiki({
    environment: options.ingestion ? { XDG_STATE_HOME: newStateHome() } : {},
    ingestion: options.ingestion,
    relationship: options.ingestion
      ? defaultCombinedRelationshipSettings
      : defaultRelationshipSettings,
  });
  const outcome = await cli.inProcess([
    "family",
    "check",
    "--wiki",
    options.wiki,
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return readFamilyCheckFindings(outcome.envelope.result.data);
}

function buildSizedYearFile(targetBytes: number): string {
  const lines: string[] = [validHeader];
  let currentBytes = Buffer.byteLength(`${validHeader}\n`, "utf8");
  let idNumber = 1;
  while (true) {
    const id = `L${String(idNumber)}`;
    const prefix = `${id}\t2026-05-04\t2026-W19\tperson_ada_mercer\tinteraction\t`;
    const suffix = `\t-\tchat:msg-${String(idNumber)}\t-\t-\tnormal\t-\n`;
    const baseRowBytes = Buffer.byteLength(prefix + suffix, "utf8");
    const remaining = targetBytes - currentBytes;
    if (remaining <= baseRowBytes + 200) {
      const whatLen = remaining - baseRowBytes;
      if (whatLen < 1) {
        throw new Error("Could not pack exact targetBytes.");
      }
      lines.push(`${prefix}${"a".repeat(whatLen)}${suffix.slice(0, -1)}`);
      break;
    }
    const maxWhat = Math.min(200, remaining - baseRowBytes - baseRowBytes - 10);
    const whatLen = maxWhat >= 1 ? maxWhat : 1;
    lines.push(`${prefix}${"a".repeat(whatLen)}${suffix.slice(0, -1)}`);
    currentBytes += baseRowBytes + whatLen;
    idNumber += 1;
  }
  const text = `${lines.join("\n")}\n`;
  if (Buffer.byteLength(text, "utf8") !== targetBytes) {
    throw new Error(
      `Expected ${String(targetBytes)} bytes, built ${String(Buffer.byteLength(text, "utf8"))}.`,
    );
  }
  return text;
}

describe("weekly-log read bounds and hostile filesystem refusal", () => {
  test("exact 4 MiB year file passes while 4 MiB + 1 byte produces log-unreadable", async () => {
    const wikiAtLimit = baseWiki();
    mkdirSync(join(wikiAtLimit, "weekly-log"), { recursive: true });
    writeFileSync(
      join(wikiAtLimit, "weekly-log/2026.tsv"),
      buildSizedYearFile(fourMiB),
    );
    const atLimitFindings = await runFamilyCheck({
      wiki: wikiAtLimit,
      ingestion: false,
    });
    expect(atLimitFindings).toEqual([]);

    const wikiOverLimit = baseWiki();
    mkdirSync(join(wikiOverLimit, "weekly-log"), { recursive: true });
    writeFileSync(
      join(wikiOverLimit, "weekly-log/2026.tsv"),
      buildSizedYearFile(fourMiB + 1),
    );
    const overLimitFindings = await runFamilyCheck({
      wiki: wikiOverLimit,
      ingestion: false,
    });
    expect(overLimitFindings).toHaveLength(1);
    expect(overLimitFindings[0]?.check).toBe("weekly-log");
    expect(overLimitFindings[0]?.kind).toBe("log-unreadable");
    expect(overLimitFindings[0]?.path).toBe("weekly-log/2026.tsv");
  });

  test("256 small valid year files pass while 257 produce too-many-files finding", async () => {
    const wiki256 = baseWiki();
    mkdirSync(join(wiki256, "weekly-log"), { recursive: true });
    for (let index = 0; index < 256; index += 1) {
      const year = String(2000 + index);
      writeFileSync(
        join(wiki256, `weekly-log/${year}.tsv`),
        `${validHeader}\n`,
      );
    }
    const findings256 = await runFamilyCheck({
      wiki: wiki256,
      ingestion: false,
    });
    expect(findings256).toEqual([]);

    const wiki257 = baseWiki();
    mkdirSync(join(wiki257, "weekly-log"), { recursive: true });
    for (let index = 0; index < 257; index += 1) {
      const year = String(2000 + index);
      writeFileSync(
        join(wiki257, `weekly-log/${year}.tsv`),
        `${validHeader}\n`,
      );
    }
    const findings257 = await runFamilyCheck({
      wiki: wiki257,
      ingestion: false,
    });
    expect(findings257).toHaveLength(1);
    expect(findings257[0]?.check).toBe("weekly-log");
    expect(findings257[0]?.kind).toBe("log-unreadable");
    expect(findings257[0]?.detail).toContain("exceeds the limit of 256");
  });

  test("refuses invalid UTF-8, UTF-8 BOM, symlinks, nested subdirectory, and stray non-YYYY.tsv file", async () => {
    const scenarios: readonly {
      readonly name: string;
      readonly plant: (wiki: string) => void;
      readonly expectedPath: string;
      readonly expectedKind: string;
      readonly expectedDetail: string;
    }[] = [
      {
        name: "invalid UTF-8 bytes",
        plant: (wiki) => {
          mkdirSync(join(wiki, "weekly-log"), { recursive: true });
          writeFileSync(
            join(wiki, "weekly-log/2026.tsv"),
            Buffer.from([0xff, 0xfe, 0x0a]),
          );
        },
        expectedPath: "weekly-log/2026.tsv",
        expectedKind: "log-unreadable",
        expectedDetail:
          "weekly-log/2026.tsv:1: Weekly log file is not valid UTF-8. Repair: re-encode the file as UTF-8 without a BOM.",
      },
      {
        name: "leading UTF-8 BOM",
        plant: (wiki) => {
          mkdirSync(join(wiki, "weekly-log"), { recursive: true });
          writeFileSync(
            join(wiki, "weekly-log/2026.tsv"),
            `\uFEFF${validHeader}\n`,
          );
        },
        expectedPath: "weekly-log/2026.tsv",
        expectedKind: "log-file-shape",
        expectedDetail:
          "weekly-log/2026.tsv:1: Weekly log file starts with a UTF-8 BOM.",
      },
      {
        name: "symlink at weekly-log folder",
        plant: (wiki) => {
          mkdirSync(join(wiki, "real-log"), { recursive: true });
          symlinkSync(join(wiki, "real-log"), join(wiki, "weekly-log"));
        },
        expectedPath: "weekly-log",
        expectedKind: "log-unreadable",
        expectedDetail:
          "weekly-log:1: Weekly log folder must not be a symlink. Repair: replace weekly-log with a regular directory.",
      },
      {
        name: "symlink inside weekly-log folder",
        plant: (wiki) => {
          mkdirSync(join(wiki, "weekly-log"), { recursive: true });
          writeFileSync(join(wiki, "outside.tsv"), `${validHeader}\n`);
          symlinkSync(
            join(wiki, "outside.tsv"),
            join(wiki, "weekly-log/2026.tsv"),
          );
        },
        expectedPath: "weekly-log/2026.tsv",
        expectedKind: "log-unreadable",
        expectedDetail:
          "weekly-log/2026.tsv:1: Weekly log entry must not be a symlink. Repair: replace the symlink with a regular UTF-8 YYYY.tsv file.",
      },
      {
        name: "nested subdirectory inside weekly-log",
        plant: (wiki) => {
          mkdirSync(join(wiki, "weekly-log/nested"), { recursive: true });
        },
        expectedPath: "weekly-log/nested",
        expectedKind: "log-unreadable",
        expectedDetail:
          "weekly-log/nested:1: Weekly log folder must not contain subdirectories. Repair: remove the subdirectory from weekly-log.",
      },
      {
        name: "stray non-YYYY.tsv file",
        plant: (wiki) => {
          mkdirSync(join(wiki, "weekly-log"), { recursive: true });
          writeFileSync(join(wiki, "weekly-log/notes.txt"), "stray\n");
        },
        expectedPath: "weekly-log/notes.txt",
        expectedKind: "log-unreadable",
        expectedDetail:
          "weekly-log/notes.txt:1: Unexpected entry in weekly-log; only regular YYYY.tsv files are allowed. Repair: remove or rename the stray entry.",
      },
    ];

    const observed: {
      readonly name: string;
      readonly check: string | undefined;
      readonly path: string | undefined;
      readonly kind: string | undefined;
      readonly detail: string | undefined;
    }[] = [];

    for (const scenario of scenarios) {
      const wiki = baseWiki();
      scenario.plant(wiki);
      const findings = await runFamilyCheck({ wiki, ingestion: false });
      const first = findings[0];
      observed.push({
        name: scenario.name,
        check: first?.check,
        path: first?.path,
        kind: first?.kind,
        detail: first?.detail,
      });
    }

    expect(observed).toEqual(
      scenarios.map((scenario) => ({
        name: scenario.name,
        check: "weekly-log",
        path: scenario.expectedPath,
        kind: scenario.expectedKind,
        detail: scenario.expectedDetail,
      })),
    );
  });
});

describe("weekly-log words, exemptions, and relationship-only vs combined mode", () => {
  test("reports 4-word quote run, label word on checked kind, and phone number without echoing digits", async () => {
    const wiki = baseWiki();
    mkdirSync(join(wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(wiki, "weekly-log/2026.tsv"),
      [
        validHeader,
        makeRow({
          id: "L1",
          kind: "interaction",
          what: 'Said "we should meet tomorrow morning" by the gate.',
        }),
        makeRow({
          id: "L2",
          kind: "interaction",
          what: "Described the neighbour as flaky after lunch.",
        }),
        makeRow({
          id: "L3",
          kind: "interaction",
          what: "Left callback number 0412 345 678 on paper.",
        }),
      ].join("\n") + "\n",
    );
    const findings = await runFamilyCheck({ wiki, ingestion: false });
    expect(findings.map((finding) => finding.kind)).toEqual([
      "log-quote-run",
      "log-label-word",
      "log-contact-value",
    ]);
    for (const finding of findings) {
      expect(finding.check).toBe("weekly-log");
      expect(finding.detail).not.toContain("0412");
      expect(finding.detail).not.toContain("345");
      expect(finding.detail).not.toContain("678");
    }
  });

  test("exempts health, fact-new, and fact-change from label words while still checking quotes and contacts", async () => {
    const exemptCleanWiki = baseWiki();
    mkdirSync(join(exemptCleanWiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(exemptCleanWiki, "weekly-log/2026.tsv"),
      [
        validHeader,
        makeRow({
          id: "L1",
          kind: "health",
          what: "Mentioned flaky skin flare during clinic visit.",
        }),
        makeRow({
          id: "L2",
          kind: "fact-new",
          what: "Prefers flaky pastry from the corner bakery.",
        }),
        makeRow({
          id: "L3",
          kind: "fact-change",
          refs: "L2",
          what: "Switched away from flaky pastry to sourdough.",
        }),
      ].join("\n") + "\n",
    );
    expect(
      await runFamilyCheck({ wiki: exemptCleanWiki, ingestion: false }),
    ).toEqual([]);

    const exemptQuoteAndContactWiki = baseWiki();
    mkdirSync(join(exemptQuoteAndContactWiki, "weekly-log"), {
      recursive: true,
    });
    writeFileSync(
      join(exemptQuoteAndContactWiki, "weekly-log/2026.tsv"),
      [
        validHeader,
        makeRow({
          id: "L1",
          kind: "health",
          what: 'Clinic wrote "follow up in two weeks" on card.',
        }),
        makeRow({
          id: "L2",
          kind: "health",
          what: "Clinic desk at 0412 345 678 confirmed booking.",
        }),
      ].join("\n") + "\n",
    );
    const findings = await runFamilyCheck({
      wiki: exemptQuoteAndContactWiki,
      ingestion: false,
    });
    expect(findings.map((finding) => finding.kind)).toEqual([
      "log-quote-run",
      "log-contact-value",
    ]);
  });

  test("enforces declared sources and enabled families in combined mode, while passing in relationship-only mode", async () => {
    const wiki = baseWiki();
    mkdirSync(join(wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(wiki, "weekly-log/2026.tsv"),
      [
        validHeader,
        makeRow({
          id: "L1",
          record: "person_ada_mercer",
          evidence: "pigeon-post:msg-9",
        }),
        makeRow({
          id: "L2",
          record: "project_garden_shed",
          evidence: "chat:msg-2",
        }),
      ].join("\n") + "\n",
    );

    const relationshipOnly = await runFamilyCheck({ wiki, ingestion: false });
    expect(relationshipOnly).toEqual([]);

    const combined = await runFamilyCheck({ wiki, ingestion: true });
    expect(combined.map((finding) => finding.kind)).toEqual([
      "log-evidence-undeclared-source",
      "log-record-missing",
    ]);
  });

  test("shape fault on line 2 does not mask log-record-missing or contact-value on valid line 3", async () => {
    const wiki = baseWiki();
    mkdirSync(join(wiki, "weekly-log"), { recursive: true });
    const brokenLine2 = makeRow({ id: "L1" })
      .split("\t")
      .slice(0, 11)
      .join("\t");
    const validLine3 = makeRow({
      id: "L2",
      record: "person_unfiled_guest",
      what: "Shared number 0412 345 678 at the gate.",
    });
    writeFileSync(
      join(wiki, "weekly-log/2026.tsv"),
      `${validHeader}\n${brokenLine2}\n${validLine3}\n`,
    );
    const findings = await runFamilyCheck({ wiki, ingestion: false });
    expect(findings.map((finding) => finding.kind)).toEqual([
      "log-row-shape",
      "log-record-missing",
      "log-contact-value",
    ]);
    for (const finding of findings) {
      expect(finding.detail).not.toContain("0412");
      expect(finding.detail).not.toContain("345");
      expect(finding.detail).not.toContain("678");
    }
  });
});
