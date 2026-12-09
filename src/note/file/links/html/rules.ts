import {
  type RelativeLinkContext,
  updateRelativeLinkPath,
} from "../path/rules.ts";

const attributeNameStartPattern = /^[a-zA-Z_:]/;
const attributeNameCharPattern = /^[a-zA-Z0-9_.:-]/;
const unquotedValueStopPattern = /^[\s"'=<>`]/;
const htmlQuoteRequiredPattern = /[\s"'=<>`]/;

function formatHtmlAttributeValue(destination: string, quote: string): string {
  if (quote === '"') {
    return `"${destination.replaceAll('"', "&quot;")}"`;
  }
  if (quote === "'") {
    return `'${destination.replaceAll("'", "&#39;")}'`;
  }
  if (htmlQuoteRequiredPattern.test(destination)) {
    return `"${destination.replaceAll('"', "&quot;")}"`;
  }
  return destination;
}

type HtmlLinkOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "ok"; readonly text: string; readonly nextIndex: number }
  | { readonly kind: "refused"; readonly destination: string };

function isHorizontalSpace(ch: string | undefined): boolean {
  return ch === " " || ch === "\t";
}

function skipSpace(text: string, start: number, limit: number): number {
  let index = start;
  while (index < limit && isHorizontalSpace(text[index])) {
    index += 1;
  }
  return index;
}

function findAnchorTagEnd(line: string, openIndex: number): number | null {
  const tagChar = line[openIndex + 1];
  if (tagChar !== "a" && tagChar !== "A") return null;
  if (!isHorizontalSpace(line[openIndex + 2])) return null;
  let index = openIndex + 3;
  let quote: string | null = null;
  while (index < line.length) {
    const ch = line[index];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return index;
    }
    index += 1;
  }
  return null;
}

function readAttributeNameEnd(
  tag: string,
  start: number,
  limit: number,
): number {
  let index = start;
  while (index < limit && attributeNameCharPattern.test(tag[index] ?? "")) {
    index += 1;
  }
  return index;
}

function readAttributeValue(input: {
  readonly tag: string;
  readonly start: number;
  readonly limit: number;
}): {
  readonly rawValue: string;
  readonly quote: string;
  readonly end: number;
} | null {
  const { tag, start, limit } = input;
  if (start >= limit) return null;
  const opener = tag[start];
  if (opener === '"' || opener === "'") {
    const close = tag.indexOf(opener, start + 1);
    if (close === -1 || close >= limit) return null;
    return {
      rawValue: tag.slice(start + 1, close),
      quote: opener,
      end: close + 1,
    };
  }
  let end = start;
  while (end < limit && !unquotedValueStopPattern.test(tag[end] ?? "")) {
    end += 1;
  }
  if (end === start) return null;
  return { rawValue: tag.slice(start, end), quote: "", end };
}

function updateHtmlLinkTag(input: {
  readonly tag: string;
  readonly context: RelativeLinkContext;
}):
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "refused"; readonly destination: string } {
  const { tag, context } = input;
  const limit = tag.length - 1;
  let output = tag.slice(0, 2);
  let pos = 2;
  while (pos < limit) {
    const attrStart = skipSpace(tag, pos, limit);
    output += tag.slice(pos, attrStart);
    pos = attrStart;
    if (pos >= limit) break;
    if (!attributeNameStartPattern.test(tag[pos] ?? "")) {
      output += tag[pos] ?? "";
      pos += 1;
      continue;
    }
    const nameEnd = readAttributeNameEnd(tag, pos, limit);
    const attrName = tag.slice(pos, nameEnd);
    const eqPos = skipSpace(tag, nameEnd, limit);
    if (tag[eqPos] !== "=") {
      output += tag.slice(pos, nameEnd);
      pos = nameEnd;
      continue;
    }
    const valueStart = skipSpace(tag, eqPos + 1, limit);
    const parsed = readAttributeValue({ tag, start: valueStart, limit });
    if (parsed === null) {
      output += tag.slice(pos, valueStart);
      pos = valueStart;
      continue;
    }
    if (attrName.toLowerCase() !== "href") {
      output += tag.slice(pos, parsed.end);
      pos = parsed.end;
      continue;
    }
    const rebased = updateRelativeLinkPath({
      destination: parsed.rawValue,
      context,
    });
    if (rebased.kind === "refused") return rebased;
    output += `${tag.slice(pos, valueStart)}${formatHtmlAttributeValue(rebased.destination, parsed.quote)}`;
    pos = parsed.end;
  }
  return { kind: "ok", text: `${output}>` };
}

export function updateHtmlLinkAt(input: {
  readonly line: string;
  readonly index: number;
  readonly context: RelativeLinkContext;
}): HtmlLinkOutcome {
  const { line, index, context } = input;
  const tagEnd = findAnchorTagEnd(line, index);
  if (tagEnd === null) return { kind: "none" };
  const outcome = updateHtmlLinkTag({
    tag: line.slice(index, tagEnd + 1),
    context,
  });
  if (outcome.kind === "refused") return outcome;
  return { kind: "ok", text: outcome.text, nextIndex: tagEnd + 1 };
}
