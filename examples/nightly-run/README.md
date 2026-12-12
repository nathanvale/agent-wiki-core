# Nightly order example

Copy this folder into your consumer and own your copy (ADR 0004). It runs the
nightly order once against the wiki CLI you mount, in unattended mode, and
prints the morning line. Every name and value here is fictional.

## What the nightly order is

The nightly order is the core's sequence of mounted routes a nightly run
follows. Each step is safe to run again, and none of them supplies the owner's
approval. `nightly-run.ts` runs it in the order `nightly-order.ts` lists:

1. Self-test, before step 1: `reflection add` with a text file that does not
   exist and only the inherited `WIKI_UNATTENDED=1`. It must be refused on
   `DOMAIN_OWNER_REQUIRED`. Any other answer means unattended mode did not
   reach the CLI: the run stops there, prints
   `No morning line: unattended mode did not reach the CLI.` and exits 1.
2. Step 1: `ingestion-batch push --unattended` for each batch file. A refused
   batch stops that batch only.
3. Step 1b: `rhythm status --json`, read after the push so tonight's evidence
   is logged tonight. Its `data.uncited` lists the records with uncited items;
   an answer whose `uncited` has another shape is no readable answer, not an
   empty list.
4. Step 2: for each of those records, `weekly-log plan`, then your drafting
   agent writes a draft file from that plan, then `weekly-log plan --draft
   --unattended` and `weekly-log apply --unattended`.
5. Step 3: `brief refresh --all --unattended`, never with `--rescue`.
6. Step 5: `family check` and `note check`, a stand-in gate. The commit is
   yours.
7. Step 6: `rhythm status`, whose first line is the morning line.

Step 4, the nightly writer, is not built yet, so the script has no step 4. Run
it when a later release adds it.

## What needs the owner and is never in it

Unattended mode refuses erasing, pushing the owner's own words, writing a
chapter, capture by `reflection add` or by `brief refresh --rescue`, and log
rows of an owner kind, next-time notes and rows that do not rest on pushed
evidence. A refusal says so by cause `DOMAIN_OWNER_REQUIRED` or by the finding
kinds `owner-kind-unattended`, `next-time-unattended` and
`pushed-evidence-missing`. The script reads those as "skipped, needs the
owner", not as a failure.

A brief whose generated block was edited by hand is left as it is at night.
The morning line names it and says to run `brief refresh --rescue` with the
owner present.

## Your private settings

The schedule, the machine, the connectors and where the morning line is
delivered are your private settings; nothing here names them. Pick one machine
for the commit step: two machines meet at the commit, not in the item store.

Start the nightly run after local midnight. A late start on wake is fine.
"Today" and "Briefs rebuilt" count from the run's local day, so a run started
before midnight counts against the day that is ending.

The scheduler's environment must resolve the same `XDG_STATE_HOME`, or the
same `HOME` when that is unset, as the owner's shell. The state folders come
from them. A scheduler with another value writes to a different item store
and journal, and nothing refuses it.

## Files

- `nightly-run.ts`: the entry, the stop signals and the morning line report.
- `nightly-order.ts`: the steps, in order, and the call to your drafting agent.
- `process-group.ts`: one process in its own group, with a deadline, capped
  output and the stop ladder.
- `step-answer.ts`: reads each JSON answer into a step outcome.

## Running it

```sh
bun --no-env-file nightly-run.ts --wiki <wiki root> --batch <batch file> -- <command that starts your wiki CLI>
```

`--no-env-file` keeps a stray `.env` file from setting or clearing
`WIKI_UNATTENDED`. Set `env = false` in your own `bunfig.toml` as well.

The script passes your whole environment plus `WIKI_UNATTENDED=1` to every
process it starts, the drafting agent included. An intermediate process that
replaces its own children's environment drops the variable, which is what the
self-test catches. Pass your whole process environment as `environment` when
you mount the core.

Unattended mode guards an honest script, not the drafting agent: an agent can
clear the variable in its own environment and run a route attended (ADR
0020). So run your drafting agent with write access only to its draft file
and without the wiki CLI on its `PATH`. The script runs every wiki command and
hands the agent the plan it needs.

Replace the default `draftRows`, which drafts nothing, with your drafting
agent. Every child step has a deadline (10 minutes), and each drafting call
its own (30 minutes). A step past its deadline has its whole process group
stopped and becomes one problem line; the run goes on. Stopping a group sends
`SIGTERM`, waits until every process in the group has ended or 10 seconds have
passed, then sends `SIGKILL`. A step that writes more than 4 MiB on stdout or
64 KiB on stderr gives no readable answer. A process that left the
group and still holds the step's output open does not hold the run: one second
after the group is stopped the script stops reading that output. Such a
process outlives the run, so stop it yourself.

A copy needs `zod` as your consumer's own dependency.

## Output and exit codes

Line 1 is the morning line exactly as `rhythm status` built it. It names
people by note title and goes wherever you deliver it. After it comes one line
for each step that was refused, did not end before its deadline, was stopped
or gave no readable answer.

- Exit code 0: every step completed or was skipped as needing the owner.
- Exit code 1: a step was refused for another reason, missed its deadline or
  gave no readable answer, or the self-test failed. A run with no morning line
  prints `No morning line: <reason>` on line 1 and exits 1.
- Exit code 128 + signal (143 for `SIGTERM`, 130 for `SIGINT`): the run was
  stopped by one signal. It stops the current child's process group and
  prints nothing further. A second signal stops that group at once and ends
  the script by the signal itself.
- Exit code 2: the script was started without the arguments it needs; it
  prints its usage and runs nothing.

Notify the owner when no morning line arrives: a night that never ran sends
nothing. Watching for it is your job.
