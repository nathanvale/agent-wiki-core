import { describe, expect, test } from "bun:test";
import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { wikiFixture } from "./support/wiki.ts";

describe("Obsidian surface reads never trust a stale filed-record list", () => {
  test("in-place record_id edit refuses the old ID instead of returning the renamed note, both standalone and mid-list", async () => {
    const adaPath = "wiki/people/ada.md";
    const gracePath = "wiki/people/grace.md";
    const wiki = ingestionWiki({
      notes: {
        [adaPath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "### Standing\nAda body.",
          "Ada Example",
        ),
        [gracePath]: noteWithSection(
          "person_grace_example",
          "Fixture blocks",
          "### Standing\nGrace body.",
          "Grace Example",
        ),
      },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const firstRead = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(firstRead.kind).toBe("read");

    writeFileSync(
      join(wiki, adaPath),
      noteWithSection(
        "person_ada_renamed",
        "Fixture blocks",
        "### Standing\nRenamed body.",
        "Ada Renamed",
      ),
    );

    const staleRead = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(staleRead.kind).toBe("refused");
    if (staleRead.kind === "refused") {
      expect(staleRead.fault.kind).toBe("missing-record");
    }

    let checkedMidList = false;
    for await (const entry of surface.list()) {
      if (entry.kind !== "record") continue;
      if (entry.recordId === "person_grace_example") {
        writeFileSync(
          join(wiki, gracePath),
          noteWithSection(
            "person_grace_renamed",
            "Fixture blocks",
            "### Standing\nGrace renamed.",
            "Grace Renamed",
          ),
        );
        const midListRead = await surface.read(
          "person_grace_example",
          "Fixture blocks",
        );
        expect(midListRead.kind).toBe("refused");
        if (midListRead.kind === "refused") {
          expect(midListRead.fault.kind).toBe("missing-record");
        }
        checkedMidList = true;
      }
    }
    expect(checkedMidList).toBe(true);
  });

  test("an added duplicate is detected and a repaired duplicate is readable on subsequent reads", async () => {
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const initialRead = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(initialRead.kind).toBe("read");

    const dupPath = join(wiki, "wiki/people/ada-dup.md");
    writeFileSync(
      dupPath,
      noteWithSection("person_ada_example", "Fixture blocks", "", "Ada Dup"),
    );

    const duplicateRead = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(duplicateRead.kind).toBe("refused");
    if (duplicateRead.kind === "refused") {
      expect(duplicateRead.fault.kind).toBe("ambiguous-record");
    }

    rmSync(dupPath);

    const repairedRead = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(repairedRead.kind).toBe("read");
  });

  test("a note replaced by a symlink outside the wiki is refused and never read, both standalone and mid-list", async () => {
    const outside = wikiFixture({
      "secret.md": noteWithSection(
        "person_ada_example",
        "Fixture blocks",
        "### Secret\nOutside secret content.",
        "Secret Note",
      ),
    });
    const adaPath = "wiki/people/ada.md";
    const wiki = ingestionWiki({
      notes: {
        [adaPath]: noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "### Standing\nInside content.",
        ),
      },
    });
    const surface = obsidianNoteSurface({
      wikiRoot: wiki,
      families: ["person"],
    });

    const beforeLink = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(beforeLink.kind).toBe("read");

    const fullAdaPath = join(wiki, adaPath);
    rmSync(fullAdaPath);
    symlinkSync(join(outside, "secret.md"), fullAdaPath);

    const afterLink = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(afterLink.kind).toBe("refused");
    if (afterLink.kind === "refused") {
      expect(afterLink.fault.kind).toBe("unavailable");
      expect(afterLink.fault.repair).toContain("symbolic-link");
    }

    rmSync(fullAdaPath);
    writeFileSync(
      fullAdaPath,
      noteWithSection(
        "person_ada_example",
        "Fixture blocks",
        "### Standing\nInside again.",
      ),
    );

    let checkedMidList = false;
    for await (const entry of surface.list()) {
      if (entry.kind !== "record" || entry.recordId !== "person_ada_example") {
        continue;
      }
      rmSync(fullAdaPath);
      symlinkSync(join(outside, "secret.md"), fullAdaPath);
      const midListLink = await surface.read(
        "person_ada_example",
        "Fixture blocks",
      );
      expect(midListLink.kind).toBe("refused");
      if (midListLink.kind === "refused") {
        expect(midListLink.fault.kind).toBe("unavailable");
        expect(midListLink.fault.repair).toContain("symbolic-link");
      }
      checkedMidList = true;
    }
    expect(checkedMidList).toBe(true);
  });
});

describe("family check does not resolve the state folder when the wiki has no item store", () => {
  test("with ingestion on and no noteSurface, family check succeeds with no HOME or XDG_STATE_HOME and with XDG_STATE_HOME inside the wiki", async () => {
    const wiki = ingestionWiki({
      storeId: null,
      notes: {
        "wiki/people/ada.md": noteWithSection(
          "person_ada_example",
          "Fixture blocks",
          "",
        ),
      },
    });

    const noHomeCli = fixtureWiki({
      environment: {},
      ingestion: true,
      commandOwnedSections: ["Fixture blocks"],
    });
    const noHomeRun = await noHomeCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(noHomeRun.kind).toBe("envelope");
    if (noHomeRun.kind !== "envelope") return;
    expect(noHomeRun.exitCode, noHomeRun.envelope.message).toBe(0);

    const insideStateCli = fixtureWiki({
      environment: { XDG_STATE_HOME: join(wiki, "state-inside") },
      ingestion: true,
      commandOwnedSections: ["Fixture blocks"],
    });
    const insideStateRun = await insideStateCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(insideStateRun.kind).toBe("envelope");
    if (insideStateRun.kind !== "envelope") return;
    expect(insideStateRun.exitCode, insideStateRun.envelope.message).toBe(0);
  });
});
