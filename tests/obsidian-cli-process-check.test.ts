import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { collectFilesRecursively } from "./support/files.ts";
import { root } from "./support/wiki.ts";

const obsidianProgram = "obsidian";
const obsidianDoorPath = "tests/support/obsidian-cli.ts";
const scannedRoots = ["src", "scripts", "tests"] as const;

const commandObjectRunners: ReadonlySet<string> = new Set([
  "runProcess",
  "startProcess",
  "captureProcess",
]);

const commandArrayRunners: ReadonlySet<string> = new Set([
  "startChild",
  "runChildAndWait",
  "runWithOwnTools",
  "startChildSession",
]);

const spawnLikeRunners: ReadonlySet<string> = new Set(["spawn", "spawnSync"]);
const execFileRunners: ReadonlySet<string> = new Set([
  "execFile",
  "execFileSync",
]);
const execShellRunners: ReadonlySet<string> = new Set(["exec", "execSync"]);

type ObsidianProcessCallRefusal = {
  readonly filePath: string;
  readonly line: number;
  readonly callForm: string;
  readonly message: string;
};

type CalleeName = {
  readonly objectName: string | undefined;
  readonly name: string;
};

function normalizeRepoPath(filePath: string): string {
  return filePath.replaceAll("\\", "/").replace(/^\.\//, "");
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function collectConstBindings(
  sourceFile: ts.SourceFile,
): ReadonlyMap<string, ts.Expression> {
  const bindings = new Map<string, ts.Expression>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclarationList(node) &&
      (node.flags & ts.NodeFlags.Const) !== 0
    ) {
      for (const declaration of node.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer !== undefined
        ) {
          bindings.set(declaration.name.text, declaration.initializer);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return bindings;
}

function resolveBinding(
  node: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
  seen: ReadonlySet<string>,
): ts.Expression {
  const unwrapped = unwrapExpression(node);
  if (!ts.isIdentifier(unwrapped) || seen.has(unwrapped.text)) {
    return unwrapped;
  }
  const bound = bindings.get(unwrapped.text);
  if (bound === undefined) return unwrapped;
  const nextSeen = new Set(seen);
  nextSeen.add(unwrapped.text);
  return resolveBinding(bound, bindings, nextSeen);
}

function stringValueOf(
  node: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
  seen: ReadonlySet<string> = new Set(),
): string | undefined {
  const resolved = resolveBinding(node, bindings, seen);
  if (
    ts.isStringLiteral(resolved) ||
    ts.isNoSubstitutionTemplateLiteral(resolved)
  ) {
    return resolved.text;
  }
  if (ts.isTemplateExpression(resolved)) {
    return resolved.head.text;
  }
  return undefined;
}

function firstArrayElementString(
  node: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
  seen: ReadonlySet<string> = new Set(),
): string | undefined {
  const resolved = resolveBinding(node, bindings, seen);
  if (!ts.isArrayLiteralExpression(resolved)) return undefined;
  const first = resolved.elements[0];
  if (first === undefined || ts.isSpreadElement(first)) return undefined;
  return stringValueOf(first, bindings, seen);
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return undefined;
}

function objectPropertyValue(
  node: ts.Expression,
  propertyName: string,
  bindings: ReadonlyMap<string, ts.Expression>,
): ts.Expression | undefined {
  const resolved = resolveBinding(node, bindings, new Set());
  if (!ts.isObjectLiteralExpression(resolved)) return undefined;
  for (const property of resolved.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      propertyNameText(property.name) === propertyName
    ) {
      return property.initializer;
    }
    if (
      ts.isShorthandPropertyAssignment(property) &&
      property.name.text === propertyName
    ) {
      return property.name;
    }
  }
  return undefined;
}

function firstShellWord(text: string): string | undefined {
  const trimmed = text.trimStart();
  if (trimmed === "") return undefined;
  const end = trimmed.search(/\s/);
  return end === -1 ? trimmed : trimmed.slice(0, end);
}

function calleeNameOf(expr: ts.Expression): CalleeName | undefined {
  const unwrapped = unwrapExpression(expr);
  if (ts.isIdentifier(unwrapped)) {
    return { objectName: undefined, name: unwrapped.text };
  }
  if (ts.isPropertyAccessExpression(unwrapped)) {
    const target = unwrapExpression(unwrapped.expression);
    return {
      objectName: ts.isIdentifier(target) ? target.text : undefined,
      name: unwrapped.name.text,
    };
  }
  return undefined;
}

function formatCallee(callee: CalleeName): string {
  return callee.objectName === undefined
    ? callee.name
    : `${callee.objectName}.${callee.name}`;
}

function startsObsidianViaSpawn(
  firstArg: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
): boolean {
  if (firstArrayElementString(firstArg, bindings) === obsidianProgram) {
    return true;
  }
  if (stringValueOf(firstArg, bindings) === obsidianProgram) {
    return true;
  }
  const cmdProp = objectPropertyValue(firstArg, "cmd", bindings);
  return (
    cmdProp !== undefined &&
    firstArrayElementString(cmdProp, bindings) === obsidianProgram
  );
}

function startsObsidianViaExecShell(
  firstArg: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
): boolean {
  const commandText = stringValueOf(firstArg, bindings);
  return (
    commandText !== undefined && firstShellWord(commandText) === obsidianProgram
  );
}

function startsObsidianViaCommandObject(
  firstArg: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
): boolean {
  const commandProp = objectPropertyValue(firstArg, "command", bindings);
  return (
    commandProp !== undefined &&
    firstArrayElementString(commandProp, bindings) === obsidianProgram
  );
}

function matchesObsidianCall(
  runnerName: string,
  firstArg: ts.Expression,
  bindings: ReadonlyMap<string, ts.Expression>,
): boolean {
  if (spawnLikeRunners.has(runnerName)) {
    return startsObsidianViaSpawn(firstArg, bindings);
  }
  if (execFileRunners.has(runnerName)) {
    return stringValueOf(firstArg, bindings) === obsidianProgram;
  }
  if (execShellRunners.has(runnerName)) {
    return startsObsidianViaExecShell(firstArg, bindings);
  }
  if (commandArrayRunners.has(runnerName)) {
    return firstArrayElementString(firstArg, bindings) === obsidianProgram;
  }
  if (commandObjectRunners.has(runnerName)) {
    return startsObsidianViaCommandObject(firstArg, bindings);
  }
  return false;
}

function obsidianCallFormForCall(
  node: ts.CallExpression,
  bindings: ReadonlyMap<string, ts.Expression>,
): string | undefined {
  const callee = calleeNameOf(node.expression);
  const firstArg = node.arguments[0];
  if (callee === undefined || firstArg === undefined) return undefined;
  return matchesObsidianCall(callee.name, firstArg, bindings)
    ? formatCallee(callee)
    : undefined;
}

function obsidianCallFormForTaggedTemplate(
  node: ts.TaggedTemplateExpression,
): string | undefined {
  const callee = calleeNameOf(node.tag);
  if (callee === undefined || callee.name !== "$") return undefined;
  if (callee.objectName !== undefined && callee.objectName !== "Bun") {
    return undefined;
  }
  const headText = ts.isNoSubstitutionTemplateLiteral(node.template)
    ? node.template.text
    : node.template.head.text;
  return firstShellWord(headText) === obsidianProgram
    ? formatCallee(callee)
    : undefined;
}

function obsidianProcessCallRefusals(
  filePath: string,
  sourceText: string,
): readonly ObsidianProcessCallRefusal[] {
  const normalizedPath = normalizeRepoPath(filePath);
  if (normalizedPath === obsidianDoorPath) return [];

  const sourceFile = ts.createSourceFile(
    normalizedPath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const bindings = collectConstBindings(sourceFile);
  const refusals: ObsidianProcessCallRefusal[] = [];

  const record = (node: ts.Node, callForm: string): void => {
    const line =
      sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line +
      1;
    refusals.push({
      filePath: normalizedPath,
      line,
      callForm,
      message: `${normalizedPath}:${String(line)}: ${callForm} starts "${obsidianProgram}" outside ${obsidianDoorPath}. Repair: route every Obsidian command-line call through ${obsidianDoorPath}.`,
    });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callForm = obsidianCallFormForCall(node, bindings);
      if (callForm !== undefined) record(node, callForm);
    } else if (ts.isTaggedTemplateExpression(node)) {
      const callForm = obsidianCallFormForTaggedTemplate(node);
      if (callForm !== undefined) record(node, callForm);
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return refusals;
}

describe("obsidian command-line process check", () => {
  test("refuses planted Bun.spawnSync probe in tests/probe.test.ts and allows the same text in tests/support/obsidian-cli.ts", () => {
    const probe = 'Bun.spawnSync(["obsidian", "version"]);';

    const refused = obsidianProcessCallRefusals("tests/probe.test.ts", probe);
    expect(refused).toHaveLength(1);
    expect(refused[0]?.filePath).toBe("tests/probe.test.ts");
    expect(refused[0]?.line).toBe(1);
    expect(refused[0]?.message).toContain("tests/probe.test.ts:1");
    expect(refused[0]?.message).toContain(obsidianDoorPath);
    expect(refused[0]?.message).toContain("Repair:");

    const allowed = obsidianProcessCallRefusals(obsidianDoorPath, probe);
    expect(allowed).toEqual([]);
  });

  test("refuses one planted probe for every covered process-spawning call shape", () => {
    const probes: readonly {
      readonly label: string;
      readonly code: string;
    }[] = [
      { label: "Bun.spawn array", code: 'Bun.spawn(["obsidian", "version"]);' },
      {
        label: "Bun.spawn options object",
        code: 'Bun.spawn({ cmd: ["obsidian", "version"] });',
      },
      {
        label: "Bun.spawnSync array",
        code: 'Bun.spawnSync(["obsidian", "version"]);',
      },
      {
        label: "Bun.spawnSync options object",
        code: 'Bun.spawnSync({ cmd: ["obsidian", "version"] });',
      },
      { label: "Bun $ template", code: "$`obsidian version`;" },
      { label: "Bun.$ template", code: "Bun.$`obsidian ${arg}`;" },
      {
        label: "child_process spawn",
        code: 'spawn("obsidian", ["version"]);',
      },
      {
        label: "child_process spawnSync",
        code: 'childProcess.spawnSync("obsidian", ["version"]);',
      },
      {
        label: "child_process exec",
        code: 'exec("obsidian version");',
      },
      {
        label: "child_process execSync",
        code: 'childProcess.execSync("obsidian version");',
      },
      {
        label: "child_process execFile",
        code: 'execFile("obsidian", ["version"]);',
      },
      {
        label: "child_process execFileSync",
        code: 'childProcess.execFileSync("obsidian", ["version"]);',
      },
      {
        label: "fixture-process runProcess",
        code: 'runProcess({ command: ["obsidian", "version"], label: "probe", env: {} });',
      },
      {
        label: "fixture-process startProcess",
        code: 'startProcess({ command: ["obsidian", "version"], label: "probe", env: {} });',
      },
      {
        label: "fixture-process captureProcess",
        code: 'captureProcess({ command: ["obsidian", "version"], label: "probe", env: {} });',
      },
      {
        label: "process-runner startChild",
        code: 'startChild(["obsidian", "version"]);',
      },
      {
        label: "process-runner runChildAndWait",
        code: 'runChildAndWait(["obsidian", "version"], { limitMilliseconds: 1000, outputLimitBytes: 1024 });',
      },
      {
        label: "process-runner runWithOwnTools",
        code: 'runWithOwnTools(["obsidian", "version"], ".", {});',
      },
      {
        label: "process-runner startChildSession",
        code: 'startChildSession(["obsidian", "version"]);',
      },
    ];

    for (const probe of probes) {
      const refusals = obsidianProcessCallRefusals(
        "tests/probe.test.ts",
        probe.code,
      );
      expect(refusals.length, probe.label).toBe(1);
      expect(refusals[0]?.message, probe.label).toContain(obsidianDoorPath);
    }
  });

  test("generated class of call shapes, constant bindings, and non-obsidian controls", () => {
    const subcommands = ["version", "vault info=path", "base:query"] as const;
    const arrayForms = [
      (expr: string) => `Bun.spawn(${expr});`,
      (expr: string) => `Bun.spawnSync(${expr});`,
      (expr: string) =>
        `runProcess({ command: ${expr}, label: "p", env: {} });`,
      (expr: string) =>
        `startProcess({ command: ${expr}, label: "p", env: {} });`,
      (expr: string) =>
        `captureProcess({ command: ${expr}, label: "p", env: {} });`,
      (expr: string) => `startChild(${expr});`,
      (expr: string) => `runChildAndWait(${expr}, options);`,
    ] as const;

    for (const subcommand of subcommands) {
      for (const render of arrayForms) {
        const direct = render(`["obsidian", "${subcommand}"]`);
        expect(
          obsidianProcessCallRefusals("tests/generated.test.ts", direct).length,
          direct,
        ).toBe(1);

        const viaConst = `const program = "obsidian";\nconst args = [program, "${subcommand}"] as const;\n${render("args")}`;
        expect(
          obsidianProcessCallRefusals("tests/generated.test.ts", viaConst)
            .length,
          viaConst,
        ).toBe(1);

        const otherProgram = render(`["git", "${subcommand}"]`);
        expect(
          obsidianProcessCallRefusals("tests/generated.test.ts", otherProgram),
          otherProgram,
        ).toEqual([]);
      }
    }
  });

  test("no TypeScript file under src/, scripts/, or tests/ calls obsidian outside tests/support/obsidian-cli.ts", () => {
    const refusals: ObsidianProcessCallRefusal[] = [];
    for (const folder of scannedRoots) {
      const files = collectFilesRecursively(join(root, folder)).filter((file) =>
        file.endsWith(".ts"),
      );
      for (const relativeFile of files) {
        const repoPath = `${folder}/${relativeFile}`;
        const text = readFileSync(join(root, repoPath), "utf8");
        refusals.push(...obsidianProcessCallRefusals(repoPath, text));
      }
    }
    expect(refusals.map((entry) => entry.message)).toEqual([]);
  });
});
