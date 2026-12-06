export function textRefusal(value: string, key: string): string | null {
  if (value.isWellFormed()) return null;
  return `Key "${key}" contains a lone surrogate. Repair: remove or replace the unpaired UTF-16 surrogate in "${key}" and try again.`;
}
