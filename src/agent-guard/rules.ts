import { refusalLine } from "../shared/refusal-line.ts";
export const weeklyLogFolderName = "weekly-log";

export const agentGuardRefusalMessage = refusalLine({
  problem:
    "Refused by agent guard: this file is a wiki note or the weekly log and is written only through the wiki's command-line tool.",
  repair:
    "run the tool with --help and use the route for this change. Only commands write a note's Relationship section (chapter apply from an audited draft file, chapter reopen --from-edit for an edited approved chapter, or chapter apply --repair for a missing approved chapter). The weekly log is written only by weekly-log apply from an audited draft file. My notes is the owner's and is never edited directly by an agent; use a mounted append route when available, otherwise stop and report the missing route. If no route fits, stop and report the missing route. Do not write the file another way.",
});

export const agentGuardUnreadableRequestMessage =
  "Refused by agent guard: the guard could not read the request. Check the hook input and retry.";

export const agentGuardMissingWikiRootMessage =
  "Refused by agent guard: the hook was not given a wiki root. Pass the wiki root as the hook's first argument, as the example settings do.";

export function agentGuardUnreadableFolderRefusal(folder: string): string {
  return refusalLine({
    problem: `Refused by agent guard: could not inspect guarded folder "${folder}" while checking hard links.`,
    repair: `fix permissions on "${folder}" or replace the folder, then retry.`,
  });
}

export const agentHarnessMarkers = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "ANTIGRAVITY_AGENT",
  "CODEX_SANDBOX",
  "CODEX_THREAD_ID",
] as const;

export const wikiCommandMarker = "WIKI_COMMAND_WRITE";

export type EditRefusalReason =
  | "note"
  | "weekly-log"
  | "link"
  | "wiki-root"
  | "unreadable-folder";

export type EditDecision =
  | { readonly kind: "allowed" }
  | {
      readonly kind: "refused";
      readonly reason: EditRefusalReason;
      readonly message: string;
    };
