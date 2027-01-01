import { readFileSync } from "node:fs";

export type Strip = {
  id: string;
  words: string;
  slots: number[];
  marks: string;
  ink: number;
  fibres: number;
  level: number;
  turn: boolean;
};

export type Fact = { kind: string; a: string; b: string };
export type Probe = Fact & { id: string; cost: number; patches: string[] };

export type Collection = {
  name: string;
  length: number;
  budget: number;
  allowance: number;
  fragments: Strip[];
  cards: (Fact & { box: string; yes: boolean })[];
  tests: Probe[];
};

export type Reading = { test: string; answer: string; revision: number };
export type Position = { budget: number; readings: Reading[] };

const load = (name: string) =>
  JSON.parse(readFileSync("data/" + name + ".json", "utf8"));

export const collection: Collection = load(
  process.env.COLLECTION === "ash" ? "ash" : "flood",
);
export const model = load("model");

export const PROB_MIN = 1e-9;
export const PROB_MAX = 1 - 1e-9;
const TIE_EPS = 1e-9;

export function clampProbability(p: number) {
  return Math.min(PROB_MAX, Math.max(PROB_MIN, p));
}

export function probability(s: { ink: number; fibres: number; gap: number }) {
  const gapScale = model.gapScale ?? 25;
  const z = [1, s.ink / 100, s.fibres / 100, s.gap / gapScale].reduce(
    (n, x, i) => n + x * model.w[i],
    0,
  );
  return 1 / (1 + Math.exp(-z));
}

type Tile = Strip & { reverse: boolean; left: string; right: string };
type Rows = Tile[][];

export function holds(rows: Rows, rule: Fact) {
  const aRow = rows.findIndex((row) => row.some((t) => t.id === rule.a));
  if (aRow === -1) return false;
  const bRow = rows.findIndex((row) => row.some((t) => t.id === rule.b));
  switch (rule.kind) {
    case "upper":
      return aRow === 0;
    case "same":
      return bRow !== -1 && aRow === bRow;
    case "turned":
      return rows[aRow].some((t) => t.id === rule.a && t.reverse);
    case "before": {
      if (bRow === -1 || aRow !== bRow) return false;
      const aCol = rows[aRow].findIndex((t) => t.id === rule.a);
      const bCol = rows[aRow].findIndex((t) => t.id === rule.b);
      return aCol < bCol;
    }
    default:
      return false;
  }
}

export const join = (left: string, right: string) =>
  left === "?" || right === "?" || left === right;

function edge(a: Tile, b: Tile) {
  const x = {
    ink: 100 - Math.abs(a.ink - b.ink),
    fibres: 100 - Math.abs(a.fibres - b.fibres),
    gap: Math.abs(a.level - b.level),
  };
  return { from: a.id, to: b.id, ...x, p: probability(x) };
}

const asciiCompare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function describe(rows: Rows) {
  const disputedCards: Record<
    string,
    (Fact & { box: string; yes: boolean })[]
  > = {};
  for (const c of collection.cards) {
    if (holds(rows, c) !== c.yes) {
      if (!disputedCards[c.box]) disputedCards[c.box] = [];
      disputedCards[c.box].push(c);
    }
  }
  const rejected = Object.keys(disputedCards).sort(asciiCompare);
  const seams = rows.flatMap((row, rIdx) =>
    row.slice(1).map((b, i) => ({ row: rIdx, ...edge(row[i], b) })),
  );
  const names = rows.map((row) =>
    row.map((t) => t.id + (t.reverse ? "-" : "+")),
  );
  const key = names.map((row) => row.join(".")).join("/");
  const score = seams.reduce((n, e) => n + Math.log(clampProbability(e.p)), 0);
  const denied = holds(rows, { kind: "same", a: "Q", b: "N" });
  return {
    key,
    names,
    denied,
    rejected,
    disputedCards,
    score,
    seams,
    lines: rows.map((r) => r.map((t) => t.words).join(" ")),
    answers: Object.fromEntries(
      collection.tests.map((t) => [t.id, holds(rows, t) ? "yes" : "no"]),
    ),
  };
}

