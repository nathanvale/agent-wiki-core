import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  readSync,
  renameSync,
  statSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";
import type { NoteSurface, SurfaceMount } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../../src/note-surface/obsidian.ts";
import type { ChapterReopenStoreSeam } from "../../src/relationship/chapter-apply/prepare.ts";
import { closeReopenRequest } from "../../src/shared/item-store/reopen-requests.ts";
import type { WikiWriteSeam } from "../../src/shared/wiki-write.ts";
import { forwardedSurface } from "../support/obsidian-note-surface.ts";
import { fixtureWiki } from "./consumer.ts";
import {
  clockFromEnv,
  fixtureRelationshipSettings,
} from "./relationship-settings.ts";

const crashAt = process.env["FIXTURE_CRASH_AT"];
const pauseAt = process.env["FIXTURE_PAUSE_AT"];
const pauseBeforeRename = pauseAt === "before-rename";
const pauseInTransaction = pauseAt === "in-transaction";
const pauseBeforeTransaction = pauseAt === "before-transaction";
const pauseAfterStoreWrite = pauseAt === "after-store-write";

function dieIf(point: string): void {
  if (crashAt === point) process.kill(process.pid, "SIGKILL");
}

function waitForReleaseLine(): void {
  writeSync(2, "paused before rename\n");
  const byte = Buffer.alloc(1);
  for (;;) {
    const read = readSync(0, byte, 0, 1, null);
    if (read === 0) {
      throw new Error(
        "Truncated stdin release line before rename: received EOF before newline. Repair: write a newline to stdin before closing it.",
      );
    }
    if (byte[0] === 0x0a) return;
  }
}

