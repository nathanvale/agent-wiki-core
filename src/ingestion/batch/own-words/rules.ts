import type { IngestionDeclarations } from "../../rules.ts";
import type { BatchFindingKind } from "../findings/rules.ts";

export const ownWordsParserOnlyRule =
  "only items from the declared ownWordsSource carry text";

type ItemTextFindingInput = {
  readonly rawText: unknown;
  readonly kindRule: IngestionDeclarations["kinds"][string] | null;
  readonly batchSource: string | null;
  readonly ownWordsSource: string | undefined;
  readonly validText: (raw: unknown) => string | null;
};

export function itemTextFinding(
  input: ItemTextFindingInput,
): BatchFindingKind | null {
  if (typeof input.rawText !== "string" || input.kindRule === null) return null;
  if (input.kindRule.text === false) return "text-not-allowed";
  if (
    input.batchSource !== null &&
    input.batchSource !== input.ownWordsSource
  ) {
    return "text-not-own-words";
  }
  const text = input.validText(input.rawText);
  if (text === null) return null;
  return [...text].length > input.kindRule.text.maxCharacters
    ? "text-too-long"
    : null;
}
