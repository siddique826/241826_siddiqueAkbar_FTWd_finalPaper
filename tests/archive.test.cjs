const { test } = require("node:test");
const assert = require("node:assert/strict");
const { opening, decide, sameCommand } = require("../dist/folio");
const {
  collection,
  join,
  holds,
  probability,
  clampProbability,
  analyse,
  explain,
  remaining,
  recommend,
  inspect,
} = require("../dist/evidence");

// 1-4: Edge matching
test("edge matches identical marks", () => assert.ok(join("x", "x")));
test("edge rejects different marks", () => assert.equal(join("z", "x"), false));
test("edge allows unknown on left", () => assert.ok(join("?", "a")));
test("edge allows unknown on right", () => assert.ok(join("a", "?")));

// 5-8: holds() rules including same-row before card
const sampleRows = [
  [
    { id: "A", reverse: false },
    { id: "Q", reverse: false },
    { id: "D", reverse: true },
  ],
  [
    { id: "B", reverse: false },
    { id: "W", reverse: false },
    { id: "N", reverse: false },
  ],
];
test("holds upper true for Dawn", () =>
  assert.equal(holds(sampleRows, { kind: "upper", a: "Q", b: "" }), true));
test("holds upper false for Dusk", () =>
  assert.equal(holds(sampleRows, { kind: "upper", a: "W", b: "" }), false));
test("holds same checks row equality", () => {
  assert.equal(holds(sampleRows, { kind: "same", a: "Q", b: "D" }), true);
  assert.equal(holds(sampleRows, { kind: "same", a: "Q", b: "N" }), false);
});
test("holds turned checks reverse flag", () => {
  assert.equal(holds(sampleRows, { kind: "turned", a: "D", b: "" }), true);
  assert.equal(holds(sampleRows, { kind: "turned", a: "Q", b: "" }), false);
});
test("holds before requires same row", () => {
  assert.equal(holds(sampleRows, { kind: "before", a: "Q", b: "D" }), true);
  assert.equal(holds(sampleRows, { kind: "before", a: "D", b: "Q" }), false);
  // Cross-row must be FALSE even though Q is earlier in flattened array
  assert.equal(holds(sampleRows, { kind: "before", a: "Q", b: "W" }), false);
});

// 9-10: Seam probability & clamping
test("probability in valid range", () => {
  const p = probability({ ink: 45, fibres: 70, gap: 8 });
  assert.ok(p > 0 && p < 1);
});
test("probability increases with similarity and decreases with gap", () => {
  const high = probability({ ink: 95, fibres: 95, gap: 1 });
  const low = probability({ ink: 10, fibres: 10, gap: 24 });
  assert.ok(high > low);
});
test("clampProbability bounds extreme values", () => {
  assert.equal(clampProbability(0), 1e-9);
  assert.equal(clampProbability(1), 1 - 1e-9);
  assert.equal(clampProbability(0.5), 0.5);
});

// 11-14: Analysis & distinct boxes/transcriptions
test("opening account matches collection budget", () =>
  assert.equal(opening().budget, collection.budget));
test("analyse produces valid opening finding", () => {
  const f = analyse([]);
  assert.ok(f.total > 0);
  assert.ok(f.distinctTranscriptions <= f.total);
  assert.equal(f.pairs, f.negative * f.positive);
  assert.ok(inspect(f.candidates[0].key, []));
});
test("rejected boxes are distinct", () => {
  const f = analyse([]);
  for (const c of f.candidates) {
    assert.equal(new Set(c.rejected).size, c.rejected.length);
  }
});
test("seamDiffs populated when disputed", () => {
  const f = analyse([]);
  if (f.verdict === "Disputed") {
    assert.ok(f.seamDiffs.length > 0);
    assert.ok(f.contrast);
  }
});

// 15-16: Blank consumes patches & cost
test("inspection catalogue non-empty at opening", () =>
  assert.ok(remaining(opening()).length > 0));
test("blank reading still consumes patch and opportunity", () => {
  const t = remaining(opening())[0];
  const s = {
    budget: collection.budget - t.cost,
    readings: [{ test: t.id, answer: "blank", revision: 1 }],
  };
  const avail = remaining(s).map((x) => x.id);
  assert.equal(avail.includes(t.id), false);
  for (const other of collection.tests) {
    if (other.patches.some((p) => t.patches.includes(p))) {
      assert.equal(avail.includes(other.id), false);
    }
  }
});

