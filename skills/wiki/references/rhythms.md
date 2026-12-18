# Rhythms

The wiki's work comes in three rhythms, plus capture, which has no time:

- **Nightly**: the nightly run, which needs no owner.
- **Weekly**: the weekly check-in, about three minutes with the owner.
- **By chapter**: the closing of a record's chapter, monthly or quarterly by
  the record's chapter length.
- **Ad hoc capture**: the owner's own words, whenever they come. Capture has
  no time and is not a rhythm.

The consumer's schedule, machine and connector list sit in its private
settings; this reference names none of them.

## The nightly order

A nightly run follows the nightly order in unattended mode. Every step is
safe to run again whole, and none supplies the owner's approval.

1. Self-test, before step 1: `reflection add` with a text file that does not
   exist and only the inherited `WIKI_UNATTENDED`. It must be refused on
   `DOMAIN_OWNER_REQUIRED`. Any other answer means unattended mode did not
   reach the CLI, so the night stops there with
   `No morning line: unattended mode did not reach the CLI.`
2. Step 1: `ingestion-batch push --unattended` for each batch.
3. Step 1b: `rhythm status --json`, read after the push so tonight's evidence
   is logged tonight; `data.uncited` names the records with uncited items.
4. Step 2: for each of them, `weekly-log plan`, a draft written from that
   plan, then `weekly-log plan --draft --unattended` and
   `weekly-log apply --unattended`.
5. Step 3: `brief refresh --all --unattended`, never with `--rescue`.
6. Step 4, the nightly writer, is not built yet.
7. Step 5: `family check` and `note check`. The commit is the consumer's.
8. Step 6: `rhythm status`, whose first line is the morning line.

The copy-and-own example in `examples/nightly-run/` runs this order.

### What unattended mode refuses

Unattended mode only adds refusals. At night these wait for the owner:

- erasing evidence (`ingestion-batch push --erase` or `--resume-erase`);
- pushing a batch from the own-words source;
- writing a chapter (`chapter apply --draft`);
- capture by `reflection add`, or by `brief refresh --rescue`;
- log rows of an owner kind, next-time notes, and rows that do not cite
  pushed evidence other than the owner's own words.

A whole-command refusal answers the cause `DOMAIN_OWNER_REQUIRED` with the
repair "Run this with the owner present." A refused row answers one of the
finding kinds `owner-kind-unattended`, `next-time-unattended` or
`pushed-evidence-missing`. A nightly run reads both as "skipped, needs the
owner", not as a failure.

### Passing the mode on

The `--unattended` option or the `WIKI_UNATTENDED` environment variable sets
unattended mode. The nightly run passes `WIKI_UNATTENDED=1` to every process
it starts, the drafting agent included, on top of the scheduler's whole
environment. When mounting the core, the consumer passes its whole process
environment as `environment`, and sets `env = false` in its `bunfig.toml` or
runs with `--no-env-file`, so a stray `.env` file cannot change the mode.

The limit (ADR 0020): unattended mode guards an honest script, not a drafting
agent that clears the variable in its own environment. So the drafting agent
runs without the wiki CLI on its `PATH` and with write access only to its
draft file; the script runs every wiki command and hands the agent the plan
it needs. The self-test at the start of each night stops a night where the
mode does not reach the CLI.

### A hand-edited brief waits

A brief whose generated block was edited by hand is left as it is at night.
The morning line names it as a rhythm problem and says to run
`brief refresh --rescue` with the owner present, which keeps the hand-typed
lines as a reflection and rebuilds the block.

### The run day

Start the nightly run after local midnight; a late start on wake is fine.
"Today" and "Briefs rebuilt" count from the run's local day, so a run before
midnight counts against the day that is ending.

## The morning line

Each run ends with the morning line, problems first:
`Problems: ... Today: ... Briefs rebuilt: ... Needs you: ...`. It names
people only by note title, never by an identifier, and goes wherever the
consumer delivers it. Read it to see what broke, who is booked today and what
waits for the owner.

Notify the owner when no morning line arrives: a night that never ran sends
nothing. Watching for that is the consumer's job.

## The weekly check-in

Once a week, in about three minutes, run `weekly-log plan --check-in`. The
owner reads the week's rows, including the rows the nightly run appended,
which are ordinary log rows. The owner corrects a wrong one by appending a
`correction` row, and accepts or declines each pending suggestion. A skipped
week stays under "Needs you" until its check-in is done.

## The chapter

Each record closes a chapter monthly or quarterly, by its chapter length. All
period the chapter shows as a draft chapter. At its closing the owner reads the
draft, corrects it, picks the moment title and approves it; only then does
`chapter apply` write it. A chapter to close stays under "Needs you" until
the owner closes it.

## Ad hoc capture

Capture the owner's own words at any time with `reflection add`. Capture
needs the owner, so it never happens at night.

For the drafting flow, the log kinds and capture details, read
[relationships](relationships.md).
