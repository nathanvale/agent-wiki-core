import { afterAll } from "bun:test";

const testEndMilliseconds = 5_000;

afterAll(async () => {
  await Bun.sleep(testEndMilliseconds);
}, testEndMilliseconds * 2);
