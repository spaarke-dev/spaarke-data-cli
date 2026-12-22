/**
 * Code catalog for the IP-portfolio generator: filing types per right type and state, and the open Task
 * codes the "true docket" holds. Filing-type, route, kind and office codes follow the golden IP fact
 * fixtures (spaarke repo, content/docketing/golden/facts, IP fact contract 1.3.0). Task codes are
 * synthetic: they stand for the deadlines a docketing rule set would produce, not for real rule ids.
 */

import { IpType } from "./profiles";

export type StateKey = "ACTIVE" | "IN_FORCE" | "CLOSED";

export interface FilingTypeDef {
  code: string;
  routeCode: string;
  filingKindCode: string;
  subtypeCode: string | null;
  /** Office codes (ST.3) to pick from. */
  offices: readonly string[];
}

/** Weighted filing types per (type, state). Weights are relative. */
export interface WeightedFilingType {
  def: FilingTypeDef;
  weight: number;
}

const US = ["US"];
const T = (code: string, routeCode: string, filingKindCode: string, subtypeCode: string | null, offices: readonly string[]): FilingTypeDef => ({
  code,
  routeCode,
  filingKindCode,
  subtypeCode,
  offices,
});

const TM_US = T("US-TM-APP", "NATIONAL", "ORIGINAL", null, US);
const TM_IR = T("WO-TM-IR", "MADRID_IR", "ORIGINAL", null, ["WO"]);
const TM_MD = T("XX-TM-MD", "MADRID_DESIGNATION", "ORIGINAL", null, ["GB", "EM", "CA", "AU"]);
const PAT_PROV = T("US-PAT-PROV", "NATIONAL", "PROVISIONAL", "UTILITY", US);
const PAT_PCT = T("WO-PAT-PCT", "PCT_INTL", "ORIGINAL", null, ["WO"]);
const PAT_NS = T("US-PAT-NS", "PCT_NATIONAL_PHASE", "ORIGINAL", "UTILITY", US);
const PAT_CON = T("US-PAT-CON", "NATIONAL", "CONTINUATION", "UTILITY", US);
const PAT_EPCT = T("EP-PAT-EPCT", "REGIONAL_PCT_PHASE", "ORIGINAL", null, ["EP"]);
const PAT_VAL = T("XX-PAT-VAL", "VALIDATION", "ORIGINAL", null, ["GB", "DE", "FR"]);
const DES_EU = T("EM-DES-RCD", "EU_WIDE", "ORIGINAL", null, ["EM"]);

export const FILING_TYPES: Record<IpType, Record<StateKey, readonly WeightedFilingType[]>> = {
  TRADEMARK: {
    ACTIVE: [
      { def: TM_US, weight: 75 },
      { def: TM_IR, weight: 13 },
      { def: TM_MD, weight: 12 },
    ],
    IN_FORCE: [
      { def: TM_US, weight: 75 },
      { def: TM_IR, weight: 13 },
      { def: TM_MD, weight: 12 },
    ],
    CLOSED: [
      { def: TM_US, weight: 75 },
      { def: TM_IR, weight: 13 },
      { def: TM_MD, weight: 12 },
    ],
  },
  PATENT: {
    ACTIVE: [
      { def: PAT_PROV, weight: 10 },
      { def: PAT_PCT, weight: 15 },
      { def: PAT_NS, weight: 25 },
      { def: PAT_CON, weight: 20 },
      { def: PAT_EPCT, weight: 30 },
    ],
    IN_FORCE: [
      { def: PAT_NS, weight: 40 },
      { def: PAT_CON, weight: 25 },
      { def: PAT_EPCT, weight: 15 },
      { def: PAT_VAL, weight: 20 },
    ],
    CLOSED: [
      { def: PAT_PROV, weight: 10 },
      { def: PAT_NS, weight: 30 },
      { def: PAT_CON, weight: 20 },
      { def: PAT_EPCT, weight: 20 },
      { def: PAT_VAL, weight: 20 },
    ],
  },
  DESIGN: {
    ACTIVE: [{ def: DES_EU, weight: 1 }],
    IN_FORCE: [{ def: DES_EU, weight: 1 }],
    CLOSED: [{ def: DES_EU, weight: 1 }],
  },
};

export const TYPE_PREFIX: Record<IpType, string> = { TRADEMARK: "TM", PATENT: "PAT", DESIGN: "DES" };

export interface TaskCodeDef {
  code: string;
  triggerEvent: string;
}

const t = (code: string, triggerEvent: string): TaskCodeDef => ({ code, triggerEvent });

