export const repairMarker = "Repair:";

type RefusalLineParts = {
  readonly problem: string;
  readonly repair: string;
};

export function refusalLine(parts: RefusalLineParts): string {
  return `${parts.problem.trimEnd()} ${repairMarker} ${parts.repair}`;
}

export function repairLine(repair: string): string {
  return `${repairMarker} ${repair}`;
}

export function hasRepair(text: string): boolean {
  return text.includes(repairMarker);
}

export function splitRepair(text: string): RefusalLineParts | null {
  const index = text.lastIndexOf(repairMarker);
  if (index < 0) return null;
  return {
    problem: text.slice(0, index).trimEnd(),
    repair: text.slice(index + repairMarker.length).trim(),
  };
}
