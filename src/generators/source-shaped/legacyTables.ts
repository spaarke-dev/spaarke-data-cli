/**
 * The legacy tables of the synthetic source system.
 *
 * Shape: what a legacy IP / practice management system hands over (one CSV per table, legacy
 * column names, legacy code lists), not Spaarke rows. Every value is synthetic: names, organisations,
 * addresses and registration numbers come from the built-in lists and patterns below (registration
 * and application numbers carry a SYN prefix; email domains use the reserved `.example` TLD; phone
 * numbers use the fictional 555-01xx range).
 *
 * Each table is a generator of string rows. A row is a pure function of (seed, table, row index),
 * so rows can be recomputed (a duplicate contact re-derives its original) and no table is held in memory.
 */

import { FieldType } from "../../types/entity";
import { DefectPlan, Planted, RESERVED_CHARS, checkFor } from "./defects";
import {
  CANONICAL_ACTIONS,
  IpType,
  TriggerColumn,
  VariantPlan,
  naturalOffset,
  wrongOffset,
} from "./docketVariants";
import { AS_OF_DAY, CLOSED_SHARE, ProfileSpec, totalRights } from "./profiles";
import { Rng, dayToIso, hashString, makePermutation, pad, rowRng } from "./rng";

export const TABLE_ORDER = [
  "users",
  "organisations",
  "contacts",
  "matters",
  "ip_families",
  "ip_rights",
  "ip_parties",
  "ip_classes",
  "ip_links",
  "ip_renewals",
  "ip_actions",
  "docket_deadlines",
  "documents",
  "code_lists",
] as const;
export type TableName = (typeof TABLE_ORDER)[number];

export interface ColumnDef {
  name: string;
  type: FieldType;
  required?: boolean;
  /** Declared maximum text length. */
  maxLength?: number;
  /** Name of the code list the value must belong to. */
  codeList?: string;
  /** `date` for ISO yyyy-mm-dd values (type is `datetime`). */
  format?: "date";
}

export interface ParentRef {
  column: string;
  parentTable: TableName;
  parentColumn: string;
}

export interface TableDef {
  name: TableName;
  /** The primary source-id column (becomes sprk_sourceid at load time). */
  idColumn: string;
  columns: ColumnDef[];
  parents: ParentRef[];
  rows(ctx: GenContext): Generator<string[]>;
}

/** Declared maximum lengths for the over-length defect. */
export const RIGHT_TITLE_MAX = 200;
export const DOCUMENT_TITLE_MAX = 250;

// ─── Synthetic pools ─────────────────────────────────────────────────────────

const FIRST_NAMES = [
  "Alan", "Beatrix", "Carlos", "Dana", "Elena", "Farid", "Greta", "Hugo", "Ines", "Jonas",
  "Katya", "Liam", "Mei", "Nikolai", "Olivia", "Pavel", "Quentin", "Rosa", "Sven", "Tamsin",
  "Uma", "Viktor", "Wanda", "Xavier", "Yusuf", "Zora", "Amara", "Boris", "Chloe", "Dmitri",
  "Esme", "Felix", "Gianna", "Hana", "Ivan", "Jada", "Kofi", "Leila", "Mateo", "Nadia",
  "Oskar", "Priya", "Rafael", "Sofia", "Tomas", "Ursula", "Vera", "Wei", "Ximena", "Yara",
  "Zane", "Anders", "Bianca", "Cyrus", "Delphine", "Emil", "Fiona", "Gustav", "Helena", "Isaac",
  "Juno", "Kasper", "Lucia", "Marek", "Nora", "Orla", "Piotr", "Rhea", "Soren", "Talia",
  "Ugo", "Vanya", "Willem", "Xenia", "Yosef", "Zelda", "André", "Renée", "Zoë", "Björn",
];
const SURNAME_PRE = [
  "Mar", "Tav", "Quil", "Hol", "Bren", "Dar", "Kes", "Lor", "Mon", "Nor", "Pel", "Ros",
  "Sar", "Tor", "Vel", "Wen", "Yar", "Zen", "Ald", "Cas", "Fen", "Gar", "Hav", "Jor",
];
const SURNAME_SUF = [
  "ton", "wick", "ford", "ley", "worth", "man", "stein", "berg", "field", "hart",
  "son", "ova", "ini", "ez", "ski", "den", "well", "gate", "mere", "croft",
];
const BRAND_PRE = [
  "Vel", "Mar", "Tav", "Qui", "Hol", "Bren", "Dar", "Kes", "Lor", "Mon", "Nor", "Pel", "Ros", "Sar", "Tor",
  "Wen", "Yar", "Zen", "Alt", "Cor", "Fen", "Gal", "Jun", "Kel", "Lum", "Nex", "Ori", "Pyr", "Rav", "Sol",
];
const BRAND_MID = [
  "mora", "dex", "tia", "vex", "lon", "cera", "ndo", "phar", "zon", "bria", "lyn", "taro", "mex", "quin", "sara",
  "dyn", "vio", "nora", "kai", "ploy", "rida", "stem", "tek", "vana", "wyn", "xel", "yra", "zeta", "omni", "pria",
];
const INDUSTRIES = [
  "Holdings", "Labs", "Systems", "Foods", "Motors", "Pharma", "Textiles", "Robotics", "Energy", "Logistics",
  "Media", "Optics", "Materials", "Software", "Devices", "Brewing", "Apparel", "Aerospace", "Biotech", "Marine",
];
const LEGAL_SUFFIX = ["Inc", "LLC", "Ltd", "GmbH", "SA", "PLC"];
const JOB_TITLES = ["General Counsel", "Paralegal", "IP Manager", "Brand Manager", "Head of R&D", "Legal Operations Lead", "Office Manager", "Finance Controller"];
const CONTACT_NOTES = ["Prefers email", "Primary instructing contact", "Copy finance on invoices", "Left company; forwarding address on file", "Speaks German and English"];
const CITIES = ["Springfield", "Rivertown", "Lakeside", "Northgate", "Eastport", "Westfield", "Southbury", "Hillcrest", "Brookfield", "Oakdale"];
const STREETS = ["Main Street", "Harbor Road", "Station Avenue", "Mill Lane", "Park Boulevard", "Market Square"];
const PATENT_SUBJECTS = [
  "adaptive fluid coupling", "modular battery housing", "wireless sensor calibration", "low-friction bearing assembly",
  "thermal regulation of a reactor", "biodegradable packaging film", "optical alignment of a lens array",
  "data compression for telemetry", "tamper-evident closure", "variable-pitch rotor blade", "enzymatic cleaning composition",
  "foldable solar panel mount", "noise-cancelling duct", "self-sealing valve", "gesture-controlled lighting",
  "automated pallet stacking", "hydrogen storage vessel", "ultrasonic weld inspection", "textile dyeing with reduced water",
  "secure key rotation", "pressure-balanced actuator", "cold-chain monitoring", "lightweight composite panel",
  "voice-activated dispensing", "drone payload release", "filtering membrane cartridge", "ergonomic grip handle",
  "recyclable container lid", "vibration damping mount", "automated sample preparation",
];
const DESIGN_OBJECTS = [
  "a drinking vessel", "a desk lamp", "a bicycle saddle", "a bottle closure", "a pendant light", "a chair back",
  "a tool handle", "a speaker enclosure", "a watch case", "a storage crate", "a faucet spout", "a shoe sole",
  "a bag clasp", "a wall bracket", "a toy figure", "a pen clip", "a vase", "a ceiling fan blade", "a gate hinge", "a kettle body",
];
const GOODS = [
  "Pharmaceutical preparations", "Computer software", "Clothing, footwear, headgear", "Beverages and brewing",
  "Industrial machinery", "Medical devices", "Advertising and business services", "Vehicles and parts", "Educational services", "Cosmetics",
];
const ACTION_COMMENTS = ["Instructions received by email", "Reminder sent to client", "Awaiting official receipt", "Checked by supervising attorney", "Fee quote supplied"];
const DOC_STEMS = ["filing-receipt", "power-of-attorney", "assignment", "office-action", "response", "certificate", "invoice", "search-report", "drawing-sheet", "correspondence"];

