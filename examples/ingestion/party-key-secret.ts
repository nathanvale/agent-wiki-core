type SecretReadFailure = "missing" | "unreadable" | "permissions" | "format";

export type SecretReadOutcome =
  | { readonly ok: true; readonly secret: Uint8Array }
  | { readonly ok: false; readonly reason: SecretReadFailure };

type KeychainSecretGet = (options: {
  readonly service: string;
  readonly name: string;
}) => Promise<string | null>;

type KeychainSecretOptions = {
  readonly service: string;
  readonly name: string;
  readonly get?: KeychainSecretGet;
};

export function decodePartyKeySecret(_text: string): SecretReadOutcome {
  return { ok: false, reason: "format" };
}

export async function readPartyKeySecretFromKeychain(
  options: KeychainSecretOptions,
): Promise<SecretReadOutcome> {
  const get =
    options.get ??
    ((request: { readonly service: string; readonly name: string }) =>
      Bun.secrets.get(request));
  const value = await get({ service: options.service, name: options.name });
  if (value === null) return { ok: false, reason: "missing" };
  return decodePartyKeySecret(value);
}

export function readPartyKeySecretFromFile(
  _filePath: string,
): SecretReadOutcome {
  return { ok: false, reason: "unreadable" };
}
