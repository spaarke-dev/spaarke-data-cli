/**
 * Profiles for the IP-portfolio generator (`generate-ip-portfolio`).
 *
 * The profile numbers live in JSON files at `profiles/ip-portfolio-{small,mid}.json` (repo root) so the
 * rules-engine project can read the same figures the generator uses. The counts are the volume model's
 * (spaarke-rules-engine-r1 notes/volume-model.md sections 3 and 4.1), taken exactly, so the generated
 * assets match the model with no rounding error.
 *
 * The generator reuses the source-shaped generator's "today" (AS_OF_DATE) and default seed, so both
 * generators describe the same synthetic world. Nothing here changes a source-shaped profile.
 */

import * as fs from "fs";
import * as path from "path";
import { AS_OF_DATE, DEFAULT_SEED } from "../source-shaped/profiles";

export { AS_OF_DATE, DEFAULT_SEED };

export const IP_PROFILE_NAMES = ["ip-portfolio-small", "ip-portfolio-mid"] as const;
export type IpProfileName = (typeof IP_PROFILE_NAMES)[number];

export const IP_SCENARIOS = ["base", "stress"] as const;
export type IpScenario = (typeof IP_SCENARIOS)[number];

export const IP_TYPES = ["TRADEMARK", "PATENT", "DESIGN"] as const;
export type IpType = (typeof IP_TYPES)[number];

export const IP_GENERATOR_VERSION = "1.0.0";

export interface StateCounts {
  active: number;
  inForce: number;
  closed: number;
}

export interface ScenarioSpec {
  /** Open Tasks per Active asset (integer). */
  openTasksPerActive: number;
  /** Open Tasks per In-force asset (may be fractional: 1.5 means the average is exactly 1.5). */
  openTasksPerInForce: number;
  /** Old-docket rows per open Task. 1.0 means the old docket holds the open Tasks and nothing else. */
  oldDocketRowsPerOpenTask: number;
}

/** Planted discrepancies per open Task (missing, wrong date, extra, wrong attorney) or per Closed asset (closedButOpen); at least 10 of each type. */
export interface PlantRates {
  missingTask: number;
  wrongDate: number;
  extraTask: number;
  wrongAttorney: number;
  closedButOpen: number;
}

export interface IpProfileSpec {
  /** A shipped profile name, or any name for a scaled-down profile built in a test. */
  name: string;
  description: string;
  volumeModel: string;
  assets: Record<IpType, StateCounts>;
  scenarios: Record<IpScenario, ScenarioSpec>;
  plantRates: PlantRates;
  attorneys: number;
}

export function isIpProfileName(value: string): value is IpProfileName {
  return (IP_PROFILE_NAMES as readonly string[]).includes(value);
}

export function isIpScenario(value: string): value is IpScenario {
  return (IP_SCENARIOS as readonly string[]).includes(value);
}

/** The profile folder: `<repo>/profiles`, found from src/ (ts-node, jest) and from dist/ alike. */
export const PROFILES_DIR = path.resolve(__dirname, "..", "..", "..", "profiles");

function requireNumber(value: unknown, what: string, integer: boolean): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || (integer && !Number.isInteger(value))) {
    throw new Error(`IP-portfolio profile: ${what} must be a non-negative ${integer ? "integer" : "number"}`);
  }
  return value;
}

/** Validates a parsed profile (also used by tests that build a scaled-down profile). */
export function validateIpProfile(raw: unknown, expectedName?: string): IpProfileSpec {
  const p = raw as Partial<IpProfileSpec> | null;
  if (!p || typeof p !== "object") throw new Error("IP-portfolio profile: not an object");
  if (typeof p.name !== "string" || (expectedName !== undefined && p.name !== expectedName)) {
    throw new Error(`IP-portfolio profile: name must be "${expectedName ?? "<string>"}"`);
  }
  for (const t of IP_TYPES) {
    const c = p.assets?.[t];
    for (const k of ["active", "inForce", "closed"] as const) requireNumber(c?.[k], `assets.${t}.${k}`, true);
  }
  for (const s of IP_SCENARIOS) {
    const sc = p.scenarios?.[s];
    requireNumber(sc?.openTasksPerActive, `scenarios.${s}.openTasksPerActive`, true);
    requireNumber(sc?.openTasksPerInForce, `scenarios.${s}.openTasksPerInForce`, false);
    const rows = requireNumber(sc?.oldDocketRowsPerOpenTask, `scenarios.${s}.oldDocketRowsPerOpenTask`, false);
    if (rows < 1) throw new Error(`IP-portfolio profile: scenarios.${s}.oldDocketRowsPerOpenTask must be >= 1`);
    const per = Math.max(sc?.openTasksPerActive ?? 0, sc?.openTasksPerInForce ?? 0);
    if ((sc?.openTasksPerActive ?? 0) > ACTIVE_TASK_CODES_PER_TYPE || (sc?.openTasksPerInForce ?? 0) > 3) {
      throw new Error(
        `IP-portfolio profile: scenarios.${s} asks for ${per} open Tasks per asset; the catalog has ` +
          `${ACTIVE_TASK_CODES_PER_TYPE} Active and 3 In-force codes`,
      );
    }
  }
  for (const k of ["missingTask", "wrongDate", "extraTask", "wrongAttorney", "closedButOpen"] as const) {
    requireNumber(p.plantRates?.[k], `plantRates.${k}`, false);
  }
  requireNumber(p.attorneys, "attorneys", true);
  if ((p.attorneys as number) < 2) throw new Error("IP-portfolio profile: attorneys must be at least 2");
  return p as IpProfileSpec;
}

/** Task codes available per Active asset and type (the catalog in assets.ts holds ten). */
export const ACTIVE_TASK_CODES_PER_TYPE = 10;

export function loadIpProfile(name: IpProfileName): IpProfileSpec {
  const file = path.join(PROFILES_DIR, `${name}.json`);
  return validateIpProfile(JSON.parse(fs.readFileSync(file, "utf8")), name);
}

export function totalAssets(p: IpProfileSpec): number {
  let n = 0;
  for (const t of IP_TYPES) n += p.assets[t].active + p.assets[t].inForce + p.assets[t].closed;
  return n;
}
