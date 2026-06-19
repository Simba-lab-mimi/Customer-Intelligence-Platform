/* ============================================================
   segmentation.js — Customer Segment Classification
   Rule-based classification into 6 segments using RFM scores.
   ============================================================ */

'use strict';

const Segmentation = (() => {

  const SEGMENTS = {
    VIP:       { key: 'vip',       label: 'VIP Customers',       short: 'VIP',       icon: '👑', colorHex: '#eab308', cssClass: 'vip'       },
    LOYAL:     { key: 'loyal',     label: 'Loyal Customers',     short: 'Loyal',     icon: '⭐', colorHex: '#3b82f6', cssClass: 'loyal'     },
    POTENTIAL: { key: 'potential', label: 'Potential Loyalists',  short: 'Potential', icon: '🚀', colorHex: '#a855f7', cssClass: 'potential' },
    NEW:       { key: 'new',       label: 'New Customers',       short: 'New',       icon: '🌱', colorHex: '#22c55e', cssClass: 'new'       },
    AT_RISK:   { key: 'at_risk',   label: 'At Risk Customers',   short: 'At Risk',   icon: '⚠️', colorHex: '#f97316', cssClass: 'atrisk'   },
    LOST:      { key: 'lost',      label: 'Lost Customers',      short: 'Lost',      icon: '💔', colorHex: '#6b7280', cssClass: 'lost'     },
  };

  /* Segment rules (evaluated top-to-bottom, first match wins):
     VIP            — high scores across all three dimensions
     At Risk        — was frequent/high-value, now inactive (low R)
     Lost           — very inactive with limited purchase history
     Loyal          — consistently good across all dimensions
     New            — recent buyer with low purchase frequency so far
     Potential      — catch-all for middle-ground recent customers */
  function classifyOne({ rScore, fScore, mScore, rfmAvg }) {
    if (rfmAvg >= 4.0)                        return SEGMENTS.VIP;
    if (rScore <= 2 && fScore >= 3)           return SEGMENTS.AT_RISK;
    if (rScore === 1 && fScore <= 2)          return SEGMENTS.LOST;
    if (rfmAvg >= 3.0)                        return SEGMENTS.LOYAL;
    if (rScore >= 4 && fScore <= 2)           return SEGMENTS.NEW;
    if (rScore >= 3)                          return SEGMENTS.POTENTIAL;
    return SEGMENTS.LOST;
  }

  /* Classify all customers from RFM.calculate() output.
     Returns grouped buckets plus the original flat array. */
  function classify(rfmData) {
    const buckets = { vip: [], loyal: [], potential: [], new: [], at_risk: [], lost: [] };

    rfmData.forEach(c => {
      const seg      = classifyOne(c);
      const enriched = { ...c, segment: seg };
      buckets[seg.key].push(enriched);
    });

    /* Flat list of all customers with segment attached (useful for tables/charts) */
    const allWithSegments = Object.values(buckets).flat();

    return { ...buckets, all: rfmData, allWithSegments, SEGMENTS };
  }

  return { classify, SEGMENTS };
})();