/** Values that appear in no code list (unmapped-code defect). */
const UNMAPPED_VALUES = ["ZZ9", "X-OLD", "99", "UNK", "TBD-1"];

// ─── Code lists ──────────────────────────────────────────────────────────────

export interface CodeListRow {
  list: string;
  code: string;
  label: string;
  active: boolean;
  impliesGroup: string;
}

const STATIC_CODE_LISTS: Record<string, ReadonlyArray<readonly [string, string]>> = {
  right_type: [["TM", "Trademark"], ["PAT", "Patent"], ["DES", "Design"]],
  right_status: [
    ["PEND", "Pending"], ["PUB", "Published"], ["REG", "Registered"], ["GRT", "Granted"],
    ["ABN", "Abandoned"], ["EXP", "Expired"], ["CAN", "Cancelled"], ["LAP", "Lapsed"],
  ],
  party_role: [["APP", "Applicant"], ["OWN", "Owner"], ["INV", "Inventor"], ["AGT", "Agent"], ["OPP", "Opponent"], ["LIC", "Licensee"]],
  class_scheme: [["NICE", "Nice classification"], ["IPC", "International Patent Classification"], ["LOC", "Locarno classification"]],
  link_kind: [["PRI", "Priority claim"], ["REL", "Related right"], ["EXT", "External identifier"]],
  matter_type: [["PROSECUTION", "Prosecution"], ["MAINTENANCE", "Maintenance"], ["OPPOSITION", "Opposition"], ["ENFORCEMENT", "Enforcement"], ["PORTFOLIO", "Portfolio review"]],
  matter_status: [["OPEN", "Open"], ["CLOSED", "Closed"], ["HOLD", "On hold"]],
  org_type: [["CLIENT", "Client"], ["AGENT", "Foreign agent"], ["VENDOR", "Vendor"], ["OFFICE", "IP office"]],
  user_role: [["ATTY", "Attorney"], ["PARA", "Paralegal"], ["DOCK", "Docketing"], ["ADMIN", "Administrator"]],
  renewal_status: [["PEND", "Pending"], ["PAID", "Paid"], ["LAPS", "Lapsed"]],
  docket_status: [["O", "Open"], ["C", "Completed"]],
  doc_type: [["CORR", "Correspondence"], ["FORM", "Form"], ["CERT", "Certificate"], ["SPEC", "Specification"], ["DRAW", "Drawing"], ["INV", "Invoice"], ["RPT", "Report"]],
  country: [["US", "United States"], ["GB", "United Kingdom"], ["DE", "Germany"], ["FR", "France"], ["CA", "Canada"], ["CN", "China"], ["JP", "Japan"], ["AU", "Australia"], ["EP", "European Patent Office"], ["EU", "European Union"], ["WO", "WIPO"]],
  office: [["USPTO", "US Patent and Trademark Office"], ["EUIPO", "EU Intellectual Property Office"], ["EPO", "European Patent Office"], ["UKIPO", "UK Intellectual Property Office"], ["CIPO", "Canadian Intellectual Property Office"], ["DPMA", "German Patent and Trade Mark Office"], ["WIPO", "World Intellectual Property Organization"]],
};

/** Natural history actions: none of them implies a docket deadline. */
const NATURAL_ACTIONS: ReadonlyArray<readonly [string, string]> = [
  ["FIL", "Application filed"], ["REC", "Filing receipt acknowledged"], ["FEE", "Official fee paid"], ["CORR", "Correspondence sent"],
  ["INST", "Instruction received"], ["RPT", "Report to client"], ["ASGN", "Assignment recorded"], ["AGTCH", "Change of agent"],
  ["ADDR", "Address change recorded"], ["DOCADD", "Document added to file"], ["SRCH", "Search ordered"], ["PUBL", "Publication noted"],
  ["REGISS", "Registration issued"], ["GRANT", "Grant noted"], ["INVC", "Invoice raised"], ["NOTE", "File note"],
  ["TRANS", "Translation received"], ["POA", "Power of attorney filed"], ["CERT", "Certificate received"], ["WATCH", "Watch notice reviewed"],
  ["CONF", "Client conference"], ["DRAFT", "Draft prepared"], ["CHECK", "Quality check completed"], ["ARCH", "File archived"],
];

export function buildCodeListRows(profile: ProfileSpec): CodeListRow[] {
  const rows: CodeListRow[] = [];
  for (const [list, codes] of Object.entries(STATIC_CODE_LISTS)) {
    for (const [code, label] of codes) rows.push({ list, code, label, active: true, impliesGroup: "" });
  }
  for (const [code, label] of NATURAL_ACTIONS) rows.push({ list: "history_action", code, label, active: true, impliesGroup: "" });
  for (let k = 0; k < profile.canonicalActions; k++) {
    const a = CANONICAL_ACTIONS[k];
    rows.push({
      list: "history_action",
      code: a.triggerActionCode,
      label: `Trigger: ${a.label}`,
      active: true,
      impliesGroup: a.groupId,
    });
  }
  return rows;
}

// ─── Rights index (compact per-right facts every child table needs) ──────────

const FIRST_FILING_DAY = 9131; // 1995-01-01
const TYPE_NAMES: readonly IpType[] = ["TM", "PAT", "DES"];

export class RightsIndex {
  readonly count: number;
  readonly type: Uint8Array;
  readonly closed: Uint8Array;
  readonly filing: Int32Array;
  readonly openByType: Record<IpType, Uint32Array>;
  readonly allByType: Record<IpType, Uint32Array>;

