import type { FamilyField } from "../../../family-table/rules.ts";
import { routeFromCommandIdentity } from "../../../shared/text/rules.ts";

export type HeaderFieldWriter =
  | { readonly kind: "command"; readonly commandIdentity: string }
  | { readonly kind: "owner-confirmed" };

export function writerRefusalReason(input: {
  readonly descriptor: FamilyField | undefined;
  readonly writer: HeaderFieldWriter;
}): string | null {
  const { descriptor, writer } = input;
  if (descriptor?.writer === undefined) return null;
  if (writer.kind === "owner-confirmed") {
    if (descriptor.writer === "owner") return null;
    return `only "${descriptor.writer}" may write it (owner-confirmed edit cannot overwrite command-owned field).`;
  }
  if (
    descriptor.writer === writer.commandIdentity ||
    descriptor.writer === routeFromCommandIdentity(writer.commandIdentity)
  ) {
    return null;
  }
  return `only "${descriptor.writer}" may write it (caller is "${writer.commandIdentity}").`;
}
