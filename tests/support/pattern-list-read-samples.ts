export const readPatternRuleSamples = [
  {
    ruleId: "outcome-refusal-repair",
    sampleFile: "src/sample/outcome-refusal.ts",
    mustMatch: [
      'return { kind: "refused", message: "Missing settings file." };',
      'return { kind: "refused", causeCode: "DOMAIN_PRECONDITION_UNMET", message: `Missing file at ${path}.` };',
      'return { kind: "refused", message: "" };',
      'return { kind: "refused", message: "   " };',
      'return { kind: "precondition", message: "Missing wiki root." };',
      'import { refused } from "../shared/wiki-command.ts";\nconst body = refused("Missing wiki root.");',
      'context.result(preconditionUnmet(id), { message: "Missing wiki root.", data: null });',
      'function wikiRootRefusal(): string { return "Missing wiki root."; }',
      'return { kind: "refused" as const, message: "Missing settings file." };',
      'return { kind: "refused", message: "Missing settings file." } as const;',
      'const msg = "Missing settings file.";\nreturn { kind: "refused", message: msg };',
      'const message = "Missing settings file.";\nreturn { kind: "refused", message };',
      'import { refused } from "../shared/wiki-command.ts";\nconst msg = "Missing wiki root.";\nconst body = refused(msg);',
      'function assertSettings(): void { throw new Error("Missing settings."); }',
    ],
    mustAllow: [
      'return { kind: "refused", message: "Missing settings file. Repair: create the file and retry." };',
      'return { kind: "refused" as const, message: "Missing settings file. Repair: create the file and retry." };',
      'const message = "Missing settings file. Repair: create the file and retry.";\nreturn { kind: "refused", message };',
      'return { kind: "refused", message: `Missing ${path}. Repair: restore ${path} and retry.` };',
      'return { kind: "refused", message: existingMessage };',
      'return { kind: "ok", message: "Completed cleanly." };',
      'import { refused } from "../shared/wiki-command.ts";\nconst body = refused("Missing wiki root. Repair: pass --wiki <root>.");',
      'context.result(succeeded(id), { message: "Completed cleanly.", data: null });',
      'function wikiRootRefusal(): string { return "Missing wiki root. Repair: pass --wiki <root>."; }',
      'function assertSettings(): void { throw new Error("Missing settings. Repair: add settings."); }',
    ],
  },
  {
    ruleId: "repair-command-runs",
    sampleFile: "src/sample/repair-command.ts",
    mustMatch: [
      'const msg = "Broken seal. Repair: run chapter reopen --record person_ada --reference 2026-01 --from-edit.";',
      'const msg = "Bad flag. Repair: run note check --wiki <root> --bogus-flag.";',
      'const msg = "Title immutable. Repair: run note-name plan and note-name apply to change a note title.";',
      'const msg = "Unknown route. Repair: run bogus-route --wiki <root>.";',
      'const msg = "Incomplete. Repair: rerun chapter apply --repair.";',
      'const msg = "Run: chapter reopen --record person_ada --reference 2026-01 --from-edit.";',
      'const msg = "Broken. Repair: RUN family check.";',
      'const msg = "Two steps. Repair: run state report, then chapter apply --repair.";',
      'const msg = "Two steps. Repair: run state report; chapter reopen --record x --reference y.";',
      'const msg = "Bare route. Repair: run family check before retrying.";',
      "const repairCmd = `brief refresh --record ${id}`;\nconst msg = `Edited. Repair: run ${repairCmd} --rescue.`;",
      'const msg = "Broken. Repair: run chapter reopen --record x --reference y, then try again.";',
      'const msg = "Missing. Repair: run chapter apply --draft <path> --revise 2026-01 again.";',
      'const station = { repairAction: "Run ingestion-batch push --resume-erase <requestId> with the pending request ID." };',
      'const guidance = { next: { kind: "instruction" as const, text: "Run ingestion-batch push --resume-erase <requestId> to finish." } };',
    ],
    mustAllow: [
      'const msg = "Broken seal. Repair: run chapter reopen --wiki <root> --record person_ada --reference 2026-01 --from-edit.";',
      'const msg = "Check notes. Repair: run note check --wiki <root>.";',
      'const msg = "Inspect state. Repair: run state report to inspect it.";',
      'const msg = "Try again. Repair: fix the file and run the command again.";',
      'const msg = "Try again. Repair: fix the file and run family check again.";',
      'const msg = "Install rumdl. Repair: run bun install --frozen-lockfile.";',
      'const msg = "Run tool. Repair: run bunx tsc --noEmit.";',
      "const repairCmd = `brief refresh --wiki <root> --record ${id}`;\nconst msg = `Edited. Repair: run ${repairCmd} --rescue.`;",
      'const msg = "Two steps. Repair: run state report, then run chapter apply --wiki <root> --record <id> --repair.";',
      'const station = { repairAction: "Run ingestion-batch push --wiki <root> --resume-erase <requestId> with the pending request ID." };',
      'const guidance = { next: { kind: "instruction" as const, text: "Run ingestion-batch push --wiki <root> --resume-erase <requestId> to finish." } };',
    ],
  },
  {
    ruleId: "bounded-file-reads",
    sampleFile: "src/sample/reads.ts",
    mustMatch: [
      'import { readFileSync } from "node:fs";\nconst raw = readFileSync(path, "utf8");',
      'import { readFile } from "node:fs/promises";\nconst raw = await readFile(path, "utf8");',
      'import { readFileSync as readRaw } from "node:fs";\nconst raw = readRaw(path, "utf8");',
      'import * as fs from "node:fs";\nconst raw = fs.readFileSync(path, "utf8");',
      'import fs from "node:fs";\nconst raw = fs.readFileSync(path, "utf8");',
      'import fs from "node:fs";\nconst raw = await fs.promises.readFile(path, "utf8");',
      'import * as fs from "node:fs";\nconst raw = await fs.promises.readFile(path, "utf8");',
      'import { promises as fsp } from "node:fs";\nconst raw = await fsp.readFile(path, "utf8");',
      "const raw = await Bun.file(path).text();",
    ],
    mustAllow: [
      'import { lstatSync } from "node:fs";\nconst info = lstatSync(path);',
      'import { readBoundedUtf8File } from "./bounded-file.ts";\nconst read = readBoundedUtf8File(root, file, 65_536);',
      'function readFile(x: string): string { return x; }\nconst raw = readFile("ok");',
    ],
  },
  {
    ruleId: "code-unit-compare",
    sampleFile: "src/sample/order.ts",
    mustMatch: [
      "const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);",
      "const desc = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0);",
      "const pair = (a: string, b: string) => (a < b ? -1 : 1);",
      "const untyped = (a, b) => (a < b ? -1 : a > b ? 1 : 0);",
      "function cmp(a: string, b: string): number {\n  if (a < b) return -1;\n  if (a > b) return 1;\n  return 0;\n}",
    ],
    mustAllow: [
      'import { textOrder } from "../shared/text/rules.ts";\nconst sorted = items.toSorted(textOrder);',
      "const sign = flag ? -1 : 1;",
      "const num = (a: number, b: number) => a - b;",
      "const cmp = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0);",
      "function cmpNum(a: number, b: number): number {\n  if (a < b) return -1;\n  if (a > b) return 1;\n  return 0;\n}",
      "const byLen = (a: string, b: string) => (a.length < b.length ? -1 : a.length > b.length ? 1 : 0);",
    ],
  },
  {
    ruleId: "programs-inspect-truncation",
    sampleFile: "src/sample/programs.ts",
    mustMatch: [
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  return res.stdout;\n}",
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  if (res.outputTruncated) return null;\n  return res.stdout;\n}",
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(res)?.timedOut === true;\n  return timedOut ? null : res.stdout;\n}",
      "async function run(tools: Tools) {\n  const first = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(first)?.timedOut === true;\n  if (timedOut || first.outputTruncated) return null;\n  const second = await tools.programs.inspect({ executable: 'y', args: [] });\n  return second.stdout;\n}",
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  res.outputTruncated;\n  programDetails(res);\n  return res.stdout;\n}",
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  void res.outputTruncated;\n  void programDetails(res);\n  return res.stdout;\n}",
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(res)?.timedOut === true;\n  res.outputTruncated;\n  return timedOut ? null : res.stdout;\n}",
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  programDetails(res);\n  if (res.outputTruncated) return null;\n  return res.stdout;\n}",
      "async function run(tools: Tools) {\n  const first = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(first)?.timedOut === true;\n  if (timedOut || first.outputTruncated) return null;\n  return (await tools.programs.inspect({ executable: 'y', args: [] })).stdout;\n}",
      "async function run(tools: Tools) {\n  const first = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(first)?.timedOut === true;\n  if (timedOut || first.outputTruncated) return null;\n  const { stdout } = await tools.programs.inspect({ executable: 'y', args: [] });\n  return stdout;\n}",
      "function judge(first: Run, second: Run) {\n  const timedOut = programDetails(first)?.timedOut === true;\n  if (timedOut || first.outputTruncated) return null;\n  return second.stdout;\n}\nasync function run(tools: Tools) {\n  const first = await tools.programs.inspect({ executable: 'x', args: [] });\n  const second = await tools.programs.inspect({ executable: 'y', args: [] });\n  return judge(first, second);\n}",
    ],
    mustAllow: [
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(res)?.timedOut === true;\n  if (timedOut || res.outputTruncated) return null;\n  return res.stdout;\n}",
      "async function run(tools: Tools) {\n  let res: Run;\n  res = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(res)?.timedOut === true;\n  if (timedOut || res.outputTruncated) return null;\n  return res.stdout;\n}",
      "function judge(state: State, res: Run) {\n  const timedOut = programDetails(res)?.timedOut === true;\n  return !timedOut && !res.outputTruncated ? res.stdout : null;\n}\nasync function run(tools: Tools, state: State) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  return judge(state, res);\n}",
    ],
  },
] as const;

