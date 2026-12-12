import { describe, expect, test } from "bun:test";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readSection } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
} from "./support/ingestion-wiki.ts";
import {
  fixedTestDay,
  independentSha256Seal,
  putFixtureBlock,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";

describe("spec X check 4: seal check findings", () => {
  test("with adapter keys: reports seal-broken on one-character edit, seal-broken on hand retitle, seal-missing on deletion, and nothing for a hand-kept block", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const originalPlain = "### 2027-03 March\nMet for coffee at the park.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: originalPlain,
      writtenOn: fixedTestDay,
    });
    surface.addBlock("person_ada_example", "Fixture blocks", {
      key: "Hand note",
      plain: "### Hand note\nKept by hand.",
    });

    const cleanRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanRun.kind).toBe("envelope");
    if (cleanRun.kind !== "envelope") return;
    expect(cleanRun.exitCode, cleanRun.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(cleanRun.envelope.result.data)).toEqual([]);

    surface.editBlock("person_ada_example", "Fixture blocks", "Hand note", {
      plain: "### Hand note\nKept by hand and edited.",
    });
    const handEditedRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(handEditedRun.kind).toBe("envelope");
    if (handEditedRun.kind !== "envelope") return;
    expect(handEditedRun.exitCode, handEditedRun.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(handEditedRun.envelope.result.data)).toEqual(
      [],
    );

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-03 March", {
      plain: "### 2027-03 March\nMet for coffee at the park!",
    });
    const oneCharEditRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(oneCharEditRun.kind).toBe("envelope");
    if (oneCharEditRun.kind !== "envelope") return;
    expect(oneCharEditRun.exitCode, oneCharEditRun.envelope.message).toBe(0);
    const editFindings = readFamilyCheckFindings(
      oneCharEditRun.envelope.result.data,
    );
    expect(editFindings).toHaveLength(1);
    expect(editFindings[0]?.check).toBe("seal");
    expect(editFindings[0]?.kind).toBe("seal-broken");
    expect(editFindings[0]?.path).toBe("wiki/people/ada.md");
    expect(editFindings[0]?.detail).toContain("2027-03 March");
    expect(editFindings[0]?.detail).toContain("person_ada_example");
    expect(editFindings[0]?.detail).toContain("fixture-block put");

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-03 March", {
      key: "2027-03 March Renamed",
      plain: "### 2027-03 March Renamed\nMet for coffee at the park.",
    });
    const retitledRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(retitledRun.kind).toBe("envelope");
    if (retitledRun.kind !== "envelope") return;
    expect(retitledRun.exitCode, retitledRun.envelope.message).toBe(0);
    const retitleFindings = readFamilyCheckFindings(
      retitledRun.envelope.result.data,
    );
    expect(retitleFindings).toHaveLength(1);
    expect(retitleFindings[0]?.check).toBe("seal");
    expect(retitleFindings[0]?.kind).toBe("seal-broken");
    expect(retitleFindings[0]?.detail).toContain("fixture-block put");

    surface.deleteBlock(
      "person_ada_example",
      "Fixture blocks",
      "2027-03 March Renamed",
    );
    const deletedRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(deletedRun.kind).toBe("envelope");
    if (deletedRun.kind !== "envelope") return;
    expect(deletedRun.exitCode, deletedRun.envelope.message).toBe(0);
    const deletedFindings = readFamilyCheckFindings(
      deletedRun.envelope.result.data,
    );
    expect(deletedFindings).toHaveLength(1);
    expect(deletedFindings[0]?.check).toBe("seal");
    expect(deletedFindings[0]?.kind).toBe("seal-missing");
    expect(deletedFindings[0]?.detail).toContain("2027-03 March");
    expect(deletedFindings[0]?.detail).toContain("fixture-block put");
  });

  test("without adapter keys: reports seal-broken on edit, seal-missing on deletion, and seal-missing for the old key on hand retitle", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(false);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const originalPlain = "### 2027-03 March\nMet for coffee at the park.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: originalPlain,
      writtenOn: fixedTestDay,
    });

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-03 March", {
      plain: "### 2027-03 March\nMet for coffee at the park!",
    });
    const oneCharEditRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(oneCharEditRun.kind).toBe("envelope");
    if (oneCharEditRun.kind !== "envelope") return;
    expect(oneCharEditRun.exitCode, oneCharEditRun.envelope.message).toBe(0);
    const editFindings = readFamilyCheckFindings(
      oneCharEditRun.envelope.result.data,
    );
    expect(editFindings).toHaveLength(1);
    expect(editFindings[0]?.check).toBe("seal");
    expect(editFindings[0]?.kind).toBe("seal-broken");

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-03 March", {
      key: "2027-04 April",
      plain: "### 2027-04 April\nMet for coffee at the park.",
    });
    const retitledRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(retitledRun.kind).toBe("envelope");
    if (retitledRun.kind !== "envelope") return;
    expect(retitledRun.exitCode, retitledRun.envelope.message).toBe(0);
    const retitleFindings = readFamilyCheckFindings(
      retitledRun.envelope.result.data,
    );
    expect(retitleFindings).toHaveLength(1);
    expect(retitleFindings[0]?.check).toBe("seal");
    expect(retitleFindings[0]?.kind).toBe("seal-missing");
    expect(retitleFindings[0]?.detail).toContain("2027-03 March");

    surface.deleteBlock(
      "person_ada_example",
      "Fixture blocks",
      "2027-04 April",
    );
    const deletedRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(deletedRun.kind).toBe("envelope");
    if (deletedRun.kind !== "envelope") return;
    expect(deletedRun.exitCode, deletedRun.envelope.message).toBe(0);
    const deletedFindings = readFamilyCheckFindings(
      deletedRun.envelope.result.data,
    );
    expect(deletedFindings).toHaveLength(1);
    expect(deletedFindings[0]?.check).toBe("seal");
    expect(deletedFindings[0]?.kind).toBe("seal-missing");
  });

  test("carried PR 172 fix, as amended by #183: a block retitled by hand is the owner's, so writing the new title is refused naming it and the retitled block reads as seal-broken", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    await putFixtureBlock(cli, wiki, {
      key: "2027-05 May",
      plain: "### 2027-05 May\nOriginal May text.",
      writtenOn: fixedTestDay,
    });
    surface.editBlock("person_ada_example", "Fixture blocks", "2027-05 May", {
      key: "2027-04 April",
      plain: "### 2027-04 April\nOriginal May text.",
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-04 April",
      plain: "### 2027-04 April\nUpdated April text.",
      writtenOn: fixedTestDay,
      refusedKey: "2027-04 April",
    });

    const sectionRead = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(sectionRead.kind).toBe("read");
    if (sectionRead.kind !== "read") return;
    expect(sectionRead.section.entries.get("2027-04 April")?.seal).toBe(
      independentSha256Seal("### 2027-05 May\nOriginal May text."),
    );

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    expect(
      readFamilyCheckFindings(checkRun.envelope.result.data).map(
        (finding) => finding.kind,
      ),
    ).toEqual(["seal-broken"]);
  });

  test("reports no seal findings on a wiki with no store file or no identity file", async () => {
    const stateHome = newStateHome();
    const wikiNoStoreFile = ingestionWiki({ storeId: firstStoreId });
    const wikiNoIdentity = ingestionWiki({ storeId: null });
    const surface = memoryNoteSurface({
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          location: { label: "wiki/people/ada.md", href: null },
          title: "Ada Example",
          sections: {
            "Fixture blocks": "### 2027-03 March\nHand-kept without store.",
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

    const noStoreFileRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wikiNoStoreFile,
    ]);
    expect(noStoreFileRun.kind).toBe("envelope");
    if (noStoreFileRun.kind !== "envelope") return;
    expect(noStoreFileRun.exitCode, noStoreFileRun.envelope.message).toBe(0);
    expect(
      readFamilyCheckFindings(noStoreFileRun.envelope.result.data),
    ).toEqual([]);

    const noIdentityRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wikiNoIdentity,
    ]);
    expect(noIdentityRun.kind).toBe("envelope");
    if (noIdentityRun.kind !== "envelope") return;
    expect(noIdentityRun.exitCode, noIdentityRun.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(noIdentityRun.envelope.result.data)).toEqual(
      [],
    );
  });

  test("reports seal-broken when a sealed block reads plain: null in both command-owned and non-command-owned sections, keeping the surface finding in the command-owned section", async () => {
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
            "Extra section": [],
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
      section: "Fixture blocks",
      key: "2027-03 March",
      plain: "### 2027-03 March\nCommand-owned sealed body.",
      writtenOn: fixedTestDay,
    });
    await putFixtureBlock(cli, wiki, {
      section: "Extra section",
      key: "2027-06 June",
      plain: "### 2027-06 June\nNon-command-owned sealed body.",
      writtenOn: fixedTestDay,
    });

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-03 March", {
      plain: null,
    });
    surface.editBlock("person_ada_example", "Extra section", "2027-06 June", {
      plain: null,
    });

    const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);

    const findings = readFamilyCheckFindings(run.envelope.result.data);
    const sealFindings = findings.filter((item) => item.check === "seal");
    const surfaceFindings = findings.filter((item) => item.check === "surface");

    expect(sealFindings).toHaveLength(2);
    expect(
      sealFindings.some(
        (item) =>
          item.kind === "seal-broken" &&
          item.path === "wiki/people/ada.md" &&
          item.detail.includes("2027-03 March") &&
          item.detail.includes("person_ada_example") &&
          item.detail.includes("fixture-block put"),
      ),
    ).toBe(true);
    expect(
      sealFindings.some(
        (item) =>
          item.kind === "seal-broken" &&
          item.path === "wiki/people/ada.md" &&
          item.detail.includes("2027-06 June") &&
          item.detail.includes("person_ada_example") &&
          item.detail.includes("fixture-block put"),
      ),
    ).toBe(true);

    expect(surfaceFindings).toHaveLength(1);
    expect(surfaceFindings[0]?.kind).toBe("unsupported-content");
    expect(surfaceFindings[0]?.detail).toContain("2027-03 March");
  });
});
