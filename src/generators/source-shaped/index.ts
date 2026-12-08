/**
 * Source-shaped synthetic generator: orchestration and the `generate-source` command body.
 *
 * Output (fixed layout; tasks 004, 034, 039, 057 and 066 of spaarke-data-onboarding-r1 cite it):
 *   DIR/{profile}/manifest.json
 *   DIR/{profile}/tables/{legacyTable}.csv
 *   DIR/{profile}/answer-key/known-answers.json
 *   DIR/{profile}/answer-key/docket-variants.json
 *
 * This is deliberately NOT the canonical import format; it is what a legacy system exports.
 * Everything is synthetic (see docs/DATA-PROVENANCE.md): the manifest says so, with the generator
 * version and the seed. The same profile and seed give byte-identical output.
 */

import * as path from "path";
import { CsvFileWriter, writeJsonFile } from "./csvWriter";
import { DefectKind, buildDefectPlan } from "./defects";
import { buildSlots, buildVariantPlans } from "./docketVariants";
import {
  GenContext,
  RightsIndex,
  TABLES,
  TABLE_ORDER,
  buildCodeListRows,
  buildLayout,
  matterClosedFn,
} from "./legacyTables";
import {
  AS_OF_DATE,
  DEFAULT_SEED,
  GENERATOR_VERSION,
  PROFILES,
  PROFILE_NAMES,
  ProfileName,
  isProfileName,
} from "./profiles";

export { PROFILES, PROFILE_NAMES, DEFAULT_SEED, GENERATOR_VERSION } from "./profiles";
export type { ProfileName } from "./profiles";

export interface GenerateSourceOptions {
  profile: ProfileName;
  seed: number;
  outDir: string;
  /** Progress callback (one line per table). */
  log?: (message: string) => void;
}

export interface GenerateSourceResult {
  profileDir: string;
  totalRows: number;
  tableRows: Record<string, number>;
  knownAnswerCount: number;
  docketVariantCount: number;
}

const PROVENANCE =
  "All values are synthetic. Names, organisations, addresses, numbers and dates come from built-in " +
  "synthetic lists and patterns; application and registration numbers carry a SYN prefix, email domains " +
  "use the reserved .example TLD and phone numbers use the fictional 555-01xx range. No real people, " +
  "firms, clients or registration numbers; no copied datasets.";

