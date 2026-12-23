/**
 * Size profiles for the source-shaped generator.
 *
 * Mid follows the data-onboarding design section 10.1 (a mid-sized IP firm): 138,000 IP rights
 * (TM 90k, patents 40k, designs 8k; 31% closed), ~70k families, ~650k party / class / link rows,
 * ~100k renewals, ~1.4M history actions, ~180k old-docket deadlines, ~35k organisations and
 * contacts, and document records (metadata only). Large is 5x Mid. Small is ~15k IP rights.
 * Fixture is a tiny profile (about 1,000 rows) that plants every defect and variant kind.
 *
 * All values are synthetic. Do not tune a profile without updating the notes in
 * projects/spaarke-data-onboarding-r1/notes/002-synthetic-generator.md.
 */

import { isoToDay } from "./rng";

export type ProfileName = "fixture" | "small" | "mid" | "large";
export const PROFILE_NAMES: readonly ProfileName[] = ["fixture", "small", "mid", "large"];

export const GENERATOR_VERSION = "1.0.0";

/** The "today" of the synthetic legacy system. Fixed so output never depends on the run date. */
export const AS_OF_DATE = "2026-12-07";
/** AS_OF_DATE as days since 1970-01-01. */
export const AS_OF_DAY = isoToDay(AS_OF_DATE);

/** The default seed (the day the generator was specified). */
export const DEFAULT_SEED = 20261207;

export const CLOSED_SHARE = 0.31;

export interface ProfileSpec {
  name: ProfileName;
  description: string;
  rights: { tm: number; pat: number; des: number };
  users: number;
  organisations: number;
  contacts: number;
  matters: number;
  families: number;
  /** Average child rows per right (each child count varies around its average). */
  partiesPerRight: number;
  classesPerRight: { tm: number; pat: number; des: number };
  linksPerRight: number;
  /** Probability that an in-force right has a second (earlier, paid) renewal row. */
  extraRenewalShare: number;
  actionsPerRight: number;
  docketRows: number;
  documents: number;
  /** How many of the canonical docket actions are used (even number; they pair up for split codes). */
  canonicalActions: number;
  /** Fixture plants fixed defect counts; the others plant at the per-table rates in defects.ts. */
  fixedDefectCounts: boolean;
}

const MID_RIGHTS = { tm: 90_000, pat: 40_000, des: 8_000 };

export const PROFILES: Record<ProfileName, ProfileSpec> = {
  fixture: {
    name: "fixture",
    description: "Tiny, committed-size test profile: every defect and docket variant kind appears.",
    rights: { tm: 24, pat: 12, des: 4 },
    users: 5,
    organisations: 12,
    contacts: 60,
    matters: 20,
    families: 25,
    partiesPerRight: 2.4,
    classesPerRight: { tm: 1.4, pat: 1.6, des: 1.0 },
    linksPerRight: 0.6,
    extraRenewalShare: 0.1,
    actionsPerRight: 6,
    docketRows: 150,
    documents: 40,
    canonicalActions: 6,
    fixedDefectCounts: true,
  },
  small: {
    name: "small",
    description: "~15,000 IP rights.",
    rights: { tm: 9_800, pat: 4_300, des: 900 },
    users: 40,
    organisations: 980,
    contacts: 2_830,
    matters: 870,
    families: 7_600,
    partiesPerRight: 2.4,
    classesPerRight: { tm: 1.4, pat: 1.6, des: 1.0 },
    linksPerRight: 0.6,
    extraRenewalShare: 0.05,
    actionsPerRight: 10.145,
    docketRows: 19_600,
    documents: 6_500,
    canonicalActions: 20,
    fixedDefectCounts: false,
  },
  mid: {
    name: "mid",
    description: "Mid-sized IP firm: 138,000 IP rights, ~1.4M history actions, ~2.6M rows in total.",
    rights: MID_RIGHTS,
    users: 250,
    organisations: 9_000,
    contacts: 26_000,
    matters: 8_000,
    families: 70_000,
    partiesPerRight: 2.4,
    classesPerRight: { tm: 1.4, pat: 1.6, des: 1.0 },
    linksPerRight: 0.6,
    extraRenewalShare: 0.05,
    actionsPerRight: 1_400_000 / 138_000,
    docketRows: 180_000,
    documents: 60_000,
    canonicalActions: 20,
    fixedDefectCounts: false,
  },
  large: {
    name: "large",
    description: "5x Mid. Generated on demand only; never commit.",
    rights: { tm: MID_RIGHTS.tm * 5, pat: MID_RIGHTS.pat * 5, des: MID_RIGHTS.des * 5 },
    users: 1_250,
    organisations: 45_000,
    contacts: 130_000,
    matters: 40_000,
    families: 350_000,
    partiesPerRight: 2.4,
    classesPerRight: { tm: 1.4, pat: 1.6, des: 1.0 },
    linksPerRight: 0.6,
    extraRenewalShare: 0.05,
    actionsPerRight: 1_400_000 / 138_000,
    docketRows: 900_000,
    documents: 300_000,
    canonicalActions: 20,
    fixedDefectCounts: false,
  },
};

export function isProfileName(value: string): value is ProfileName {
  return (PROFILE_NAMES as readonly string[]).includes(value);
}

export function totalRights(p: ProfileSpec): number {
  return p.rights.tm + p.rights.pat + p.rights.des;
}
