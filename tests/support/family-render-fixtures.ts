import { expect } from "bun:test";
import { readObject, readString } from "./json.ts";

export function templateLinesForPlainCoverage(
  value: unknown,
): readonly string[] {
  return typeof value === "string" ? value.split("\n") : [];
}

export function parseFrontmatterBlock(
  template: string,
): Record<string, unknown> {
  const lines = template.split("\n");
  expect(lines[0]).toBe("---");
  const closing = lines.indexOf("---", 1);
  expect(closing).toBeGreaterThan(1);
  const parsed: unknown = Bun.YAML.parse(lines.slice(1, closing).join("\n"));
  return readObject(parsed, "parsed frontmatter", (record) => record);
}

export function readRenderedTemplate(
  data: unknown,
  label = "render data",
): string {
  const record = readObject(data, label, (entry) => entry);
  return readString(record["template"], "template");
}

export function expectDomainRefusal(
  run: {
    readonly exitCode: number;
    readonly envelope: {
      readonly message: string;
      readonly result: { readonly causeCode: string };
    };
  },
  fragments: readonly string[],
) {
  expect(run.exitCode, run.envelope.message).toBe(3);
  expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
  for (const fragment of fragments) {
    expect(run.envelope.message).toContain(fragment);
  }
}

export const multiFamilyTable = {
  baseTag: "example-wiki",
  discoveryTags: ["travel", "home"],
  tagLimit: 2,
  summaryMaxLength: 200,
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/inbox/", "wiki/archive/"],
  reservedFamilies: { "wiki/areas/": "area" },
  renames: [],
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [
        { name: "status", value: "seed" },
        { name: "updated", value: '"{{date}}"' },
      ],
      headings: [
        {
          name: "Purpose",
          hint: "Why this project matters.",
          optional: false,
        },
        {
          name: "Notes",
          optional: true,
        },
      ],
    },
    {
      family: "topic",
      folder: "wiki/topics/",
      familyFields: [{ name: "scope", value: "general" }],
      headings: [
        {
          name: "Summary",
          hint: "Key points for this topic.",
          optional: false,
        },
      ],
    },
  ],
};

export function expectedProjectTemplateFor(title: string, date: string) {
  return `---
family: project
title: "${title}"
summary: ""
created: "${date}"
tags: [example-wiki]
status: seed
updated: "${date}"
---

# ${title}

## Purpose

<!-- Why this project matters. -->

## Notes
`;
}

export const expectedProjectTemplate = expectedProjectTemplateFor(
  "{{title}}",
  "{{date}}",
);

export const expectedTopicTemplate = `---
family: topic
title: "{{title}}"
summary: ""
created: "{{date}}"
tags: [example-wiki]
scope: general
---

# {{title}}

## Summary

<!-- Key points for this topic. -->
`;

export const nullBaseTagTable = {
  families: [
    {
      family: "note",
      folder: "wiki/notes/",
      headings: [{ name: "Overview", optional: false }],
    },
  ],
};

export const expectedNullBaseTagTemplate = `---
family: note
title: "{{title}}"
summary: ""
created: "{{date}}"
tags: []
---

# {{title}}

## Overview
`;

export const variantFamilyTable = {
  baseTag: "example-wiki",
  families: [
    {
      family: "study",
      folder: "wiki/studies/",
      familyFields: [{ name: "status", value: "seed" }],
      headings: [
        {
          name: "Summary",
          hint: "Short overview.",
          optional: false,
        },
        {
          name: "Context",
          optional: true,
          afterVariants: false,
        },
        {
          name: "Notes",
          hint: "Closing notes.",
          optional: false,
          afterVariants: true,
        },
        {
          name: "Sources",
          optional: true,
          afterVariants: true,
        },
      ],
      variants: [
        {
          name: "field",
          headings: [
            { name: "Site", hint: "Where observations happened." },
            { name: "Observations" },
          ],
        },
        {
          name: "desk",
          headings: [{ name: "References", hint: "Primary sources read." }],
        },
      ],
    },
  ],
};

export function expectedFieldVariantTemplateFor(title: string, date: string) {
  return `---
family: study
title: "${title}"
summary: ""
created: "${date}"
tags: [example-wiki]
variant: field
status: seed
---

# ${title}

## Summary

<!-- Short overview. -->

## Context

## Site

<!-- Where observations happened. -->

## Observations

## Notes

<!-- Closing notes. -->

## Sources
`;
}

export const expectedFieldVariantTemplate = expectedFieldVariantTemplateFor(
  "{{title}}",
  "{{date}}",
);