/** Open Task codes for an Active asset, in the order they are used (Base uses the first 5, Stress all 10). */
export const ACTIVE_TASKS: Record<IpType, readonly TaskCodeDef[]> = {
  TRADEMARK: [
    t("TM_RESPOND_OFFICE_ACTION", "OFFICE_ACTION"),
    t("TM_OPPOSITION_WINDOW_END", "PUBLICATION"),
    t("TM_STATEMENT_OF_USE_DUE", "NOTICE_OF_ALLOWANCE"),
    t("TM_EXAMINER_FOLLOW_UP", "FILING"),
    t("TM_PUBLICATION_REVIEW", "EXAMINATION"),
    t("TM_EXTENSION_REQUEST_DUE", "NOTICE_OF_ALLOWANCE"),
    t("TM_CLASS_FEE_CHECK", "FILING"),
    t("TM_PRIORITY_CLAIM_DEADLINE", "FILING"),
    t("TM_MADRID_DESIGNATION_CHECK", "FILING"),
    t("TM_CLIENT_INSTRUCTION_DUE", "FILING"),
  ],
  PATENT: [
    t("PAT_RESPOND_OFFICE_ACTION", "OFFICE_ACTION"),
    t("PAT_IDS_DUE", "FILING"),
    t("PAT_EXAMINATION_REQUEST", "FILING"),
    t("PAT_ISSUE_FEE_DUE", "NOTICE_OF_ALLOWANCE"),
    t("PAT_PCT_NATIONAL_PHASE_ENTRY", "PRIORITY"),
    t("PAT_RESPONSE_EXTENSION_DEADLINE", "OFFICE_ACTION"),
    t("PAT_PUBLICATION_CHECK", "FILING"),
    t("PAT_CONTINUATION_FILING_WINDOW", "NOTICE_OF_ALLOWANCE"),
    t("PAT_DIVISIONAL_WINDOW", "OFFICE_ACTION"),
    t("PAT_CLIENT_INSTRUCTION_DUE", "FILING"),
  ],
  DESIGN: [
    t("DES_RESPOND_OFFICE_ACTION", "OFFICE_ACTION"),
    t("DES_REGISTRATION_FEE_DUE", "FILING"),
    t("DES_PRIORITY_CLAIM_DEADLINE", "FILING"),
    t("DES_DRAWING_CORRECTION_DEADLINE", "OFFICE_ACTION"),
    t("DES_EXAMINER_FOLLOW_UP", "FILING"),
    t("DES_PUBLICATION_DEFERMENT_END", "FILING"),
    t("DES_OPPOSITION_WINDOW_END", "PUBLICATION"),
    t("DES_HAGUE_REFUSAL_PERIOD_END", "FILING"),
    t("DES_CLASS_CHECK", "FILING"),
    t("DES_CLIENT_INSTRUCTION_DUE", "FILING"),
  ],
};

/** Offsets of the three renewal Tasks from the next renewal date, in days (due date = renewal date + offset). */
export const RENEWAL_TASKS: Record<IpType, readonly { def: TaskCodeDef; dueOffsetDays: number }[]> = {
  TRADEMARK: [
    { def: t("TM_RENEWAL_FEE_DUE", "TERM_ANNIVERSARY"), dueOffsetDays: 0 },
    { def: t("TM_RENEWAL_REMINDER", "TERM_ANNIVERSARY"), dueOffsetDays: -180 },
    { def: t("TM_RENEWAL_GRACE_END", "TERM_ANNIVERSARY"), dueOffsetDays: 180 },
  ],
  PATENT: [
    { def: t("PAT_ANNUITY_DUE", "FILING_ANNIVERSARY"), dueOffsetDays: 0 },
    { def: t("PAT_ANNUITY_REMINDER", "FILING_ANNIVERSARY"), dueOffsetDays: -180 },
    { def: t("PAT_ANNUITY_GRACE_END", "FILING_ANNIVERSARY"), dueOffsetDays: 180 },
  ],
  DESIGN: [
    { def: t("DES_RENEWAL_FEE_DUE", "TERM_ANNIVERSARY"), dueOffsetDays: 0 },
    { def: t("DES_RENEWAL_REMINDER", "TERM_ANNIVERSARY"), dueOffsetDays: -180 },
    { def: t("DES_RENEWAL_GRACE_END", "TERM_ANNIVERSARY"), dueOffsetDays: 180 },
  ],
};

/** Codes of completed Tasks in the old docket (Stress adds these; the reconciliation ignores closed rows). */
export const HISTORY_TASK_CODES: readonly string[] = [
  "HIST_FILING_RECEIPT",
  "HIST_OFFICE_ACTION_RESPONSE",
  "HIST_PUBLICATION_NOTICE",
  "HIST_FEE_PAID",
  "HIST_CLIENT_REPORT",
  "HIST_PRIORITY_CLAIM",
  "HIST_EXAMINER_INTERVIEW",
  "HIST_DRAWINGS_FILED",
  "HIST_POWER_OF_ATTORNEY",
  "HIST_ASSIGNMENT_RECORDED",
  "HIST_SEARCH_REPORT_REVIEW",
  "HIST_CLASS_AMENDMENT",
];

/** Task codes only the legacy docket carries: a manually keyed row the rule set never produces. */
export const LEGACY_MANUAL_CODES: readonly string[] = [
  "LEGACY_MANUAL_FOLLOW_UP",
  "LEGACY_MANUAL_CALL_CLIENT",
  "LEGACY_MANUAL_CHECK_REGISTER",
  "LEGACY_MANUAL_DIARY_20Y",
  "LEGACY_MANUAL_WATCH_NOTICE",
  "LEGACY_MANUAL_REVIEW",
];

export const ATTORNEY_FIRST = ["Alder", "Briar", "Cedar", "Dune", "Ember", "Fern", "Grove", "Heath", "Iris", "Juniper", "Kestrel", "Linden"];
export const ATTORNEY_LAST = ["Ashdown", "Brookes", "Calloway", "Dunmore", "Eastcott", "Fairley", "Garrick", "Hollis", "Ironside", "Jessop", "Kinloch", "Lyndhurst"];
