import { fixtureWiki } from "./consumer.ts";

await fixtureWiki({
  environment: process.env,
  ingestion: process.env["FIXTURE_WIKI_INGESTION"] === "on",
}).process(process.argv.slice(2));
