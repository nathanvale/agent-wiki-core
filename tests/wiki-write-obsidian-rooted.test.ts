import { expect, test } from "bun:test";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { writeNoteFileAtomic } from "../src/note-surface/obsidian-file.ts";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { testFolder } from "./support/test-folder.ts";

const victimOriginal = "outside-victim-unchanged\n";

type Sandbox = {
  readonly base: string;
  readonly wikiRoot: string;
  readonly outDir: string;
  readonly victimPath: string;
};

function withSandbox(
  run: (sandbox: Sandbox) => void | Promise<void>,
): Promise<void> {
  const base = testFolder("wcore-207g-obsidian-");
  const wikiRoot = join(base, "wiki-root");
  const outDir = join(base, "out");
  const victimPath = join(outDir, "victim.txt");
  mkdirSync(join(wikiRoot, "wiki", "people"), { recursive: true });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(victimPath, victimOriginal);
  return Promise.resolve(run({ base, wikiRoot, outDir, victimPath })).finally(
    () => {
      rmSync(base, { recursive: true, force: true });
    },
  );
}

function writeFileTree(
  root: string,
  relativePath: string,
  content: string,
): void {
  const fullPath = join(root, relativePath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
}

function createObsidianFixture(): {
  readonly wikiRoot: string;
  readonly relativePath: string;
} {
  const relativePath = "wiki/people/ada-example.md";
  const wikiRoot = ingestionWiki({
    notes: {
      [relativePath]: noteWithSection("person_ada_example", "Relationship", ""),
    },
  });
  return { wikiRoot, relativePath };
}

type LinkPlacement = "temporary" | "target" | "folder";

function plantObsidianSymlink(
  wikiRoot: string,
  relativePath: string,
  tempFileName: string,
  outDir: string,
  victimPath: string,
  placement: LinkPlacement,
): void {
  if (placement === "temporary") {
    symlinkSync(victimPath, join(wikiRoot, "wiki", "people", tempFileName));
  } else if (placement === "target") {
    rmSync(join(wikiRoot, relativePath));
    symlinkSync(victimPath, join(wikiRoot, relativePath));
  } else {
    rmSync(join(wikiRoot, "wiki", "people"), { recursive: true, force: true });
    symlinkSync(outDir, join(wikiRoot, "wiki", "people"));
  }
}

test("writeNoteFileAtomic refuses planted symlink at temporary, target, and folder path", async () => {
  for (const placement of ["temporary", "target", "folder"] as const) {
    await withSandbox(async ({ wikiRoot, outDir, victimPath }) => {
      const relativePath = "wiki/people/ada-example.md";
      writeFileTree(wikiRoot, relativePath, "# Base\n");
      plantObsidianSymlink(
        wikiRoot,
        relativePath,
        ".ada-example.md.op-temp.tmp",
        outDir,
        victimPath,
        placement,
      );

      const result = await writeNoteFileAtomic(
        wikiRoot,
        relativePath,
        Buffer.from("# Base\n", "utf8"),
        Buffer.from("# Next\n", "utf8"),
        { operationId: "op-temp", checkpoint: () => Promise.resolve() },
      );

      expect(result.kind).toBe("unconfirmed");
      if (result.kind === "unconfirmed") {
        expect(result.repair).toContain("Repair:");
      }
      expect(readFileSync(victimPath, "utf8")).toEqual(victimOriginal);
    });
  }
});

test("obsidian surface refuses planted symlink at temporary, target, and folder path", async () => {
  for (const placement of ["temporary", "target", "folder"] as const) {
    await withSandbox(async ({ outDir, victimPath }) => {
      const { wikiRoot, relativePath } = createObsidianFixture();
      try {
        const surface = createObsidianNoteSurface({
          wikiRoot,
          families: ["person"],
        });
        const read = await surface.read("person_ada_example", "Relationship");
        expect(read.kind).toBe("read");
        if (read.kind !== "read") return;

        const intentKey = `link-${placement}`;
        plantObsidianSymlink(
          wikiRoot,
          relativePath,
          `.ada-example.md.op-${intentKey}.tmp`,
          outDir,
          victimPath,
          placement,
        );

        const prepared = surface.prepare({
          base: read.note,
          edit: [
            {
              kind: "put",
              block: {
                key: "Brief",
                plain: "### Brief\n\n- Point one",
                appearance: { kind: "command", writtenOn: "2026-12-05" },
              },
            },
          ],
          headerFields: [],
          privacy: "normal",
          intentKey,
          commandIdentity: "fixture-wiki.fixture-block.put",
        });
        expect(prepared.kind).toBe("ok");
        if (prepared.kind !== "ok") return;

        const published = await surface.publish(prepared.prepared, {
          operationId: `op-${intentKey}`,
          commandIdentity: "fixture-wiki.fixture-block.put",
          signal: new AbortController().signal,
          resume: null,
          checkpoint: () => Promise.resolve(),
        });

        expect(published.kind).toBe("unconfirmed");
        expect(readFileSync(victimPath, "utf8")).toEqual(victimOriginal);
      } finally {
        rmSync(wikiRoot, { recursive: true, force: true });
      }
    });
  }
});
