import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  baseAdaHeaderFields,
  personHeaderWiki,
} from "./support/header-writes.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const remoteSurfaceName = "remote-memory";
const remoteLocationLabel = "Notion / Ada Mercer";

function remoteWikiRoot(prefix = "remote-refusal-"): string {
  const folder = personHeaderWiki(prefix);
  rmSync(join(folder, "wiki"), { recursive: true, force: true });
  rmSync(join(folder, "templates"), { recursive: true, force: true });
  return folder;
}

function remoteAdaSurface(
  wikiRoot: string,
  headerFields: Readonly<Record<string, unknown>> = baseAdaHeaderFields(),
) {
  return memoryNoteSurface({
    wikiRoot,
    adapterKeys: true,
    profile: {
      surface: remoteSurfaceName,
      notes: "remote",
      publication: "recoverable-steps",
      folding: "available",
      history: "store-only",
    },
    records: [
      {
        recordId: "person_ada_mercer",
        family: "person",
        location: {
          label: remoteLocationLabel,
          href: "https://example.invalid/ada-mercer",
        },
        title: "Ada Mercer",
        headerFields,
        sections: { "Fixture blocks": [] },
      },
    ],
  });
}

describe("spec Z check 7: remote surface checks and refusals", () => {
  test("spec Z check 7 header family mismatch: mismatched header family reports family-mismatch at location label and matching header gives none", async () => {
    const wiki = remoteWikiRoot("remote-family-mismatch-");
    const matchingSurface = remoteAdaSurface(wiki, {
      ...baseAdaHeaderFields(),
      family: "person",
    });
    const matchingCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: () => matchingSurface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const matchingRun = await matchingCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(matchingRun.kind).toBe("envelope");
    if (matchingRun.kind !== "envelope") return;
    expect(matchingRun.exitCode, matchingRun.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(matchingRun.envelope.result.data)).toEqual(
      [],
    );

    const mismatchedSurface = remoteAdaSurface(wiki, {
      ...baseAdaHeaderFields(),
      family: "mystery",
    });
    const mismatchedCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: () => mismatchedSurface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const mismatchedRun = await mismatchedCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(mismatchedRun.kind).toBe("envelope");
    if (mismatchedRun.kind !== "envelope") return;
    expect(mismatchedRun.exitCode, mismatchedRun.envelope.message).toBe(0);
    const findings = readFamilyCheckFindings(
      mismatchedRun.envelope.result.data,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.check).toBe("base-fields");
    expect(findings[0]?.kind).toBe("family-mismatch");
    expect(findings[0]?.path).toBe(remoteLocationLabel);
    expect(findings[0]?.detail).toContain("mystery");
    expect(findings[0]?.detail).toContain("person");
    expect(findings[0]?.detail).toContain("Repair:");
  });

  test("spec Z check 7 cyclic header family: cyclic non-string header family reports family-mismatch without throwing and preserves other findings", async () => {
    const wiki = remoteWikiRoot("remote-cyclic-family-");
    const cyclicFamily: unknown[] = [];
    cyclicFamily.push(cyclicFamily);
    const secondLocationLabel = "Notion / Ben Carter";
    const surface = memoryNoteSurface({
      wikiRoot: wiki,
      adapterKeys: true,
      profile: {
        surface: remoteSurfaceName,
        notes: "remote",
        publication: "recoverable-steps",
        folding: "available",
        history: "store-only",
      },
      records: [
        {
          recordId: "person_ada_mercer",
          family: "person",
          location: {
            label: remoteLocationLabel,
            href: "https://example.invalid/ada-mercer",
          },
          title: "Ada Mercer",
          headerFields: {
            ...baseAdaHeaderFields(),
            family: cyclicFamily,
            summary: "Friend from the climbing gym.",
          },
          sections: { "Fixture blocks": [] },
        },
        {
          recordId: "person_ben_carter",
          family: "person",
          location: {
            label: secondLocationLabel,
            href: "https://example.invalid/ben-carter",
          },
          title: "Ben Carter",
          headerFields: {
            ...baseAdaHeaderFields(),
            record_id: "person_ben_carter",
            contact_sources: ["apple:ben-carter"],
            summary: "Colleague from the lab.",
          },
          sections: { "Fixture blocks": [] },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const mismatchFindings = findings.filter(
      (finding) => finding.kind === "family-mismatch",
    );
    expect(mismatchFindings).toHaveLength(1);
    expect(mismatchFindings[0]?.check).toBe("base-fields");
    expect(mismatchFindings[0]?.path).toBe(remoteLocationLabel);
    expect(mismatchFindings[0]?.detail).toContain("not a text value");
    expect(mismatchFindings[0]?.detail).toContain("person");
    expect(mismatchFindings[0]?.detail).toContain(
      'Repair: Set header field "family" to "person"',
    );
    expect(mismatchFindings[0]?.detail).not.toContain("move the record");
    expect(
      findings.some(
        (finding) =>
          finding.path === remoteLocationLabel &&
          finding.kind === "header-field-invalid",
      ),
    ).toBe(true);
    expect(
      findings.some(
        (finding) =>
          finding.path === secondLocationLabel &&
          finding.kind === "header-field-invalid",
      ),
    ).toBe(true);
  });

  test("spec Z check 7 drift fixture surface: remote fixture wiki with FIXTURE_WIKI_EXAMPLES_PATH gets remote file-only refusal from family drift", async () => {
    const wiki = remoteWikiRoot("remote-drift-examples-");
    const surface = remoteAdaSurface(wiki);
    const cli = fixtureWiki({
      environment: {
        FIXTURE_WIKI_EXAMPLES_PATH: join(wiki, "examples"),
      },
      noteSurface: () => surface,
    });

    const driftRun = await cli.inProcess(["family", "drift", "--wiki", wiki]);
    expect(driftRun.kind).toBe("envelope");
    if (driftRun.kind !== "envelope") return;
    expect(driftRun.exitCode, driftRun.envelope.message).toBe(3);
    expect(driftRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(driftRun.envelope.message).toContain(remoteSurfaceName);
    expect(driftRun.envelope.message).toContain("notes are not files");
    expect(driftRun.envelope.message).toContain("Repair:");
    expect(driftRun.envelope.message).not.toContain("not a wiki root");
  });

  test("spec Z check 7 malformed archetypes findings: remote wiki with malformed archetypes.json reports check archetype finding with Repair", async () => {
    const wiki = remoteWikiRoot("remote-bad-archetypes-");
    writeFileSync(join(wiki, "archetypes.json"), "{ malformed json");
    const surface = remoteAdaSurface(wiki);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const tableFinding = findings.find(
      (finding) =>
        finding.check === "archetype" &&
        finding.path === "archetypes.json" &&
        finding.kind === "shape",
    );
    expect(tableFinding).toBeDefined();
    expect(tableFinding?.detail).toContain("Invalid JSON");
    expect(tableFinding?.detail).toContain("Repair:");
  });
});

describe("spec Z check 8: files surface family check refusals", () => {
  test("spec Z check 8 malformed family table refusal: files wiki with malformed family-table.json refuses with Repair", async () => {
    const wiki = personHeaderWiki("files-bad-family-table-");
    writeFileSync(join(wiki, "family-table.json"), "{ malformed json");
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("family-table.json");
    expect(run.envelope.message).toContain("Invalid JSON");
    expect(run.envelope.message).toContain("Repair:");
    expect(run.envelope.message).toContain("run family check again");
  });
});
