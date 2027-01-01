const rows = require("../data/archive.json");
const model = require("../data/model.json");

const mean = (a) => (a.length ? a.reduce((n, v) => n + v, 0) / a.length : null);
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const gapScale = model.gapScale ?? 25;

const predictModel = (s) =>
  sigmoid(
    [1, s.ink / 100, s.fibres / 100, s.gap / gapScale].reduce(
      (n, x, i) => n + x * model.w[i],
      0,
    ),
  );

function fitLogit(
  trainSet,
  featFn,
  dim,
  { lr = 0.025, epochs = 160, l2 = 0 } = {},
) {
  const w = new Array(dim).fill(0);
  const predict = (s) =>
    sigmoid(featFn(s).reduce((a, b, i) => a + b * w[i], 0));
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (const s of trainSet) {
      const f = featFn(s);
      const delta = s.joined - predict(s);
      for (let i = 0; i < dim; i++) {
        w[i] += lr * (f[i] * delta - (i === 0 ? 0 : l2 * w[i]));
      }
    }
  }
  return predict;
}

const train = rows.filter((r) => r.batch <= 90);
const test = rows.filter((r) => r.batch > 90);
const constant = mean(train.map((s) => s.joined));
const ridgePredict = fitLogit(
  train,
  (s) => [
    1,
    s.ink / 100,
    s.fibres / 100,
    s.gap / 25,
    (s.ink / 100) * (s.fibres / 100),
  ],
  5,
  { l2: 0.001 },
);

function summary(predict) {
  const bins = Array.from({ length: 5 }, () => []);
  const obs = test.map((row) => {
    const p = predict(row);
    const idx = p === 1 ? 4 : Math.min(4, Math.floor(p * 5));
    bins[idx].push({ p, y: row.joined });
    return (p - row.joined) ** 2;
  });
  return {
    n: obs.length,
    brier: mean(obs),
    bands: bins.map((b, i) => ({
      lower: Number((i / 5).toFixed(1)),
      upper: Number(((i + 1) / 5).toFixed(1)),
      n: b.length,
      predicted: mean(b.map((s) => s.p)),
      observed: mean(b.map((s) => s.y)),
    })),
  };
}

console.log(
  JSON.stringify(
    {
      modelVersion: model.version,
      constant: summary(() => constant),
      logit: summary(predictModel),
      ridgeInteractionLogit: summary(ridgePredict),
    },
    null,
    2,
  ),
);
