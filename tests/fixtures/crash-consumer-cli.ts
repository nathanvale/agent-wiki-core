import { fixtureWiki } from "./consumer.ts";

const crashAt = process.env["FIXTURE_CRASH_AT"];

function dieIf(point: string): void {
  if (crashAt === point) process.kill(process.pid, "SIGKILL");
}

await fixtureWiki({
  environment: process.env,
  ingestion: true,
  stateHandle: (state) => ({
    descriptor: state.descriptor,
    report: state.report,
    history: state.history,
    transaction: async (context, declaration, work) => {
      const outcome = await state.transaction(
        context,
        declaration,
        (transaction, published) =>
          work(
            {
              record: async (effect, operation, readBack) => {
                dieIf("case-open-nothing-saved");
                const result = await transaction.record(
                  effect,
                  async (recorded) => {
                    const written = await operation(recorded);
                    dieIf("saved-not-confirmed");
                    return written;
                  },
                  readBack,
                );
                dieIf("read-back-done-case-not-settled");
                return result;
              },
            },
            published,
          ),
      );
      dieIf("confirmed-reply-on-its-way");
      return outcome;
    },
  }),
}).process(process.argv.slice(2));
