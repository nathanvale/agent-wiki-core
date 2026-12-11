import { writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  agentGuardMissingWikiRootMessage,
  agentGuardUnreadableRequestMessage,
  editDecision,
} from "agent-wiki-core/agent-guard";
import type { EditDecision } from "agent-wiki-core/agent-guard";

const maxRequestBytes = 64 * 1024;

function failClosed(message: string): never {
  writeSync(2, `${message}\n`);
  process.exit(2);
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

function expandHomeFolder(filePath: string): string | null {
  if (filePath === "~") return homedir();
  if (filePath.startsWith("~/")) return join(homedir(), filePath.slice(2));
  if (filePath.startsWith("~")) return null;
  return filePath;
}

async function readBoundedStdin(limit: number): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for await (const chunk of Bun.stdin.stream()) {
      total += chunk.byteLength;
      if (total > limit) return null;
      chunks.push(chunk);
    }
    const combined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(combined);
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const wikiRoot = process.argv[2];
  if (wikiRoot === undefined || wikiRoot.trim() === "") {
    failClosed(agentGuardMissingWikiRootMessage);
  }

  const raw = await readBoundedStdin(maxRequestBytes);
  if (raw === null) {
    failClosed(agentGuardUnreadableRequestMessage);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    failClosed(agentGuardUnreadableRequestMessage);
  }

  const payload = asObject(parsed);
  const toolName = payload?.["tool_name"];
  if (typeof toolName !== "string" || toolName.trim() === "") {
    failClosed(agentGuardUnreadableRequestMessage);
  }
  if (toolName === "Read") {
    return;
  }

  const toolInput = asObject(payload?.["tool_input"]);
  const filePath = toolInput?.["file_path"];
  if (
    typeof filePath !== "string" ||
    filePath.trim() === "" ||
    filePath.includes("\0")
  ) {
    failClosed(agentGuardUnreadableRequestMessage);
  }
  const targetPath = expandHomeFolder(filePath);
  if (targetPath === null) {
    failClosed(agentGuardUnreadableRequestMessage);
  }

  let decision: EditDecision;
  try {
    decision = editDecision(wikiRoot, targetPath);
  } catch {
    failClosed(agentGuardUnreadableRequestMessage);
  }
  if (decision.kind === "refused") {
    failClosed(decision.message);
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch {
    failClosed(agentGuardUnreadableRequestMessage);
  }
}
