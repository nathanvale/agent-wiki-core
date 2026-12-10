import { z } from "zod";
import { ingestionStringShapes } from "../../ingestion/rules.ts";

const sourceNamePattern = new RegExp(ingestionStringShapes.name);

const storeArrivalSchema = z.int().min(0).brand<"StoreArrival">();
const contactSourceNameSchema = z
  .string()
  .regex(sourceNamePattern)
  .brand<"ContactSourceName">();

export type StoreArrival = z.infer<typeof storeArrivalSchema>;
export type ContactSourceName = z.infer<typeof contactSourceNameSchema>;

export const emptyNextCueLine = "- **Next:** Nothing booked yet";

export function parseStoreArrival(value: unknown): StoreArrival | null {
  const parsed = storeArrivalSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseContactSourceName(
  value: unknown,
): ContactSourceName | null {
  const parsed = contactSourceNameSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
