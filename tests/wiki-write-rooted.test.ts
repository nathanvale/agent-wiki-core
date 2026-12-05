import { expect, test } from "bun:test";
import {
  fsyncSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { writeNoteFileAtomic } from "../src/note-surface/obsidian-file.ts";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import {
  applyMovesOnDisk,
  applyTextUpdatesOnDisk,
  removeInWiki,
  verifyMovesOnDisk,
  verifyTextUpdatesOnDisk,
  writeBytesInWiki,
} from "../src/shared/markdown-files.ts";
import { stagePathForMove } from "../src/shared/note-hashes.ts";
import { ingestionWiki } from "./support/ingestion-wiki.ts";
import {
  noteWithSection,
  publishEdit,
} from "./support/obsidian-note-surface.ts";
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
  const base = testFolder("wcore-207b-rooted-");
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

function captureErrorMessage(action: () => void): string | null {
  try {
    action();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function expectRefusalWithRepair(message: string | null): void {
  expect(message).not.toBeNull();
  expect(message ?? "").toContain("Repair:");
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

type WriterKind =
  | "writeBytesInWiki"
  | "applyTextUpdatesOnDisk"
  | "applyMovesOnDisk"
  | "removeInWiki";

type LinkPlacement = "temporary" | "target" | "folder";

function plantMoveAndInvoke(
  sandbox: Sandbox,
  placement: LinkPlacement,
): string | null {
  const { wikiRoot, outDir, victimPath } = sandbox;
  writeFileTree(wikiRoot, "wiki/from.md", "# From\n");
  const linkTargets: Record<LinkPlacement, string> = {
    temporary: join(wikiRoot, stagePathForMove("wiki/from.md", "wiki/to.md")),
    target: join(wikiRoot, "wiki", "to.md"),
    folder: join(wikiRoot, "wiki", "linked"),
  };
  symlinkSync(
    placement === "folder" ? outDir : victimPath,
    linkTargets[placement],
  );
  const toPath =
    placement === "folder" ? "wiki/linked/victim.txt" : "wiki/to.md";
  const message = captureErrorMessage(() => {
    applyMovesOnDisk(wikiRoot, [{ from: "wiki/from.md", to: toPath }]);
  });
  expect(readFileSync(join(wikiRoot, "wiki/from.md"), "utf8")).toEqual(
    "# From\n",
  );
  return message;
}

function plantAndInvokeWriter(
  sandbox: Sandbox,
  writer: WriterKind,
  placement: LinkPlacement,
): string | null {
  if (writer === "applyMovesOnDisk") {
    return plantMoveAndInvoke(sandbox, placement);
  }
  const { wikiRoot, outDir, victimPath } = sandbox;
  const linkPaths: Record<LinkPlacement, string> = {
    temporary: join(wikiRoot, "wiki", "a.md.note-name-tmp"),
    target: join(wikiRoot, "wiki", "a.md"),
    folder: join(wikiRoot, "wiki", "linked"),
  };
  symlinkSync(
    placement === "folder" ? outDir : victimPath,
    linkPaths[placement],
  );
  const target =
    placement === "folder" ? "wiki/linked/victim.txt" : "wiki/a.md";
  const runners: Record<Exclude<WriterKind, "applyMovesOnDisk">, () => void> = {
    writeBytesInWiki: () =>
      writeBytesInWiki(wikiRoot, target, Buffer.from("overwritten\n")),
    applyTextUpdatesOnDisk: () =>
      applyTextUpdatesOnDisk(wikiRoot, new Map([[target, "overwritten\n"]])),
    removeInWiki: () => removeInWiki(wikiRoot, target),
  };
  return captureErrorMessage(runners[writer]);
}

test("issue 208 reproduction refuses planted temp symlink and leaves outside victim unchanged", async () => {
  await withSandbox(({ wikiRoot, victimPath }) => {
    symlinkSync(victimPath, join(wikiRoot, "wiki", "a.md.note-name-tmp"));

    const errorMessage = captureErrorMessage(() => {
      applyTextUpdatesOnDisk(wikiRoot, new Map([["wiki/a.md", "# A\n"]]));
    });

    expectRefusalWithRepair(errorMessage);
    expect(readFileSync(victimPath, "utf8")).toEqual(victimOriginal);
    expect(
      lstatSync(join(wikiRoot, "wiki", "a.md"), { throwIfNoEntry: false }),
    ).toBeUndefined();
  });
});

const writerMatrix: readonly {
  readonly writer: WriterKind;
  readonly placement: LinkPlacement;
}[] = [
  { writer: "writeBytesInWiki", placement: "temporary" },
  { writer: "writeBytesInWiki", placement: "target" },
  { writer: "writeBytesInWiki", placement: "folder" },
  { writer: "applyTextUpdatesOnDisk", placement: "temporary" },
  { writer: "applyTextUpdatesOnDisk", placement: "target" },
  { writer: "applyTextUpdatesOnDisk", placement: "folder" },
  { writer: "applyMovesOnDisk", placement: "temporary" },
  { writer: "applyMovesOnDisk", placement: "target" },
  { writer: "applyMovesOnDisk", placement: "folder" },
  { writer: "removeInWiki", placement: "target" },
  { writer: "removeInWiki", placement: "folder" },
];

for (const entry of writerMatrix) {
  test(`${entry.writer} refuses planted symlink at ${entry.placement} path with cause and repair`, async () => {
    await withSandbox((sandbox) => {
      const message = plantAndInvokeWriter(
        sandbox,
        entry.writer,
        entry.placement,
      );
      expectRefusalWithRepair(message);
      expect(readFileSync(sandbox.victimPath, "utf8")).toEqual(victimOriginal);
    });
  });
}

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

test("writers refuse parent-step escape paths with cause and repair", async () => {
  await withSandbox(({ wikiRoot, victimPath }) => {
    expectRefusalWithRepair(
      captureErrorMessage(() => {
        writeBytesInWiki(wikiRoot, "../out/victim.txt", Buffer.from("nope\n"));
      }),
    );
    expectRefusalWithRepair(
      captureErrorMessage(() => {
        applyTextUpdatesOnDisk(
          wikiRoot,
          new Map([["../out/victim.txt", "nope\n"]]),
        );
      }),
    );
    expectRefusalWithRepair(
      captureErrorMessage(() => {
        removeInWiki(wikiRoot, "../out/victim.txt");
      }),
    );
    expect(readFileSync(victimPath, "utf8")).toEqual(victimOriginal);
  });
});

test("verify helpers return false when target is replaced by a symbolic link", async () => {
  await withSandbox(({ wikiRoot, victimPath }) => {
    symlinkSync(victimPath, join(wikiRoot, "wiki", "linked.md"));
    expect(
      verifyTextUpdatesOnDisk(
        wikiRoot,
        new Map([["wiki/linked.md", victimOriginal]]),
      ),
    ).toEqual(false);
    expect(
      verifyMovesOnDisk(wikiRoot, [
        {
          from: "wiki/old.md",
          to: "wiki/linked.md",
          bytes: Buffer.from(victimOriginal),
        },
      ]),
    ).toEqual(false);
  });
});

test("positive control allows real writes, moves, removals, and obsidian publish under a symlinked wiki root", async () => {
  await withSandbox(async ({ base, wikiRoot }) => {
    const linkedRoot = join(base, "linked-root");
    symlinkSync(wikiRoot, linkedRoot);

    writeBytesInWiki(linkedRoot, "wiki/notes/one.md", Buffer.from("# One\n"));
    applyTextUpdatesOnDisk(
      linkedRoot,
      new Map([["wiki/notes/two.md", "# Two\n"]]),
    );
    const snapshots = applyMovesOnDisk(linkedRoot, [
      { from: "wiki/notes/one.md", to: "wiki/notes/moved.md" },
    ]);
    expect(verifyMovesOnDisk(linkedRoot, snapshots)).toEqual(true);
    expect(
      verifyTextUpdatesOnDisk(
        linkedRoot,
        new Map([["wiki/notes/two.md", "# Two\n"]]),
      ),
    ).toEqual(true);
    expect(readFileSync(join(wikiRoot, "wiki/notes/moved.md"), "utf8")).toEqual(
      "# One\n",
    );
    removeInWiki(linkedRoot, "wiki/notes/two.md");
    expect(
      lstatSync(join(wikiRoot, "wiki/notes/two.md"), { throwIfNoEntry: false }),
    ).toBeUndefined();

    const obsidian = createObsidianFixture();
    const linkedObsidianRoot = join(base, "linked-obsidian-root");
    symlinkSync(obsidian.wikiRoot, linkedObsidianRoot);
    try {
      const surface = createObsidianNoteSurface({
        wikiRoot: linkedObsidianRoot,
        families: ["person"],
      });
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
              plain: "### Brief\n\n- Saved under linked root",
              appearance: { kind: "command", writtenOn: "2026-12-05" },
            },
          },
        ],
        "linked-root-ok",
      );
      expect(published.kind).toBe("written");
    } finally {
      rmSync(obsidian.wikiRoot, { recursive: true, force: true });
    }
  });
});

