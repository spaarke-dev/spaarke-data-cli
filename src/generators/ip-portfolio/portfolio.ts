/**
 * The synthetic IP portfolio: the layout (which asset index is which type and state, how many open Tasks
 * it has) and the per-asset facts and Tasks. Everything is a pure function of (profile, scenario, seed,
 * asset index), so any asset can be recomputed and the output is byte-identical for the same seed.
 *
 * Asset states follow the volume model: Active (pending, being prosecuted), In force (registered or
 * granted, renewals ahead) and Closed. Only Active and In-force assets have open Tasks (volume model
 * section 3: closed matters are skipped by the docket build).
 */

import {
  ACTIVE_TASKS,
  FILING_TYPES,
  FilingTypeDef,
  RENEWAL_TASKS,
  StateKey,
  TYPE_PREFIX,
  WeightedFilingType,
} from "./catalog";
import { AS_OF_DATE, IP_TYPES, IpProfileSpec, IpScenario, IpType } from "./profiles";
import { civilFromDays, daysFromCivil, dayToIso, hashString, isoToDay, makePermutation, mix32, pad, rowRng } from "../source-shaped/rng";

export const AS_OF_DAY = isoToDay(AS_OF_DATE);

const SALT_ASSET = hashString("ip-portfolio:asset");
const SALT_TASK = hashString("ip-portfolio:task");

const STATE_KEYS: readonly StateKey[] = ["ACTIVE", "IN_FORCE", "CLOSED"];

export interface PortfolioLayout {
  total: number;
  /** Asset index -> index into IP_TYPES. */
  typeOf: Uint8Array;
  /** Asset index -> index into STATE_KEYS (0 Active, 1 In force, 2 Closed). */
  stateOf: Uint8Array;
  /** Asset index -> 1-based ordinal within its type (the number in the asset id). */
  ordinalInType: Uint32Array;
  /** Open Tasks of asset i are true-task indexes taskStart[i] .. taskStart[i + 1] - 1. */
  taskStart: Uint32Array;
  /** Totals. */
  taskTotal: number;
  stateCounts: Record<IpType, Record<StateKey, number>>;
  /** Asset indexes by state, in index order. */
  openAssets: Uint32Array;
  closedAssets: Uint32Array;
}

/** floor(f * n) without a float edge at exact products (f = 1.5, 3.0 and similar). */
function floorScaled(f: number, n: number): number {
  return Math.floor(f * n + 1e-9);
}

/** round-half-up(f * n): the cumulative total of a fractional per-asset average (1.5 x 7,881 = 11,822). */
function roundScaled(f: number, n: number): number {
  return Math.floor(f * n + 0.5 + 1e-9);
}

export function buildLayout(profile: IpProfileSpec, scenario: IpScenario, seed: number): PortfolioLayout {
  const sc = profile.scenarios[scenario];
  let total = 0;
  for (const type of IP_TYPES) {
    const c = profile.assets[type];
    total += c.active + c.inForce + c.closed;
  }
  const typeOf = new Uint8Array(total);
  const stateOf = new Uint8Array(total);
  const ordinalInType = new Uint32Array(total);
  const taskStart = new Uint32Array(total + 1);
  const stateCounts = {} as Record<IpType, Record<StateKey, number>>;

  // Assets are laid out type by type; inside a type the state is dealt through a bijection, so the
  // counts per state are exact and the states are scattered, not in blocks.
  let index = 0;
  const open: number[] = [];
  const closed: number[] = [];
  for (let ti = 0; ti < IP_TYPES.length; ti++) {
    const type = IP_TYPES[ti];
    const c = profile.assets[type];
    const n = c.active + c.inForce + c.closed;
    const perm = makePermutation(n, mix32(seed >>> 0, hashString(`ip-portfolio:state:${type}`)));
    stateCounts[type] = { ACTIVE: c.active, IN_FORCE: c.inForce, CLOSED: c.closed };
    for (let k = 0; k < n; k++, index++) {
      const q = perm(k);
      const s = q < c.active ? 0 : q < c.active + c.inForce ? 1 : 2;
      typeOf[index] = ti;
      stateOf[index] = s;
      ordinalInType[index] = k + 1;
      if (s === 2) closed.push(index);
      else open.push(index);
    }
  }

  // Open Task counts: an integer per Active asset; In-force assets share a possibly fractional average
  // exactly (cumulative round-half-up), so 1.5 gives alternating 2 and 1 and a total equal to 1.5 x count, rounded.
  let inForceSeen = 0;
  for (let i = 0; i < total; i++) {
    let count = 0;
    if (stateOf[i] === 0) count = sc.openTasksPerActive;
    else if (stateOf[i] === 1) {
      count = roundScaled(sc.openTasksPerInForce, inForceSeen + 1) - roundScaled(sc.openTasksPerInForce, inForceSeen);
      inForceSeen++;
    }
    taskStart[i + 1] = taskStart[i] + count;
  }

  return {
    total,
    typeOf,
    stateOf,
    ordinalInType,
    taskStart,
    taskTotal: taskStart[total],
    stateCounts,
    openAssets: Uint32Array.from(open),
    closedAssets: Uint32Array.from(closed),
  };
}

