import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  baseAdaHeaderFields,
  personHeaderWiki,
} from "./support/header-writes.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { newStateHome, pushArguments } from "./support/ingestion-wiki.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./support/seal-check.ts";
import { testFolder } from "./support/test-folder.ts";

const remoteSurfaceName = "remote-memory";

function remoteWikiRoot(prefix = "remote-guard-"): string {
  const folder = personHeaderWiki(prefix);
  rmSync(join(folder, "wiki"), { recursive: true, force: true });
  rmSync(join(folder, "templates"), { recursive: true, force: true });
  return folder;
}

describe("spec Z check 7: remote surface guards", () => {
  test("spec Z check 7 person summary: remote person record with record-id label checks summary against title and reports location label", async () => {
    const wiki = remoteWikiRoot("remote-person-summary-");
    const recordIdLabel = "person/person_ada_mercer.md";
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
            label: recordIdLabel,
            href: "https://example.invalid/ada-mercer",
          },
          title: "Ada Mercer",
          headerFields: baseAdaHeaderFields(),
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

    const cleanRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanRun.kind).toBe("envelope");
    if (cleanRun.kind !== "envelope") return;
    expect(cleanRun.exitCode, cleanRun.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(cleanRun.envelope.result.data)).toEqual([]);

    surface.editHeaderField(
      "person_ada_mercer",
      "summary",
      "Someone from the climbing gym.",
    );

    const wrongWordRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(wrongWordRun.kind).toBe("envelope");
    if (wrongWordRun.kind !== "envelope") return;
    expect(wrongWordRun.exitCode, wrongWordRun.envelope.message).toBe(0);
    const findings = readFamilyCheckFindings(wrongWordRun.envelope.result.data);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("header-field-invalid");
    expect(findings[0]?.detail).toContain("summary-first-word");
    expect(findings[0]?.path).toBe(recordIdLabel);
  });

  test("spec Z check 7 unreadable remote root: EACCES on root stat or wiki/ probe returns DOMAIN_PRECONDITION_UNMET naming root and Repair", async () => {
    const unreadableRoot = remoteWikiRoot("remote-unreadable-root-");
    const unreadableRootCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: () =>
        memoryNoteSurface({
          wikiRoot: unreadableRoot,
          adapterKeys: true,
          profile: {
            surface: remoteSurfaceName,
            notes: "remote",
            publication: "recoverable-steps",
            folding: "available",
            history: "store-only",
          },
          records: [],
        }),
    });

    chmodSync(unreadableRoot, 0o000);
    try {
      const run = await unreadableRootCli.inProcess([
        "family",
        "check",
        "--wiki",
        unreadableRoot,
      ]);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toContain(unreadableRoot);
      expect(run.envelope.message).toContain("Repair:");
    } finally {
      chmodSync(unreadableRoot, 0o700);
    }

    const lockedParent = testFolder("remote-locked-parent-");
    const nestedRoot = join(lockedParent, "nested-remote-wiki");
    mkdirSync(nestedRoot, { recursive: true });
    const lockedParentCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: () =>
        memoryNoteSurface({
          wikiRoot: nestedRoot,
          adapterKeys: true,
          profile: {
            surface: remoteSurfaceName,
            notes: "remote",
            publication: "recoverable-steps",
            folding: "available",
            history: "store-only",
          },
          records: [],
        }),
    });

    chmodSync(lockedParent, 0o000);
    try {
      const run = await lockedParentCli.inProcess([
        "family",
        "check",
        "--wiki",
        nestedRoot,
      ]);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toContain(nestedRoot);
      expect(run.envelope.message).toContain("Repair:");
    } finally {
      chmodSync(lockedParent, 0o700);
    }
  });

  test("spec Z check 7 undeclared family: remote record in an undeclared family reports family-not-defined with Repair", async () => {
    const wiki = remoteWikiRoot("remote-undeclared-family-");
    const undeclaredLabel = "Notion / Mystery Record";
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
          recordId: "mystery_one",
          family: "mystery",
          location: {
            label: undeclaredLabel,
            href: "https://example.invalid/mystery-one",
          },
          title: "Mystery One",
          headerFields: {
            family: "mystery",
            title: "Mystery One",
            summary: "A record in an undeclared family.",
            created: "2026-01-10",
            tags: ["wiki"],
            record_id: "mystery_one",
          },
          sections: {},
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      noteSurface: () => surface,
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const findings = readFamilyCheckFindings(run.envelope.result.data);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.check).toBe("base-fields");
    expect(findings[0]?.kind).toBe("family-not-defined");
    expect(findings[0]?.path).toBe(undeclaredLabel);
    expect(findings[0]?.detail).toContain("mystery");
    expect(findings[0]?.detail).toContain("family-table.json");
    expect(findings[0]?.detail).toContain("Repair:");
  });

  test("spec Z check 7 readable family table guard: push and fixture-block put refuse a remote root missing or corrupting family-table.json", async () => {
    const makeCli = (wiki: string) =>
      fixtureWiki({
        environment: { XDG_STATE_HOME: newStateHome() },
        ingestion: true,
        noteSurface: () =>
          memoryNoteSurface({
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
                  label: "person/person_ada_mercer.md",
                  href: "https://example.invalid/ada-mercer",
                },
                title: "Ada Mercer",
                headerFields: baseAdaHeaderFields(),
                sections: { "Fixture blocks": [] },
              },
            ],
          }),
        commandOwnedSections: ["Fixture blocks"],
      });

    const missingTable = remoteWikiRoot("remote-push-no-table-");
    rmSync(join(missingTable, "family-table.json"));

    const badTable = remoteWikiRoot("remote-push-bad-table-");
    writeFileSync(join(badTable, "family-table.json"), "{ invalid json");

    for (const wiki of [missingTable, badTable]) {
      const cli = makeCli(wiki);
      const pushRun = await cli.inProcess(
        pushArguments(
          wiki,
          chatBatch(
            [chatItem("m-table-guard-1", { record: "person_ada_mercer" })],
            { records: ["person_ada_mercer"] },
          ),
        ),
      );
      expect(pushRun.kind).toBe("envelope");
      if (pushRun.kind !== "envelope") return;
      expect(pushRun.exitCode, pushRun.envelope.message).toBe(3);
      expect(pushRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(pushRun.envelope.message).toContain("family-table.json");
      expect(pushRun.envelope.message).toContain("Repair:");

      const putRun = await cli.inProcess([
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada_mercer",
        "--key",
        "2027-03 March",
        "--plain",
        "### 2027-03 March\nGuard test.",
        "--appearance",
        "command",
        "--written-on",
        fixedTestDay,
        "--fields",
        "counted=1",
      ]);
      expect(putRun.kind).toBe("envelope");
      if (putRun.kind !== "envelope") return;
      expect(putRun.exitCode, putRun.envelope.message).toBe(3);
      expect(putRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(putRun.envelope.message).toContain("family-table.json");
      expect(putRun.envelope.message).toContain("Repair:");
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
        memoryNoteSurface({
          wikiRoot: linkedRoot,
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
                label: "person/person_ada_mercer.md",
                href: "https://example.invalid/ada-mercer",
              },
              title: "Ada Mercer",
              headerFields: baseAdaHeaderFields(),
              sections: { "Fixture blocks": [] },
            },
          ],
        }),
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
        fixedTestDay,
        "--fields",
        "counted=1",
      ],
    ];

    for (const argv of commands) {
      const run = await cli.inProcess(argv);
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(3);
      expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(run.envelope.message).toContain("symbolic link");
      expect(run.envelope.message).toContain("Repair:");
    }
  });
});
