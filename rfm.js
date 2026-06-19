/* ============================================================
   rfm.js — RFM Calculation Engine
   Calculates Recency, Frequency, Monetary metrics and assigns
   quintile-based scores 1–5 for each dimension.
   ============================================================ */

'use strict';

const RFM = (() => {

  /* Assign quintile scores to an array of numeric values.
     higherIsBetter=true  → larger value → score 5
     higherIsBetter=false → smaller value → score 5 (used for recency) */
  function scoreQuintile(values, higherIsBetter) {
    const n = values.length;
    if (n === 0) return [];

    const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const scores  = new Array(n);

    indexed.forEach(({ i }, rank) => {
      const raw    = Math.min(5, Math.ceil(((rank + 1) / n) * 5));
      scores[i]    = higherIsBetter ? raw : (6 - raw);
    });

    return scores;
  }

  /* Main entry point.
     customers: aggregated map of { id → { id, name, orders, revenue, lastDate, firstDate } }
     Returns array of enriched customer objects with full RFM data. */
  function calculate(customers) {
    const list = Object.values(customers);
    if (!list.length) return [];

    const now = new Date();

    const R = list.map(c => Math.ceil((now - c.lastDate) / 86400000));
    const F = list.map(c => c.orders);
    const M = list.map(c => c.revenue);

    const rScores = scoreQuintile(R, false);  // lower days since purchase = higher score
    const fScores = scoreQuintile(F, true);
    const mScores = scoreQuintile(M, true);

    return list.map((c, i) => ({
      ...c,
      recency:   R[i],
      frequency: F[i],
      monetary:  M[i],
      rScore:    rScores[i],
      fScore:    fScores[i],
      mScore:    mScores[i],
      rfmCode:   `${rScores[i]}${fScores[i]}${mScores[i]}`,
      rfmAvg:    +((rScores[i] + fScores[i] + mScores[i]) / 3).toFixed(2),
    }));
  }

  return { calculate, scoreQuintile };
})();