  constructor(profile: ProfileSpec, seed: number) {
    const n = totalRights(profile);
    this.count = n;
    this.type = new Uint8Array(n);
    this.closed = new Uint8Array(n);
    this.filing = new Int32Array(n);
    const typePerm = makePermutation(n, hashString("right-type") ^ seed);
    const closedPerm = makePermutation(n, hashString("right-closed") ^ seed);
    const closedCount = Math.round(CLOSED_SHARE * n);
    const salt = hashString("right-core");
    const open: Record<IpType, number[]> = { TM: [], PAT: [], DES: [] };
    const all: Record<IpType, number[]> = { TM: [], PAT: [], DES: [] };
    for (let i = 0; i < n; i++) {
      const p = typePerm(i);
      const t = p < profile.rights.tm ? 0 : p < profile.rights.tm + profile.rights.pat ? 1 : 2;
      this.type[i] = t;
      this.closed[i] = closedPerm(i) < closedCount ? 1 : 0;
      this.filing[i] = rowRng(seed, salt, i).int(FIRST_FILING_DAY, AS_OF_DAY - 30);
      all[TYPE_NAMES[t]].push(i);
      if (!this.closed[i]) open[TYPE_NAMES[t]].push(i);
    }
    this.openByType = { TM: Uint32Array.from(open.TM), PAT: Uint32Array.from(open.PAT), DES: Uint32Array.from(open.DES) };
    this.allByType = { TM: Uint32Array.from(all.TM), PAT: Uint32Array.from(all.PAT), DES: Uint32Array.from(all.DES) };
  }

  typeName(i: number): IpType {
    return TYPE_NAMES[this.type[i]];
  }

  isClosed(i: number): boolean {
    return this.closed[i] === 1;
  }
}

// ─── Layout (exact row counts, known before any row is written) ──────────────

export interface Layout {
  counts: Record<TableName, number>;
  parties: Uint8Array;
  classes: Uint8Array;
  links: Uint8Array;
  renewals: Uint8Array;
  actions: Uint16Array;
  /** First ip_actions row index of each right. */
  actionStart: Uint32Array;
}

function varied(avg: number, rng: Rng, min: number): number {
  const factor = 0.4 + 1.2 * ((rng.next() + rng.next()) / 2);
  return Math.max(min, Math.round(avg * factor));
}

export function buildLayout(profile: ProfileSpec, seed: number, rights: RightsIndex, docketRows: number, codeRows: number): Layout {
  const n = rights.count;
  const parties = new Uint8Array(n);
  const classes = new Uint8Array(n);
  const links = new Uint8Array(n);
  const renewals = new Uint8Array(n);
  const actions = new Uint16Array(n);
  const actionStart = new Uint32Array(n + 1);
  const salt = hashString("layout");
  let partyTotal = 0;
  let classTotal = 0;
  let linkTotal = 0;
  let renewalTotal = 0;
  let actionTotal = 0;
  for (let i = 0; i < n; i++) {
    const r = rowRng(seed, salt, i);
    parties[i] = varied(profile.partiesPerRight, r, 1);
    const classAvg = [profile.classesPerRight.tm, profile.classesPerRight.pat, profile.classesPerRight.des][rights.type[i]];
    classes[i] = varied(classAvg, r, 1);
    links[i] = varied(profile.linksPerRight, r, 0);
    renewals[i] = rights.closed[i] ? 0 : r.chance(profile.extraRenewalShare) ? 2 : 1;
    actions[i] = varied(profile.actionsPerRight, r, 1);
    actionStart[i] = actionTotal;
    partyTotal += parties[i];
    classTotal += classes[i];
    linkTotal += links[i];
    renewalTotal += renewals[i];
    actionTotal += actions[i];
  }
  actionStart[n] = actionTotal;
  return {
    counts: {
      users: profile.users,
      organisations: profile.organisations,
      contacts: profile.contacts,
      matters: profile.matters,
      ip_families: profile.families,
      ip_rights: n,
      ip_parties: partyTotal,
      ip_classes: classTotal,
      ip_links: linkTotal,
      ip_renewals: renewalTotal,
      ip_actions: actionTotal,
      docket_deadlines: docketRows,
      documents: profile.documents,
      code_lists: codeRows,
    },
    parties,
    classes,
    links,
    renewals,
    actions,
    actionStart,
  };
}

export interface GenContext {
  profile: ProfileSpec;
  seed: number;
  layout: Layout;
  plan: DefectPlan;
  rights: RightsIndex;
  variants: VariantPlan[];
  slots: Uint16Array;
  codeRows: CodeListRow[];
}

// ─── Small helpers ───────────────────────────────────────────────────────────

const salt = (table: string): number => hashString(`table:${table}`);
const ascii = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const isoOrBlank = (day: number): string => (day > 0 ? dayToIso(day) : "");
const SURNAME_COUNT = SURNAME_PRE.length * SURNAME_SUF.length;
const PERSON_SPACE = FIRST_NAMES.length * SURNAME_COUNT * 26;
const ORG_SPACE = BRAND_PRE.length * BRAND_MID.length * INDUSTRIES.length * LEGAL_SUFFIX.length;

function surname(k: number): string {
  return SURNAME_PRE[k % SURNAME_PRE.length] + SURNAME_SUF[Math.floor(k / SURNAME_PRE.length) % SURNAME_SUF.length];
}

/** A person name that is unique for each index below PERSON_SPACE. */
function personName(perm: (i: number) => number, i: number): { first: string; last: string; initial: string } {
  const p = perm(i);
  const first = FIRST_NAMES[p % FIRST_NAMES.length];
  const last = surname(Math.floor(p / FIRST_NAMES.length) % SURNAME_COUNT);
  const initial = String.fromCharCode(65 + Math.floor(p / (FIRST_NAMES.length * SURNAME_COUNT)));
  return { first, last, initial };
}

function brandName(k: number): string {
  return BRAND_PRE[k % BRAND_PRE.length] + BRAND_MID[Math.floor(k / BRAND_PRE.length) % BRAND_MID.length];
}

function orgName(perm: (i: number) => number, i: number): string {
  const p = perm(i);
  const brandSpace = BRAND_PRE.length * BRAND_MID.length;
  const brand = brandName(p % brandSpace);
  const industry = INDUSTRIES[Math.floor(p / brandSpace) % INDUSTRIES.length];
  const legal = LEGAL_SUFFIX[Math.floor(p / (brandSpace * INDUSTRIES.length)) % LEGAL_SUFFIX.length];
  return `${brand} ${industry} ${legal}`;
}

function padText(text: string, minLength: number): string {
  let out = text;
  while (out.length <= minLength) out += " - continued description of the synthetic record";
  return out;
}

function reservedId(prefix: string, n: number, width: number, charIdx: number): string {
  return prefix + RESERVED_CHARS[charIdx] + pad(n, width);
}

// Column constructors keep the definitions short.
const col = (name: string, type: FieldType, extra: Partial<ColumnDef> = {}): ColumnDef => ({ name, type, ...extra });
const idCol = (name: string): ColumnDef => col(name, "string", { required: true });
const fk = (name: string, required = false): ColumnDef => col(name, "lookup", { required });
const date = (name: string, required = false): ColumnDef => col(name, "datetime", { format: "date", required });
const code = (name: string, list: string, required = true): ColumnDef => col(name, "optionset", { codeList: list, required });

