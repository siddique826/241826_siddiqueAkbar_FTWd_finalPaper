# PALIMPSEST: The Word That Condemned a Queen — Final Exam Report

**Student Roll Number:** `241826`  
**Course:** Full Stack Web Development Lab (`CS-301L`) — Section `BSCS-5C`, Slot 2  
**Date:** January 01, 2027  
**Institution:** Air University — Final Semester Examinations Fall 2026

---

## 1. Defects Found & Fixed in Starter Repository

| File | Defect in Starter | Fix Applied |
|---|---|---|
| `src/evidence.ts` | `before` card used `rows.flat().findIndex(...)`, matching across rows | Requires `aRow === bRow` and `aCol < bCol` |
| `src/evidence.ts` | `rejected` counted duplicate boxes per card | Deduplicates disputed boxes and groups disagreeing cards under their box (`disputedCards`) |
| `src/evidence.ts` | `remaining()` ignored `blank` readings when checking consumed patches | A `blank` reading consumes its cost, patches, and inspection opportunity |
| `src/evidence.ts` | `probability()` scaled `gap / 20` while `train.cjs` trained on `gap / 25` | Aligned both to `model.gapScale ?? 25` and bounded `p` to `[1e-9, 1 - 1e-9]` |
| `src/evidence.ts` | `recommend()` used unweighted mean, truncated at `depth < 3`, omitted `STOP` & expected cost, and keyed cache only on `next.length` | Replaced with exact memoized minimax/expected-value solver (`STOP`, `0.20` blank prob, `0.80` proportional split, expected cost & `1e-9` tie-break, exact subset key) |
| `src/evidence.ts` | Missing `distinctTranscriptions`, seam diff, and minimal explanation/conflict/withdrawal sets | Added all three to `analyse()` and exported `explain()` |
| `src/evidence.ts` | Tie-breaking used `localeCompare` instead of ASCII order | Replaced with deterministic ASCII comparison |
| `src/folio.ts` | `revise` allowed changing `blank` readings or keeping the same answer | Enforces nonempty reason, forbids revising `blank` or to `blank`, requires opposite answer |
| `src/folio.ts` | Extraneous command fields accepted for unrelated actions | Added `validateActionFields()` and `sameCommand()` |
| `src/folio.ts` | New authorisations not suspended at `Conflict` | Suspended `authorise` when `verdict === "Conflict"` |
| `src/store.ts` | Redis key `folio:<id>` collided across historical `?at=` versions | Separated `folio:<id>:live` (invalidated on commit) and `folio:<id>:v<cut>` |
| `src/store.ts` | Idempotency only checked `actor` & `action` and returned live state | Compares full command via `sameCommand()`, returns original `prev.snapshot`, skips `commits` increment on replay |
| `src/main.ts` | `POST /check` lacked DTO validation; `?at=` allowed non-integers | Added `CheckDto` and strict `parseAt()` |
| `ops/prometheus.yml` | Typo `folio_name: palimpsest` | Fixed to `job_name: palimpsest` |
| `ops/board.json` | PromQL used `folio="palimpsest"` on reachability & memory panels | Fixed to `job="palimpsest"` |
| `web/main.jsx` | Missing transcriptions count, pairs, grouped disputed boxes, seam diffs, policy probabilities/expected cost/STOP, explanations, and connection/expiry status | Added all views and 401 session-expiry handling |
| `scripts/train.cjs` & `evaluate.cjs` | No 1–75 / 76–90 / 91–120 split or 3rd model comparison | Added 3-way comparison and saved versioned `data/model.json` (`logit-2`) |
| Formatting | 8 files failed `prettier --check` CI gate | Formatted with Prettier; `npm run check` passes cleanly |

---

## 2. Seam Model Evaluation (`data/archive.json`, 2,160 rows, 120 batches)

- **Split:** Fit `1–75`, development `76–90`, refit selected method on `1–90` (1,620 rows), final evaluation on `91–120` (540 rows).
- **Development Brier (batches 76–90):** Constant `0.2451` · Logistic Regression `0.1846` · Ridge Interaction Logit `0.1847`.
- **Selected Model:** `logit-2` (`w = [-2.7983, 3.7573, 3.3850, -2.3301]`, `gapScale = 25`, command `npm run train`).
- **Final Evaluation Brier (batches 91–120):** Constant (`p = 0.4352`): `0.2436` · Logistic Regression (`logit-2`): **`0.1595`** · Ridge Interaction Logit (`l2 = 0.001`): `0.1617`.

