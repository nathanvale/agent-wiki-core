import { afterAll } from "bun:test";

const lateFailureMilliseconds = 5_000;

afterAll(async () => {
  await Bun.sleep(lateFailureMilliseconds);
}, lateFailureMilliseconds * 2);
