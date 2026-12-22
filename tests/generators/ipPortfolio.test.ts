/**
 * Contract tests for the IP-portfolio generator (`generate-ip-portfolio`).
 *
 * The detectors below re-derive every old-docket discrepancy from the CSV files alone (the true docket,
 * the old docket and the asset states) and compare the result with plants-manifest.json in both
 * directions, so a plant with no manifest entry, an entry pointing at no row and an unlisted discrepancy
 * all fail. Small generates in well under a second, so the Small tests run the real profile; Mid is
 * checked through its layout (counts) and by one CLI run outside the test suite.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";
import {
  generateIpPortfolio,
  loadIpProfile,
  runGenerateIpPortfolioCommand,
} from "../../src/generators/ip-portfolio";
import { assetFactsFor, buildLayout, dayToIso } from "../../src/generators/ip-portfolio/portfolio";
import { PLANT_TYPES, PlantType } from "../../src/generators/ip-portfolio/plants";
import {
  IP_TYPES,
  IpProfileSpec,
  IpScenario,
  IpType,
  PROFILES_DIR,
  validateIpProfile,
} from "../../src/generators/ip-portfolio/profiles";

const SEED = 20261207;
const REPO_ROOT = path.resolve(__dirname, "..", "..");

/** Volume model section 4.1 (spaarke-rules-engine-r1 notes/volume-model.md): [Active, In force, Closed] per type. */
const MODEL: Record<"small" | "mid", Record<IpType, [number, number, number]>> = {
  small: { TRADEMARK: [1087, 5435, 3261], PATENT: [1087, 2174, 1087], DESIGN: [272, 272, 326] },
  mid: { TRADEMARK: [10000, 50000, 30000], PATENT: [10000, 20000, 10000], DESIGN: [2500, 2500, 3000] },
};
/** Volume model section 4.2 open Tasks (engine output at build). */
const MODEL_OPEN_TASKS = { small: { base: 24052, stress: 48103 }, mid: { base: 221250, stress: 442500 } };

// ─── Helpers ─────────────────────────────────────────────────────────────────

type Row = Record<string, string>;

/** The generator never quotes a field (no commas, quotes or line breaks in any value); a quote fails the test. */
function readTable(file: string): Row[] {
  const text = fs.readFileSync(file, "utf8");
  if (text.includes('"')) throw new Error(`${file}: unexpected quoted field`);
  const lines = text.split("\r\n");
  if (lines[lines.length - 1] !== "") throw new Error(`${file}: rows must end in CRLF`);
  lines.pop();
  const header = lines[0].split(",");
  return lines.slice(1).map((line) => {
    const values = line.split(",");
    if (values.length !== header.length) throw new Error(`${file}: row has ${values.length} fields, header ${header.length}`);
    const row: Row = {};
    header.forEach((h, i) => (row[h] = values[i]));
    return row;
  });
}

