import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import type { SurfaceProfile } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  baseAdaHeaderFields,
  personHeaderWiki,
} from "./support/header-writes.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { newStateHome, pushArguments } from "./support/ingestion-wiki.ts";
import {
  currentUtcDay,
  readFamilyCheckFindings,
} from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";

const remoteSurfaceName = "remote-memory";
const remoteLocationLabel = "Notion / Ada Mercer";

const expectedSkippedFileChecks = [
  "note-contract",
  "header-key-order",
  "heading-rule",
  "variant",
  "note-name",
  "wiki-rule",
] as const;

function remoteWikiRoot(prefix = "remote-wiki-"): string {
  const folder = personHeaderWiki(prefix);
  rmSync(join(folder, "wiki"), { recursive: true, force: true });
  rmSync(join(folder, "templates"), { recursive: true, force: true });
  return folder;
}

function remoteAdaSurface(
  wikiRoot: string,
  headerFields: Readonly<Record<string, unknown>> = baseAdaHeaderFields(),
  notes: SurfaceProfile["notes"] = "remote",
) {
  return memoryNoteSurface({
    wikiRoot,
    adapterKeys: true,
    profile: {
      surface: remoteSurfaceName,
      notes,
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

async function putAdaBlock(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  plain: string,
) {
  return cli.inProcess([
    "fixture-block",
    "put",
    "--wiki",
    wiki,
    "--record",
    "person_ada_mercer",
    "--key",
    "2027-03 March",
    "--plain",
    plain,
    "--appearance",
    "command",
    "--written-on",
    currentUtcDay(),
    "--fields",
    "counted=1",
  ]);
}

describe("spec Z check 7: surface whose notes are not files", () => {
  test("spec Z check 7: remote surface without wiki/ writes, pushes through list, checks sections/store/headers with location label, and refuses note check and family drift", async () => {
    const stateHome = newStateHome();
    const wiki = remoteWikiRoot("spec-z-check-7-");
    const outOfOrderHeaders: Record<string, unknown> = {
      status: "active",
      family: "person",
      tags: ["wiki", "people"],
      created: "2026-01-10",
      summary: "Ada is a friend from the climbing gym.",
      record_id: "person_ada_mercer",
      contact_sources: ["apple:ada-mercer"],
      updated: "2027-02-01",
      relationship_types: ["friend"],
      next_time: "2027-03-05 · Coffee",
      chapter_closes: "2027-04-01",
      ask_about: ["New route"],
    };
    const surface = remoteAdaSurface(wiki, outOfOrderHeaders, "remote");
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const putRun = await putAdaBlock(
      cli,
      wiki,
      "### 2027-03 March\nWritten on a remote surface.",
    );
    expect(putRun.kind).toBe("envelope");
    if (putRun.kind !== "envelope") return;
    expect(putRun.exitCode).toBe(0);

    const pushRun = await cli.inProcess(
      pushArguments(
        wiki,
        chatBatch([chatItem("m-remote-1", { record: "person_ada_mercer" })], {
          records: ["person_ada_mercer"],
        }),
      ),
    );
    expect(pushRun.kind).toBe("envelope");
    if (pushRun.kind !== "envelope") return;
    expect(pushRun.exitCode).toBe(0);

    const missingRecordPush = await cli.inProcess(
      pushArguments(
        wiki,
        chatBatch(
          [chatItem("m-remote-missing", { record: "person_not_on_surface" })],
          { records: ["person_not_on_surface"] },
        ),
      ),
    );
    expect(missingRecordPush.kind).toBe("envelope");
    if (missingRecordPush.kind !== "envelope") return;
    expect(missingRecordPush.exitCode).toBe(3);
    expect(missingRecordPush.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_BATCH_REFUSED",
    );

    const cleanCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanCheck.kind).toBe("envelope");
    if (cleanCheck.kind !== "envelope") return;
    expect(cleanCheck.exitCode).toBe(0);
    expect(readFamilyCheckFindings(cleanCheck.envelope.result.data)).toEqual(
      [],
    );
    for (const skipped of expectedSkippedFileChecks) {
      expect(cleanCheck.envelope.message).toContain(skipped);
    }

    surface.editBlock("person_ada_mercer", "Fixture blocks", "2027-03 March", {
      plain: "### 2027-03 March\nHand-edited on the remote surface.",
      finding: {
        block: "2027-03 March",
        kind: "presentation",
        line: null,
        detail: "Unexpected presentation fault on remote surface.",
      },
    });
    surface.editHeaderField("person_ada_mercer", "status", "invalid-status");

    const dirtyCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(dirtyCheck.kind).toBe("envelope");
    if (dirtyCheck.kind !== "envelope") return;
    expect(dirtyCheck.exitCode).toBe(0);
    const findings = readFamilyCheckFindings(dirtyCheck.envelope.result.data);
    expect(findings.map((finding) => finding.kind).toSorted()).toEqual([
      "header-field-invalid",
      "presentation",
      "seal-broken",
    ]);
    for (const finding of findings) {
      expect(finding.path).toBe(remoteLocationLabel);
    }

    const noteCheckRun = await cli.inProcess(["note", "check", "--wiki", wiki]);
    expect(noteCheckRun.kind).toBe("envelope");
    if (noteCheckRun.kind !== "envelope") return;
    expect(noteCheckRun.exitCode).toBe(3);
    expect(noteCheckRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(noteCheckRun.envelope.message).toContain(remoteSurfaceName);
    expect(noteCheckRun.envelope.message).toContain("Repair:");

    const driftRun = await cli.inProcess(["family", "drift", "--wiki", wiki]);
    expect(driftRun.kind).toBe("envelope");
    if (driftRun.kind !== "envelope") return;
    expect(driftRun.exitCode).toBe(3);
    expect(driftRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(driftRun.envelope.message).toBe(noteCheckRun.envelope.message);
  });

  test("spec Z check 7 negative case: the same root without wiki/ mounted with Obsidian is refused as not a wiki root", async () => {
    const stateHome = newStateHome();
    const wiki = remoteWikiRoot("spec-z-check-7-obsidian-");
    const obsidianCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      commandOwnedSections: ["Fixture blocks"],
    });

    const commands: readonly (readonly string[])[] = [
      ["family", "check", "--wiki", wiki],
      ["family", "drift", "--wiki", wiki],
      ["note", "check", "--wiki", wiki],
      pushArguments(
        wiki,
        chatBatch([chatItem("m-obs-1", { record: "person_ada_mercer" })], {
          records: ["person_ada_mercer"],
        }),
      ),
      [
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada_mercer",
        "--key",
        "2027-03 March",
        "--plain",
        "### 2027-03 March\nBody.",
        "--appearance",
        "command",
        "--written-on",
        currentUtcDay(),
        "--fields",
        "counted=1",
      ],
    ];

    for (const argv of commands) {
      const run = await obsidianCli.inProcess(argv);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toContain("not a wiki root");
    }
  });

  test("spec Z check 7 root guard: remote surface refuses each broken root condition alone", async () => {
    const makeRemoteCli = (wiki: string) =>
      fixtureWiki({
        environment: { XDG_STATE_HOME: newStateHome() },
        ingestion: true,
        noteSurface: () =>
          remoteAdaSurface(wiki, baseAdaHeaderFields(), "remote"),
        commandOwnedSections: ["Fixture blocks"],
      });

    const withWikiFolder = remoteWikiRoot("remote-has-wiki-");
    mkdirSync(join(withWikiFolder, "wiki"), { recursive: true });
    const hasWikiRun = await makeRemoteCli(withWikiFolder).inProcess([
      "family",
      "check",
      "--wiki",
      withWikiFolder,
    ]);
    expect(hasWikiRun.kind).toBe("envelope");
    if (hasWikiRun.kind !== "envelope") return;
    expect(hasWikiRun.exitCode).toBe(3);
    expect(hasWikiRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(hasWikiRun.envelope.message).toContain("wiki/");

    const missingTable = remoteWikiRoot("remote-no-table-");
    rmSync(join(missingTable, "family-table.json"));
    const missingTableRun = await makeRemoteCli(missingTable).inProcess([
      "family",
      "check",
      "--wiki",
      missingTable,
    ]);
    expect(missingTableRun.kind).toBe("envelope");
    if (missingTableRun.kind !== "envelope") return;
    expect(missingTableRun.exitCode).toBe(3);
    expect(missingTableRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(missingTableRun.envelope.message).toContain("family-table.json");

    const badTable = remoteWikiRoot("remote-bad-table-");
    writeFileSync(join(badTable, "family-table.json"), "{ invalid json");
    const badTableRun = await makeRemoteCli(badTable).inProcess([
      "family",
      "check",
      "--wiki",
      badTable,
    ]);
    expect(badTableRun.kind).toBe("envelope");
    if (badTableRun.kind !== "envelope") return;
    expect(badTableRun.exitCode).toBe(3);
    expect(badTableRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(badTableRun.envelope.message).toContain("family-table.json");

    const targetRoot = remoteWikiRoot("remote-symlink-target-");
    const linkParent = testFolder("remote-symlink-parent-");
    const linkedRoot = join(linkParent, "linked-wiki");
    symlinkSync(targetRoot, linkedRoot);
    const linkedRun = await makeRemoteCli(linkedRoot).inProcess([
      "family",
      "check",
      "--wiki",
      linkedRoot,
    ]);
    expect(linkedRun.kind).toBe("envelope");
    if (linkedRun.kind !== "envelope") return;
    expect(linkedRun.exitCode).toBe(3);
    expect(linkedRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(linkedRun.envelope.message).toContain("symbolic link");

    const absentRoot = join(testFolder("remote-absent-"), "does-not-exist");
    const absentRun = await makeRemoteCli(absentRoot).inProcess([
      "family",
      "check",
      "--wiki",
      absentRoot,
    ]);
    expect(absentRun.kind).toBe("envelope");
    if (absentRun.kind !== "envelope") return;
    expect(absentRun.exitCode).toBe(3);
    expect(absentRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
  });

  test("spec Z check 7 property class: for every profile.notes value, the exact expected checks run or are skipped", async () => {
    const notesModes: readonly SurfaceProfile["notes"][] = ["files", "remote"];
    const expectedByMode: Readonly<
      Record<
        SurfaceProfile["notes"],
        {
          readonly runsFileChecks: boolean;
          readonly runsKeyOrderCheck: boolean;
          readonly runsHeaderValueCheck: boolean;
          readonly runsSealCheck: boolean;
          readonly familyDriftExitCode: number;
          readonly namesSkippedChecks: boolean;
        }
      >
    > = {
      files: {
        runsFileChecks: true,
        runsKeyOrderCheck: true,
        runsHeaderValueCheck: true,
        runsSealCheck: true,
        familyDriftExitCode: 0,
        namesSkippedChecks: false,
      },
      remote: {
        runsFileChecks: false,
        runsKeyOrderCheck: false,
        runsHeaderValueCheck: true,
        runsSealCheck: true,
        familyDriftExitCode: 3,
        namesSkippedChecks: true,
      },
    };

    for (const notes of notesModes) {
      const oracle = expectedByMode[notes];
      const stateHome = newStateHome();
      const wiki =
        notes === "files"
          ? personHeaderWiki(`class-${notes}-`)
          : remoteWikiRoot(`class-${notes}-`);

      if (notes === "files") {
        writeFileSync(
          join(wiki, "wiki/people/ada-mercer.md"),
          [
            "---",
            "status: invalid-status",
            "family: person",
            'summary: "Ada is a friend from the climbing gym."',
            'created: "2026-01-10"',
            "tags: [wiki, people]",
            "record_id: person_ada_mercer",
            'contact_sources: ["apple:ada-mercer"]',
            'updated: "2027-02-01"',
            "relationship_types: [friend]",
            'next_time: "2027-03-05 · Coffee"',
            'chapter_closes: "2027-04-01"',
            'ask_about: ["New route"]',
            "---",
            "",
            "WIKI_RULE_MARKER",
            "",
          ].join("\n"),
        );
      }

      const outOfOrderInvalidHeaders: Record<string, unknown> = {
        status: "invalid-status",
        family: "person",
        summary: "Ada is a friend from the climbing gym.",
        created: "2026-01-10",
        tags: ["wiki", "people"],
        record_id: "person_ada_mercer",
        contact_sources: ["apple:ada-mercer"],
        updated: "2027-02-01",
        relationship_types: ["friend"],
        next_time: "2027-03-05 · Coffee",
        chapter_closes: "2027-04-01",
        ask_about: ["New route"],
      };
      const surface = remoteAdaSurface(wiki, outOfOrderInvalidHeaders, notes);
      const cli = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
        noteSurface: () => surface,
        commandOwnedSections: ["Fixture blocks"],
      });

      const putRun = await putAdaBlock(
        cli,
        wiki,
        "### 2027-03 March\nClass test block.",
      );
      expect(putRun.kind).toBe("envelope");
      if (putRun.kind !== "envelope") return;
      expect(putRun.exitCode).toBe(0);

      surface.editBlock(
        "person_ada_mercer",
        "Fixture blocks",
        "2027-03 March",
        { plain: "### 2027-03 March\nTampered class test block." },
      );

      const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
      expect(checkRun.kind).toBe("envelope");
      if (checkRun.kind !== "envelope") return;
      expect(checkRun.exitCode).toBe(0);
      const findings = readFamilyCheckFindings(checkRun.envelope.result.data);

      const hasWikiRule = findings.some((f) => f.check === "wiki-rule");
      const hasKeyOrder = findings.some(
        (f) => f.kind === "header-field-invalid" && f.detail.includes("order"),
      );
      const hasHeaderValue = findings.some(
        (f) => f.kind === "header-field-invalid" && f.detail.includes("values"),
      );
      const hasSealBroken = findings.some((f) => f.kind === "seal-broken");

      expect(hasWikiRule).toBe(oracle.runsFileChecks);
      expect(hasKeyOrder).toBe(oracle.runsKeyOrderCheck);
      expect(hasHeaderValue).toBe(oracle.runsHeaderValueCheck);
      expect(hasSealBroken).toBe(oracle.runsSealCheck);
      expect(
        checkRun.envelope.message.includes("Skipped file-only checks"),
      ).toBe(oracle.namesSkippedChecks);

      const driftRun = await cli.inProcess(["family", "drift", "--wiki", wiki]);
      expect(driftRun.kind).toBe("envelope");
      if (driftRun.kind !== "envelope") return;
      expect(driftRun.exitCode).toBe(oracle.familyDriftExitCode);
    }
  });

  test("spec Z check 7 symlinked remote root: every --wiki command refuses a symlinked remote root before canonicalising", async () => {
    const targetRoot = remoteWikiRoot("remote-symlink-all-target-");
    const linkParent = testFolder("remote-symlink-all-parent-");
    const linkedRoot = join(linkParent, "linked-wiki");
    symlinkSync(targetRoot, linkedRoot);

    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: () =>
        remoteAdaSurface(linkedRoot, baseAdaHeaderFields(), "remote"),
      commandOwnedSections: ["Fixture blocks"],
    });

    const commands: readonly (readonly string[])[] = [
      ["note", "check", "--wiki", linkedRoot],
      ["family", "check", "--wiki", linkedRoot],
      ["family", "drift", "--wiki", linkedRoot],
      ["family", "list", "--wiki", linkedRoot],
      ["family", "render", "--wiki", linkedRoot],
      pushArguments(
        linkedRoot,
        chatBatch([chatItem("m-sym-1", { record: "person_ada_mercer" })], {
          records: ["person_ada_mercer"],
        }),
      ),
      [
        "fixture-block",
        "put",
        "--wiki",
        linkedRoot,
        "--record",
        "person_ada_mercer",
        "--key",
        "2027-03 March",
        "--plain",
        "### 2027-03 March\nBody.",
        "--appearance",
        "command",
        "--written-on",
        currentUtcDay(),
        "--fields",
        "counted=1",
      ],
    ];

    for (const argv of commands) {
      const run = await cli.inProcess(argv);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toContain("symbolic link");
      expect(run.envelope.message).toContain("Repair:");
    }
  });
});
