/**
 * IP-portfolio generator: orchestration and the `generate-ip-portfolio` command body.
 *
 * Builds a synthetic IP portfolio (trademarks, patents, designs; Active, In force, Closed) at the sizes of the
 * rules-engine volume model, the "true docket" (the open Tasks a rules engine should produce for it), and an
 * old-docket export derived from the true docket with planted discrepancies and a manifest of every plant.
 *
 * Output (fixed layout; the rules-engine tasks M2-M7 and the task 416 reconciliation test cite it):
 *   DIR/{profile}/{scenario}/manifest.json
 *   DIR/{profile}/{scenario}/plants-manifest.json
 *   DIR/{profile}/{scenario}/tables/ip_assets.csv        asset rows shaped like the golden IpRightFacts
 *   DIR/{profile}/{scenario}/tables/attorneys.csv
 *   DIR/{profile}/{scenario}/tables/expected_tasks.csv   the true docket: every open Task
 *   DIR/{profile}/{scenario}/tables/old_docket.csv       the legacy export, with the plants
 *
 * Everything is synthetic (docs/DATA-PROVENANCE.md); the same profile, scenario and seed give byte-identical output.
 * It is a sibling of `generate-source`: nothing in the source-shaped generator changes.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { CsvFileWriter, writeJsonFile } from "../source-shaped/csvWriter";
import { hashString, rowRng } from "../source-shaped/rng";
import { ACTIVE_TASKS, ATTORNEY_FIRST, ATTORNEY_LAST, HISTORY_TASK_CODES, LEGACY_MANUAL_CODES } from "./catalog";
import {
  AssetFacts,
  AS_OF_DAY,
  assetFactsFor,
  attorneyId,
  buildLayout,
  dayToIso,
  historyRowsFor,
  tasksFor,
} from "./portfolio";
import { PLANT_TYPES, PlantPlan, PlantType } from "./plants";
import {
  AS_OF_DATE,
  DEFAULT_SEED,
  IP_GENERATOR_VERSION,
  IP_PROFILE_NAMES,
  IP_SCENARIOS,
  IP_TYPES,
  IpProfileName,
  IpProfileSpec,
  IpScenario,
  isIpProfileName,
  isIpScenario,
  loadIpProfile,
  totalAssets,
} from "./profiles";

export { IP_PROFILE_NAMES, IP_SCENARIOS, loadIpProfile } from "./profiles";
export type { IpProfileName, IpProfileSpec, IpScenario } from "./profiles";

const SALT_PLANT = hashString("ip-portfolio:plant-values");
const SALT_HISTORY = hashString("ip-portfolio:history");
const SALT_EXTRA = hashString("ip-portfolio:extra");

const PROVENANCE =
  "All values are synthetic. Asset, Task and docket-row ids carry a SYN prefix, application and registration numbers " +
  "carry a SYN prefix, attorney names come from built-in synthetic lists and attorney emails use the reserved " +
  ".example TLD. No real people, firms, clients, matters or registration numbers; no copied datasets.";

export interface GenerateIpPortfolioOptions {
  /** A shipped profile name, or a profile object (tests pass a scaled-down one). */
  profile: IpProfileName | IpProfileSpec;
  scenario: IpScenario;
  seed: number;
  outDir: string;
  log?: (message: string) => void;
}

export interface GenerateIpPortfolioResult {
  scenarioDir: string;
  assets: number;
  expectedTasks: number;
  oldDocketRows: number;
  plantCounts: Record<PlantType, number>;
  contentHash: string;
}

interface Column {
  name: string;
  type: string;
  /** The IpRightFacts path (golden fact fixtures, contract 1.3.0) the column carries, when there is one. */
  factPath?: string;
}

const col = (name: string, type: string, factPath?: string): Column => ({ name, type, factPath });

