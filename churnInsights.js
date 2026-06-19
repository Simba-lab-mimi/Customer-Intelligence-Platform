/* ============================================================
   churnInsights.js — Churn Prediction Business Insights
   Generates narrative insights from churn analysis results.
   ============================================================ */

'use strict';

const ChurnInsights = (() => {

  function pct(part, total) {
    return total > 0 ? ((part / total) * 100).toFixed(1) : '0.0';
  }

  /* Main entry point.
     churnResult  : ChurnEngine.calculate() output
     clusterLabels: ClusterInsights.assignLabels() output (may be null)
     Returns      : insight[] — array of { icon, type, title, message } */
  function generate(churnResult, clusterLabels) {
    if (!churnResult) return [];

    const { customers, sorted, summary } = churnResult;
    const total    = summary.total || 1;
    const totalCLV = customers.reduce((s, c) => s + (c.predictedCLV || 0), 0) || 1;
    const insights = [];

    /* ── High-risk concentration ── */
    const highRiskPct = pct(summary.highRisk, total);
    insights.push({
      icon: '🔴', type: 'highrisk',
      title: 'High-Risk Customer Concentration',
      message: `${highRiskPct}% of customers (${summary.highRisk}) are classified as High Risk or Critical Risk. Unaddressed, these customers represent the largest near-term churn threat to revenue.`,
    });

    /* ── Revenue at risk ── */
    const revAtRiskPct = pct(summary.revenueAtRisk, totalCLV);
    insights.push({
      icon: '💸', type: 'revenue',
      title: 'Predicted Lifetime Value at Risk',
      message: `At-Risk, High-Risk, and Critical-Risk customers collectively represent $${Math.round(summary.revenueAtRisk).toLocaleString()} (${revAtRiskPct}%) of total predicted lifetime value. Retention investment targeting these segments has measurable ROI.`,
    });

    /* ── Critical risk urgency ── */
    if (summary.criticalRisk > 0) {
      const critCLV = summary.byCategory.critical.reduce((s, c) => s + (c.predictedCLV || 0), 0);
      insights.push({
        icon: '🚨', type: 'critical',
        title: 'Critical-Risk Customers Require Immediate Action',
        message: `${summary.criticalRisk} customer${summary.criticalRisk > 1 ? 's are' : ' is'} at Critical Risk, representing $${Math.round(critCLV).toLocaleString()} in threatened lifetime value. Immediate personal outreach is recommended — every day of inaction increases churn probability.`,
      });
    }

    /* ── Cluster with worst churn ── */
    if (clusterLabels && Object.keys(summary.byCluster).length) {
      let worstId = null, worstAvg = -Infinity;
      Object.entries(summary.byCluster).forEach(([id, { sum, n }]) => {
        const avg = sum / n;
        if (avg > worstAvg) { worstAvg = avg; worstId = +id; }
      });
      if (worstId !== null && clusterLabels[worstId]) {
        const arch = clusterLabels[worstId];
        const worstCount = summary.byCluster[worstId].n;
        insights.push({
          icon: '⬡', type: 'cluster',
          title: 'Highest-Risk K-Means Cluster',
          message: `Cluster ${worstId} (${arch.icon} ${arch.label}) has the highest average churn score (${Math.round(worstAvg)}/100) with ${worstCount} customers. This cluster should be the primary focus of retention campaigns.`,
        });
      }
    }

    /* ── Inactivity threshold insight ── */
    const inactive120 = customers.filter(c => c.recency > 120);
    if (inactive120.length > 0) {
      const avgScore120 = Math.round(
        inactive120.reduce((s, c) => s + c.churnScore, 0) / inactive120.length
      );
      const rest = customers.filter(c => c.recency <= 120);
      const avgScoreRest = rest.length
        ? Math.round(rest.reduce((s, c) => s + c.churnScore, 0) / rest.length)
        : 0;
      insights.push({
        icon: '📅', type: 'recency',
        title: 'Inactivity Drives Churn Risk',
        message: `Customers inactive for more than 120 days average a churn score of ${avgScore120}/100, compared to ${avgScoreRest}/100 for active customers — a ${avgScore120 - avgScoreRest}-point gap. Recency is the single strongest predictor of churn in this dataset.`,
      });
    }

    /* ── Low-value CLV tier churn exposure ── */
    const { high: hTier, medium: mTier, low: lTier } = summary.byCLVTier;
    if (lTier.n > 0 && hTier.n > 0) {
      const lowAvg  = Math.round(lTier.sum / lTier.n);
      const highAvg = Math.round(hTier.sum / hTier.n);
      insights.push({
        icon: '📊', type: 'clvseg',
        title: 'CLV Tier vs Churn Risk',
        message: `Low-value customers average a churn score of ${lowAvg}/100 vs ${highAvg}/100 for high-value customers. High-value customers at risk are disproportionately costly — even a single saved customer in this tier can offset an entire campaign spend.`,
      });
    }

    /* ── At-risk customers with high frequency ── */
    const hiddenAtRisk = customers.filter(c =>
      (c.riskCategory.key === 'at_risk' || c.riskCategory.key === 'high' || c.riskCategory.key === 'critical') &&
      c.frequency >= 5
    );
    if (hiddenAtRisk.length > 0) {
      insights.push({
        icon: '🔍', type: 'hidden',
        title: 'Previously Loyal Customers Now at Risk',
        message: `${hiddenAtRisk.length} customer${hiddenAtRisk.length > 1 ? 's have' : ' has'} placed 5 or more orders but now ${hiddenAtRisk.length > 1 ? 'show' : 'shows'} elevated churn signals. These lapsed loyalists respond best to win-back campaigns that reference their purchase history.`,
      });
    }

    return insights;
  }

  return { generate };
})();