async function pauseAtBarrierUntilReleased(barrier: string): Promise<void> {
  await Bun.write(Bun.stderr, `${barrier}\n`);
  const reader = Bun.stdin.stream().getReader();
  const decoder = new TextDecoder();
  try {
    let buffered = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffered += decoder.decode(chunk.value, { stream: true });
      if (buffered.includes("\n")) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

const killedAtRename: WikiWriteSeam = {
  rename: () => {
    process.kill(process.pid, "SIGKILL");
  },
};

const killedAfterRename: WikiWriteSeam = {
  rename: (fromPath, toPath) => {
    renameSync(fromPath, toPath);
    process.kill(process.pid, "SIGKILL");
  },
};

const noteEditFileSeam: WikiWriteSeam | undefined =
  crashAt === "before-rename"
    ? killedAtRename
    : crashAt === "after-rename"
      ? killedAfterRename
      : pauseBeforeRename
        ? {
            rename: (fromPath, toPath) => {
              waitForReleaseLine();
              renameSync(fromPath, toPath);
            },
          }
        : undefined;

const weeklyLogApplyFileSeam =
  crashAt === "before-rename"
    ? killedAtRename
    : crashAt === "after-rename"
      ? killedAfterRename
      : undefined;

const chapterReopenStoreSeam: ChapterReopenStoreSeam | undefined =
  crashAt === "after-revision-publish"
    ? {
        closeReopenRequest: (input) => {
          if (input.mode?.kind === "revision") {
            process.kill(process.pid, "SIGKILL");
          }
          return closeReopenRequest(input);
        },
      }
    : undefined;

const noteSurfaceFileSeam: WikiWriteSeam =
  crashAt === "after-temp-file"
    ? killedAtRename
    : crashAt === "after-rename"
      ? killedAfterRename
      : crashAt === "before-checkpoint"
        ? {
            fsyncFolder: () => {
              process.kill(process.pid, "SIGKILL");
            },
          }
        : pauseBeforeRename
          ? {
              rename: (fromPath, toPath) => {
                waitForReleaseLine();
                renameSync(fromPath, toPath);
              },
            }
          : {};

function killedBeforeTempFile(real: NoteSurface): NoteSurface {
  return {
    ...forwardedSurface(real),
    publish: (prepared, run) => {
      if (prepared.changed) process.kill(process.pid, "SIGKILL");
      return real.publish(prepared, run);
    },
    savedNameFor: (prepared, operationId) =>
      real.savedNameFor?.(prepared, operationId) ?? null,
  };
}

function crashingNoteSurface(mount: SurfaceMount): NoteSurface {
  const real = createObsidianNoteSurface(mount, {
    fileSeam: noteSurfaceFileSeam,
  });
  return crashAt === "before-temp-file" ? killedBeforeTempFile(real) : real;
}

function spillPagesAndKill(storePath: string): never {
  mkdirSync(dirname(storePath), { recursive: true });
  const database = new Database(storePath, { create: true, readwrite: true });
  database.run("PRAGMA journal_mode = DELETE");
  database.run("PRAGMA cache_size = 10");
  database.run("PRAGMA cache_spill = 10");
  database.run("BEGIN IMMEDIATE");
  database.run(
    "CREATE TABLE spill (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)",
  );
  const insert = database.query("INSERT INTO spill (payload) VALUES (?)");
  const payload = "x".repeat(4000);
  for (let index = 0; index < 600; index += 1) {
    insert.run(payload);
  }
  const size = statSync(storePath, { throwIfNoEntry: false })?.size ?? 0;
  if (size === 0 || !existsSync(`${storePath}-journal`)) {
    throw new Error(
      `Expected non-empty store and hot journal before commit, got size=${String(size)}.`,
    );
  }
  process.kill(process.pid, "SIGKILL");
  throw new Error("unreachable");
}

function ownField(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined;
}

function itemStorePath(entry: unknown): string | null {
  if (ownField(entry, "resource") !== "item-store") return null;
  const path = ownField(entry, "path");
  return typeof path === "string" ? path : null;
}

function storePathFromDeclaration(declaration: unknown): string | null {
  const resources = ownField(ownField(declaration, "scope"), "resources");
  if (!Array.isArray(resources)) return null;
  const entries: readonly unknown[] = resources;
  return entries.map(itemStorePath).find((path) => path !== null) ?? null;
}

function parseStateOnlyEnv(
  raw: string | undefined,
): { readonly stateOnly: true } | { readonly ingestion: true } {
  if (raw === undefined) return { ingestion: true };
  if (raw === "on") return { stateOnly: true };
  throw new Error(
    `Invalid FIXTURE_WIKI_STATE_ONLY value ${JSON.stringify(raw)}. Repair: set FIXTURE_WIKI_STATE_ONLY=on or unset it.`,
  );
}

if (import.meta.main) {
  const calendarTimeZone = process.env["FIXTURE_WIKI_TIME_ZONE"];
  const familyClock = clockFromEnv("FIXTURE_WIKI_FAMILY_CLOCK");
  const ingestionClock = clockFromEnv("FIXTURE_WIKI_INGESTION_CLOCK");
  const modeOption = parseStateOnlyEnv(process.env["FIXTURE_WIKI_STATE_ONLY"]);

  await fixtureWiki({
    environment: process.env,
    ...(calendarTimeZone !== undefined && calendarTimeZone !== ""
      ? { calendar: { timeZone: calendarTimeZone } }
      : {}),
    ...(familyClock === undefined ? {} : { familyClock }),
    ...modeOption,
    ...(ingestionClock === undefined ? {} : { ingestionClock }),
    ...(process.env["FIXTURE_WIKI_RELATIONSHIP"] === "on"
      ? { relationship: fixtureRelationshipSettings() }
      : {}),
    noteSurface: crashingNoteSurface,
    ...(noteEditFileSeam === undefined ? {} : { noteEditFileSeam }),
    ...(weeklyLogApplyFileSeam === undefined ? {} : { weeklyLogApplyFileSeam }),
    ...(chapterReopenStoreSeam === undefined ? {} : { chapterReopenStoreSeam }),
    stateHandle: (state) => ({
      descriptor: state.descriptor,
      report: state.report,
      history: state.history,
      transaction: async (context, declaration, work) => {
        const storePath = storePathFromDeclaration(declaration);
        if (pauseBeforeTransaction) {
          await pauseAtBarrierUntilReleased("paused before transaction");
        }
        const outcome = await state.transaction(
          context,
          declaration,
          async (transaction, published) => {
            if (pauseInTransaction) {
              await pauseAtBarrierUntilReleased("paused in transaction");
            }
            await work(
              {
                ...transaction,
                record: async (effect, operation, readBack) => {
                  dieIf("case-open-nothing-saved");
                  const result = await transaction.record(
                    effect,
                    async (recorded) => {
                      if (
                        crashAt === "pages-written-before-commit" &&
                        storePath !== null
                      ) {
                        spillPagesAndKill(storePath);
                      }
                      const written = await operation(recorded);
                      if (pauseAfterStoreWrite) {
                        await pauseAtBarrierUntilReleased(
                          "paused after store write",
                        );
                      }
                      dieIf("saved-not-confirmed");
                      return written;
                    },
                    readBack,
                  );
                  dieIf("read-back-done-case-not-settled");
                  return result;
                },
              },
              published,
            );
          },
        );
        dieIf("confirmed-reply-on-its-way");
        return outcome;
      },
    }),
  }).process(process.argv.slice(2));
}
