const fs = require("node:fs");
const path = require("node:path");

const dataDir = path.join(__dirname, "..", "data");
const model = JSON.parse(
  fs.readFileSync(path.join(dataDir, "model.json"), "utf8"),
);
const clamp = (p) => Math.min(1 - 1e-9, Math.max(1e-9, p));
const prob = (x) =>
  1 /
  (1 +
    Math.exp(
      -(
        model.w[0] +
        (model.w[1] * x.ink) / 100 +
        (model.w[2] * x.fibres) / 100 +
        (model.w[3] * x.gap) / (model.gapScale ?? 25)
      ),
    ));
const join = (l, r) => l === "?" || r === "?" || l === r;
const ascii = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function holds(rows, rule) {
  const ar = rows.findIndex((r) => r.some((t) => t.id === rule.a));
  if (ar === -1) return false;
  const br = rows.findIndex((r) => r.some((t) => t.id === rule.b));
  if (rule.kind === "upper") return ar === 0;
  if (rule.kind === "same") return br !== -1 && ar === br;
  if (rule.kind === "turned")
    return rows[ar].some((t) => t.id === rule.a && t.reverse);
  if (rule.kind === "before")
    return (
      br !== -1 &&
      ar === br &&
      rows[ar].findIndex((t) => t.id === rule.a) <
        rows[ar].findIndex((t) => t.id === rule.b)
    );
  return false;
}

