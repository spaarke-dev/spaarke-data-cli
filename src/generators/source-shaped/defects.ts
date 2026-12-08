/**
 * Planted data defects (answer key: known-answers.json).
 *
 * The plan decides, from the profile and seed alone, which rows of which table carry which defect.
 * The table generators ask the plan for each row and, when a defect applies, mutate the row AND
 * record the answer-key entry in the same step, so the rows and the key cannot drift apart:
 * a planted row always has an entry, and an entry always points at a row.
 *
 * Defect kinds and the check (FR-09) each must trip:
 *   unmapped-code                  code-list    a code value that is in no code list
 *   orphan                         referential  a child row whose parent id does not exist
 *   duplicate-contact-exact        dedupe       a contact identical to another except for its id
 *   duplicate-contact-near         dedupe       a contact that is the same person with small differences
 *   source-id-reserved-char        schema       a source id holding one of / < > * % & : \ ? + (FR-13)
 *   date-order-due-before-trigger  invariant    docket due date earlier than its trigger date
 *   date-order-closed-before-opened invariant   closed date earlier than opened date
 *   over-length-text               schema       text longer than the column's declared maximum length
 *   missing-required-value         schema       a required column left empty
 *   docket-missing-deadline        plausibility a history action implies an open deadline the docket lacks
 *   docket-wrong-date              plausibility a docket due date off its action's offset pattern
 * The `volume` check has no planted defect: it compares counts, which the manifest provides.
 */

import { AS_OF_DAY, ProfileSpec } from "./profiles";
import { CANONICAL_ACTIONS } from "./docketVariants";
import { Rng, pad, streamRng } from "./rng";

export type DefectKind =
  | "unmapped-code"
  | "orphan"
  | "duplicate-contact-exact"
  | "duplicate-contact-near"
  | "source-id-reserved-char"
  | "date-order-due-before-trigger"
  | "date-order-closed-before-opened"
  | "over-length-text"
  | "missing-required-value"
  | "docket-missing-deadline"
  | "docket-wrong-date";

export type ExpectedCheck = "schema" | "code-list" | "referential" | "invariant" | "dedupe" | "plausibility" | "volume";

/** One entry of answer-key/known-answers.json. */
export interface KnownAnswer {
  id: string;
  kind: DefectKind;
  expectedCheck: ExpectedCheck;
  table: string;
  sourceIds: string[];
  column: string;
  note: string;
}

/** What the plan says about one row. `a` and `b` carry kind-specific numbers. */
export interface Planted {
  kind: DefectKind;
  column: string;
  a?: number;
  b?: number;
}

/** The characters FR-13 forbids in a source id. */
export const RESERVED_CHARS: readonly string[] = ["/", "<", ">", "*", "%", "&", ":", "\\", "?", "+"];

export type Eligibility = "closed-right" | "closed-matter";

interface DefectSpec {
  kind: DefectKind;
  check: ExpectedCheck;
  table: string;
  column: string;
  /** Planted rows per table row (small, mid, large). */
  rate: number;
  /** Planted rows in the fixture profile. */
  fixtureCount: number;
  /** Floor for the rate-based profiles. */
  min: number;
  eligible?: Eligibility;
}

function spec(
  kind: DefectKind,
  check: ExpectedCheck,
  table: string,
  column: string,
  rate: number,
  fixtureCount: number,
  min = 1,
  eligible?: Eligibility,
): DefectSpec {
  return { kind, check, table, column, rate, fixtureCount, min, eligible };
}

/**
 * Every index-level defect, in planting order. Rates are fractions of the table's rows.
 * (docket-missing-deadline is planned separately: it is tied to a right and a canonical action.)
 * The duplicate-contact specs come last for contacts so originals are never planted rows.
 */