/** Completed (history) rows per asset in the old docket: (rows per open Task - 1) of the asset's Tasks, cumulatively rounded. */
export function historyRowsFor(layout: PortfolioLayout, scenario: IpScenario, profile: IpProfileSpec, i: number): number {
  const extra = profile.scenarios[scenario].oldDocketRowsPerOpenTask - 1;
  if (extra <= 0) return 0;
  return floorScaled(extra, layout.taskStart[i + 1]) - floorScaled(extra, layout.taskStart[i]);
}

export function assetId(layout: PortfolioLayout, i: number): string {
  return `SYN-${TYPE_PREFIX[IP_TYPES[layout.typeOf[i]]]}-${pad(layout.ordinalInType[i], 6)}`;
}

export function attorneyId(n: number): string {
  return `SYN-ATY-${pad(n + 1, 3)}`;
}

// ─── Asset facts ─────────────────────────────────────────────────────────────

export interface AssetFacts {
  index: number;
  assetId: string;
  ipType: IpType;
  state: StateKey;
  filingType: FilingTypeDef;
  officeCode: string;
  lifecycle: "PENDING" | "IN_FORCE" | "CLOSED";
  stageCode: string;
  closedReasonCode: string | null;
  st27State: string;
  filing: number;
  earliestPriority: number | null;
  publication: number | null;
  grant: number | null;
  registration: number | null;
  designation: number | null;
  expiry: number | null;
  nextRenewal: number | null;
  closedDate: number | null;
  entitySize: string | null;
  claimsCount: number | null;
  applicationNo: string;
  registrationNo: string | null;
  attorneyIndex: number;
}

const RENEWAL_TERM_YEARS: Record<IpType, number> = { TRADEMARK: 10, PATENT: 1, DESIGN: 5 };

function addYears(day: number, years: number): number {
  const { y, m, d } = civilFromDays(day);
  // Keep the day unless the target month is shorter (29 February in a common year).
  const monthLength = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return daysFromCivil(y + years, m, Math.min(d, monthLength));
}

function weighted(list: readonly WeightedFilingType[], u: number): FilingTypeDef {
  let sum = 0;
  for (const w of list) sum += w.weight;
  let x = u * sum;
  for (const w of list) {
    if (x < w.weight) return w.def;
    x -= w.weight;
  }
  return list[list.length - 1].def;
}

