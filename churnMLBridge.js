/* ============================================================
   churnMLBridge.js — ML Predictions Data Integration Layer

   Bridges the Python ML pipeline output (CSV) to the frontend
   dashboard. Designed to be swapped to a FastAPI / real-time
   inference endpoint with a single config change.

   Future migration path:
     DATA_SOURCE.type        = 'api'
     DATA_SOURCE.apiEndpoint = '/api/v1/churn/predictions'
   ============================================================ */

'use strict';

const ChurnMLBridge = (() => {

  /* ── API base URL detection ─────────────────────────────────
     When the static files are served from a different port than the
     ML API (e.g. VS Code Live Server on :5500 vs Starlette on :3456),
     we prefix API calls with the absolute origin of the ML server.
     When everything is served from :3456, relative paths are used.  */
  const _ML_PORT   = '3456';
  const _API_BASE  = window.location.port === _ML_PORT
    ? ''                                      // same origin — use relative path
    : `http://${window.location.hostname}:${_ML_PORT}`;

  /* ── Data source config ──────────────────────────────────── */
  const DATA_SOURCE = {
    type:        'api',
    url:         'output/churn_predictions.csv',  // legacy CSV fallback (unused)
    apiEndpoint: _API_BASE + '/api/predict',
    version:     'Logistic Regression',
    trainedOn:   'data/churn.csv (Telco, 5,634 customers)',
  };

  /* ── Internal state ───────────────────────────────────────── */
  let _predictions = null;   // enriched prediction array
  let _lookup      = {};     // { [customerID]: prediction }
  let _summary     = null;   // aggregate stats
  let _loaded      = false;

  /* ── Risk tier classification ─────────────────────────────── */
  function classifyRiskTier(probability) {
    if (probability > 0.7)  return 'high';
    if (probability >= 0.4) return 'medium';
    return 'low';
  }

  /* ── CSV → JSON parser ────────────────────────────────────── */
  function parseCSV(text) {
    const lines   = text.trim().split('\n');
    const headers = lines[0].split(',').map(h => h.trim());
    return lines.slice(1)
      .map(line => {
        const vals = line.split(',');
        const obj  = {};
        headers.forEach((h, i) => { obj[h] = (vals[i] ?? '').trim(); });
        return obj;
      })
      .filter(r => r.customerID);
  }

  /* ── Main load function ───────────────────────────────────── */
  async function load() {
    console.log("DATA SOURCE TYPE:", DATA_SOURCE.type);
    try {
      let rawRecords;

      if (DATA_SOURCE.type === 'api' && DATA_SOURCE.apiEndpoint) {
        /* ── API path ── GET /api/predict scores the default training dataset */
        const resp = await fetch(DATA_SOURCE.apiEndpoint, {
          headers: { 'Accept': 'application/json' },
        });
        if (!resp.ok) throw new Error(`API ${resp.status}`);
        const data = await resp.json();
        if (data.error) throw new Error(data.error);
        rawRecords = data.predictions;   // unwrap { predictions: [...], summary, schema_report }
      } else {
        /* ── CSV path — cache-buster ensures browser never serves a stale file ── */
        const url  = DATA_SOURCE.url + '?t=' + Date.now();
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching ${DATA_SOURCE.url}`);
        rawRecords = parseCSV(await resp.text());
      }

      /* ── Enrich each record ─────────────────────────────────────────────
         RAR is ALWAYS computed from estimated_clv × churn_probability.
         We never read r.revenue_at_risk or r.revenue_at_risk_adj from the
         CSV — those are stale precomputed values that would freeze the UI
         if CLV or probability is updated.                                  */
      _predictions = rawRecords.map(r => {
        const prob   = parseFloat(r.churn_probability) || 0;
        const clv    = parseFloat(r.estimated_clv)     || 0;
        const rar    = computeRevenueAtRisk(clv, prob);   // always dynamic
        /* Read calibration columns when present (produced by updated pipeline) */
        const hasAdj = r.adjusted_clv !== undefined && r.adjusted_clv !== '';
        const adjCLV = hasAdj ? (parseFloat(r.adjusted_clv)           || 0) : null;
        const calibP = hasAdj ? (parseFloat(r.calibrated_probability) || 0) : null;
        return {
          customerID:             r.customerID,
          churn_probability:      prob,
          predicted_churn:        parseInt(r.predicted_churn, 10) || 0,
          estimated_clv:          clv,
          revenue_at_risk:        rar,
          adjusted_clv:           adjCLV,
          calibrated_probability: calibP,
          /* adj RAR also computed — never read from CSV field */
          revenue_at_risk_adj:    hasAdj ? computeRevenueAtRisk(adjCLV, calibP) : null,
          riskTier:               classifyRiskTier(prob),
          churnScore:             Math.round(prob * 100),
        };
      });

      /* ── Client-side normalization when adjusted columns are absent ──
         Applies winsorization (P95 CLV cap) + Platt calibration so the
         adjusted RAR is always available regardless of CSV version.     */
      if (_predictions[0]?.adjusted_clv === null) {
        const clvSorted = _predictions.map(p => p.estimated_clv).sort((a, b) => a - b);
        const clvCap    = clvSorted[Math.floor(clvSorted.length * 0.95)] ?? 5000;
        _predictions    = _predictions.map(p => {
          const adjCLV = Math.min(p.estimated_clv, clvCap);
          const rawP   = Math.min(Math.max(p.churn_probability, 0.0), 1.0);
          const calibP = Math.min(0.7 * rawP + 0.15, 0.95);
          const rarAdj = Math.min(adjCLV * calibP, clvCap);
          return { ...p, adjusted_clv: adjCLV, calibrated_probability: calibP, revenue_at_risk_adj: rarAdj };
        });
      }

      /* ── ID lookup map ── */
      _lookup = {};
      _predictions.forEach(p => { _lookup[p.customerID] = p; });

      /* ── CLV distribution audit ── */
      const clvSorted  = _predictions.map(p => p.estimated_clv).sort((a, b) => a - b);
      const nn         = clvSorted.length;
      const pct        = (q) => clvSorted[Math.min(Math.floor(nn * q / 100), nn - 1)] ?? 0;
      const clvTotal   = clvSorted.reduce((s, v) => s + v, 0);
      const totalRAR   = _predictions.reduce((s, p) => s + p.revenue_at_risk,     0);
      const totalRARaj = _predictions.reduce((s, p) => s + (p.revenue_at_risk_adj ?? 0), 0);
      const $ = (v) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });

      console.group('[ChurnMLBridge] CLV Distribution Audit');
      console.log(`  ── Original CLV (hard-capped at $5k) ──`);
      console.log(`  Min          : $${$(clvSorted[0])}`);
      console.log(`  P25          : $${$(pct(25))}`);
      console.log(`  Median       : $${$(pct(50))}`);
      console.log(`  P75          : $${$(pct(75))}`);
      console.log(`  P95 (cap)    : $${$(pct(95))}`);
      console.log(`  Max          : $${$(clvSorted[nn - 1])}`);
      console.log(`  Total CLV    : $${$(clvTotal)}`);
      console.log(`  ── Revenue at Risk — Before vs After ──`);
      console.log(`  RAR (raw)    : $${$(totalRAR)}   avg/cust: $${$(totalRAR / nn)}`);
      console.log(`  RAR (adj)    : $${$(totalRARaj)}   avg/cust: $${$(totalRARaj / nn)}`);
      console.log(`  Δ reduction  : $${$((totalRAR - totalRARaj))}  (${((1 - totalRARaj / Math.max(totalRAR, 1)) * 100).toFixed(1)}%)`);
      console.groupEnd();

      /* ── Top 10 RAR contributors (adjusted) ── */
      const top10Rar = [..._predictions]
        .sort((a, b) => (b.revenue_at_risk_adj ?? 0) - (a.revenue_at_risk_adj ?? 0))
        .slice(0, 10);
      console.log('[ChurnMLBridge] Top 10 RAR contributors (adjusted):');
      console.table(top10Rar.map(p => ({
        customerID:      p.customerID,
        clv_original:    `$${p.estimated_clv.toFixed(0)}`,
        clv_adjusted:    `$${(p.adjusted_clv ?? 0).toFixed(0)}`,
        prob_raw:        p.churn_probability.toFixed(3),
        prob_calibrated: (p.calibrated_probability ?? 0).toFixed(3),
        rar_raw:         `$${p.revenue_at_risk.toFixed(2)}`,
        rar_adjusted:    `$${(p.revenue_at_risk_adj ?? 0).toFixed(2)}`,
      })));

      /* ── Summary stats ── */
      const n       = _predictions.length || 1;
      const high    = _predictions.filter(p => p.riskTier === 'high');
      const medium  = _predictions.filter(p => p.riskTier === 'medium');
      const low     = _predictions.filter(p => p.riskTier === 'low');
      const churners = _predictions.filter(p => p.predicted_churn === 1);

      const avgProb    = _predictions.reduce((s, p) => s + p.churn_probability, 0) / n;
      const avgCLV     = _predictions.reduce((s, p) => s + p.estimated_clv, 0) / n;
      const maxCLV     = Math.max(..._predictions.map(p => p.estimated_clv));
      const avgRAR     = totalRAR / n;
      const avgRAR_adj = totalRARaj / n;

      _summary = {
        total:                  _predictions.length,
        highRisk:               high.length,
        mediumRisk:             medium.length,
        lowRisk:                low.length,
        predictedChurners:      churners.length,
        churnRate:              churners.length / n,
        avgProbability:         avgProb,
        avgCLV,
        maxCLV,
        totalRevenueAtRisk:     totalRAR,
        avgRevenueAtRisk:       avgRAR,
        totalRevenueAtRisk_adj: totalRARaj,
        avgRevenueAtRisk_adj:   avgRAR_adj,
      };
          
      _loaded = true;
      console.log("DATA LOADED AT:", new Date().toISOString());

      /* ── Debug: sample first record so RAR computation can be verified ── */
      if (_predictions.length) {
        const p0 = _predictions[0];
        console.log('[ChurnMLBridge] Sample record — clv:', p0.estimated_clv,
          '| churn_probability:', p0.churn_probability,
          '| computed RAR:', p0.revenue_at_risk);
      }

      /* ── Load summary log ── */
      console.group('[ChurnMLBridge] ML predictions loaded');
      console.log(`  Customers loaded       : ${_predictions.length.toLocaleString()}`);
      console.log(`  ── Churn probability distribution ──`);
      console.log(`  High Risk  >0.7        : ${high.length.toLocaleString()}   (${((high.length/n)*100).toFixed(1)}%)`);
      console.log(`  Medium Risk 0.4–0.7    : ${medium.length.toLocaleString()}  (${((medium.length/n)*100).toFixed(1)}%)`);
      console.log(`  Low Risk  <0.4         : ${low.length.toLocaleString()}   (${((low.length/n)*100).toFixed(1)}%)`);
      console.log(`  Predicted churners     : ${churners.length.toLocaleString()} (${(avgProb*100).toFixed(1)}% avg prob)`);
      console.log(`  ── CLV & Revenue at Risk ──`);
      console.log(`  Average CLV            : $${$(avgCLV)}`);
      console.log(`  Max CLV (capped $5k)   : $${$(maxCLV)}`);
      console.log(`  RAR raw  (avg/total)   : $${$(avgRAR)} / $${$(totalRAR)}`);
      console.log(`  RAR adj  (avg/total)   : $${$(avgRAR_adj)} / $${$(totalRARaj)}`);
      console.log(`  ── Source ──`);
      console.log(`  Data source  : ${DATA_SOURCE.type.toUpperCase()} — ${DATA_SOURCE.url}`);
      console.log(`  Model        : ${DATA_SOURCE.version}`);
      console.groupEnd();

      return _predictions;

    } catch (err) {
      console.warn('[ChurnMLBridge] Could not load ML predictions:', err.message);
      _loaded = false;
      return null;
    }
  }

  /* ── Real-time inference from an uploaded File object ────────
     POSTs the CSV to POST /api/predict, enriches the returned
     records identically to load(), and updates all internal state
     so getChurnPredictions() / getSummary() reflect the new data. */
  async function predictFromFile(file) {
    try {
      const formData = new FormData();
      formData.append('file', file);

      const resp = await fetch(_API_BASE + '/api/predict', { method: 'POST', body: formData });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

      const data = await resp.json();
      if (data.error) throw new Error(data.error);

      /* ── Enrich raw records (same logic as load()) ── */
      const rawRecords = data.predictions;   // [{customerID, churn_probability, predicted_churn, estimated_clv}]

      _predictions = rawRecords.map(r => {
        const prob = parseFloat(r.churn_probability) || 0;
        const clv  = parseFloat(r.estimated_clv)     || 0;
        const rar  = computeRevenueAtRisk(clv, prob);
        return {
          customerID:             r.customerID,
          churn_probability:      prob,
          predicted_churn:        parseInt(r.predicted_churn, 10) || 0,
          estimated_clv:          clv,
          revenue_at_risk:        rar,
          adjusted_clv:           null,
          calibrated_probability: null,
          revenue_at_risk_adj:    null,
          riskTier:               classifyRiskTier(prob),
          churnScore:             Math.round(prob * 100),
        };
      });

      /* ── Client-side P95 CLV cap + Platt calibration ── */
      const clvVals = _predictions.map(p => p.estimated_clv).sort((a, b) => a - b);
      const clvCap  = clvVals[Math.floor(clvVals.length * 0.95)] ?? 5000;
      _predictions  = _predictions.map(p => {
        const adjCLV = Math.min(p.estimated_clv, clvCap);
        const calibP = Math.min(0.7 * Math.min(Math.max(p.churn_probability, 0), 1) + 0.15, 0.95);
        return { ...p, adjusted_clv: adjCLV, calibrated_probability: calibP,
                 revenue_at_risk_adj: Math.min(adjCLV * calibP, clvCap) };
      });

      /* ── Rebuild lookup map ── */
      _lookup = {};
      _predictions.forEach(p => { _lookup[p.customerID] = p; });

      /* ── Recompute summary stats ── */
      const n        = _predictions.length || 1;
      const high     = _predictions.filter(p => p.riskTier === 'high');
      const medium   = _predictions.filter(p => p.riskTier === 'medium');
      const low      = _predictions.filter(p => p.riskTier === 'low');
      const churners = _predictions.filter(p => p.predicted_churn === 1);
      const totalRAR    = _predictions.reduce((s, p) => s + p.revenue_at_risk, 0);
      const totalRARAdj = _predictions.reduce((s, p) => s + (p.revenue_at_risk_adj ?? 0), 0);

      _summary = {
        total:                  _predictions.length,
        highRisk:               high.length,
        mediumRisk:             medium.length,
        lowRisk:                low.length,
        predictedChurners:      churners.length,
        churnRate:              churners.length / n,
        avgProbability:         _predictions.reduce((s, p) => s + p.churn_probability, 0) / n,
        avgCLV:                 _predictions.reduce((s, p) => s + p.estimated_clv, 0) / n,
        maxCLV:                 Math.max(..._predictions.map(p => p.estimated_clv)),
        totalRevenueAtRisk:     totalRAR,
        avgRevenueAtRisk:       totalRAR / n,
        totalRevenueAtRisk_adj: totalRARAdj,
        avgRevenueAtRisk_adj:   totalRARAdj / n,
      };

      _loaded = true;

      /* ── Log schema alignment info from the Python layer ── */
      const sr = data.schema_report;
      if (sr) {
        console.log(
          `[ChurnMLBridge] Schema: coverage=${sr.coverage_pct}%` +
          ` exact=${sr.exact_matches_count} alias=${sr.alias_matches_count}` +
          ` filled=${sr.defaulted_count}`
        );
        if (sr.low_coverage_warning) console.warn('[ChurnMLBridge]', sr.low_coverage_warning);
      }
      console.log(`[ChurnMLBridge] predictFromFile — ${_predictions.length.toLocaleString()} customers scored`);

      return _predictions;

    } catch (err) {
      console.warn('[ChurnMLBridge] predictFromFile failed:', err.message);
      _loaded = false;
      return null;
    }
  }

  /* ── Public API ───────────────────────────────────────────── */
  function getChurnPredictions() { return _predictions; }
  function getLookup()           { return _lookup; }
  function getSummary()          { return _summary; }
  function isLoaded()            { return _loaded; }

  return { load, predictFromFile, getChurnPredictions, getLookup, getSummary, isLoaded, DATA_SOURCE };
})();
