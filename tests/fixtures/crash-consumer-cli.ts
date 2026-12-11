import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { createObsidianNoteSurface } from "../../src/note-surface/obsidian.ts";
import type { ObsidianWriteStage } from "../../src/note-surface/obsidian.ts";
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

async function pauseUntilReleased(): Promise<void> {
  process.stderr.write("paused before rename\n");
  const reader = Bun.stdin.stream().getReader();
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done || new TextDecoder().decode(chunk.value).includes("\n"))
      break;
  }
  reader.releaseLock();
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

const weeklyLogApplyFileSeam =
  crashAt === "before-rename"
    ? {
        rename: () => {
          process.kill(process.pid, "SIGKILL");
        },
      }
    : crashAt === "after-rename"
      ? {
          rename: (fromPath: string, toPath: string) => {
            renameSync(fromPath, toPath);
            process.kill(process.pid, "SIGKILL");
          },
        }
      : undefined;

const killingHooks = {
  shouldFailAt: (stage: ObsidianWriteStage) => {
    dieIf(stage);
    return false;
  },
  ...(pauseBeforeRename ? { beforeRename: pauseUntilReleased } : {}),
  ...(crashAt === "before-checkpoint"
    ? {
        fileSeam: {
          fsyncFolder: () => {
            process.kill(process.pid, "SIGKILL");
          },
        },
      }
    : {}),
};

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

if (import.meta.main) {
  const calendarTimeZone = process.env["FIXTURE_WIKI_TIME_ZONE"];
  const familyClock = clockFromEnv("FIXTURE_WIKI_FAMILY_CLOCK");
  const ingestionClock = clockFromEnv("FIXTURE_WIKI_INGESTION_CLOCK");

  await fixtureWiki({
    environment: process.env,
    ...(calendarTimeZone !== undefined && calendarTimeZone !== ""
      ? { calendar: { timeZone: calendarTimeZone } }
      : {}),
    ...(familyClock === undefined ? {} : { familyClock }),
    ingestion: true,
    ...(ingestionClock === undefined ? {} : { ingestionClock }),
    ...(process.env["FIXTURE_WIKI_RELATIONSHIP"] === "on"
      ? { relationship: fixtureRelationshipSettings() }
      : {}),
    noteSurface: (mount) => createObsidianNoteSurface(mount, killingHooks),
    ...(weeklyLogApplyFileSeam === undefined ? {} : { weeklyLogApplyFileSeam }),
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
