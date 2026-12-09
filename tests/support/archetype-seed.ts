const defaultArchetypeSeed = 20261209;
const maxArchetypeSeed = 0xffffffff;

export type SeededRandom = {
  readonly seed: number;
  readonly nextUint32: () => number;
  readonly nextInt: (exclusiveMax: number) => number;
  readonly pick: <T>(items: readonly T[]) => T;
};

export function resolveArchetypeSeed(): number {
  const raw = process.env["ARCHETYPE_PROPERTY_SEED"];
  if (raw === undefined) return defaultArchetypeSeed;
  const trimmed = raw.trim();
  const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed > maxArchetypeSeed) {
    throw new Error(
      `Invalid ARCHETYPE_PROPERTY_SEED ${JSON.stringify(raw)}. Repair: Pass a non-negative integer seed between 0 and ${String(maxArchetypeSeed)} or unset ARCHETYPE_PROPERTY_SEED.`,
    );
  }
  return parsed;
}

export function createSeededRandom(seed: number): SeededRandom {
  let state = seed >>> 0;
  const nextUint32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return (mixed ^ (mixed >>> 14)) >>> 0;
  };
  const nextInt = (exclusiveMax: number): number =>
    exclusiveMax <= 1 ? 0 : nextUint32() % exclusiveMax;
  const pick = <T>(items: readonly T[]): T => {
    const chosen = items[nextInt(items.length)];
    if (chosen === undefined) {
      throw new Error("Cannot pick from an empty array.");
    }
    return chosen;
  };
  return { seed: seed >>> 0, nextUint32, nextInt, pick };
}

export function seedFailureLabel(seed: number, testFile: string): string {
  return `seed=${String(seed)} (rerun: ARCHETYPE_PROPERTY_SEED=${String(seed)} bun test ${testFile})`;
}
