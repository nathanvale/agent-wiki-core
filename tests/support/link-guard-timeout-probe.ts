import {
  checkLinkReferences,
  parseLinkReference,
} from "../../src/relationship/link-guard/rules.ts";

export const hungLinkGuardProbePath = import.meta.filename;

async function runHungLinkGuardProbe(): Promise<void> {
  const reference = parseLinkReference("x0123456789abcdef01234567");
  if (reference === null) {
    throw new Error("Fixture link reference failed to parse.");
  }
  let aborted = false;
  const answers = await checkLinkReferences({
    references: [reference],
    citingRecord: "person_ada",
    purpose: "audit",
    timeoutMs: 50,
    guard: ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(new Error("SENTINEL_ABORT_REASON_MUST_NOT_LEAK"));
          },
          { once: true },
        );
      }),
  });
  process.stdout.write(
    `${JSON.stringify({
      answer: answers.get(reference) ?? null,
      aborted,
    })}\n`,
  );
}

if (import.meta.main) {
  await runHungLinkGuardProbe();
}