export type World = ReturnType<typeof describe>;

function enumerate() {
  const out: World[] = [];
  const size = collection.length;
  const used = new Set<string>();
  const rows: Rows = [[], []];
  function visit(n: number) {
    if (n === 2 * size) {
      const w = describe(rows);
      if (w.rejected.length <= collection.allowance) out.push(w);
      return;
    }
    const col = n % size;
    const r = Math.floor(n / size);
    const line = rows[r];
    for (const s of collection.fragments) {
      if (
        used.has(s.id) ||
        !s.slots.includes(col) ||
        (col === 0 && s.id !== (r === 0 ? "A" : "B"))
      )
        continue;
      for (const reverse of s.turn ? [false, true] : [false]) {
        const left = s.marks[reverse ? 1 : 0];
        const right = s.marks[reverse ? 0 : 1];
        if (col && !join(line[col - 1].right, left)) continue;
        if ((!col && left !== "^") || (col === size - 1 && right !== "$"))
          continue;
        line.push({ ...s, reverse, left, right });
        used.add(s.id);
        visit(n + 1);
        used.delete(s.id);
        line.pop();
      }
    }
  }
  visit(0);
  return out.sort((a, b) => b.score - a.score || asciiCompare(a.key, b.key));
}

const worlds = enumerate();
const worldIndex = new Map(worlds.map((w, i) => [w.key, i]));

export function survivors(readings: Reading[]) {
  return worlds.filter((w) =>
    readings.every(
      (r) => r.answer === "blank" || w.answers[r.test] === r.answer,
    ),
  );
}

export function inspect(key: string, readings: Reading[]) {
  return survivors(readings).find((w) => w.key === key) ?? null;
}

function counts(pool: World[]) {
  const negative = pool.filter((w) => w.denied).length;
  const positive = pool.length - negative;
  return {
    negative,
    positive,
    pairs: negative * positive,
  };
}

function verdictOf(pool: World[]) {
  if (!pool.length) return "Conflict";
  const { negative, positive } = counts(pool);
  if (!negative) return "Affirmed";
  if (!positive) return "Denied";
  return "Disputed";
}

function subsetsBySize<T>(items: T[], maxSize = items.length): T[][] {
  const out: T[][] = [];
  function choose(start: number, target: number, current: T[]) {
    if (current.length === target) {
      out.push([...current]);
      return;
    }
    for (let i = start; i <= items.length - (target - current.length); i++) {
      current.push(items[i]);
      choose(i + 1, target, current);
      current.pop();
    }
  }
  for (let size = 0; size <= maxSize; size++) choose(0, size, []);
  return out;
}

export function explain(readings: Reading[]) {
  const active = readings
    .filter((r) => r.answer !== "blank")
    .slice()
    .sort((a, b) => asciiCompare(a.test, b.test));
  const pool = survivors(active);
  const verdict = verdictOf(pool);

  if (verdict === "Conflict") {
    const openingOk = worlds.length > 0;
    if (!openingOk) {
      return {
        kind: "conflict" as const,
        minimalConflict: [] as string[],
        minimalWithdrawal: null as string[] | null,
        note: "The opening evidence alone is inconsistent; no withdrawal of modern readings can repair it.",
      };
    }
    let minimalConflict: string[] = [];
    for (const sub of subsetsBySize(active)) {
      if (survivors(sub).length === 0) {
        minimalConflict = sub.map((r) => r.test);
        break;
      }
    }
    let minimalWithdrawal: string[] = [];
    for (const drop of subsetsBySize(active)) {
      const dropSet = new Set(drop.map((r) => r.test));
      const kept = active.filter((r) => !dropSet.has(r.test));
      if (survivors(kept).length > 0) {
        minimalWithdrawal = drop.map((r) => r.test);
        break;
      }
    }
    return {
      kind: "conflict" as const,
      minimalConflict,
      minimalWithdrawal,
      note: "A minimal conflict set is already inconsistent on its own, while a minimal withdrawal set is the smallest set to remove to restore admissibility.",
    };
  }

  if (verdict === "Affirmed" || verdict === "Denied") {
    let minimal: string[] = [];
    for (const sub of subsetsBySize(active)) {
      if (verdictOf(survivors(sub)) === verdict) {
        minimal = sub.map((r) => r.test);
        break;
      }
    }
    return {
      kind: "decisive" as const,
      minimal,
      note:
        minimal.length === 0
          ? "The physical rules and legacy cards alone establish this finding."
          : "Smallest subset of current nonblank readings that establishes the same finding.",
    };
  }

  return {
    kind: "disputed" as const,
    minimal: null as string[] | null,
    note: "Both readings survive; no decisive minimal explanation exists.",
  };
}

