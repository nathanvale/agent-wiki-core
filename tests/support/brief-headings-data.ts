const familyFields = [
  {
    name: "updated",
    valueType: "date",
    required: false,
    writer: "chapter apply",
  },
  {
    name: "status",
    valueType: "text",
    required: true,
    values: ["seed", "active", "archived"],
    writer: "owner",
    value: "active",
  },
  { name: "archetypes", valueType: "list", required: false, writer: "owner" },
  {
    name: "chapter_length",
    valueType: "enum",
    required: false,
    values: ["monthly", "quarterly"],
    writer: "owner",
  },
  {
    name: "last_chapter",
    valueType: "text",
    required: false,
    pattern: "^\\d{4}-(0[1-9]|1[0-2])$",
    writer: "chapter apply",
  },
];

const familyHeadings = [
  { name: "Relationship", optional: true },
  { name: "My notes", optional: true },
];

export const briefHeadingsFamilyTableJson = JSON.stringify(
  {
    baseTag: "wiki",
    discoveryTags: ["trips", "people"],
    tagLimit: 2,
    summaryRequired: true,
    summaryMaxLength: 200,
    createdRequired: true,
    unfiledFolder: null,
    familyFreeFolders: [],
    reservedFamilies: {},
    families: [
      {
        family: "trip",
        folder: "wiki/trips/",
        recordIdRequired: true,
        familyFields,
        headings: familyHeadings,
      },
      {
        family: "person",
        folder: "wiki/people/",
        recordIdRequired: true,
        familyFields,
        headings: familyHeadings,
      },
    ],
  },
  null,
  2,
);

export const briefHeadingsArchetypesJson = JSON.stringify(
  {
    formatVersion: 1,
    lensWording:
      "Use the lens of <BOOK> by <AUTHOR>. First state the book's three core ideas in one line each, then apply them.",
    archetypes: {
      "coastal-drive": {
        version: 1,
        about:
          "Multi-day coastal road loop with ferry crossings and scenic stops.",
        chapterLength: "quarterly",
        privacyLevel: "normal",
        sections: [
          {
            id: "scenic-stops",
            title: "Scenic stops",
            columns: ["Stop", "Notes"],
          },
        ],
        kinds: [
          {
            name: "route-detour",
            means: "A planned or spontaneous detour along the driving route.",
          },
        ],
        questions: ["Which stretch of the route felt easiest to pace?"],
        prompts: ["Are any ferry timetables still unconfirmed?"],
        cues: [{ label: "Route check", kinds: ["route-detour"] }],
        lens: {
          book: "Salt Roads and Ferry Schedules",
          author: "Elowen Carrick",
        },
      },
      "pet-traveller": {
        version: 1,
        about:
          "Travelling with a dog: leash rules, cabin checks and quiet stops.",
        chapterLength: "monthly",
        privacyLevel: "high",
        sections: [
          { id: "pet-rules", title: "Pet rules", columns: ["Place", "Rule"] },
        ],
        kinds: [
          {
            name: "pet-clash",
            means: "Friction over pet access, leashes or cabin rules.",
          },
        ],
        questions: ["Where did pet access work smoothly or need a workaround?"],
        prompts: ["Which cabin bookings still need written pet confirmation?"],
        cues: [{ label: "Pet prep", kinds: ["pet-clash"] }],
        fields: [
          {
            name: "pet_policy",
            means: "Summary of pet access rules for the trip",
            valueType: "text",
            required: false,
            writer: "owner",
            maxLength: 120,
          },
        ],
        lens: {
          book: "Ferries and Four Paws",
          author: "Gideon Halstead",
          grounding: "verify kennel rules before departure",
        },
      },
      "budget-watch": {
        version: 1,
        about: "Tracking fares, lodging rates and shared fuel splits.",
        chapterLength: "monthly",
        privacyLevel: "normal",
        sections: [],
        kinds: [
          {
            name: "fare-shift",
            means: "A fare, toll or lodging price change.",
          },
        ],
        questions: ["Did any booking costs move past the planned range?"],
        cues: [{ label: "Budget", kinds: ["fare-shift"] }],
      },
      "camp-gear": {
        version: 1,
        about: "Packing list, stove fuel and shelter upkeep across stops.",
        chapterLength: "quarterly",
        privacyLevel: "normal",
        sections: [
          {
            id: "packing-list",
            title: "Packing list",
            columns: ["Item", "Status"],
          },
        ],
        kinds: [
          {
            name: "gear-gap",
            means: "A missing or worn piece of travel gear.",
          },
        ],
        questions: [
          "Which piece of gear needs repair or replacement before the next leg?",
        ],
        cues: [{ label: "Pack", kinds: ["gear-gap"] }],
      },
      "rain-plan": {
        version: 1,
        about: "Indoor backup stops and flexible timing when weather turns.",
        chapterLength: "quarterly",
        privacyLevel: "inherit",
        sections: [],
        kinds: [
          {
            name: "weather-switch",
            means: "A swap to an indoor backup stop during rain.",
          },
        ],
        questions: ["Which wet-weather backup worked best?"],
        cues: [{ label: "Backup", kinds: ["weather-switch"] }],
      },
    },
  },
  null,
  2,
);

