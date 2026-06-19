/* ============================================================
   Customer Intelligence Platform — App Logic
   ============================================================ */

'use strict';

const App = (() => {

  /* ── State ────────────────────────────────────────────── */
  let state = {
    rawData:        [],
    headers:        [],
    customers:      {},    // aggregated per customer
    rfmData:        [],    // RFM-enriched customer list
    segments:       null,  // Segmentation.classify() result
    clusterResult:  null,  // Clustering.run() result
    clusterLabels:  null,  // ClusterInsights.assignLabels() result
    clvResult:      null,  // CLV.calculate() result
    churnResult:    null,  // ChurnEngine.calculate() result
    marketingResult: null, // MarketingEngine.calculate() result
    marketingFilter: 'all',// active priority filter on mkt table
    churnMLResult:  null,  // ChurnEngine.calculateFromML() result
    churnSource:    'rule',// 'rule' | 'ml' — active churn data source
    metrics:        null,  // recomputeMetrics() output (unified KPIs)
    qualityResult:  null,  // Validation.validate() result
    cleanResult:    null,  // Cleaning.clean() result
    cleanedRows:    [],    // cleaned data (separate from rawData)
    qualityFilter:  'all', // active filter on error table
    charts:         {},
  };

  /* ── Mock Data ────────────────────────────────────────── */
  const MOCK_HEADERS = ['CustomerID', 'CustomerName', 'Date', 'Product', 'Amount', 'Quantity', 'Region'];

  function generateMockData() {
    const names   = ['Alice Johnson','Bob Smith','Carol White','David Brown','Eve Davis',
                     'Frank Miller','Grace Wilson','Henry Moore','Iris Taylor','James Anderson',
                     'Karen Thomas','Liam Jackson','Mia Harris','Noah Martin','Olivia Lee',
                     'Peter Clark','Quinn Lewis','Rachel Walker','Sam Hall','Tina Allen'];
    const products = ['Analytics Pro','Dashboard Suite','Report Builder','Data Export','API Access',
                      'Team Licence','Enterprise Plan','Cloud Backup','AI Insights','Custom Integration'];
    const regions  = ['North','South','East','West','Central'];

    const rows = [];
    const now  = new Date();

    for (let i = 0; i < 200; i++) {
      const customer = names[Math.floor(Math.random() * names.length)];
      const id       = 'C' + String(names.indexOf(customer) + 1).padStart(3, '0');
      const daysAgo  = Math.floor(Math.random() * 365);
      const date     = new Date(now - daysAgo * 86400000);
      const amount   = +(Math.random() * 1800 + 50).toFixed(2);

      rows.push({
        CustomerID:   id,
        CustomerName: customer,
        Date:         date.toISOString().slice(0, 10),
        Product:      products[Math.floor(Math.random() * products.length)],
        Amount:       amount,
        Quantity:     Math.floor(Math.random() * 5) + 1,
        Region:       regions[Math.floor(Math.random() * regions.length)],
      });
    }
    return rows;
  }

  /* ── CSV Parser ───────────────────────────────────────── */
  function parseCSV(text) {
    const lines   = text.trim().split('\n');
    const headers = lines[0].split(',').map(h => h.trim().replace(/"/g, ''));
    const rows    = [];

    for (let i = 1; i < lines.length; i++) {
      const vals = lines[i].split(',').map(v => v.trim().replace(/"/g, ''));
      if (vals.length !== headers.length) continue;
      const row = {};
      headers.forEach((h, idx) => { row[h] = vals[idx]; });
      rows.push(row);
    }
    return { headers, rows };
  }

  /* ── Data Aggregation ─────────────────────────────────── */
  function aggregateCustomers(rows, headers) {
    const customers = {};
    const amtKey    = headers.find(h => /amount|revenue|value|total/i.test(h)) || headers[2];
    const dateKey   = headers.find(h => /date|time/i.test(h)) || headers[1];
    const idKey     = headers.find(h => /id/i.test(h)) || headers[0];
    const nameKey   = headers.find(h => /name/i.test(h));

    rows.forEach(row => {
      const id  = row[idKey] || 'Unknown';
      const amt = parseFloat(row[amtKey]) || 0;
      const dt  = new Date(row[dateKey]);

      if (!customers[id]) {
        customers[id] = { id, name: nameKey ? row[nameKey] : id, orders: 0, revenue: 0, lastDate: dt, firstDate: dt };
      }
      customers[id].orders++;
      customers[id].revenue += amt;
      if (dt > customers[id].lastDate) customers[id].lastDate = dt;
      if (dt < customers[id].firstDate) customers[id].firstDate = dt;
    });

    return customers;
  }

  /* ── KPI Calculations ─────────────────────────────────── */
  function computeKPIs(customers, rows, headers) {
    const list     = Object.values(customers);
    const total    = list.length;
    const revenue  = list.reduce((s, c) => s + c.revenue, 0);
    const avgOrder = total ? revenue / rows.length : 0;
    const now      = new Date();
    const active   = list.filter(c => (now - c.lastDate) / 86400000 <= 90).length;

    return { total, revenue, avgOrder, active };
  }

  /* ── Chart helpers ────────────────────────────────────── */
  const CHART_DEFAULTS = {
    color:      '#e2e8f0',
    gridColor:  'rgba(42,46,69,0.8)',
    fontFamily: 'Inter, system-ui, sans-serif',
  };

  /* Segment display order and colours (matches Segmentation.SEGMENTS) */
  const SEG_ORDER = ['vip', 'loyal', 'potential', 'new', 'at_risk', 'lost'];
  const SEG_LABELS = ['VIP', 'Loyal', 'Potential', 'New', 'At Risk', 'Lost'];
  const SEG_COLORS = [
    'rgba(234,179,8,0.8)',
    'rgba(59,130,246,0.8)',
    'rgba(168,85,247,0.8)',
    'rgba(34,197,94,0.8)',
    'rgba(249,115,22,0.8)',
    'rgba(107,114,128,0.8)',
  ];

  function destroyChart(key) {
    if (state.charts[key]) { state.charts[key].destroy(); delete state.charts[key]; }
  }

  function buildRevenueChart(rows, headers) {
    destroyChart('revenue');
    const dateKey = headers.find(h => /date|time/i.test(h)) || headers[1];
    const amtKey  = headers.find(h => /amount|revenue|value/i.test(h)) || headers[2];

    const monthly = {};
    rows.forEach(row => {
      const d = new Date(row[dateKey]);
      if (isNaN(d)) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthly[key] = (monthly[key] || 0) + (parseFloat(row[amtKey]) || 0);
    });

    const labels = Object.keys(monthly).sort().slice(-12);
    const values = labels.map(k => +monthly[k].toFixed(2));
    const ctx    = document.getElementById('revenueChart').getContext('2d');
    const grad   = ctx.createLinearGradient(0, 0, 0, 240);
    grad.addColorStop(0, 'rgba(99,102,241,0.4)');
    grad.addColorStop(1, 'rgba(99,102,241,0)');

    state.charts.revenue = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [{ label: 'Revenue', data: values, borderColor: '#6366f1', backgroundColor: grad,
                     borderWidth: 2, pointRadius: 4, pointBackgroundColor: '#6366f1', fill: true, tension: 0.35 }]
      },
      options: chartOpts('$'),
    });
  }

  function buildSegmentDoughnut(segs) {
    destroyChart('segDoughnut');
    const ctx = document.getElementById('segmentDoughnutChart').getContext('2d');
    state.charts.segDoughnut = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: SEG_LABELS,
        datasets: [{
          data: SEG_ORDER.map(k => (segs[k] || []).length),
          backgroundColor: SEG_COLORS,
          borderColor: '#1a1d27', borderWidth: 3,
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom', labels: { color: CHART_DEFAULTS.color, padding: 12, font: { size: 11 } } } },
        cutout: '62%',
      },
    });
  }

  function buildTopProductsChart(rows, headers) {
    destroyChart('topProducts');
    const prodKey = headers.find(h => /product|item|sku|name/i.test(h));
    const amtKey  = headers.find(h => /amount|revenue|value/i.test(h)) || headers[2];
    if (!prodKey) return;

    const byProduct = {};
    rows.forEach(r => {
      const p = r[prodKey] || 'Other';
      byProduct[p] = (byProduct[p] || 0) + (parseFloat(r[amtKey]) || 0);
    });

    const sorted = Object.entries(byProduct).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const ctx    = document.getElementById('topProductsChart').getContext('2d');

    state.charts.topProducts = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: sorted.map(s => s[0]),
        datasets: [{ label: 'Revenue', data: sorted.map(s => +s[1].toFixed(2)),
                     backgroundColor: 'rgba(168,85,247,0.7)', borderRadius: 6 }]
      },
      options: { ...chartOpts('$'), indexAxis: 'y' },
    });
  }

  function buildSegmentBarChart(segs) {
    destroyChart('segBar');
    const ctx = document.getElementById('segmentBarChart').getContext('2d');
    state.charts.segBar = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: SEG_LABELS,
        datasets: [{
          data: SEG_ORDER.map(k => (segs[k] || []).length),
          backgroundColor: SEG_COLORS,
          borderRadius: 8,
        }]
      },
      options: { ...chartOpts(), plugins: { legend: { display: false } } },
    });
  }

  function buildDistributionChart(customers) {
    destroyChart('distribution');
    const list    = Object.values(customers);
    const buckets = { '1': 0, '2-3': 0, '4-6': 0, '7-10': 0, '11+': 0 };
    list.forEach(c => {
      if (c.orders === 1)         buckets['1']++;
      else if (c.orders <= 3)    buckets['2-3']++;
      else if (c.orders <= 6)    buckets['4-6']++;
      else if (c.orders <= 10)   buckets['7-10']++;
      else                       buckets['11+']++;
    });
    const ctx = document.getElementById('distributionChart').getContext('2d');
    state.charts.distribution = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: Object.keys(buckets),
        datasets: [{ label: 'Customers', data: Object.values(buckets),
                     backgroundColor: 'rgba(6,182,212,0.7)', borderRadius: 8 }]
      },
      options: chartOpts(),
    });
  }

  function buildRevenueContribChart(segs) {
    destroyChart('revenueContrib');
    const total = SEG_ORDER.reduce((s, k) => s + (segs[k] || []).reduce((a, c) => a + c.monetary, 0), 0) || 1;
    const ctx   = document.getElementById('revenueContribChart').getContext('2d');
    state.charts.revenueContrib = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: SEG_LABELS,
        datasets: [{
          label: '% of Revenue',
          data: SEG_ORDER.map(k => {
            const segRev = (segs[k] || []).reduce((s, c) => s + c.monetary, 0);
            return +((segRev / total) * 100).toFixed(1);
          }),
          backgroundColor: SEG_COLORS,
          borderRadius: 8,
        }]
      },
      options: { ...chartOpts('%'), plugins: { legend: { display: false } } },
    });
  }

  function buildRFMDistributionChart(rfmData) {
    destroyChart('rfmDist');
    const dist   = Analytics.getRFMDistribution(rfmData);
    const colors = [
      'rgba(239,68,68,0.75)',
      'rgba(249,115,22,0.75)',
      'rgba(234,179,8,0.75)',
      'rgba(34,197,94,0.75)',
      'rgba(99,102,241,0.75)',
    ];
    const ctx = document.getElementById('rfmDistributionChart').getContext('2d');
    state.charts.rfmDist = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: ['Score 1 — Low', 'Score 2', 'Score 3 — Mid', 'Score 4', 'Score 5 — High'],
        datasets: [{
          label: 'Customers',
          data: [dist[1], dist[2], dist[3], dist[4], dist[5]],
          backgroundColor: colors,
          borderRadius: 8,
        }]
      },
      options: {
        ...chartOpts(),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: ctx => ` ${ctx.parsed.y} customers` } } },
      },
    });
  }

  function chartOpts(prefix = '') {
    return {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => ` ${prefix}${ctx.parsed.y !== undefined ? ctx.parsed.y.toLocaleString() : ctx.parsed.x.toLocaleString()}`,
          },
        },
      },
      scales: {
        x: { ticks: { color: CHART_DEFAULTS.color, font: { size: 11 } }, grid: { color: CHART_DEFAULTS.gridColor } },
        y: { ticks: { color: CHART_DEFAULTS.color, font: { size: 11 },
                      callback: v => prefix + v.toLocaleString() },
             grid: { color: CHART_DEFAULTS.gridColor } },
      },
    };
  }

  /* ── UI Helpers ───────────────────────────────────────── */
  function fmt(n)  { return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 }); }
  function fmtN(n) { return n.toLocaleString(); }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  function setKPIs(kpis) {
    setText('kpiTotalCustomers', fmtN(kpis.total));
    setText('kpiTotalRevenue',   fmt(kpis.revenue));
    setText('kpiAvgOrder',       fmt(kpis.avgOrder));
    setText('kpiActiveCustomers',fmtN(kpis.active));
    setText('kpiCustomersDelta',  `↑ ${Math.floor(kpis.total * 0.08)} this month`);
    setText('kpiRevenueDelta',    '↑ 12.4% vs last month');
    setText('kpiAvgOrderDelta',   '↑ 3.1% vs last month');
    setText('kpiActiveDelta',     `${Math.floor((kpis.active / kpis.total) * 100)}% retention`);
  }

  function setSegmentUI(segs) {
    const totalRev = segs.all.reduce((s, c) => s + c.monetary, 0) || 1;
    const avgRev   = g => g.length ? fmt(g.reduce((s, c) => s + c.monetary, 0) / g.length) : '—';
    const avgOrd   = g => g.length ? (g.reduce((s, c) => s + c.frequency, 0) / g.length).toFixed(1) : '—';
    const revPct   = g => ((g.reduce((s, c) => s + c.monetary, 0) / totalRev) * 100).toFixed(1) + '%';

    const groups = [
      ['segVip',       segs.vip],
      ['segLoyal',     segs.loyal],
      ['segPotential', segs.potential],
      ['segNew',       segs.new],
      ['segRisk',      segs.at_risk],
      ['segLost',      segs.lost],
    ];

    groups.forEach(([prefix, group]) => {
      setText(`${prefix}Count`,   fmtN(group.length));
      setText(`${prefix}Revenue`, avgRev(group));
      setText(`${prefix}Freq`,    avgOrd(group) + ' orders');
      setText(`${prefix}RevPct`,  revPct(group));
    });
  }

  function setRFM(rfmData) {
    const n       = rfmData.length || 1;
    const avgRec  = rfmData.reduce((s, c) => s + c.recency, 0) / n;
    const avgFreq = rfmData.reduce((s, c) => s + c.frequency, 0) / n;
    const avgMon  = rfmData.reduce((s, c) => s + c.monetary, 0) / n;

    setText('rfmRecencyAvg',   Math.round(avgRec) + ' days');
    setText('rfmFrequencyAvg', avgFreq.toFixed(1) + ' orders');
    setText('rfmMonetaryAvg',  fmt(avgMon));
  }

  /* ── Segment KPI Strip (Dashboard) ───────────────────── */
  function renderSegmentKPIs(segs) {
    const grid = document.getElementById('segKpiGrid');
    if (!grid) return;

    const totalRev = segs.all.reduce((s, c) => s + c.monetary, 0) || 1;
    const segMeta  = segs.SEGMENTS;

    const order = [
      { key: 'vip',       meta: segMeta.VIP       },
      { key: 'loyal',     meta: segMeta.LOYAL     },
      { key: 'potential', meta: segMeta.POTENTIAL },
      { key: 'new',       meta: segMeta.NEW       },
      { key: 'at_risk',   meta: segMeta.AT_RISK   },
      { key: 'lost',      meta: segMeta.LOST      },
    ];

    grid.innerHTML = order.map(({ key, meta }) => {
      const group  = segs[key] || [];
      const rev    = group.reduce((s, c) => s + c.monetary, 0);
      const revPct = ((rev / totalRev) * 100).toFixed(1);
      const avg    = group.length ? Math.round(rev / group.length) : 0;

      return `
        <div class="seg-kpi-card" style="border-left-color:${meta.colorHex}">
          <div class="seg-kpi-name">${meta.icon} ${meta.short}</div>
          <div class="seg-kpi-count" style="color:${meta.colorHex}">${group.length}</div>
          <div class="seg-kpi-revpct">${revPct}% of revenue</div>
          <div class="seg-kpi-avg">Avg ${fmt(avg)}</div>
        </div>`;
    }).join('');
  }

  /* ── Top-10 Customers Table (Dashboard) ──────────────── */
  function renderTop10Table(segs) {
    const head = document.getElementById('top10Head');
    const body = document.getElementById('top10Body');
    if (!head || !body) return;

    const top10 = Analytics.getTopCustomers(segs.allWithSegments, 10);

    head.innerHTML = `<tr>
      <th>#</th>
      <th>Customer</th>
      <th>Segment</th>
      <th>Revenue</th>
      <th>Orders</th>
      <th>Last Purchase</th>
      <th>RFM Score</th>
    </tr>`;

    body.innerHTML = top10.map((c, i) => {
      const seg       = c.segment;
      const lastDate  = c.lastDate instanceof Date
        ? c.lastDate.toISOString().slice(0, 10)
        : String(c.lastDate).slice(0, 10);

      return `<tr>
        <td style="color:var(--text-dim);font-weight:600">${i + 1}</td>
        <td style="font-weight:600">${c.name}</td>
        <td>
          <span class="seg-badge-mini"
            style="background:${seg.colorHex}22;color:${seg.colorHex}">
            ${seg.icon} ${seg.short}
          </span>
        </td>
        <td style="font-weight:600">${fmt(c.monetary)}</td>
        <td>${fmtN(c.frequency)}</td>
        <td style="color:var(--text-muted)">${lastDate}</td>
        <td><span class="rfm-code-badge">${c.rfmCode}</span></td>
      </tr>`;
    }).join('');
  }

  /* ── Insights (Analytics Page) ───────────────────────── */
  function renderInsights(segs) {
    const grid = document.getElementById('insightsGrid');
    if (!grid) return;

    const insights = Analytics.generateInsights(segs);

    grid.innerHTML = insights.map(ins => `
      <div class="insight-card insight-${ins.type}">
        <div class="insight-icon">${ins.icon}</div>
        <div class="insight-body">
          <div class="insight-title">${ins.title}</div>
          <div class="insight-msg">${ins.message}</div>
        </div>
      </div>`).join('');
  }

  /* ── Table ────────────────────────────────────────────── */
  function renderTable(headers, rows) {
    const head = document.getElementById('dataTableHead');
    const body = document.getElementById('dataTableBody');
    head.innerHTML = '<tr>' + headers.map(h => `<th>${h}</th>`).join('') + '</tr>';
    body.innerHTML = rows.slice(0, 50).map(row =>
      '<tr>' + headers.map(h => `<td>${row[h] ?? ''}</td>`).join('') + '</tr>'
    ).join('');
  }

  function setDataStatus(active, label) {
    const dot  = document.getElementById('dataStatusDot');
    const text = document.getElementById('dataStatusText');
    dot.classList.toggle('active', active);
    if (text) text.textContent = label;

    const chip = document.getElementById('recordChip');
    const cnt  = document.getElementById('recordCount');
    if (active) {
      chip.style.display = 'flex';
      cnt.textContent = state.rawData.length + ' records';
    } else {
      chip.style.display = 'none';
    }
  }

  function showFileStats(file, rows, headers) {
    setText('statFileName', file ? file.name : 'sample-data.csv');
    setText('statRows',     rows.length.toLocaleString());
    setText('statCols',     headers.length);
    setText('statSize',     file ? (file.size / 1024).toFixed(1) + ' KB' : 'N/A');
    document.getElementById('fileStats').classList.remove('hidden');
  }

  /* ── Data Quality ─────────────────────────────────────── */

  /* Called whenever new data is loaded. Runs validation against
     raw rows and resets any previous clean state. */
  function runQualityCheck(rows, headers) {
    state.qualityResult = Validation.validate(rows, headers);
    state.cleanResult   = null;
    state.cleanedRows   = [];
    state.qualityFilter = 'all';
  }

  /* Render the full quality dashboard from current state. */
  function renderQualityDashboard() {
    const empty   = document.getElementById('qualityEmpty');
    const content = document.getElementById('qualityContent');
    if (!empty || !content) return;

    if (!state.qualityResult) {
      empty.classList.remove('hidden');
      content.classList.add('hidden');
      return;
    }

    empty.classList.add('hidden');
    content.classList.remove('hidden');

    /* If data has been cleaned, re-validate the cleaned rows for
       the live score; keep original result for the issue details. */
    const displayVR = state.cleanResult
      ? Validation.validate(state.cleanedRows, state.headers)
      : state.qualityResult;

    /* ── Score ring ── */
    const score   = DataQuality.computeScore(displayVR);
    const { label, color } = DataQuality.scoreGrade(score);
    const circumference = 314.159;
    const offset  = circumference * (1 - score / 100);

    const ring = document.getElementById('qualityRingFill');
    if (ring) {
      ring.style.stroke = color;
      /* Small delay so CSS transition fires after paint */
      setTimeout(() => { ring.style.strokeDashoffset = offset; }, 60);
    }
    setText('qualityScoreNum',     score);
    setText('qualityBannerGrade',  label);
    document.getElementById('qualityBannerGrade').style.color = color;
    setText('qualityBannerDetail',
      `${displayVR.validRows.toLocaleString()} valid rows · ` +
      `${displayVR.invalidRows.toLocaleString()} with issues · ` +
      `${displayVR.totalRows.toLocaleString()} total`);

    /* ── KPI cards ── */
    const totalIssues = displayVR.allRowIssues.length;
    const pctValid = displayVR.totalRows
      ? ((displayVR.validRows / displayVR.totalRows) * 100).toFixed(1) : '0.0';
    const pctInvalid = displayVR.totalRows
      ? ((displayVR.invalidRows / displayVR.totalRows) * 100).toFixed(1) : '0.0';

    setText('qkpiTotal',      fmtN(displayVR.totalRows));
    setText('qkpiTotalSub',   state.cleanResult ? 'After cleaning' : 'Original dataset');
    setText('qkpiValid',      fmtN(displayVR.validRows));
    setText('qkpiValidSub',   `${pctValid}% of total`);
    setText('qkpiInvalid',    fmtN(displayVR.invalidRows));

    const invalidDelta = document.getElementById('qkpiInvalidSub');
    if (invalidDelta) {
      invalidDelta.textContent = `${pctInvalid}% of total`;
      invalidDelta.className   = 'kpi-delta' + (displayVR.invalidRows > 0 ? ' negative' : ' positive');
    }
    setText('qkpiIssues',    fmtN(totalIssues));
    setText('qkpiIssuesSub', `Across ${displayVR.invalidRows.toLocaleString()} rows`);

    /* ── Issue cards ── */
    renderQualityIssueCards(displayVR);

    /* ── Insights ── */
    renderQualityInsights(displayVR, state.cleanResult);

    /* ── Error table ── */
    renderErrorTable(displayVR, state.qualityFilter);

    /* ── Clean summary card ── */
    const cleanCard = document.getElementById('cleanSummaryCard');
    const analyzeBtn = document.getElementById('analyzeCleanBtn');
    if (state.cleanResult) {
      renderCleanSummary(state.cleanResult, state.qualityResult);
      cleanCard.classList.remove('hidden');
      if (analyzeBtn) analyzeBtn.style.display = 'block';
    } else {
      cleanCard.classList.add('hidden');
      if (analyzeBtn) analyzeBtn.style.display = 'none';
    }
  }

  function renderQualityIssueCards(vr) {
    const grid = document.getElementById('qualityIssueGrid');
    if (!grid) return;

    const summary = DataQuality.getIssueSummary(vr);
    grid.innerHTML = summary.map(card => `
      <div class="quality-issue-card sev-${card.severity}">
        <div class="issue-card-top">
          <span class="issue-card-icon">${card.icon}</span>
          <span class="issue-sev-badge">${card.severity === 'ok' ? '✓ OK' : card.severity.toUpperCase()}</span>
        </div>
        <div class="issue-card-title">${card.title}</div>
        <div class="issue-card-count">${card.count}</div>
        <div class="issue-card-pct">${card.count > 0 ? card.pct + '% of rows' : 'No issues'}</div>
        <div class="issue-card-detail">${card.detail}</div>
      </div>`).join('');
  }

  function renderQualityInsights(vr, cleanResult = null) {
    const list = document.getElementById('qualityInsightsList');
    if (!list) return;

    const insights = DataQuality.generateInsights(vr, cleanResult);
    list.innerHTML = insights.map(ins => `
      <div class="quality-insight-row qi-${ins.type}">
        <span class="qi-icon">${ins.icon}</span>
        <div class="qi-body">
          <div class="qi-title">${ins.title}</div>
          <div class="qi-msg">${ins.message}</div>
        </div>
      </div>`).join('');
  }

  const ERROR_META = {
    missing_value:     { label: 'Missing Value',     color: '#eab308' },
    empty_customer_id: { label: 'Empty Customer ID', color: '#ef4444' },
    duplicate:         { label: 'Duplicate',         color: '#3b82f6' },
    invalid_date:      { label: 'Invalid Date',      color: '#ef4444' },
    future_date:       { label: 'Future Date',       color: '#f97316' },
    negative_amount:   { label: 'Negative Amount',   color: '#ef4444' },
    invalid_amount:    { label: 'Invalid Amount',    color: '#f97316' },
    column_error:      { label: 'Column Error',      color: '#a855f7' },
  };

  function renderErrorTable(vr, filter = 'all') {
    const head      = document.getElementById('errorTableHead');
    const body      = document.getElementById('errorTableBody');
    const filterRow = document.getElementById('qualityFilterRow');
    const subtitle  = document.getElementById('errorTableSubtitle');
    const emptyMsg  = document.getElementById('errorTableEmpty');
    if (!head || !body) return;

    /* Build per-type counts for filter buttons */
    const typeCounts = {};
    vr.allRowIssues.forEach(i => { typeCounts[i.type] = (typeCounts[i.type] || 0) + 1; });

    const filterDefs = [
      { key: 'all',              label: 'All',             count: vr.allRowIssues.length },
      { key: 'missing_value',    label: 'Missing Values',  count: typeCounts.missing_value    || 0 },
      { key: 'empty_customer_id',label: 'Empty IDs',       count: typeCounts.empty_customer_id || 0 },
      { key: 'duplicate',        label: 'Duplicates',      count: typeCounts.duplicate        || 0 },
      { key: 'invalid_date',     label: 'Invalid Dates',   count: typeCounts.invalid_date     || 0 },
      { key: 'future_date',      label: 'Future Dates',    count: typeCounts.future_date      || 0 },
      { key: 'negative_amount',  label: 'Neg. Amounts',    count: typeCounts.negative_amount  || 0 },
      { key: 'invalid_amount',   label: 'Inv. Amounts',    count: typeCounts.invalid_amount   || 0 },
    ].filter(f => f.key === 'all' || f.count > 0);

    if (filterRow) {
      filterRow.innerHTML = filterDefs.map(f => `
        <button class="quality-filter-btn ${filter === f.key ? 'active' : ''}"
          data-filter="${f.key}"
          onclick="App.setQualityFilter('${f.key}')">
          ${f.label}
          ${f.count > 0 ? `<span class="filter-count">${f.count}</span>` : ''}
        </button>`).join('');
    }

    const filtered = filter === 'all'
      ? vr.allRowIssues
      : vr.allRowIssues.filter(i => i.type === filter);

    if (subtitle) {
      subtitle.textContent = filter === 'all'
        ? `${filtered.length} issue${filtered.length !== 1 ? 's' : ''} across ${vr.invalidRows} rows`
        : `${filtered.length} ${ERROR_META[filter]?.label || filter} issue${filtered.length !== 1 ? 's' : ''}`;
    }

    if (!filtered.length) {
      head.innerHTML = '';
      body.innerHTML = '';
      if (emptyMsg) emptyMsg.classList.remove('hidden');
      return;
    }
    if (emptyMsg) emptyMsg.classList.add('hidden');

    head.innerHTML = `<tr>
      <th>Row #</th><th>Error Type</th><th>Description</th><th>Suggested Fix</th>
    </tr>`;

    body.innerHTML = filtered.map(issue => {
      const meta = ERROR_META[issue.type] || { label: issue.type, color: '#6b7280' };
      return `<tr>
        <td style="font-weight:700;color:var(--text-muted);width:64px">${issue.rowNum}</td>
        <td style="white-space:nowrap">
          <span class="error-type-badge"
            style="background:${meta.color}22;color:${meta.color}">
            ${meta.label}
          </span>
        </td>
        <td>${issue.description}</td>
        <td style="color:var(--text-muted);font-size:12px">${issue.suggestedFix}</td>
      </tr>`;
    }).join('');
  }

  function renderCleanSummary(cleanResult, originalVR) {
    const title = document.getElementById('cleanSummaryTitle');
    const body  = document.getElementById('cleanSummaryBody');
    if (!title || !body) return;

    title.textContent = `${cleanResult.removedCount} row${cleanResult.removedCount !== 1 ? 's' : ''} removed · ` +
      `${cleanResult.fixLog.length} date${cleanResult.fixLog.length !== 1 ? 's' : ''} fixed · ` +
      `${cleanResult.cleanedCount.toLocaleString()} clean records remain`;

    const stats = [
      ...Object.entries(cleanResult.removalSummary).map(([reason, n]) =>
        `<div class="clean-stat"><strong>${n}</strong> — ${reason}</div>`),
      cleanResult.fixLog.length > 0
        ? `<div class="clean-stat"><strong>${cleanResult.fixLog.length}</strong> — Date format${cleanResult.fixLog.length > 1 ? 's' : ''} corrected to YYYY-MM-DD</div>`
        : '',
    ].filter(Boolean);

    body.innerHTML = stats.join('');
  }

  /* ── Unified Metrics Recomputation ─────────────────────────
     Single source of truth for all derived KPIs. Always recomputes
     from scratch — no cached values. Call whenever data changes.  */
  function recomputeMetrics(
    clvResult     = state.clvResult,
    mlPredictions = ChurnMLBridge.getChurnPredictions()
  ) {
    const ts = new Date().toISOString();

    const mlResult = mlPredictions?.length
      ? ChurnEngine.calculateFromML(mlPredictions)
      : null;

    const mlLookup = {};
    if (mlPredictions?.length) {
      mlPredictions.forEach(p => { mlLookup[p.customerID] = p; });
    }
    const ruleResult = clvResult
      ? ChurnEngine.calculate(clvResult, mlLookup)
      : null;

    /* RAR: use adjusted (winsorized CLV × calibrated prob) when available;
       otherwise fall back to the original clamped formula.               */
    const revenueAtRisk = mlPredictions?.length
      ? mlPredictions.reduce((s, p) =>
          s + (p.revenue_at_risk_adj != null
            ? +p.revenue_at_risk_adj
            : computeRevenueAtRisk(p.estimated_clv || 0, p.churn_probability || 0)),
          0
        )
      : (ruleResult?.summary?.revenueAtRisk || 0);

    /* Avg CLV: prefer winsorized value if available */
    const avgCLV = mlPredictions?.length
      ? mlPredictions.reduce((s, p) => s + +(p.adjusted_clv ?? p.estimated_clv ?? 0), 0) / mlPredictions.length
      : 0;

    const customerCount = mlPredictions?.length || ruleResult?.summary?.total || 0;

    const metrics = {
      timestamp: ts, source: state.churnSource, mlPowered: !!mlResult,
      revenueAtRisk, avgCLV, customerCount, ruleResult, mlResult,
    };

    console.group(`[recomputeMetrics] RECOMPUTE TRIGGERED — ${ts}`);
    console.log(`  Total Revenue at Risk : $${revenueAtRisk.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
    console.log(`  Average CLV           : $${avgCLV.toFixed(2)}`);
    console.log(`  Customer count        : ${customerCount.toLocaleString()}`);
    console.log(`  Timestamp             : ${ts}`);
    console.groupEnd();
    console.log("REVENUE AT RISK:", revenueAtRisk);

    return metrics;
  }

  /* ── Reactive UI renderer ───────────────────────────────
     Writes KPI values directly into the DOM from the metrics
     object. This is the only function that touches KPI elements —
     keeps state→DOM binding in one place.                      */
  function renderDashboard(metrics) {
    if (!metrics) return;

    const activeResult = (state.churnSource === 'ml' && metrics.mlResult)
      ? metrics.mlResult
      : metrics.ruleResult;

    if (activeResult?.summary) {
      const s      = activeResult.summary;
      const tot    = s.total || 1;
      const clvSum = (activeResult.sorted || []).reduce((acc, c) => acc + (c.predictedCLV || 0), 0) || 1;
      /* Use the active result's own RAR — rule mode uses rule formula,
         ML mode uses ML formula. metrics.revenueAtRisk is always ML-total. */
      const rar    = s.revenueAtRisk ?? 0;

      setText('chKpiTotal',        tot.toLocaleString());
      setText('chKpiTotalSub',     `Avg score: ${s.avgScore}/100`);
      setText('chKpiAtRisk',       String(s.atRisk));
      setText('chKpiAtRiskSub',    `${((s.atRisk   / tot) * 100).toFixed(1)}% of customers`);
      setText('chKpiHighRisk',     String(s.highRisk));
      setText('chKpiHighRiskSub',  `${((s.highRisk  / tot) * 100).toFixed(1)}% of customers`);
      setText('chKpiCritical',     String(s.criticalRisk));
      setText('chKpiCriticalSub',  `${((s.criticalRisk / tot) * 100).toFixed(1)}% of customers`);
      setText('chKpiRevAtRisk',    fmt(rar));
      setText('chKpiRevAtRiskSub', `${((rar / clvSum) * 100).toFixed(1)}% of predicted CLV`);
    }

    /* Full re-render (incl. charts) only when churn page is visible */
    const churnPage = document.getElementById('page-churn');
    if (churnPage && !churnPage.classList.contains('hidden')) {
      renderChurnPage();
    }
    renderChurnSourceBar(ChurnMLBridge.isLoaded() && !!state.churnMLResult);
  }

  /* ── Dynamic pipeline refresh ───────────────────────────────
     Always re-fetches predictions (cache-busted), recomputes every
     metric from scratch, and pushes results to the UI.
     Flow: Load Data → Recompute ML → Recompute Metrics → Update UI  */
  async function refreshPipeline() {
    console.log('[refreshPipeline] Starting pipeline refresh…');
    const predictions = await ChurnMLBridge.load();
    if (!predictions) {
      console.warn('[refreshPipeline] No predictions returned — check output/churn_predictions.csv');
      return null;
    }
    const metrics = updateAll();
    console.log('[refreshPipeline] Pipeline complete. Revenue at Risk:', metrics.revenueAtRisk);
    return metrics;
  }

  /* ── Single reactive trigger ─────────────────────────────
     updateAll() is the ONLY function that recomputes metrics
     and pushes them to the UI. Call it whenever data changes. */
  function updateAll() {
    const clv         = state.clvResult;
    const predictions = ChurnMLBridge.getChurnPredictions();
    const metrics     = recomputeMetrics(clv, predictions);

    state.metrics       = metrics;
    state.churnResult   = metrics.ruleResult || state.churnResult;
    state.churnMLResult = metrics.mlResult;

    /* Keep window.appState in sync for DevTools inspection */
    window.appState.data        = clv;
    window.appState.predictions = predictions;
    window.appState.metrics     = metrics;

    renderDashboard(metrics);
    return metrics;
  }

  /* ── Core: process data ───────────────────────────────── */
  function processData(rows, headers, file = null) {
    state.rawData      = rows;
    state.headers      = headers;
    state.customers    = aggregateCustomers(rows, headers);
    state.rfmData      = RFM.calculate(state.customers);
    state.segments     = Segmentation.classify(state.rfmData);
    state.clusterResult = Clustering.run(state.rfmData);
    state.clusterLabels = state.clusterResult
      ? ClusterInsights.assignLabels(state.clusterResult.clusters)
      : null;
    state.clvResult = CLV.calculate(
      state.segments?.allWithSegments,
      state.clusterResult,
      state.clusterLabels
    );
    updateAll();
    state.marketingResult = MarketingEngine.calculate(state.churnResult);
    state.marketingFilter = 'all';
    runQualityCheck(rows, headers);

    const kpis = computeKPIs(state.customers, rows, headers);

    setKPIs(kpis);
    setSegmentUI(state.segments);
    setRFM(state.rfmData);
    setDataStatus(true, `${Object.keys(state.customers).length} customers loaded`);
    showFileStats(file, rows, headers);

    renderTable(headers, rows);
    document.getElementById('dataTableCard').classList.remove('hidden');
    document.getElementById('emptyUpload').classList.add('hidden');

    setTimeout(() => {
      buildRevenueChart(rows, headers);
      buildSegmentDoughnut(state.segments);
      buildTopProductsChart(rows, headers);
      buildSegmentBarChart(state.segments);
      buildDistributionChart(state.customers);
      buildRevenueContribChart(state.segments);
      buildRFMDistributionChart(state.rfmData);
      renderSegmentKPIs(state.segments);
      renderTop10Table(state.segments);
      renderInsights(state.segments);
    }, 50);
  }

  /* ── Public API ───────────────────────────────────────── */
  function loadMockData() {
    const rows    = generateMockData();
    const headers = MOCK_HEADERS;
    processData(rows, headers);
    navigateTo('dashboard');
  }

  function exportReport(type) {
    if (!state.rawData.length) { alert('No data loaded. Upload a CSV or load sample data first.'); return; }

    let csv = '';

    if (type === 'rfm') {
      const hdrs = ['CustomerID','CustomerName','Recency (days)','Frequency (orders)',
                    'Monetary ($)','R Score','F Score','M Score','RFM Code','RFM Avg','Segment'];
      csv = hdrs.join(',') + '\n';

      if (state.segments) {
        state.segments.allWithSegments.forEach(c => {
          csv += [
            c.id,
            `"${c.name}"`,
            c.recency,
            c.frequency,
            c.monetary.toFixed(2),
            c.rScore,
            c.fScore,
            c.mScore,
            c.rfmCode,
            c.rfmAvg,
            `"${c.segment.label}"`,
          ].join(',') + '\n';
        });
      }
    } else {
      const kpis = computeKPIs(state.customers, state.rawData, state.headers);
      csv = 'Metric,Value\n';
      csv += `Total Customers,${kpis.total}\n`;
      csv += `Total Revenue,$${kpis.revenue.toFixed(2)}\n`;
      csv += `Average Order Value,$${kpis.avgOrder.toFixed(2)}\n`;
      csv += `Active Customers (90d),${kpis.active}\n`;

      if (state.segments) {
        const s = state.segments;
        csv += `VIP Customers,${s.vip.length}\n`;
        csv += `Loyal Customers,${s.loyal.length}\n`;
        csv += `Potential Loyalists,${s.potential.length}\n`;
        csv += `New Customers,${s.new.length}\n`;
        csv += `At Risk Customers,${s.at_risk.length}\n`;
        csv += `Lost Customers,${s.lost.length}\n`;
      }
    }

    const blob = new Blob([csv], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = `cip-${type}-report.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  /* ── Churn Charts ─────────────────────────────────────── */
  const CHURN_CAT_ORDER = ['loyal','stable','at_risk','high','critical'];
  const CHURN_CAT_LABELS = ['Loyal','Stable','At Risk','High Risk','Critical'];
  const CHURN_CAT_COLORS = ['#22c55e','#3b82f6','#eab308','#f97316','#ef4444'];

  function buildChurnDistChart(churnResult) {
    destroyChart('churnDist');
    const ctx = document.getElementById('churnDistChart');
    if (!ctx) return;
    const { byCategory } = churnResult.summary;

    state.charts.churnDist = new Chart(ctx.getContext('2d'), {
      type: 'bar',
      data: {
        labels: CHURN_CAT_LABELS,
        datasets: [{
          data:            CHURN_CAT_ORDER.map(k => byCategory[k]?.length ?? 0),
          backgroundColor: CHURN_CAT_COLORS.map(c => c + 'BB'),
          borderColor:     CHURN_CAT_COLORS,
          borderWidth:     1.5,
          borderRadius:    8,
        }],
      },
      options: {
        ...chartOpts(),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` ${c.parsed.y} customers` } } },
      },
    });
  }

  function buildChurnRevenueChart(churnResult) {
    destroyChart('churnRevenue');
    const ctx = document.getElementById('churnRevenueChart');
    if (!ctx) return;
    const { byCategory } = churnResult.summary;

    const revByCategory = CHURN_CAT_ORDER.map(k =>
      Math.round((byCategory[k] || []).reduce((s, c) => s + (c.predictedCLV || 0), 0))
    );

    state.charts.churnRevenue = new Chart(ctx.getContext('2d'), {
      type: 'bar',
      data: {
        labels: CHURN_CAT_LABELS,
        datasets: [{
          label: 'CLV at Risk',
          data:            revByCategory,
          backgroundColor: CHURN_CAT_COLORS.map(c => c + 'BB'),
          borderColor:     CHURN_CAT_COLORS,
          borderWidth:     1.5,
          borderRadius:    8,
        }],
      },
      options: {
        ...chartOpts('$'),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` $${c.parsed.y.toLocaleString()} CLV` } } },
      },
    });
  }

  function buildChurnByClusterChart(churnResult, clusterLabels) {
    destroyChart('churnByCluster');
    const ctx = document.getElementById('churnByClusterChart');
    if (!ctx || !clusterLabels) return;
    const { byCluster } = churnResult.summary;

    const ids    = Object.keys(byCluster).map(Number).sort();
    const avgs   = ids.map(id => Math.round(byCluster[id].sum / byCluster[id].n));
    const labels = ids.map(id => clusterLabels[id]
      ? `${clusterLabels[id].icon} ${clusterLabels[id].label}` : `Cluster ${id}`);
    const colors = ids.map(id => clusterLabels[id]?.colorHex ?? '#6366f1');

    state.charts.churnByCluster = new Chart(ctx.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [{
          data:            avgs,
          backgroundColor: colors.map(c => c + 'BB'),
          borderColor:     colors,
          borderWidth:     1.5,
          borderRadius:    8,
        }],
      },
      options: {
        ...chartOpts(),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` Avg score: ${c.parsed.y}/100` } } },
        scales: {
          ...chartOpts().scales,
          y: { ...chartOpts().scales.y, max: 100,
               ticks: { ...chartOpts().scales.y.ticks, callback: v => `${v}` } },
        },
      },
    });
  }

  function buildChurnByCLVChart(churnResult) {
    destroyChart('churnByCLV');
    const ctx = document.getElementById('churnByCLVChart');
    if (!ctx) return;
    const { byCLVTier } = churnResult.summary;

    const tiers  = [
      { key: 'high',   label: 'High Value',   color: '#22c55e' },
      { key: 'medium', label: 'Medium Value',  color: '#3b82f6' },
      { key: 'low',    label: 'Low Value',     color: '#f97316' },
    ];
    const avgs = tiers.map(t => byCLVTier[t.key].n
      ? Math.round(byCLVTier[t.key].sum / byCLVTier[t.key].n) : 0);

    state.charts.churnByCLV = new Chart(ctx.getContext('2d'), {
      type: 'bar',
      data: {
        labels: tiers.map(t => t.label),
        datasets: [{
          data:            avgs,
          backgroundColor: tiers.map(t => t.color + 'BB'),
          borderColor:     tiers.map(t => t.color),
          borderWidth:     1.5,
          borderRadius:    8,
        }],
      },
      options: {
        ...chartOpts(),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` Avg score: ${c.parsed.y}/100` } } },
        scales: {
          ...chartOpts().scales,
          y: { ...chartOpts().scales.y, max: 100,
               ticks: { ...chartOpts().scales.y.ticks, callback: v => `${v}` } },
        },
      },
    });
  }

  /* ── Churn source selector bar ──────────────────────────── */
  function renderChurnSourceBar(mlAvailable) {
    const bar = document.getElementById('churnSourceBar');
    if (!bar) return;

    bar.classList.remove('hidden');
    const lastTs = state.metrics?.timestamp
      ? new Date(state.metrics.timestamp).toLocaleTimeString()
      : null;

    bar.innerHTML = `
      <div class="churn-source-label">Data Source:</div>
      <button class="churn-src-btn ${state.churnSource === 'rule' ? 'active' : ''}"
        onclick="App.setChurnSource('rule')">
        <span>⚙️</span> Rule-Based Engine
      </button>
      <button class="churn-src-btn ${state.churnSource === 'ml' ? 'active' : ''}"
        onclick="App.setChurnSource('ml')"
        ${mlAvailable ? '' : 'disabled title="ML predictions not loaded"'}>
        <span>🤖</span> ML Model
        ${mlAvailable
          ? `<span class="churn-ml-live-dot"></span>`
          : `<span class="churn-src-unavail">loading…</span>`}
      </button>
      ${mlAvailable
        ? `<span class="churn-ml-meta">
             Random Forest · ${ChurnMLBridge.DATA_SOURCE.version} ·
             ${ChurnMLBridge.getSummary()?.total?.toLocaleString()} customers
           </span>
           <button class="churn-src-refresh" onclick="window.refreshMLData()"
             title="Re-fetch output/churn_predictions.csv and recompute all metrics">
             ↻ Refresh
           </button>`
        : ''}
      ${lastTs
        ? `<span class="churn-ml-ts">Computed: ${lastTs}</span>`
        : ''}
    `;
  }

  function setChurnSource(source) {
    state.churnSource = source;
    renderChurnPage();
  }

  /* ── Churn Page Render ─────────────────────────────────── */
  function renderChurnPage() {
    const emptyEl   = document.getElementById('churnEmpty');
    const contentEl = document.getElementById('churnContent');
    if (!emptyEl || !contentEl) return;

    if (!state.churnResult) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    /* ── Pick source ── */
    const mlAvailable  = ChurnMLBridge.isLoaded() && !!state.churnMLResult;
    renderChurnSourceBar(mlAvailable);
    const activeResult = (state.churnSource === 'ml' && mlAvailable)
      ? state.churnMLResult
      : state.churnResult;

    const { summary, sorted, RISK_CATEGORIES } = activeResult;
    const total    = summary.total || 1;
    const totalCLV = sorted.reduce((s, c) => s + (c.predictedCLV || 0), 0) || 1;

    /* ── KPI Cards ── */
    const atRiskPct    = ((summary.atRisk    / total) * 100).toFixed(1);
    const highRiskPct  = ((summary.highRisk  / total) * 100).toFixed(1);
    const criticalPct  = ((summary.criticalRisk / total) * 100).toFixed(1);
    const revAtRiskPct = ((summary.revenueAtRisk / totalCLV) * 100).toFixed(1);

    setText('chKpiTotal',       total.toLocaleString());
    setText('chKpiTotalSub',    `Avg score: ${summary.avgScore}/100`);
    setText('chKpiAtRisk',      summary.atRisk.toString());
    setText('chKpiAtRiskSub',   `${atRiskPct}% of customers`);
    setText('chKpiHighRisk',    summary.highRisk.toString());
    setText('chKpiHighRiskSub', `${highRiskPct}% of customers`);
    setText('chKpiCritical',    summary.criticalRisk.toString());
    setText('chKpiCriticalSub', `${criticalPct}% of customers`);
    setText('chKpiRevAtRisk',   fmt(summary.revenueAtRisk));
    setText('chKpiRevAtRiskSub',`${revAtRiskPct}% of predicted CLV`);

    /* ── Customer Risk Table ── */
    const thead   = document.getElementById('churnTableHead');
    const tbody   = document.getElementById('churnTableBody');
    const subEl   = document.getElementById('churnTableSubtitle');
    const isML    = activeResult.model?.mlPowered && state.churnSource === 'ml';
    const displayRows = isML ? sorted.slice(0, 200) : sorted; // cap ML rows for performance

    if (thead && tbody) {
      thead.innerHTML = isML
        ? `<tr>
            <th>#</th><th>Customer ID</th><th>Churn Score</th>
            <th>Probability</th><th>Risk Category</th>
            <th>Est. CLV</th><th>Recommended Action</th>
           </tr>`
        : `<tr>
            <th>#</th><th>Customer</th><th>Churn Score</th>
            <th>Risk Category</th><th>Last Purchase</th>
            <th>Predicted CLV</th><th>Recommended Action</th>
           </tr>`;

      tbody.innerHTML = displayRows.map((c, i) => {
        const cat      = c.riskCategory;
        const bg       = cat.colorHex + '22';
        const barColor = c.churnScore > 75 ? '#ef4444'
          : c.churnScore > 50 ? '#f97316'
          : c.churnScore > 25 ? '#eab308' : '#22c55e';

        const scoreCell = `
          <div class="churn-score-cell">
            <span class="churn-score-num" style="color:${barColor}">${c.churnScore}</span>
            <div class="churn-score-bar-wrap">
              <div class="churn-score-bar" style="width:${c.churnScore}%;background:${barColor}"></div>
            </div>
          </div>`;

        const catBadge = `
          <span class="churn-cat-badge" style="background:${bg};color:${cat.colorHex}">
            ${cat.icon} ${cat.label}
          </span>`;

        if (isML) {
          const probPct = ((c.churnProbability || c.churnScore / 100) * 100).toFixed(1);
          return `<tr>
            <td style="color:var(--text-dim);font-weight:600;width:36px">${i + 1}</td>
            <td style="font-weight:600;font-size:.82rem;color:var(--text-muted)">${c.id}</td>
            <td>${scoreCell}</td>
            <td>
              <span class="churn-prob-pill" style="color:${barColor}">${probPct}%</span>
            </td>
            <td>${catBadge}</td>
            <td style="font-weight:600">${c.predictedCLV ? fmt(c.predictedCLV) : '—'}</td>
            <td class="churn-action-chip">${c.actionShort}</td>
          </tr>`;
        }

        const lastDate = (c.lastDate instanceof Date ? c.lastDate : new Date(c.lastDate))
          .toISOString().slice(0, 10);
        return `<tr>
          <td style="color:var(--text-dim);font-weight:600;width:36px">${i + 1}</td>
          <td style="font-weight:600">${c.name}</td>
          <td>${scoreCell}</td>
          <td>${catBadge}</td>
          <td style="color:var(--text-muted)">${lastDate}</td>
          <td style="font-weight:600">${fmt(c.predictedCLV || 0)}</td>
          <td class="churn-action-chip">${c.actionShort}</td>
        </tr>`;
      }).join('');

      if (subEl) {
        subEl.textContent = isML
          ? `Showing ${displayRows.length} of ${sorted.length} ML-predicted customers · sorted by churn score`
          : `${sorted.length} customers · sorted by churn score descending`;
      }
    }

    /* ── Business Insights ── */
    const insightsList = document.getElementById('churnInsightsList');
    if (insightsList) {
      const insights = isML
        ? ChurnInsights.generate(activeResult, null)
        : ChurnInsights.generate(state.churnResult, state.clusterLabels);
      insightsList.innerHTML = insights.map(ins => `
        <div class="churn-insight-card ci-${ins.type}">
          <div class="churn-insight-icon">${ins.icon}</div>
          <div class="churn-insight-body">
            <div class="churn-insight-title">${ins.title}</div>
            <div class="churn-insight-msg">${ins.message}</div>
          </div>
        </div>`).join('');
    }

    /* ── Retention Playbook ── */
    const playbookEl = document.getElementById('retentionPlaybook');
    if (playbookEl) {
      const playbook = RetentionStrategy.getPlaybook();
      playbookEl.innerHTML = playbook.map(p => {
        const count = activeResult.summary.byCategory[p.urgency === 'low' && p.colorHex === '#22c55e'
          ? 'loyal' : p.urgency === 'low' ? 'stable'
          : p.urgency === 'medium' ? 'at_risk'
          : p.urgency === 'high' ? 'high' : 'critical']?.length ?? 0;
        return `
          <div class="retention-card" style="border-top-color:${p.colorHex}">
            <div class="retention-card-top">
              <span class="retention-risk-icon">${p.icon}</span>
              <span class="retention-urgency-badge urgency-${p.urgency}">${p.urgency}</span>
            </div>
            <div class="retention-headline" style="color:${p.colorHex}">${p.headline}</div>
            <div class="retention-action">${p.action}</div>
            <div class="retention-channel">${p.channel}</div>
          </div>`;
      }).join('');
    }

    /* ── Charts ── */
    setTimeout(() => {
      buildChurnDistChart(activeResult);
      buildChurnRevenueChart(activeResult);
      buildChurnByClusterChart(activeResult, isML ? null : state.clusterLabels);
      buildChurnByCLVChart(activeResult);
    }, 30);
  }

  /* ── CLV Charts ───────────────────────────────────────── */
  const CLV_CAT_COLORS = { high: '#22c55e', medium: '#3b82f6', low: '#f97316' };
  const SEG_CLV_COLORS = [
    'rgba(234,179,8,0.75)','rgba(59,130,246,0.75)','rgba(168,85,247,0.75)',
    'rgba(34,197,94,0.75)','rgba(249,115,22,0.75)','rgba(107,114,128,0.75)',
  ];

  function buildCLVDistChart(clvResult) {
    destroyChart('clvDist');
    const ctx  = document.getElementById('clvDistChart');
    if (!ctx) return;

    const values = clvResult.customers.map(c => c.predictedCLV);
    const maxVal = Math.max(...values) || 1;
    const step   = maxVal / 6;

    const labels  = [];
    const counts  = [];
    const bgColors = [];
    const gradient = ['rgba(99,102,241,0.85)','rgba(99,102,241,0.75)',
                      'rgba(99,102,241,0.65)','rgba(99,102,241,0.55)',
                      'rgba(99,102,241,0.45)','rgba(99,102,241,0.35)'];

    for (let i = 0; i < 6; i++) {
      const lo = Math.round(i * step);
      const hi = Math.round((i + 1) * step);
      labels.push(`$${lo.toLocaleString()} – $${hi.toLocaleString()}`);
      counts.push(values.filter(v => v >= lo && v < (i === 5 ? Infinity : hi)).length);
      bgColors.push(gradient[i]);
    }

    state.charts.clvDist = new Chart(ctx.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [{
          label: 'Customers',
          data: counts,
          backgroundColor: bgColors,
          borderRadius: 8,
          borderSkipped: false,
        }],
      },
      options: {
        ...chartOpts(),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` ${c.parsed.y} customers` } } },
      },
    });
  }

  function buildCLVBySegChart(clvResult, segments) {
    destroyChart('clvBySeg');
    const ctx = document.getElementById('clvBySegChart');
    if (!ctx) return;

    const segKeys   = ['vip','loyal','potential','new','at_risk','lost'];
    const segLabels = ['VIP','Loyal','Potential','New','At Risk','Lost'];

    const avgCLVs = segKeys.map(key => {
      const group = clvResult.customers.filter(c => c.segment?.key === key);
      return group.length
        ? Math.round(group.reduce((s, c) => s + c.predictedCLV, 0) / group.length)
        : 0;
    });

    state.charts.clvBySeg = new Chart(ctx.getContext('2d'), {
      type: 'bar',
      data: {
        labels: segLabels,
        datasets: [{
          label: 'Avg CLV',
          data: avgCLVs,
          backgroundColor: SEG_CLV_COLORS,
          borderRadius: 8,
        }],
      },
      options: {
        ...chartOpts('$'),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` $${c.parsed.y.toLocaleString()} avg CLV` } } },
      },
    });
  }

  function buildCLVByClusterChart(clvResult, clusterLabels) {
    destroyChart('clvByCluster');
    const ctx = document.getElementById('clvByClusterChart');
    if (!ctx || !clusterLabels) return;

    const ids = Object.keys(clusterLabels).map(Number).sort();
    const avgCLVs = ids.map(id => {
      const group = clvResult.customers.filter(c => c.clusterId === id);
      return group.length
        ? Math.round(group.reduce((s, c) => s + c.predictedCLV, 0) / group.length)
        : 0;
    });

    state.charts.clvByCluster = new Chart(ctx.getContext('2d'), {
      type: 'bar',
      data: {
        labels: ids.map(id => `${clusterLabels[id].icon} ${clusterLabels[id].label}`),
        datasets: [{
          label: 'Avg CLV',
          data: avgCLVs,
          backgroundColor: ids.map(id => clusterLabels[id].colorHex + 'BB'),
          borderColor:     ids.map(id => clusterLabels[id].colorHex),
          borderWidth: 1.5,
          borderRadius: 8,
        }],
      },
      options: {
        ...chartOpts('$'),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` $${c.parsed.y.toLocaleString()} avg CLV` } } },
      },
    });
  }

  /* ── CLV Page Render ───────────────────────────────────── */
  function renderCLVPage() {
    const emptyEl   = document.getElementById('clvEmpty');
    const contentEl = document.getElementById('clvContent');
    if (!emptyEl || !contentEl) return;

    if (!state.clvResult) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    const { customers, sorted, summary, model } = state.clvResult;
    const total = customers.length || 1;

    /* ── KPI Cards ── */
    setText('clvKpiAvg',      fmt(summary.avgCLV));
    setText('clvKpiAvgSub',   `Across ${total} customers`);
    setText('clvKpiTopName',  summary.topCustomer?.name || '—');
    setText('clvKpiTopVal',   summary.topCustomer ? fmt(summary.topCustomer.predictedCLV) : '');
    setText('clvKpiTotal',    fmt(summary.totalCLV));
    setText('clvKpiTotalSub', `${model.formula}`);
    setText('clvKpiHighCount',summary.high.length.toString());
    setText('clvKpiHighSub',  `${((summary.high.length / total) * 100).toFixed(1)}% of base`);
    setText('clvModelFormula',`Rule-Based · ${model.formula}`);

    /* ── Customer Value Table ── */
    const thead = document.getElementById('clvTableHead');
    const tbody = document.getElementById('clvTableBody');
    const subtitle = document.getElementById('clvTableSubtitle');
    if (thead && tbody) {
      thead.innerHTML = `<tr>
        <th>#</th>
        <th>Customer</th>
        <th>Predicted CLV</th>
        <th>Value Tier</th>
        <th>Total Revenue</th>
        <th>Frequency</th>
        <th>Segment</th>
      </tr>`;

      const rows = sorted.slice(0, 100);
      tbody.innerHTML = rows.map((c, i) => {
        const seg   = c.segment;
        const badge = { high: 'clv-badge-high', medium: 'clv-badge-medium', low: 'clv-badge-low' }[c.valueCategory];
        const tier  = { high: 'High Value', medium: 'Medium Value', low: 'Low Value' }[c.valueCategory];
        return `<tr>
          <td style="color:var(--text-dim);font-weight:600;width:40px">${i + 1}</td>
          <td style="font-weight:600">${c.name}</td>
          <td class="clv-value-cell">${fmt(c.predictedCLV)}</td>
          <td><span class="clv-badge ${badge}">${tier}</span></td>
          <td>${fmt(c.monetary)}</td>
          <td>${fmtN(c.frequency)} orders</td>
          <td>
            <span class="seg-badge-mini"
              style="background:${seg.colorHex}22;color:${seg.colorHex}">
              ${seg.icon} ${seg.short}
            </span>
          </td>
        </tr>`;
      }).join('');

      if (subtitle) {
        subtitle.textContent = `${sorted.length} customers · showing top ${rows.length} · sorted by CLV descending`;
      }
    }

    /* ── Business Insights ── */
    const insightsList = document.getElementById('clvInsightsList');
    if (insightsList) {
      const insights = CLV.generateInsights(state.clvResult, state.clusterLabels);
      insightsList.innerHTML = insights.map(ins => `
        <div class="clv-insight-card ci-${ins.type}">
          <div class="clv-insight-icon">${ins.icon}</div>
          <div class="clv-insight-body">
            <div class="clv-insight-title">${ins.title}</div>
            <div class="clv-insight-msg">${ins.message}</div>
          </div>
        </div>`).join('');
    }

    /* ── Charts ── */
    setTimeout(() => {
      buildCLVDistChart(state.clvResult);
      buildCLVBySegChart(state.clvResult, state.segments);
      buildCLVByClusterChart(state.clvResult, state.clusterLabels);
    }, 30);
  }

  /* ── Cluster colours (stable per cluster ID 0–3) ─────── */
  const CLUSTER_COLORS = ['#eab308', '#3b82f6', '#22c55e', '#f97316'];

  /* ── Clustering Charts ─────────────────────────────────── */
  function buildClusterScatterChart(result, labels) {
    destroyChart('clusterScatter');
    const ctx = document.getElementById('clusterScatterChart').getContext('2d');

    const datasets = result.clusters.map(cluster => {
      const arch = labels[cluster.id];
      return {
        label:            `${arch.icon} ${arch.label}`,
        data:             cluster.members.map(m => ({ x: m.frequency, y: m.monetary })),
        backgroundColor:  arch.colorHex + 'CC',
        borderColor:      arch.colorHex,
        borderWidth:      1.5,
        pointRadius:      7,
        pointHoverRadius: 10,
      };
    });

    state.charts.clusterScatter = new Chart(ctx, {
      type: 'scatter',
      data: { datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: {
            display: true, position: 'bottom',
            labels: { color: CHART_DEFAULTS.color, padding: 16, font: { size: 11 } },
          },
          tooltip: {
            callbacks: {
              label: c => ` ${c.dataset.label}  —  ${c.parsed.x} orders · $${Math.round(c.parsed.y).toLocaleString()}`,
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: 'Frequency (orders)', color: CHART_DEFAULTS.color, font: { size: 11 } },
            ticks: { color: CHART_DEFAULTS.color, font: { size: 11 } },
            grid:  { color: CHART_DEFAULTS.gridColor },
          },
          y: {
            title: { display: true, text: 'Revenue ($)', color: CHART_DEFAULTS.color, font: { size: 11 } },
            ticks: { color: CHART_DEFAULTS.color, font: { size: 11 },
                     callback: v => '$' + v.toLocaleString() },
            grid:  { color: CHART_DEFAULTS.gridColor },
          },
        },
      },
    });
  }

  function buildClusterDistChart(result, labels) {
    destroyChart('clusterDist');
    const ctx     = document.getElementById('clusterDistChart').getContext('2d');
    const ordered = result.clusters;

    state.charts.clusterDist = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: ordered.map(c => `${labels[c.id].icon} ${labels[c.id].label}`),
        datasets: [{
          data:            ordered.map(c => c.size),
          backgroundColor: ordered.map(c => labels[c.id].colorHex + 'BB'),
          borderColor:     ordered.map(c => labels[c.id].colorHex),
          borderWidth:     1.5,
          borderRadius:    8,
        }],
      },
      options: {
        ...chartOpts(),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` ${c.parsed.y} customers` } } },
      },
    });
  }

  function buildClusterRevenueChart(result, labels) {
    destroyChart('clusterRevenue');
    const ctx     = document.getElementById('clusterRevenueChart').getContext('2d');
    const ordered = result.clusters;

    state.charts.clusterRevenue = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: ordered.map(c => `${labels[c.id].icon} ${labels[c.id].label}`),
        datasets: [{
          data:            ordered.map(c => +c.avgMonetary.toFixed(0)),
          backgroundColor: ordered.map(c => labels[c.id].colorHex + 'BB'),
          borderColor:     ordered.map(c => labels[c.id].colorHex),
          borderWidth:     1.5,
          borderRadius:    8,
        }],
      },
      options: {
        ...chartOpts('$'),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` $${c.parsed.y.toLocaleString()} avg revenue` } } },
      },
    });
  }

  /* ── Cluster Page Render ──────────────────────────────── */
  function renderClusteringPage() {
    const emptyEl   = document.getElementById('clusterEmpty');
    const contentEl = document.getElementById('clusterContent');
    if (!emptyEl || !contentEl) return;

    if (!state.clusterResult) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    const { clusters } = state.clusterResult;
    const labels       = state.clusterLabels;
    const totalCust    = clusters.reduce((s, c) => s + c.size, 0) || 1;
    const totalRev     = clusters.reduce((s, c) => s + c.totalRevenue, 0) || 1;

    /* Summary KPIs */
    const avgSize = Math.round(totalCust / clusters.length);
    const minSize = Math.min(...clusters.map(c => c.size));
    const maxSize = Math.max(...clusters.map(c => c.size));
    const avgFreqAll = clusters.reduce((s, c) => s + c.avgFrequency * c.size, 0) / totalCust;

    setText('ckpiAvgSize',     avgSize.toLocaleString());
    setText('ckpiSizeRange',   `Range: ${minSize} – ${maxSize} customers`);
    setText('ckpiAvgRevenue',  fmt(totalRev / clusters.length));
    setText('ckpiRevenueDelta',`Total: ${fmt(totalRev)}`);
    setText('ckpiAvgFreq',     avgFreqAll.toFixed(1) + ' orders');
    setText('ckpiFreqDelta',   `Across ${totalCust} customers`);

    /* Cluster Profile Cards */
    const grid = document.getElementById('clusterProfileGrid');
    if (grid) {
      grid.innerHTML = clusters.map(c => {
        const arch  = labels[c.id];
        const color = arch.colorHex;
        const bg    = color + '22';
        return `
          <div class="cluster-card" style="border-top-color:${color}">
            <div class="cluster-card-top">
              <div>
                <div class="cluster-id-label">Cluster ${c.id}</div>
                <span class="cluster-archetype-badge"
                  style="background:${bg};color:${color}">
                  ${arch.icon} ${arch.label}
                </span>
              </div>
              <span class="cluster-size-pill">${c.size} customers</span>
            </div>
            <div class="cluster-size-num" style="color:${color}">${c.size}</div>
            <div class="cluster-size-unit">customers assigned</div>
            <hr class="cluster-divider">
            <div class="cluster-metrics">
              <div class="cluster-metric">
                <span class="cluster-metric-label">Avg Spend</span>
                <span class="cluster-metric-val">${fmt(c.avgMonetary)}</span>
              </div>
              <div class="cluster-metric">
                <span class="cluster-metric-label">Avg Frequency</span>
                <span class="cluster-metric-val">${c.avgFrequency.toFixed(1)} orders</span>
              </div>
              <div class="cluster-metric">
                <span class="cluster-metric-label">Avg Recency</span>
                <span class="cluster-metric-val">${Math.round(c.avgRecency)} days ago</span>
              </div>
            </div>
            <div class="cluster-archetype-desc">${arch.desc}</div>
          </div>`;
      }).join('');
    }

    /* Business Insights */
    const insightsList = document.getElementById('clusterInsightsList');
    if (insightsList) {
      const insights = ClusterInsights.generateInsights(clusters, labels);
      insightsList.innerHTML = insights.map(ins => `
        <div class="cluster-insight-card ci-${ins.type}">
          <div class="ci-icon">${ins.icon}</div>
          <div class="ci-body">
            <div class="ci-title">${ins.title}</div>
            <div class="ci-msg">${ins.message}</div>
          </div>
        </div>`).join('');
    }

    /* Charts */
    setTimeout(() => {
      buildClusterScatterChart(state.clusterResult, labels);
      buildClusterDistChart(state.clusterResult, labels);
      buildClusterRevenueChart(state.clusterResult, labels);
    }, 30);
  }

  /* ── Marketing Charts ─────────────────────────────────── */
  const MKT_TYPE_ORDER  = ['retention','win_back','vip_rewards','loyalty','upsell','cross_sell','nurture'];
  const MKT_TYPE_COLORS = ['#ef4444','#f97316','#eab308','#3b82f6','#a855f7','#06b6d4','#22c55e'];

  function buildMktTypeChart(mktResult) {
    destroyChart('mktType');
    const ctx = document.getElementById('mktTypeChart');
    if (!ctx) return;

    const { byType } = mktResult;
    const labels = MKT_TYPE_ORDER.map(k => MarketingEngine.REC_TYPES[k]?.label ?? k);
    const counts = MKT_TYPE_ORDER.map(k => byType[k]?.customers.length ?? 0);

    state.charts.mktType = new Chart(ctx.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{
          data: counts,
          backgroundColor: MKT_TYPE_COLORS.map(c => c + 'CC'),
          borderColor:     MKT_TYPE_COLORS,
          borderWidth:     1.5,
        }],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { color: CHART_DEFAULTS.color, padding: 10, font: { size: 10 } } },
          tooltip: { callbacks: { label: c => ` ${c.label}: ${c.parsed} customers` } },
        },
        cutout: '55%',
      },
    });
  }

  function buildMktPriorityChart(mktResult) {
    destroyChart('mktPriority');
    const ctx = document.getElementById('mktPriorityChart');
    if (!ctx) return;

    const { byPriority } = mktResult;
    const tiers = [
      { key: 'critical', label: 'Critical', color: '#ef4444' },
      { key: 'high',     label: 'High',     color: '#f97316' },
      { key: 'medium',   label: 'Medium',   color: '#eab308' },
      { key: 'low',      label: 'Low',      color: '#22c55e' },
    ];

    state.charts.mktPriority = new Chart(ctx.getContext('2d'), {
      type: 'bar',
      data: {
        labels: tiers.map(t => t.label),
        datasets: [{
          data:            tiers.map(t => byPriority[t.key]?.length ?? 0),
          backgroundColor: tiers.map(t => t.color + 'BB'),
          borderColor:     tiers.map(t => t.color),
          borderWidth:     1.5,
          borderRadius:    8,
        }],
      },
      options: {
        ...chartOpts(),
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` ${c.parsed.y} customers` } } },
      },
    });
  }

  function buildMktRevOppChart(mktResult) {
    destroyChart('mktRevOpp');
    const ctx = document.getElementById('mktRevOppChart');
    if (!ctx) return;

    const { byType } = mktResult;
    const values = MKT_TYPE_ORDER.map(k => Math.round(byType[k]?.totalRevOpp ?? 0));

    state.charts.mktRevOpp = new Chart(ctx.getContext('2d'), {
      type: 'bar',
      data: {
        labels: MKT_TYPE_ORDER.map(k => MarketingEngine.REC_TYPES[k]?.label ?? k),
        datasets: [{
          label: 'Revenue Opportunity',
          data:            values,
          backgroundColor: MKT_TYPE_COLORS.map(c => c + 'BB'),
          borderColor:     MKT_TYPE_COLORS,
          borderWidth:     1.5,
          borderRadius:    8,
        }],
      },
      options: {
        ...chartOpts('$'),
        indexAxis: 'y',
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: c => ` $${c.parsed.x.toLocaleString()}` } } },
        scales: {
          x: { ticks: { color: CHART_DEFAULTS.color, font: { size: 10 },
                        callback: v => '$' + (v >= 1000 ? Math.round(v / 1000) + 'k' : v) },
               grid: { color: CHART_DEFAULTS.gridColor } },
          y: { ticks: { color: CHART_DEFAULTS.color, font: { size: 10 } },
               grid: { color: CHART_DEFAULTS.gridColor } },
        },
      },
    });
  }

  /* ── Marketing Page Render ─────────────────────────────── */
  function renderMarketingPage() {
    const emptyEl   = document.getElementById('mktEmpty');
    const contentEl = document.getElementById('mktContent');
    if (!emptyEl || !contentEl) return;

    if (!state.marketingResult) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    const { summary, sorted, byType, byPriority } = state.marketingResult;
    const total = summary.total || 1;

    /* ── KPI Cards ── */
    setText('mktKpiTotal',        total.toLocaleString());
    setText('mktKpiTotalSub',     `${summary.urgentCount} critical/high priority`);
    setText('mktKpiRetention',    summary.retentionCount.toString());
    setText('mktKpiRetentionSub', `${((summary.retentionCount / total) * 100).toFixed(1)}% of customers`);
    setText('mktKpiUpsell',       summary.upsellCount.toString());
    setText('mktKpiUpsellSub',    `${((summary.upsellCount / total) * 100).toFixed(1)}% of customers`);
    setText('mktKpiVip',          summary.vipCount.toString());
    setText('mktKpiVipSub',       `${((summary.vipCount / total) * 100).toFixed(1)}% of customers`);
    setText('mktKpiRevOpp',       fmt(summary.totalRevOpp));
    setText('mktKpiRevOppSub',    'Total addressable opportunity');

    /* ── Priority filter buttons ── */
    const filterRow = document.getElementById('mktFilterRow');
    if (filterRow) {
      const filterDefs = [
        { key: 'all',      label: 'All',      count: total },
        { key: 'critical', label: 'Critical', count: byPriority.critical?.length ?? 0 },
        { key: 'high',     label: 'High',     count: byPriority.high?.length ?? 0 },
        { key: 'medium',   label: 'Medium',   count: byPriority.medium?.length ?? 0 },
        { key: 'low',      label: 'Low',      count: byPriority.low?.length ?? 0 },
      ];
      filterRow.innerHTML = filterDefs.map(f => `
        <button class="quality-filter-btn ${state.marketingFilter === f.key ? 'active' : ''}"
          onclick="App.setMarketingFilter('${f.key}')">
          ${f.label}
          <span class="filter-count">${f.count}</span>
        </button>`).join('');
    }

    /* ── Recommendation Table ── */
    const thead   = document.getElementById('mktTableHead');
    const tbody   = document.getElementById('mktTableBody');
    const subEl   = document.getElementById('mktTableSubtitle');

    if (thead && tbody) {
      thead.innerHTML = `<tr>
        <th>#</th>
        <th>Customer</th>
        <th>Segment</th>
        <th>CLV</th>
        <th>Churn Risk</th>
        <th>Recommendation</th>
        <th>Priority</th>
        <th>Rationale</th>
      </tr>`;

      const filtered = state.marketingFilter === 'all'
        ? sorted
        : sorted.filter(c => c.prioKey === state.marketingFilter);

      tbody.innerHTML = filtered.map((c, i) => {
        const seg      = c.segment;
        const cat      = c.riskCategory;
        const rec      = c.recType;
        const prio     = c.priority;
        const churnBg  = cat.colorHex + '22';
        return `<tr>
          <td style="color:var(--text-dim);font-weight:600;width:36px">${i + 1}</td>
          <td style="font-weight:600">${c.name}</td>
          <td>
            <span class="seg-badge-mini"
              style="background:${seg.colorHex}22;color:${seg.colorHex}">
              ${seg.icon} ${seg.short}
            </span>
          </td>
          <td style="font-weight:600">${fmt(c.predictedCLV || 0)}</td>
          <td>
            <span class="churn-cat-badge" style="background:${churnBg};color:${cat.colorHex}">
              ${cat.icon} ${cat.label}
            </span>
          </td>
          <td>
            <span class="mkt-rec-badge"
              style="background:${rec.colorHex}22;color:${rec.colorHex}">
              ${rec.icon} ${rec.label}
            </span>
          </td>
          <td>
            <span class="mkt-prio-badge mkt-prio-${prio.key}">${prio.label}</span>
          </td>
          <td class="mkt-rationale">${c.rationale}</td>
        </tr>`;
      }).join('');

      if (subEl) {
        subEl.textContent = state.marketingFilter === 'all'
          ? `${sorted.length} customers · sorted by priority`
          : `${filtered.length} of ${sorted.length} customers · ${state.marketingFilter} priority`;
      }
    }

    /* ── Business Insights ── */
    const insightsList = document.getElementById('mktInsightsList');
    if (insightsList) {
      const insights = MarketingEngine.generateInsights(state.marketingResult);
      insightsList.innerHTML = insights.map(ins => `
        <div class="mkt-insight-card mi-${ins.type}">
          <div class="mkt-insight-icon">${ins.icon}</div>
          <div class="mkt-insight-body">
            <div class="mkt-insight-title">${ins.title}</div>
            <div class="mkt-insight-msg">${ins.message}</div>
          </div>
        </div>`).join('');
    }

    /* ── Charts ── */
    setTimeout(() => {
      buildMktTypeChart(state.marketingResult);
      buildMktPriorityChart(state.marketingResult);
      buildMktRevOppChart(state.marketingResult);
    }, 30);
  }

  function setMarketingFilter(filter) {
    state.marketingFilter = filter;
    if (!state.marketingResult) return;

    /* Re-render just the filter row and table without rebuilding charts */
    const filterRow = document.getElementById('mktFilterRow');
    if (filterRow) {
      filterRow.querySelectorAll('.quality-filter-btn').forEach(btn => {
        btn.classList.toggle('active', btn.textContent.trim().toLowerCase().startsWith(filter));
      });
    }

    const tbody   = document.getElementById('mktTableBody');
    const subEl   = document.getElementById('mktTableSubtitle');
    const { sorted, byPriority } = state.marketingResult;
    const total = state.marketingResult.summary.total;

    if (tbody) {
      const filtered = filter === 'all'
        ? sorted
        : sorted.filter(c => c.prioKey === filter);

      tbody.innerHTML = filtered.map((c, i) => {
        const seg     = c.segment;
        const cat     = c.riskCategory;
        const rec     = c.recType;
        const prio    = c.priority;
        const churnBg = cat.colorHex + '22';
        return `<tr>
          <td style="color:var(--text-dim);font-weight:600;width:36px">${i + 1}</td>
          <td style="font-weight:600">${c.name}</td>
          <td>
            <span class="seg-badge-mini"
              style="background:${seg.colorHex}22;color:${seg.colorHex}">
              ${seg.icon} ${seg.short}
            </span>
          </td>
          <td style="font-weight:600">${fmt(c.predictedCLV || 0)}</td>
          <td>
            <span class="churn-cat-badge" style="background:${churnBg};color:${cat.colorHex}">
              ${cat.icon} ${cat.label}
            </span>
          </td>
          <td>
            <span class="mkt-rec-badge"
              style="background:${rec.colorHex}22;color:${rec.colorHex}">
              ${rec.icon} ${rec.label}
            </span>
          </td>
          <td>
            <span class="mkt-prio-badge mkt-prio-${prio.key}">${prio.label}</span>
          </td>
          <td class="mkt-rationale">${c.rationale}</td>
        </tr>`;
      }).join('');

      if (subEl) {
        subEl.textContent = filter === 'all'
          ? `${sorted.length} customers · sorted by priority`
          : `${filtered.length} of ${sorted.length} customers · ${filter} priority`;
      }
    }

    /* Re-render filter buttons with correct active state */
    const filterRowEl = document.getElementById('mktFilterRow');
    if (filterRowEl) {
      const { byPriority: bp, summary: { total: tot } } = state.marketingResult;
      const filterDefs = [
        { key: 'all',      label: 'All',      count: tot },
        { key: 'critical', label: 'Critical', count: bp.critical?.length ?? 0 },
        { key: 'high',     label: 'High',     count: bp.high?.length ?? 0 },
        { key: 'medium',   label: 'Medium',   count: bp.medium?.length ?? 0 },
        { key: 'low',      label: 'Low',      count: bp.low?.length ?? 0 },
      ];
      filterRowEl.innerHTML = filterDefs.map(f => `
        <button class="quality-filter-btn ${filter === f.key ? 'active' : ''}"
          onclick="App.setMarketingFilter('${f.key}')">
          ${f.label}
          <span class="filter-count">${f.count}</span>
        </button>`).join('');
    }
  }

  /* ── Navigation ───────────────────────────────────────── */
  const PAGE_LABELS = {
    dashboard:    'Dashboard',
    upload:       'Upload Data',
    quality:      'Data Quality Center',
    segmentation: 'Segmentation',
    clustering:   'K-Means Customer Clustering',
    clv:          'Customer Lifetime Value',
    churn:        'Customer Churn Prediction',
    marketing:    'Marketing Recommendation Engine',
    analytics:    'Analytics',
    reports:      'Reports',
  };

  function navigateTo(page) {
    document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

    const target = document.getElementById('page-' + page);
    if (target) target.classList.remove('hidden');

    const navEl = document.querySelector(`[data-page="${page}"]`);
    if (navEl) navEl.classList.add('active');

    setText('breadcrumbPage', PAGE_LABELS[page] || page);

    if (!state.rawData.length) return;

    if (page === 'dashboard') {
      setTimeout(() => {
        buildRevenueChart(state.rawData, state.headers);
        buildSegmentDoughnut(state.segments);
        buildTopProductsChart(state.rawData, state.headers);
        renderSegmentKPIs(state.segments);
        renderTop10Table(state.segments);
      }, 30);
    }

    if (page === 'quality') {
      setTimeout(() => renderQualityDashboard(), 30);
    }

    if (page === 'segmentation') {
      setTimeout(() => buildSegmentBarChart(state.segments), 30);
    }

    if (page === 'clustering') {
      setTimeout(() => renderClusteringPage(), 30);
    }

    if (page === 'clv') {
      setTimeout(() => renderCLVPage(), 30);
    }

    if (page === 'churn') {
      setTimeout(() => renderChurnPage(), 30);
    }

    if (page === 'marketing') {
      setTimeout(() => renderMarketingPage(), 30);
    }

    if (page === 'analytics') {
      setTimeout(() => {
        buildDistributionChart(state.customers);
        buildRevenueContribChart(state.segments);
        buildRFMDistributionChart(state.rfmData);
        renderInsights(state.segments);
      }, 30);
    }
  }

  /* ── File Upload ──────────────────────────────────────── */
  function initUpload() {
    const zone  = document.getElementById('dropZone');
    const input = document.getElementById('fileInput');

    zone.addEventListener('dragover',  e => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', e => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      const file = e.dataTransfer.files[0];
      if (file) readFile(file);
    });

    input.addEventListener('change', () => {
      if (input.files[0]) readFile(input.files[0]);
    });

    function readFile(file) {
      if (!file.name.endsWith('.csv')) { alert('Please upload a CSV file.'); return; }
      const reader = new FileReader();
      reader.onload = e => {
        const { headers, rows } = parseCSV(e.target.result);
        processData(rows, headers, file);
        navigateTo('dashboard');
        /* POST the uploaded CSV to the ML API for real-time inference on
           the actual uploaded data (not the pre-generated static CSV).     */
        ChurnMLBridge.predictFromFile(file).then(predictions => {
          if (predictions) updateAll();
        });
      };
      reader.readAsText(file);
    }
  }

  /* ── Sidebar toggle ───────────────────────────────────── */
  function initSidebar() {
    const btn     = document.getElementById('sidebarToggle');
    const sidebar = document.getElementById('sidebar');
    btn.addEventListener('click', () => sidebar.classList.toggle('collapsed'));
  }

  /* ── Init ─────────────────────────────────────────────── */
  function init() {
    /* Global app state — readable from DevTools as window.appState */
    window.appState = { data: null, predictions: null, metrics: null };

    initSidebar();
    initUpload();

    document.querySelectorAll('.nav-item').forEach(el => {
      el.addEventListener('click', e => {
        e.preventDefault();
        navigateTo(el.dataset.page);
      });
    });

    loadMockData();

    /* Load ML predictions asynchronously — non-blocking.
       updateAll() recomputes every metric and pushes them to DOM. */
    ChurnMLBridge.load().then(predictions => {
      if (!predictions) return;
      updateAll();
      renderChurnSourceBar(true);
    });

    /* ── DevTools hooks ─────────────────────────────────────
       window.recomputeMetrics() — re-fetch predictions then recompute + UI update
       window.refreshMLData()    — alias for recomputeMetrics
       window.refreshPipeline()  — full pipeline: load data → recompute → render
       window.appState           — inspect current state      */
    window.refreshPipeline  = refreshPipeline;
    window.recomputeMetrics = refreshPipeline;
    window.refreshMLData    = refreshPipeline;
  }

  document.addEventListener('DOMContentLoaded', init);

  /* ── Public: Data Quality actions ────────────────────── */

  function cleanData() {
    if (!state.rawData.length || !state.qualityResult) return;

    const btn = document.getElementById('cleanDataBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Cleaning…'; }

    setTimeout(() => {
      state.cleanResult = Cleaning.clean(state.rawData, state.headers, state.qualityResult);
      state.cleanedRows = state.cleanResult.cleanedRows;
      renderQualityDashboard();
      if (btn) { btn.disabled = false; btn.textContent = '⚡ Re-Clean'; }
    }, 80);
  }

  function analyzeCleanedData() {
    if (!state.cleanedRows.length) return;
    processData(state.cleanedRows, state.headers);
    navigateTo('dashboard');
  }

  function setQualityFilter(filter) {
    state.qualityFilter = filter;
    if (!state.qualityResult) return;
    const displayVR = state.cleanResult
      ? Validation.validate(state.cleanedRows, state.headers)
      : state.qualityResult;
    renderErrorTable(displayVR, filter);
  }

  return { loadMockData, exportReport, navigateTo, cleanData, analyzeCleanedData,
           setQualityFilter, setMarketingFilter, setChurnSource };

})();