function compareSeamDiffs(
  bestDenial: World | undefined,
  bestAffirm: World | undefined,
) {
  if (!bestDenial || !bestAffirm) return [];
  const dByIdx = bestDenial.seams;
  const aByIdx = bestAffirm.seams;
  const diffs = [];
  for (let i = 0; i < Math.min(dByIdx.length, aByIdx.length); i++) {
    const dSeam = dByIdx[i];
    const aSeam = aByIdx[i];
    const dLog = Math.log(clampProbability(dSeam.p));
    const aLog = Math.log(clampProbability(aSeam.p));
    diffs.push({
      slot: i,
      denialSeam: `${dSeam.from}->${dSeam.to}`,
      affirmSeam: `${aSeam.from}->${aSeam.to}`,
      denialP: dSeam.p,
      affirmP: aSeam.p,
      logDiff: dLog - aLog,
    });
  }
  return diffs.sort((a, b) => Math.abs(b.logDiff) - Math.abs(a.logDiff));
}

export function analyse(readings: Reading[]) {
  const pool = survivors(readings);
  const { negative, positive, pairs } = counts(pool);
  const verdict = verdictOf(pool);
  const distinctTranscriptions = new Set(pool.map((w) => w.lines.join("\n")))
    .size;
  const sample = pool.slice(0, 12);
  const maxScore = pool[0]?.score ?? 0;
  const weights = pool.map((w) => Math.exp(w.score - maxScore));
  const mass = weights.reduce((a, b) => a + b, 0);
  const bestDenial = pool.find((w) => w.denied);
  const bestAffirm = pool.find((w) => !w.denied);
  return {
    verdict,
    negative,
    positive,
    pairs,
    total: pool.length,
    distinctTranscriptions,
    confidence: mass
      ? weights.filter((_, i) => pool[i].denied).reduce((a, b) => a + b, 0) /
        mass
      : null,
    candidates: sample.map(({ key, score, denied, lines, rejected }) => ({
      key,
      score,
      denied,
      lines,
      rejected,
    })),
    contrast: pool.find((w) => w.denied !== pool[0]?.denied)?.key,
    seamDiffs: compareSeamDiffs(bestDenial, bestAffirm),
    explanation: explain(readings),
    modelVersion: model.version,
  };
}

export function remaining(s: Position) {
  const used = collection.tests.filter((t) =>
    s.readings.some((r) => r.test === t.id),
  );
  const patches = new Set(used.flatMap((t) => t.patches));
  return collection.tests.filter(
    (t) =>
      t.cost <= s.budget &&
      !s.readings.some((r) => r.test === t.id) &&
      !t.patches.some((p) => patches.has(p)),
  );
}

export type PolicyBranch = {
  answer: "yes" | "no" | "blank";
  probability: number;
  size: number;
  pairs: number;
  expectedPairs: number;
  expectedCost: number;
  bestNext: string;
};

export type PolicyChoice = {
  id: string;
  cost: number;
  worst: number;
  expected: number;
  expectedCost: number;
  branches: PolicyBranch[];
};

