/* ============================================================
   cleaning.js — Data Cleaning Engine
   Removes invalid records and normalises fields based on a
   prior Validation.validate() result. Original data is never
   mutated; cleaned rows are returned as a new array.
   ============================================================ */

'use strict';

const Cleaning = (() => {

  /* Normalise a date string to YYYY-MM-DD. Returns original if unparseable. */
  function normalizeDate(val) {
    if (!val) return val;
    const d = new Date(val);
    if (isNaN(d.getTime())) return val;
    return d.toISOString().slice(0, 10);
  }

  /* ── Main Entry Point ─────────────────────────────────────── */

  function clean(rows, headers, vr) {
    const dateKey = Validation.findCol(headers, Validation.PATTERNS.date);

    /* Build index sets for each removal category */
    const dupSet      = new Set(vr.duplicates.map(i => i.rowIndex));
    const negSet      = new Set(vr.negativeAmounts.map(i => i.rowIndex));
    const invAmtSet   = new Set(vr.invalidAmounts.map(i => i.rowIndex));
    const emptyIDSet  = new Set(vr.emptyCustomerIDs.map(i => i.rowIndex));

    /* Rows to remove entirely */
    const removeSet = new Set([...dupSet, ...negSet, ...invAmtSet, ...emptyIDSet]);

    const cleanedRows = [];
    const removalLog  = [];  // { rowNum, reason }
    const fixLog      = [];  // { rowNum, field, before, after }

    rows.forEach((row, i) => {
      if (removeSet.has(i)) {
        const reason =
          dupSet.has(i)     ? 'Duplicate record removed' :
          negSet.has(i)     ? 'Negative amount removed' :
          invAmtSet.has(i)  ? 'Invalid amount removed' :
                              'Empty Customer ID removed';
        removalLog.push({ rowNum: i + 2, reason });
        return;
      }

      const cleaned = { ...row };

      /* Normalise date format where possible */
      if (dateKey && cleaned[dateKey]) {
        const normalised = normalizeDate(String(cleaned[dateKey]).trim());
        if (normalised !== String(cleaned[dateKey]).trim()) {
          fixLog.push({ rowNum: i + 2, field: dateKey, before: cleaned[dateKey], after: normalised });
          cleaned[dateKey] = normalised;
        }
      }

      cleanedRows.push(cleaned);
    });

    /* Group removal log by reason for the summary card */
    const removalSummary = {};
    removalLog.forEach(({ reason }) => {
      removalSummary[reason] = (removalSummary[reason] || 0) + 1;
    });

    return {
      cleanedRows,
      originalCount: rows.length,
      cleanedCount:  cleanedRows.length,
      removedCount:  rows.length - cleanedRows.length,
      removalLog,
      removalSummary,
      fixLog,
    };
  }

  return { clean, normalizeDate };
})();
