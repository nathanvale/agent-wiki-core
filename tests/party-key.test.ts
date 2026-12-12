import { describe, expect, expectTypeOf, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { partyKey } from "agent-wiki-core/ingestion";
import type {
  BatchFinding,
  IngestedItemV1,
  PartyKey,
  PartyKeyOptions,
  PartyKeyOutcome,
} from "agent-wiki-core/ingestion";
import type { BatchFindingKind } from "../src/ingestion/batch/findings/rules.ts";
import type {
  ItemSubject,
  itemSubjectOf,
} from "../src/shared/item-store/item-subject.ts";
import type { PeopleListRow } from "../src/shared/item-store/people-list.ts";
import type { ItemStoreContents } from "../src/shared/item-store/read.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { root } from "./support/wiki.ts";

const fixedSecret = new Uint8Array(
  Array.from({ length: 32 }, (_, index) => index),
);
const otherSecret = new Uint8Array([0xff, ...fixedSecret.slice(1)]);

const expectedPhoneKey =
  "pk1_a873f72d1f1a3d55acf3e43245f212956e431f95e01bc9a48598af6472ed68f2";
const expectedOtherPhoneKey =
  "pk1_f45ae0047c6e9360c91cdc6319c56484d43497684fa115446a9217741a94c7b2";
const expectedEmailKey =
  "pk1_ef415f7950033fb6dfd17f790bd003f5803d12f88c22153d7c4d460d5bfbe853";
const expectedShortEmailKey =
  "pk1_2041394ff91c5a145c57fdf513340172ef55e2ea367dbb60f52edee1d34aad59";
const expectedNameKey =
  "pk1_18d56bbf734efc36b07833aa6b1e8739e7c73caf0e16f4008823618229db8e74";

describe("spec H check 1: partyKey canonical forms, HMAC-SHA-256 oracle, bounds and refusals", () => {
  test("every spelling of one fictional phone number gives the recorded expected key", () => {
    const spellings = [
      "+61491570156",
      "+61 491 570 156",
      "+61 (491) 570.156",
      "+61-491-570-156",
      "0061 491-570-156",
      "0491 570 156",
      "0491-570-156",
      "491 570 156",
    ];
    for (const handle of spellings) {
      const result = partyKey({
        kind: "phone",
        handle,
        defaultCallingCode: "+61",
        secret: fixedSecret,
      });
      expect<unknown>(result).toEqual({ ok: true, key: expectedPhoneKey });
    }
  });

  test("different number and different secret each give a different key", () => {
    const otherNumber = partyKey({
      kind: "phone",
      handle: "+61 491 570 157",
      defaultCallingCode: "+61",
      secret: fixedSecret,
    });
    expect<unknown>(otherNumber).toEqual({
      ok: true,
      key: expectedOtherPhoneKey,
    });
    expect(otherNumber).toMatchObject({ ok: true });
    expect<unknown>(otherNumber).toEqual(
      expect.not.objectContaining({ key: expectedPhoneKey }),
    );

    const withOtherSecret = partyKey({
      kind: "phone",
      handle: "+61491570156",
      defaultCallingCode: "+61",
      secret: otherSecret,
    });
    expect(withOtherSecret.ok).toBe(true);
    if (withOtherSecret.ok) {
      expect(String(withOtherSecret.key)).not.toBe(expectedPhoneKey);
      expect(withOtherSecret.key).toMatch(/^pk1_[0-9a-f]{64}$/);
    }
  });

  test("every casing and padding of one email address and one user name gives the recorded expected key", () => {
    for (const handle of [
      "ada.example@example.com",
      "Ada.Example@Example.COM",
      "  ADA.EXAMPLE@example.com  ",
    ]) {
      expect<unknown>(
        partyKey({ kind: "email", handle, secret: fixedSecret }),
      ).toEqual({ ok: true, key: expectedEmailKey });
    }
    for (const handle of ["ada_example", "Ada_Example", "  ADA_EXAMPLE  "]) {
      expect<unknown>(
        partyKey({ kind: "name", handle, secret: fixedSecret }),
      ).toEqual({ ok: true, key: expectedNameKey });
    }
  });

  test("surrounding whitespace including trailing newlines is trimmed before control-character checks, while interior control characters are refused with no echo", () => {
    for (const handle of [
      "ada@example.com",
      "ada@example.com\n",
      "  Ada@Example.com ",
      "\tAda@Example.com\r\n",
    ]) {
      expect<unknown>(
        partyKey({ kind: "email", handle, secret: fixedSecret }),
      ).toEqual({ ok: true, key: expectedShortEmailKey });
    }
    for (const handle of [
      "ada_example\n",
      "\tAda_Example\r\n",
      "  ada_example\r",
    ]) {
      expect<unknown>(
        partyKey({ kind: "name", handle, secret: fixedSecret }),
      ).toEqual({ ok: true, key: expectedNameKey });
    }

    for (const control of [
      "\u0000",
      "\u0007",
      "\t",
      "\n",
      "\r",
      "\u001f",
      "\u007f",
    ]) {
      const interiorEmail = `ada${control}@example.com`;
      const emailRefusal = partyKey({
        kind: "email",
        handle: interiorEmail,
        secret: fixedSecret,
      });
      expect(emailRefusal).toEqual({ ok: false, unusable: "handle" });
      expectNoLeak(JSON.stringify(emailRefusal), [
        interiorEmail,
        "ada",
        "example.com",
      ]);

      const interiorName = `ada${control}example`;
      const nameRefusal = partyKey({
        kind: "name",
        handle: interiorName,
        secret: fixedSecret,
      });
      expect(nameRefusal).toEqual({ ok: false, unusable: "handle" });
      expectNoLeak(JSON.stringify(nameRefusal), [interiorName, "ada"]);
    }
  });

  test("phone digit bounds (7 vs 8 and 15 vs 16) and secret byte bound (31 vs 32)", () => {
    const sevenDigits = partyKey({
      kind: "phone",
      handle: "+1234567",
      defaultCallingCode: "+61",
      secret: fixedSecret,
    });
    expect(sevenDigits).toEqual({ ok: false, unusable: "handle" });

    const eightDigits = partyKey({
      kind: "phone",
      handle: "+12345678",
      defaultCallingCode: "+61",
      secret: fixedSecret,
    });
    expect(eightDigits.ok).toBe(true);

    const fifteenDigits = partyKey({
      kind: "phone",
      handle: "+123456789012345",
      defaultCallingCode: "+61",
      secret: fixedSecret,
    });
    expect(fifteenDigits.ok).toBe(true);

    const sixteenDigits = partyKey({
      kind: "phone",
      handle: "+1234567890123456",
      defaultCallingCode: "+61",
      secret: fixedSecret,
    });
    expect(sixteenDigits).toEqual({ ok: false, unusable: "handle" });

    const shortSecret = partyKey({
      kind: "phone",
      handle: "+61491570156",
      defaultCallingCode: "+61",
      secret: fixedSecret.slice(0, 31),
    });
    expect(shortSecret).toEqual({ ok: false, unusable: "secret" });

    const exactSecret = partyKey({
      kind: "phone",
      handle: "+61491570156",
      defaultCallingCode: "+61",
      secret: fixedSecret,
    });
    expect<unknown>(exactSecret).toEqual({ ok: true, key: expectedPhoneKey });
  });

  test("each refusal condition fails alone with no handle or secret echoed", () => {
    const unusablePhone = "not-a-phone-0491570156";
    const phoneRefusal = partyKey({
      kind: "phone",
      handle: unusablePhone,
      defaultCallingCode: "+61",
      secret: fixedSecret,
    });
    expect(phoneRefusal).toEqual({ ok: false, unusable: "handle" });
    expectNoLeak(JSON.stringify(phoneRefusal), [unusablePhone, "0491570156"]);

    const unusableEmail = "ada-no-at-sign.example.com";
    const emailRefusal = partyKey({
      kind: "email",
      handle: unusableEmail,
      secret: fixedSecret,
    });
    expect(emailRefusal).toEqual({ ok: false, unusable: "handle" });
    expectNoLeak(JSON.stringify(emailRefusal), [unusableEmail]);

    const unusableName = "   ";
    const nameRefusal = partyKey({
      kind: "name",
      handle: unusableName,
      secret: fixedSecret,
    });
    expect(nameRefusal).toEqual({ ok: false, unusable: "handle" });

    const secretRefusal = partyKey({
      kind: "email",
      handle: "ada.example@example.com",
      secret: new Uint8Array(31),
    });
    expect(secretRefusal).toEqual({ ok: false, unusable: "secret" });
    expectNoLeak(JSON.stringify(secretRefusal), ["ada.example@example.com"]);
  });

  function decoratedPhone(body: string, sep: string): string {
    if (sep === "(") {
      return `+${body.slice(0, 2)}(${body.slice(2, 5)})${body.slice(5)}`;
    }
    if (sep === ")") return `00${body.slice(0, 2)} ${body.slice(2)}`;
    return `+${body.slice(0, 2)}${sep}${body.slice(2, 5)}${sep}${body.slice(5)}`;
  }

  test("generated class of phone spellings and lengths obeys the canonical rule", () => {
    const separators = ["", " ", "-", ".", "(", ")"];
    for (let digits = 6; digits <= 17; digits += 1) {
      const body = "12345678901234567".slice(0, digits);
      const base = partyKey({
        kind: "phone",
        handle: `+${body}`,
        defaultCallingCode: "+61",
        secret: fixedSecret,
      });
      expect(base.ok).toBe(digits >= 8 && digits <= 15);
      if (!base.ok) continue;
      for (const sep of separators) {
        expect(
          partyKey({
            kind: "phone",
            handle: decoratedPhone(body, sep),
            defaultCallingCode: "+61",
            secret: fixedSecret,
          }),
        ).toEqual(base);
      }
    }
  });

  test("unknown kind from an untyped caller is refused as unusable handle", () => {
    const unknownKindInput: unknown = {
      kind: "fax",
      handle: "ada_example",
      secret: fixedSecret,
    };
    const outcome: unknown = Reflect.apply(partyKey, undefined, [
      unknownKindInput,
    ]);
    expect(outcome).toEqual({ ok: false, unusable: "handle" });
  });

  test("lone surrogates are refused as unusable handle while a valid surrogate pair still gives a key", () => {
    const loneHigh = String.fromCharCode(0xd800);
    const loneLow = String.fromCharCode(0xdc00);
    for (const bad of [
      `ada${loneHigh}`,
      `ada${loneLow}`,
      `${loneLow}${loneHigh}`,
    ]) {
      expect(
        partyKey({ kind: "name", handle: bad, secret: fixedSecret }),
      ).toEqual({ ok: false, unusable: "handle" });
      expect(
        partyKey({
          kind: "email",
          handle: `${bad}@example.com`,
          secret: fixedSecret,
        }),
      ).toEqual({ ok: false, unusable: "handle" });
    }
    const withEmoji = partyKey({
      kind: "name",
      handle: "ada_\u{1F642}",
      secret: fixedSecret,
    });
    expect(withEmoji.ok).toBe(true);
    if (withEmoji.ok) {
      expect(withEmoji.key).toMatch(/^pk1_[0-9a-f]{64}$/);
    }
  });
});

describe("spec H check 10: public surface, PartyKey brand and synchronous types", () => {
  test("recorded-surface.json lists partyKey on ./ingestion", () => {
    const surfaceText = readFileSync(
      join(root, "recorded-surface.json"),
      "utf8",
    );
    const parsed: unknown = JSON.parse(surfaceText);
    expect(typeof parsed).toBe("object");
    expect(surfaceText).toContain("partyKey");
  });

  test("PartyKey is branded, partyKey is synchronous, options are tagged by kind, and batch types carry new fields and findings", () => {
    expectTypeOf<string>().not.toExtend<PartyKey>();
    expectTypeOf<PartyKey>().toExtend<string>();
    expectTypeOf<PeopleListRow["party"]>().toEqualTypeOf<PartyKey>();
    expectTypeOf<
      Extract<
        ItemStoreContents["items"][number]["subject"],
        { readonly kind: "party" }
      >["party"]
    >().toEqualTypeOf<PartyKey>();
    expectTypeOf<
      Extract<
        NonNullable<ReturnType<typeof itemSubjectOf>>,
        { readonly kind: "party" }
      >["party"]
    >().toEqualTypeOf<PartyKey>();
    expectTypeOf<
      Extract<ItemSubject, { readonly kind: "party" }>["party"]
    >().toEqualTypeOf<PartyKey>();
    expectTypeOf<
      ReturnType<typeof partyKey>
    >().toEqualTypeOf<PartyKeyOutcome>();
    expectTypeOf<PartyKeyOutcome>().not.toExtend<PromiseLike<unknown>>();

    expectTypeOf<{
      readonly kind: "phone";
      readonly handle: string;
      readonly defaultCallingCode: string;
      readonly secret: Uint8Array;
    }>().toExtend<PartyKeyOptions>();
    expectTypeOf<{
      readonly kind: "email";
      readonly handle: string;
      readonly secret: Uint8Array;
    }>().toExtend<PartyKeyOptions>();
    expectTypeOf<{
      readonly kind: "name";
      readonly handle: string;
      readonly secret: Uint8Array;
    }>().toExtend<PartyKeyOptions>();

    expectTypeOf<IngestedItemV1["record"]>().toEqualTypeOf<
      string | undefined
    >();
    expectTypeOf<IngestedItemV1["party"]>().toEqualTypeOf<string | undefined>();

    expectTypeOf<string>().not.toExtend<BatchFindingKind>();
    expectTypeOf<
      "item-subject" | "no-subject" | "party-not-listed" | "duplicate-party"
    >().toExtend<BatchFindingKind>();
    expectTypeOf<BatchFindingKind>().toExtend<BatchFinding["kind"]>();
    const findingKinds: readonly BatchFindingKind[] = [
      "item-subject",
      "no-subject",
      "party-not-listed",
      "duplicate-party",
    ];
    expect(findingKinds).toHaveLength(4);
  });
});
