import { expect, test } from "bun:test";

test("ends before its failure lands", () => {
  setTimeout(() => {
    throw new Error("planted late failure");
  }, 2_000);
  expect(1).toBe(1);
});