export const repairCommandSeededCases = [
  {
    label: "rerun verb missing required options",
    fault: 'const msg = "Repair: rerun chapter apply --repair.";',
    fixed:
      'const msg = "Repair: rerun chapter apply --wiki <root> --record <id> --repair.";',
  },
  {
    label: "Run: prefix missing --wiki",
    fault:
      'const msg = "Run: chapter reopen --record person_ada --reference 2026-01 --from-edit";',
    fixed:
      'const msg = "Run: chapter reopen --wiki <root> --record person_ada --reference 2026-01 --from-edit";',
  },
  {
    label: "mixed-case RUN verb missing --wiki",
    fault: 'const msg = "Problem. Repair: RUN family check before retrying.";',
    fixed:
      'const msg = "Problem. Repair: RUN family check --wiki <root> before retrying.";',
  },
  {
    label: "second command after then without run",
    fault:
      'const msg = "Repair: run state report, then chapter apply --repair.";',
    fixed:
      'const msg = "Repair: run state report, then chapter apply --wiki <root> --record <id> --repair.";',
  },
  {
    label: "second command after and then with run",
    fault:
      'const msg = "Repair: run state report and then run ingestion-batch push --resume-erase <id>.";',
    fixed:
      'const msg = "Repair: run state report and then run ingestion-batch push --wiki <root> --resume-erase <id>.";',
  },
  {
    label: "second command after semicolon",
    fault:
      'const msg = "Repair: run state report; chapter reopen --record x --reference y.";',
    fixed:
      'const msg = "Repair: run state report; chapter reopen --wiki <root> --record x --reference y.";',
  },
  {
    label: "second command after first clause",
    fault: 'const msg = "Repair: run state report first, note check.";',
    fixed:
      'const msg = "Repair: run state report first, note check --wiki <root>.";',
  },
  {
    label: "bare route with no options when --wiki is required",
    fault: 'const msg = "Problem. Repair: run family check before retrying.";',
    fixed:
      'const msg = "Problem. Repair: run family check --wiki <root> before retrying.";',
  },
  {
    label: "command held in same-file const template",
    fault:
      "const cmd = `brief refresh --record ${id}`;\nconst msg = `Edited. Repair: run ${cmd} --rescue.`;",
    fixed:
      "const cmd = `brief refresh --wiki <root> --record ${id}`;\nconst msg = `Edited. Repair: run ${cmd} --rescue.`;",
  },
  {
    label: "trailing again clause must not hide earlier command",
    fault:
      'const msg = "Repair: run chapter reopen --record x --reference y --from-edit, then try again.";',
    fixed:
      'const msg = "Repair: run chapter reopen --wiki <root> --record x --reference y --from-edit, then try again.";',
  },
] as const;
