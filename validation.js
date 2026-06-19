/* ============================================================
   validation.js — Data Validation Engine
   Runs rule-based checks on uploaded CSV rows and returns
   a structured validation result for the Data Quality Center.
   ============================================================ */

'use strict';

const Validation = (() => {

  /* ── Column Finders ───────────────────────────────────────── */
  const PATTERNS = {
    id:      /customer.?id/i,
    name:    /customer.?name|name/i,
    date:    /date|time|purchased?/i,
    amount:  /amount|revenue|value|total|price|spend/i,
    product: /product|item|sku/i,
  };

  const findCol = (headers, pat) => headers.find(h => pat.test(h));

  /* ── Individual Validators ────────────────────────────────── */

  function checkColumnNames(headers) {
    const required = [
      { key: 'id',     pat: PATTERNS.id,     label: 'CustomerID' },
      { key: 'date',   pat: PATTERNS.date,   label: 'Date'       },
      { key: 'amount', pat: PATTERNS.amount, label: 'Amount'     },
    ];
    const missing = required.filter(r => !findCol(headers, r.pat)).map(r => r.label);

    if (!missing.length) return [];
    return [{
      rowIndex: null,
      rowNum:   null,
      type:     'column_error',
      description:  `Missing expected columns: ${missing.join(', ')}`,
      suggestedFix: `Ensure the CSV contains columns named: ${missing.join(', ')}`,
    }];
  }

  function checkMissingValues(rows, headers) {
    const critical = headers.filter(h =>
      PATTERNS.id.test(h) || PATTERNS.date.test(h) || PATTERNS.amount.test(h)
    );

    const issues = [];
    rows.forEach((row, i) => {
      const empty = critical.filter(h => {
        const v = row[h];
        return v === undefined || v === null || String(v).trim() === '' ||
               String(v).toLowerCase() === 'null' || String(v).toLowerCase() === 'n/a';
      });
      if (empty.length) {
        issues.push({
          rowIndex: i, rowNum: i + 2,
          type: 'missing_value',
          description:  `Missing values in column${empty.length > 1 ? 's' : ''}: ${empty.join(', ')}`,
          suggestedFix: `Fill in the required fields or remove this row (${empty.join(', ')})`,
        });
      }
    });
    return issues;
  }

  function checkEmptyCustomerIDs(rows, headers) {
    const idKey = findCol(headers, PATTERNS.id);
    if (!idKey) return [];

    const issues = [];
    rows.forEach((row, i) => {
      const v = String(row[idKey] ?? '').trim().toLowerCase();
      if (!v || v === 'null' || v === 'n/a' || v === 'undefined') {
        issues.push({
          rowIndex: i, rowNum: i + 2,
          type: 'empty_customer_id',
          description:  `Customer ID is missing or blank in row ${i + 2}`,
          suggestedFix: `Assign a valid Customer ID or remove this record`,
        });
      }
    });
    return issues;
  }

  function checkDuplicates(rows, headers) {
    const idKey   = findCol(headers, PATTERNS.id);
    const dateKey = findCol(headers, PATTERNS.date);
    const amtKey  = findCol(headers, PATTERNS.amount);

    const seen   = new Map();
    const issues = [];

    rows.forEach((row, i) => {
      const fingerprint = [
        idKey   ? String(row[idKey]   ?? '').trim().toLowerCase() : '',
        dateKey ? String(row[dateKey] ?? '').trim() : '',
        amtKey  ? String(row[amtKey]  ?? '').trim() : '',
      ].join('||');

      if (seen.has(fingerprint)) {
        issues.push({
          rowIndex: i, rowNum: i + 2,
          type: 'duplicate',
          description:  `Exact duplicate of row ${seen.get(fingerprint) + 2} (same ID, date, and amount)`,
          suggestedFix: `Remove this row — it is an identical copy of an earlier record`,
        });
      } else {
        seen.set(fingerprint, i);
      }
    });
    return issues;
  }

  function checkInvalidDates(rows, headers) {
    const dateKey = findCol(headers, PATTERNS.date);
    if (!dateKey) return [];

    const issues = [];
    rows.forEach((row, i) => {
      const v = String(row[dateKey] ?? '').trim();
      if (!v) return; // caught by missing-value check
      if (isNaN(new Date(v).getTime())) {
        issues.push({
          rowIndex: i, rowNum: i + 2,
          type: 'invalid_date',
          description:  `Cannot parse date "${v}" in column ${dateKey}`,
          suggestedFix: `Use ISO format YYYY-MM-DD (e.g. ${new Date().toISOString().slice(0, 10)})`,
        });
      }
    });
    return issues;
  }

  function checkFutureDates(rows, headers) {
    const dateKey = findCol(headers, PATTERNS.date);
    if (!dateKey) return [];

    const today = new Date(); today.setHours(23, 59, 59, 999);
    const issues = [];

    rows.forEach((row, i) => {
      const v = String(row[dateKey] ?? '').trim();
      if (!v) return;
      const d = new Date(v);
      if (!isNaN(d.getTime()) && d > today) {
        issues.push({
          rowIndex: i, rowNum: i + 2,
          type: 'future_date',
          description:  `Transaction date ${v} is in the future`,
          suggestedFix: `Verify the date — future-dated transactions cannot contribute to Recency scoring`,
        });
      }
    });
    return issues;
  }

  function checkNegativeAmounts(rows, headers) {
    const amtKey = findCol(headers, PATTERNS.amount);
    if (!amtKey) return [];

    const issues = [];
    rows.forEach((row, i) => {
      const v = parseFloat(row[amtKey]);
      if (!isNaN(v) && v < 0) {
        issues.push({
          rowIndex: i, rowNum: i + 2,
          type: 'negative_amount',
          description:  `Negative transaction amount: ${row[amtKey]} in column ${amtKey}`,
          suggestedFix: `Use positive values. Track refunds separately or use a dedicated refund flag`,
        });
      }
    });
    return issues;
  }

  function checkInvalidAmounts(rows, headers) {
    const amtKey = findCol(headers, PATTERNS.amount);
    if (!amtKey) return [];

    const issues = [];
    rows.forEach((row, i) => {
      const raw = row[amtKey];
      if (raw === '' || raw == null) return; // caught by missing-value check
      const v = Number(raw);
      if (isNaN(v)) {
        issues.push({
          rowIndex: i, rowNum: i + 2,
          type: 'invalid_amount',
          description:  `Non-numeric value "${raw}" in amount column ${amtKey}`,
          suggestedFix: `Replace "${raw}" with a valid number (e.g. 149.99)`,
        });
      } else if (v > 1_000_000) {
        issues.push({
          rowIndex: i, rowNum: i + 2,
          type: 'invalid_amount',
          description:  `Unusually large amount $${v.toLocaleString()} — possible data entry error`,
          suggestedFix: `Verify this transaction. If correct, add it to an allowlist to suppress this warning`,
        });
      }
    });
    return issues;
  }

  /* ── Main Entry Point ─────────────────────────────────────── */

  function validate(rows, headers) {
    if (!rows.length) {
      return {
        totalRows: 0, validRows: 0, invalidRows: 0,
        columnIssues: [], missingValues: [], emptyCustomerIDs: [],
        duplicates: [], invalidDates: [], futureDates: [],
        negativeAmounts: [], invalidAmounts: [], allRowIssues: [],
        affectedRows: new Set(),
      };
    }

    const columnIssues     = checkColumnNames(headers);
    const missingValues    = checkMissingValues(rows, headers);
    const emptyCustomerIDs = checkEmptyCustomerIDs(rows, headers);
    const duplicates       = checkDuplicates(rows, headers);
    const invalidDates     = checkInvalidDates(rows, headers);
    const futureDates      = checkFutureDates(rows, headers);
    const negativeAmounts  = checkNegativeAmounts(rows, headers);
    const invalidAmounts   = checkInvalidAmounts(rows, headers);

    const allRowIssues = [
      ...missingValues,
      ...emptyCustomerIDs,
      ...duplicates,
      ...invalidDates,
      ...futureDates,
      ...negativeAmounts,
      ...invalidAmounts,
    ];

    const affectedRows = new Set(allRowIssues.map(i => i.rowIndex));
    const totalRows    = rows.length;
    const invalidRows  = affectedRows.size;
    const validRows    = totalRows - invalidRows;

    return {
      totalRows, validRows, invalidRows,
      columnIssues, missingValues, emptyCustomerIDs,
      duplicates, invalidDates, futureDates,
      negativeAmounts, invalidAmounts,
      allRowIssues, affectedRows,
    };
  }

  return {
    validate,
    checkColumnNames, checkMissingValues, checkEmptyCustomerIDs,
    checkDuplicates, checkInvalidDates, checkFutureDates,
    checkNegativeAmounts, checkInvalidAmounts,
    PATTERNS, findCol,
  };
})();