| Band | Sample Count (`n`) | Mean Predicted | Observed Positive Fraction |
|---|---:|---:|---:|
| `[0.0, 0.2)` | 148 | 0.1007 | 0.0743 |
| `[0.2, 0.4)` | 122 | 0.2963 | 0.2541 |
| `[0.4, 0.6)` | 98 | 0.4929 | 0.5000 |
| `[0.6, 0.8)` | 91 | 0.6970 | 0.7143 |
| `[0.8, 1.0]` | 81 | 0.8890 | 0.8642 |

**Model Invariance:** Changing from `logit-2` to the constant model changes only seam probabilities, log scores, candidate ordering, and the relative denial weight. It **cannot** change the admissible surviving set, counts (`total`, `distinctTranscriptions`, `negative`, `positive`, `pairs`), `verdict`, inspection policy, or minimal explanations.

---

## 3. Rehearsal Results, Counterfactuals, Explanations & Museum Labels

### The Flood Depositions (`data/flood.json` + `data/hearing.json`)
- **Opening:** 32 physical / 4 transcriptions, 16 denied / 16 affirmed (`256` pairs) → **Disputed** (denial weight `0.4983`).
  - Top seam differences (strongest denial vs. affirmation): Slot 2 `D→N` vs `D→I` (`Δ log p = -0.1366`), Slot 4 `P→G` vs `O→H` (`+0.0506`), Slot 9 `O→H` vs `P→G` (`-0.0506`).
- **Optimal Opening Policy:** **`T6`** (worst `6` pairs, expected `0.384`, expected cost `3.47`; 340 states in 10.86 ms).
- **After `T4 = yes` (`v3`):** `Study`, budget `3`, 8 physical / 2 transcriptions, 4 / 4 (`16` pairs) → **Disputed** (weight `0.4595`).
- **After `T5 = no` (`v7`):** `Published`, budget `1`, 4 physical / 1 transcription, 0 / 4 (`0` pairs) → **Affirmed**.
- **Minimal Explanation:** `["T4", "T5"]` — neither reading alone forces `Affirmed`.
- **Blank Counterfactuals:** If `T4` were `blank` (with `T5=no`): **Disputed** (16 physical: 12 denied / 4 affirmed). If `T5` were `blank` (with `T4=yes`): **Disputed** (8 physical: 4 denied / 4 affirmed).

> **Museum Label (≤90 words):** The Flood Depositions (Affirmed). Under the physical seam rules, legacy catalogue allowance (at most one disputed box), and modern readings T4=yes and T5=no, all four surviving arrangements place the queen’s fragment apart from “not” (one distinct transcription pair). This establishes what the reconstructed deposition states, not whether an order was historically issued.

### The Ash Copy (`data/ash.json` + `data/appeal.json`)
- **Opening:** 4 physical / 2 transcriptions, 2 denied / 2 affirmed (`4` pairs) → **Disputed** (weight `0.5405`).
- **Optimal Opening Policy:** **`L1`** (worst `0` pairs, expected `0.0`, expected cost `1.4`; 29 states in 0.27 ms).
- **At `v7` (`L1=yes, L2=yes, L3=no`):** `Study`, budget `0`, 0 physical → **Conflict** (weight `null`).
  - `minimalConflict`: `["L1", "L2", "L3"]` (smallest subset inconsistent on its own).
  - `minimalWithdrawal`: `["L1"]` (smallest subset whose temporary withdrawal restores admissibility — a different question from minimal conflict).
- **At `v8` (after `revise L3=yes`, rev 2, zero extra cost/patches):** `Study`, budget `0`, 1 physical / 1 transcription → **Affirmed**.
  - `minimal`: `["L1"]` (`L1=yes` alone suffices for `Affirmed`).
- **Published (`v10`):** `Published`, budget `0`, 1 physical / 1 transcription → **Affirmed**.

> **Museum Label (≤90 words):** The Ash Copy (Affirmed after Appeal). Readings L1=yes, L2=yes, and the initially recorded L3=no produced a conflict with zero admissible arrangements. Following the examiner’s recorded revision of L3 to yes after re-reading the archived image (no additional credits or patches spent), one arrangement survives and places the queen apart from “not”. This finding reflects the corrected documentary evidence alone.

---

## 4. State Ownership, Engineering Decisions & AI Record