// 17-19: Optimal inspection planning
test("recommend returns STOP option and recommended choice", () => {
  const plan = recommend(opening());
  assert.ok(plan.choices.some((c) => c.id === "STOP"));
  assert.equal(plan.recommended, plan.choices[0].id);
  assert.ok(plan.states >= 0);
});
test("recommend probabilities sum to 1 for each inspection", () => {
  const plan = recommend(opening());
  for (const c of plan.choices) {
    if (c.id === "STOP") continue;
    const sum = c.branches.reduce((a, b) => a + b.probability, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${c.id} probs sum to ${sum}`);
  }
});
test("blank reading disables blank branch in subsequent plan", () => {
  const t = collection.tests[0];
  const plan = recommend({
    budget: collection.budget - t.cost,
    readings: [{ test: t.id, answer: "blank", revision: 1 }],
  });
  assert.equal(plan.blankAllowed, false);
  for (const c of plan.choices) {
    assert.equal(
      c.branches.some((b) => b.answer === "blank"),
      false,
    );
  }
});

// 20-28: State machine, roles, strict validation, appeal rules, idempotency
test("curator opens sealed folio", () => {
  const s = decide(
    opening(),
    { key: "k1", version: 0, action: "open" },
    "curator",
  );
  assert.equal(s.phase, "Study");
  assert.equal(s.version, 1);
});
test("examiner cannot open sealed folio", () => {
  assert.throws(() =>
    decide(opening(), { key: "k1", version: 0, action: "open" }, "examiner"),
  );
});
test("open rejects extraneous test/answer/reason", () => {
  assert.throws(() =>
    decide(
      opening(),
      { key: "k1", version: 0, action: "open", answer: "yes" },
      "curator",
    ),
  );
});
test("version mismatch rejected", () => {
  assert.throws(() =>
    decide(opening(), { key: "k1", version: 1, action: "open" }, "curator"),
  );
});
test("authorise and record consume budget and advance version", () => {
  let s = decide(
    opening(),
    { key: "k1", version: 0, action: "open" },
    "curator",
  );
  const t = remaining(s)[0];
  s = decide(
    s,
    { key: "k2", version: 1, action: "authorise", test: t.id },
    "curator",
  );
  assert.equal(s.phase, "Pending");
  assert.equal(s.budget, collection.budget - t.cost);
  s = decide(
    s,
    { key: "k3", version: 2, action: "record", test: t.id, answer: "yes" },
    "examiner",
  );
  assert.equal(s.phase, "Study");
  assert.equal(s.version, 3);
});
test("revise rejects blank reading", () => {
  let s = decide(
    opening(),
    { key: "k1", version: 0, action: "open" },
    "curator",
  );
  const t = remaining(s)[0];
  s = decide(
    s,
    { key: "k2", version: 1, action: "authorise", test: t.id },
    "curator",
  );
  s = decide(
    s,
    { key: "k3", version: 2, action: "record", test: t.id, answer: "blank" },
    "examiner",
  );
  assert.throws(() =>
    decide(
      s,
      {
        key: "k4",
        version: 3,
        action: "revise",
        test: t.id,
        answer: "yes",
        reason: "Try again",
      },
      "examiner",
    ),
  );
});
test("revise rejects same answer", () => {
  let s = decide(
    opening(),
    { key: "k1", version: 0, action: "open" },
    "curator",
  );
  const t = remaining(s)[0];
  s = decide(
    s,
    { key: "k2", version: 1, action: "authorise", test: t.id },
    "curator",
  );
  s = decide(
    s,
    { key: "k3", version: 2, action: "record", test: t.id, answer: "yes" },
    "examiner",
  );
  assert.throws(() =>
    decide(
      s,
      {
        key: "k4",
        version: 3,
        action: "revise",
        test: t.id,
        answer: "yes",
        reason: "No change",
      },
      "examiner",
    ),
  );
});
test("revise changes yes to no and increments revision", () => {
  let s = decide(
    opening(),
    { key: "k1", version: 0, action: "open" },
    "curator",
  );
  const t = remaining(s)[0];
  s = decide(
    s,
    { key: "k2", version: 1, action: "authorise", test: t.id },
    "curator",
  );
  s = decide(
    s,
    { key: "k3", version: 2, action: "record", test: t.id, answer: "yes" },
    "examiner",
  );
  s = decide(
    s,
    {
      key: "k4",
      version: 3,
      action: "revise",
      test: t.id,
      answer: "no",
      reason: "Re-read image",
    },
    "examiner",
  );
  assert.equal(s.readings[0].answer, "no");
  assert.equal(s.readings[0].revision, 2);
});
test("sameCommand compares full payload", () => {
  const a = {
    key: "k1",
    version: 1,
    action: "record",
    test: "T4",
    answer: "yes",
  };
  const b = {
    key: "k1",
    version: 1,
    action: "record",
    test: "T4",
    answer: "yes",
  };
  const c = {
    key: "k1",
    version: 1,
    action: "record",
    test: "T4",
    answer: "no",
  };
  assert.equal(sameCommand(a, b), true);
  assert.equal(sameCommand(a, c), false);
});
test("explain returns valid structure for opening state", () => {
  const ex = explain([]);
  assert.ok(["decisive", "disputed", "conflict"].includes(ex.kind));
});
test("submit and publish lock folio", () => {
  let s = decide(
    opening(),
    { key: "k1", version: 0, action: "open" },
    "curator",
  );
  s = decide(s, { key: "k2", version: 1, action: "submit" }, "curator");
  assert.equal(s.phase, "Review");
  s = decide(s, { key: "k3", version: 2, action: "publish" }, "historian");
  assert.equal(s.phase, "Published");
  assert.throws(() =>
    decide(s, { key: "k4", version: 3, action: "submit" }, "curator"),
  );
});
