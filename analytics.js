/* ============================================================
   analytics.js — Rule-Based Business Insights & Analytics Helpers
   Generates insights from segmentation results without AI.
   ============================================================ */

'use strict';

const Analytics = (() => {

  /* ── Helpers ──────────────────────────────────────────────── */
  const pct    = (part, total) => total > 0 ? ((part / total) * 100).toFixed(1) : '0.0';
  const sumRev = arr           => arr.reduce((s, c) => s + c.monetary, 0);
  const avgRev = arr           => arr.length ? (sumRev(arr) / arr.length) : 0;
  const avgFreq = arr          => arr.length ? (arr.reduce((s,c) => s + c.frequency, 0) / arr.length) : 0;

  /* ── Top-N customers by monetary value ───────────────────── */
  function getTopCustomers(rfmData, n = 10) {
    return [...rfmData].sort((a, b) => b.monetary - a.monetary).slice(0, n);
  }

  /* ── Distribution of rounded RFM averages (buckets 1–5) ─── */
  function getRFMDistribution(rfmData) {
    const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    rfmData.forEach(c => {
      const score = Math.round(c.rfmAvg);
      if (score >= 1 && score <= 5) dist[score]++;
    });
    return dist;
  }

  /* ── Customer profile per segment ────────────────────────── */
  function getSegmentProfiles(segResult) {
    const { vip, loyal, potential, at_risk, lost, SEGMENTS } = segResult;
    const newC = segResult.new;
    const all  = segResult.all;
    const totalRev = sumRev(all) || 1;

    return [
      { meta: SEGMENTS.VIP,       group: vip       },
      { meta: SEGMENTS.LOYAL,     group: loyal      },
      { meta: SEGMENTS.POTENTIAL, group: potential  },
      { meta: SEGMENTS.NEW,       group: newC       },
      { meta: SEGMENTS.AT_RISK,   group: at_risk    },
      { meta: SEGMENTS.LOST,      group: lost       },
    ].map(({ meta, group }) => ({
      meta,
      count:      group.length,
      avgSpend:   avgRev(group),
      avgFreq:    avgFreq(group),
      revContrib: +pct(sumRev(group), totalRev),
    }));
  }

  /* ── Rule-based narrative insights ───────────────────────── */
  function generateInsights(segResult) {
    const { vip, loyal, potential, at_risk, lost, all } = segResult;
    const newC     = segResult.new;
    const total    = all.length || 1;
    const totalRev = sumRev(all) || 1;

    const insights = [];

    /* VIP impact */
    const vipCustPct = pct(vip.length, total);
    const vipRevPct  = pct(sumRev(vip), totalRev);
    insights.push({
      type: 'vip', icon: '👑', title: 'VIP Customer Impact',
      priority: 1,
      message: `VIP customers represent ${vipCustPct}% of your base but contribute ${vipRevPct}% of total revenue. Prioritise retention, loyalty rewards, and exclusive access for this group.`,
    });

    /* At-risk exposure */
    const arPct    = pct(at_risk.length, total);
    const arRevPct = pct(sumRev(at_risk), totalRev);
    insights.push({
      type: 'at_risk', icon: '⚠️', title: 'At-Risk Revenue Exposure',
      priority: 2,
      message: `At-Risk customers represent ${arPct}% of your base and ${arRevPct}% of revenue. Launch immediate re-engagement campaigns before these customers churn permanently.`,
    });

    /* Growth opportunity */
    const potPct    = pct(potential.length, total);
    const potRevPct = pct(sumRev(potential), totalRev);
    insights.push({
      type: 'potential', icon: '🚀', title: 'Growth Opportunity',
      priority: 3,
      message: `${potPct}% of customers are Potential Loyalists contributing ${potRevPct}% of revenue. Targeted promotions can accelerate their transition to Loyal status.`,
    });

    /* Win-back potential */
    const lostPct    = pct(lost.length, total);
    const lostRevPct = pct(sumRev(lost), totalRev);
    insights.push({
      type: 'lost', icon: '💔', title: 'Win-Back Potential',
      priority: 4,
      message: `${lostPct}% of customers are classified as Lost. They previously contributed ${lostRevPct}% of revenue — a structured win-back campaign with a compelling offer can reactivate a portion of this segment.`,
    });

    /* Loyal foundation */
    const loyalPct    = pct(loyal.length, total);
    const loyalRevPct = pct(sumRev(loyal), totalRev);
    insights.push({
      type: 'loyal', icon: '⭐', title: 'Loyal Customer Foundation',
      priority: 5,
      message: `Loyal customers (${loyalPct}% of base) contribute ${loyalRevPct}% of revenue. Maintaining their experience quality and providing early access to new features drives sustainable long-term value.`,
    });

    /* New customer pipeline */
    const newPct = pct(newC.length, total);
    insights.push({
      type: 'new', icon: '🌱', title: 'New Customer Pipeline',
      priority: 6,
      message: `${newPct}% are New Customers who made their first purchase recently. Onboarding campaigns in the first 30 days significantly increase the probability of a second purchase and long-term retention.`,
    });

    /* Revenue concentration warning */
    const topSegRev  = sumRev(vip) + sumRev(loyal);
    const topSegPct  = pct(topSegRev, totalRev);
    const topSegCust = pct(vip.length + loyal.length, total);
    insights.push({
      type: 'concentration', icon: '📊', title: 'Revenue Concentration',
      priority: 7,
      message: `VIP and Loyal customers combined (${topSegCust}% of base) generate ${topSegPct}% of revenue. Diversifying the high-value customer base reduces concentration risk and improves resilience.`,
    });

    return insights.sort((a, b) => a.priority - b.priority);
  }

  return { generateInsights, getTopCustomers, getRFMDistribution, getSegmentProfiles };
})();