// ─── Row generators ──────────────────────────────────────────────────────────

function* userRows(ctx: GenContext): Generator<string[]> {
  const perm = makePermutation(PERSON_SPACE, hashString("users") ^ ctx.seed);
  const s = salt("users");
  for (let i = 0; i < ctx.layout.counts.users; i++) {
    const r = rowRng(ctx.seed, s, i);
    const { first, last } = personName(perm, i);
    const login = `${ascii(first[0] + last).toLowerCase()}${i + 1}`;
    yield [`US-${pad(i + 1, 4)}`, login, `${first} ${last}`, `${login}@legacyfirm.example`, r.pick(["ATTY", "ATTY", "PARA", "DOCK", "ADMIN"]), r.chance(0.92) ? "1" : "0"];
  }
}

function* organisationRows(ctx: GenContext): Generator<string[]> {
  const perm = makePermutation(ORG_SPACE, hashString("organisations") ^ ctx.seed);
  const s = salt("organisations");
  for (let i = 0; i < ctx.layout.counts.organisations; i++) {
    const r = rowRng(ctx.seed, s, i);
    const name = orgName(perm, i);
    const city = r.pick(CITIES);
    yield [
      `OG-${pad(i + 1, 6)}`,
      name,
      r.pick(["CLIENT", "CLIENT", "CLIENT", "AGENT", "VENDOR", "OFFICE"]),
      r.pick(["US", "US", "GB", "DE", "FR", "CA", "JP", "AU"]),
      city,
      `${r.int(1, 999)} ${r.pick(STREETS)}`,
      `+1 555 01${pad(r.int(0, 99), 2)}`,
      `www.org${pad(i + 1, 6)}.example`,
    ];
  }
}

function contactRowAt(ctx: GenContext, perm: (i: number) => number, i: number): string[] {
  const r = rowRng(ctx.seed, salt("contacts"), i);
  const { first, last, initial } = personName(perm, i);
  const orgIdx = r.int(0, ctx.layout.counts.organisations - 1);
  const email = `${ascii(first).toLowerCase()}.${ascii(last).toLowerCase()}${initial.toLowerCase()}.${i + 1}@org${pad(orgIdx + 1, 6)}.example`;
  return [
    `CT-${pad(i + 1, 6)}`,
    `OG-${pad(orgIdx + 1, 6)}`,
    first,
    last,
    email,
    `+1 555 01${pad(r.int(0, 99), 2)}`,
    r.pick(JOB_TITLES),
    r.chance(0.2) ? r.pick(CONTACT_NOTES) : "",
  ];
}

function nearDuplicate(original: string[], variant: number, id: string): string[] {
  const row = [...original];
  row[0] = id;
  if (variant === 0) {
    row[4] = row[4].toUpperCase();
  } else if (variant === 1) {
    row[2] = `${row[2][0]}.`;
  } else if (variant === 2) {
    const last = row[3];
    row[3] = last.length > 3 ? last.slice(0, 1) + last[2] + last[1] + last.slice(3) : last + "e";
    if (row[3] === last) row[3] = last + "e";
  } else {
    row[2] = row[2].toLowerCase();
    row[3] = row[3].toUpperCase() + " ";
  }
  row[7] = "";
  return row;
}

function* contactRows(ctx: GenContext): Generator<string[]> {
  const perm = makePermutation(PERSON_SPACE, hashString("contacts") ^ ctx.seed);
  for (let i = 0; i < ctx.layout.counts.contacts; i++) {
    let row = contactRowAt(ctx, perm, i);
    const p = ctx.plan.get("contacts", i);
    if (p) {
      const id = row[0];
      if (p.kind === "missing-required-value") {
        row[3] = "";
        ctx.plan.record(p.kind, checkFor(p.kind), "contacts", "last_name", [id], "required last_name left empty");
      } else if (p.kind === "duplicate-contact-exact" || p.kind === "duplicate-contact-near") {
        const orig = contactRowAt(ctx, perm, p.a as number);
        if (p.kind === "duplicate-contact-exact") {
          row = [id, ...orig.slice(1)];
          ctx.plan.record(p.kind, checkFor(p.kind), "contacts", "email", [id, orig[0]], `exact duplicate of ${orig[0]} (first id is the planted row)`);
        } else {
          row = nearDuplicate(orig, p.b as number, id);
          const how = ["email in upper case", "first name reduced to an initial", "last name with transposed letters", "name case changed and trailing space"][p.b as number];
          ctx.plan.record(p.kind, checkFor(p.kind), "contacts", "email", [id, orig[0]], `near duplicate of ${orig[0]}: ${how} (first id is the planted row)`);
        }
      }
    }
    yield row;
  }
}

/** Exactly 40% of matters are closed, scattered by a permutation. */
export function matterClosedFn(profile: ProfileSpec, seed: number): (i: number) => boolean {
  const closedCount = Math.round(0.4 * profile.matters);
  const perm = makePermutation(profile.matters, hashString("matter-closed") ^ seed);
  return (i) => perm(i) < closedCount;
}

function* matterRows(ctx: GenContext): Generator<string[]> {
  const n = ctx.layout.counts.matters;
  const orgPerm = makePermutation(ORG_SPACE, hashString("organisations") ^ ctx.seed);
  const isClosed = matterClosedFn(ctx.profile, ctx.seed);
  const s = salt("matters");
  for (let i = 0; i < n; i++) {
    const r = rowRng(ctx.seed, s, i);
    const orgIdx = r.int(0, ctx.layout.counts.organisations - 1);
    const type = r.pick(["PROSECUTION", "PROSECUTION", "MAINTENANCE", "OPPOSITION", "ENFORCEMENT", "PORTFOLIO"]);
    const opened = r.int(FIRST_FILING_DAY, AS_OF_DAY - 30);
    const closed = isClosed(i);
    let closedOn = closed ? Math.min(AS_OF_DAY, opened + r.int(30, 2500)) : 0;
    let name = `${orgName(orgPerm, orgIdx)} - ${type.charAt(0) + type.slice(1).toLowerCase()} ${pad(i + 1, 5)}`;
    const id = `MT-${pad(i + 1, 6)}`;
    const p = ctx.plan.get("matters", i);
    if (p?.kind === "date-order-closed-before-opened") {
      closedOn = opened - r.int(1, 200);
      ctx.plan.record(p.kind, checkFor(p.kind), "matters", "closed_on", [id], `closed_on ${dayToIso(closedOn)} is before opened_on ${dayToIso(opened)}`);
    } else if (p?.kind === "missing-required-value") {
      name = "";
      ctx.plan.record(p.kind, checkFor(p.kind), "matters", "matter_name", [id], "required matter_name left empty");
    }
    yield [
      id,
      name,
      type,
      `OG-${pad(orgIdx + 1, 6)}`,
      `US-${pad(r.int(1, ctx.layout.counts.users), 4)}`,
      dayToIso(opened),
      isoOrBlank(closedOn),
      closed ? "CLOSED" : r.chance(0.1) ? "HOLD" : "OPEN",
    ];
  }
}

