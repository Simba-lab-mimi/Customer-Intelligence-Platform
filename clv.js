/* ============================================================
   clv.js — Customer Lifetime Value Engine
   Rule-based CLV prediction designed for future ML replacement.

   Architecture for scalability:
     extractFeatures()      — stable feature layer (unchanged across models)
     estimateLifespanYears()— PLUGGABLE MODEL: swap for LinearRegression,
                              RandomForest, or XGBoost in future versions
     calculate()            — orchestration (unchanged across models)
     generateInsights()     — business narratives

   CLV Formula:
     Predicted CLV = AOV × Purchase Frequency per Year × Lifespan
   ============================================================ */

'use strict';

const CLV = (() => {

  /* ── Feature Extraction ──────────────────────────────────
     Stable regardless of which model computes the lifespan.
     Input: enriched customer object (rfmData + segment)
     Output: model-ready feature set                          */
  function extractFeatures(customer) {
    const now        = new Date();
    const firstDate  = customer.firstDate instanceof Date ? customer.firstDate : new Date(customer.firstDate);
    const lastDate   = customer.lastDate  instanceof Date ? customer.lastDate  : new Date(customer.lastDate);

    /* Customer age: days from first purchase to today */
    const ageDays    = Math.max(1, Math.ceil((now - firstDate) / 86400000));
    const ageYears   = Math.max(0.25, ageDays / 365); // floor at 3 months

    /* Tenure: days from first to last purchase */
    const tenureDays = Math.max(0, Math.ceil((lastDate - firstDate) / 86400000));

    /* Average order value */
    const aov        = customer.monetary / Math.max(1, customer.frequency);

    /* Purchase rate: orders per year based on full customer age */
    const purchaseRatePerYear = customer.frequency / ageYears;

    return {
      ageDays,
      ageYears,
      tenureDays,
      aov,
      purchaseRatePerYear,
      recency:   customer.recency,
      frequency: customer.frequency,
      monetary:  customer.monetary,
      rfmAvg:    customer.rfmAvg || 3,
      segKey:    customer.segment?.key || 'potential',
    };
  }

  /* ── Pluggable Model: Rule-Based Lifespan Estimator ─────
     FUTURE REPLACEMENT POINT — this function is the only
     part that changes when upgrading to an ML model.

     Contract: (features) → estimated lifespan in years (float)

     v1 — Business-rule approach:
       Base lifespan by RFM segment, scaled by RFM average score.
       Higher RFM score = stronger engagement = longer projected life. */
  function estimateLifespanYears(features) {
    const baseLifespan = {
      vip:       5.5,
      loyal:     4.0,
      potential: 2.5,
      new:       1.5,
      at_risk:   1.0,
      lost:      0.4,
    };

    const base = baseLifespan[features.segKey] ?? 2.0;

    /* Scale by RFM engagement (rfmAvg ranges 1–5, maps to 0.7–1.3 multiplier) */
    const engagementMultiplier = 0.7 + (features.rfmAvg / 5) * 0.6;

    return Math.max(0.25, base * engagementMultiplier);
  }

  /* ── Value Category Thresholds ───────────────────────────
     Percentile-based: top third = High, middle = Medium, bottom = Low.
     Returns a classifier function. */
  function buildCategoriser(clvValues) {
    const sorted = [...clvValues].sort((a, b) => a - b);
    const p33    = sorted[Math.floor(sorted.length * 0.33)];
    const p67    = sorted[Math.floor(sorted.length * 0.67)];
    return clv => (clv >= p67 ? 'high' : clv >= p33 ? 'medium' : 'low');
  }

  /* ── Main Entry Point ────────────────────────────────────
     allWithSegments : output of Segmentation.classify().allWithSegments
     clusterResult   : Clustering.run() result (may be null)
     clusterLabels   : ClusterInsights.assignLabels() result (may be null)

     Returns:
       { customers[], summary{}, model{} }
     Returns null when no data.                              */
  function calculate(allWithSegments, clusterResult, clusterLabels) {
    if (!allWithSegments?.length) return null;

    /* Build cluster lookup: customerId → clusterId */
    const clusterMap = {};
    if (clusterResult?.customers) {
      clusterResult.customers.forEach(c => { clusterMap[c.id] = c.clusterId; });
    }

    /* Per-customer CLV calculation */
    const withCLV = allWithSegments.map(customer => {
      const features  = extractFeatures(customer);
      const lifespan  = estimateLifespanYears(features);
      const predicted = Math.round(features.aov * features.purchaseRatePerYear * lifespan * 100) / 100;

      return {
        ...customer,
        features,
        lifespan,
        predictedCLV: predicted,
        clusterId:    clusterMap[customer.id] ?? null,
      };
    });

    /* Categorise by percentile */
    const categorise = buildCategoriser(withCLV.map(c => c.predictedCLV));
    withCLV.forEach(c => { c.valueCategory = categorise(c.predictedCLV); });

    /* Summary */
    const sorted     = [...withCLV].sort((a, b) => b.predictedCLV - a.predictedCLV);
    const totalCLV   = withCLV.reduce((s, c) => s + c.predictedCLV, 0);
    const avgCLV     = totalCLV / (withCLV.length || 1);
    const high       = withCLV.filter(c => c.valueCategory === 'high');
    const medium     = withCLV.filter(c => c.valueCategory === 'medium');
    const low        = withCLV.filter(c => c.valueCategory === 'low');
    const topCustomer = sorted[0] || null;

    return {
      customers: withCLV,
      sorted,
      summary: { totalCLV, avgCLV, topCustomer, high, medium, low },
      /* Model metadata — surfaced in UI for transparency */
      model: { name: 'Rule-Based v1', formula: 'AOV × Frequency/Year × Lifespan' },
    };
  }

  /* ── Business Insights Generator ────────────────────────
     Produces actionable narrative insights from CLV data.   */
  function generateInsights(clvResult, clusterLabels) {
    if (!clvResult) return [];

    const { customers, summary } = clvResult;
    const total    = customers.length || 1;
    const totalCLV = summary.totalCLV || 1;
    const insights = [];

    /* Value concentration: top 10% */
    const top10n       = Math.max(1, Math.ceil(total * 0.1));
    const top10        = clvResult.sorted.slice(0, top10n);
    const top10CLV     = top10.reduce((s, c) => s + c.predictedCLV, 0);
    const top10Pct     = ((top10CLV / totalCLV) * 100).toFixed(1);
    const top10CustPct = ((top10n / total) * 100).toFixed(0);
    insights.push({
      icon: '💎', type: 'concentration',
      title: 'Lifetime Value Concentration',
      message: `Top ${top10CustPct}% of customers (${top10n}) generate ${top10Pct}% of total predicted lifetime value ($${Math.round(top10CLV).toLocaleString()}). Retention investment here yields the highest return.`,
    });

    /* High-value segment impact */
    const highPct    = ((summary.high.length / total) * 100).toFixed(1);
    const highCLVSum = summary.high.reduce((s, c) => s + c.predictedCLV, 0);
    const highCLVPct = ((highCLVSum / totalCLV) * 100).toFixed(1);
    insights.push({
      icon: '🏆', type: 'highvalue',
      title: 'High-Value Customer Impact',
      message: `High-value customers (${highPct}% of base) account for ${highCLVPct}% of total predicted lifetime value. Loyalty programmes, exclusive perks, and dedicated support are justified for this group.`,
    });

    /* Best K-Means cluster by average CLV */
    if (clusterLabels) {
      const byCluster = {};
      customers.forEach(c => {
        if (c.clusterId === null || c.clusterId === undefined) return;
        if (!byCluster[c.clusterId]) byCluster[c.clusterId] = { sum: 0, n: 0 };
        byCluster[c.clusterId].sum += c.predictedCLV;
        byCluster[c.clusterId].n++;
      });

      let bestId = null, bestAvg = -Infinity;
      Object.entries(byCluster).forEach(([id, { sum, n }]) => {
        const avg = sum / n;
        if (avg > bestAvg) { bestAvg = avg; bestId = +id; }
      });

      if (bestId !== null && clusterLabels[bestId]) {
        const arch = clusterLabels[bestId];
        insights.push({
          icon: '⬡', type: 'cluster',
          title: 'Highest-Value Cluster',
          message: `Cluster ${bestId} (${arch.icon} ${arch.label}) has the highest average predicted CLV of $${Math.round(bestAvg).toLocaleString()}. Grow this cluster through targeted acquisition and cross-sell campaigns.`,
        });
      }
    }

    /* At-risk high-value alert */
    const atRiskHigh = customers.filter(c => c.segment?.key === 'at_risk' && c.valueCategory === 'high');
    if (atRiskHigh.length > 0) {
      const arValue = atRiskHigh.reduce((s, c) => s + c.predictedCLV, 0);
      insights.push({
        icon: '⚠️', type: 'risk',
        title: 'At-Risk High-Value Alert',
        message: `${atRiskHigh.length} high-value customer${atRiskHigh.length > 1 ? 's are' : ' is'} at risk of churning, representing $${Math.round(arValue).toLocaleString()} in at-risk lifetime value. Launch an immediate personalised win-back campaign.`,
      });
    }

    /* Growth pipeline from medium-value new/potential */
    const upliftPool = customers.filter(c =>
      c.valueCategory === 'medium' &&
      (c.segment?.key === 'potential' || c.segment?.key === 'new')
    );
    const upliftCLV  = upliftPool.reduce((s, c) => s + c.predictedCLV, 0);
    insights.push({
      icon: '🚀', type: 'growth',
      title: 'CLV Uplift Opportunity',
      message: `${upliftPool.length} medium-value customers in the Potential and New segments hold $${Math.round(upliftCLV).toLocaleString()} in combined predicted CLV. Nurture campaigns targeting these customers can accelerate their move into the high-value tier.`,
    });

    /* Low-value base observation */
    const lowPct = ((summary.low.length / total) * 100).toFixed(1);
    insights.push({
      icon: '📊', type: 'base',
      title: 'Low-Value Segment Strategy',
      message: `Low-value customers represent ${lowPct}% of your base. Consider low-cost, automated engagement (email campaigns, self-serve content) to improve their CLV without disproportionate resource spend.`,
    });

    return insights;
  }

  return { calculate, extractFeatures, generateInsights };
})();
