import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import { clockFault } from "../shared/clock/rules.ts";
import {
  noInput,
  stringOption,
  wikiOption,
  wikiReadCommand,
} from "../shared/wiki-command.ts";
import { renderFamilyTemplateFor } from "./template/rules.ts";
import {
  loadRenderedFamilyTemplates,
  readFamilyTableWithRepair,
} from "./templates.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export type FamilyOptions = {
  readonly clock?: () => Date;
};

type FamilyRenderOptions = {
  readonly calendar: WikiCalendar;
  readonly noteSurface?: NoteSurfaceFactory;
};

export function assertFamilyOptions(family: FamilyOptions): void {
  const fault = clockFault(family.clock);
  if (fault !== null) {
    throw new Error(
      refusalLine({
        problem: `Invalid family option: ${fault}.`,
        repair:
          "pass a function returning a valid Date as family.clock or omit it.",
      }),
    );
  }
}

const familyOption = stringOption(
  "--family",
  "Render only this defined family's template.",
  false,
  128,
);

const variantOption = stringOption(
  "--variant",
  "Pick a variant for a family that declares variants (requires --family).",
  false,
  128,
);

const titleOption = stringOption(
  "--title",
  "Fill {{title}} in the rendered template (requires --family).",
  false,
  512,
);

const familyRenderInput = {
  ...noInput,
  options: [wikiOption, familyOption, variantOption, titleOption],
  constraints: [
    { kind: "requires", ifPresent: "--variant", thenPresent: "--family" },
    { kind: "requires", ifPresent: "--title", thenPresent: "--family" },
  ],
} as const;

function familyRenderPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = envelope.result.data;
  if (typeof data === "object" && data !== null) {
    const template: unknown = Object.hasOwn(data, "template")
      ? Reflect.get(data, "template")
      : undefined;
    if (typeof template === "string") {
      return ["", ...template.replace(/\n$/, "").split("\n")];
    }
  }
  throw new Error("Fall back to default kernel plain output.");
}

export function familyRenderFor<const Cli extends string>(
  cli: Cli,
  options: FamilyRenderOptions,
) {
  const identity: `${Cli}.family.render` = `${cli}.family.render`;
  return wikiReadCommand(
    {
      identity,
      route: ["family", "render"],
      summary: "Render templates or one: --family, --variant, --title.",
      group: "Families",
      ...(options.noteSurface === undefined
        ? {}
        : { noteSurface: options.noteSurface }),
      plain: familyRenderPlainLines,
    },
    familyRenderInput,
    (wikiRoot, parsed) => {
      const familyName = parsed["--family"];
      if (familyName === undefined) {
        const rendered = loadRenderedFamilyTemplates(wikiRoot);
        if (!rendered.ok) {
          return { kind: "refused", message: rendered.message };
        }
        const count = Object.keys(rendered.familyTemplates).length;
        const noun = count === 1 ? "template" : "templates";
        return {
          message: `Rendered ${String(count)} family ${noun} from family-table.json.`,
          data: { familyTemplates: rendered.familyTemplates },
        };
      }
      const loaded = readFamilyTableWithRepair(wikiRoot);
      if (!loaded.ok) {
        return { kind: "refused", message: loaded.message };
      }
      const clockOutcome = options.calendar.read();
      if (!clockOutcome.ok) {
        return { kind: "refused", message: clockOutcome.message };
      }
      const outcome = renderFamilyTemplateFor(loaded.table, {
        family: familyName,
        date: clockOutcome.day,
        ...(parsed["--variant"] === undefined
          ? {}
          : { variant: parsed["--variant"] }),
        ...(parsed["--title"] === undefined
          ? {}
          : { title: parsed["--title"] }),
      });
      if (!outcome.ok) {
        return { kind: "refused", message: outcome.message };
      }
      const { rendered } = outcome;
      const variantNote =
        rendered.variant === undefined
          ? ""
          : ` (variant "${rendered.variant}")`;
      return {
        message: `Rendered ${rendered.path} for family "${rendered.family}"${variantNote}.`,
        data: rendered,
      };
    },
  );
}