function* familyRows(ctx: GenContext): Generator<string[]> {
  const orgPerm = makePermutation(ORG_SPACE, hashString("organisations") ^ ctx.seed);
  const s = salt("ip_families");
  for (let i = 0; i < ctx.layout.counts.ip_families; i++) {
    const r = rowRng(ctx.seed, s, i);
    yield [
      `FM-${pad(i + 1, 6)}`,
      `SYNF-${pad(i + 1, 6)}`,
      `${brandName(r.int(0, BRAND_PRE.length * BRAND_MID.length - 1))} family`,
      `OG-${pad(r.int(1, ctx.layout.counts.organisations), 6)}`,
      `MT-${pad(r.int(1, ctx.layout.counts.matters), 6)}`,
    ];
  }
}

const COUNTRY_BY_TYPE: Record<IpType, readonly string[]> = {
  TM: ["US", "US", "GB", "DE", "FR", "CA", "JP", "AU", "EU", "WO"],
  PAT: ["US", "US", "EP", "GB", "DE", "CA", "JP", "CN", "WO"],
  DES: ["US", "EU", "GB", "DE", "CN", "JP"],
};
const OFFICE_BY_COUNTRY: Record<string, string> = {
  US: "USPTO", GB: "UKIPO", DE: "DPMA", FR: "EUIPO", CA: "CIPO", JP: "WIPO", AU: "WIPO", CN: "WIPO", EU: "EUIPO", EP: "EPO", WO: "WIPO",
};

interface RightFacts {
  type: IpType;
  closed: boolean;
  filing: number;
  priority: number;
  publication: number;
  registration: number;
  grant: number;
  opened: number;
  closedOn: number;
  status: string;
}

/** Date chain of a right: priority <= filing <= publication <= registration/grant, never after the as-of date. */
function rightFacts(ctx: GenContext, i: number, r: Rng): RightFacts {
  const type = ctx.rights.typeName(i);
  const closed = ctx.rights.isClosed(i);
  const filing = ctx.rights.filing[i];
  const cap = (d: number): number => (d > AS_OF_DAY ? 0 : d);
  let priority = 0;
  let publication = 0;
  let registration = 0;
  let grant = 0;
  if (type === "TM") {
    if (r.chance(0.3)) priority = filing - r.int(1, 180);
    publication = cap(filing + r.int(150, 400));
    registration = publication ? cap(publication + r.int(60, 400)) : 0;
  } else if (type === "PAT") {
    if (r.chance(0.7)) priority = filing - r.int(10, 365);
    publication = cap(filing + r.int(540, 560));
    grant = cap(filing + r.int(900, 1800));
  } else {
    registration = cap(filing + r.int(30, 300));
  }
  const opened = Math.min(AS_OF_DAY, filing + r.int(0, 30));
  const closedOn = closed ? Math.min(AS_OF_DAY, opened + r.int(60, 3000)) : 0;
  const status = closed
    ? r.pick(["ABN", "EXP", "CAN", "LAP"])
    : grant ? "GRT" : registration ? "REG" : publication ? "PUB" : "PEND";
  return { type, closed, filing, priority, publication, registration, grant, opened, closedOn, status };
}

function* rightRows(ctx: GenContext): Generator<string[]> {
  const n = ctx.layout.counts.ip_rights;
  const s = salt("ip_rights");
  const families = ctx.layout.counts.ip_families;
  for (let i = 0; i < n; i++) {
    const r = rowRng(ctx.seed, s, i);
    const f = rightFacts(ctx, i, r);
    const country = r.pick(COUNTRY_BY_TYPE[f.type]);
    const year = dayToIso(f.filing).slice(0, 4);
    let title =
      f.type === "TM"
        ? brandName(r.int(0, BRAND_PRE.length * BRAND_MID.length - 1)).toUpperCase()
        : f.type === "PAT"
          ? `Method and apparatus for ${r.pick(PATENT_SUBJECTS)}`
          : `Ornamental design for ${r.pick(DESIGN_OBJECTS)}`;
    let applicationNo = `SYN-${country}-${year}-${pad(i + 1, 7)}`;
    let status = f.status;
    let familyId = `FM-${pad(Math.min(families - 1, Math.floor((i * families) / n)) + 1, 6)}`;
    let closedOn = f.closedOn;
    const id = `RT-${pad(i + 1, 7)}`;
    const matterId = `MT-${pad(r.int(1, ctx.layout.counts.matters), 6)}`;
    const p = ctx.plan.get("ip_rights", i);
    if (p) {
      if (p.kind === "unmapped-code") {
        status = UNMAPPED_VALUES[i % UNMAPPED_VALUES.length];
        ctx.plan.record(p.kind, checkFor(p.kind), "ip_rights", "status_code", [id], `status_code "${status}" is in no code list`);
      } else if (p.kind === "orphan") {
        familyId = ctx.plan.nextOrphanId("FM");
        ctx.plan.record(p.kind, checkFor(p.kind), "ip_rights", "family_id", [id], `family_id "${familyId}" does not exist`);
      } else if (p.kind === "date-order-closed-before-opened") {
        closedOn = f.opened - r.int(1, 400);
        ctx.plan.record(p.kind, checkFor(p.kind), "ip_rights", "closed_on", [id], `closed_on ${dayToIso(closedOn)} is before opened_on ${dayToIso(f.opened)}`);
      } else if (p.kind === "over-length-text") {
        title = padText(title, RIGHT_TITLE_MAX + r.int(20, 200));
        ctx.plan.record(p.kind, checkFor(p.kind), "ip_rights", "title", [id], `title is ${title.length} characters; declared maximum ${RIGHT_TITLE_MAX}`);
      } else if (p.kind === "missing-required-value") {
        applicationNo = "";
        ctx.plan.record(p.kind, checkFor(p.kind), "ip_rights", "application_no", [id], "required application_no left empty");
      }
    }
    yield [
      id,
      familyId,
      matterId,
      f.type,
      title,
      applicationNo,
      f.registration || f.grant ? `SYN-R-${pad(i + 1, 7)}` : "",
      country,
      OFFICE_BY_COUNTRY[country],
      status,
      isoOrBlank(f.priority),
      dayToIso(f.filing),
      isoOrBlank(f.publication),
      isoOrBlank(f.registration),
      isoOrBlank(f.grant),
      dayToIso(f.opened),
      isoOrBlank(closedOn),
    ];
  }
}

