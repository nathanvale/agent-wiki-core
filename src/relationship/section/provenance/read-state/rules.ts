import type { ReadThroughState } from "../read-through/rules.ts";
import { parseBriefProvenance, parseComingUpProvenance } from "../rules.ts";

export function generatedBlockReadStateOf(
  blockKind: "brief" | "coming-up",
  fields: string,
): ReadThroughState | null {
  return blockKind === "brief"
    ? parseBriefProvenance(fields).readState
    : parseComingUpProvenance(fields).readState;
}
