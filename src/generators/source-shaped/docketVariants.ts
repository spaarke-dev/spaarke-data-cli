/**
 * Planted docket naming variants (answer key: docket-variants.json).
 *
 * A legacy docket names the same kind of deadline in many ways. For each canonical docket action
 * (the Spaarke-side target) this module emits legacy codes and labels of every variant kind:
 *   abbreviation  a short code and abbreviated label
 *   typo          a misspelt label and a code with a transposed letter
 *   per-office    one code and label per patent / trademark office (context.office differs)
 *   merged        two legacy codes that both mean the one canonical action
 *   split         one legacy code that means two different canonical actions, told apart by context
 *                 (the code is shared by a pair of canonical actions; the context differs)
 * Every variant carries the due-minus-trigger offset pattern of its canonical action, so grouping
 * by offsets (FR-21 method 2) can recover the group. Open and completed tasks are both generated.
 *
 * The same plan objects produce the docket rows and the answer-key entries, so they cannot drift.
 */

import { Rng, streamRng } from "./rng";

export type IpType = "TM" | "PAT" | "DES";
export type TriggerColumn =
  | "filing_date"
  | "priority_date"
  | "publication_date"
  | "registration_date"
  | "grant_date"
  | "office_action_date";
export type VariantKind = "abbreviation" | "typo" | "per-office" | "merged" | "split";

export interface DocketContext {
  office: string;
  jurisdiction: string;
  ipType: IpType;
  matterType: string;
}

export interface OffsetPattern {
  triggerColumn: TriggerColumn;
  medianDays: number;
  spreadDays: number;
}

/** One entry of answer-key/docket-variants.json. */
export interface DocketVariantEntry {
  variantKind: VariantKind;
  legacyCode: string;
  legacyLabel: string;
  context: DocketContext;
  intendedTarget: string;
  canonicalGroupId: string;
  offsetPattern: OffsetPattern;
  sourceIds: string[];
}

export interface CanonicalAction {
  groupId: string;
  /** Stem of the legacy codes. */
  stem: string;
  label: string;
  context: DocketContext;
  trigger: TriggerColumn;
  medianDays: number;
  spreadDays: number;
  /** A Spaarke event type code, `Custom` or `HistoryOnly`. */
  target: string;
  /** Code of the history action that implies this deadline (a planted "known miss" uses it). */
  triggerActionCode: string;
}

function ca(
  n: number,
  stem: string,
  label: string,
  ipType: IpType,
  matterType: string,
  office: string,
  jurisdiction: string,
  trigger: TriggerColumn,
  medianDays: number,
  spreadDays: number,
  target: string,
): CanonicalAction {
  return {
    groupId: `CG-${String(n).padStart(2, "0")}-${stem}`,
    stem,
    label,
    context: { office, jurisdiction, ipType, matterType },
    trigger,
    medianDays,
    spreadDays,
    target,
    triggerActionCode: `TRG-${stem}`,
  };
}

/**
 * The canonical actions, in pairs (0,1), (2,3), ...: each pair shares one split legacy code and its
 * two members differ by context. Medians are chosen so offset grouping separates every pair member.
 */
