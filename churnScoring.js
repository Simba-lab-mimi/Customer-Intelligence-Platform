/* ============================================================
   churnScoring.js — Churn Score Calculation Engine
   Explainable rule-based scoring designed for future ML swap.

   Architecture:
     extractFeatures()  — stable feature layer (model-agnostic)
     buildContext()     — population-level percentile lookup
     scoreCustomer()    — PLUGGABLE MODEL (swap for LogReg / RF / XGB)

   Score range: 0 (no risk) → 100 (certain churn)

   Factor weights (v1 rule-based):
     Recency          40 pts  — strongest single churn signal
     Frequency        25 pts  — low buyers disengage faster
     Monetary rank    20 pts  — low spenders churn more readily
     RFM composite    15 pts  — overall engagement proxy
     ─────────────────────────
     Total           100 pts
   ============================================================ */

'use strict';

const ChurnScoring = (() => {

  /* ── Population Context ─────────────────────────────────────
     Pre-computes percentile breakpoints from the full customer
     population so individual scores are relative to peers.
     Called once per dataset by ChurnEngine.                    */
  function buildContext(customers) {
    const monetaryValues = [...customers].map(c => c.monetary).sort((a, b) => a - b);
    const n = monetaryValues.length || 1;

    return {
      /* Returns the percentile rank (0–100) of a monetary value */
      monetaryPercentile(val) {
        const pos = monetaryValues.findIndex(v => v >= val);
        return pos < 0 ? 100 : Math.round((pos / n) * 100);
      },
    };
  }

  /* ── Feature Extraction ─────────────────────────────────────
     Converts a customer record into a normalised feature vector.
     Stable: changing the model does NOT require changing this.  */
  function extractFeatures(customer, ctx) {
    return {
      recencyDays:      customer.recency,
      frequency:        customer.frequency,
      monetaryPctile:   ctx.monetaryPercentile(customer.monetary),
      rfmAvg:           customer.rfmAvg ?? 3,
      segKey:           customer.segment?.key ?? 'potential',
      predictedCLV:     customer.predictedCLV ?? 0,
      valueCategory:    customer.valueCategory ?? 'medium',
    };
  }

  /* ── Score Factors (explainable sub-components) ─────────────
     Each factor is exposed so the UI can display a breakdown.   */
  function recencyScore(days) {
    if (days > 300) return 40;
    if (days > 210) return 34;
    if (days > 150) return 28;
    if (days > 90)  return 20;
    if (days > 60)  return 12;
    if (days > 30)  return 5;
    return 0;
  }

  function frequencyScore(freq) {
    if (freq === 1)  return 25;
    if (freq <= 3)   return 17;
    if (freq <= 6)   return 9;
    if (freq <= 10)  return 3;
    return 0;
  }

  function monetaryScore(percentile) {
    if (percentile < 20)  return 20;
    if (percentile < 40)  return 13;
    if (percentile < 60)  return 7;
    if (percentile < 80)  return 2;
    return 0;
  }

  function rfmScore(rfmAvg) {
    if (rfmAvg < 1.5)  return 15;
    if (rfmAvg < 2.5)  return 10;
    if (rfmAvg < 3.2)  return 5;
    if (rfmAvg < 4.0)  return 2;
    return 0;
  }

  /* ── Pluggable Model v1: Rule-Based Scorer ──────────────────
     FUTURE REPLACEMENT POINT — this is the only function that
     changes when upgrading to a machine-learning model.

     Contract: (features, ctx) → { score: 0-100, breakdown: {} }
     The breakdown object supports explainability UI.            */
  function scoreCustomer(features) {
    const r = recencyScore(features.recencyDays);
    const f = frequencyScore(features.frequency);
    const m = monetaryScore(features.monetaryPctile);
    const s = rfmScore(features.rfmAvg);

    const total = Math.min(100, Math.max(0, r + f + m + s));

    return {
      score: total,
      breakdown: {
        recency:   { label: 'Inactivity',    pts: r, max: 40,
                     detail: `${features.recencyDays} days since last purchase` },
        frequency: { label: 'Low Frequency', pts: f, max: 25,
                     detail: `${features.frequency} total order${features.frequency === 1 ? '' : 's'}` },
        monetary:  { label: 'Spend Rank',    pts: m, max: 20,
                     detail: `${features.monetaryPctile}th percentile spend` },
        rfm:       { label: 'RFM Composite', pts: s, max: 15,
                     detail: `RFM average score ${features.rfmAvg.toFixed(2)}` },
      },
      modelVersion: 'v1-rule-based',
    };
  }

  return { buildContext, extractFeatures, scoreCustomer };
})();
