/**
 * Contract tests for the source-shaped synthetic generator (`generate-source`).
 *
 * The detectors below re-derive every planted defect from the CSV files alone (code lists, parent
 * references, id characters, date order, lengths, required values, duplicates, offsets, history
 * triggers) and compare the result with the answer key, so a planted row with no entry, an entry
 * pointing at no row, and an unlisted defect all fail.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";
import { generateSource, runGenerateSourceCommand } from "../../src/generators/source-shaped";
import { csvField, csvLine } from "../../src/generators/source-shaped/csvWriter";
import { CANONICAL_ACTIONS } from "../../src/generators/source-shaped/docketVariants";
import { RESERVED_CHARS } from "../../src/generators/source-shaped/defects";
import {
  RightsIndex,
  TABLE_ORDER,
  buildCodeListRows,
  buildLayout,
} from "../../src/generators/source-shaped/legacyTables";
import { PROFILES } from "../../src/generators/source-shaped/profiles";
import { buildSlots, buildVariantPlans } from "../../src/generators/source-shaped/docketVariants";
import { Rng, dayToIso, isoToDay, makePermutation } from "../../src/generators/source-shaped/rng";

const SEED = 20261207;
const REPO_ROOT = path.resolve(__dirname, "..", "..");

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Minimal RFC 4180 parser (the test's independent reader of the generator's output). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\r") {
      // CRLF: the \n ends the row
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

interface Table {
  header: string[];
  rows: Array<Record<string, string>>;
}

interface ManifestColumn {
  name: string;
  type: string;
  required?: boolean;
  maxLength?: number;
  codeList?: string;
}
interface ManifestTable {
  name: string;
  file: string;
  rowCount: number;
  columns: ManifestColumn[];
  primarySourceIdColumn: string;
  parentReferences: Array<{ column: string; parentTable: string; parentColumn: string }>;
}
interface Manifest {
  profile: string;
  seed: number;
  generatorVersion: string;
  synthetic: boolean;
  totalRows: number;
  tables: ManifestTable[];
  answerKey: { knownAnswerCount: number; docketVariantCount: number };
}
interface KnownAnswer {
  id: string;
  kind: string;
  expectedCheck: string;
  table: string;
  sourceIds: string[];
  column: string;
  note: string;
}
interface VariantEntry {
  variantKind: string;
  legacyCode: string;
  legacyLabel: string;
  context: { office: string; jurisdiction: string; ipType: string; matterType: string };
  intendedTarget: string;
  canonicalGroupId: string;
  offsetPattern: { triggerColumn: string; medianDays: number; spreadDays: number };
  sourceIds: string[];
}

class Output {
  readonly manifest: Manifest;
  readonly answers: KnownAnswer[];
  readonly variants: VariantEntry[];
  private readonly tables = new Map<string, Table>();

  constructor(readonly profileDir: string) {
    this.manifest = JSON.parse(fs.readFileSync(path.join(profileDir, "manifest.json"), "utf8"));
    this.answers = JSON.parse(fs.readFileSync(path.join(profileDir, "answer-key", "known-answers.json"), "utf8"));
    this.variants = JSON.parse(fs.readFileSync(path.join(profileDir, "answer-key", "docket-variants.json"), "utf8"));
  }

  table(name: string): Table {
    let t = this.tables.get(name);
    if (!t) {
      const parsed = parseCsv(fs.readFileSync(path.join(this.profileDir, "tables", `${name}.csv`), "utf8"));
      const header = parsed[0];
      t = {
        header,
        rows: parsed.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]]))),
      };
      this.tables.set(name, t);
    }
    return t;
  }

  def(name: string): ManifestTable {
    const d = this.manifest.tables.find((t) => t.name === name);
    if (!d) throw new Error(`no manifest entry for ${name}`);
    return d;
  }

  private readonly idSets = new Map<string, Set<string>>();

  ids(name: string): Set<string> {
    let s = this.idSets.get(name);
    if (!s) {
      const idCol = this.def(name).primarySourceIdColumn;
      s = new Set(this.table(name).rows.map((r) => r[idCol]));
      this.idSets.set(name, s);
    }
    return s;
  }
}

function listFiles(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [path.relative(base, p).replace(/\\/g, "/")];
  });
}

const key = (table: string, id: string): string => `${table}|${id}`;
const hasReserved = (s: string): boolean => RESERVED_CHARS.some((c) => s.includes(c));

// ─── Fixtures ────────────────────────────────────────────────────────────────

let tmp: string;
let dirA: string;
let dirB: string;
let dirC: string;
let out: Output;
let fixtureOut: Output;
let smallOut: Output;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sprk-source-shaped-"));
  dirA = path.join(tmp, "a");
  dirB = path.join(tmp, "b");
  dirC = path.join(tmp, "c");
  generateSource({ profile: "fixture", seed: SEED, outDir: dirA });
  generateSource({ profile: "fixture", seed: SEED, outDir: dirB });
  generateSource({ profile: "fixture", seed: SEED + 1, outDir: dirC });
  out = new Output(path.join(dirA, "fixture"));
  fixtureOut = out;
  generateSource({ profile: "small", seed: SEED, outDir: path.join(tmp, "small") });
  smallOut = new Output(path.join(tmp, "small", "small"));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ─── Determinism ─────────────────────────────────────────────────────────────

describe("determinism", () => {
  it("gives byte-identical files for the same seed", () => {
    const filesA = listFiles(path.join(dirA, "fixture"));
    const filesB = listFiles(path.join(dirB, "fixture"));
    expect(filesA).toEqual(filesB);
    expect(filesA.length).toBe(TABLE_ORDER.length + 3);
    for (const f of filesA) {
      const a = fs.readFileSync(path.join(dirA, "fixture", f));
      const b = fs.readFileSync(path.join(dirB, "fixture", f));
      expect(a.equals(b)).toBe(true);
    }
  });

  it("changes at least one table with a different seed", () => {
    const changed = TABLE_ORDER.filter((t) => {
      const a = fs.readFileSync(path.join(dirA, "fixture", "tables", `${t}.csv`));
      const c = fs.readFileSync(path.join(dirC, "fixture", "tables", `${t}.csv`));
      return !a.equals(c);
    });
    expect(changed.length).toBeGreaterThan(0);
  });
});

// ─── Manifest ────────────────────────────────────────────────────────────────

describe("manifest", () => {
  it("states synthetic, seed, profile and generator version", () => {
    expect(out.manifest.synthetic).toBe(true);
    expect(out.manifest.seed).toBe(SEED);
    expect(out.manifest.profile).toBe("fixture");
    expect(out.manifest.generatorVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("has row counts equal to the CSV row counts (header excluded) and columns equal to the CSV header", () => {
    expect(out.manifest.tables.map((t) => t.name)).toEqual([...TABLE_ORDER]);
    let total = 0;
    for (const t of out.manifest.tables) {
      const parsed = parseCsv(fs.readFileSync(path.join(out.profileDir, t.file), "utf8"));
      expect(parsed.length - 1).toBe(t.rowCount);
      expect(parsed[0]).toEqual(t.columns.map((c) => c.name));
      expect(parsed[0]).toContain(t.primarySourceIdColumn);
      for (const ref of t.parentReferences) {
        expect(parsed[0]).toContain(ref.column);
        expect(out.def(ref.parentTable).columns.map((c) => c.name)).toContain(ref.parentColumn);
      }
      total += t.rowCount;
    }
    expect(out.manifest.totalRows).toBe(total);
    expect(total).toBeLessThanOrEqual(2000);
    expect(out.manifest.answerKey.knownAnswerCount).toBe(out.answers.length);
    expect(out.manifest.answerKey.docketVariantCount).toBe(out.variants.length);
  });

  it("holds unique ids in every primary source-id column", () => {
    for (const t of out.manifest.tables) {
      expect(out.ids(t.name).size).toBe(t.rowCount);
    }
  });
});

// ─── Planted defects ─────────────────────────────────────────────────────────

const ALL_KINDS: Array<[string, string]> = [
  ["unmapped-code", "code-list"],
  ["orphan", "referential"],
  ["duplicate-contact-exact", "dedupe"],
  ["duplicate-contact-near", "dedupe"],
  ["source-id-reserved-char", "schema"],
  ["date-order-due-before-trigger", "invariant"],
  ["date-order-closed-before-opened", "invariant"],
  ["over-length-text", "schema"],
  ["missing-required-value", "schema"],
  ["docket-missing-deadline", "plausibility"],
  ["docket-wrong-date", "plausibility"],
];

describe("planted defects", () => {
  it.each(ALL_KINDS)("fixture plants %s with expectedCheck %s", (kind, check) => {
    const entries = out.answers.filter((a) => a.kind === kind);
    expect(entries.length).toBeGreaterThanOrEqual(1);
    for (const e of entries) expect(e.expectedCheck).toBe(check);
  });

  it("lists only known kinds and unique ids", () => {
    const kinds = new Set(ALL_KINDS.map(([k]) => k));
    for (const a of out.answers) expect(kinds.has(a.kind)).toBe(true);
    expect(new Set(out.answers.map((a) => a.id)).size).toBe(out.answers.length);
  });

  it("points every entry at rows and a column that exist", () => {
    for (const a of out.answers) {
      expect(a.sourceIds.length).toBeGreaterThanOrEqual(1);
      expect(out.table(a.table).header).toContain(a.column);
      const ids = out.ids(a.table);
      for (const id of a.sourceIds) expect(ids.has(id)).toBe(true);
    }
  });

  it.each(["fixture", "small"])("has no unlisted defect (%s): independent detectors find exactly the listed rows", (profile) => {
    const out = profile === "fixture" ? fixtureOut : smallOut;
    const listed = (kind: string): Set<string> =>
      new Set(out.answers.filter((a) => a.kind === kind).map((a) => key(a.table, a.sourceIds[0])));
    const found = {
      unmapped: new Set<string>(),
      orphan: new Set<string>(),
      reserved: new Set<string>(),
      closedBefore: new Set<string>(),
      dueBefore: new Set<string>(),
      overLength: new Set<string>(),
      missingRequired: new Set<string>(),
    };

    const codeSets = new Map<string, Set<string>>();
    for (const r of out.table("code_lists").rows) {
      if (!codeSets.has(r.list_name)) codeSets.set(r.list_name, new Set());
      codeSets.get(r.list_name)!.add(r.code);
    }

    for (const t of out.manifest.tables) {
      const idCol = t.primarySourceIdColumn;
      const rows = out.table(t.name).rows;
      for (const row of rows) {
        const id = row[idCol];
        if (hasReserved(id)) found.reserved.add(key(t.name, id));
        for (const c of t.columns) {
          const v = row[c.name];
          if (c.codeList && t.name !== "code_lists" && v !== "" && !codeSets.get(c.codeList)!.has(v)) {
            found.unmapped.add(key(t.name, id));
          }
          if (c.maxLength && v.length > c.maxLength) found.overLength.add(key(t.name, id));
          if (c.required && v === "") found.missingRequired.add(key(t.name, id));
        }
        for (const ref of t.parentReferences) {
          const v = row[ref.column];
          if (v !== "" && !out.ids(ref.parentTable).has(v)) found.orphan.add(key(t.name, id));
        }
      }
    }
    for (const name of ["matters", "ip_rights"]) {
      for (const row of out.table(name).rows) {
        if (row.closed_on !== "" && row.closed_on < row.opened_on) {
          found.closedBefore.add(key(name, row[out.def(name).primarySourceIdColumn]));
        }
      }
    }
    const variantByDocketId = new Map<string, VariantEntry>();
    for (const v of out.variants) for (const id of v.sourceIds) variantByDocketId.set(id, v);
    const wrongDate = new Set<string>();
    for (const row of out.table("docket_deadlines").rows) {
      const v = variantByDocketId.get(row.deadline_id);
      expect(v).toBeDefined();
      const trigger = row[v!.offsetPattern.triggerColumn];
      expect(trigger).not.toBe("");
      const offset = isoToDay(row.due_date) - isoToDay(trigger);
      if (offset < 0) found.dueBefore.add(key("docket_deadlines", row.deadline_id));
      else if (Math.abs(offset - v!.offsetPattern.medianDays) > v!.offsetPattern.spreadDays) {
        wrongDate.add(key("docket_deadlines", row.deadline_id));
      }
    }
    // Planted reserved-character ids were replaced in place, so the key uses the planted id.
    const reservedListed = new Set(
      out.answers.filter((a) => a.kind === "source-id-reserved-char").map((a) => key(a.table, a.sourceIds[0])),
    );

    expect(found.unmapped).toEqual(listed("unmapped-code"));
    expect(found.orphan).toEqual(listed("orphan"));
    expect(found.reserved).toEqual(reservedListed);
    expect(found.closedBefore).toEqual(listed("date-order-closed-before-opened"));
    expect(found.dueBefore).toEqual(listed("date-order-due-before-trigger"));
    expect(found.overLength).toEqual(listed("over-length-text"));
    expect(found.missingRequired).toEqual(listed("missing-required-value"));
    expect(wrongDate).toEqual(listed("docket-wrong-date"));

    // Duplicate contacts: rows sharing a normalised email form a group of a planted row plus its original.
    const byEmail = new Map<string, string[]>();
    for (const r of out.table("contacts").rows) {
      const e = r.email.trim().toLowerCase();
      byEmail.set(e, [...(byEmail.get(e) ?? []), r.contact_id]);
    }
    const groups = [...byEmail.values()].filter((g) => g.length > 1);
    const dupAnswers = out.answers.filter((a) => a.kind.startsWith("duplicate-contact"));
    expect(groups.length).toBe(dupAnswers.length);
    for (const a of dupAnswers) {
      expect(a.sourceIds.length).toBe(2);
      expect(groups.some((g) => g.length === 2 && a.sourceIds.every((id) => g.includes(id)))).toBe(true);
    }
    const exact = out.answers.filter((a) => a.kind === "duplicate-contact-exact");
    const contacts = new Map(out.table("contacts").rows.map((r) => [r.contact_id, r]));
    for (const a of exact) {
      const { contact_id: _a, ...restA } = contacts.get(a.sourceIds[0])!;
      const { contact_id: _b, ...restB } = contacts.get(a.sourceIds[1])!;
      expect(restA).toEqual(restB);
    }

    // Known-missing deadlines: every trigger action in the history lacks a docket deadline of its group.
    const docketPairs = new Set<string>();
    for (const row of out.table("docket_deadlines").rows) {
      docketPairs.add(`${row.right_id}|${variantByDocketId.get(row.deadline_id)!.canonicalGroupId}`);
    }
    const actionById = new Map(out.table("ip_actions").rows.map((r) => [r.action_id, r]));
    const triggerToGroup = new Map(
      out.table("code_lists").rows.filter((r) => r.implies_deadline_group !== "").map((r) => [r.code, r.implies_deadline_group]),
    );
    const missing = new Set<string>();
    for (const row of out.table("ip_actions").rows) {
      const group = triggerToGroup.get(row.action_code);
      if (group && !docketPairs.has(`${row.right_id}|${group}`)) missing.add(key("ip_actions", row.action_id));
    }
    expect(missing).toEqual(listed("docket-missing-deadline"));
    // ...and the implied deadline would still be open.
    for (const a of out.answers.filter((x) => x.kind === "docket-missing-deadline")) {
      const row = actionById.get(a.sourceIds[0])!;
      const action = CANONICAL_ACTIONS.find((c) => c.triggerActionCode === row.action_code)!;
      expect(isoToDay(row.action_date) + action.medianDays).toBeGreaterThanOrEqual(isoToDay("2026-12-07"));
    }
  });
});

describe("reserved characters in source ids", () => {
  it("lists every id holding / < > * % & : \\ ? + with expectedCheck schema, and no other id holds one", () => {
    const listed = new Set(
      out.answers.filter((a) => a.kind === "source-id-reserved-char").map((a) => key(a.table, a.sourceIds[0])),
    );
    const actual = new Set<string>();
    const charsSeen = new Set<string>();
    for (const t of out.manifest.tables) {
      for (const row of out.table(t.name).rows) {
        const id = row[t.primarySourceIdColumn];
        if (hasReserved(id)) {
          actual.add(key(t.name, id));
          RESERVED_CHARS.filter((c) => id.includes(c)).forEach((c) => charsSeen.add(c));
        }
      }
    }
    expect(actual).toEqual(listed);
    expect(listed.size).toBeGreaterThanOrEqual(RESERVED_CHARS.length);
    expect([...charsSeen].sort()).toEqual([...RESERVED_CHARS].sort());
    for (const a of out.answers.filter((x) => x.kind === "source-id-reserved-char")) {
      expect(a.expectedCheck).toBe("schema");
    }
  });
});

// ─── Docket naming variants ──────────────────────────────────────────────────

describe("docket naming variants", () => {
  it("emits every variant kind, and every docket row belongs to exactly one variant entry", () => {
    const kinds = new Set(out.variants.map((v) => v.variantKind));
    expect([...kinds].sort()).toEqual(["abbreviation", "merged", "per-office", "split", "typo"]);
    const seen = new Map<string, number>();
    for (const v of out.variants) for (const id of v.sourceIds) seen.set(id, (seen.get(id) ?? 0) + 1);
    const docketIds = out.ids("docket_deadlines");
    expect(new Set(seen.keys())).toEqual(docketIds);
    for (const n of seen.values()) expect(n).toBe(1);
  });

  it("gives each variant both open and completed tasks, with the entry's code, label and context on every row", () => {
    const plantedDocket = new Set(out.answers.filter((a) => a.table === "docket_deadlines").map((a) => a.sourceIds[0]));
    const byId = new Map(out.table("docket_deadlines").rows.map((r) => [r.deadline_id, r]));
    for (const v of out.variants) {
      const rows = v.sourceIds.map((id) => byId.get(id)!);
      expect(rows.some((r) => r.status_code === "O")).toBe(true);
      expect(rows.some((r) => r.status_code === "C")).toBe(true);
      for (const r of rows) {
        expect(r.action_code).toBe(v.legacyCode);
        expect(r.action_label).toBe(v.legacyLabel);
        expect(r.office_code).toBe(v.context.office);
        expect(r.jurisdiction_code).toBe(v.context.jurisdiction);
        expect(r.ip_type_code).toBe(v.context.ipType);
        expect(r.matter_type_code).toBe(v.context.matterType);
        if (r.status_code === "O" && !plantedDocket.has(r.deadline_id)) expect(isoToDay(r.due_date)).toBeGreaterThanOrEqual(isoToDay("2026-12-07"));
      }
    }
  });

  it("keeps due-minus-trigger within the offset pattern for every row that is not a listed defect", () => {
    const planted = new Set(
      out.answers.filter((a) => a.table === "docket_deadlines").map((a) => a.sourceIds[0]),
    );
    const byId = new Map(out.table("docket_deadlines").rows.map((r) => [r.deadline_id, r]));
    let checked = 0;
    for (const v of out.variants) {
      const p = v.offsetPattern;
      for (const id of v.sourceIds) {
        if (planted.has(id)) continue;
        const r = byId.get(id)!;
        const offset = isoToDay(r.due_date) - isoToDay(r[p.triggerColumn]);
        expect(Math.abs(offset - p.medianDays)).toBeLessThanOrEqual(p.spreadDays);
        // Only the pattern's own trigger column is filled.
        const filled = ["filing_date", "priority_date", "publication_date", "registration_date", "grant_date", "office_action_date"].filter((c) => r[c] !== "");
        expect(filled).toEqual([p.triggerColumn]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it("maps merged variants two codes to one target and split variants one code to two targets", () => {
    const merged = out.variants.filter((v) => v.variantKind === "merged");
    const mergedGroups = new Map<string, VariantEntry[]>();
    for (const v of merged) mergedGroups.set(v.canonicalGroupId, [...(mergedGroups.get(v.canonicalGroupId) ?? []), v]);
    expect(mergedGroups.size).toBeGreaterThan(0);
    for (const entries of mergedGroups.values()) {
      expect(new Set(entries.map((e) => e.legacyCode)).size).toBe(2);
      expect(new Set(entries.map((e) => e.intendedTarget)).size).toBe(1);
    }
    const split = out.variants.filter((v) => v.variantKind === "split");
    const byCode = new Map<string, VariantEntry[]>();
    for (const v of split) byCode.set(v.legacyCode, [...(byCode.get(v.legacyCode) ?? []), v]);
    expect(byCode.size).toBeGreaterThan(0);
    for (const entries of byCode.values()) {
      expect(entries.length).toBe(2);
      expect(new Set(entries.map((e) => e.intendedTarget)).size).toBe(2);
      expect(new Set(entries.map((e) => e.canonicalGroupId)).size).toBe(2);
      expect(new Set(entries.map((e) => JSON.stringify(e.context))).size).toBe(2);
    }
    // Per-office variants of one action differ by office.
    const perOffice = out.variants.filter((v) => v.variantKind === "per-office");
    const offices = new Map<string, Set<string>>();
    for (const v of perOffice) offices.set(v.canonicalGroupId, (offices.get(v.canonicalGroupId) ?? new Set()).add(v.context.office));
    for (const set of offices.values()) expect(set.size).toBeGreaterThanOrEqual(2);
  });

  it("keeps each (legacy code, context) pair unique, and typo labels unlike the abbreviation", () => {
    const keys = out.variants.map((v) => `${v.legacyCode}|${JSON.stringify(v.context)}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const v of out.variants.filter((x) => x.variantKind === "typo")) {
      const abbrev = out.variants.find((x) => x.variantKind === "abbreviation" && x.canonicalGroupId === v.canonicalGroupId)!;
      expect(v.legacyLabel).not.toBe(abbrev.legacyLabel);
      expect(v.legacyCode).not.toBe(abbrev.legacyCode);
    }
  });

  it("separates the canonical actions by offset pattern per trigger column (so offset grouping can recover the groups)", () => {
    for (const a of CANONICAL_ACTIONS) {
      for (const b of CANONICAL_ACTIONS) {
        if (a === b || a.trigger !== b.trigger) continue;
        const aLo = a.medianDays - a.spreadDays;
        const aHi = a.medianDays + a.spreadDays;
        const bLo = b.medianDays - b.spreadDays;
        const bHi = b.medianDays + b.spreadDays;
        expect(aHi < bLo || bHi < aLo).toBe(true);
      }
    }
  });

  it("uses Custom and HistoryOnly targets for some canonical actions", () => {
    const targets = new Set(CANONICAL_ACTIONS.map((a) => a.target));
    expect(targets.has("Custom")).toBe(true);
    expect(targets.has("HistoryOnly")).toBe(true);
  });
});

// ─── Profile sizes (layout only: nothing is written) ─────────────────────────

function layoutFor(name: "mid" | "large" | "small") {
  const profile = PROFILES[name];
  const rights = new RightsIndex(profile, SEED);
  const variants = buildVariantPlans(profile.canonicalActions, SEED, profile.docketRows);
  const slots = buildSlots(variants, SEED);
  const codeRows = buildCodeListRows(profile);
  return { profile, rights, layout: buildLayout(profile, SEED, rights, slots.length, codeRows.length) };
}

describe("profile sizes", () => {
  it("mid: 138,000 rights (TM 90k, patents 40k, designs 8k; 31% closed), total 2.4M-2.8M, about 1.4M history rows", () => {
    const { rights, layout } = layoutFor("mid");
    expect(layout.counts.ip_rights).toBe(138_000);
    expect(rights.allByType.TM.length).toBe(90_000);
    expect(rights.allByType.PAT.length).toBe(40_000);
    expect(rights.allByType.DES.length).toBe(8_000);
    const closed = Array.from(rights.closed).reduce((s, v) => s + v, 0);
    expect(closed).toBe(Math.round(0.31 * 138_000));
    const total = Object.values(layout.counts).reduce((s, v) => s + v, 0);
    expect(total).toBeGreaterThanOrEqual(2_400_000);
    expect(total).toBeLessThanOrEqual(2_800_000);
    expect(layout.counts.ip_actions).toBeGreaterThan(1_330_000);
    expect(layout.counts.ip_actions).toBeLessThan(1_470_000);
    expect(layout.counts.ip_renewals).toBeGreaterThan(90_000);
    expect(layout.counts.ip_renewals).toBeLessThan(110_000);
    const children = layout.counts.ip_parties + layout.counts.ip_classes + layout.counts.ip_links;
    expect(children).toBeGreaterThan(500_000);
    expect(children).toBeLessThan(800_000);
  });

  it("large is about 5x mid, and small is about 15,000 rights", () => {
    const mid = layoutFor("mid").layout.counts;
    const large = layoutFor("large").layout.counts;
    expect(large.ip_rights).toBe(mid.ip_rights * 5);
    const midTotal = Object.values(mid).reduce((s, v) => s + v, 0);
    const largeTotal = Object.values(large).reduce((s, v) => s + v, 0);
    expect(largeTotal / midTotal).toBeGreaterThan(4.8);
    expect(largeTotal / midTotal).toBeLessThan(5.2);
    expect(layoutFor("small").layout.counts.ip_rights).toBe(15_000);
  });
});

// ─── CLI negatives ───────────────────────────────────────────────────────────

describe("generate-source command", () => {
  const messages = { out: (_: string) => undefined, err: (_: string) => undefined };

  it("rejects an unknown profile with a usage message and writes nothing", () => {
    const dir = path.join(tmp, "bad-profile");
    const errors: string[] = [];
    const code = runGenerateSourceCommand({ profile: "huge", out: dir }, { out: messages.out, err: (m) => errors.push(m) });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/Usage: spaarke-data generate-source/);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it("rejects a missing --out and an invalid seed without writing", () => {
    expect(runGenerateSourceCommand({ profile: "fixture" }, messages)).toBe(1);
    const dir = path.join(tmp, "bad-seed");
    expect(runGenerateSourceCommand({ profile: "fixture", seed: "abc", out: dir }, messages)).toBe(1);
    expect(fs.existsSync(dir)).toBe(false);
  });

  const cli = (args: string[], cwd: string) =>
    spawnSync(
      process.execPath,
      ["-r", require.resolve("ts-node/register/transpile-only"), path.join(REPO_ROOT, "src", "cli", "index.ts"), ...args],
      {
      cwd,
      encoding: "utf8",
      env: { ...process.env, TS_NODE_PROJECT: path.join(REPO_ROOT, "tsconfig.json") },
    },
    );

  it("exits non-zero for an unknown --profile through the real CLI and writes no files", () => {
    const dir = path.join(tmp, "cli-bad-profile");
    const r = cli(["generate-source", "--profile", "huge", "--out", dir], tmp);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/Usage: spaarke-data generate-source/);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it("exits non-zero for a missing --out through the real CLI and writes no files", () => {
    const cwd = fs.mkdtempSync(path.join(tmp, "cli-cwd-"));
    const r = cli(["generate-source", "--profile", "fixture"], cwd);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/--out/);
    expect(fs.readdirSync(cwd)).toEqual([]);
  });

  it("writes the fixture through the real CLI", () => {
    const dir = path.join(tmp, "cli-ok");
    const r = cli(["generate-source", "--profile", "fixture", "--seed", String(SEED), "--out", dir], tmp);
    expect(r.status).toBe(0);
    const a = fs.readFileSync(path.join(dir, "fixture", "manifest.json"));
    const b = fs.readFileSync(path.join(dirA, "fixture", "manifest.json"));
    expect(a.equals(b)).toBe(true);
  });
});

// ─── Building blocks ─────────────────────────────────────────────────────────

describe("building blocks", () => {
  it("Rng is deterministic per seed", () => {
    const a = new Rng(42);
    const b = new Rng(42);
    const seqA = Array.from({ length: 5 }, () => a.int(0, 1000));
    const seqB = Array.from({ length: 5 }, () => b.int(0, 1000));
    expect(seqA).toEqual(seqB);
    expect(new Rng(43).int(0, 1_000_000)).not.toBe(new Rng(42).int(0, 1_000_000));
  });

  it("makePermutation is a bijection", () => {
    for (const size of [2, 40, 138, 1000]) {
      const p = makePermutation(size, 12345);
      expect(new Set(Array.from({ length: size }, (_, i) => p(i))).size).toBe(size);
    }
  });

  it("day arithmetic round-trips, including a leap day", () => {
    for (const iso of ["1995-01-01", "2000-02-29", "2026-12-07", "2024-02-29"]) {
      expect(dayToIso(isoToDay(iso))).toBe(iso);
    }
    expect(isoToDay("2026-12-08") - isoToDay("2026-12-07")).toBe(1);
  });

  it("CSV quoting follows RFC 4180 and round-trips commas, quotes, line breaks and UTF-8", () => {
    const values = ["plain", "a,b", 'say "hi"', "line1\nline2", " padded ", "", "Müller – é", "x\\y/z<>*%&:?+"];
    expect(csvField("plain")).toBe("plain");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(parseCsv(csvLine(values))).toEqual([values]);
  });
});
