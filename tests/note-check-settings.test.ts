import { expect, test } from "bun:test";
import { chmodSync, linkSync, lstatSync } from "node:fs";
import { join } from "node:path";
import {
  cleanTargetNote,
  makeFakeRumdl,
  runNoteCheck,
} from "./support/note-check.ts";
import { root, testTimeoutForCommands, wikiFixture } from "./support/wiki.ts";

const twoSettingsNoteChecksTimeout = testTimeoutForCommands(2);

test(
  "refuses malformed or unreadable rumdl settings files through note check with DOMAIN_NOTES_LINTER_FAILED and the reason",
  () => {
    const folder = wikiFixture({
      "wiki/people/ada-lovelace.md": cleanTargetNote,
      "wiki/inbox/draft.md": cleanTargetNote,
      "broken.toml": "[global\nexclude = [\n",
      "unreadable.toml": '[global]\nexclude = ["**/wiki/inbox/**"]\n',
    });
    const passingRumdl = makeFakeRumdl(`
if [ "$1" = "--version" ]; then
  echo "rumdl 0.3.5"
  exit 0
fi
printf '[]\\n'
exit 0
`);

    const malformedRun = runNoteCheck(["--wiki", folder], {
      WIKI_RUMDL_PATH: passingRumdl,
      WIKI_RUMDL_CONFIG_PATH: join(folder, "broken.toml"),
    });
    expect(malformedRun.exitCode, malformedRun.envelope.message).toBe(3);
    expect(malformedRun.envelope.result.outcome).toBe("refused");
    expect(malformedRun.envelope.result.causeCode).toBe(
      "DOMAIN_NOTES_LINTER_FAILED",
    );
    expect(malformedRun.envelope.message).toContain(
      "Could not parse rumdl settings file",
    );
    expect(malformedRun.envelope.message).toContain("TOML");
    expect(malformedRun.envelope.message).toContain("Repair:");
    expect(malformedRun.envelope.result.repairAction).toContain(".rumdl.toml");

    const unreadablePath = join(folder, "unreadable.toml");
    chmodSync(unreadablePath, 0o000);
    try {
      const unreadableRun = runNoteCheck(["--wiki", folder], {
        WIKI_RUMDL_PATH: passingRumdl,
        WIKI_RUMDL_CONFIG_PATH: unreadablePath,
      });
      expect(unreadableRun.exitCode, unreadableRun.envelope.message).toBe(3);
      expect(unreadableRun.envelope.result.outcome).toBe("refused");
      expect(unreadableRun.envelope.result.causeCode).toBe(
        "DOMAIN_NOTES_LINTER_FAILED",
      );
      expect(unreadableRun.envelope.message).toContain(
        "Could not read rumdl settings file",
      );
      expect(unreadableRun.envelope.message).toContain("EACCES");
      expect(unreadableRun.envelope.message).toContain("Repair:");
      expect(unreadableRun.envelope.message).not.toContain(".. Repair:");
      expect(unreadableRun.envelope.message.split("Repair:")).toHaveLength(2);
      expect(unreadableRun.envelope.result.repairAction).toContain(
        ".rumdl.toml",
      );
    } finally {
      chmodSync(unreadablePath, 0o644);
    }
  },
  twoSettingsNoteChecksTimeout,
);

test("refuses an oversized rumdl settings file above 1 MiB with a single Repair sentence", () => {
  const oversizedText = `# ${"a".repeat(1024 * 1024)}\n`;
  const folder = wikiFixture({
    "wiki/people/ada-lovelace.md": cleanTargetNote,
    "oversized.toml": oversizedText,
  });
  const passingRumdl = makeFakeRumdl(`
if [ "$1" = "--version" ]; then
  echo "rumdl 0.3.5"
  exit 0
fi
printf '[]\\n'
exit 0
`);
  const oversizedRun = runNoteCheck(["--wiki", folder], {
    WIKI_RUMDL_PATH: passingRumdl,
    WIKI_RUMDL_CONFIG_PATH: join(folder, "oversized.toml"),
  });
  expect(oversizedRun.exitCode, oversizedRun.envelope.message).toBe(3);
  expect(oversizedRun.envelope.result.outcome).toBe("refused");
  expect(oversizedRun.envelope.result.causeCode).toBe(
    "DOMAIN_NOTES_LINTER_FAILED",
  );
  expect(oversizedRun.envelope.message).toContain(
    "Could not read rumdl settings file",
  );
  expect(oversizedRun.envelope.message).toContain("1048576");
  expect(oversizedRun.envelope.message).toContain("Repair:");
  expect(oversizedRun.envelope.message).not.toContain(".. Repair:");
  expect(oversizedRun.envelope.message.split("Repair:")).toHaveLength(2);
});

test("refuses through real rumdl when the settings file misspells a key, because rumdl runs with --deny-config-warnings", () => {
  const folder = wikiFixture({
    "wiki/people/ada-lovelace.md": cleanTargetNote,
    "misspelt.toml": `extends = ${JSON.stringify(join(root, "node_modules/agent-gates/config/rumdl-notes.toml"))}\n\n[global]\nflavour = "obsidian"\n`,
  });
  const { exitCode, envelope } = runNoteCheck(["--wiki", folder], {
    WIKI_RUMDL_CONFIG_PATH: join(folder, "misspelt.toml"),
  });
  expect(exitCode, envelope.message).toBe(3);
  expect(envelope.result.outcome).toBe("refused");
  expect(envelope.result.causeCode).toBe("DOMAIN_NOTES_LINTER_FAILED");
  expect(envelope.message).toContain("flavour");
  expect(envelope.message).toContain("Repair:");
});

test("accepts a hard-linked rumdl settings file (nlink >= 2) through note check", () => {
  const folder = wikiFixture({
    "wiki/people/ada-lovelace.md": cleanTargetNote,
    "wiki/inbox/draft.md": cleanTargetNote,
    "source.toml": '[global]\nexclude = ["**/wiki/inbox/**"]\n',
  });
  const sourcePath = join(folder, "source.toml");
  const hardLinkedPath = join(folder, "hardlinked.toml");
  linkSync(sourcePath, hardLinkedPath);
  expect(lstatSync(hardLinkedPath).nlink).toBeGreaterThanOrEqual(2);

  const passingRumdl = makeFakeRumdl(`
if [ "$1" = "--version" ]; then
  echo "rumdl 0.3.5"
  exit 0
fi
for arg in "$@"; do
  case "$arg" in
    *wiki/inbox/draft.md)
      echo "inbox draft should have been excluded" >&2
      exit 2
      ;;
  esac
done
printf '[]\\n'
exit 0
`);

  const run = runNoteCheck(["--wiki", folder], {
    WIKI_RUMDL_PATH: passingRumdl,
    WIKI_RUMDL_CONFIG_PATH: hardLinkedPath,
  });
  expect(run.exitCode, run.envelope.message).toBe(0);
  expect(run.envelope.result.outcome).toBe("success");
});
