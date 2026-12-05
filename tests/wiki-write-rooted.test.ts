import { expect, test } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { installFindings } from "../src/consumer-guard/index.ts";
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

function seedConsumerWiki(wikiRoot: string): void {
  const commit = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  writeFileTree(
    wikiRoot,
    "package.json",
    JSON.stringify({
      name: "example-wiki",
      private: true,
      dependencies: {
        "agent-wiki-core": `github:example/agent-wiki-core#${commit}`,
      },
    }),
  );
  writeFileTree(
    wikiRoot,
    "bun.lock",
    JSON.stringify({
      lockfileVersion: 3,
      workspaces: {
        "": {
          dependencies: {
            "agent-wiki-core": `github:example/agent-wiki-core#${commit}`,
          },
        },
      },
      packages: {
        "agent-wiki-core": [
          `agent-wiki-core@github:example/agent-wiki-core#${commit.slice(0, 7)}`,
          {},
          `example-agent-wiki-core-${commit.slice(0, 7)}`,
          "sha512-example",
        ],
      },
    }),
  );
  writeFileTree(
    wikiRoot,
    "node_modules/agent-wiki-core/.bun-tag",
    `example-agent-wiki-core-${commit.slice(0, 7)}\n`,
  );
  writeFileTree(
    wikiRoot,
    "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
    "# Wiki skill\n",
  );
  writeFileTree(
    wikiRoot,
    "node_modules/agent-wiki-core/skills/wiki/pointer/SKILL.md",
    "# Pointer\n",
  );
  writeFileTree(wikiRoot, ".agents/skills/wiki/SKILL.md", "# Pointer\n");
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

type WriterKind =
  | "writeBytesInWiki"
  | "applyTextUpdatesOnDisk"
  | "applyMovesOnDisk"
  | "removeInWiki";

type LinkPlacement = "temporary" | "target" | "folder";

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
    await withSandbox(({ wikiRoot, outDir, victimPath }) => {
      if (entry.writer === "writeBytesInWiki") {
        if (entry.placement === "temporary") {
          symlinkSync(victimPath, join(wikiRoot, "wiki", "a.md.note-name-tmp"));
        } else if (entry.placement === "target") {
          symlinkSync(victimPath, join(wikiRoot, "wiki", "a.md"));
        } else {
          symlinkSync(outDir, join(wikiRoot, "wiki", "linked"));
        }
        const target =
          entry.placement === "folder" ? "wiki/linked/victim.txt" : "wiki/a.md";
        const message = captureErrorMessage(() => {
          writeBytesInWiki(wikiRoot, target, Buffer.from("overwritten\n"));
        });
        expectRefusalWithRepair(message);
      } else if (entry.writer === "applyTextUpdatesOnDisk") {
        if (entry.placement === "temporary") {
          symlinkSync(victimPath, join(wikiRoot, "wiki", "a.md.note-name-tmp"));
        } else if (entry.placement === "target") {
          symlinkSync(victimPath, join(wikiRoot, "wiki", "a.md"));
        } else {
          symlinkSync(outDir, join(wikiRoot, "wiki", "linked"));
        }
        const target =
          entry.placement === "folder" ? "wiki/linked/victim.txt" : "wiki/a.md";
        const message = captureErrorMessage(() => {
          applyTextUpdatesOnDisk(
            wikiRoot,
            new Map([[target, "overwritten\n"]]),
          );
        });
        expectRefusalWithRepair(message);
      } else if (entry.writer === "applyMovesOnDisk") {
        writeFileTree(wikiRoot, "wiki/from.md", "# From\n");
        if (entry.placement === "temporary") {
          const stage = stagePathForMove("wiki/from.md", "wiki/to.md");
          symlinkSync(victimPath, join(wikiRoot, stage));
        } else if (entry.placement === "target") {
          symlinkSync(victimPath, join(wikiRoot, "wiki", "to.md"));
        } else {
          symlinkSync(outDir, join(wikiRoot, "wiki", "linked"));
        }
        const toPath =
          entry.placement === "folder"
            ? "wiki/linked/victim.txt"
            : "wiki/to.md";
        const message = captureErrorMessage(() => {
          applyMovesOnDisk(wikiRoot, [{ from: "wiki/from.md", to: toPath }]);
        });
        expectRefusalWithRepair(message);
        expect(readFileSync(join(wikiRoot, "wiki/from.md"), "utf8")).toEqual(
          "# From\n",
        );
      } else {
        if (entry.placement === "target") {
          symlinkSync(victimPath, join(wikiRoot, "wiki", "a.md"));
        } else {
          symlinkSync(outDir, join(wikiRoot, "wiki", "linked"));
        }
        const target =
          entry.placement === "folder" ? "wiki/linked/victim.txt" : "wiki/a.md";
        const message = captureErrorMessage(() => {
          removeInWiki(wikiRoot, target);
        });
        expectRefusalWithRepair(message);
      }

      expect(readFileSync(victimPath, "utf8")).toEqual(victimOriginal);
    });
  });
}

