import { readList, readRecord, readString } from "./json.ts";

export const markedPersonTable = {
  baseTag: "example-wiki",
  discoveryTags: ["operations", "people"],
  tagLimit: 2,
  summaryRequired: true,
  summaryMaxLength: 200,
  createdRequired: true,
  noteNames: "title",
  uniqueNoteNames: true,
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [{ name: "updated", value: '"{{date}}"' }],
      headings: [
        { name: "Context", optional: false, plainText: true },
        { name: "Facts", optional: true },
        { name: "Evidence", optional: false, sourceLines: true },
        { name: "My notes", optional: true },
      ],
    },
    {
      family: "research",
      folder: "wiki/research/",
      familyFields: [],
      headings: [
        { name: "Question", optional: false },
        { name: "Answer", optional: false },
        { name: "Evidence", optional: false },
      ],
    },
  ],
};

export function readNoteFileFindings(data: unknown): readonly {
  readonly path: string;
  readonly check: string;
  readonly kind: string;
  readonly detail: string;
}[] {
  const record = readRecord(data, "note file data");
  return readList(record["findings"], "note file findings").map(
    (item, index) => {
      const path = `note file findings[${String(index)}]`;
      const entry = readRecord(item, path);
      return {
        path: readString(entry["path"], `${path}.path`),
        check: readString(entry["check"], `${path}.check`),
        kind: readString(entry["kind"], `${path}.kind`),
        detail: readString(entry["detail"], `${path}.detail`),
      };
    },
  );
}
