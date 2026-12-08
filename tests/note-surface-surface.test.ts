import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sectionAccessFor, wikiCoreFor } from "agent-wiki-core/commands";
import type { WikiCoreOptions } from "agent-wiki-core/commands";
import type { Check } from "agent-wiki-core/family";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import {
  intentKeyFor,
  nativeBlockHandle,
  preparedPublication,
  publishSection,
  readSection,
  surfaceRevision,
} from "agent-wiki-core/notes";
import type {
  BlockAppearance,
  BlockEntry,
  BlockKey,
  BlockReplacement,
  EverydayPrivacyLevel,
  HeaderFieldWrite,
  HeaderValue,
  NativeBlockHandle,
  NoteContext,
  NoteLocation,
  NoteRead,
  NoteSurface,
  ObservedAppearance,
  ObservedBlock,
  PendingPublication,
  PlainBlock,
  PreflightOutcome,
  PrepareInput,
  PrepareOutcome,
  PreparedFacts,
  PreparedPublication,
  PrivacyLevel,
  PublishOutcome,
  PublishRun,
  ReadOptions,
  ReadOutcome,
  RecordId,
  RecordListEntry,
  SectionAccess,
  SectionEditEntry,
  SectionHeading,
  SectionRead,
  SectionWrite,
  SurfaceFault,
  SurfaceFinding,
  SurfaceMount,
  SurfaceProfile,
  SurfaceRevision,
} from "agent-wiki-core/notes";
import { publicSurfaceFile } from "../scripts/record-public-surface.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { root } from "./support/wiki.ts";

const expectedNotesInterfaceTypes: readonly string[] = [
  "BlockAppearance",
  "BlockEntry",
  "BlockKey",
  "BlockReplacement",
  "EverydayPrivacyLevel",
  "HeaderFieldWrite",
  "HeaderValue",
  "NativeBlockHandle",
  "NoteContext",
  "NoteLocation",
  "NoteRead",
  "NoteSurface",
  "ObservedAppearance",
  "ObservedBlock",
  "PendingPublication",
  "PlainBlock",
  "PreflightOutcome",
  "PrepareInput",
  "PrepareOutcome",
  "PreparedFacts",
  "PreparedPublication",
  "PrivacyLevel",
  "PublishOutcome",
  "PublishRun",
  "ReadOptions",
  "ReadOutcome",
  "RecordId",
  "RecordListEntry",
  "SectionAccess",
  "SectionEditEntry",
  "SectionHeading",
  "SectionRead",
  "SectionWrite",
  "SurfaceFault",
  "SurfaceFinding",
  "SurfaceMount",
  "SurfaceProfile",
  "SurfaceRevision",
];

const expectedNotesIssuers: readonly string[] = [
  "intentKeyFor",
  "nativeBlockHandle",
  "preparedPublication",
  "publishSection",
  "readSection",
  "surfaceRevision",
];