test("writeNoteFileAtomic refuses planted symlink at temporary, target, and folder path", async () => {
  for (const placement of ["temporary", "target", "folder"] as const) {
    await withSandbox(async ({ wikiRoot, outDir, victimPath }) => {
      const relativePath = "wiki/people/ada-example.md";
      const baseBytes = Buffer.from("# Base\n", "utf8");
      const nextBytes = Buffer.from("# Next\n", "utf8");
      writeFileTree(wikiRoot, relativePath, "# Base\n");

      if (placement === "temporary") {
        symlinkSync(
          victimPath,
          join(wikiRoot, "wiki", "people", ".ada-example.md.op-temp.tmp"),
        );
      } else if (placement === "target") {
        rmSync(join(wikiRoot, relativePath));
        symlinkSync(victimPath, join(wikiRoot, relativePath));
      } else {
        rmSync(join(wikiRoot, "wiki", "people"), {
          recursive: true,
          force: true,
        });
        symlinkSync(outDir, join(wikiRoot, "wiki", "people"));
      }

      const result = await writeNoteFileAtomic(
        wikiRoot,
        relativePath,
        baseBytes,
        nextBytes,
        {
          operationId: "op-temp",
          checkpoint: () => Promise.resolve(),
        },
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
        const edit = [
          {
            kind: "put" as const,
            block: {
              key: "Brief",
              plain: "### Brief\n\n- Point one",
              appearance: { kind: "command" as const, writtenOn: "2026-12-05" },
            },
          },
        ];

        if (placement === "temporary") {
          symlinkSync(
            victimPath,
            join(
              wikiRoot,
              "wiki",
              "people",
              `.ada-example.md.op-${intentKey}.tmp`,
            ),
          );
        } else if (placement === "target") {
          rmSync(join(wikiRoot, relativePath));
          symlinkSync(victimPath, join(wikiRoot, relativePath));
        } else {
          rmSync(join(wikiRoot, "wiki", "people"), {
            recursive: true,
            force: true,
          });
          symlinkSync(outDir, join(wikiRoot, "wiki", "people"));
        }

        const prepared = surface.prepare({
          base: read.note,
          edit,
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
        if (published.kind === "unconfirmed") {
          expect(published.repair.length).toBeGreaterThan(0);
        }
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

test("consumer guard refuses planted symbolic links at file and folder paths", async () => {
  await withSandbox(({ wikiRoot, outDir, victimPath }) => {
    seedConsumerWiki(wikiRoot);
    expect(installFindings(wikiRoot)).toEqual([]);

    rmSync(join(wikiRoot, ".agents"), { recursive: true, force: true });
    mkdirSync(join(outDir, "skills", "wiki"), { recursive: true });
    writeFileSync(join(outDir, "skills", "wiki", "SKILL.md"), "# Pointer\n");
    symlinkSync(outDir, join(wikiRoot, ".agents"));

    expectRefusalWithRepair(
      captureErrorMessage(() => {
        installFindings(wikiRoot);
      }),
    );

    rmSync(join(wikiRoot, ".agents"));
    writeFileTree(wikiRoot, ".agents/skills/wiki/SKILL.md", "# Pointer\n");
    rmSync(join(wikiRoot, "package.json"));
    symlinkSync(victimPath, join(wikiRoot, "package.json"));

    expectRefusalWithRepair(
      captureErrorMessage(() => {
        installFindings(wikiRoot);
      }),
    );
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