export function assetFactsFor(profile: IpProfileSpec, layout: PortfolioLayout, seed: number, i: number): AssetFacts {
  const ipType = IP_TYPES[layout.typeOf[i]];
  const stateKey = STATE_KEYS[layout.stateOf[i]];
  const rng = rowRng(seed, SALT_ASSET, i);
  const filingType = weighted(FILING_TYPES[ipType][stateKey], rng.next());
  const officeCode = filingType.offices[rng.int(0, filingType.offices.length - 1)];
  const attorneyIndex = rng.int(0, profile.attorneys - 1);
  const isMadrid = filingType.routeCode === "MADRID_IR" || filingType.routeCode === "MADRID_DESIGNATION";
  const isProvisional = filingType.filingKindCode === "PROVISIONAL";

  let filing: number;
  let lifecycle: AssetFacts["lifecycle"];
  let stageCode: string;
  let closedReasonCode: string | null = null;
  let st27State = "ACTIVE";
  let publication: number | null = null;
  let grant: number | null = null;
  let registration: number | null = null;
  let expiry: number | null = null;
  let nextRenewal: number | null = null;
  let closedDate: number | null = null;

  if (stateKey === "ACTIVE") {
    lifecycle = "PENDING";
    filing = AS_OF_DAY - rng.int(400, 1800);
    if (isProvisional || ipType === "DESIGN") stageCode = rng.chance(0.6) ? "FILED" : "EXAMINATION";
    else stageCode = ["FILED", "EXAMINATION", "PUBLISHED"][rng.int(0, 2)];
    if (stageCode === "PUBLISHED") publication = filing + rng.int(150, 330);
  } else if (stateKey === "IN_FORCE") {
    lifecycle = "IN_FORCE";
    // Patent annuities fall due yearly, so the next one is within a year; trademark and design terms are longer.
    nextRenewal = AS_OF_DAY + rng.int(185, ipType === "PATENT" ? 364 : 1100);
    // No renewal on 29 February: its anniversary in a common year is the 28th, so the facts and the due date would disagree.
    const renewal = civilFromDays(nextRenewal);
    if (renewal.m === 2 && renewal.d === 29) nextRenewal -= 1;
    if (ipType === "TRADEMARK") {
      stageCode = "REGISTERED";
      registration = addYears(nextRenewal, -10 * rng.int(1, 2));
      filing = registration - rng.int(300, 900);
      publication = registration - rng.int(60, 200);
      expiry = nextRenewal;
    } else if (ipType === "DESIGN") {
      stageCode = "REGISTERED";
      filing = addYears(nextRenewal, -5 * rng.int(1, 4));
      registration = filing + rng.int(7, 40);
      publication = registration + rng.int(10, 60);
      expiry = nextRenewal;
    } else {
      stageCode = "GRANTED";
      filing = addYears(nextRenewal, -rng.int(5, 17));
      grant = Math.min(filing + rng.int(900, 1800), AS_OF_DAY - rng.int(30, 300));
      publication = filing + 548;
      expiry = addYears(filing, 20);
    }
  } else {
    lifecycle = "CLOSED";
    st27State = "ENDED";
    closedDate = AS_OF_DAY - rng.int(30, 2500);
    filing = closedDate - rng.int(200, 3000);
    const span = closedDate - filing;
    const reached = rng.next();
    if (reached < 0.5 || isProvisional) stageCode = reached < 0.25 || isProvisional ? "FILED" : "EXAMINATION";
    else {
      stageCode = ipType === "PATENT" ? "GRANTED" : "REGISTERED";
      const at = filing + rng.int(Math.floor(span * 0.3), Math.floor(span * 0.8));
      if (ipType === "PATENT") grant = at;
      else registration = at;
    }
    const reasons = ["ABANDONED", "EXPIRED", "LAPSED", "WITHDRAWN", "REFUSED"];
    closedReasonCode = reasons[rng.int(0, reasons.length - 1)];
    if (closedReasonCode === "EXPIRED") expiry = closedDate;
  }

  let earliestPriority: number | null = null;
  if (ipType === "PATENT" && !isProvisional) {
    // PCT and regional phases always claim priority; a national filing does about half the time.
    if (filingType.routeCode !== "NATIONAL" || rng.chance(0.5)) earliestPriority = filing - rng.int(30, 330);
  } else if (isMadrid) {
    earliestPriority = filing - rng.int(30, 180);
  }
  const designation = filingType.routeCode === "MADRID_DESIGNATION" ? filing + rng.int(30, 200) : null;

  const prefix = TYPE_PREFIX[ipType];
  const applicationNo = `SYN-${prefix}-${pad(9_000_000 + layout.ordinalInType[i], 8)}`;
  const registrationNo = registration !== null || grant !== null ? `SYN-${prefix}-R${pad(5_000_000 + layout.ordinalInType[i], 8)}` : null;

  return {
    index: i,
    assetId: assetId(layout, i),
    ipType,
    state: stateKey,
    filingType,
    officeCode,
    lifecycle,
    stageCode,
    closedReasonCode,
    st27State,
    filing,
    earliestPriority,
    publication,
    grant,
    registration,
    designation,
    expiry,
    nextRenewal,
    closedDate,
    entitySize: ipType === "PATENT" && !isProvisional && filingType.offices[0] === "US" ? ["SMALL", "LARGE", "MICRO"][rng.int(0, 2)] : null,
    claimsCount: ipType === "PATENT" && !isProvisional ? rng.int(3, 40) : null,
    applicationNo,
    registrationNo,
    attorneyIndex,
  };
}

// ─── Open Tasks (the true docket) ────────────────────────────────────────────

export interface TrueTask {
  /** Global true-task index (0-based, in asset order). */
  index: number;
  taskId: string;
  assetId: string;
  taskCode: string;
  triggerEvent: string;
  triggerDay: number;
  dueDay: number;
  attorneyIndex: number;
}

export function trueTaskId(index: number): string {
  return `SYN-TSK-${pad(index + 1, 8)}`;
}

/** The open Tasks of one asset. */
export function tasksFor(layout: PortfolioLayout, seed: number, facts: AssetFacts): TrueTask[] {
  const out: TrueTask[] = [];
  const first = layout.taskStart[facts.index];
  const count = layout.taskStart[facts.index + 1] - first;
  for (let j = 0; j < count; j++) {
    const index = first + j;
    const rng = rowRng(seed, SALT_TASK, index);
    let code: string;
    let triggerEvent: string;
    let dueDay: number;
    let triggerDay: number;
    if (facts.state === "ACTIVE") {
      const def = ACTIVE_TASKS[facts.ipType][j];
      code = def.code;
      triggerEvent = def.triggerEvent;
      dueDay = AS_OF_DAY + rng.int(7, 540);
      // The trigger event has happened: never later than the day before the as-of date.
      triggerDay = Math.min(dueDay - (90 + 30 * j), AS_OF_DAY - 1 - rng.int(0, 120));
    } else {
      const r = RENEWAL_TASKS[facts.ipType][j];
      code = r.def.code;
      triggerEvent = r.def.triggerEvent;
      dueDay = (facts.nextRenewal as number) + r.dueOffsetDays;
      // The trigger is the previous term anniversary (always past): 10 years for a trademark, 5 for a design, 1 for a patent.
      triggerDay = addYears(facts.nextRenewal as number, -RENEWAL_TERM_YEARS[facts.ipType]);
    }
    out.push({
      index,
      taskId: trueTaskId(index),
      assetId: facts.assetId,
      taskCode: code,
      triggerEvent,
      triggerDay,
      dueDay,
      attorneyIndex: facts.attorneyIndex,
    });
  }
  return out;
}

export { dayToIso, SALT_TASK, SALT_ASSET };
