/* ============================================================
   clusterInsights.js — Cluster Label & Insight Generation
   Derives business-friendly labels from cluster characteristics
   (not hard-coded mappings) and produces actionable insights.
   ============================================================ */

'use strict';

const ClusterInsights = (() => {

  /* Archetype definitions (order matters for scoring priority) */
  const ARCHETYPES = [
    { key: 'vip',    label: 'VIP Customers',    icon: '👑', colorHex: '#eab308',
      desc: 'High-value, frequent and recently active buyers' },
    { key: 'loyal',  label: 'Loyal Customers',  icon: '⭐', colorHex: '#3b82f6',
      desc: 'Consistent buyers with strong purchase frequency' },
    { key: 'new',    label: 'New Customers',    icon: '🌱', colorHex: '#22c55e',
      desc: 'Recently acquired with low purchase history' },
    { key: 'atrisk', label: 'At-Risk Customers', icon: '⚠️', colorHex: '#f97316',
      desc: 'Previously active, now showing signs of disengagement' },
  ];

  /* Assign an archetype to each cluster based on relative characteristics.
     Algorithm:
       1. VIP    → highest composite score (monetary rank + frequency rank + recency rank)
       2. Loyal  → highest frequency among remaining clusters
       3. New    → most recent (lowest avg recency days) among remaining
       4. At-Risk → the remaining cluster (highest avg recency / most inactive)

     This is fully data-driven — the same customer set run on different days
     will produce consistent labels because they are rank-relative.             */
  function assignLabels(clusters) {
    const assigned = new Set();
    const labels   = {};

    /* Sort helpers */
    const byMonetary  = [...clusters].sort((a, b) => b.avgMonetary  - a.avgMonetary);
    const byFrequency = [...clusters].sort((a, b) => b.avgFrequency - a.avgFrequency);
    const byRecency   = [...clusters].sort((a, b) => a.avgRecency   - b.avgRecency); // lower days = more recent

    /* Composite score: rank position across all three dimensions (0 = best) */
    const composite = clusters.map(c => ({
      id:    c.id,
      score: (byMonetary.findIndex(x => x.id === c.id)  * -1 + (clusters.length - 1)) +
             (byFrequency.findIndex(x => x.id === c.id) * -1 + (clusters.length - 1)) +
             (byRecency.findIndex(x => x.id === c.id)   * -1 + (clusters.length - 1)),
    })).sort((a, b) => b.score - a.score);

    /* 1. VIP — best composite */
    labels[composite[0].id] = ARCHETYPES[0];
    assigned.add(composite[0].id);

    /* 2. Loyal — highest frequency among remaining */
    const loyalCluster = byFrequency.find(c => !assigned.has(c.id));
    labels[loyalCluster.id] = ARCHETYPES[1];
    assigned.add(loyalCluster.id);

    /* 3. New — most recent (lowest recency days) among remaining */
    const newCluster = byRecency.find(c => !assigned.has(c.id));
    labels[newCluster.id] = ARCHETYPES[2];
    assigned.add(newCluster.id);

    /* 4. At-Risk — the remaining one */
    const atRisk = clusters.find(c => !assigned.has(c.id));
    labels[atRisk.id] = ARCHETYPES[3];

    return labels;
  }

  /* Generate rule-based business insights from cluster data.
     Returns array of { icon, type, title, message }           */
  function generateInsights(clusters, labels) {
    const totalRevenue   = clusters.reduce((s, c) => s + c.totalRevenue, 0) || 1;
    const totalCustomers = clusters.reduce((s, c) => s + c.size, 0) || 1;
    const insights       = [];

    /* Per-cluster insights */
    clusters.forEach(c => {
      const archetype = labels[c.id];
      const revShare  = ((c.totalRevenue / totalRevenue) * 100).toFixed(1);
      const custShare = ((c.size / totalCustomers) * 100).toFixed(1);

      if (archetype.key === 'vip') {
        insights.push({
          icon: '💰', type: 'revenue',
          title: 'Revenue Concentration',
          message: `Cluster ${c.id} (${archetype.label}) contributes ${revShare}% of total revenue with only ${custShare}% of customers — protect and reward this group.`,
        });
      }

      if (archetype.key === 'atrisk') {
        insights.push({
          icon: '⚠️', type: 'risk',
          title: 'Churn Risk Alert',
          message: `Cluster ${c.id} (${archetype.label}) has the highest churn risk. Customers average ${Math.round(c.avgRecency)} days since their last purchase. Launch a re-engagement campaign immediately.`,
        });
      }

      if (archetype.key === 'loyal') {
        insights.push({
          icon: '⭐', type: 'loyalty',
          title: 'Loyalty Opportunity',
          message: `Cluster ${c.id} (${archetype.label}) averages ${c.avgFrequency.toFixed(1)} orders per customer (${custShare}% of your base). Loyalty rewards here will compound revenue efficiently.`,
        });
      }

      if (archetype.key === 'new') {
        insights.push({
          icon: '🌱', type: 'growth',
          title: 'Growth Pipeline',
          message: `Cluster ${c.id} (${archetype.label}) holds ${c.size} recently-acquired customers spending an average of $${Math.round(c.avgMonetary).toLocaleString()}. Nurture them to move into the Loyal tier.`,
        });
      }
    });

    /* Cross-cluster insight: largest group */
    const largest       = clusters.reduce((a, b) => b.size > a.size ? b : a);
    const largestLabel  = labels[largest.id];
    const largestShare  = ((largest.size / totalCustomers) * 100).toFixed(1);
    insights.push({
      icon: '👥', type: 'size',
      title: 'Largest Customer Group',
      message: `Cluster ${largest.id} (${largestLabel.label}) is the largest segment with ${largest.size} customers — ${largestShare}% of your total customer base.`,
    });

    /* Cross-cluster insight: revenue leader */
    const richest      = clusters.reduce((a, b) => b.totalRevenue > a.totalRevenue ? b : a);
    const richestLabel = labels[richest.id];
    insights.push({
      icon: '📈', type: 'revenue',
      title: 'Top Revenue Cluster',
      message: `Cluster ${richest.id} (${richestLabel.label}) generates the most total revenue at $${Math.round(richest.totalRevenue).toLocaleString()} — focus retention efforts here first.`,
    });

    return insights;
  }

  return { assignLabels, generateInsights, ARCHETYPES };
})();
