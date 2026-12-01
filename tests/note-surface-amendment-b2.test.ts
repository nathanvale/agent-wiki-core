import { describe, expect, test } from "bun:test";
import { readSection } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  currentUtcDay,
  putFixtureBlock,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";
import { runSectionWrite } from "./support/section-write.ts";

describe("spec X amendment B2", () => {
  test("spec X amendment B2 (a): block edit after preflight and before publish ends unconfirmed without overwriting and reports pending-publication", async () => {
    const today = currentUtcDay();
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true, {
      publication: "atomic-file",
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: "### 2027-03 March\nOriginal block.",
      writtenOn: today,
    });
    surface.onNextPublishPoint("before-write", () => {
      surface.editBlock(
        "person_ada_example",
        "Fixture blocks",
        "2027-03 March",
        {
          plain: "### 2027-03 March\nPerson typed this after preflight.",
        },
      );
    });
    const run = await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-b2-a",
      puts: [
        {
          key: "2027-03 March",
          plain: "### 2027-03 March\nCommand wanted to write this.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
      fields: { "2027-03 March": "counted=2" },
    });
    expect(run.kind).toBe("committed");
    if (run.kind !== "committed") return;
    expect(run.outcome.kind).toBe("unconfirmed");
    if (run.outcome.kind === "unconfirmed") {
      expect(run.outcome.repair).toContain("fixture-block put");
    }
    const read = await surface.read("person_ada_example", "Fixture blocks");
    expect(read.kind).toBe("read");
    if (read.kind === "read") {
      expect(read.note.blocks[0]?.plain).toBe(
        "### 2027-03 March\nPerson typed this after preflight.",
      );
    }
    const store = readItemStore(storeSelectionIn(stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind === "ok") {
      expect(store.value.pendingPublications).toHaveLength(1);
      expect(store.value.blockEntries).toHaveLength(1);
      expect(store.value.blockEntries[0]?.fields).toBe("counted=1");
    }
    const check = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(check.kind === "envelope" && check.exitCode === 0).toBe(true);
    if (check.kind === "envelope") {
      const findings = readFamilyCheckFindings(check.envelope.result.data);
      expect(
        findings.some(
          (finding) =>
            finding.check === "surface" &&
            finding.kind === "pending-publication",
        ),
      ).toBe(true);
    }
  });

  test("spec X amendment B2 (b): header edit after preflight and before publish ends unconfirmed, settles never started, and gives no header finding", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true, {
      publication: "atomic-file",
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    surface.onNextPublishPoint("before-write", () => {
      surface.editHeaderField("person_ada_example", "status", "hand-typed");
    });
    const run = await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-b2-b",
      puts: [],
      headerFields: [{ name: "status", value: "command-status" }],
    });
    expect(run.kind).toBe("committed");
    if (run.kind !== "committed") return;
    expect(run.outcome.kind).toBe("unconfirmed");
    if (run.outcome.kind === "unconfirmed") {
      expect(run.outcome.repair).toContain("fixture-block put");
    }
    const read = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(read.kind).toBe("read");
    if (read.kind === "read") {
      expect(read.section.note.context.headerFields["status"]).toBe(
        "hand-typed",
      );
      expect(read.section.pending?.state).toBe("never-started");
    }
    const check = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(check.kind === "envelope" && check.exitCode === 0).toBe(true);
    if (check.kind === "envelope") {
      expect(readFamilyCheckFindings(check.envelope.result.data)).toEqual([]);
    }
  });

  test("spec X amendment B2 (c): recoverable-steps edit to unwritten block after first block step ends unconfirmed and reports seal-broken against landed write", async () => {
    const today = currentUtcDay();
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true, {
      publication: "recoverable-steps",
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: "### 2027-03 March\nInitial block 0.",
      writtenOn: today,
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-04 April",
      plain: "### 2027-04 April\nInitial block 1.",
      writtenOn: today,
    });
    surface.onNextPublishPoint("after-block-0", () => {
      surface.editBlock(
        "person_ada_example",
        "Fixture blocks",
        "2027-04 April",
        {
          plain: "### 2027-04 April\nPerson edited block 1 during step 0.",
        },
      );
    });
    const run = await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-b2-c",
      puts: [
        {
          key: "2027-03 March",
          plain: "### 2027-03 March\nUpdated block 0.",
          appearance: { kind: "command", writtenOn: today },
        },
        {
          key: "2027-04 April",
          plain: "### 2027-04 April\nUpdated block 1.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
      fields: { "2027-03 March": "counted=2", "2027-04 April": "counted=2" },
    });
    expect(run.kind).toBe("committed");
    if (run.kind !== "committed") return;
    expect(run.outcome.kind).toBe("unconfirmed");
    if (run.outcome.kind === "unconfirmed") {
      expect(run.outcome.repair).toContain("fixture-block put");
    }
    const read = await surface.read("person_ada_example", "Fixture blocks");
    expect(read.kind).toBe("read");
    if (read.kind === "read") {
      expect(
        read.note.blocks.find((block) => block.key === "2027-04 April")?.plain,
      ).toBe("### 2027-04 April\nPerson edited block 1 during step 0.");
    }
    const store = readItemStore(storeSelectionIn(stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind === "ok") {
      expect(store.value.pendingPublications).toHaveLength(1);
    }
    const check = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(check.kind === "envelope" && check.exitCode === 0).toBe(true);
    if (check.kind === "envelope") {
      const findings = readFamilyCheckFindings(check.envelope.result.data);
      expect(findings).toHaveLength(1);
      expect(findings[0]?.check).toBe("seal");
      expect(findings[0]?.kind).toBe("seal-broken");
      expect(findings[0]?.detail).toContain("2027-04 April");
    }
  });
});