const ASSET_COLUMNS: Column[] = [
  col("asset_id", "string", "rightId"),
  col("ip_type", "string", "ipType"),
  col("asset_state", "string"),
  col("filing_type_code", "string", "filingType.code"),
  col("route_code", "string", "filingType.routeCode"),
  col("filing_kind_code", "string", "filingType.filingKindCode"),
  col("subtype_code", "string", "filingType.subtypeCode"),
  col("office_code", "string", "office.st3Code"),
  col("lifecycle", "string", "status.lifecycle"),
  col("stage_code", "string", "status.stageCode"),
  col("closed_reason_code", "string", "status.closedReasonCode"),
  col("st27_state", "string", "status.st27State"),
  col("filing_date", "date", "dates.filing"),
  col("earliest_priority_date", "date", "dates.earliestPriority"),
  col("publication_date", "date", "dates.publication"),
  col("grant_date", "date", "dates.grant"),
  col("registration_date", "date", "dates.registration"),
  col("designation_date", "date", "dates.designation"),
  col("expiry_date", "date", "dates.expiry"),
  col("next_renewal_date", "date", "dates.nextRenewal"),
  col("closed_date", "date"),
  col("entity_size", "string", "entitySize"),
  col("claims_count", "integer", "claimsCount"),
  col("application_no", "string", "numbers.applicationNormalised"),
  col("registration_no", "string", "numbers.registrationNormalised"),
  col("responsible_attorney_id", "string"),
];
const ATTORNEY_COLUMNS: Column[] = [col("attorney_id", "string"), col("display_name", "string"), col("email", "string")];
const EXPECTED_COLUMNS: Column[] = [
  col("task_id", "string"),
  col("asset_id", "string"),
  col("task_code", "string"),
  col("trigger_event", "string"),
  col("trigger_date", "date"),
  col("due_date", "date"),
  col("responsible_attorney_id", "string"),
];
const OLD_DOCKET_COLUMNS: Column[] = [
  col("docket_row_id", "string"),
  col("asset_id", "string"),
  col("task_code", "string"),
  col("trigger_date", "date"),
  col("due_date", "date"),
  col("status", "string"),
  col("completed_date", "date"),
  col("responsible_attorney_id", "string"),
];

const nz = (day: number | null): string => (day === null ? "" : dayToIso(day));
const ns = (v: string | number | null): string => (v === null ? "" : String(v));

function assetRow(f: AssetFacts, attorney: string): string[] {
  return [
    f.assetId,
    f.ipType,
    f.state,
    f.filingType.code,
    f.filingType.routeCode,
    f.filingType.filingKindCode,
    ns(f.filingType.subtypeCode),
    f.officeCode,
    f.lifecycle,
    f.stageCode,
    ns(f.closedReasonCode),
    f.st27State,
    nz(f.filing),
    nz(f.earliestPriority),
    nz(f.publication),
    nz(f.grant),
    nz(f.registration),
    nz(f.designation),
    nz(f.expiry),
    nz(f.nextRenewal),
    nz(f.closedDate),
    ns(f.entitySize),
    ns(f.claimsCount),
    f.applicationNo,
    ns(f.registrationNo),
    attorney,
  ];
}

