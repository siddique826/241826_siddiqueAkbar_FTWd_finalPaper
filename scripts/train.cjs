const fs = require("node:fs");
const rows = require("../data/archive.json");

const xLogit = (s) => [1, s.ink / 100, s.fibres / 100, s.gap / 25];
const xRidge = (s) => [
  1,
  s.ink / 100,
  s.fibres / 100,
  s.gap / 25,
  (s.ink / 100) * (s.fibres / 100),
];
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const mean = (a) => (a.length ? a.reduce((n, v) => n + v, 0) / a.length : 0);

function fitLogit(
  trainSet,
  featFn,
  dim,
  { lr = 0.025, epochs = 160, l2 = 0 } = {},
) {
  const w = new Array(dim).fill(0);
  const predict = (s) => {
    const f = featFn(s);
    const z = f.reduce((a, b, i) => a + b * w[i], 0);
    return sigmoid(z);
  };
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (const s of trainSet) {
      const f = featFn(s);
      const delta = s.joined - predict(s);
      for (let i = 0; i < dim; i++) {
        const reg = i === 0 ? 0 : l2 * w[i];
        w[i] += lr * (f[i] * delta - reg);
      }
    }
  }
  return { w, predict };
}

function brierScore(dataset, predict) {
  return mean(dataset.map((s) => (predict(s) - s.joined) ** 2));
}

const fitSet = rows.filter((r) => r.batch >= 1 && r.batch <= 75);
const devSet = rows.filter((r) => r.batch >= 76 && r.batch <= 90);
const refitSet = rows.filter((r) => r.batch >= 1 && r.batch <= 90);
const evalSet = rows.filter((r) => r.batch >= 91 && r.batch <= 120);

const constFit = mean(fitSet.map((s) => s.joined));
const logitFit = fitLogit(fitSet, xLogit, 4);
const ridgeFit = fitLogit(fitSet, xRidge, 5, {
  lr: 0.025,
  epochs: 160,
  l2: 0.001,
});

const devComparison = {
  constant: { devBrier: brierScore(devSet, () => constFit) },
  logit: { devBrier: brierScore(devSet, logitFit.predict) },
  ridgeInteractionLogit: { devBrier: brierScore(devSet, ridgeFit.predict) },
};

const finalLogit = fitLogit(refitSet, xLogit, 4);
const evalBrier = brierScore(evalSet, finalLogit.predict);

const model = {
  version: "logit-2",
  method: "logistic-regression",
  featureOrder: ["bias", "ink", "fibres", "gap"],
  transformations: {
    ink: "ink / 100",
    fibres: "fibres / 100",
    gap: "gap / 25",
  },
  gapScale: 25,
  trainingBatches: "1-90 (selected via 1-75 fit / 76-90 dev)",
  evaluationBatches: "91-120",
  trainingRows: refitSet.length,
  evaluationRows: evalSet.length,
  trainingCommand: "npm run train",
  w: finalLogit.w,
  brier: evalBrier,
  devComparison,
};

fs.writeFileSync("data/model.json", JSON.stringify(model, null, 2));
console.log(JSON.stringify(model, null, 2));