function solveCollection(name, commands) {
  const col = JSON.parse(
    fs.readFileSync(path.join(dataDir, name + ".json"), "utf8"),
  );
  const worlds = [];
  const used = new Set();
  const rows = [[], []];
  function visit(n) {
    if (n === 2 * col.length) {
      const disputed = new Set(
        col.cards.filter((c) => holds(rows, c) !== c.yes).map((c) => c.box),
      );
      if (disputed.size > col.allowance) return;
      const seams = rows.flatMap((row) =>
        row.slice(1).map((b, i) => {
          const a = row[i];
          return {
            ink: 100 - Math.abs(a.ink - b.ink),
            fibres: 100 - Math.abs(a.fibres - b.fibres),
            gap: Math.abs(a.level - b.level),
          };
        }),
      );
      const score = seams.reduce((s, e) => s + Math.log(clamp(prob(e))), 0);
      const key = rows
        .map((r) => r.map((t) => t.id + (t.reverse ? "-" : "+")).join("."))
        .join("/");
      worlds.push({
        key,
        score,
        disputed: [...disputed].sort(ascii),
        denied: holds(rows, { kind: "same", a: "Q", b: "N" }),
        lines: rows.map((r) => r.map((t) => t.words).join(" ")),
        answers: Object.fromEntries(
          col.tests.map((t) => [t.id, holds(rows, t) ? "yes" : "no"]),
        ),
      });
      return;
    }
    const colIdx = n % col.length;
    const r = Math.floor(n / col.length);
    const line = rows[r];
    for (const s of col.fragments) {
      if (
        used.has(s.id) ||
        !s.slots.includes(colIdx) ||
        (colIdx === 0 && s.id !== (r === 0 ? "A" : "B"))
      )
        continue;
      for (const rev of s.turn ? [false, true] : [false]) {
        const left = s.marks[rev ? 1 : 0];
        const right = s.marks[rev ? 0 : 1];
        if (colIdx && !join(line[colIdx - 1].right, left)) continue;
        if (
          (!colIdx && left !== "^") ||
          (colIdx === col.length - 1 && right !== "$")
        )
          continue;
        line.push({ ...s, reverse: rev, left, right });
        used.add(s.id);
        visit(n + 1);
        used.delete(s.id);
        line.pop();
      }
    }
  }
  visit(0);
  worlds.sort((a, b) => b.score - a.score || ascii(a.key, b.key));

  const stats = (readings) => {
    const pool = worlds.filter((w) =>
      readings.every(
        (r) => r.answer === "blank" || w.answers[r.test] === r.answer,
      ),
    );
    const neg = pool.filter((w) => w.denied).length;
    const pos = pool.length - neg;
    const verdict = !pool.length
      ? "Conflict"
      : !neg
        ? "Affirmed"
        : !pos
          ? "Denied"
          : "Disputed";
    const maxS = pool[0]?.score ?? 0;
    const ws = pool.map((w) => Math.exp(w.score - maxS));
    const mass = ws.reduce((a, b) => a + b, 0);
    const trans = new Set(pool.map((w) => w.lines.join("\n"))).size;
    return {
      total: pool.length,
      trans,
      neg,
      pos,
      pairs: neg * pos,
      verdict,
      weightDenial: mass
        ? Number(
            (
              ws.filter((_, i) => pool[i].denied).reduce((a, b) => a + b, 0) /
              mass
            ).toFixed(4),
          )
        : null,
      top: pool[0]?.key ?? null,
    };
  };

  let readings = [];
  console.log("=== " + col.name + " ===");
  console.log("OPENING:", JSON.stringify(stats(readings)));
  for (const cmd of commands) {
    if (cmd.action === "record") {
      readings.push({ test: cmd.test, answer: cmd.answer, rev: 1 });
      console.log(
        "AFTER RECORD",
        cmd.test,
        cmd.answer,
        JSON.stringify(stats(readings)),
      );
    }
    if (cmd.action === "revise") {
      const r = readings.find((x) => x.test === cmd.test);
      r.answer = cmd.answer;
      r.rev++;
      console.log(
        "AFTER REVISE",
        cmd.test,
        cmd.answer,
        JSON.stringify(stats(readings)),
      );
    }
  }

  // Exact optimal plan at opening
  const memo = new Map();
  function solve(pool, tests, credits, blank) {
    const neg = pool.filter((w) => w.denied).length;
    const pairs = neg * (pool.length - neg);
    let best = { id: "STOP", worst: pairs, exp: pairs, cost: 0 };
    if (!pairs) return best;
    const aff = tests.filter((t) => t.cost <= credits);
    if (!aff.length) return best;
    const k =
      pool.map((w) => w.key).join("|") +
      "::" +
      credits +
      "::" +
      blank +
      "::" +
      aff.map((t) => t.id).join(",");
    if (memo.has(k)) return memo.get(k);
    for (const t of aff) {
      const rest = tests.filter(
        (u) => u !== t && !u.patches.some((p) => t.patches.includes(p)),
      );
      const yp = pool.filter((w) => w.answers[t.id] === "yes");
      const np = pool.filter((w) => w.answers[t.id] === "no");
      const bs = [];
      const m = blank ? 0.8 : 1.0;
      const tot = yp.length + np.length;
      if (yp.length) bs.push({ a: "yes", p: (m * yp.length) / tot, next: yp });
      if (np.length) bs.push({ a: "no", p: (m * np.length) / tot, next: np });
      if (blank) bs.push({ a: "blank", p: 0.2, next: pool });
      let worst = 0;
      let exp = 0;
      let cost = t.cost;
      for (const b of bs) {
        const ch = solve(
          b.next,
          rest,
          credits - t.cost,
          blank && b.a !== "blank",
        );
        worst = Math.max(worst, ch.worst);
        exp += b.p * ch.exp;
        cost += b.p * ch.cost;
      }
      const cand = {
        id: t.id,
        worst,
        exp: Number(exp.toFixed(6)),
        cost: Number(cost.toFixed(6)),
      };
      const cmp = (a, b) =>
        a.worst - b.worst ||
        (Math.abs(a.exp - b.exp) > 1e-9 ? a.exp - b.exp : 0) ||
        (Math.abs(a.cost - b.cost) > 1e-9 ? a.cost - b.cost : 0) ||
        (a.id === "STOP" ? -1 : b.id === "STOP" ? 1 : ascii(a.id, b.id));
      if (cmp(cand, best) < 0) best = cand;
    }
    memo.set(k, best);
    return best;
  }
  const t0 = performance.now();
  const plan = solve(worlds, col.tests, col.budget, true);
  const ms = (performance.now() - t0).toFixed(2);
  console.log(
    "OPENING OPTIMAL PLAN:",
    JSON.stringify(plan),
    "states:",
    memo.size,
    "ms:",
    ms,
  );
}

solveCollection(
  "flood",
  JSON.parse(fs.readFileSync(path.join(dataDir, "hearing.json"), "utf8")),
);
solveCollection(
  "ash",
  JSON.parse(fs.readFileSync(path.join(dataDir, "appeal.json"), "utf8")),
);
