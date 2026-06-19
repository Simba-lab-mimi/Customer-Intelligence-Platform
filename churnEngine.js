/* ============================================================
   churnEngine.js — Churn Prediction Orchestration
   Drives the full prediction pipeline: feature extraction →
   scoring → classification → population statistics.
   ============================================================ */

'use strict';

/* ── Shared revenue helper (global — used by churnMLBridge too) ──
   Always computed from inputs. No static caps baked in — winsorization
   is handled upstream by the ML pipeline or the bridge layer.          */
function computeRevenueAtRisk(clv, prob) {
  const safeCLV  = Math.max(+clv  || 0, 0);
  const safeProb = Math.min(Math.max(+prob || 0, 0), 1);
  return safeCLV * safeProb;
}

const ChurnEngine = (() => {

  /* ── Risk Category Definitions ──────────────────────────────
     Score thresholds map to 5 customer risk tiers.            */
  const RISK_CATEGORIES = {
    loyal:    { key: 'loyal',    label: 'Loyal',         scoreMin: 0,  scoreMax: 20,  colorHex: '#22c55e', icon: '✅' },
    stable:   { key: 'stable',   label: 'Stable',        scoreMin: 21, scoreMax: 40,  colorHex: '#3b82f6', icon: '🔵' },
    at_risk:  { key: 'at_risk',  label: 'At Risk',       scoreMin: 41, scoreMax: 60,  colorHex: '#eab308', icon: '⚠️' },
    high:     { key: 'high',     label: 'High Risk',     scoreMin: 61, scoreMax: 80,  colorHex: '#f97316', icon: '🔴' },
    critical: { key: 'critical', label: 'Critical Risk', scoreMin: 81, scoreMax: 100, colorHex: '#ef4444', icon: '🚨' },
  };

  /* Risk band labels for score 0–100 display */
  const SCORE_BANDS = [
    { label: 'Low Risk',      min: 0,  max: 25,  color: '#22c55e' },
    { label: 'Medium Risk',   min: 26, max: 50,  color: '#eab308' },
    { label: 'High Risk',     min: 51, max: 75,  color: '#f97316' },
    { label: 'Critical Risk', min: 76, max: 100, color: '#ef4444' },
  ];

  function categorise(score) {
    if (score <= 20) return RISK_CATEGORIES.loyal;
    if (score <= 40) return RISK_CATEGORIES.stable;
    if (score <= 60) return RISK_CATEGORIES.at_risk;
    if (score <= 80) return RISK_CATEGORIES.high;
    return RISK_CATEGORIES.critical;
  }

  /* ── Shared statistics builder ───────────────────────────── */
  function buildStats(scored, revenueAtRisk = 0) {
    const byCategory = {
      loyal:    scored.filter(c => c.riskCategory.key === 'loyal'),
      stable:   scored.filter(c => c.riskCategory.key === 'stable'),
      at_risk:  scored.filter(c => c.riskCategory.key === 'at_risk'),
      high:     scored.filter(c => c.riskCategory.key === 'high'),
      critical: scored.filter(c => c.riskCategory.key === 'critical'),
    };
    const endangered = [...byCategory.at_risk, ...byCategory.high, ...byCategory.critical];

    const byCluster = {};
    scored.forEach(c => {
      const cid = c.clusterId;
      if (cid === null || cid === undefined) return;
      if (!byCluster[cid]) byCluster[cid] = { sum: 0, n: 0, members: [] };
      byCluster[cid].sum += c.churnScore;
      byCluster[cid].n++;
      byCluster[cid].members.push(c);
    });

    const byCLVTier = { high: { sum: 0, n: 0 }, medium: { sum: 0, n: 0 }, low: { sum: 0, n: 0 } };
    scored.forEach(c => {
      const tier = c.valueCategory || 'medium';
      if (byCLVTier[tier]) { byCLVTier[tier].sum += c.churnScore; byCLVTier[tier].n++; }
    });

    return {
      total:        scored.length,
      atRisk:       endangered.length,
      highRisk:     byCategory.high.length + byCategory.critical.length,
      criticalRisk: byCategory.critical.length,
      revenueAtRisk,
      byCategory,
      byCluster,
      byCLVTier,
      avgScore:     Math.round(scored.reduce((s, c) => s + c.churnScore, 0) / (scored.length || 1)),
    };
  }

  /* ── Path A: Rule-Based Scoring ───────────────────────────
     clvResult  : output of CLV.calculate()  (may be null)
     mlLookup   : optional { [customerID]: ML prediction }
                  When a customer ID matches, the ML probability
                  overrides the rule-based score.               */
  function calculate(clvResult, mlLookup = {}) {
    if (!clvResult?.customers?.length) return null;

    const customers    = clvResult.customers;
    const ctx          = ChurnScoring.buildContext(customers);
    let   mlScoredCount = 0;

    const scored = customers.map(customer => {
      let churnScore, breakdown, mlScored = false;

      const mlHit = mlLookup[customer.id];
      if (mlHit) {
        /* ── ML prediction takes precedence ── */
        churnScore = Math.round(mlHit.churn_probability * 100);
        breakdown  = { source: 'ml', probability: mlHit.churn_probability, riskTier: mlHit.riskTier };
        mlScored   = true;
        mlScoredCount++;
      } else {
        /* ── Rule-based fallback ── */
        const features = ChurnScoring.extractFeatures(customer, ctx);
        const result   = ChurnScoring.scoreCustomer(features);
        churnScore     = result.score;
        breakdown      = result.breakdown;
      }

      const category    = categorise(churnScore);
      const action      = RetentionStrategy.getAction(category.key, customer);
      const actionShort = RetentionStrategy.getActionShort(category.key);

      return { ...customer, churnScore, breakdown, riskCategory: category, action, actionShort, mlScored };
    });

    const sorted       = [...scored].sort((a, b) => b.churnScore - a.churnScore);
    const revenueAtRisk = scored
      .filter(c => ['at_risk','high','critical'].includes(c.riskCategory.key))
      .reduce((s, c) => s + (c.predictedCLV || 0), 0);

    return {
      customers: scored,
      sorted,
      summary:   buildStats(scored, revenueAtRisk),
      model: {
        name:          mlScoredCount > 0 ? 'ML-Augmented (Rule-Based + RF)' : 'Rule-Based v1',
        version:       'churnScoring.js:scoreCustomer',
        mlPowered:     mlScoredCount > 0,
        mlScoredCount,
      },
      RISK_CATEGORIES,
      SCORE_BANDS,
    };
  }

  /* ── Path B: Pure ML Scoring ──────────────────────────────
     mlPredictions : ChurnMLBridge.getChurnPredictions()
     RAR is always recomputed from CLV and probability — never
     read from static CSV fields.                              */
  function calculateFromML(mlPredictions) {
    if (!mlPredictions?.length) return null;

    const scored = mlPredictions.map(p => {
      const prob        = +p.churn_probability || 0;
      const churnScore  = Math.round(prob * 100);
      const category    = categorise(churnScore);
      const action      = RetentionStrategy.getAction(category.key, { recency: 0, frequency: 0 });
      const actionShort = RetentionStrategy.getActionShort(category.key);

      /* CLV: prefer winsorized (adjusted) value; fall back to original cap */
      const predictedCLV = +(p.adjusted_clv ?? p.estimated_clv) || 0;

      /* Always recompute RAR from CLV × probability — never use static fields */
      const effectiveProb = +(p.calibrated_probability ?? prob);
      const revenueAtRiskPerCustomer = computeRevenueAtRisk(predictedCLV, effectiveProb);

      return {
        id:               p.customerID,
        name:             p.customerID,
        churnScore,
        churnProbability: prob,
        predictedChurn:   +p.predicted_churn || 0,
        breakdown:        { source: 'ml', probability: prob, riskTier: p.riskTier },
        riskCategory:     category,
        action,
        actionShort,
        mlScored:         true,
        predictedCLV,
        revenueAtRiskPerCustomer,
        monetary:         0,
        frequency:        0,
        recency:          0,
        valueCategory:    prob > 0.7 ? 'low' : prob >= 0.4 ? 'medium' : 'high',
        segment:          { key: 'ml', label: 'ML Customer', short: 'ML',
                            icon: '◉', colorHex: '#6366f1' },
        clusterId:        null,
      };
    });

    const sorted = [...scored].sort((a, b) => b.churnScore - a.churnScore);

    /* Revenue at Risk = Σ(CLV × churn_probability) — probability-weighted,
       clamped. This is the correct expected-loss formula.                   */
    const revenueAtRisk = scored.reduce(
      (s, c) => s + c.revenueAtRiskPerCustomer, 0
    );

    /* ── Debug: sample first record + total so RAR can be verified ── */
    if (scored.length) {
      const s0 = scored[0];
      console.log('[calculateFromML] Sample record — clv:', s0.predictedCLV,
        '| churn_probability:', s0.churnProbability,
        '| computed RAR:', s0.revenueAtRiskPerCustomer);
    }
    console.log('REVENUE AT RISK:', revenueAtRisk);

    return {
      customers: scored,
      sorted,
      summary:   buildStats(scored, revenueAtRisk),
      model: {
        name:          'Random Forest (ML Pipeline)',
        version:       'scripts/run_pipeline.py · scikit-learn 1.6',
        mlPowered:     true,
        mlScoredCount: scored.length,
      },
      RISK_CATEGORIES,
      SCORE_BANDS,
    };
  }

  return { calculate, calculateFromML, RISK_CATEGORIES, SCORE_BANDS };
})();
