import { personNote } from "./ingestion-wiki.ts";

export function noteWithSection(
  recordId: string,
  sectionHeading: string,
  sectionBody: string,
  title = "Ada Example",
): string {
  const base = personNote(recordId, title).trimEnd();
  if (sectionBody === "") {
    return `${base}\n\n## ${sectionHeading}\n`;
  }
  return `${base}\n\n## ${sectionHeading}\n\n${sectionBody}\n`;
}