describe("spec X check 1: note surface exports, issuers and glossary", () => {
  test("recorded-surface.json lists the interface types and three issuers on ./notes and the ./note-surface-kit entry with its two functions", () => {
    const recorded = parseJsonRecord(
      readFileSync(join(root, publicSurfaceFile), "utf8"),
      publicSurfaceFile,
    );
    const exportsMap = readObject(
      recorded["exports"],
      `${publicSurfaceFile}.exports`,
      (record) => record,
    );
    const notesExports = readObject(
      exportsMap["./notes"],
      `${publicSurfaceFile}.exports[./notes]`,
      (record) => record,
    );
    for (const typeName of expectedNotesInterfaceTypes) {
      expect(notesExports[typeName]).toBe("type");
    }
    for (const issuerName of expectedNotesIssuers) {
      expect(notesExports[issuerName]).toBe("value");
    }

    const kitExports = readObject(
      exportsMap["./note-surface-kit"],
      `${publicSurfaceFile}.exports[./note-surface-kit]`,
      (record) => record,
    );
    expect(kitExports["memoryNoteSurface"]).toBe("value");
    expect(kitExports["noteSurfaceConformance"]).toBe("value");

    const commandsExports = readObject(
      exportsMap["./commands"],
      `${publicSurfaceFile}.exports[./commands]`,
      (record) => record,
    );
    expect(commandsExports["sectionAccessFor"]).toBe("value");
  });

  test("WikiCoreOptions accepts noteSurface and commandOwnedSections, wikiCoreFor keeps its return type, and sectionAccessFor makes SectionAccess with no assertion", () => {
    const surface = memoryNoteSurface();
    const mountedOptions: WikiCoreOptions = {
      repoRoot: root,
      environment: {},
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    };
    const access: SectionAccess = sectionAccessFor(
      mountedOptions,
      join(root, "tests/fixtures/second-wiki"),
    );
    expect(access.surface).toBe(surface);
    expect(access.commandOwnedSections).toEqual(["Fixture blocks"]);
    expect(typeof readSection).toBe("function");
    expect(typeof publishSection).toBe("function");
    expect(typeof intentKeyFor).toBe("function");

    const baseCommands = wikiCoreFor("type-check-wiki", {
      repoRoot: root,
      environment: {},
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    const baseCommandIdentities: readonly [
      "type-check-wiki.note.check",
      "type-check-wiki.family.check",
      "type-check-wiki.family.drift",
      "type-check-wiki.family.example",
      "type-check-wiki.family.list",
      "type-check-wiki.family.render",
    ] = [
      baseCommands[0].commandIdentity,
      baseCommands[1].commandIdentity,
      baseCommands[2].commandIdentity,
      baseCommands[3].commandIdentity,
      baseCommands[4].commandIdentity,
      baseCommands[5].commandIdentity,
    ];
    expect(baseCommandIdentities).toHaveLength(6);
  });

  test("Check on ./family accepts seal and surface", () => {
    const checks: readonly Check[] = ["seal", "surface"];
    expect(checks).toEqual(["seal", "surface"]);
  });

  test("a caller outside the core module makes each branded value through its issuer with no type assertion", () => {
    const firstRevision: SurfaceRevision = surfaceRevision();
    const secondRevision: SurfaceRevision = surfaceRevision();
    expect(firstRevision).not.toBe(secondRevision);

    const revisionMap = new WeakMap<SurfaceRevision, number>();
    revisionMap.set(firstRevision, 1);
    revisionMap.set(secondRevision, 2);
    expect(revisionMap.get(firstRevision)).toBe(1);
    expect(revisionMap.get(secondRevision)).toBe(2);

    const firstHandle: NativeBlockHandle = nativeBlockHandle();
    const secondHandle: NativeBlockHandle = nativeBlockHandle();
    expect(firstHandle).not.toBe(secondHandle);

    const handleMap = new WeakMap<NativeBlockHandle, string>();
    handleMap.set(firstHandle, "block-a");
    handleMap.set(secondHandle, "block-b");
    expect(handleMap.get(firstHandle)).toBe("block-a");

    const facts: PreparedFacts = {
      recordId: "rec-01",
      section: "Relationship",
      intentKey: "intent-01",
      changed: true,
      targetSealedTexts: [
        {
          key: "2027-03 March",
          sealedText: "### 2027-03 March\nMet for coffee.",
        },
      ],
    };
    const firstPrepared: PreparedPublication = preparedPublication(facts);
    const secondPrepared: PreparedPublication = preparedPublication(facts);
    expect(firstPrepared).not.toBe(secondPrepared);
    expect(firstPrepared.recordId).toBe("rec-01");
    expect(firstPrepared.section).toBe("Relationship");
    expect(firstPrepared.intentKey).toBe("intent-01");
    expect(firstPrepared.changed).toBe(true);
    expect(firstPrepared.targetSealedTexts).toEqual([
      {
        key: "2027-03 March",
        sealedText: "### 2027-03 March\nMet for coffee.",
      },
    ]);

    const typeCheck: {
      recordId: RecordId;
      section: SectionHeading;
      key: BlockKey;
      plain: PlainBlock;
      privacy: PrivacyLevel;
      everyday: EverydayPrivacyLevel;
      mount: SurfaceMount;
      profile: SurfaceProfile;
      context: NoteContext;
      observedAppearance: ObservedAppearance;
      observedBlock: ObservedBlock;
      finding: SurfaceFinding;
      location: NoteLocation;
      noteRead: NoteRead;
      fault: SurfaceFault;
      readOptions: ReadOptions;
      listEntry: RecordListEntry;
      readOutcome: ReadOutcome;
      blockAppearance: BlockAppearance;
      headerValue: HeaderValue;
      headerWrite: HeaderFieldWrite;
      replacement: BlockReplacement;
      editEntry: SectionEditEntry;
      prepareInput: PrepareInput;
      prepareOutcome: PrepareOutcome;
      preflightOutcome: PreflightOutcome;
      publishRun: PublishRun;
      publishOutcome: PublishOutcome;
      blockEntry: BlockEntry;
      pendingPublication: PendingPublication;
      sectionRead: SectionRead;
      sectionWrite: SectionWrite;
      surface: NoteSurface | null;
    } = {
      recordId: "rec-01",
      section: "Relationship",
      key: "2027-03 March",
      plain: "### 2027-03 March\nMet for coffee.",
      privacy: "strictest",
      everyday: "high",
      mount: { wikiRoot: "/wiki", families: ["people"] },
      profile: {
        surface: "memory",
        notes: "files",
        publication: "atomic-file",
        folding: "default",
        highestLevel: "high",
        history: "store-only",
        limits: [],
      },
      context: { title: "Jordan", headerFields: {}, headings: [] },
      observedAppearance: { kind: "plain" },
      observedBlock: {
        key: "2027-03 March",
        plain: "### 2027-03 March\nMet for coffee.",
        sealedText: "### 2027-03 March\nMet for coffee.",
        appearance: { kind: "plain" },
        handle: firstHandle,
        adapterKey: null,
      },
      finding: {
        block: null,
        kind: "presentation",
        line: null,
        detail: "example",
      },
      location: { label: "people/Jordan.md", href: null },
      noteRead: {
        recordId: "rec-01",
        section: "Relationship",
        revision: firstRevision,
        location: { label: "people/Jordan.md", href: null },
        context: { title: "Jordan", headerFields: {}, headings: [] },
        blocks: [],
        findings: [],
      },
      fault: { kind: "conflict", repair: "Re-read and retry." },
      readOptions: {},
      listEntry: {
        kind: "record",
        recordId: "rec-01",
        family: "people",
        location: { label: "people/Jordan.md", href: null },
      },
      readOutcome: {
        kind: "refused",
        fault: { kind: "missing-record", repair: "Check record ID." },
      },
      blockAppearance: { kind: "approved", folded: true },
      headerValue: "active",
      headerWrite: { name: "status", value: "active" },
      replacement: {
        key: "2027-03 March",
        plain: "### 2027-03 March\nMet for coffee.",
        appearance: { kind: "draft" },
      },
      editEntry: {
        kind: "put",
        block: {
          key: "2027-03 March",
          plain: "### 2027-03 March\nMet for coffee.",
          appearance: { kind: "command", writtenOn: "2027-03-10" },
        },
      },
      prepareInput: {
        base: {
          recordId: "rec-01",
          section: "Relationship",
          revision: firstRevision,
          location: { label: "people/Jordan.md", href: null },
          context: { title: "Jordan", headerFields: {}, headings: [] },
          blocks: [],
          findings: [],
        },
        edit: [],
        headerFields: [],
        privacy: "normal",
        intentKey: "intent-01",
        commandIdentity: "test.write",
      },
      prepareOutcome: { kind: "ok", prepared: firstPrepared },
      preflightOutcome: { kind: "ok" },
      publishRun: {
        operationId: "op-1",
        commandIdentity: "test.write",
        signal: new AbortController().signal,
        resume: null,
        checkpoint: async () => {},
      },
      publishOutcome: {
        kind: "unconfirmed",
        repair: "Retry publish.",
      },
      blockEntry: {
        seal: "v1:sha256:00",
        fields: "counted=1",
        writtenAt: "2027-03-10T00:00:00Z",
        route: "fixture-block put",
        version: 1,
      },
      pendingPublication: {
        intentKey: "intent-01",
        commandIdentity: "test.write",
        state: "part-written",
        repair: "Re-run test.write.",
      },
      sectionRead: {
        note: {
          recordId: "rec-01",
          section: "Relationship",
          revision: firstRevision,
          location: { label: "people/Jordan.md", href: null },
          context: { title: "Jordan", headerFields: {}, headings: [] },
          blocks: [],
          findings: [],
        },
        entries: new Map(),
        leftNote: [],
        pending: null,
      },
      sectionWrite: {
        base: {
          note: {
            recordId: "rec-01",
            section: "Relationship",
            revision: firstRevision,
            location: { label: "people/Jordan.md", href: null },
            context: { title: "Jordan", headerFields: {}, headings: [] },
            blocks: [],
            findings: [],
          },
          entries: new Map(),
          leftNote: [],
          pending: null,
        },
        edit: [],
        headerFields: [],
        fields: {},
        privacy: "normal",
        commandIdentity: "test.write",
      },
      surface: null,
    };
    expect(typeCheck.prepareOutcome.kind).toBe("ok");
  });

  test("docs/ingestion/GLOSSARY.md defines Pending publication, Conformance kit and Note surface kit once each", () => {
    const glossary = readFileSync(
      join(root, "docs/ingestion/GLOSSARY.md"),
      "utf8",
    );
    const lines = glossary.split(/\r?\n/);
    expect(
      lines.filter((line) => line === "**Pending publication**:").length,
    ).toBe(1);
    expect(lines.filter((line) => line === "**Conformance kit**:").length).toBe(
      1,
    );
    expect(
      lines.filter((line) => line === "**Note surface kit**:").length,
    ).toBe(1);
  });
});
