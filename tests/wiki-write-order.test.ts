import { expect, test } from "bun:test";
import {
  closeSync,
  constants,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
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
import type { WikiWriteSeam } from "../src/shared/wiki-write.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import {
  noteWithSection,
  publishEdit,
} from "./support/obsidian-note-surface.ts";
import { testFolder } from "./support/test-folder.ts";

type SyncEvent = "fsyncFile" | "rename" | "fsyncFolder";

function recordingFileSeam(): {
  readonly events: SyncEvent[];
  readonly fileSeam: WikiWriteSeam;
} {
  const events: SyncEvent[] = [];
  const fileSeam: WikiWriteSeam = {
    fsyncFile(fd: number) {
      events.push("fsyncFile");
      fsyncSync(fd);
    },
    rename(fromPath: string, toPath: string) {
      events.push("rename");
      renameSync(fromPath, toPath);
    },
    fsyncFolder(folderPath: string) {
      events.push("fsyncFolder");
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
  return { events, fileSeam };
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

test("obsidian note publish fsyncs temporary file before rename and folder after rename", async () => {
  const notePath = "wiki/people/ada-example.md";
  const wikiRoot = ingestionWiki({
    notes: {
      [notePath]: noteWithSection("person_ada_example", "Relationship", ""),
    },
  });
  try {
    const recorded = recordingFileSeam();
    const surface = createObsidianNoteSurface(
      { wikiRoot, families: ["person"] },
      { fileSeam: recorded.fileSeam },
    );
    const read = await surface.read("person_ada_example", "Relationship");
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;

    const { published } = await publishEdit(
      surface,
      read.note,
      [
        {
          kind: "put",
          block: {
            key: "Brief",
            plain: "### Brief\n\n- Durable write",
            appearance: { kind: "command", writtenOn: "2026-12-05" },
          },
        },
      ],
      "sync-order",
    );

    expect(published.kind).toBe("written");
    expect(recorded.events).toEqual(["fsyncFile", "rename", "fsyncFolder"]);
    expect(readFileSync(join(wikiRoot, notePath), "utf8")).toContain(
      "- Durable write",
    );
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
  }
});

test("writeBytesInWiki fsyncs temporary file before rename and folder after rename", async () => {
  await withWikiRoot((wikiRoot) => {
    const recorded = recordingFileSeam();
    writeBytesInWiki(
      wikiRoot,
      "wiki/people/note.md",
      Buffer.from("# Note\n"),
      recorded.fileSeam,
    );

    expect(recorded.events).toEqual(["fsyncFile", "rename", "fsyncFolder"]);
    expect(readFileSync(join(wikiRoot, "wiki/people/note.md"), "utf8")).toEqual(
      "# Note\n",
    );
  });
});

test("applyTextUpdatesOnDisk fsyncs temporary file before rename and folder after rename", async () => {
  await withWikiRoot((wikiRoot) => {
    const recorded = recordingFileSeam();
    applyTextUpdatesOnDisk(
      wikiRoot,
      new Map([["wiki/people/updated.md", "# Updated\n"]]),
      recorded.fileSeam,
    );

    expect(recorded.events).toEqual(["fsyncFile", "rename", "fsyncFolder"]);
    expect(
      readFileSync(join(wikiRoot, "wiki/people/updated.md"), "utf8"),
    ).toEqual("# Updated\n");
  });
});

test("applyMovesOnDisk fsyncs parent folder after renaming moved files", async () => {
  await withWikiRoot((wikiRoot) => {
    writeFileTree(wikiRoot, "wiki/people/from.md", "# Move me\n");
    const recorded = recordingFileSeam();
    applyMovesOnDisk(
      wikiRoot,
      [{ from: "wiki/people/from.md", to: "wiki/people/to.md" }],
      recorded.fileSeam,
    );

    expect(recorded.events).toEqual(["rename", "rename", "fsyncFolder"]);
    expect(readFileSync(join(wikiRoot, "wiki/people/to.md"), "utf8")).toEqual(
      "# Move me\n",
    );
  });
});