export function generateSource(options: GenerateSourceOptions): GenerateSourceResult {
  const { profile: profileName, seed, outDir } = options;
  const log = options.log ?? (() => undefined);
  const profile = PROFILES[profileName];
  const profileDir = path.join(outDir, profileName);

  const rights = new RightsIndex(profile, seed);
  const variants = buildVariantPlans(profile.canonicalActions, seed, profile.docketRows);
  const slots = buildSlots(variants, seed);
  const codeRows = buildCodeListRows(profile);
  const layout = buildLayout(profile, seed, rights, slots.length, codeRows.length);
  const plan = buildDefectPlan({
    profile,
    seed,
    tableCounts: layout.counts,
    actionStart: layout.actionStart,
    isClosedRight: (i) => rights.isClosed(i),
    isClosedMatter: matterClosedFn(profile, seed),
    rightFiling: (i) => rights.filing[i],
    openRightsByType: rights.openByType,
  });
  const ctx: GenContext = { profile, seed, layout, plan, rights, variants, slots, codeRows };

  const tableRows: Record<string, number> = {};
  const manifestTables: unknown[] = [];
  let totalRows = 0;
  for (const name of TABLE_ORDER) {
    const def = TABLES.find((t) => t.name === name);
    if (!def) throw new Error(`No table definition for ${name}`);
    const file = `tables/${name}.csv`;
    const writer = new CsvFileWriter(
      path.join(profileDir, file),
      def.columns.map((c) => c.name),
    );
    for (const row of def.rows(ctx)) writer.writeRow(row);
    const rowCount = writer.close();
    if (rowCount !== layout.counts[name]) {
      throw new Error(`Table ${name}: wrote ${rowCount} rows, layout expected ${layout.counts[name]}`);
    }
    tableRows[name] = rowCount;
    totalRows += rowCount;
    manifestTables.push({
      name,
      file,
      rowCount,
      columns: def.columns,
      primarySourceIdColumn: def.idColumn,
      parentReferences: def.parents,
    });
    log(`  ${name}: ${rowCount.toLocaleString("en-US")} rows`);
  }

  if (plan.answers.length !== plan.plannedCount) {
    throw new Error(`Planned ${plan.plannedCount} defects but recorded ${plan.answers.length} answers`);
  }

  const defectCounts: Partial<Record<DefectKind, number>> = {};
  for (const a of plan.answers) defectCounts[a.kind] = (defectCounts[a.kind] ?? 0) + 1;

  writeJsonFile(path.join(profileDir, "answer-key", "known-answers.json"), plan.answers);
  writeJsonFile(
    path.join(profileDir, "answer-key", "docket-variants.json"),
    variants.map((v) => v.entry),
  );
  writeJsonFile(path.join(profileDir, "manifest.json"), {
    profile: profileName,
    seed,
    generatorVersion: GENERATOR_VERSION,
    synthetic: true,
    provenance: PROVENANCE,
    asOfDate: AS_OF_DATE,
    description: profile.description,
    totalRows,
    tables: manifestTables,
    answerKey: {
      knownAnswers: "answer-key/known-answers.json",
      docketVariants: "answer-key/docket-variants.json",
      knownAnswerCount: plan.answers.length,
      docketVariantCount: variants.length,
      defectCounts,
    },
  });

  return {
    profileDir,
    totalRows,
    tableRows,
    knownAnswerCount: plan.answers.length,
    docketVariantCount: variants.length,
  };
}

export interface GenerateSourceCliOptions {
  profile?: string;
  seed?: string | number;
  out?: string;
}

export const GENERATE_SOURCE_USAGE =
  "Usage: spaarke-data generate-source --profile <fixture|small|mid|large> [--seed <integer>] --out <dir>";

/** The `generate-source` command body. Returns the process exit code; writes nothing when the options are invalid. */
export function runGenerateSourceCommand(
  options: GenerateSourceCliOptions,
  io: { out: (m: string) => void; err: (m: string) => void } = {
    out: (m) => console.log(m),
    err: (m) => console.error(m),
  },
): number {
  const profile = options.profile ?? "";
  if (!isProfileName(profile)) {
    io.err(`Unknown profile "${profile}". Valid profiles: ${PROFILE_NAMES.join(", ")}.`);
    io.err(GENERATE_SOURCE_USAGE);
    return 1;
  }
  if (!options.out || options.out.trim() === "") {
    io.err("Missing required option --out <dir>.");
    io.err(GENERATE_SOURCE_USAGE);
    return 1;
  }
  const rawSeed = options.seed === undefined ? DEFAULT_SEED : Number(options.seed);
  if (!Number.isInteger(rawSeed) || rawSeed < 0 || rawSeed > 0xffffffff) {
    io.err(`Invalid seed "${options.seed}": use an integer from 0 to 4294967295.`);
    io.err(GENERATE_SOURCE_USAGE);
    return 1;
  }
  const started = Date.now();
  io.out(`Generating synthetic source-shaped data: profile=${profile} seed=${rawSeed} out=${path.resolve(options.out)}`);
  const result = generateSource({ profile, seed: rawSeed, outDir: options.out, log: io.out });
  io.out(
    `Done in ${((Date.now() - started) / 1000).toFixed(1)} s: ${result.totalRows.toLocaleString("en-US")} rows, ` +
      `${result.knownAnswerCount} planted defects, ${result.docketVariantCount} docket variants -> ${result.profileDir}`,
  );
  return 0;
}