function sha256File(file: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

export function generateIpPortfolio(options: GenerateIpPortfolioOptions): GenerateIpPortfolioResult {
  const { scenario, seed, outDir } = options;
  const log = options.log ?? (() => undefined);
  const profile: IpProfileSpec = typeof options.profile === "string" ? loadIpProfile(options.profile) : options.profile;
  const scenarioDir = path.join(outDir, profile.name, scenario);
  const layout = buildLayout(profile, scenario, seed);
  const plan = new PlantPlan(profile, seed, layout);

  const assets = new CsvFileWriter(path.join(scenarioDir, "tables", "ip_assets.csv"), ASSET_COLUMNS.map((c) => c.name));
  const expected = new CsvFileWriter(path.join(scenarioDir, "tables", "expected_tasks.csv"), EXPECTED_COLUMNS.map((c) => c.name));
  const old = new CsvFileWriter(path.join(scenarioDir, "tables", "old_docket.csv"), OLD_DOCKET_COLUMNS.map((c) => c.name));
  const attorneysWriter = new CsvFileWriter(path.join(scenarioDir, "tables", "attorneys.csv"), ATTORNEY_COLUMNS.map((c) => c.name));

  for (let a = 0; a < profile.attorneys; a++) {
    const first = ATTORNEY_FIRST[a % ATTORNEY_FIRST.length];
    const last = ATTORNEY_LAST[Math.floor(a / ATTORNEY_FIRST.length) % ATTORNEY_LAST.length];
    const suffix = Math.floor(a / (ATTORNEY_FIRST.length * ATTORNEY_LAST.length));
    const name = suffix === 0 ? `${first} ${last}` : `${first} ${last} ${suffix + 1}`;
    attorneysWriter.writeRow([attorneyId(a), name, `${first}.${last}${suffix === 0 ? "" : suffix + 1}@syn-ip-firm.example`.toLowerCase()]);
  }
  attorneysWriter.close();

  let oldSeq = 0;
  const nextOldId = (): string => `SYN-OD-${String(++oldSeq).padStart(8, "0")}`;
  const oldRow = (id: string, asset: string, code: string, trigger: number, due: number, status: string, completed: number | null, atty: number): void =>
    old.writeRow([id, asset, code, dayToIso(trigger), dayToIso(due), status, nz(completed), attorneyId(atty)]);

  for (let i = 0; i < layout.total; i++) {
    const f = assetFactsFor(profile, layout, seed, i);
    assets.writeRow(assetRow(f, attorneyId(f.attorneyIndex)));

    for (const t of tasksFor(layout, seed, f)) {
      expected.writeRow([t.taskId, t.assetId, t.taskCode, t.triggerEvent, dayToIso(t.triggerDay), dayToIso(t.dueDay), attorneyId(t.attorneyIndex)]);
      const kind = plan.taskPlant(t.index);
      const trueDue = dayToIso(t.dueDay);
      if (kind === "missing-task") {
        // The old docket has no row for this Task; the manifest entry is the only trace of it.
        plan.record({
          type: kind,
          assetId: t.assetId,
          taskCode: t.taskCode,
          trueTaskId: t.taskId,
          oldDocketRowIds: [],
          field: "row",
          expectedValue: `OPEN row, due ${trueDue}`,
          plantedValue: null,
          note: "The true Task has no row in the old docket.",
        });
      } else if (kind === "wrong-date") {
        const r = rowRng(seed, SALT_PLANT, t.index);
        const delta = r.int(1, 60) * (r.chance(0.5) ? 1 : -1);
        const id = nextOldId();
        oldRow(id, t.assetId, t.taskCode, t.triggerDay, t.dueDay + delta, "OPEN", null, t.attorneyIndex);
        plan.record({
          type: kind,
          assetId: t.assetId,
          taskCode: t.taskCode,
          trueTaskId: t.taskId,
          oldDocketRowIds: [id],
          field: "due_date",
          expectedValue: trueDue,
          plantedValue: dayToIso(t.dueDay + delta),
          note: `The old row's due date is ${Math.abs(delta)} days ${delta > 0 ? "late" : "early"}.`,
        });
      } else if (kind === "wrong-attorney") {
        const r = rowRng(seed, SALT_PLANT, t.index);
        const other = (t.attorneyIndex + 1 + r.int(0, profile.attorneys - 2)) % profile.attorneys;
        const id = nextOldId();
        oldRow(id, t.assetId, t.taskCode, t.triggerDay, t.dueDay, "OPEN", null, other);
        plan.record({
          type: kind,
          assetId: t.assetId,
          taskCode: t.taskCode,
          trueTaskId: t.taskId,
          oldDocketRowIds: [id],
          field: "responsible_attorney_id",
          expectedValue: attorneyId(t.attorneyIndex),
          plantedValue: attorneyId(other),
          note: "The old row names a different responsible attorney than the asset's.",
        });
      } else {
        oldRow(nextOldId(), t.assetId, t.taskCode, t.triggerDay, t.dueDay, "OPEN", null, t.attorneyIndex);
      }
    }

    // Stress: completed legacy rows the reconciliation must ignore (not a discrepancy).
    const hist = historyRowsFor(layout, scenario, profile, i);
    if (hist > HISTORY_TASK_CODES.length) {
      throw new Error(`Asset ${f.assetId} needs ${hist} history rows; the catalog has ${HISTORY_TASK_CODES.length} codes`);
    }
    for (let h = 0; h < hist; h++) {
      const r = rowRng(seed, SALT_HISTORY, i * 16 + h);
      const due = AS_OF_DAY - r.int(30, 1500);
      oldRow(nextOldId(), f.assetId, HISTORY_TASK_CODES[h], due - r.int(30, 200), due, "CLOSED", due - r.int(0, 20), f.attorneyIndex);
    }

    const extra = plan.assetPlant(i);
    if (extra) {
      const r = rowRng(seed, SALT_EXTRA, i);
      const id = nextOldId();
      const due = AS_OF_DAY + r.int(7, 400);
      if (extra === "extra-task") {
        const code = LEGACY_MANUAL_CODES[r.int(0, LEGACY_MANUAL_CODES.length - 1)];
        oldRow(id, f.assetId, code, due - 120, due, "OPEN", null, f.attorneyIndex);
        plan.record({
          type: extra,
          assetId: f.assetId,
          taskCode: code,
          trueTaskId: null,
          oldDocketRowIds: [id],
          field: "row",
          expectedValue: null,
          plantedValue: `OPEN row ${code}, due ${dayToIso(due)}`,
          note: "A manually keyed row for a Task the rule set never produces.",
        });
      } else {
        const code = ACTIVE_TASKS[f.ipType][r.int(0, ACTIVE_TASKS[f.ipType].length - 1)].code;
        oldRow(id, f.assetId, code, due - 120, due, "OPEN", null, f.attorneyIndex);
        plan.record({
          type: extra,
          assetId: f.assetId,
          taskCode: code,
          trueTaskId: null,
          oldDocketRowIds: [id],
          field: "status",
          expectedValue: `no open Task (asset is Closed: ${f.closedReasonCode})`,
          plantedValue: "OPEN",
          note: "An OPEN row on a Closed asset.",
        });
      }
    }
  }

  const assetRows = assets.close();
  const expectedRows = expected.close();
  const oldRows = old.close();
  if (expectedRows !== layout.taskTotal) throw new Error(`Wrote ${expectedRows} expected Tasks, layout expected ${layout.taskTotal}`);
  if (assetRows !== layout.total) throw new Error(`Wrote ${assetRows} assets, layout expected ${layout.total}`);
  const plantCounts = plan.counts();
  for (const type of PLANT_TYPES) {
    if (plantCounts[type] !== plan.planned[type]) {
      throw new Error(`Planned ${plan.planned[type]} ${type} plants but recorded ${plantCounts[type]}`);
    }
  }
  log(`  ip_assets: ${assetRows.toLocaleString("en-US")} rows`);
  log(`  expected_tasks: ${expectedRows.toLocaleString("en-US")} rows`);
  log(`  old_docket: ${oldRows.toLocaleString("en-US")} rows`);

  writeJsonFile(path.join(scenarioDir, "plants-manifest.json"), {
    profile: profile.name,
    scenario,
    seed,
    generatorVersion: IP_GENERATOR_VERSION,
    synthetic: true,
    asOfDate: AS_OF_DATE,
    matchKey: ["asset_id", "task_code"],
    expectedTasksFile: "tables/expected_tasks.csv",
    oldDocketFile: "tables/old_docket.csv",
    plantCounts,
    plantTotal: plan.plants.length,
    plants: plan.plants,
  });

  const assetCounts = IP_TYPES.map((type) => ({
    type,
    target: profile.assets[type],
    generated: {
      active: layout.stateCounts[type].ACTIVE,
      inForce: layout.stateCounts[type].IN_FORCE,
      closed: layout.stateCounts[type].CLOSED,
    },
  }));

  const tableDefs = [
    { name: "ip_assets", columns: ASSET_COLUMNS, rows: assetRows, idColumn: "asset_id" },
    { name: "attorneys", columns: ATTORNEY_COLUMNS, rows: profile.attorneys, idColumn: "attorney_id" },
    { name: "expected_tasks", columns: EXPECTED_COLUMNS, rows: expectedRows, idColumn: "task_id" },
    { name: "old_docket", columns: OLD_DOCKET_COLUMNS, rows: oldRows, idColumn: "docket_row_id" },
  ];

  // File hashes: every output file but the manifest itself (which lists them).
  const files = ["plants-manifest.json", ...tableDefs.map((t) => `tables/${t.name}.csv`)].sort().map((rel) => {
    const abs = path.join(scenarioDir, rel);
    return { path: rel, bytes: fs.statSync(abs).size, sha256: sha256File(abs) };
  });
  const contentHash = crypto
    .createHash("sha256")
    .update(files.map((f) => `${f.path} ${f.sha256}\n`).join(""))
    .digest("hex");

  writeJsonFile(path.join(scenarioDir, "manifest.json"), {
    profile: profile.name,
    scenario,
    seed,
    generatorVersion: IP_GENERATOR_VERSION,
    synthetic: true,
    provenance: PROVENANCE,
    asOfDate: AS_OF_DATE,
    description: profile.description,
    volumeModel: profile.volumeModel,
    scenarioParameters: profile.scenarios[scenario],
    assetTotal: totalAssets(profile),
    assetCounts,
    openTasks: expectedRows,
    oldDocketRows: oldRows,
    plantsManifest: "plants-manifest.json",
    plantCounts,
    tables: tableDefs.map((t) => ({
      name: t.name,
      file: `tables/${t.name}.csv`,
      rowCount: t.rows,
      columns: t.columns,
      primarySourceIdColumn: t.idColumn,
    })),
    files,
    contentHash,
  });

  return { scenarioDir, assets: assetRows, expectedTasks: expectedRows, oldDocketRows: oldRows, plantCounts, contentHash };
}

export interface GenerateIpPortfolioCliOptions {
  profile?: string;
  scenario?: string;
  seed?: string | number;
  out?: string;
}

export const GENERATE_IP_PORTFOLIO_USAGE =
  "Usage: spaarke-data generate-ip-portfolio --profile <ip-portfolio-small|ip-portfolio-mid> " +
  "[--scenario <base|stress>] [--seed <integer>] --out <dir>";

/** The `generate-ip-portfolio` command body. Returns the process exit code; writes nothing when the options are invalid. */
export function runGenerateIpPortfolioCommand(
  options: GenerateIpPortfolioCliOptions,
  io: { out: (m: string) => void; err: (m: string) => void } = {
    out: (m) => console.log(m),
    err: (m) => console.error(m),
  },
): number {
  const profile = options.profile ?? "";
  if (!isIpProfileName(profile)) {
    io.err(`Unknown profile "${profile}". Valid profiles: ${IP_PROFILE_NAMES.join(", ")}.`);
    io.err(GENERATE_IP_PORTFOLIO_USAGE);
    return 1;
  }
  const scenario = options.scenario ?? "base";
  if (!isIpScenario(scenario)) {
    io.err(`Unknown scenario "${scenario}". Valid scenarios: ${IP_SCENARIOS.join(", ")}.`);
    io.err(GENERATE_IP_PORTFOLIO_USAGE);
    return 1;
  }
  if (!options.out || options.out.trim() === "") {
    io.err("Missing required option --out <dir>.");
    io.err(GENERATE_IP_PORTFOLIO_USAGE);
    return 1;
  }
  const rawSeed = options.seed === undefined ? DEFAULT_SEED : Number(options.seed);
  if (!Number.isInteger(rawSeed) || rawSeed < 0 || rawSeed > 0xffffffff) {
    io.err(`Invalid seed "${options.seed}": use an integer from 0 to 4294967295.`);
    io.err(GENERATE_IP_PORTFOLIO_USAGE);
    return 1;
  }
  const started = Date.now();
  io.out(`Generating synthetic IP portfolio: profile=${profile} scenario=${scenario} seed=${rawSeed} out=${path.resolve(options.out)}`);
  const result = generateIpPortfolio({ profile, scenario, seed: rawSeed, outDir: options.out, log: io.out });
  const plants = PLANT_TYPES.map((t) => `${t}=${result.plantCounts[t]}`).join(" ");
  io.out(
    `Done in ${((Date.now() - started) / 1000).toFixed(1)} s: ${result.assets.toLocaleString("en-US")} assets, ` +
      `${result.expectedTasks.toLocaleString("en-US")} open Tasks, ${result.oldDocketRows.toLocaleString("en-US")} old-docket rows, ` +
      `plants (${plants}), content hash ${result.contentHash} -> ${result.scenarioDir}`,
  );
  return 0;
}
