import { describe, expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type {
  NoteSurface,
  RecordListEntry,
} from "../src/note-surface/rules.ts";
import { pushCalendarItems } from "./support/brief-refresh.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  rhythmCli,
  rhythmPersonPath,
  rhythmStatusEnvelope,
  rhythmWiki,
} from "./support/rhythm-status.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const people = [
  { recordId: "person_ada", name: "Ada Mercer" },
  { recordId: "person_bea", name: "Bea Quill" },
];

function lockedAfterListing(notePaths: readonly string[]) {
  const lock = { armed: false };
  const noteSurface = (
    args: Parameters<typeof obsidianNoteSurface>[0],
  ): NoteSurface => {
    const inner = obsidianNoteSurface(args);
    return {
      ...inner,
      list: async function* (options) {
        const entries: RecordListEntry[] = [];
        for await (const entry of inner.list(options)) entries.push(entry);
        if (lock.armed) {
          for (const path of notePaths) chmodSync(path, 0o000);
        }
        yield* entries;
      },
    };
  };
  const unlock = () => {
    for (const path of notePaths) chmodSync(path, 0o644);
  };
  return { lock, noteSurface, unlock };
}

describe("rhythm status reads each note file once", () => {
  test(
    "note files made unreadable as soon as the first listing has read them change nothing in the run, and family check alone then refuses",
    async () => {
      const stateHome = newStateHome();
      const wiki = rhythmWiki(people);
      const notePaths = people.map((person) =>
        rhythmPersonPath(wiki, person.name),
      );
      const { lock, noteSurface, unlock } = lockedAfterListing(notePaths);
      const cli = rhythmCli(stateHome, { noteSurface });
      await pushCalendarItems(cli, wiki, [
        {
          id: "met-ada",
          record: "person_ada",
          occurred: "2026-05-12T10:00:00Z",
        },
      ]);
      const open = await rhythmStatusEnvelope(cli, wiki);
      try {
        lock.armed = true;
        const locked = await rhythmStatusEnvelope(cli, wiki);
        expect(locked.result.data).toEqual(open.result.data);
        const checked = await cli.inProcess([
          "family",
          "check",
          "--wiki",
          wiki,
        ]);
        if (checked.kind !== "envelope") {
          throw new Error("Expected an envelope from family check.");
        }
        expect(
          checked.exitCode,
          `family check on unreadable notes: ${checked.envelope.message}`,
        ).not.toBe(0);
      } finally {
        lock.armed = false;
        unlock();
      }
    },
    testTimeoutForCommands(4),
  );
});
