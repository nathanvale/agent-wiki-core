import { command } from "agent-cli-kernel";
import {
  noInput,
  preconditionUnmet,
  report,
  stringOption,
  succeeded,
  wikiInput,
  wikiOption,
  wikiReadCommand,
  wikiStations,
  withWikiRoot,
} from "agent-wiki-core/commands";
import {
  readBytesInWiki,
  readFolderNotes,
  readRenameInputs,
  readTextIfExists,
  readWikiMarkdownTexts,
} from "agent-wiki-core/notes";

const pathOption = stringOption(
  "--path",
  "Relative path inside the wiki root.",
  true,
);
const optionalPathOption = stringOption(
  "--path",
  "Relative path inside the wiki root.",
  false,
);
const folderOption = stringOption(
  "--folder",
  "Folder inside the wiki root to read.",
  true,
);
const optionalFolderOption = stringOption(
  "--folder",
  "Folder inside the wiki root to read.",
  false,
);
const excludeOption = stringOption(
  "--exclude",
  "Folder name to exclude from the walk.",
  false,
);

const readerChoiceOption = {
  name: "--reader",
  aliases: [],
  summary: "Which wiki core reader to run.",
  required: true,
  repeatable: false,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 64,
    choices: [
      "rename-inputs",
      "text-if-exists",
      "bytes-in-wiki",
      "wiki-markdown-texts",
      "folder-notes",
    ],
    pattern: null,
  },
} as const;

const asyncFlagOption = {
  name: "--async",
  aliases: [],
  summary: "Run the reader asynchronously inside withWikiRoot.",
  required: false,
  repeatable: false,
  value: null,
} as const;

const cliName = "fixture-wiki";

function runRenameSummary(wikiRoot: string) {
  const inputs = readRenameInputs(wikiRoot);
  return {
    markdownCount: inputs.markdownFiles.length,
    textCount: inputs.texts.size,
    pathCount: inputs.paths.size,
  };
}

const renameInputsCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.rename-inputs`,
    route: ["reader", "rename-inputs"],
    summary: "Run readRenameInputs on a wiki root.",
  },
  wikiInput,
  (wikiRoot) => ({
    message: "Rename inputs read.",
    data: runRenameSummary(wikiRoot),
  }),
);

const textIfExistsCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.text-if-exists`,
    route: ["reader", "text-if-exists"],
    summary: "Run readTextIfExists on a wiki root and path.",
  },
  { ...noInput, options: [wikiOption, pathOption] } as const,
  (wikiRoot, parsed) => {
    const text = readTextIfExists(wikiRoot, parsed["--path"]);
    return {
      message: "Text read.",
      data: { present: text !== null, length: text?.length ?? 0 },
    };
  },
);

const bytesInWikiCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.bytes-in-wiki`,
    route: ["reader", "bytes-in-wiki"],
    summary: "Run readBytesInWiki on a wiki root and path.",
  },
  { ...noInput, options: [wikiOption, pathOption] } as const,
  (wikiRoot, parsed) => {
    const bytes = readBytesInWiki(wikiRoot, parsed["--path"]);
    return {
      message: "Bytes read.",
      data: {
        byteLength: bytes.byteLength,
        bufferByteLength: bytes.buffer.byteLength,
      },
    };
  },
);

const wikiMarkdownTextsCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.wiki-markdown-texts`,
    route: ["reader", "wiki-markdown-texts"],
    summary: "Run readWikiMarkdownTexts on a wiki root.",
  },
  { ...noInput, options: [wikiOption, excludeOption] } as const,
  (wikiRoot, parsed) => ({
    message: "Wiki markdown texts read.",
    data: {
      count: readWikiMarkdownTexts(wikiRoot, parsed["--exclude"] ?? "").size,
    },
  }),
);

const folderNotesCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.folder-notes`,
    route: ["reader", "folder-notes"],
    summary: "Run readFolderNotes on a wiki root and folder.",
  },
  { ...noInput, options: [wikiOption, folderOption] } as const,
  (wikiRoot, parsed) => ({
    message: "Folder notes read.",
    data: { count: readFolderNotes(wikiRoot, parsed["--folder"]).length },
  }),
);

function runSelectedReader(
  wikiRoot: string,
  reader: string,
  options: {
    readonly path: string | undefined;
    readonly folder: string | undefined;
    readonly exclude: string | undefined;
  },
) {
  switch (reader) {
    case "rename-inputs":
      return runRenameSummary(wikiRoot);
    case "text-if-exists": {
      const text = readTextIfExists(wikiRoot, options.path ?? "");
      return { present: text !== null, length: text?.length ?? 0 };
    }
    case "bytes-in-wiki": {
      const bytes = readBytesInWiki(wikiRoot, options.path ?? "");
      return {
        byteLength: bytes.byteLength,
        bufferByteLength: bytes.buffer.byteLength,
      };
    }
    case "wiki-markdown-texts":
      return {
        count: readWikiMarkdownTexts(wikiRoot, options.exclude ?? "").size,
      };
    case "folder-notes":
      return {
        count: readFolderNotes(wikiRoot, options.folder ?? "wiki").length,
      };
    default:
      throw new Error(`Unknown reader: ${reader}`);
  }
}

const plainReadIdentity = `${cliName}.plain.read` as const;
const plainReadCommand = command({
  identity: plainReadIdentity,
  route: ["plain", "read"],
  summary: "Run a wiki core reader directly through withWikiRoot.",
  input: {
    ...noInput,
    options: [
      wikiOption,
      readerChoiceOption,
      optionalPathOption,
      optionalFolderOption,
      excludeOption,
      asyncFlagOption,
    ],
  },
  capabilities: {},
  stations: wikiStations(plainReadIdentity),
  run: async (parsed, context) => {
    const options = {
      path: parsed["--path"],
      folder: parsed["--folder"],
      exclude: parsed["--exclude"],
    };
    const outcome =
      parsed["--async"] === true
        ? await withWikiRoot(parsed["--wiki"], async (wikiRoot) => {
            await Promise.resolve();
            return runSelectedReader(wikiRoot, parsed["--reader"], options);
          })
        : withWikiRoot(parsed["--wiki"], (wikiRoot) =>
            runSelectedReader(wikiRoot, parsed["--reader"], options),
          );
    if (!outcome.ok) {
      return context.result(
        preconditionUnmet(plainReadIdentity),
        outcome.refusal,
      );
    }
    return context.result(
      succeeded(plainReadIdentity),
      report("Plain reader read.", outcome.value),
    );
  },
});

export const fixtureReaderCommands = [
  renameInputsCommand,
  textIfExistsCommand,
  bytesInWikiCommand,
  wikiMarkdownTextsCommand,
  folderNotesCommand,
  plainReadCommand,
] as const;
