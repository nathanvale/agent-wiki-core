import { singleLine } from "../../../shared/text/rules.ts";

export function captureSummaryLine(recordTitle: string, about: string): string {
  return `Captured for ${singleLine(recordTitle)}, about ${singleLine(about)}.`;
}

export function reflectionAddPlainLines(): readonly string[] {
  return [];
}
