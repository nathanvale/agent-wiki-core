import { createInterface } from "node:readline/promises";
import { partyKey } from "agent-wiki-core/ingestion";
import type { PartyKeyOptions } from "agent-wiki-core/ingestion";
import {
  readPartyKeySecretFromFile,
  readPartyKeySecretFromKeychain,
} from "./party-key-secret.ts";
import type { SecretReadOutcome } from "./party-key-secret.ts";

type HandleKind = PartyKeyOptions["kind"];

type PartyKeyPromptOptions = {
  readonly kind: HandleKind;
  readonly defaultCallingCode?: string | undefined;
  readonly readSecret: () => Promise<SecretReadOutcome> | SecretReadOutcome;
  readonly readHandle: () => Promise<string | null>;
  readonly writeStdout: (text: string) => void;
  readonly writeStderr: (text: string) => void;
};

type CliSettings = {
  readonly kind: HandleKind;
  readonly defaultCallingCode?: string | undefined;
  readonly secretFile?: string | undefined;
  readonly service: string;
  readonly name: string;
};

type CliSettingsOutcome =
  | { readonly ok: true; readonly settings: CliSettings }
  | { readonly ok: false; readonly cause: string };

const callingCodePattern = /^\+[0-9]+$/;
const safeFlagPattern = /^--[a-z][a-z0-9-]*$/;

function isHandleKind(value: string): value is HandleKind {
  return value === "phone" || value === "email" || value === "name";
}

function callingCodeRefusal(
  kind: HandleKind,
  defaultCallingCode: string | undefined,
): string | null {
  if (kind === "phone") {
    if (defaultCallingCode === undefined || defaultCallingCode.length === 0) {
      return "Phone handles require a default calling code. Repair: pass --calling-code with a leading + (for example +61).\n";
    }
    if (!callingCodePattern.test(defaultCallingCode)) {
      return "Invalid default calling code. Repair: pass --calling-code as + followed by one or more digits (for example +61).\n";
    }
    return null;
  }
  if (
    defaultCallingCode !== undefined &&
    !callingCodePattern.test(defaultCallingCode)
  ) {
    return "Invalid default calling code. Repair: pass --calling-code as + followed by one or more digits (for example +61).\n";
  }
  return null;
}

function buildPartyKeyOptions(
  kind: HandleKind,
  handle: string,
  secret: Uint8Array,
  defaultCallingCode: string | undefined,
): PartyKeyOptions | null {
  if (kind === "phone") {
    if (
      defaultCallingCode === undefined ||
      !callingCodePattern.test(defaultCallingCode)
    ) {
      return null;
    }
    return { kind: "phone", handle, defaultCallingCode, secret };
  }
  return { kind, handle, secret };
}

export async function runPartyKeyPrompt(
  options: PartyKeyPromptOptions,
): Promise<number> {
  const callingCodeError = callingCodeRefusal(
    options.kind,
    options.defaultCallingCode,
  );
  if (callingCodeError !== null) {
    options.writeStderr(callingCodeError);
    return 1;
  }

  const secretOutcome = await options.readSecret();
  if (!secretOutcome.ok) {
    options.writeStderr(
      `Secret cannot be read (${secretOutcome.reason}). Repair: store 64 lower-case hexadecimal characters in the keychain or an owner-only file (0600) and run again.\n`,
    );
    return 1;
  }

  const handle = await options.readHandle();
  if (handle === null) {
    options.writeStderr(
      "Handle input closed before an answer arrived. Repair: provide one handle line on standard input and run again.\n",
    );
    return 1;
  }
  const input = buildPartyKeyOptions(
    options.kind,
    handle,
    secretOutcome.secret,
    options.defaultCallingCode,
  );
  if (input === null) {
    options.writeStderr(
      "Phone handles require a default calling code. Repair: pass --calling-code with a leading + (for example +61).\n",
    );
    return 1;
  }

  const outcome = partyKey(input);
  if (!outcome.ok) {
    options.writeStderr(
      `Party key refused (${outcome.unusable}). Repair: supply a valid handle and 32-byte secret and run again.\n`,
    );
    return 1;
  }

  options.writeStdout(`${outcome.key}\n`);
  return 0;
}

type CliFlag = "--calling-code" | "--secret-file" | "--service" | "--name";

function isCliFlag(token: string | undefined): token is CliFlag {
  return (
    token === "--calling-code" ||
    token === "--secret-file" ||
    token === "--service" ||
    token === "--name"
  );
}

function unknownArgumentCause(token: string | undefined): string {
  if (token !== undefined && safeFlagPattern.test(token)) {
    return `Unknown flag ${token}.`;
  }
  if (token !== undefined && token.startsWith("-")) {
    return "Unknown flag.";
  }
  return "Unexpected positional argument.";
}

function parseCliSettings(argv: readonly string[]): CliSettingsOutcome {
  const [rawKind, ...rest] = argv;
  if (rawKind === undefined) {
    return { ok: false, cause: "Missing handle kind argument." };
  }
  if (!isHandleKind(rawKind)) {
    return { ok: false, cause: "Invalid handle kind argument." };
  }

  const values: Partial<Record<CliFlag, string>> = {};
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    if (!isCliFlag(flag)) {
      return { ok: false, cause: unknownArgumentCause(flag) };
    }
    const value = rest[index + 1];
    if (value === undefined) {
      return { ok: false, cause: `Missing value for ${flag}.` };
    }
    values[flag] = value;
  }

  return {
    ok: true,
    settings: {
      kind: rawKind,
      defaultCallingCode: values["--calling-code"],
      secretFile: values["--secret-file"],
      service: values["--service"] ?? "example-wiki",
      name: values["--name"] ?? "party-key-secret",
    },
  };
}

function errorCodeOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const code: unknown = Reflect.get(error, "code");
  return typeof code === "string" ? code : null;
}

async function promptForHandle(): Promise<string | null> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  const controller = new AbortController();
  let answered = false;
  const onClose = (): void => {
    if (!answered) controller.abort();
  };
  rl.once("close", onClose);
  try {
    const answer = await rl.question("Handle: ", {
      signal: controller.signal,
    });
    answered = true;
    return answer;
  } catch (error) {
    const code = errorCodeOf(error);
    if (
      controller.signal.aborted ||
      code === "ABORT_ERR" ||
      code === "ERR_USE_AFTER_CLOSE"
    ) {
      return null;
    }
    throw error;
  } finally {
    rl.off("close", onClose);
    rl.close();
  }
}

async function main(): Promise<void> {
  const parsed = parseCliSettings(process.argv.slice(2));
  if (!parsed.ok) {
    process.stderr.write(
      `${parsed.cause} Repair: pass a handle kind (phone, email or name) and supported flags with values.\nUsage: party-key-prompt.ts <phone|email|name> [--calling-code <code: +61>] [--secret-file <path>] [--service <name>] [--name <name>]\n`,
    );
    process.exitCode = 2;
    return;
  }

  const { secretFile, service, name } = parsed.settings;
  const code = await runPartyKeyPrompt({
    kind: parsed.settings.kind,
    defaultCallingCode: parsed.settings.defaultCallingCode,
    readSecret: () =>
      secretFile === undefined
        ? readPartyKeySecretFromKeychain({ service, name })
        : readPartyKeySecretFromFile(secretFile),
    readHandle: promptForHandle,
    writeStdout: (text) => {
      process.stdout.write(text);
    },
    writeStderr: (text) => {
      process.stderr.write(text);
    },
  });
  process.exitCode = code;
}

if (import.meta.main) {
  await main();
}