function sha256(file: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function within2Percent(actual: number, model: number): boolean {
  return Math.abs(actual - model) <= model * 0.02;
}

interface Generated {
  dir: string;
  assets: Row[];
  expected: Row[];
  old: Row[];
  plants: any;
  manifest: any;
}

let tmpRoot: string;
const generated: Record<IpScenario, Generated> = {} as Record<IpScenario, Generated>;

function load(dir: string): Generated {
  return {
    dir,
    assets: readTable(path.join(dir, "tables", "ip_assets.csv")),
    expected: readTable(path.join(dir, "tables", "expected_tasks.csv")),
    old: readTable(path.join(dir, "tables", "old_docket.csv")),
    plants: JSON.parse(fs.readFileSync(path.join(dir, "plants-manifest.json"), "utf8")),
    manifest: JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")),
  };
}

beforeAll(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ip-portfolio-test-"));
  for (const scenario of ["base", "stress"] as const) {
    const result = generateIpPortfolio({ profile: "ip-portfolio-small", scenario, seed: SEED, outDir: tmpRoot });
    generated[scenario] = load(result.scenarioDir);
  }
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

/** Re-derives the discrepancies between the true docket and the old docket from the CSV files alone. */
function detect(g: Generated): Array<{ type: PlantType; assetId: string; taskCode: string; rowIds: string[]; expected: string | null; planted: string | null }> {
  const stateOf = new Map(g.assets.map((a) => [a.asset_id, a.asset_state]));
  const expectedByKey = new Map<string, Row>();
  for (const t of g.expected) {
    const key = `${t.asset_id}|${t.task_code}`;
    if (expectedByKey.has(key)) throw new Error(`duplicate true Task key ${key}`);
    expectedByKey.set(key, t);
  }
  const openOld = new Map<string, Row>();
  for (const r of g.old) {
    if (r.status !== "OPEN") continue;
    const key = `${r.asset_id}|${r.task_code}`;
    if (openOld.has(key)) throw new Error(`duplicate OPEN old-docket key ${key}`);
    openOld.set(key, r);
  }
  const found: ReturnType<typeof detect> = [];
  for (const [key, t] of expectedByKey) {
    const o = openOld.get(key);
    if (!o) {
      found.push({ type: "missing-task", assetId: t.asset_id, taskCode: t.task_code, rowIds: [], expected: `OPEN row, due ${t.due_date}`, planted: null });
      continue;
    }
    if (o.due_date !== t.due_date) {
      found.push({ type: "wrong-date", assetId: t.asset_id, taskCode: t.task_code, rowIds: [o.docket_row_id], expected: t.due_date, planted: o.due_date });
    }
    if (o.responsible_attorney_id !== t.responsible_attorney_id) {
      found.push({ type: "wrong-attorney", assetId: t.asset_id, taskCode: t.task_code, rowIds: [o.docket_row_id], expected: t.responsible_attorney_id, planted: o.responsible_attorney_id });
    }
  }
  for (const [key, o] of openOld) {
    if (expectedByKey.has(key)) continue;
    const closed = stateOf.get(o.asset_id) === "CLOSED";
    found.push({
      type: closed ? "closed-but-open" : "extra-task",
      assetId: o.asset_id,
      taskCode: o.task_code,
      rowIds: [o.docket_row_id],
      expected: null,
      planted: null,
    });
  }
  return found;
}

// ─── Profiles and counts ─────────────────────────────────────────────────────

describe("profiles", () => {
  it.each(["small", "mid"] as const)("ip-portfolio-%s matches the volume model exactly", (size) => {
    const profile = loadIpProfile(`ip-portfolio-${size}` as "ip-portfolio-small");
    for (const type of IP_TYPES) {
      const [a, f, c] = MODEL[size][type];
      expect(profile.assets[type]).toEqual({ active: a, inForce: f, closed: c });
    }
    expect(profile.scenarios.base.openTasksPerActive).toBe(5);
    expect(profile.scenarios.base.openTasksPerInForce).toBe(1.5);
    expect(profile.scenarios.stress.openTasksPerActive).toBe(10);
    expect(profile.scenarios.stress.openTasksPerInForce).toBe(3.0);
    expect(profile.scenarios.base.oldDocketRowsPerOpenTask).toBe(1.0);
    expect(profile.scenarios.stress.oldDocketRowsPerOpenTask).toBe(1.5);
  });

  it("the JSON profile files live in profiles/ at the repo root", () => {
    expect(PROFILES_DIR).toBe(path.join(REPO_ROOT, "profiles"));
    expect(fs.existsSync(path.join(PROFILES_DIR, "ip-portfolio-small.json"))).toBe(true);
    expect(fs.existsSync(path.join(PROFILES_DIR, "ip-portfolio-mid.json"))).toBe(true);
  });

  it("rejects a profile that asks for more open Tasks than the catalog holds, or fewer than two attorneys", () => {
    const good = loadIpProfile("ip-portfolio-small");
    const tooMany: IpProfileSpec = JSON.parse(JSON.stringify(good));
    tooMany.scenarios.stress.openTasksPerActive = 11;
    expect(() => validateIpProfile(tooMany)).toThrow(/catalog/);
    const oneAttorney: IpProfileSpec = JSON.parse(JSON.stringify(good));
    oneAttorney.attorneys = 1;
    expect(() => validateIpProfile(oneAttorney)).toThrow(/attorneys/);
    expect(() => validateIpProfile({ ...good, name: "other" }, "ip-portfolio-small")).toThrow(/name/);
  });
});

describe("Small asset and Task counts", () => {
  it.each(["base", "stress"] as const)("%s: assets per type and state are within 2% of the volume model", (scenario) => {
    const g = generated[scenario];
    expect(within2Percent(g.assets.length, 15001)).toBe(true);
    for (const type of IP_TYPES) {
      const ofType = g.assets.filter((a) => a.ip_type === type);
      const [active, inForce, closed] = MODEL.small[type];
      expect(within2Percent(ofType.length, active + inForce + closed)).toBe(true);
      expect(within2Percent(ofType.filter((a) => a.asset_state === "ACTIVE").length, active)).toBe(true);
      expect(within2Percent(ofType.filter((a) => a.asset_state === "IN_FORCE").length, inForce)).toBe(true);
      expect(within2Percent(ofType.filter((a) => a.asset_state === "CLOSED").length, closed)).toBe(true);
    }
  });

  it.each(["base", "stress"] as const)("%s: open Tasks per asset follow the scenario and Closed assets have none", (scenario) => {
    const g = generated[scenario];
    const per = scenario === "base" ? { active: 5, inForce: 1.5 } : { active: 10, inForce: 3 };
    const tasksOf = new Map<string, number>();
    for (const t of g.expected) tasksOf.set(t.asset_id, (tasksOf.get(t.asset_id) ?? 0) + 1);
    let inForceAssets = 0;
    let inForceTasks = 0;
    const bad: string[] = [];
    for (const a of g.assets) {
      const n = tasksOf.get(a.asset_id) ?? 0;
      if (a.asset_state === "ACTIVE") {
        if (n !== per.active) bad.push(a.asset_id);
      } else if (a.asset_state === "CLOSED") {
        if (n !== 0) bad.push(a.asset_id);
      } else {
        inForceAssets++;
        inForceTasks += n;
        if (n < Math.floor(per.inForce) || n > Math.ceil(per.inForce)) bad.push(a.asset_id);
      }
    }
    expect(bad).toEqual([]);
    expect(Math.abs(inForceTasks - inForceAssets * per.inForce)).toBeLessThanOrEqual(1);
    expect(within2Percent(g.expected.length, MODEL_OPEN_TASKS.small[scenario])).toBe(true);
  });

  it("Base old docket holds one row per open Task before plants; Stress adds completed rows the reconciliation ignores", () => {
    const base = generated.base;
    const stress = generated.stress;
    expect(base.old.filter((r) => r.status === "CLOSED")).toHaveLength(0);
    const closed = stress.old.filter((r) => r.status === "CLOSED");
    // 1.5 rows per open Task in total: about 0.5 completed rows per open Task.
    expect(within2Percent(closed.length, stress.expected.length * 0.5)).toBe(true);
    expect(within2Percent(stress.old.length, stress.expected.length * 1.5)).toBe(true);
    expect(closed.filter((r) => r.completed_date === "")).toHaveLength(0);
    expect(stress.old.filter((x) => x.status === "OPEN" && x.completed_date !== "")).toHaveLength(0);
  });

  it.each(["small", "mid"] as const)("%s layout (no files): counts per type and state are exact, open Tasks match the model", (size) => {
    const profile = loadIpProfile(`ip-portfolio-${size}` as "ip-portfolio-small");
    for (const scenario of ["base", "stress"] as const) {
      const layout = buildLayout(profile, scenario, SEED);
      for (let ti = 0; ti < IP_TYPES.length; ti++) {
        const type = IP_TYPES[ti];
        const counts = [0, 0, 0];
        for (let i = 0; i < layout.total; i++) if (layout.typeOf[i] === ti) counts[layout.stateOf[i]]++;
        expect(counts).toEqual(MODEL[size][type]);
      }
      expect(layout.taskTotal).toBe(MODEL_OPEN_TASKS[size][scenario]);
    }
  });
});

// ─── Plants ──────────────────────────────────────────────────────────────────

describe("plants and the manifest", () => {
  it.each(["base", "stress"] as const)("%s: each of the five types has at least 10 plants", (scenario) => {
    const { plants } = generated[scenario];
    expect(Object.keys(plants.plantCounts).sort()).toEqual([...PLANT_TYPES].sort());
    for (const type of PLANT_TYPES) {
      expect(plants.plantCounts[type]).toBeGreaterThanOrEqual(10);
      expect(plants.plants.filter((p: any) => p.type === type)).toHaveLength(plants.plantCounts[type]);
    }
    expect(plants.plantTotal).toBe(plants.plants.length);
    expect(new Set(plants.plants.map((p: any) => p.id)).size).toBe(plants.plants.length);
  });

  it("Stress plants more than Base (more open Tasks) and Mid plants proportionally more than Small", () => {
    const base = generated.base.plants.plantCounts;
    const stress = generated.stress.plants.plantCounts;
    expect(stress["wrong-date"]).toBeGreaterThan(base["wrong-date"]);
    const mid = loadIpProfile("ip-portfolio-mid");
    const small = loadIpProfile("ip-portfolio-small");
    const midLayout = buildLayout(mid, "base", SEED);
    const smallLayout = buildLayout(small, "base", SEED);
    expect(midLayout.taskTotal / smallLayout.taskTotal).toBeGreaterThan(9);
  });

  it.each(["base", "stress"] as const)("%s: every manifest plant is in the rows and every discrepancy in the rows is in the manifest", (scenario) => {
    const g = generated[scenario];
    const found = detect(g);
    const norm = (x: any) => `${x.type}|${x.assetId}|${x.taskCode}|${(x.rowIds ?? x.oldDocketRowIds).join(",")}`;
    const fromRows = found.map(norm).sort();
    const fromManifest = (g.plants.plants as any[]).map(norm).sort();
    expect(fromRows).toEqual(fromManifest);
    expect(new Set(fromRows).size).toBe(fromRows.length);

    // Values: expected and planted are what the rows hold.
    const byKey = new Map(found.map((f) => [`${f.type}|${f.assetId}|${f.taskCode}`, f]));
    const expectedById = new Map(g.expected.map((t) => [t.task_id, t]));
    const oldById = new Map(g.old.map((r) => [r.docket_row_id, r]));
    for (const p of g.plants.plants as any[]) {
      const f = byKey.get(`${p.type}|${p.assetId}|${p.taskCode}`)!;
      expect(f).toBeDefined();
      if (p.type === "wrong-date" || p.type === "wrong-attorney" || p.type === "missing-task") {
        expect(p.trueTaskId).not.toBeNull();
        const t = expectedById.get(p.trueTaskId)!;
        expect(t.asset_id).toBe(p.assetId);
        expect(t.task_code).toBe(p.taskCode);
      } else {
        expect(p.trueTaskId).toBeNull();
      }
      if (p.type === "wrong-date") {
        expect(p.expectedValue).not.toBe(p.plantedValue);
        expect(p.expectedValue).toBe(f.expected);
        expect(oldById.get(p.oldDocketRowIds[0])!.due_date).toBe(p.plantedValue);
      } else if (p.type === "wrong-attorney") {
        expect(p.expectedValue).not.toBe(p.plantedValue);
        expect(oldById.get(p.oldDocketRowIds[0])!.responsible_attorney_id).toBe(p.plantedValue);
      } else if (p.type === "missing-task") {
        expect(p.oldDocketRowIds).toEqual([]);
        expect(p.plantedValue).toBeNull();
      } else {
        expect(p.oldDocketRowIds).toHaveLength(1);
        expect(oldById.get(p.oldDocketRowIds[0])!.status).toBe("OPEN");
      }
    }
  });

  it("each plant is on its own Task or asset: no Task carries two plants", () => {
    const keys = (generated.stress.plants.plants as any[]).filter((p) => p.trueTaskId).map((p) => p.trueTaskId);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("closed-but-open plants are on Closed assets and extra-task plants on open assets", () => {
    const g = generated.base;
    const stateOf = new Map(g.assets.map((a) => [a.asset_id, a.asset_state]));
    for (const p of g.plants.plants as any[]) {
      if (p.type === "closed-but-open") expect(stateOf.get(p.assetId)).toBe("CLOSED");
      if (p.type === "extra-task") expect(["ACTIVE", "IN_FORCE"]).toContain(stateOf.get(p.assetId));
    }
  });

  it.each(["base", "stress"] as const)("%s: outside the manifest the old docket is an exact copy of the true docket", (scenario) => {
    const g = generated[scenario];
    const plants = g.plants.plants as any[];
    const plantedRows = new Set(plants.flatMap((p) => p.oldDocketRowIds));
    const missing = new Set(plants.filter((p) => p.type === "missing-task").map((p) => `${p.assetId}|${p.taskCode}`));
    const oldByKey = new Map(g.old.filter((r) => r.status === "OPEN" && !plantedRows.has(r.docket_row_id)).map((r) => [`${r.asset_id}|${r.task_code}`, r]));
    const bad: string[] = [];
    let matched = 0;
    for (const t of g.expected) {
      const key = `${t.asset_id}|${t.task_code}`;
      const r = oldByKey.get(key);
      if (!r) {
        // no unplanted row: only a manifest plant may explain that
        if (!missing.has(key) && !plants.some((p) => p.trueTaskId === t.task_id)) bad.push(`unexplained gap ${key}`);
        continue;
      }
      matched++;
      if (r.due_date !== t.due_date || r.trigger_date !== t.trigger_date || r.responsible_attorney_id !== t.responsible_attorney_id) {
        bad.push(`unrecorded difference ${r.docket_row_id}`);
      }
    }
    expect(bad).toEqual([]);
    // every unplanted OPEN old row is a true Task
    expect(oldByKey.size).toBe(matched);
  });
});

// ─── Shape, determinism, provenance ──────────────────────────────────────────

describe("asset rows follow the golden fact shapes", () => {
  it("lifecycle, stage, dates and codes are consistent per state", () => {
    const g = generated.base;
    const day = (s: string) => Date.parse(s + "T00:00:00Z");
    const asOf = day("2026-12-07");
    const bad: string[] = [];
    const check = (ok: boolean, what: string, id: string) => {
      if (!ok) bad.push(`${id}: ${what}`);
    };
    for (const a of g.assets) {
      const id = a.asset_id;
      if (a.asset_state === "ACTIVE") {
        check(a.lifecycle === "PENDING", "lifecycle", id);
        check(["FILED", "EXAMINATION", "PUBLISHED"].includes(a.stage_code), "stage", id);
        check(a.registration_date + a.grant_date + a.expiry_date + a.next_renewal_date + a.closed_reason_code === "", "pending asset has a later-stage field", id);
      } else if (a.asset_state === "IN_FORCE") {
        check(a.lifecycle === "IN_FORCE", "lifecycle", id);
        check(a.stage_code === (a.ip_type === "PATENT" ? "GRANTED" : "REGISTERED"), "stage", id);
        check(day(a.next_renewal_date) > asOf, "next renewal not ahead", id);
        check(a.closed_reason_code === "", "closed reason on an in-force asset", id);
      } else {
        check(a.lifecycle === "CLOSED", "lifecycle", id);
        check(a.closed_reason_code !== "", "closed reason", id);
        check(a.next_renewal_date === "", "closed asset has a next renewal", id);
        check(day(a.closed_date) < asOf, "closed date", id);
      }
      check(day(a.filing_date) < asOf, "filing date", id);
      if (a.earliest_priority_date) check(day(a.earliest_priority_date) < day(a.filing_date), "priority after filing", id);
    }
    for (const t of g.expected) {
      check(Date.parse(t.due_date) >= asOf, "open Task due in the past", t.task_id);
      check(Date.parse(t.trigger_date) < asOf, "trigger in the future", t.task_id);
    }
    expect(bad).toEqual([]);
  });
});

describe("renewal anniversaries", () => {
  it("every in-force renewal falls on the month and day of the date it is counted from, month ends included", () => {
    const profile = loadIpProfile("ip-portfolio-small");
    const wrong: string[] = [];
    let monthEnds = 0;
    for (const seed of [20261207, 7]) {
      const layout = buildLayout(profile, "base", seed);
      for (let i = 0; i < layout.typeOf.length; i++) {
        const f = assetFactsFor(profile, layout, seed, i);
        if (f.state !== "IN_FORCE" || f.nextRenewal === null) continue;
        const from = f.ipType === "TRADEMARK" ? f.registration : f.filing;
        const due = dayToIso(f.nextRenewal);
        if (Number(due.slice(8)) > 28) monthEnds++;
        if (dayToIso(from as number).slice(5) !== due.slice(5)) wrong.push(`${f.assetId} ${dayToIso(from as number)} -> ${due}`);
      }
    }
    expect(monthEnds).toBeGreaterThan(100);
    expect(wrong).toEqual([]);
  });
});

describe("determinism", () => {
  it("the same seed gives byte-identical output (every file hashed); another seed does not", () => {
    const rerun = path.join(tmpRoot, "rerun");
    const other = path.join(tmpRoot, "other-seed");
    const a = generateIpPortfolio({ profile: "ip-portfolio-small", scenario: "base", seed: SEED, outDir: rerun });
    const b = generateIpPortfolio({ profile: "ip-portfolio-small", scenario: "base", seed: SEED + 1, outDir: other });
    const first = generated.base;
    const files = ["manifest.json", "plants-manifest.json", "tables/ip_assets.csv", "tables/attorneys.csv", "tables/expected_tasks.csv", "tables/old_docket.csv"];
    for (const f of files) expect(sha256(path.join(a.scenarioDir, f))).toBe(sha256(path.join(first.dir, f)));
    expect(a.contentHash).toBe(first.manifest.contentHash);
    expect(b.contentHash).not.toBe(a.contentHash);
  });

  it("manifest.json lists every other file with the sha256 of its bytes", () => {
    const g = generated.base;
    for (const f of g.manifest.files as Array<{ path: string; bytes: number; sha256: string }>) {
      const abs = path.join(g.dir, f.path);
      expect(sha256(abs)).toBe(f.sha256);
      expect(fs.statSync(abs).size).toBe(f.bytes);
    }
    expect(g.manifest.files.map((f: any) => f.path)).toEqual(
      ["plants-manifest.json", "tables/attorneys.csv", "tables/expected_tasks.csv", "tables/ip_assets.csv", "tables/old_docket.csv"],
    );
  });
});

describe("synthetic only", () => {
  it("every id and number carries a SYN prefix and every email is on a .example domain", () => {
    const g = generated.stress;
    const badAssets = g.assets.filter(
      (a) =>
        !/^SYN-(TM|PAT|DES)-\d{6}$/.test(a.asset_id) ||
        !a.application_no.startsWith("SYN-") ||
        (a.registration_no !== "" && !a.registration_no.startsWith("SYN-")) ||
        !/^SYN-ATY-\d{3}$/.test(a.responsible_attorney_id),
    );
    expect(badAssets).toHaveLength(0);
    expect(g.expected.filter((t) => !/^SYN-TSK-\d{8}$/.test(t.task_id))).toHaveLength(0);
    expect(g.old.filter((r) => !/^SYN-OD-\d{8}$/.test(r.docket_row_id))).toHaveLength(0);
    const attorneys = readTable(path.join(g.dir, "tables", "attorneys.csv"));
    expect(attorneys.length).toBe(40);
    for (const a of attorneys) expect(a.email).toMatch(/@syn-ip-firm\.example$/);
    const all = fs.readdirSync(path.join(g.dir, "tables")).map((f) => fs.readFileSync(path.join(g.dir, "tables", f), "utf8")).join("\n");
    const emails = all.match(/[\w.+-]+@[\w.-]+/g) ?? [];
    expect(emails.length).toBeGreaterThan(0);
    expect(emails.filter((e) => !e.endsWith(".example"))).toHaveLength(0);
    expect(g.manifest.synthetic).toBe(true);
    expect(g.manifest.provenance).toMatch(/synthetic/i);
  });
});

// ─── CLI ─────────────────────────────────────────────────────────────────────

describe("generate-ip-portfolio command", () => {
  const io = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, io: { out: (m: string) => out.push(m), err: (m: string) => err.push(m) } };
  };

  it("rejects an unknown profile, scenario, seed or a missing --out, and writes nothing", () => {
    const dir = path.join(tmpRoot, "cli-bad");
    for (const opts of [
      { profile: "small", out: dir },
      { profile: "ip-portfolio-small", scenario: "worst", out: dir },
      { profile: "ip-portfolio-small", seed: "abc", out: dir },
      { profile: "ip-portfolio-small" },
    ]) {
      const t = io();
      expect(runGenerateIpPortfolioCommand(opts, t.io)).toBe(1);
      expect(t.err.length).toBeGreaterThan(0);
    }
    expect(fs.existsSync(dir)).toBe(false);
  });

  it("generates through the real CLI entry point, and generate-source still rejects the new profile names", () => {
    const dir = path.join(tmpRoot, "cli-ok");
    const run = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, "node_modules", "ts-node", "dist", "bin.js"), path.join(REPO_ROOT, "src", "cli", "index.ts"),
        "generate-ip-portfolio", "-p", "ip-portfolio-small", "--scenario", "base", "-o", dir],
      { encoding: "utf8", cwd: REPO_ROOT },
    );
    expect(run.status).toBe(0);
    const g = load(path.join(dir, "ip-portfolio-small", "base"));
    expect(g.manifest.contentHash).toBe(generated.base.manifest.contentHash);

    const reject = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, "node_modules", "ts-node", "dist", "bin.js"), path.join(REPO_ROOT, "src", "cli", "index.ts"),
        "generate-source", "-p", "ip-portfolio-small", "-o", path.join(tmpRoot, "cli-reject")],
      { encoding: "utf8", cwd: REPO_ROOT },
    );
    expect(reject.status).toBe(1);
    expect(fs.existsSync(path.join(tmpRoot, "cli-reject"))).toBe(false);
  });
});