/** Applies the planted reserved-character / orphan / unmapped defects common to child tables. */
function plantChild(
  ctx: GenContext,
  table: TableName,
  p: Planted | undefined,
  g: number,
  idPrefix: string,
  idWidth: number,
  idColumn: string,
  id: string,
  fields: { rightId?: string; code?: string; codeColumn?: string },
): { id: string; rightId?: string; code?: string } {
  const out = { id, rightId: fields.rightId, code: fields.code };
  if (!p) return out;
  if (p.kind === "source-id-reserved-char") {
    out.id = reservedId(idPrefix, g + 1, idWidth, p.a as number);
    ctx.plan.record(p.kind, checkFor(p.kind), table, idColumn, [out.id], `source id contains reserved character "${RESERVED_CHARS[p.a as number]}"`);
  } else if (p.kind === "orphan") {
    out.rightId = ctx.plan.nextOrphanId("RT");
    ctx.plan.record(p.kind, checkFor(p.kind), table, "right_id", [id], `right_id "${out.rightId}" does not exist`);
  } else if (p.kind === "unmapped-code") {
    out.code = UNMAPPED_VALUES[g % UNMAPPED_VALUES.length];
    ctx.plan.record(p.kind, checkFor(p.kind), table, fields.codeColumn as string, [id], `${fields.codeColumn} "${out.code}" is in no code list`);
  }
  return out;
}

function* partyRows(ctx: GenContext): Generator<string[]> {
  const s = salt("ip_parties");
  let g = 0;
  for (let i = 0; i < ctx.layout.counts.ip_rights; i++) {
    const r = rowRng(ctx.seed, s, i);
    for (let k = 0; k < ctx.layout.parties[i]; k++, g++) {
      const role = k === 0 ? "APP" : k === 1 ? r.pick(["OWN", "INV", "AGT"]) : r.pick(["INV", "INV", "AGT", "OPP", "LIC"]);
      const isPerson = role === "INV";
      const org = isPerson ? "" : `OG-${pad(r.int(1, ctx.layout.counts.organisations), 6)}`;
      const contact = isPerson ? `CT-${pad(r.int(1, ctx.layout.counts.contacts), 6)}` : "";
      const base = `PY-${pad(g + 1, 7)}`;
      const o = plantChild(ctx, "ip_parties", ctx.plan.get("ip_parties", g), g, "PY", 7, "party_id", base, {
        rightId: `RT-${pad(i + 1, 7)}`,
        code: role,
        codeColumn: "role_code",
      });
      yield [o.id, o.rightId as string, o.code as string, org, contact, String(k + 1)];
    }
  }
}

const IPC_SECTIONS = "ABCDEFGH";

function* classRows(ctx: GenContext): Generator<string[]> {
  const s = salt("ip_classes");
  let g = 0;
  for (let i = 0; i < ctx.layout.counts.ip_rights; i++) {
    const r = rowRng(ctx.seed, s, i);
    const type = ctx.rights.typeName(i);
    const start = r.int(1, 45);
    for (let k = 0; k < ctx.layout.classes[i]; k++, g++) {
      let scheme: string;
      let classNo: string;
      if (type === "TM") {
        scheme = "NICE";
        classNo = String(((start + k * 7) % 45) + 1);
      } else if (type === "PAT") {
        scheme = "IPC";
        classNo = `${IPC_SECTIONS[(start + k) % 8]}${pad(((start + k * 5) % 99) + 1, 2)}${String.fromCharCode(65 + ((start + k) % 26))}`;
      } else {
        scheme = "LOC";
        classNo = String(((start + k * 3) % 32) + 1);
      }
      const o = plantChild(ctx, "ip_classes", ctx.plan.get("ip_classes", g), g, "CL", 7, "class_id", `CL-${pad(g + 1, 7)}`, {
        rightId: `RT-${pad(i + 1, 7)}`,
      });
      yield [o.id, o.rightId as string, scheme, classNo, type === "TM" ? r.pick(GOODS) : ""];
    }
  }
}

function* linkRows(ctx: GenContext): Generator<string[]> {
  const s = salt("ip_links");
  const n = ctx.layout.counts.ip_rights;
  let g = 0;
  for (let i = 0; i < n; i++) {
    const r = rowRng(ctx.seed, s, i);
    for (let k = 0; k < ctx.layout.links[i]; k++, g++) {
      const kind = r.pick(["PRI", "REL", "EXT"]);
      const linked = kind !== "EXT" && n > 1 ? `RT-${pad(((i + r.int(1, n - 1)) % n) + 1, 7)}` : "";
      const external = kind === "EXT" ? `SYN-EXT-${pad(r.int(1, 9_999_999), 7)}` : "";
      const o = plantChild(ctx, "ip_links", ctx.plan.get("ip_links", g), g, "LK", 7, "link_id", `LK-${pad(g + 1, 7)}`, {
        rightId: `RT-${pad(i + 1, 7)}`,
      });
      yield [o.id, o.rightId as string, kind, linked, external];
    }
  }
}

function* renewalRows(ctx: GenContext): Generator<string[]> {
  const s = salt("ip_renewals");
  let g = 0;
  for (let i = 0; i < ctx.layout.counts.ip_rights; i++) {
    const r = rowRng(ctx.seed, s, i);
    const period = r.int(2, 9);
    for (let k = 0; k < ctx.layout.renewals[i]; k++, g++) {
      const next = k === 0;
      const due = next ? AS_OF_DAY + r.int(30, 800) : AS_OF_DAY - r.int(30, 1200);
      const fee = `${r.int(150, 2500)}.00`;
      const o = plantChild(ctx, "ip_renewals", ctx.plan.get("ip_renewals", g), g, "RN", 7, "renewal_id", `RN-${pad(g + 1, 7)}`, {
        rightId: `RT-${pad(i + 1, 7)}`,
      });
      yield [o.id, o.rightId as string, String(next ? period : period - 1), dayToIso(due), fee, next ? "PEND" : "PAID"];
    }
  }
}

function* actionRows(ctx: GenContext): Generator<string[]> {
  const s = salt("ip_actions");
  const labelOf = new Map<string, string>();
  for (const [c, l] of NATURAL_ACTIONS) labelOf.set(c, l);
  let g = 0;
  for (let i = 0; i < ctx.layout.counts.ip_rights; i++) {
    const r = rowRng(ctx.seed, s, i);
    const filing = ctx.rights.filing[i];
    for (let k = 0; k < ctx.layout.actions[i]; k++, g++) {
      const natural = k === 0 ? NATURAL_ACTIONS[0] : r.pick(NATURAL_ACTIONS);
      let actionCode: string = natural[0];
      let label = natural[1];
      let day = k === 0 ? filing : filing + r.int(0, AS_OF_DAY - filing);
      const user = `US-${pad(r.int(1, ctx.layout.counts.users), 4)}`;
      const comment = r.chance(0.3) ? r.pick(ACTION_COMMENTS) : "";
      const p = ctx.plan.get("ip_actions", g);
      const id = `AC-${pad(g + 1, 8)}`;
      if (p?.kind === "docket-missing-deadline") {
        const a = CANONICAL_ACTIONS[p.a as number];
        actionCode = a.triggerActionCode;
        label = `Trigger: ${a.label}`;
        day = p.b as number;
        ctx.plan.record(
          p.kind,
          checkFor(p.kind),
          "ip_actions",
          "action_code",
          [id],
          `${actionCode} on ${dayToIso(day)} implies an open ${a.groupId} deadline (due ${dayToIso(day + a.medianDays)} +/- ${a.spreadDays} days) for RT-${pad(i + 1, 7)}; docket_deadlines has none`,
        );
        yield [id, `RT-${pad(i + 1, 7)}`, actionCode, label, dayToIso(day), user, comment];
        continue;
      }
      const o = plantChild(ctx, "ip_actions", p, g, "AC", 8, "action_id", id, {
        rightId: `RT-${pad(i + 1, 7)}`,
        code: actionCode,
        codeColumn: "action_code",
      });
      yield [o.id, o.rightId as string, o.code as string, o.code === actionCode ? label : "Unrecognised legacy action", dayToIso(day), user, comment];
    }
  }
}

