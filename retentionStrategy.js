/* ============================================================
   retentionStrategy.js — Retention Action Recommendations
   Maps customer risk level → actionable retention playbook.
   Designed for CRM / marketing automation integration.
   ============================================================ */

'use strict';

const RetentionStrategy = (() => {

  /* Full playbook: one strategy card per risk tier */
  const PLAYBOOK = {
    loyal: {
      short:    'Maintain engagement',
      headline: 'Loyalty Reinforcement',
      action:   'Maintain engagement through loyalty rewards, early-access programmes, and exclusive member offers. These customers are your foundation — protect and celebrate them.',
      channel:  'Email newsletter · Loyalty points · VIP events',
      urgency:  'low',
      colorHex: '#22c55e',
      icon:     '✅',
    },
    stable: {
      short:    'Offer promotions',
      headline: 'Frequency Uplift',
      action:   'Offer personalised promotions targeting the next purchase. Bundle recommendations, seasonal deals, or a small discount on complementary products can re-trigger purchase intent.',
      channel:  'Personalised email · Push notification · Retargeting ad',
      urgency:  'low',
      colorHex: '#3b82f6',
      icon:     '🔵',
    },
    at_risk: {
      short:    'Re-engage now',
      headline: 'Re-Engagement Campaign',
      action:   'Launch a targeted re-engagement campaign with a compelling time-limited offer. Identify the product category they last purchased and create a return incentive around it.',
      channel:  'Personalised email sequence · SMS · Outbound call',
      urgency:  'medium',
      colorHex: '#eab308',
      icon:     '⚠️',
    },
    high: {
      short:    'Retention campaign',
      headline: 'Priority Retention',
      action:   'Escalate to a priority retention campaign. Send a personal email from a named account manager with a strong win-back incentive. Consider a one-time loyalty bonus or credit.',
      channel:  'Account manager email · Phone call · Personalised discount',
      urgency:  'high',
      colorHex: '#f97316',
      icon:     '🔴',
    },
    critical: {
      short:    'Urgent intervention',
      headline: 'Immediate Intervention',
      action:   'Immediate personal outreach required. Schedule a customer success call today. Understand the root cause of disengagement and offer a bespoke resolution, credit, or executive-level contact.',
      channel:  'Executive outreach · Direct phone call · Emergency offer',
      urgency:  'critical',
      colorHex: '#ef4444',
      icon:     '🚨',
    },
  };

  /* Customer-personalised action context — augments the base strategy
     with specifics from the customer's own metrics.                   */
  function getAction(riskKey, customer) {
    const base     = PLAYBOOK[riskKey] || PLAYBOOK.stable;
    const recency  = customer.recency ?? 0;
    const freq     = customer.frequency ?? 0;

    let personalNote = '';
    if (recency > 180)  personalNote = `Inactive for ${recency} days — reactivation is urgent.`;
    else if (recency > 90)  personalNote = `Last purchased ${recency} days ago — send a follow-up offer.`;
    else if (freq === 1)    personalNote = 'Single-purchase customer — second purchase conversion is key.';
    else if (freq <= 3)     personalNote = `Only ${freq} purchases — frequency uplift campaign recommended.`;

    return { ...base, personalNote };
  }

  function getActionShort(riskKey) {
    return (PLAYBOOK[riskKey] || PLAYBOOK.stable).short;
  }

  /* Full playbook array (for the recommendations section UI) */
  function getPlaybook() {
    return Object.values(PLAYBOOK);
  }

  return { getAction, getActionShort, getPlaybook, PLAYBOOK };
})();
