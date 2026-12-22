/**
 * Planted old-docket discrepancies (plants-manifest.json).
 *
 * The old docket starts as a copy of the true docket (the open Tasks the rules engine should produce) and
 * the plan then damages it in exactly five ways. The plan decides, from the profile and seed alone, which
 * true Tasks and which assets carry which plant. The old-docket writer asks the plan for each Task and
 * asset and, when a plant applies, changes the row AND records the manifest entry in the same call, so
 * the rows and the manifest cannot drift apart (the pattern of source-shaped defects.ts).
 *
 *   missing-task      a true open Task has no row in the old docket
 *   wrong-date        the old row's due date differs from the Task's (never equal)
 *   extra-task        an OPEN row on an open asset for a Task the rule set never produces
 *   closed-but-open   an OPEN row on a Closed asset (the true docket holds nothing for a Closed asset)
 *   wrong-attorney    the old row names another responsible attorney
 *
 * Matching key between the two docket files: (asset_id, task_code), unique per asset by construction.
 */

import { IpProfileSpec } from "./profiles";
import { PortfolioLayout } from "./portfolio";
import { makePermutation, mix32, hashString, pad } from "../source-shaped/rng";

export type PlantType = "missing-task" | "wrong-date" | "extra-task" | "closed-but-open" | "wrong-attorney";
export const PLANT_TYPES: readonly PlantType[] = [
  "missing-task",
  "wrong-date",
  "extra-task",
  "closed-but-open",
  "wrong-attorney",
];

/** A plant that changes a true Task's old row. */
export type TaskPlantType = "missing-task" | "wrong-date" | "wrong-attorney";
/** A plant that adds an old row to an asset. */
export type AssetPlantType = "extra-task" | "closed-but-open";

/** One entry of plants-manifest.json. */
export interface Plant {
  id: string;
  type: PlantType;
  assetId: string;
  taskCode: string;
  /** The true Task the plant damages; null for extra-task and closed-but-open (there is none). */
  trueTaskId: string | null;
  /** The old-docket row(s) carrying the plant; empty for missing-task (that is the point). */
  oldDocketRowIds: string[];
  /** The old-docket column the plant changes ("row" when the whole row is present or absent). */
  field: "row" | "due_date" | "responsible_attorney_id" | "status";
  expectedValue: string | null;
  plantedValue: string | null;
  note: string;
}

const MIN_PER_TYPE = 10;

function planCount(rate: number, base: number): number {
  return Math.min(base, Math.max(MIN_PER_TYPE, Math.round(base * rate)));
}

export class PlantPlan {
  readonly plants: Plant[] = [];
  readonly planned: Record<PlantType, number>;
  private readonly taskPerm: (i: number) => number;
  private readonly nMissing: number;
  private readonly nWrongDate: number;
  private readonly nWrongAttorney: number;
  /** Asset index -> plant kind (1 extra-task, 2 closed-but-open); 0 none. */
  private readonly assetMark: Uint8Array;

  constructor(profile: IpProfileSpec, seed: number, layout: PortfolioLayout) {
    const r = profile.plantRates;
    const tasks = layout.taskTotal;
    this.nMissing = planCount(r.missingTask, tasks);
    this.nWrongDate = planCount(r.wrongDate, tasks);
    this.nWrongAttorney = planCount(r.wrongAttorney, tasks);
    if (this.nMissing + this.nWrongDate + this.nWrongAttorney > tasks) {
      throw new Error(`Cannot plant ${this.nMissing + this.nWrongDate + this.nWrongAttorney} Task plants in ${tasks} Tasks`);
    }
    const nExtra = Math.min(layout.openAssets.length, planCount(r.extraTask, tasks));
    const nClosedOpen = planCount(r.closedButOpen, layout.closedAssets.length);
    this.planned = {
      "missing-task": this.nMissing,
      "wrong-date": this.nWrongDate,
      "extra-task": nExtra,
      "closed-but-open": nClosedOpen,
      "wrong-attorney": this.nWrongAttorney,
    };
    this.taskPerm = makePermutation(tasks, mix32(seed >>> 0, hashString("ip-portfolio:plant:tasks")));
    this.assetMark = new Uint8Array(layout.total);
    const openPerm = makePermutation(layout.openAssets.length, mix32(seed >>> 0, hashString("ip-portfolio:plant:extra")));
    for (let k = 0; k < nExtra; k++) this.assetMark[layout.openAssets[openPerm(k)]] = 1;
    const closedPerm = makePermutation(layout.closedAssets.length, mix32(seed >>> 0, hashString("ip-portfolio:plant:closed")));
    for (let k = 0; k < nClosedOpen; k++) this.assetMark[layout.closedAssets[closedPerm(k)]] = 2;
  }

  /** The plant, if any, on true Task `taskIndex` (each Task carries at most one). */
  taskPlant(taskIndex: number): TaskPlantType | undefined {
    const p = this.taskPerm(taskIndex);
    if (p < this.nMissing) return "missing-task";
    if (p < this.nMissing + this.nWrongDate) return "wrong-date";
    if (p < this.nMissing + this.nWrongDate + this.nWrongAttorney) return "wrong-attorney";
    return undefined;
  }

  /** The plant, if any, that adds a row to asset `assetIndex`. */
  assetPlant(assetIndex: number): AssetPlantType | undefined {
    const m = this.assetMark[assetIndex];
    return m === 1 ? "extra-task" : m === 2 ? "closed-but-open" : undefined;
  }

  /** Records the manifest entry for a plant that has just been applied to the old docket. */
  record(entry: Omit<Plant, "id">): void {
    this.plants.push({ id: `PLT-${pad(this.plants.length + 1, 6)}`, ...entry });
  }

  counts(): Record<PlantType, number> {
    const c = Object.fromEntries(PLANT_TYPES.map((t) => [t, 0])) as Record<PlantType, number>;
    for (const p of this.plants) c[p.type]++;
    return c;
  }
}