export const expectedDeskVariantTemplate = `---
family: study
title: "{{title}}"
summary: ""
created: "{{date}}"
tags: [example-wiki]
variant: desk
status: seed
---

# {{title}}

## Summary

<!-- Short overview. -->

## Context

## References

<!-- Primary sources read. -->

## Notes

<!-- Closing notes. -->

## Sources
`;

export const baselinePlainFromMainF470c77 = [
  "Rendered 2 family templates from family-table.json.",
  "{",
  '  "familyTemplates": {',
  '    "templates/project.md": "---\\nfamily: project\\ntitle: \\"{{title}}\\"\\nsummary: \\"\\"\\ncreated: \\"{{date}}\\"\\ntags: [example-wiki]\\nstatus: seed\\nupdated: \\"{{date}}\\"\\n---\\n\\n# {{title}}\\n\\n## Purpose\\n\\n<!-- Why this project matters. -->\\n\\n## Notes\\n",',
  '    "templates/topic.md": "---\\nfamily: topic\\ntitle: \\"{{title}}\\"\\nsummary: \\"\\"\\ncreated: \\"{{date}}\\"\\ntags: [example-wiki]\\nscope: general\\n---\\n\\n# {{title}}\\n\\n## Summary\\n\\n<!-- Key points for this topic. -->\\n"',
  "  }",
  "}",
  "",
].join("\n");

export const baselineDataFromMainF470c77 = {
  familyTemplates: {
    "templates/project.md": expectedProjectTemplate,
    "templates/topic.md": expectedTopicTemplate,
  },
} as const;

export const longFamilyTable = {
  baseTag: "example-wiki",
  families: [
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [{ name: "status", value: "seed" }],
      headings: Array.from({ length: 40 }, (_, index) => {
        const number = String(index + 1).padStart(2, "0");
        return {
          name: `Section ${number}`,
          hint: `Notes and evidence recorded for section ${number} of this project.`,
          optional: false,
        };
      }),
    },
  ],
};

export const personOmitsTitleTable = {
  baseTag: "example-wiki",
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      recordIdRequired: true,
      headings: [{ name: "Overview", optional: false }],
    },
  ],
};

export function expectedPersonTemplateFor(date: string) {
  return `---
family: person
summary: ""
created: "${date}"
tags: [example-wiki]
record_id: ""
---

## Overview
`;
}

export function singleHeadingHintTable(hint: string) {
  return {
    baseTag: "example-wiki",
    families: [
      {
        family: "project",
        folder: "wiki/projects/",
        headings: [{ name: "Notes", hint, optional: false }],
      },
    ],
  };
}

export const placeholderFamilyTable = {
  baseTag: "example-wiki",
  families: [
    {
      family: "study",
      folder: "wiki/studies/",
      familyFields: [
        { name: "display_title", value: '"{{title}}"' },
        { name: "caption", value: '"{{title}} ({{date}})"' },
        { name: "plain_title", value: "{{title}}" },
        { name: "single_quoted", value: "'{{title}}'" },
        { name: "labels", value: '["{{title}}", "{{date}}"]' },
      ],
      headings: [
        {
          name: "Overview",
          hint: "Overview of {{title}} on {{date}}.",
          optional: false,
        },
        {
          name: "Follow-up",
          hint: "Follow-up for {{title}} ({{date}}).",
          optional: true,
          afterVariants: true,
        },
      ],
      variants: [
        {
          name: "field",
          headings: [
            {
              name: "Site",
              hint: "Site log for {{title}} recorded {{date}}.",
            },
            {
              name: "Boundary",
              hint: "Check {{title}}> on {{date}}.",
            },
          ],
        },
      ],
    },
  ],
};

export const specialHeaderTitles = [
  'Say "hi" \\ C:\\notes\\a',
  "Trailing backslash \\",
  "\"Double\" and 'single' quotes",
  "Colon: [bracket] {brace} # hash",
  "true",
  "null",
  "Report for {{date}} and {{title}}",
] as const;

export const specialFieldTitles = [
  "Garden Shed",
  'Say "hi" \\ C:\\notes\\a',
  'Bob\'s "Note" \\ path',
  "Colon: [bracket] {brace} # hash",
  "Report for {{date}} and {{title}}",
] as const;

export const specialHintTitles = [
  "River Survey",
  "Close --> early",
  "Bang --!> and <!-- open",
  "Nested <!----> arrows --->",
  "Report for {{date}} --> {{title}}",
  "Tail --",
] as const;
