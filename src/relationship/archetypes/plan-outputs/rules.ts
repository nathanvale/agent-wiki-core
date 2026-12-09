import type {
  ArchetypeCue,
  ArchetypeField,
  ArchetypeLens,
} from "../table/rules.ts";

export type PlanCue = {
  readonly label: string;
  readonly kinds: readonly string[];
};

export type PlanLens = {
  readonly book: string;
  readonly author: string;
  readonly wording: string;
  readonly grounding: string | null;
};

const openingCue: PlanCue = { label: "Next", kinds: [] };
const closingCue: PlanCue = { label: "Open loop", kinds: [] };

export function planCuesFor(input: {
  readonly composedCues: readonly ArchetypeCue[];
}): readonly PlanCue[] {
  return [
    openingCue,
    ...input.composedCues.map((cue) => ({
      label: cue.label,
      kinds: [...cue.kinds],
    })),
    closingCue,
  ];
}

function renderLensWording(lensWording: string, lens: ArchetypeLens): string {
  return lensWording.replace(/<BOOK>|<AUTHOR>/g, (token) =>
    token === "<BOOK>" ? lens.book : lens.author,
  );
}

export function planLensesFor(input: {
  readonly composedLenses: readonly ArchetypeLens[];
  readonly lensWording?: string;
}): readonly PlanLens[] {
  const lensWording = input.lensWording ?? "";
  return input.composedLenses.map((lens) => ({
    book: lens.book,
    author: lens.author,
    wording: renderLensWording(lensWording, lens),
    grounding: lens.grounding ?? null,
  }));
}

export function planArchetypeFieldsFor(input: {
  readonly composedFields: readonly ArchetypeField[];
}): readonly ArchetypeField[] {
  return [...input.composedFields];
}
