import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseJson, readObject, readString } from "./json.ts";
import {
  commandTimeoutMilliseconds,
  readResultFields,
  root,
  spawnCliJson,
  wikiFixture,
  writeWikiFiles,
} from "./wiki.ts";

export type FamilyWikiFixtureOptions = {
  readonly folder?: string;
  readonly table?: unknown;
  readonly rawTable?: string;
  readonly notes?: Readonly<Record<string, string>>;
  readonly templates?: Readonly<Record<string, string>>;
  readonly extraFiles?: Readonly<Record<string, string>>;
};

export function familyWikiFixture(options: FamilyWikiFixtureOptions): string {
  const files: Record<string, string> = {};
  if (options.rawTable !== undefined) {
    files["family-table.json"] = options.rawTable;
  } else if (options.table !== undefined) {
    files["family-table.json"] = `${JSON.stringify(options.table, null, 2)}\n`;
  }
  if (options.notes !== undefined) {
    for (const [path, text] of Object.entries(options.notes)) {
      files[path] = text;
    }
  }
  if (options.templates !== undefined) {
    for (const [path, text] of Object.entries(options.templates)) {
      files[path] = text;
    }
  }
  if (options.extraFiles !== undefined) {
    for (const [path, text] of Object.entries(options.extraFiles)) {
      files[path] = text;
    }
  }
  const folder =
    options.folder === undefined ? wikiFixture(files) : options.folder;
  if (options.folder !== undefined) {
    mkdirSync(folder, { recursive: true });
    writeWikiFiles(folder, files);
  }
  mkdirSync(join(folder, "wiki"), { recursive: true });
  return folder;
}

export type CliEnvelope = {
  readonly contractVersion: string;
  readonly message: string;
  readonly result: {
    readonly commandIdentity: string;
    readonly causeCode: string;
    readonly outcome: string;
    readonly repairAction: string | null;
    readonly data: Record<string, unknown> | null;
  };
};

function readCliEnvelope(stdout: string): CliEnvelope {
  return readObject(parseJson(stdout, "envelope"), "envelope", (envelope) => ({
    contractVersion: readString(
      envelope["contractVersion"],
      "envelope.contractVersion",
    ),
    message: readString(envelope["message"], "envelope.message"),
    result: readObject(
      envelope["result"],
      "envelope.result",
      (record, path) => ({
        commandIdentity: readString(
          record["commandIdentity"],
          `${path}.commandIdentity`,
        ),
        ...readResultFields(record, path),
      }),
    ),
  }));
}

export type ObservedFinding = {
  readonly path: string;
  readonly check: string;
  readonly kind: string;
  readonly detail: string;
};

export type FamilyCheckRun = {
  readonly exitCode: number;
  readonly commandIdentity: string;
  readonly causeCode: string;
  readonly message: string;
  readonly notes: number;
  readonly findings: readonly ObservedFinding[];
  readonly noteNameNotApplicable: number;
};

function runCli(
  cliPath: string,
  args: readonly string[],
  timeoutMilliseconds = commandTimeoutMilliseconds,
  workingDirectory?: string,
  extraEnv?: Readonly<Record<string, string>>,
): { readonly exitCode: number; readonly envelope: CliEnvelope } {
  const run = spawnCliJson(cliPath, args, {
    timeoutMilliseconds,
    ...(workingDirectory === undefined ? {} : { workingDirectory }),
    ...(extraEnv === undefined ? {} : { extraEnv }),
  });
  return {
    exitCode: run.exitCode,
    envelope: readCliEnvelope(run.stdout),
  };
}

export function runCoreCli(
  args: readonly string[],
  timeoutMilliseconds = commandTimeoutMilliseconds,
  workingDirectory?: string,
): { readonly exitCode: number; readonly envelope: CliEnvelope } {
  return runCli(
    join(root, "src/cli.ts"),
    args,
    timeoutMilliseconds,
    workingDirectory,
  );
}

export function runConsumerCli(
  args: readonly string[],
  timeoutMilliseconds = commandTimeoutMilliseconds,
  extraEnv?: Readonly<Record<string, string>>,
): { readonly exitCode: number; readonly envelope: CliEnvelope } {
  return runCli(
    join(root, "tests/fixtures/consumer-cli.ts"),
    args,
    timeoutMilliseconds,
    undefined,
    extraEnv,
  );
}

export function renderTemplatesFor(
  table: Record<string, unknown>,
  timeoutMilliseconds = commandTimeoutMilliseconds,
): Record<string, string> {
  const renderWiki = familyWikiFixture({ table });
  const renderRun = runCoreCli(
    ["family", "render", "--wiki", renderWiki],
    timeoutMilliseconds,
  );
  if (
    renderRun.exitCode !== 0 ||
    renderRun.envelope.result.commandIdentity !==
      "agent-wiki-core.family.render" ||
    renderRun.envelope.result.causeCode !== "SUCCESS_UNCHANGED" ||
    renderRun.envelope.result.data === null
  ) {
    throw new Error(
      `family render failed (exit=${String(renderRun.exitCode)}): ${renderRun.envelope.message}`,
    );
  }
  const rawTemplates = readObject(
    renderRun.envelope.result.data["familyTemplates"],
    "familyTemplates",
    (record) => record,
  );
  const templates: Record<string, string> = {};
  for (const [templatePath, content] of Object.entries(rawTemplates)) {
    templates[templatePath] = readString(
      content,
      `familyTemplates[${templatePath}]`,
    );
  }
  return templates;
}

export function readFamilyCheckRun(run: {
  readonly exitCode: number;
  readonly envelope: CliEnvelope;
}): FamilyCheckRun {
  const data = run.envelope.result.data;
  const notes =
    data !== null && typeof data["notes"] === "number" ? data["notes"] : -1;
  const raw =
    data !== null && Array.isArray(data["findings"]) ? data["findings"] : [];
  const findings: ObservedFinding[] = raw.map((item: unknown) => {
    if (typeof item !== "object" || item === null) {
      throw new Error("Expected finding object.");
    }
    const record = Object.fromEntries(Object.entries(item));
    return {
      path: String(record["path"]),
      check: String(record["check"]),
      kind: String(record["kind"]),
      detail: String(record["detail"]),
    };
  });
  const noteNameNotApplicable =
    data !== null && typeof data["noteNameNotApplicable"] === "number"
      ? data["noteNameNotApplicable"]
      : -1;
  return {
    exitCode: run.exitCode,
    commandIdentity: run.envelope.result.commandIdentity,
    causeCode: run.envelope.result.causeCode,
    message: run.envelope.message,
    notes,
    findings,
    noteNameNotApplicable,
  };
}
