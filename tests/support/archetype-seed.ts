const defaultArchetypeSeed = 20261209;
const maxArchetypeSeed = 0xffffffff;

type SeededRandom = {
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

type RawCue = {
  readonly label: string;
  readonly kinds: readonly string[];
};
type RawSection = {
  readonly id: string;
  readonly title: string;
  readonly columns: readonly string[];
};
export type RawArchetype = {
  readonly version: number;
  readonly about: string;
  readonly privacyLevel: "normal" | "high" | "inherit";
  readonly chapterLength?: "monthly" | "quarterly";
  readonly sections: readonly RawSection[];
  readonly kinds: readonly { readonly name: string; readonly means: string }[];
  readonly questions: readonly string[];
  readonly prompts: readonly string[];
  readonly cues: readonly RawCue[];
};

export function oraclePrivacyLevel(
  names: readonly string[],
  entries: Readonly<Record<string, RawArchetype>>,
): "normal" | "high" {
  let high = false;
  for (const name of names) {
    if (entries[name]?.privacyLevel === "high") high = true;
  }
  return high ? "high" : "normal";
}

export function oracleChapterLength(
  names: readonly string[],
  entries: Readonly<Record<string, RawArchetype>>,
  fallback: "monthly" | "quarterly",
): "monthly" | "quarterly" {
  let found: "monthly" | "quarterly" | undefined;
  for (const name of names) {
    const length = entries[name]?.chapterLength;
    if (length === "monthly") return "monthly";
    if (length === "quarterly") found = "quarterly";
  }
  return found ?? fallback;
}

export function oracleDedupedOrder(
  names: readonly string[],
  pick: (entry: RawArchetype) => readonly string[],
  entries: Readonly<Record<string, RawArchetype>>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const entry = entries[name];
    if (entry === undefined) continue;
    for (const item of pick(entry)) {
      if (!seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  return out;
}

function mergeOracleCue(
  order: string[],
  kindsMap: Map<string, string[]>,
  cue: RawCue,
): void {
  const existing = kindsMap.get(cue.label);
  if (existing === undefined) {
    order.push(cue.label);
    kindsMap.set(cue.label, [...new Set(cue.kinds)]);
    return;
  }
  for (const kind of cue.kinds) {
    if (!existing.includes(kind)) existing.push(kind);
  }
}

export function oracleTurnTakenCues(
  names: readonly string[],
  entries: Readonly<Record<string, RawArchetype>>,
): RawCue[] {
  const uniqueNames = [...new Set(names)];
  const maxTurns = uniqueNames.reduce(
    (limit, name) => Math.max(limit, entries[name]?.cues.length ?? 0),
    0,
  );
  const order: string[] = [];
  const kindsMap = new Map<string, string[]>();
  for (let turn = 0; turn < maxTurns; turn += 1) {
    for (const name of uniqueNames) {
      const cue = entries[name]?.cues[turn];
      if (cue !== undefined) mergeOracleCue(order, kindsMap, cue);
    }
  }
  return order.map((label) => ({
    label,
    kinds: kindsMap.get(label) ?? [],
  }));
}

export function generateArchetypePool(
  rng: SeededRandom,
): Readonly<Record<string, RawArchetype>> {
  const levels: readonly ("normal" | "high")[] = ["normal", "high"];
  const lengths: readonly ("monthly" | "quarterly" | "none")[] = [
    "monthly",
    "quarterly",
    "none",
  ];
  const entries: Record<string, RawArchetype> = {
    "inherit-layer": {
      version: 1,
      about: "Layer that inherits privacy level.",
      privacyLevel: "inherit",
      sections: [],
      kinds: [],
      questions: ["What quiet signal showed up?"],
      prompts: ["Any small detail to note?"],
      cues: [{ label: "Check rhythm", kinds: ["rhythm-note"] }],
    },
  };
  for (const label of ["alpha", "beta", "gamma"] as const) {
    const rawLength = rng.pick(lengths);
    const chapterLength = rawLength === "none" ? undefined : rawLength;
    entries[label] = {
      version: 1 + rng.nextInt(4),
      about: `Generated ${label} archetype.`,
      privacyLevel: rng.pick(levels),
      ...(chapterLength === undefined ? {} : { chapterLength }),
      sections: [
        {
          id: `${label}-box`,
          title: `${label.toUpperCase()} Box`,
          columns: ["Item", "Note"],
        },
        { id: "shared-box", title: "Shared Box", columns: ["Item", "Note"] },
      ],
      kinds: [
        { name: `${label}-kind`, means: `Event recorded for ${label}.` },
        { name: "shared-kind", means: "Shared event across archetypes." },
      ],
      questions: [
        `Question one for ${label}?`,
        "Shared generated question?",
        `Question two for ${label}?`,
      ],
      prompts: [`Prompt for ${label}?`],
      cues: [
        { label: `Cue ${label} first`, kinds: [`${label}-kind`] },
        { label: "Shared cue", kinds: [`${label}-kind`] },
      ],
    };
  }
  return entries;
}