function compareChoices(a: PolicyChoice, b: PolicyChoice) {
  if (a.worst !== b.worst) return a.worst - b.worst;
  if (Math.abs(a.expected - b.expected) > TIE_EPS)
    return a.expected - b.expected;
  if (Math.abs(a.expectedCost - b.expectedCost) > TIE_EPS)
    return a.expectedCost - b.expectedCost;
  if (a.id === "STOP" && b.id !== "STOP") return -1;
  if (b.id === "STOP" && a.id !== "STOP") return 1;
  return asciiCompare(a.id, b.id);
}

export function recommend(s: Position) {
  const memo = new Map<
    string,
    {
      best: PolicyChoice;
      choices: PolicyChoice[];
    }
  >();

  function poolKey(pool: World[]) {
    return pool.map((w) => worldIndex.get(w.key)).join(",");
  }

  function solve(
    pool: World[],
    tests: Probe[],
    credits: number,
    blankAllowed: boolean,
  ): { best: PolicyChoice; choices: PolicyChoice[] } {
    const { pairs } = counts(pool);
    const stopChoice: PolicyChoice = {
      id: "STOP",
      cost: 0,
      worst: pairs,
      expected: pairs,
      expectedCost: 0,
      branches: [],
    };
    if (!pool.length || pairs === 0) {
      return { best: stopChoice, choices: [stopChoice] };
    }
    const affordable = tests.filter((t) => t.cost <= credits);
    if (!affordable.length) {
      return { best: stopChoice, choices: [stopChoice] };
    }
    const cacheKey = `${poolKey(pool)}|${credits}|${blankAllowed ? 1 : 0}|${affordable
      .map((t) => t.id)
      .sort(asciiCompare)
      .join(",")}`;
    const hit = memo.get(cacheKey);
    if (hit) return hit;

    const choices: PolicyChoice[] = [stopChoice];
    for (const t of affordable) {
      const rest = tests.filter(
        (u) => u !== t && !u.patches.some((p) => t.patches.includes(p)),
      );
      const yesPool = pool.filter((w) => w.answers[t.id] === "yes");
      const noPool = pool.filter((w) => w.answers[t.id] === "no");
      const rawBranches: {
        answer: "yes" | "no" | "blank";
        next: World[];
        prob: number;
      }[] = [];

      const nonBlankMass = blankAllowed ? 0.8 : 1.0;
      const totalCount = yesPool.length + noPool.length;
      if (yesPool.length > 0) {
        rawBranches.push({
          answer: "yes",
          next: yesPool,
          prob: nonBlankMass * (yesPool.length / totalCount),
        });
      }
      if (noPool.length > 0) {
        rawBranches.push({
          answer: "no",
          next: noPool,
          prob: nonBlankMass * (noPool.length / totalCount),
        });
      }
      if (blankAllowed) {
        rawBranches.push({
          answer: "blank",
          next: pool,
          prob: 0.2,
        });
      }

      const branches: PolicyBranch[] = [];
      let worst = 0;
      let expected = 0;
      let expectedCost = t.cost;

      for (const rb of rawBranches) {
        const child = solve(
          rb.next,
          rest,
          credits - t.cost,
          blankAllowed && rb.answer !== "blank",
        ).best;
        worst = Math.max(worst, child.worst);
        expected += rb.prob * child.expected;
        expectedCost += rb.prob * child.expectedCost;
        branches.push({
          answer: rb.answer,
          probability: rb.prob,
          size: rb.next.length,
          pairs: child.worst,
          expectedPairs: child.expected,
          expectedCost: child.expectedCost,
          bestNext: child.id,
        });
      }

      choices.push({
        id: t.id,
        cost: t.cost,
        worst,
        expected,
        expectedCost,
        branches,
      });
    }

    choices.sort(compareChoices);
    const result = { best: choices[0], choices };
    memo.set(cacheKey, result);
    return result;
  }

  const pool = survivors(s.readings);
  const blankAllowed = !s.readings.some((r) => r.answer === "blank");
  const { best, choices } = solve(pool, remaining(s), s.budget, blankAllowed);
  return {
    recommended: best.id,
    blankAllowed,
    choices,
    states: memo.size,
  };
}