export const CANONICAL_ACTIONS: readonly CanonicalAction[] = [
  ca(1, "TOAR", "Office Action Response Due", "TM", "PROSECUTION", "USPTO", "US", "office_action_date", 90, 5, "EVT-TM-OA-RESPONSE"),
  ca(2, "POAR", "Office Action Response Due", "PAT", "PROSECUTION", "USPTO", "US", "office_action_date", 180, 10, "EVT-PAT-OA-RESPONSE"),
  ca(3, "TRNW", "Registration Renewal Due", "TM", "MAINTENANCE", "USPTO", "US", "registration_date", 3650, 14, "EVT-TM-RENEWAL"),
  ca(4, "DRNW", "Design Registration Renewal Due", "DES", "MAINTENANCE", "EUIPO", "EU", "registration_date", 1825, 14, "EVT-DES-RENEWAL"),
  ca(5, "TOPE", "Opposition Period Ends", "TM", "OPPOSITION", "EUIPO", "EU", "publication_date", 30, 3, "EVT-TM-OPPOSITION-END"),
  ca(6, "TPAM", "Amendment After Publication Due", "TM", "PROSECUTION", "EUIPO", "EU", "publication_date", 75, 4, "EVT-TM-AMEND-PUBLISHED"),
  ca(7, "PEXR", "Request For Examination Due", "PAT", "PROSECUTION", "EPO", "EP", "filing_date", 1095, 20, "EVT-PAT-EXAM-REQUEST"),
  ca(8, "DDEF", "Deferment Of Publication Ends", "DES", "PROSECUTION", "EUIPO", "EU", "filing_date", 910, 15, "HistoryOnly"),
  ca(9, "PANN", "Annuity Fee Due", "PAT", "MAINTENANCE", "EPO", "EP", "grant_date", 365, 7, "EVT-PAT-ANNUITY"),
  ca(10, "PMNT", "Maintenance Fee Window Opens", "PAT", "MAINTENANCE", "USPTO", "US", "grant_date", 1278, 30, "EVT-PAT-MAINTENANCE-FEE"),
  ca(11, "TDOU", "Declaration Of Use Due", "TM", "MAINTENANCE", "USPTO", "US", "registration_date", 2190, 30, "EVT-TM-DECLARATION-USE"),
  ca(12, "TCAU", "Declaration Of Use Due Canada", "TM", "MAINTENANCE", "CIPO", "CA", "registration_date", 1095, 30, "Custom"),
  ca(13, "PPRI", "Priority Claim Deadline", "PAT", "PROSECUTION", "EPO", "EP", "priority_date", 365, 3, "EVT-PAT-PRIORITY-CLAIM"),
  ca(14, "DPRI", "Design Priority Deadline", "DES", "PROSECUTION", "EUIPO", "EU", "priority_date", 183, 3, "EVT-DES-PRIORITY-CLAIM"),
  ca(15, "TPRI", "Trademark Priority Deadline", "TM", "PROSECUTION", "EUIPO", "EU", "priority_date", 150, 3, "EVT-TM-PRIORITY-CLAIM"),
  ca(16, "PPCT", "PCT National Phase Entry", "PAT", "PROSECUTION", "WIPO", "WO", "priority_date", 912, 15, "EVT-PAT-PCT-NATIONAL"),
  ca(17, "TUKR", "UK Trademark Renewal Due", "TM", "MAINTENANCE", "UKIPO", "GB", "filing_date", 3650, 10, "EVT-TM-RENEWAL-UK"),
  ca(18, "DEUR", "EU Design Renewal Due", "DES", "MAINTENANCE", "EUIPO", "EU", "filing_date", 1825, 10, "EVT-DES-RENEWAL-EU"),
  ca(19, "PGRF", "Grant Fee Payment Due", "PAT", "PROSECUTION", "EPO", "EP", "office_action_date", 120, 6, "EVT-PAT-GRANT-FEE"),
  ca(20, "TOPR", "Opposition Response Due", "TM", "OPPOSITION", "EUIPO", "EU", "office_action_date", 45, 3, "EVT-TM-OPPOSITION-RESPONSE"),
];

/** Ambiguous legacy labels for the shared code of each canonical pair (index = pair number). */
const SPLIT_LABELS: readonly string[] = [
  "Response Due",
  "Renewal Due",
  "Opposition Or Amendment Period",
  "Examination Or Deferment",
  "Fee Due",
  "Use Declaration",
  "Priority Deadline",
  "Priority Or National Phase",
  "Renewal",
  "Grant Or Opposition Response",
];

const OFFICES_BY_TYPE: Record<IpType, ReadonlyArray<{ office: string; jurisdiction: string }>> = {
  TM: [
    { office: "USPTO", jurisdiction: "US" },
    { office: "EUIPO", jurisdiction: "EU" },
    { office: "UKIPO", jurisdiction: "GB" },
    { office: "CIPO", jurisdiction: "CA" },
    { office: "WIPO", jurisdiction: "WO" },
  ],
  PAT: [
    { office: "USPTO", jurisdiction: "US" },
    { office: "EPO", jurisdiction: "EP" },
    { office: "UKIPO", jurisdiction: "GB" },
    { office: "CIPO", jurisdiction: "CA" },
    { office: "DPMA", jurisdiction: "DE" },
  ],
  DES: [
    { office: "USPTO", jurisdiction: "US" },
    { office: "EUIPO", jurisdiction: "EU" },
    { office: "UKIPO", jurisdiction: "GB" },
    { office: "DPMA", jurisdiction: "DE" },
  ],
};

const ABBREVIATIONS: Record<string, string> = {
  Office: "Off",
  Action: "Act",
  Response: "Resp",
  Registration: "Reg",
  Renewal: "Renew",
  Declaration: "Decl",
  Maintenance: "Maint",
  Amendment: "Amdt",
  Examination: "Exam",
  Request: "Req",
  Opposition: "Opp",
  Publication: "Pub",
  Priority: "Prio",
  Payment: "Pmt",
  Deadline: "DL",
  Trademark: "TM",
  Application: "Appl",
  Deferment: "Defer",
  Period: "Per",
  National: "Natl",
};

export function abbreviateLabel(label: string): string {
  return label
    .split(" ")
    .map((w) => ABBREVIATIONS[w] ?? (w.length > 5 ? w.slice(0, 4) : w))
    .join(" ");
}

/** Introduces two typos (a transposition and a dropped letter) so the result differs from the input. */
export function misspellLabel(label: string, rng: Rng): string {
  const words = label.split(" ");
  const candidates = words.map((w, i) => ({ w, i })).filter((x) => x.w.length >= 5);
  const picked = new Set<number>();
  for (let n = 0; n < 2 && candidates.length > 0; n++) {
    const c = candidates[rng.int(0, candidates.length - 1)];
    if (picked.has(c.i)) continue;
    picked.add(c.i);
    const w = words[c.i];
    const at = rng.int(1, w.length - 3);
    words[c.i] = n === 0 ? w.slice(0, at) + w[at + 1] + w[at] + w.slice(at + 2) : w.slice(0, at) + w.slice(at + 1);
  }
  const out = words.join(" ");
  return out === label ? label + "s" : out;
}