export const briefHeadingsFixtureNotes: Readonly<Record<string, string>> = {
  "wiki/trips/tasman-loop.md": [
    "---",
    "family: trip",
    'summary: "Autumn coastal loop with the dog, balancing ferry crossings and unhurried coastal walks."',
    'created: "2026-03-01"',
    "tags: [wiki, trips]",
    "record_id: trip_tasman_loop",
    "status: active",
    "archetypes: [coastal-drive, pet-traveller]",
    'pet_policy: "Leash required on coastal trails; cabin deck allows dogs."',
    "---",
    "",
    "## Relationship",
    "",
    "### Before you go",
    "",
    "- **Next:** Morning ferry crossing on 2026-06-05.",
    "- **Pet prep:** Pack the folding water bowl and vaccination card.",
    "",
    "### Standing facts",
    "",
    "| Fact | Value | Since | As of |",
    "| --- | --- | --- | --- |",
    "| Ferry crossing | Morning sailing departs 08:15 from Harbor Pier | 2026-03-10 | 2026-05-01 |",
    "",
    "### Pet rules",
    "",
    "| Place | Rule | Evidence |",
    "| --- | --- | --- |",
    "| Harbor ferry | Dogs allowed on outer deck on short leash | chat:ferry-1 |",
    "",
    "## My notes",
    "",
    "- 12 May 2026: Confirm spare lead and towel in the boot.",
    "",
  ].join("\n"),
  "wiki/trips/ridge-trail.md": [
    "---",
    "family: trip",
    'summary: "Quarterly inland ridge circuit focused on easy day walks and wet-weather backups."',
    'created: "2026-03-05"',
    "tags: [wiki, trips]",
    "record_id: trip_ridge_trail",
    "status: active",
    "archetypes: [coastal-drive, rain-plan]",
    "---",
    "",
    "## Relationship",
    "",
    "### Before you go",
    "",
    "- **Next:** Pick up trail maps before the July weekend.",
    "",
    "## My notes",
    "",
    "- 14 May 2026: Check ridge shelter roof status before departure.",
    "",
  ].join("\n"),
  "wiki/people/ada-mercer.md": [
    "---",
    "family: person",
    'summary: "Ada is a close friend from the neighbourhood pottery studio."',
    'created: "2026-01-10"',
    "tags: [wiki, people]",
    "record_id: person_ada_mercer",
    "status: active",
    "---",
    "",
    "## Relationship",
    "",
    "### The story so far",
    "",
    "- **Next:** Sunday morning coffee at the river market.",
    "",
    "## My notes",
    "",
    "- 14 May 2026: Return the glaze sample book at coffee.",
    "",
  ].join("\n"),
};
