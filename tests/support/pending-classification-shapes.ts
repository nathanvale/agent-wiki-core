import type { HeaderFieldWrite } from "agent-wiki-core/notes";

export type BlockAppearanceKind = "draft" | "approved" | "command";

export type BaseBlockSpec = {
  readonly key: string;
  readonly appearance: BlockAppearanceKind;
  readonly body: string;
};

export type PutBlockSpec = {
  readonly key: string;
  readonly appearance: BlockAppearanceKind;
  readonly body: string;
};

export type SequenceShape = {
  readonly id: string;
  readonly base: readonly BaseBlockSpec[];
  readonly puts: readonly PutBlockSpec[];
  readonly removeKeys: readonly string[];
  readonly putOrder: "in-place" | "after-keeps";
  readonly headerFields: readonly HeaderFieldWrite[];
};

export const canonicalSequenceShapes: readonly SequenceShape[] = [
  {
    id: "s1-draft-to-approved-verbatim",
    base: [
      { key: "2027-02 February", appearance: "draft", body: "Same body." },
    ],
    puts: [
      { key: "2027-02 February", appearance: "approved", body: "Same body." },
    ],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s1-draft-to-approved-edited",
    base: [{ key: "2027-02 February", appearance: "draft", body: "Draft v1." }],
    puts: [
      { key: "2027-02 February", appearance: "approved", body: "Approved v2." },
    ],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s1-approved-to-approved",
    base: [
      { key: "2027-02 February", appearance: "approved", body: "Approved v1." },
    ],
    puts: [
      { key: "2027-02 February", appearance: "approved", body: "Approved v2." },
    ],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s1-command-to-command",
    base: [
      { key: "2027-02 February", appearance: "command", body: "Command v1." },
    ],
    puts: [
      { key: "2027-02 February", appearance: "command", body: "Command v2." },
    ],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s1-approved-to-command",
    base: [
      { key: "2027-02 February", appearance: "approved", body: "Approved v1." },
    ],
    puts: [
      { key: "2027-02 February", appearance: "command", body: "Command v2." },
    ],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s1-command-to-draft",
    base: [
      { key: "2027-02 February", appearance: "command", body: "Command v1." },
    ],
    puts: [{ key: "2027-02 February", appearance: "draft", body: "Draft v2." }],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s1-new-approved-with-keep",
    base: [{ key: "2027-02 February", appearance: "command", body: "Keep A." }],
    puts: [
      { key: "2027-03 March", appearance: "approved", body: "New approved B." },
    ],
    removeKeys: [],
    putOrder: "after-keeps",
    headerFields: [],
  },
  {
    id: "s2-draft-approve-with-sibling-inplace",
    base: [
      { key: "2027-02 February", appearance: "draft", body: "Draft K." },
      { key: "2027-03 March", appearance: "command", body: "Sibling D." },
    ],
    puts: [
      { key: "2027-02 February", appearance: "approved", body: "Approved K." },
    ],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s2-draft-approve-with-sibling-after",
    base: [
      { key: "2027-02 February", appearance: "draft", body: "Draft K." },
      { key: "2027-03 March", appearance: "command", body: "Sibling D." },
    ],
    puts: [
      { key: "2027-02 February", appearance: "approved", body: "Approved K." },
    ],
    removeKeys: [],
    putOrder: "after-keeps",
    headerFields: [],
  },
  {
    id: "s2-command-update-with-sibling",
    base: [
      { key: "2027-02 February", appearance: "command", body: "Command v1." },
      { key: "2027-03 March", appearance: "approved", body: "Kept approved." },
    ],
    puts: [
      { key: "2027-02 February", appearance: "command", body: "Command v2." },
    ],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s2-two-puts-approved-and-new-command",
    base: [
      { key: "2027-02 February", appearance: "approved", body: "Approved v1." },
      { key: "2027-03 March", appearance: "command", body: "Sibling." },
    ],
    puts: [
      { key: "2027-02 February", appearance: "approved", body: "Approved v2." },
      { key: "2027-04 April", appearance: "command", body: "New command." },
    ],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s2-two-puts-reversed",
    base: [
      { key: "2027-02 February", appearance: "approved", body: "Approved v1." },
      { key: "2027-03 March", appearance: "command", body: "Sibling." },
    ],
    puts: [
      { key: "2027-04 April", appearance: "command", body: "New command." },
      { key: "2027-02 February", appearance: "approved", body: "Approved v2." },
    ],
    removeKeys: [],
    putOrder: "after-keeps",
    headerFields: [],
  },
  {
    id: "s2-fold-and-update",
    base: [
      { key: "2027-02 February", appearance: "approved", body: "Fold A." },
      { key: "2027-03 March", appearance: "command", body: "Command B v1." },
    ],
    puts: [
      { key: "2027-03 March", appearance: "command", body: "Command B v2." },
    ],
    removeKeys: ["2027-02 February"],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s2-fold-and-new-command",
    base: [
      { key: "2027-02 February", appearance: "command", body: "Fold A." },
      { key: "2027-03 March", appearance: "command", body: "Keep B." },
    ],
    puts: [{ key: "2027-04 April", appearance: "command", body: "New C." }],
    removeKeys: ["2027-02 February"],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s2-fold-and-new-approved",
    base: [
      { key: "2027-02 February", appearance: "approved", body: "Fold A." },
      { key: "2027-03 March", appearance: "command", body: "Keep B." },
    ],
    puts: [
      { key: "2027-04 April", appearance: "approved", body: "New approved C." },
    ],
    removeKeys: ["2027-02 February"],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s3-fold-update-and-keep",
    base: [
      { key: "2027-02 February", appearance: "approved", body: "Fold A." },
      { key: "2027-03 March", appearance: "command", body: "Update B v1." },
      { key: "2027-04 April", appearance: "command", body: "Keep C." },
    ],
    puts: [
      { key: "2027-03 March", appearance: "command", body: "Update B v2." },
    ],
    removeKeys: ["2027-02 February"],
    putOrder: "in-place",
    headerFields: [],
  },
  {
    id: "s3-fold-two-puts",
    base: [
      { key: "2027-02 February", appearance: "command", body: "Fold A." },
      { key: "2027-03 March", appearance: "approved", body: "Approved B v1." },
      { key: "2027-04 April", appearance: "draft", body: "Keep draft C." },
    ],
    puts: [
      { key: "2027-03 March", appearance: "approved", body: "Approved B v2." },
      { key: "2027-05 May", appearance: "command", body: "New command D." },
    ],
    removeKeys: ["2027-02 February"],
    putOrder: "after-keeps",
    headerFields: [],
  },
  {
    id: "s1-command-with-header",
    base: [
      { key: "2027-02 February", appearance: "command", body: "Command v1." },
    ],
    puts: [
      { key: "2027-02 February", appearance: "command", body: "Command v2." },
    ],
    removeKeys: [],
    putOrder: "in-place",
    headerFields: [{ name: "status", value: "updated" }],
  },
  {
    id: "s2-fold-with-header",
    base: [
      { key: "2027-02 February", appearance: "approved", body: "Fold A." },
      { key: "2027-03 March", appearance: "command", body: "Command B v1." },
    ],
    puts: [
      { key: "2027-03 March", appearance: "command", body: "Command B v2." },
    ],
    removeKeys: ["2027-02 February"],
    putOrder: "in-place",
    headerFields: [{ name: "status", value: "updated" }],
  },
];
