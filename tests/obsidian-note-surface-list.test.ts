import { describe, expect, test } from "bun:test";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { filedRecords } from "../src/shared/record-resolution.ts";
import { writeSecondPerson } from "./support/brief-refresh.ts";
import { createChapterApplyWiki } from "./support/chapter-apply.ts";

function twoRecordSurface() {
  const wiki = createChapterApplyWiki();
  writeSecondPerson(wiki, "person_bea");
  return obsidianNoteSurface({ wikiRoot: wiki, families: ["person"] });
}

describe("listing records on the Obsidian surface when the caller cancels", () => {
  test("a list cancelled after its first record ends with a refusal naming a Repair, not as a complete listing", async () => {
    const controller = new AbortController();
    const listing = twoRecordSurface().list({ signal: controller.signal });
    const iterator = listing[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.done).toBe(false);
    controller.abort();
    expect(await iterator.next()).toEqual({
      done: false,
      value: {
        kind: "refused",
        recordId: null,
        fault: {
          kind: "unavailable",
          repair:
            "The listing was cancelled before its last record. Repair: run the command again without cancelling it.",
        },
      },
    });
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
  });

  test("filed records over a list cancelled part way is a refusal, while an uncancelled list holds both records", async () => {
    const controller = new AbortController();
    const surface = twoRecordSurface();
    const cancelling = {
      list: () => {
        const inner = surface.list({ signal: controller.signal });
        return {
          async *[Symbol.asyncIterator]() {
            for await (const entry of inner) {
              yield entry;
              controller.abort();
            }
          },
        };
      },
    };
    expect((await filedRecords(cancelling)).ok).toBe(false);
    const whole = await filedRecords(surface);
    expect(whole.ok ? [...whole.filed.records.keys()].toSorted() : []).toEqual([
      "person_ada",
      "person_bea",
    ]);
  });
});