function swapPeopleFolderForLink(wikiRoot: string, outDir: string): void {
  const peopleDir = join(wikiRoot, "wiki", "people");
  rmSync(peopleDir, { recursive: true, force: true });
  symlinkSync(outDir, peopleDir);
}

test("writeBytesInWiki refuses and preserves outside temporary file when parent folder is swapped for a link during fsyncFile", async () => {
  await withSandbox(({ wikiRoot, outDir }) => {
    const outsideTemp = join(outDir, "note.md.note-name-tmp");
    writeFileSync(outsideTemp, victimOriginal);
    const message = captureErrorMessage(() => {
      writeBytesInWiki(
        wikiRoot,
        "wiki/people/note.md",
        Buffer.from("# Note\n"),
        {
          fsyncFile(fd) {
            fsyncSync(fd);
            swapPeopleFolderForLink(wikiRoot, outDir);
          },
        },
      );
    });
    expectRefusalWithRepair(message);
    expect(readFileSync(outsideTemp, "utf8")).toEqual(victimOriginal);
  });
});

test("create temporary file cleanup preserves outside file when fsyncFile throws after parent folder swap", async () => {
  await withSandbox(({ wikiRoot, outDir }) => {
    const outsideTemp = join(outDir, "note.md.note-name-tmp");
    writeFileSync(outsideTemp, victimOriginal);
    const message = captureErrorMessage(() => {
      writeBytesInWiki(
        wikiRoot,
        "wiki/people/note.md",
        Buffer.from("# Note\n"),
        {
          fsyncFile() {
            swapPeopleFolderForLink(wikiRoot, outDir);
            throw new Error("fsync failed");
          },
        },
      );
    });
    expect(message).toEqual("fsync failed");
    expect(readFileSync(outsideTemp, "utf8")).toEqual(victimOriginal);
  });
});

test("applyMovesOnDisk cleanup preserves outside temporary files when parent folder is swapped for a link during rename", async () => {
  await withSandbox(({ wikiRoot, outDir }) => {
    writeFileTree(wikiRoot, "wiki/people/from.md", "# From\n");
    const outsideToTemp = join(outDir, "to.md.note-name-tmp");
    const outsideFromTemp = join(outDir, "from.md.note-name-tmp");
    writeFileSync(outsideToTemp, victimOriginal);
    writeFileSync(outsideFromTemp, victimOriginal);
    let renameCount = 0;
    captureErrorMessage(() => {
      applyMovesOnDisk(
        wikiRoot,
        [{ from: "wiki/people/from.md", to: "wiki/people/to.md" }],
        {
          rename(fromPath, toPath) {
            renameSync(fromPath, toPath);
            renameCount += 1;
            if (renameCount === 2) swapPeopleFolderForLink(wikiRoot, outDir);
          },
        },
      );
    });
    expect(readFileSync(outsideToTemp, "utf8")).toEqual(victimOriginal);
    expect(readFileSync(outsideFromTemp, "utf8")).toEqual(victimOriginal);
  });
});
