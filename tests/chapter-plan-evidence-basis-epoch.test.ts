import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  oracleItemFingerprint,
  pushBatchInProcess,
  runChapterPlanInProcess,
} from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  buildDraftSection,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { setStoreEpochForTest } from "./support/ingestion-store-faults.ts";
import { firstStoreId, storePathIn } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function independentV2Oracle(tuple: readonly unknown[]): string {
  const digest = createHash("sha256")
    .update(JSON.stringify(tuple), "utf8")
    .digest("hex");
  return `v2:sha256:${digest}`;
}

function relationshipCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date("2026-05-05T10:00:00Z"),
    },
  });
}

describe("spec G check 9: v2 evidence basis", () => {
  test(
    "chapter plan emits v2:sha256: at epoch 0 and epoch 1 matching independent oracle, draft audit rejects v1 or stale-epoch basis, and earlier v1 chapter passes family check",
    async () => {
      const v1Basis = `v1:sha256:${"a".repeat(64)}`;
      const { wiki, stateHome } = await writeRecordedBlocks([
        {
          key: "2026-03 March",
          plain: approvedChapterPlainWith(
            "2026-03 March · Earlier v1 chapter",
            "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
          ),
          appearance: "approved",
          fields: chapterFields({
            window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
            counted: "1 text",
            writtenEpisodes: "1",
            otherEpisodes: "0",
            reflections: "0",
            evidenceBasis: v1Basis,
            claimEvidence: "1: chat:apr-basis-1",
            readThrough: "1",
            approved: "2026-04-02 by Ada",
          }),
        },
      ]);
      const cli = relationshipCli(stateHome);

      const check = await cli.inProcess(["family", "check", "--wiki", wiki]);
      expect(check.kind).toBe("envelope");
      if (check.kind !== "envelope") return;
      expect(check.exitCode, check.envelope.message).toBe(0);
      expect(readFamilyCheckFindings(check.envelope.result.data)).toEqual([]);

      const item = {
        id: "apr-basis-1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:apr-basis-1",
        occurred: "2026-04-10T10:00:00Z",
        channel: "direct",
      };
      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-01T00:00:00+01:00",
          through: "2026-05-01T00:00:00+01:00",
        },
        records: ["person_ada"],
        items: [item],
      });
      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "mail",
        window: {
          from: "2026-04-01T00:00:00+01:00",
          through: "2026-05-01T00:00:00+01:00",
        },
        records: ["person_ada"],
        items: [],
      });

      const expectedFingerprint = oracleItemFingerprint({
        kind: item.kind,
        record: item.record,
        locator: item.locator,
        occurred: "2026-04-10T10:00:00.000Z",
        channel: item.channel,
      });
      const expectedEpoch0 = independentV2Oracle([
        "chapter-evidence/v2",
        firstStoreId,
        "0",
        "person_ada",
        "Europe/Lisbon",
        "2026-04-01",
        "2026-04-30",
        "1",
        [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
        [["chat", "apr-basis-1", expectedFingerprint, false]],
        [],
      ]);

      const plan0 = readObject(
        await runChapterPlanInProcess(cli, wiki),
        "plan0",
        (record) => record,
      );
      expect(plan0["evidenceBasis"]).toBe(expectedEpoch0);

      const stems0 = await readPlanStems(cli, wiki);
      const validDraftPath = writeDraftFile(
        buildDraftSection(
          [
            buildChapterBlock({
              heading: "2026-04 April · Spring check-in",
              summaryLine: `${stems0.summaryStem} · approved by Ada`,
              claims: ["- Observed: We checked in about the garden plan."],
              provenanceLine: `${stems0.provenanceStem}; claim evidence 1: chat:apr-basis-1; approved 2026-05-05 by Ada`,
            }),
            approvedChapterPlainWith(
              "2026-03 March · Earlier v1 chapter",
              "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
            ),
          ],
          { summary: "Ada is a friend from the allotment garden." },
        ),
      );
      const validAudit = await cli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        validDraftPath,
      ]);
      expect(validAudit.kind).toBe("envelope");
      if (validAudit.kind !== "envelope") return;
      const validAuditDraft = readObject(
        readObject(
          validAudit.envelope.result.data,
          "validAudit.data",
          (record) => record,
        )["draft"],
        "validAudit.draft",
        (record) => record,
      );
      expect(validAuditDraft["status"]).toBe("awaiting-approval");
      expect(validAuditDraft["findings"]).toEqual([]);

      const v1DraftPath = writeDraftFile(
        buildDraftSection(
          [
            buildChapterBlock({
              heading: "2026-04 April · Spring check-in",
              summaryLine: `${stems0.summaryStem} · approved by Ada`,
              claims: ["- Observed: We checked in about the garden plan."],
              provenanceLine: `${stems0.provenanceStem.replace(expectedEpoch0, v1Basis)}; claim evidence 1: chat:apr-basis-1; approved 2026-05-05 by Ada`,
            }),
            approvedChapterPlainWith(
              "2026-03 March · Earlier v1 chapter",
              "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
            ),
          ],
          { summary: "Ada is a friend from the allotment garden." },
        ),
      );
      const v1Audit = await cli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        v1DraftPath,
      ]);
      expect(v1Audit.kind).toBe("envelope");
      if (v1Audit.kind !== "envelope") return;
      const v1Draft = readObject(
        readObject(
          v1Audit.envelope.result.data,
          "v1Audit.data",
          (record) => record,
        )["draft"],
        "v1Audit.draft",
        (record) => record,
      );
      expect(v1Draft["status"]).toBe("findings");
      const v1Findings = Array.isArray(v1Draft["findings"])
        ? v1Draft["findings"].map((entry) =>
            readString(
              readObject(entry, "finding", (record) => record)["kind"],
              "finding.kind",
            ),
          )
        : [];
      expect(v1Findings).toContain("provenance-differs");

      setStoreEpochForTest(storePathIn(stateHome, firstStoreId), 1);
      const expectedEpoch1 = independentV2Oracle([
        "chapter-evidence/v2",
        firstStoreId,
        "1",
        "person_ada",
        "Europe/Lisbon",
        "2026-04-01",
        "2026-04-30",
        "1",
        [["chat", "mail", "reflection"], "reflection", ["chat", "mail"]],
        [["chat", "apr-basis-1", expectedFingerprint, false]],
        [],
      ]);
      const plan1 = readObject(
        await runChapterPlanInProcess(cli, wiki),
        "plan1",
        (record) => record,
      );
      expect(plan1["evidenceBasis"]).toBe(expectedEpoch1);
      expect(expectedEpoch1).not.toBe(expectedEpoch0);

      const staleEpochAudit = await cli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--draft",
        validDraftPath,
      ]);
      expect(staleEpochAudit.kind).toBe("envelope");
      if (staleEpochAudit.kind !== "envelope") return;
      const staleDraft = readObject(
        readObject(
          staleEpochAudit.envelope.result.data,
          "staleEpochAudit.data",
          (record) => record,
        )["draft"],
        "staleEpochAudit.draft",
        (record) => record,
      );
      expect(staleDraft["status"]).toBe("findings");
      const staleFindings = Array.isArray(staleDraft["findings"])
        ? staleDraft["findings"].map((entry) =>
            readString(
              readObject(entry, "finding", (record) => record)["kind"],
              "finding.kind",
            ),
          )
        : [];
      expect(staleFindings).toContain("provenance-differs");
    },
    testTimeoutForCommands(4),
  );
});