- **React State Ownership:** Server state (`folio`, `events`, `collection`, `plan`) lives in backend DB via `useFolio`/API calls; user draft state (`draft`, manual order input, login form) lives in component `useState`; pinned comparison lives in Redux; historical view (`past`, `preview`) is derived from `?at=<version>`.
- **Key Engineering Decisions:**
  1. **Exact memoized planning with bitmask/keyed subset state** over heuristic depth-capped search — guarantees optimality for the assessed range while staying under 11 ms.
  2. **Versioned Redis keys (`:live` vs `:v<cut>`)** over single key `folio:<id>` — eliminates cross-version cache pollution while keeping immutable historical reads fast.
  3. **Strict command equality (`sameCommand`) + original snapshot replay** over action-only checks — guarantees true idempotency across retries and network drops.
- **AI Assistance Record:** AI assistance was used to audit starter defects, align model scaling (`gap / 25`), implement exact minimax planning and minimal explanation sets, expand tests, and format/package the release. Every domain calculation was independently cross-checked via `scripts/verify_domain.cjs` and compiled `dist/evidence.js` checks.

---

## 5. Verified Checks, Build, Tests & Load Test

- **`npm ci`:** `276 packages added in 10s`, 0 errors.
- **`npm run check`:** Prettier + `tsc --noEmit` — **All matched files use Prettier code style!**, 0 TS errors.
- **`npm run build`:** `tsc && vite build` succeeded in `1.09s`.
- **`npm test`:** **32 / 32 passed**, `0` failed (`891.9 ms`).
- **Flood Rehearsal & Replay:** `exports/hearing-verified.json` (`7` events, `Published`); replay `v3` = `Disputed` (8/2), `v7` = `Affirmed` (4/1).
- **Ash Copy Rehearsal & Replay:** `exports/appeal-verified.json` (`10` events, `Published`); replay `v7` = `Conflict` (0/0), `v8` = `Affirmed` (1/1), `v10` = `Affirmed` (1/1).
- **Load Test (`npm run load`):** Single-process `{ ok: 300, failed: 0, p95ms: 21.07 }` (well under 500 ms target).
- **Live Docker Compose Verification (7 containers: `db`, `cache`, `east`, `west`, `edge`, `prometheus`, `grafana`):**
  - `compose.yaml` parameterized `edge` port via `${EDGE_PORT:-8080}` (used `8088` locally due to Windows reserved port `8080`).
  - **NGINX Load Balancing (`X-Node`):** Exact 50/50 split (`91b6c40eb6fe`: `6/12`, `b73ecff69a95`: `6/12`).
  - **PostgreSQL + Redis Network Rehearsal:** `folio-1798784802340 Published 7`.
  - **Healthy Network Load Test:** `{ ok: 300, failed: 0, p95ms: 18.56 }`.
  - **Prometheus Targets (`up{job="palimpsest"}`):** `east:3000 = 1`, `west:3000 = 1`.
  - **Redis Cache (`palimpsest_cache_reads_total`):** `hit = 296`, `miss = 5` (**98.3% hit ratio**).
  - **Lost-Replica Failover (`docker compose stop west`):** Load test `{ ok: 300, failed: 0, p95ms: 29.24 }`, rehearsal `folio-1798784857743 Published 7`.
  - **Recovery (`docker compose start west`):** Balanced traffic restored (`91b6c40eb6fe`: `5/10`, `b73ecff69a95`: `5/10`).

---

## 6. Repository, CI/CD & Live Docker Links

- **Private GitHub Repository:** https://github.com/siddique826/241826_siddiqueAkbar_FTWd_finalPaper (`main`, tags `v1.0.0`, `v1.1.0`)
- **GitHub Actions Workflow (`Archive`):** https://github.com/siddique826/241826_siddiqueAkbar_FTWd_finalPaper/actions/runs/53101207915
- **Live Docker Compose URLs (Local Lab Stack):**
  - Application (NGINX Load Balancer): `http://127.0.0.1:8088/` (default `${EDGE_PORT:-8080}`)
  - Grafana Dashboard (`Palimpsest | Network`): `http://127.0.0.1:3100/` (`admin` + `GRAFANA_PASSWORD` from local `.env`)
  - Prometheus Metrics: `http://127.0.0.1:9090/`

## 7. Clean Launch Commands

```powershell
npm ci
npm run check
npm run build
npm test
npm run evaluate

# Distributed Docker Compose stack
node scripts/setup.cjs
docker build -t palimpsest:local .
docker compose up --no-build -d --wait
```
