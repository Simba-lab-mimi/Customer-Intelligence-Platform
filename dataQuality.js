/* ============================================================
   dataQuality.js — Data Quality Orchestrator
   Computes quality scores, issue summaries, and rule-based
   insights from a Validation.validate() result.
   ============================================================ */

'use strict';

const DataQuality = (() => {

  /* ── Quality Score ────────────────────────────────────────── */

  function computeScore(vr) {
    if (vr.totalRows === 0) return 100;
    let score = (vr.validRows / vr.totalRows) * 100;
    if (vr.columnIssues.length > 0) score -= 10;
    return Math.max(0, Math.min(100, Math.round(score)));
  }

  function scoreGrade(score) {
    if (score >= 95) return { label: 'Excellent', color: '#22c55e' };
    if (score >= 85) return { label: 'Good',      color: '#3b82f6' };
    if (score >= 70) return { label: 'Fair',       color: '#eab308' };
    if (score >= 50) return { label: 'Poor',       color: '#f97316' };
    return               { label: 'Critical',      color: '#ef4444' };
  }

  /* ── Issue Summary Cards ──────────────────────────────────── */

  function getIssueSummary(vr) {
    const { totalRows: n,
            missingValues, emptyCustomerIDs, duplicates,
            invalidDates, futureDates,
            negativeAmounts, invalidAmounts, columnIssues } = vr;

    const pct   = count => n > 0 ? ((count / n) * 100).toFixed(1) : '0.0';
    const sev   = (count, hiThresh = 0.05, midThresh = 0) =>
      count === 0 ? 'ok' : count > n * hiThresh ? 'high' : count > n * midThresh ? 'medium' : 'medium';

    const dateIssueCount = invalidDates.length + futureDates.length;
    const amtIssueCount  = negativeAmounts.length + invalidAmounts.length;

    return [
      {
        key: 'missing_value',
        title: 'Missing Values',
        icon: '○',
        count: missingValues.length,
        pct: pct(missingValues.length),
        detail: `${missingValues.length} row${missingValues.length !== 1 ? 's' : ''} with empty required fields`,
        severity: sev(missingValues.length, 0.1),
      },
      {
        key: 'duplicate',
        title: 'Duplicate Records',
        icon: '⊡',
        count: duplicates.length,
        pct: pct(duplicates.length),
        detail: `${duplicates.length} identical transaction${duplicates.length !== 1 ? 's' : ''} detected`,
        severity: sev(duplicates.length, 0.05),
      },
      {
        key: 'date_issue',
        title: 'Date Issues',
        icon: '⊘',
        count: dateIssueCount,
        pct: pct(dateIssueCount),
        detail: `${invalidDates.length} invalid format · ${futureDates.length} future-dated`,
        severity: dateIssueCount === 0 ? 'ok' : 'high',
      },
      {
        key: 'amount_issue',
        title: 'Amount Issues',
        icon: '⊗',
        count: amtIssueCount,
        pct: pct(amtIssueCount),
        detail: `${negativeAmounts.length} negative · ${invalidAmounts.length} non-numeric or extreme`,
        severity: amtIssueCount === 0 ? 'ok' : 'high',
      },
      {
        key: 'empty_customer_id',
        title: 'Customer ID Gaps',
        icon: '⊙',
        count: emptyCustomerIDs.length,
        pct: pct(emptyCustomerIDs.length),
        detail: `${emptyCustomerIDs.length} record${emptyCustomerIDs.length !== 1 ? 's' : ''} missing a Customer ID`,
        severity: emptyCustomerIDs.length === 0 ? 'ok' : 'high',
      },
    ];
  }

  /* ── Rule-Based Insights ──────────────────────────────────── */

  function generateInsights(vr, cleanResult = null) {
    const {
      totalRows: n, validRows, invalidRows,
      missingValues, duplicates, invalidDates, futureDates,
      negativeAmounts, invalidAmounts, emptyCustomerIDs, columnIssues,
    } = vr;

    const score  = computeScore(vr);
    const grade  = scoreGrade(score);
    const pct    = count => n > 0 ? ((count / n) * 100).toFixed(1) : '0';
    const ins    = [];

    /* Overall quality */
    ins.push({
      type:    score >= 85 ? 'positive' : score >= 70 ? 'warning' : 'critical',
      icon:    score >= 85 ? '✓' : '⚠',
      title:   `Overall Quality: ${grade.label} (${score}/100)`,
      message: score >= 95
        ? `Data quality is excellent. All ${n.toLocaleString()} records are ready for RFM analysis and customer segmentation.`
        : score >= 85
        ? `Data quality is good. ${validRows.toLocaleString()} of ${n.toLocaleString()} rows are clean. Minor issues exist but will not significantly affect analytics.`
        : score >= 70
        ? `Data quality is fair (${score}/100). ${invalidRows.toLocaleString()} rows have issues. Review and clean before running segmentation or revenue reports.`
        : `Data quality is poor (${score}/100). ${invalidRows.toLocaleString()} of ${n.toLocaleString()} rows have defects. Analytics results will be unreliable without cleaning.`,
    });

    /* Column structure */
    if (columnIssues.length === 0) {
      ins.push({
        type: 'positive', icon: '✓',
        title: 'Column Structure Valid',
        message: `All required columns (CustomerID, Date, Amount) are present. The dataset is structurally compatible with the analytics engine.`,
      });
    } else {
      ins.push({
        type: 'critical', icon: '⊗',
        title: 'Column Structure Issues',
        message: `${columnIssues.map(c => c.description).join(' ')} Analytics features may malfunction until the column structure is corrected.`,
      });
    }

    /* Missing values */
    if (missingValues.length > 0) {
      ins.push({
        type: 'warning', icon: '○',
        title: 'Missing Values Detected',
        message: `${pct(missingValues.length)}% of records (${missingValues.length} rows) contain missing values in required fields. Missing data can distort customer profiles and revenue totals.`,
      });
    }

    /* Duplicates */
    if (duplicates.length > 0) {
      ins.push({
        type: 'warning', icon: '⊡',
        title: 'Duplicate Records May Inflate Metrics',
        message: `${duplicates.length} duplicate transaction${duplicates.length !== 1 ? 's were' : ' was'} detected (${pct(duplicates.length)}% of data). Duplicates will inflate Frequency and Monetary scores in RFM analysis and skew revenue calculations.`,
      });
    }

    /* Invalid dates */
    if (invalidDates.length > 0) {
      ins.push({
        type: 'critical', icon: '⊘',
        title: 'Invalid Date Formats Will Break Recency',
        message: `${invalidDates.length} record${invalidDates.length !== 1 ? 's have' : ' has'} an unparseable date. These rows are excluded from Recency scoring, causing those customers to appear incorrectly as inactive.`,
      });
    }

    /* Future dates */
    if (futureDates.length > 0) {
      ins.push({
        type: 'warning', icon: '⊘',
        title: 'Future Transaction Dates Detected',
        message: `${futureDates.length} transaction${futureDates.length !== 1 ? 's are' : ' is'} dated in the future. These may be pre-booked orders or data entry errors. They will affect Recency calculations if included.`,
      });
    }

    /* Negative amounts */
    if (negativeAmounts.length > 0) {
      ins.push({
        type: 'critical', icon: '⊗',
        title: 'Negative Amounts Corrupt Monetary Scoring',
        message: `${negativeAmounts.length} transaction${negativeAmounts.length !== 1 ? 's have' : ' has'} a negative amount. These reduce total Monetary value and will cause Monetary scores to be understated for affected customers.`,
      });
    }

    /* Invalid amounts */
    if (invalidAmounts.length > 0) {
      ins.push({
        type: 'critical', icon: '⊗',
        title: 'Non-Numeric Amounts Cannot Be Analysed',
        message: `${invalidAmounts.length} record${invalidAmounts.length !== 1 ? 's contain' : ' contains'} a non-numeric or extreme amount value. These rows will be skipped during revenue aggregation.`,
      });
    }

    /* Empty Customer IDs */
    if (emptyCustomerIDs.length > 0) {
      ins.push({
        type: 'critical', icon: '⊙',
        title: 'Unattributed Revenue',
        message: `${emptyCustomerIDs.length} record${emptyCustomerIDs.length !== 1 ? 's are' : ' is'} missing a Customer ID. These transactions cannot be linked to any customer and will be excluded from all per-customer analytics.`,
      });
    }

    /* Post-clean insight */
    if (cleanResult) {
      ins.push({
        type: 'positive', icon: '✓',
        title: 'Auto-Clean Applied',
        message: `${cleanResult.removedCount} row${cleanResult.removedCount !== 1 ? 's' : ''} removed and ${cleanResult.fixLog.length} date format${cleanResult.fixLog.length !== 1 ? 's' : ''} corrected. The cleaned dataset contains ${cleanResult.cleanedCount.toLocaleString()} records and is ready for analytics.`,
      });
    }

    return ins;
  }

  return { computeScore, scoreGrade, getIssueSummary, generateInsights };
})();
