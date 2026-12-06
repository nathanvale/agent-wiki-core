import type { SecretReadOutcome } from "./party-key-secret.ts";

type PartyKeyPromptOptions = {
  readonly kind: "phone" | "email" | "name";
  readonly defaultCallingCode?: string;
  readonly readSecret: () => Promise<SecretReadOutcome> | SecretReadOutcome;
  readonly readHandle: () => Promise<string>;
  readonly writeStdout: (text: string) => void;
  readonly writeStderr: (text: string) => void;
};

export async function runPartyKeyPrompt(
  options: PartyKeyPromptOptions,
): Promise<number> {
  void options;
  return 1;
}
