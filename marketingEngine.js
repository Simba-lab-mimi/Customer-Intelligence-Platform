/* ============================================================
   marketingEngine.js — Marketing Recommendation Engine
   Generates personalised marketing recommendations by combining
   Segment + K-Means Cluster + CLV tier + Churn Risk score.

   Future AI readiness: generatePrompt() produces structured
   context objects ready to pass to any LLM API for personalised
   message generation without changes to the recommendation layer.
   ============================================================ */

'use strict';

const MarketingEngine = (() => {

  /* ── Recommendation type catalogue ───────────────────────── */
  const REC_TYPES = {
    retention:    { key: 'retention',   label: 'Retention Campaign',      icon: '🛡️', colorHex: '#ef4444' },
    win_back:     { key: 'win_back',    label: 'Win-Back Campaign',        icon: '🔄', colorHex: '#f97316' },
    vip_rewards:  { key: 'vip_rewards', label: 'VIP Rewards',              icon: '👑', colorHex: '#eab308' },
    loyalty:      { key: 'loyalty',     label: 'Loyalty Program',          icon: '⭐', colorHex: '#3b82f6' },
    upsell:       { key: 'upsell',      label: 'Upsell Opportunity',       icon: '📈', colorHex: '#a855f7' },
    cross_sell:   { key: 'cross_sell',  label: 'Cross-Sell Opportunity',   icon: '🔀', colorHex: '#06b6d4' },
    nurture:      { key: 'nurture',     label: 'New Customer Nurturing',   icon: '🌱', colorHex: '#22c55e' },
  };

  /* ── Priority levels (0 = most urgent) ───────────────────── */
  const PRIORITIES = {
    critical: { key: 'critical', label: 'Critical', colorHex: '#ef4444', order: 0 },
    high:     { key: 'high',     label: 'High',     colorHex: '#f97316', order: 1 },
    medium:   { key: 'medium',   label: 'Medium',   colorHex: '#eab308', order: 2 },
    low:      { key: 'low',      label: 'Low',      colorHex: '#22c55e', order: 3 },
  };

  /* ── Decision engine ──────────────────────────────────────── */
  function decide(customer) {
    const seg   = customer.segment?.key  || 'new';
    const clv   = customer.valueCategory || 'low';
    const churn = customer.riskCategory?.key || 'stable';
    const rec   = customer.recency ?? 0;

    /* 1. Critical churn risk — highest urgency */
    if (churn === 'critical') {
      if (seg === 'lost' || rec > 150)
        return { recKey: 'win_back',   prioKey: clv === 'high' ? 'critical' : 'high' };
      return   { recKey: 'retention',  prioKey: clv === 'high' ? 'critical' : 'high' };
    }

    /* 2. High churn risk */
    if (churn === 'high') {
      if (seg === 'lost')
        return { recKey: 'win_back',  prioKey: 'high' };
      return   { recKey: 'retention', prioKey: clv === 'high' ? 'high' : 'medium' };
    }

    /* 3. At-risk churn */
    if (churn === 'at_risk') {
      return { recKey: 'retention', prioKey: clv === 'high' ? 'high' : 'medium' };
    }

    /* 4. Lost segment (but lower churn score — recently classified) */
    if (seg === 'lost') {
      return { recKey: 'win_back', prioKey: clv === 'high' ? 'high' : 'medium' };
    }

    /* 5. New customer — nurture first */
    if (seg === 'new') {
      return { recKey: 'nurture', prioKey: 'medium' };
    }

    /* 6. VIP — protect and celebrate */
    if (seg === 'vip') {
      return { recKey: 'vip_rewards', prioKey: churn === 'stable' ? 'medium' : 'low' };
    }

    /* 7. High-CLV stable/loyal → upsell premium tier */
    if (clv === 'high' && (churn === 'loyal' || churn === 'stable')) {
      return { recKey: 'upsell', prioKey: 'low' };
    }

    /* 8. Loyal segment → loyalty programme */
    if (seg === 'loyal') {
      return { recKey: 'loyalty', prioKey: clv === 'medium' ? 'medium' : 'low' };
    }

    /* 9. Potential loyalists → upsell or cross-sell */
    if (seg === 'potential') {
      return { recKey: clv === 'high' ? 'upsell' : 'cross_sell', prioKey: 'medium' };
    }

    /* 10. Default — cross-sell to keep them engaged */
    return { recKey: 'cross_sell', prioKey: 'low' };
  }

  /* ── Rationale builder ────────────────────────────────────── */
  function buildRationale(customer, recKey, prioKey) {
    const seg   = customer.segment?.label || 'Unknown';
    const clv   = customer.predictedCLV   || 0;
    const score = customer.churnScore     || 0;
    const rec   = customer.recency        || 0;

    const templates = {
      retention:   `${seg} customer with churn score ${score}/100 and $${Math.round(clv).toLocaleString()} predicted CLV — prioritise retention now.`,
      win_back:    `Lapsed ${seg.toLowerCase()} customer inactive for ${rec} days — win-back campaign to re-activate.`,
      vip_rewards: `VIP customer with $${Math.round(clv).toLocaleString()} predicted CLV — sustain loyalty with exclusive rewards.`,
      loyalty:     `Loyal customer with ${customer.frequency} purchases — deepen commitment through a structured loyalty programme.`,
      upsell:      `High-value ${seg.toLowerCase()} customer with stable purchase pattern — ideal candidate for premium upsell.`,
      cross_sell:  `Active ${seg.toLowerCase()} customer — introduce complementary products to broaden engagement.`,
      nurture:     `New customer with ${customer.frequency} purchase${customer.frequency !== 1 ? 's' : ''} — nurture journey to secure long-term retention.`,
    };

    return templates[recKey] || 'Targeted marketing action recommended based on customer behaviour.';
  }

  /* ── Revenue opportunity calculator ──────────────────────── */
  function revenueOpportunity(rec, customer) {
    const clv = customer.predictedCLV || 0;
    if (rec.recKey === 'upsell' || rec.recKey === 'cross_sell') return clv * 0.25;
    if (rec.recKey === 'retention' || rec.recKey === 'win_back')  return clv;
    if (rec.recKey === 'vip_rewards')                             return clv * 0.15;
    if (rec.recKey === 'loyalty')                                 return clv * 0.2;
    if (rec.recKey === 'nurture')                                 return clv * 0.5;
    return clv * 0.1;
  }

  /* ── Main entry point ─────────────────────────────────────── */
  function calculate(churnResult) {
    if (!churnResult) return null;

    const customers = churnResult.customers.map(c => {
      const { recKey, prioKey } = decide(c);
      const recType  = REC_TYPES[recKey];
      const priority = PRIORITIES[prioKey];
      const rationale = buildRationale(c, recKey, prioKey);
      const revOpp    = revenueOpportunity({ recKey }, c);

      return {
        ...c,
        recKey,
        prioKey,
        recType,
        priority,
        rationale,
        revOpp,
      };
    });

    /* Sort: priority order first, then churn score descending */
    const sorted = [...customers].sort((a, b) =>
      a.priority.order !== b.priority.order
        ? a.priority.order - b.priority.order
        : b.churnScore - a.churnScore
    );

    /* ── By-type aggregation ── */
    const byType = {};
    Object.keys(REC_TYPES).forEach(k => {
      byType[k] = { customers: [], totalRevOpp: 0 };
    });
    customers.forEach(c => {
      byType[c.recKey].customers.push(c);
      byType[c.recKey].totalRevOpp += c.revOpp;
    });

    /* ── By-priority aggregation ── */
    const byPriority = {};
    Object.keys(PRIORITIES).forEach(k => { byPriority[k] = []; });
    customers.forEach(c => byPriority[c.prioKey].push(c));

    /* ── Summary KPIs ── */
    const total         = customers.length;
    const retentionCount = (byType.retention?.customers.length ?? 0) + (byType.win_back?.customers.length ?? 0);
    const upsellCount   = (byType.upsell?.customers.length ?? 0) + (byType.cross_sell?.customers.length ?? 0);
    const vipCount      = byType.vip_rewards?.customers.length ?? 0;
    const criticalCount = byPriority.critical?.length ?? 0;
    const highCount     = byPriority.high?.length ?? 0;
    const totalRevOpp   = customers.reduce((s, c) => s + c.revOpp, 0);

    const summary = {
      total,
      retentionCount,
      upsellCount,
      vipCount,
      criticalCount,
      highCount,
      urgentCount: criticalCount + highCount,
      totalRevOpp,
    };

    return { customers, sorted, summary, byType, byPriority };
  }

  /* ── Business Insights ────────────────────────────────────── */
  function generateInsights(mktResult) {
    if (!mktResult) return [];
    const { customers, sorted, summary, byType, byPriority } = mktResult;
    const total    = summary.total || 1;
    const insights = [];

    /* ── Urgent action count ── */
    if (summary.urgentCount > 0) {
      const urgentRevOpp = [...(byPriority.critical || []), ...(byPriority.high || [])]
        .reduce((s, c) => s + (c.predictedCLV || 0), 0);
      insights.push({
        icon: '🚨', type: 'urgent',
        title: `${summary.urgentCount} Customer${summary.urgentCount > 1 ? 's' : ''} Need Immediate Action`,
        message: `${summary.urgentCount} customers (${((summary.urgentCount / total) * 100).toFixed(1)}%) are flagged as Critical or High priority, representing $${Math.round(urgentRevOpp).toLocaleString()} in predicted lifetime value. These should be contacted within 48 hours.`,
      });
    }

    /* ── Retention pipeline ── */
    const retCount = summary.retentionCount;
    if (retCount > 0) {
      const retRevOpp = (byType.retention?.totalRevOpp ?? 0) + (byType.win_back?.totalRevOpp ?? 0);
      insights.push({
        icon: '🛡️', type: 'retention',
        title: 'Retention Revenue Opportunity',
        message: `${retCount} customers require retention or win-back campaigns, protecting $${Math.round(retRevOpp).toLocaleString()} in at-risk lifetime value. A 30% save rate on these customers would recover $${Math.round(retRevOpp * 0.3).toLocaleString()} in predicted CLV.`,
      });
    }

    /* ── Upsell / cross-sell upside ── */
    const growthCount = summary.upsellCount;
    if (growthCount > 0) {
      const growthRevOpp = (byType.upsell?.totalRevOpp ?? 0) + (byType.cross_sell?.totalRevOpp ?? 0);
      insights.push({
        icon: '📈', type: 'growth',
        title: 'Growth Revenue Opportunity',
        message: `${growthCount} customers are candidates for upsell or cross-sell programmes with a combined revenue opportunity of $${Math.round(growthRevOpp).toLocaleString()}. These customers show stable purchase behaviour and are receptive to expanded product offerings.`,
      });
    }

    /* ── VIP concentration ── */
    if (summary.vipCount > 0) {
      const vipRevOpp = byType.vip_rewards?.totalRevOpp ?? 0;
      const vipPct    = ((summary.vipCount / total) * 100).toFixed(1);
      insights.push({
        icon: '👑', type: 'vip',
        title: 'VIP Segment Requires Exclusive Treatment',
        message: `${summary.vipCount} VIP customers (${vipPct}% of base) drive disproportionate value. VIP Rewards programmes cost approximately 5–10× less than acquiring equivalent-value new customers. Protecting this segment should be the highest-ROI marketing investment.`,
      });
    }

    /* ── New customer nurture ── */
    const nurtureCount = byType.nurture?.customers.length ?? 0;
    if (nurtureCount > 0) {
      const nurtureRevOpp = byType.nurture?.totalRevOpp ?? 0;
      insights.push({
        icon: '🌱', type: 'nurture',
        title: 'New Customer Nurture Pipeline',
        message: `${nurtureCount} new customer${nurtureCount > 1 ? 's are' : ' is'} in the nurture stage with $${Math.round(nurtureRevOpp).toLocaleString()} in potential lifetime value. A structured onboarding sequence within the first 30 days significantly increases second-purchase conversion rates.`,
      });
    }

    /* ── Distribution insight ── */
    const topType = Object.entries(byType)
      .sort((a, b) => b[1].customers.length - a[1].customers.length)[0];
    if (topType && topType[1].customers.length > 0) {
      const topMeta = REC_TYPES[topType[0]];
      const topPct  = ((topType[1].customers.length / total) * 100).toFixed(1);
      insights.push({
        icon: '📊', type: 'distribution',
        title: 'Recommendation Distribution Insight',
        message: `The most common recommendation is "${topMeta.label}" at ${topPct}% of customers (${topType[1].customers.length} customers). This reflects the current state of your customer base and suggests where to focus your marketing budget for maximum reach.`,
      });
    }

    return insights;
  }

  /* ── Future AI readiness: structured LLM prompt builder ──── */
  /* Returns a structured context object that can be serialised
     and passed to any LLM API (OpenAI, Anthropic, etc.) to
     generate personalised marketing copy without changes to
     the recommendation logic layer.                            */
  function generatePrompt(customer, rec) {
    return {
      system: 'You are a marketing copywriter specialising in personalised CRM communications. Write a short, professional, personalised marketing message based on the customer context provided. Be concise (2-3 sentences), warm, and action-oriented.',
      context: {
        customerName:    customer.name,
        segment:         customer.segment?.label,
        clvTier:         customer.valueCategory,
        predictedCLV:    Math.round(customer.predictedCLV || 0),
        churnRisk:       customer.riskCategory?.label,
        churnScore:      customer.churnScore,
        frequency:       customer.frequency,
        recencyDays:     customer.recency,
        recommendation:  rec.recType.label,
        priority:        rec.priority.label,
        rationale:       rec.rationale,
      },
      instruction: `Write a personalised marketing message for ${customer.name} recommending a ${rec.recType.label}. The tone should match the priority level (${rec.priority.label}) and reference the customer's behaviour patterns naturally.`,
    };
  }

  return { calculate, generateInsights, generatePrompt, REC_TYPES, PRIORITIES };
})();
