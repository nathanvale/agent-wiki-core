const repairMarker = "Repair:";

type RefusalLineParts = {
  readonly problem: string;
  readonly repair: string;
};

export function refusalLine(parts: RefusalLineParts): string {
  return `${parts.problem} ${repairMarker} ${parts.repair}`;
}