export function misspellCode(stem: string): string {
  const a = stem[stem.length - 2];
  const b = stem[stem.length - 1];
  return a !== b ? stem.slice(0, -2) + b + a : stem + "X";
}

/** A planned variant: the answer-key entry plus how many open and completed tasks to generate. */
export interface VariantPlan {
  entry: DocketVariantEntry;
  actionIdx: number;
  weight: number;
  quota: number;
  openQuota: number;
}

const OPEN_SHARE = 0.45;

export function buildVariantPlans(actionCount: number, seed: number, totalRows: number): VariantPlan[] {
  if (actionCount % 2 !== 0 || actionCount < 2 || actionCount > CANONICAL_ACTIONS.length) {
    throw new Error(`canonicalActions must be an even number between 2 and ${CANONICAL_ACTIONS.length}`);
  }
  const rng = streamRng(seed, "docket-variants");
  const plans: VariantPlan[] = [];
  const add = (
    kind: VariantKind,
    actionIdx: number,
    code: string,
    label: string,
    context: DocketContext,
    weight: number,
  ): void => {
    const a = CANONICAL_ACTIONS[actionIdx];
    plans.push({
      entry: {
        variantKind: kind,
        legacyCode: code,
        legacyLabel: label,
        context,
        intendedTarget: a.target,
        canonicalGroupId: a.groupId,
        offsetPattern: { triggerColumn: a.trigger, medianDays: a.medianDays, spreadDays: a.spreadDays },
        sourceIds: [],
      },
      actionIdx,
      weight,
      quota: 0,
      openQuota: 0,
    });
  };

  for (let k = 0; k < actionCount; k++) {
    const a = CANONICAL_ACTIONS[k];
    add("abbreviation", k, a.stem, abbreviateLabel(a.label), { ...a.context }, 3);
    add("typo", k, misspellCode(a.stem), misspellLabel(a.label, rng), { ...a.context }, 1);
    const others = OFFICES_BY_TYPE[a.context.ipType].filter((o) => o.office !== a.context.office);
    for (let n = 0; n < 2; n++) {
      const o = others[(k + n) % others.length];
      add(
        "per-office",
        k,
        `${a.stem}-${o.office}`,
        `${o.office}: ${a.label}`,
        { ...a.context, office: o.office, jurisdiction: o.jurisdiction },
        2,
      );
    }
    add("merged", k, `${a.stem}1`, a.label, { ...a.context }, 2);
    add("merged", k, `${a.stem}2`, `${a.label} (Final)`, { ...a.context }, 2);
    const pair = Math.floor(k / 2);
    add("split", k, `SP${String(pair + 1).padStart(2, "0")}`, SPLIT_LABELS[pair], { ...a.context }, 2);
  }

  apportion(plans, Math.max(totalRows, plans.length * 2));
  return plans;
}

/** Distributes `total` rows over plans by weight, at least 2 each (one open, one completed). */
function apportion(plans: VariantPlan[], total: number): void {
  const weightSum = plans.reduce((s, p) => s + p.weight, 0);
  let assigned = 0;
  for (const p of plans) {
    p.quota = Math.max(2, Math.floor((total * p.weight) / weightSum));
    assigned += p.quota;
  }
  let i = 0;
  while (assigned < total) {
    plans[i % plans.length].quota++;
    assigned++;
    i++;
  }
  while (assigned > total) {
    const p = plans[i % plans.length];
    if (p.quota > 2) {
      p.quota--;
      assigned--;
    }
    i++;
  }
  for (const p of plans) {
    p.openQuota = Math.min(p.quota - 1, Math.max(1, Math.round(p.quota * OPEN_SHARE)));
  }
}

/** One slot per docket row: variantIndex * 2 + (open ? 1 : 0), shuffled deterministically. */
export function buildSlots(plans: readonly VariantPlan[], seed: number): Uint16Array {
  const total = plans.reduce((s, p) => s + p.quota, 0);
  const slots = new Uint16Array(total);
  let n = 0;
  plans.forEach((p, v) => {
    for (let k = 0; k < p.quota; k++) slots[n++] = v * 2 + (k < p.openQuota ? 1 : 0);
  });
  const rng = streamRng(seed, "docket-slots");
  for (let i = slots.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const t = slots[i];
    slots[i] = slots[j];
    slots[j] = t;
  }
  return slots;
}

/** An in-pattern offset: median +/- spread. */
export function naturalOffset(rng: Rng, p: OffsetPattern): number {
  return rng.int(p.medianDays - p.spreadDays, p.medianDays + p.spreadDays);
}

/** An offset clearly outside the pattern (a planted wrong date). */
export function wrongOffset(rng: Rng, p: OffsetPattern): number {
  return p.medianDays + p.spreadDays + rng.int(20, 300);
}
