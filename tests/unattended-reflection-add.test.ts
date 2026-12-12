import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  createChapterApplyCli,
  createChapterApplyWiki,
  pushAprilChatBatch,
} from "./support/chapter-apply.ts";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import {
  newStateHome,
  parseProcessEnvelope,
  resultOf,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  distinctItemCountIn,
  reflectionAddArgs,
  writeTextFile,
} from "./support/reflection-add.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  dataOf,
  expectOwnerRequired,
  ownerRequiredText,
  runRelationshipRoute,
  unattendedVariable,
} from "./support/unattended-runs.ts";

async function storedWiki() {
  const stateHome = newStateHome();
  const wiki = createChapterApplyWiki();
  await pushAprilChatBatch(createChapterApplyCli({ stateHome }), wiki);
  const textFile = writeTextFile(
    testFolder("unattended-reflection-"),
    "words.txt",
    "Calm walk by the allotment after the rain.",
  );
  return { stateHome, wiki, textFile };
}

describe("reflection add in unattended mode", () => {
  test(
    "--unattended and WIKI_UNATTENDED alone each refuse on DOMAIN_OWNER_REQUIRED with the store bytes unchanged; without either the reflection is stored",
    async () => {
      const { stateHome, wiki, textFile } = await storedWiki();
      const folders = [stateHome, wiki];
      const before = bytesOfFolders(folders);
      const argv = reflectionAddArgs(wiki, textFile);

      const byOption = runRelationshipRoute(stateHome, [
        ...argv,
        "--unattended",
      ]);
      expectOwnerRequired(
        byOption,
        ownerRequiredText("reflection add", "option"),
      );
      const byVariable = runRelationshipRoute(
        stateHome,
        argv,
        unattendedVariable,
      );
      expectOwnerRequired(
        byVariable,
        ownerRequiredText("reflection add", "variable"),
      );
      expect(bytesOfFolders(folders)).toEqual(before);
      expect(distinctItemCountIn(storePathIn(stateHome))).toBe(2);

      const attended = runRelationshipRoute(stateHome, argv);
      expect(dataOf(attended)).toMatchObject({ added: 1 });
      expect(distinctItemCountIn(storePathIn(stateHome))).toBe(3);
    },
    testTimeoutForCommands(4),
  );

  test(
    "the nightly self-test, a record that is not filed and a text file that does not exist, still answers DOMAIN_OWNER_REQUIRED, so no input is read; attended the missing file is refused on its input and nothing is stored",
    async () => {
      const { stateHome, wiki } = await storedWiki();
      const folders = [stateHome, wiki];
      const before = bytesOfFolders(folders);
      const missingFile = join(testFolder("unattended-missing-"), "none.txt");
      const argv = reflectionAddArgs(wiki, missingFile, {
        record: "nightly-self-test",
      });

      expectOwnerRequired(
        runRelationshipRoute(stateHome, [...argv, "--unattended"]),
        ownerRequiredText("reflection add", "option"),
      );
      expectOwnerRequired(
        runRelationshipRoute(stateHome, argv, unattendedVariable),
        ownerRequiredText("reflection add", "variable"),
      );
      expectOwnerRequired(
        runRelationshipRoute(
          stateHome,
          reflectionAddArgs(join(wiki, "no-wiki-here"), missingFile),
          unattendedVariable,
        ),
        ownerRequiredText("reflection add", "variable"),
      );
      expect(bytesOfFolders(folders)).toEqual(before);

      const attended = runRelationshipRoute(
        stateHome,
        reflectionAddArgs(wiki, missingFile),
      );
      expect(attended.exitCode, `${attended.stderr}${attended.stdout}`).toBe(3);
      expect(resultOf(attended)["causeCode"]).toBe("DOMAIN_PRECONDITION_UNMET");
      expect(parseProcessEnvelope(attended)["message"]).toStartWith(
        "The --text-file cannot be read (missing).",
      );
      expect(distinctItemCountIn(storePathIn(stateHome))).toBe(2);
    },
    testTimeoutForCommands(5),
  );
});
