import { refusalLine } from "../refusal-line.ts";
export function textRefusal(value: string, key: string): string | null {
  if (value.isWellFormed()) return null;
  return refusalLine({
    problem: `Key "${key}" contains a lone surrogate.`,
    repair: `remove or replace the unpaired UTF-16 surrogate in "${key}" and try again.`,
  });
}

export function textOrder(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function routeFromCommandIdentity(commandIdentity: string): string {
  const parts = commandIdentity.split(".");
  return parts.length > 1 ? parts.slice(1).join(" ") : commandIdentity;
}

import { hasRepair } from "../refusal-line.ts";

export function singleLine(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

type BoundedFindingsRefusalInput = {
  readonly prefix: string;
  readonly parts: readonly string[];
  readonly maxCharacters: number;
  readonly fullSuffix: string;
  readonly truncatedSuffix: string;
  readonly emptyOmittedRepair?: string;
};

export function formatBoundedFindingsRefusal(
  input: BoundedFindingsRefusalInput,
): string {
  const full = `${input.prefix}${input.parts.join("; ")}${input.fullSuffix}`;
  if (full.length <= input.maxCharacters) return full;
  const included: string[] = [];
  for (const part of input.parts) {
    const candidate = [...included, part];
    const remaining = input.parts.length - candidate.length;
    const tail =
      remaining > 0
        ? `; and ${String(remaining)} more (use --json for all)${input.truncatedSuffix}`
        : input.fullSuffix;
    if (
      `${input.prefix}${candidate.join("; ")}${tail}`.length >
      input.maxCharacters
    ) {
      break;
    }
    included.push(part);
  }
  const omitted = input.parts.length - included.length;
  if (included.length === 0) {
    const summary = `${input.prefix}and ${String(omitted)} more (use --json for all)${input.truncatedSuffix}`;
    if (input.emptyOmittedRepair !== undefined && !hasRepair(summary)) {
      return `${summary} ${input.emptyOmittedRepair}`;
    }
    return summary;
  }
  return `${input.prefix}${included.join("; ")}; and ${String(omitted)} more (use --json for all)${input.truncatedSuffix}`;
}
