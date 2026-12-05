import { expect, test } from "bun:test";
import {
  closeSync,
  constants,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import {
  applyMovesOnDisk,
  applyTextUpdatesOnDisk,
  writeBytesInWiki,
} from "../src/shared/markdown-files.ts";
import { writeRootedBytesStaged } from "../src/shared/wiki-write.ts";
import type { WikiWriteSeam } from "../src/shared/wiki-write.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import { noteWithSection } from "./support/obsidian-note-surface.ts";
import { testFolder } from "./support/test-folder.ts";

type SyncEvent =
  | { readonly kind: "fsyncFile" }
  | { readonly kind: "checkpoint" }
  | { readonly kind: "rename" }
  | { readonly kind: "fsyncFolder"; readonly folderPath: string };

function recordingFileSeam(): {
  readonly events: SyncEvent[];
  readonly fileSeam: WikiWriteSeam;
  readonly recordCheckpoint: () => void;
} {
  const events: SyncEvent[] = [];
  const fileSeam: WikiWriteSeam = {
    fsyncFile(fd: number) {
      events.push({ kind: "fsyncFile" });
      fsyncSync(fd);
    },
    rename(fromPath: string, toPath: string) {
      events.push({ kind: "rename" });
      renameSync(fromPath, toPath);
    },
    fsyncFolder(folderPath: string) {
      events.push({ kind: "fsyncFolder", folderPath });
      const fd = openSync(
        folderPath,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    },
  };
  return {
    events,
    fileSeam,
    recordCheckpoint() {
      events.push({ kind: "checkpoint" });
    },
  };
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

function withWikiRoot(
  run: (wikiRoot: string) => void | Promise<void>,
): Promise<void> {
  const wikiRoot = testFolder("wcore-207b-order-");
  mkdirSync(join(wikiRoot, "wiki", "people"), { recursive: true });
  return Promise.resolve(run(wikiRoot)).finally(() => {
    rmSync(wikiRoot, { recursive: true, force: true });
  });
}

test("obsidian note publish fsyncs temporary file and its folder before checkpoint, then renames and fsyncs target folder", async () => {
  const notePath = "wiki/people/ada-example.md";
  const wikiRoot = ingestionWiki({
    notes: {
      [notePath]: noteWithSection("person_ada_example", "Relationship", ""),
    },
  });
  try {
    const peopleFolder = realpathSync.native(join(wikiRoot, "wiki", "people"));
    const recorded = recordingFileSeam();
    const surface = createObsidianNoteSurface(
      { wikiRoot, families: ["person"] },
      { fileSeam: recorded.fileSeam },
    );
    const read = await surface.read("person_ada_example", "Relationship");
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;

    const prepared = surface.prepare({
      base: read.note,
      edit: [
        {
          kind: "put",
          block: {
            key: "Brief",
            plain: "### Brief\n\n- Durable write",
            appearance: { kind: "command", writtenOn: "2026-12-05" },
          },
        },
      ],
      headerFields: [],
      privacy: "normal",
      intentKey: "sync-order",
      commandIdentity: "fixture-wiki.fixture-block.put",
    });
    expect(prepared.kind).toBe("ok");
    if (prepared.kind !== "ok") return;
    const preflight = await surface.preflight(prepared.prepared);
    expect(preflight.kind).toBe("ok");

    const published = await surface.publish(prepared.prepared, {
      operationId: "op-sync-order",
      commandIdentity: "fixture-wiki.fixture-block.put",
      signal: new AbortController().signal,
      resume: null,
      checkpoint: () => {
        recorded.recordCheckpoint();
        return Promise.resolve();
      },
    });

    expect(published.kind).toBe("written");
    expect(recorded.events).toEqual([
      { kind: "fsyncFile" },
      { kind: "fsyncFolder", folderPath: peopleFolder },
      { kind: "checkpoint" },
      { kind: "rename" },
      { kind: "fsyncFolder", folderPath: peopleFolder },
    ]);
    expect(readFileSync(join(wikiRoot, notePath), "utf8")).toContain(
      "- Durable write",
    );
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
  }
});

test("writeRootedBytesStaged fsyncs temp folder before checkpoint and target folder after rename", async () => {
  await withWikiRoot(async (wikiRoot) => {
    mkdirSync(join(wikiRoot, "wiki", "staging"), { recursive: true });
    writeFileTree(wikiRoot, "wiki/people/note.md", "# Before\n");
    const stagingFolder = realpathSync.native(
      join(wikiRoot, "wiki", "staging"),
    );
    const peopleFolder = realpathSync.native(join(wikiRoot, "wiki", "people"));
    const recorded = recordingFileSeam();

    const result = await writeRootedBytesStaged(
      wikiRoot,
      "wiki/people/note.md",
      Buffer.from("# After\n"),
      {
        tempRelativePath: "wiki/staging/.note.md.tmp",
        mode: 0o600,
        beforeRename: () => {
          recorded.recordCheckpoint();
          return Promise.resolve({ kind: "proceed" });
        },
        fileSeam: recorded.fileSeam,
      },
    );

    expect(result).toEqual({ kind: "written" });
    expect(recorded.events).toEqual([
      { kind: "fsyncFile" },
      { kind: "fsyncFolder", folderPath: stagingFolder },
      { kind: "checkpoint" },
      { kind: "rename" },
      { kind: "fsyncFolder", folderPath: peopleFolder },
    ]);
    expect(readFileSync(join(wikiRoot, "wiki/people/note.md"), "utf8")).toEqual(
      "# After\n",
    );
  });
});

test("writeBytesInWiki fsyncs temporary file before rename and folder after rename", async () => {
  await withWikiRoot((wikiRoot) => {
    const peopleFolder = realpathSync.native(join(wikiRoot, "wiki", "people"));
    const recorded = recordingFileSeam();
    writeBytesInWiki(
      wikiRoot,
      "wiki/people/note.md",
      Buffer.from("# Note\n"),
      recorded.fileSeam,
    );

    expect(recorded.events).toEqual([
      { kind: "fsyncFile" },
      { kind: "rename" },
      { kind: "fsyncFolder", folderPath: peopleFolder },
    ]);
    expect(readFileSync(join(wikiRoot, "wiki/people/note.md"), "utf8")).toEqual(
      "# Note\n",
    );
  });
});

test("applyTextUpdatesOnDisk fsyncs temporary file before rename and folder after rename", async () => {
  await withWikiRoot((wikiRoot) => {
    const peopleFolder = realpathSync.native(join(wikiRoot, "wiki", "people"));
    const recorded = recordingFileSeam();
    applyTextUpdatesOnDisk(
      wikiRoot,
      new Map([["wiki/people/updated.md", "# Updated\n"]]),
      recorded.fileSeam,
    );

    expect(recorded.events).toEqual([
      { kind: "fsyncFile" },
      { kind: "rename" },
      { kind: "fsyncFolder", folderPath: peopleFolder },
    ]);
    expect(
      readFileSync(join(wikiRoot, "wiki/people/updated.md"), "utf8"),
    ).toEqual("# Updated\n");
  });
});

test("applyMovesOnDisk fsyncs parent folder after renaming moved files", async () => {
  await withWikiRoot((wikiRoot) => {
    const peopleFolder = realpathSync.native(join(wikiRoot, "wiki", "people"));
    writeFileTree(wikiRoot, "wiki/people/from.md", "# Move me\n");
    const recorded = recordingFileSeam();
    applyMovesOnDisk(
      wikiRoot,
      [{ from: "wiki/people/from.md", to: "wiki/people/to.md" }],
      recorded.fileSeam,
    );

    expect(recorded.events).toEqual([
      { kind: "rename" },
      { kind: "rename" },
      { kind: "fsyncFolder", folderPath: peopleFolder },
    ]);
    expect(readFileSync(join(wikiRoot, "wiki/people/to.md"), "utf8")).toEqual(
      "# Move me\n",
    );
  });
});
