import type { StoreRefusalReason } from "../../shared/item-store/rules.ts";
import type { Finding } from "../rules.ts";

export type FamilyFindingsRead =
  | { readonly kind: "findings"; readonly findings: readonly Finding[] }
  | {
      readonly kind: "store-refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    }
  | { readonly kind: "refused"; readonly message: string };

export type FamilyStoreUse = "open" | "closed";