export const DEFECT_SPECS: readonly DefectSpec[] = [
  spec("unmapped-code", "code-list", "ip_rights", "status_code", 0.0004, 2),
  spec("unmapped-code", "code-list", "ip_parties", "role_code", 0.0002, 2),
  spec("unmapped-code", "code-list", "ip_actions", "action_code", 0.00005, 2),
  spec("orphan", "referential", "ip_rights", "family_id", 0.0003, 2),
  spec("orphan", "referential", "ip_parties", "right_id", 0.0001, 2),
  spec("orphan", "referential", "ip_classes", "right_id", 0.0001, 2),
  spec("orphan", "referential", "ip_actions", "right_id", 0.00003, 2),
  spec("orphan", "referential", "ip_renewals", "right_id", 0.0003, 2),
  spec("orphan", "referential", "documents", "right_id", 0.0003, 2),
  spec("source-id-reserved-char", "schema", "ip_parties", "party_id", 0.00005, 2, 2),
  spec("source-id-reserved-char", "schema", "ip_classes", "class_id", 0.00005, 2, 2),
  spec("source-id-reserved-char", "schema", "ip_links", "link_id", 0.0001, 2, 2),
  spec("source-id-reserved-char", "schema", "ip_renewals", "renewal_id", 0.0001, 2, 2),
  spec("source-id-reserved-char", "schema", "ip_actions", "action_id", 0.00001, 2, 2),
  spec("source-id-reserved-char", "schema", "docket_deadlines", "deadline_id", 0.0001, 2, 2),
  spec("source-id-reserved-char", "schema", "documents", "document_id", 0.0001, 2, 2),
  spec("date-order-due-before-trigger", "invariant", "docket_deadlines", "due_date", 0.0005, 2),
  spec("docket-wrong-date", "plausibility", "docket_deadlines", "due_date", 0.003, 3),
  spec("date-order-closed-before-opened", "invariant", "matters", "closed_on", 0.002, 2, 1, "closed-matter"),
  spec("date-order-closed-before-opened", "invariant", "ip_rights", "closed_on", 0.0003, 2, 1, "closed-right"),
  spec("over-length-text", "schema", "ip_rights", "title", 0.0002, 2),
  spec("over-length-text", "schema", "documents", "title", 0.0002, 2),
  spec("missing-required-value", "schema", "ip_rights", "application_no", 0.0003, 2),
  spec("missing-required-value", "schema", "contacts", "last_name", 0.002, 2),
  spec("missing-required-value", "schema", "matters", "matter_name", 0.002, 2),
  spec("duplicate-contact-exact", "dedupe", "contacts", "email", 0.004, 2),
  spec("duplicate-contact-near", "dedupe", "contacts", "email", 0.006, 4),
];

/** Fraction of in-force rights given a planted known-missing docket deadline. */
const MISSING_DEADLINE_RATE = 0.0005;
const MISSING_DEADLINE_FIXTURE_COUNT = 3;

export interface PlanInputs {
  profile: ProfileSpec;
  seed: number;
  /** Total rows per table (from the layout). */
  tableCounts: Record<string, number>;
  /** First ip_actions row index of each right (so a right's first history row can be reserved). */
  actionStart: Uint32Array;
  isClosedRight(i: number): boolean;
  isClosedMatter(i: number): boolean;
  rightFiling(i: number): number;
  /** In-force right indexes by ip type. */
  openRightsByType: Record<"TM" | "PAT" | "DES", Uint32Array>;
}

export class DefectPlan {
  readonly answers: KnownAnswer[] = [];
  /** right index -> canonical action index, for planted known-missing deadlines. */
  readonly missingByRight = new Map<number, number>();
  /** `${rightIdx}:${canonicalIdx}` pairs the docket generator must not produce. */
  readonly missingPairs = new Set<string>();
  plannedCount = 0;
  private orphanSeq = 0;
  private readonly tables = new Map<string, Map<number, Planted>>();

  add(table: string, index: number, planted: Planted): void {
    let m = this.tables.get(table);
    if (!m) {
      m = new Map();
      this.tables.set(table, m);
    }
    m.set(index, planted);
    this.plannedCount++;
  }

  get(table: string, index: number): Planted | undefined {
    return this.tables.get(table)?.get(index);
  }

  /** Records the answer-key entry for a defect that has just been applied to a row. */
  record(
    kind: DefectKind,
    check: ExpectedCheck,
    table: string,
    column: string,
    sourceIds: string[],
    note: string,
  ): void {
    this.answers.push({
      id: `KA-${pad(this.answers.length + 1, 6)}`,
      kind,
      expectedCheck: check,
      table,
      sourceIds,
      column,
      note,
    });
  }

  /** A parent id that cannot exist (used for orphans). */
  nextOrphanId(prefix: string): string {
    this.orphanSeq++;
    return `${prefix}-ORPH-${pad(this.orphanSeq, 6)}`;
  }
}

