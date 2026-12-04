import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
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
    expect(cleanRun.exitCode).toBe(0);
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
    expect(wrongWordRun.exitCode).toBe(0);
    const findings = readFamilyCheckFindings(wrongWordRun.envelope.result.data);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe("header-field-invalid");
    expect(findings[0]?.detail).toContain("summary-first-word");
    expect(findings[0]?.path).toBe(recordIdLabel);
  });
});
