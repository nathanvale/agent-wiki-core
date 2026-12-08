export const readPatternRuleSamples = [
  {
    ruleId: "outcome-refusal-repair",
    sampleFile: "src/sample/outcome-refusal.ts",
    mustMatch: [
      'return { kind: "refused", message: "Missing settings file." };',
      'return { kind: "refused", causeCode: "DOMAIN_PRECONDITION_UNMET", message: `Missing file at ${path}.` };',
    ],
    mustAllow: [
      'return { kind: "refused", message: "Missing settings file. Repair: create the file and retry." };',
      'return { kind: "refused", message: `Missing ${path}. Repair: restore ${path} and retry.` };',
      'return { kind: "refused", message: existingMessage };',
      'return { kind: "ok", message: "Completed cleanly." };',
    ],
  },
  {
    ruleId: "bounded-file-reads",
    sampleFile: "src/sample/reads.ts",
    mustMatch: [
      'import { readFileSync } from "node:fs";\nconst raw = readFileSync(path, "utf8");',
      'import { readFile } from "node:fs/promises";\nconst raw = await readFile(path, "utf8");',
      'import * as fs from "node:fs";\nconst raw = fs.readFileSync(path, "utf8");',
      'import fs from "node:fs";\nconst raw = fs.readFileSync(path, "utf8");',
      "const raw = await Bun.file(path).text();",
    ],
    mustAllow: [
      'import { lstatSync } from "node:fs";\nconst info = lstatSync(path);',
      'import { readBoundedUtf8File } from "./bounded-file.ts";\nconst read = readBoundedUtf8File(root, file, 65_536);',
    ],
  },
  {
    ruleId: "code-unit-compare",
    sampleFile: "src/sample/order.ts",
    mustMatch: [
      "const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);",
      "const desc = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0);",
      "const pair = (a: string, b: string) => (a < b ? -1 : 1);",
      "function cmp(a: string, b: string): number {\n  if (a < b) return -1;\n  if (a > b) return 1;\n  return 0;\n}",
    ],
    mustAllow: [
      'import { textOrder } from "../shared/text/rules.ts";\nconst sorted = items.toSorted(textOrder);',
      "const sign = flag ? -1 : 1;",
      "const num = (a: number, b: number) => a - b;",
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