export function checkFor(kind: DefectKind): ExpectedCheck {
  switch (kind) {
    case "unmapped-code":
      return "code-list";
    case "orphan":
      return "referential";
    case "duplicate-contact-exact":
    case "duplicate-contact-near":
      return "dedupe";
    case "date-order-due-before-trigger":
    case "date-order-closed-before-opened":
      return "invariant";
    case "docket-missing-deadline":
    case "docket-wrong-date":
      return "plausibility";
    default:
      return "schema";
  }
}

function sample(
  rng: Rng,
  total: number,
  count: number,
  taken: Set<number>,
  ok?: (i: number) => boolean,
): number[] {
  const out: number[] = [];
  let guard = 0;
  while (out.length < count && guard < count * 200 + 5000) {
    guard++;
    const i = rng.int(0, total - 1);
    if (taken.has(i) || (ok && !ok(i))) continue;
    taken.add(i);
    out.push(i);
  }
  for (let i = 0; out.length < count && i < total; i++) {
    if (taken.has(i) || (ok && !ok(i))) continue;
    taken.add(i);
    out.push(i);
  }
  if (out.length < count) {
    throw new Error(`Cannot plant ${count} defects in a table of ${total} rows (only ${out.length} eligible)`);
  }
  return out;
}

export function buildDefectPlan(input: PlanInputs): DefectPlan {
  const { profile, seed, tableCounts } = input;
  const plan = new DefectPlan();
  const rng = streamRng(seed, "defect-plan");
  const takenByTable = new Map<string, Set<number>>();
  const taken = (table: string): Set<number> => {
    let s = takenByTable.get(table);
    if (!s) {
      s = new Set();
      takenByTable.set(table, s);
    }
    return s;
  };

  // Known-missing docket deadlines first: they reserve the first history row of a chosen right.
  const actionCount = profile.canonicalActions;
  const inForce = input.openRightsByType.TM.length + input.openRightsByType.PAT.length + input.openRightsByType.DES.length;
  const missingCount = profile.fixedDefectCounts
    ? MISSING_DEADLINE_FIXTURE_COUNT
    : Math.max(1, Math.round(inForce * MISSING_DEADLINE_RATE));
  const usedRights = new Set<number>();
  for (let n = 0; n < missingCount; n++) {
    const a = n % actionCount;
    const action = CANONICAL_ACTIONS[a];
    const list = input.openRightsByType[action.context.ipType];
    if (list.length === 0) continue;
    for (let attempt = 0; attempt < 300; attempt++) {
      const r = list[rng.int(0, list.length - 1)];
      if (usedRights.has(r)) continue;
      const window = Math.min(action.medianDays - action.spreadDays - 1, AS_OF_DAY - input.rightFiling(r));
      if (window < 0) continue;
      usedRights.add(r);
      const triggerDay = AS_OF_DAY - rng.int(0, window);
      const rowIndex = input.actionStart[r];
      taken("ip_actions").add(rowIndex);
      plan.add("ip_actions", rowIndex, { kind: "docket-missing-deadline", column: "action_code", a, b: triggerDay });
      plan.missingByRight.set(r, a);
      plan.missingPairs.add(`${r}:${a}`);
      break;
    }
  }

  let reservedCounter = 0;
  for (const s of DEFECT_SPECS) {
    const total = tableCounts[s.table];
    const count = profile.fixedDefectCounts ? s.fixtureCount : Math.max(s.min, Math.round(total * s.rate));
    const ok =
      s.eligible === "closed-right"
        ? input.isClosedRight
        : s.eligible === "closed-matter"
          ? input.isClosedMatter
          : undefined;
    const rows = sample(rng, total, count, taken(s.table), ok);
    let nearVariant = 0;
    for (const i of rows) {
      const planted: Planted = { kind: s.kind, column: s.column };
      if (s.kind === "source-id-reserved-char") {
        planted.a = reservedCounter++ % RESERVED_CHARS.length;
      } else if (s.kind === "duplicate-contact-exact" || s.kind === "duplicate-contact-near") {
        planted.a = sample(rng, total, 1, taken(s.table))[0]; // the original contact
        if (s.kind === "duplicate-contact-near") planted.b = nearVariant++ % 4;
      }
      plan.add(s.table, i, planted);
    }
  }
  return plan;
}
