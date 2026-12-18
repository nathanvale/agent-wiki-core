type StrictDecodeResult =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "not-utf8"; readonly cause: TypeError };

type StrictDecodeOptions = {
  readonly stripByteOrderMark?: true;
};

const strictUtf8Decoder = new TextDecoder("utf-8", {
  fatal: true,
  ignoreBOM: true,
});

export function decodeUtf8(
  bytes: Uint8Array,
  options?: StrictDecodeOptions,
): StrictDecodeResult {
  try {
    const text = strictUtf8Decoder.decode(bytes);
    if (options?.stripByteOrderMark === true && text.startsWith("\uFEFF")) {
      return { kind: "ok", text: text.slice(1) };
    }
    return { kind: "ok", text };
  } catch (error) {
    if (error instanceof TypeError) {
      return { kind: "not-utf8", cause: error };
    }
    throw error;
  }
}