const TRIGGER_COLUMNS: readonly TriggerColumn[] = [
  "filing_date",
  "priority_date",
  "publication_date",
  "registration_date",
  "grant_date",
  "office_action_date",
];

function* docketRows(ctx: GenContext): Generator<string[]> {
  const { variants, slots, rights, plan, seed } = ctx;
  const s = salt("docket_deadlines");
  for (let g = 0; g < slots.length; g++) {
    const slot = slots[g];
    const vp = variants[slot >> 1];
    const open = (slot & 1) === 1;
    const e = vp.entry;
    const r = rowRng(seed, s, g);
    const type = e.context.ipType;
    let list = open ? rights.openByType[type] : rights.allByType[type];
    if (list.length === 0) list = rights.allByType[type];
    let rightIdx = list[r.int(0, list.length - 1)];
    for (let t = 0; t < 25 && plan.missingPairs.has(`${rightIdx}:${vp.actionIdx}`); t++) {
      rightIdx = list[r.int(0, list.length - 1)];
    }
    if (plan.missingPairs.has(`${rightIdx}:${vp.actionIdx}`)) {
      const alt = Array.from(rights.allByType[type]).find((x) => !plan.missingPairs.has(`${x}:${vp.actionIdx}`));
      if (alt === undefined) throw new Error("No right is free of a planted missing deadline for this action");
      rightIdx = alt;
    }
    const offset = naturalOffset(r, e.offsetPattern);
    const due0 = open ? AS_OF_DAY + r.int(0, offset) : AS_OF_DAY - r.int(1, 3650);
    const trigger = due0 - offset;
    const completed = open ? 0 : Math.max(trigger, due0 - r.int(0, 30));
    let due = due0;
    let id = `DL-${pad(g + 1, 7)}`;
    const natural = id;
    const p = plan.get("docket_deadlines", g);
    if (p) {
      if (p.kind === "source-id-reserved-char") {
        id = reservedId("DL", g + 1, 7, p.a as number);
        plan.record(p.kind, checkFor(p.kind), "docket_deadlines", "deadline_id", [id], `source id contains reserved character "${RESERVED_CHARS[p.a as number]}"`);
      } else if (p.kind === "date-order-due-before-trigger") {
        due = trigger - r.int(1, 90);
        plan.record(p.kind, checkFor(p.kind), "docket_deadlines", "due_date", [natural], `due ${dayToIso(due)} is ${trigger - due} days before trigger ${dayToIso(trigger)}`);
      } else if (p.kind === "docket-wrong-date") {
        const wrong = wrongOffset(r, e.offsetPattern);
        due = trigger + wrong;
        plan.record(
          p.kind,
          checkFor(p.kind),
          "docket_deadlines",
          "due_date",
          [natural],
          `due-minus-trigger is ${wrong} days; pattern for ${e.canonicalGroupId} is ${e.offsetPattern.medianDays} +/- ${e.offsetPattern.spreadDays}`,
        );
      }
    }
    e.sourceIds.push(id);
    const triggers = TRIGGER_COLUMNS.map((c) => (c === e.offsetPattern.triggerColumn ? dayToIso(trigger) : ""));
    yield [
      id,
      `RT-${pad(rightIdx + 1, 7)}`,
      e.legacyCode,
      e.legacyLabel,
      e.context.office,
      e.context.jurisdiction,
      e.context.ipType,
      e.context.matterType,
      ...triggers,
      dayToIso(due),
      open ? "O" : "C",
      isoOrBlank(completed),
    ];
  }
}

function* documentRows(ctx: GenContext): Generator<string[]> {
  const s = salt("documents");
  const n = ctx.layout.counts.documents;
  for (let i = 0; i < n; i++) {
    const r = rowRng(ctx.seed, s, i);
    const rightIdx = r.int(0, ctx.layout.counts.ip_rights - 1);
    const docType = r.pick(["CORR", "CORR", "FORM", "CERT", "SPEC", "DRAW", "INV", "RPT"]);
    const stem = r.pick(DOC_STEMS);
    const created = r.int(FIRST_FILING_DAY, AS_OF_DAY);
    let id = `DC-${pad(i + 1, 7)}`;
    let rightId = `RT-${pad(rightIdx + 1, 7)}`;
    let title = `${stem.replace(/-/g, " ")} for ${brandName(r.int(0, BRAND_PRE.length * BRAND_MID.length - 1))}`;
    const natural = id;
    const p = ctx.plan.get("documents", i);
    if (p) {
      if (p.kind === "source-id-reserved-char") {
        id = reservedId("DC", i + 1, 7, p.a as number);
        ctx.plan.record(p.kind, checkFor(p.kind), "documents", "document_id", [id], `source id contains reserved character "${RESERVED_CHARS[p.a as number]}"`);
      } else if (p.kind === "orphan") {
        rightId = ctx.plan.nextOrphanId("RT");
        ctx.plan.record(p.kind, checkFor(p.kind), "documents", "right_id", [natural], `right_id "${rightId}" does not exist`);
      } else if (p.kind === "over-length-text") {
        title = padText(title, DOCUMENT_TITLE_MAX + r.int(20, 200));
        ctx.plan.record(p.kind, checkFor(p.kind), "documents", "title", [natural], `title is ${title.length} characters; declared maximum ${DOCUMENT_TITLE_MAX}`);
      }
    }
    const year = dayToIso(created).slice(0, 4);
    yield [
      id,
      rightId,
      r.chance(0.7) ? `MT-${pad(r.int(1, ctx.layout.counts.matters), 6)}` : "",
      title,
      docType,
      `${stem}-${pad(i + 1, 7)}.pdf`,
      "application/pdf",
      String(r.int(8_000, 4_000_000)),
      dayToIso(created),
      `US-${pad(r.int(1, ctx.layout.counts.users), 4)}`,
      `\\\\LEGACYFS\\IP\\${year}\\${pad(rightIdx + 1, 7)}\\${stem}.pdf`,
    ];
  }
}

function* codeListRows(ctx: GenContext): Generator<string[]> {
  let n = 0;
  for (const c of ctx.codeRows) {
    n++;
    yield [`CODE-${pad(n, 5)}`, c.list, c.code, c.label, c.active ? "1" : "0", c.impliesGroup];
  }
}

// ─── Table definitions ───────────────────────────────────────────────────────

export const TABLES: readonly TableDef[] = [
  {
    name: "users",
    idColumn: "user_id",
    columns: [idCol("user_id"), col("login_name", "string", { required: true }), col("display_name", "string", { required: true }), col("email", "string"), code("role_code", "user_role"), col("active", "boolean", { required: true })],
    parents: [],
    rows: userRows,
  },
  {
    name: "organisations",
    idColumn: "org_id",
    columns: [idCol("org_id"), col("org_name", "string", { required: true, maxLength: 200 }), code("org_type_code", "org_type"), code("country_code", "country"), col("city", "string"), col("address_line", "string"), col("phone", "string"), col("website", "string")],
    parents: [],
    rows: organisationRows,
  },
  {
    name: "contacts",
    idColumn: "contact_id",
    columns: [idCol("contact_id"), fk("org_id", true), col("first_name", "string"), col("last_name", "string", { required: true, maxLength: 100 }), col("email", "string"), col("phone", "string"), col("job_title", "string"), col("notes", "memo")],
    parents: [{ column: "org_id", parentTable: "organisations", parentColumn: "org_id" }],
    rows: contactRows,
  },
  {
    name: "matters",
    idColumn: "matter_id",
    columns: [idCol("matter_id"), col("matter_name", "string", { required: true, maxLength: 200 }), code("matter_type_code", "matter_type"), fk("client_org_id", true), fk("responsible_user_id"), date("opened_on", true), date("closed_on"), code("status_code", "matter_status")],
    parents: [
      { column: "client_org_id", parentTable: "organisations", parentColumn: "org_id" },
      { column: "responsible_user_id", parentTable: "users", parentColumn: "user_id" },
    ],
    rows: matterRows,
  },
  {
    name: "ip_families",
    idColumn: "family_id",
    columns: [idCol("family_id"), col("family_ref", "string", { required: true }), col("family_title", "string", { maxLength: 200 }), fk("owner_org_id"), fk("lead_matter_id")],
    parents: [
      { column: "owner_org_id", parentTable: "organisations", parentColumn: "org_id" },
      { column: "lead_matter_id", parentTable: "matters", parentColumn: "matter_id" },
    ],
    rows: familyRows,
  },
  {
    name: "ip_rights",
    idColumn: "right_id",
    columns: [
      idCol("right_id"), fk("family_id", true), fk("matter_id"), code("right_type_code", "right_type"),
      col("title", "string", { required: true, maxLength: RIGHT_TITLE_MAX }), col("application_no", "string", { required: true, maxLength: 50 }), col("registration_no", "string", { maxLength: 50 }),
      code("country_code", "country"), code("office_code", "office"), code("status_code", "right_status"),
      date("priority_date"), date("filing_date", true), date("publication_date"), date("registration_date"), date("grant_date"),
      date("opened_on", true), date("closed_on"),
    ],
    parents: [
      { column: "family_id", parentTable: "ip_families", parentColumn: "family_id" },
      { column: "matter_id", parentTable: "matters", parentColumn: "matter_id" },
    ],
    rows: rightRows,
  },
  {
    name: "ip_parties",
    idColumn: "party_id",
    columns: [idCol("party_id"), fk("right_id", true), code("role_code", "party_role"), fk("org_id"), fk("contact_id"), col("sort_order", "integer")],
    parents: [
      { column: "right_id", parentTable: "ip_rights", parentColumn: "right_id" },
      { column: "org_id", parentTable: "organisations", parentColumn: "org_id" },
      { column: "contact_id", parentTable: "contacts", parentColumn: "contact_id" },
    ],
    rows: partyRows,
  },
  {
    name: "ip_classes",
    idColumn: "class_id",
    columns: [idCol("class_id"), fk("right_id", true), code("scheme_code", "class_scheme"), col("class_no", "string", { required: true }), col("goods_text", "memo")],
    parents: [{ column: "right_id", parentTable: "ip_rights", parentColumn: "right_id" }],
    rows: classRows,
  },
  {
    name: "ip_links",
    idColumn: "link_id",
    columns: [idCol("link_id"), fk("right_id", true), code("link_kind_code", "link_kind"), fk("linked_right_id"), col("external_ref", "string", { maxLength: 100 })],
    parents: [
      { column: "right_id", parentTable: "ip_rights", parentColumn: "right_id" },
      { column: "linked_right_id", parentTable: "ip_rights", parentColumn: "right_id" },
    ],
    rows: linkRows,
  },
  {
    name: "ip_renewals",
    idColumn: "renewal_id",
    columns: [idCol("renewal_id"), fk("right_id", true), col("period_no", "integer", { required: true }), date("due_date", true), col("fee_amount", "money"), code("status_code", "renewal_status")],
    parents: [{ column: "right_id", parentTable: "ip_rights", parentColumn: "right_id" }],
    rows: renewalRows,
  },
  {
    name: "ip_actions",
    idColumn: "action_id",
    columns: [idCol("action_id"), fk("right_id", true), code("action_code", "history_action"), col("action_label", "string"), date("action_date", true), fk("user_id"), col("comment", "memo")],
    parents: [
      { column: "right_id", parentTable: "ip_rights", parentColumn: "right_id" },
      { column: "user_id", parentTable: "users", parentColumn: "user_id" },
    ],
    rows: actionRows,
  },
  {
    name: "docket_deadlines",
    idColumn: "deadline_id",
    columns: [
      idCol("deadline_id"), fk("right_id", true),
      col("action_code", "string", { required: true, maxLength: 20 }), col("action_label", "string", { required: true, maxLength: 100 }),
      code("office_code", "office"), code("jurisdiction_code", "country"), code("ip_type_code", "right_type"), code("matter_type_code", "matter_type"),
      date("filing_date"), date("priority_date"), date("publication_date"), date("registration_date"), date("grant_date"), date("office_action_date"),
      date("due_date", true), code("status_code", "docket_status"), date("completed_on"),
    ],
    parents: [{ column: "right_id", parentTable: "ip_rights", parentColumn: "right_id" }],
    rows: docketRows,
  },
  {
    name: "documents",
    idColumn: "document_id",
    columns: [
      idCol("document_id"), fk("right_id", true), fk("matter_id"),
      col("title", "string", { required: true, maxLength: DOCUMENT_TITLE_MAX }), code("doc_type_code", "doc_type"),
      col("file_name", "string", { required: true, maxLength: 255 }), col("mime_type", "string"), col("size_bytes", "integer"),
      date("created_on", true), fk("author_user_id"), col("source_path", "string", { maxLength: 400 }),
    ],
    parents: [
      { column: "right_id", parentTable: "ip_rights", parentColumn: "right_id" },
      { column: "matter_id", parentTable: "matters", parentColumn: "matter_id" },
      { column: "author_user_id", parentTable: "users", parentColumn: "user_id" },
    ],
    rows: documentRows,
  },
  {
    name: "code_lists",
    idColumn: "code_id",
    columns: [idCol("code_id"), col("list_name", "string", { required: true }), col("code", "string", { required: true }), col("label", "string"), col("active", "boolean"), col("implies_deadline_group", "string")],
    parents: [],
    rows: codeListRows,
  },
];
