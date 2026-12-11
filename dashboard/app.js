// Token Launch Radar — dashboard logic. Reads window.RADAR (written by main.ts from the same
// snapshot and model as board.json) and renders the board, detail view, audit and chart.
(function () {
  var D = window.RADAR;
  var M = D.metrics;
  var $ = function (s) { return document.querySelector(s); };
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(n >= 1e10 ? 1 : 2).replace(/\.0$/, '') + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function usd(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function fmtTime(min) {
    if (min < 60) return Math.round(min) + ' min';
    var h = min / 60;
    return (h % 1 === 0 ? h : h.toFixed(1)) + ' h';
  }
  function holdDays(age) { if (age === null) return 45; if (age < 180) return 60; if (age < 365) return 45; return 30; }
  function txCost(chain) {
    var t = D.assumptions.txCost;
    if (chain === 'Ethereum') return t.Ethereum;
    if (chain === 'Bitcoin') return t.Bitcoin;
    if (chain === 'Solana') return t.Solana;
    return t.other;
  }
  function catName(i) { return D.cats[i] || 'Uncategorised'; }
  function rangeStr(lo, hi) {
    if (lo >= 1e9 && hi >= 1e9) return '$' + (lo / 1e9).toFixed(2).replace(/\.0$/, '') + '–' + (hi / 1e9).toFixed(1) + 'B';
    if (lo >= 1e6 && hi >= 1e6) return '$' + (lo / 1e6).toFixed(1) + '–' + (hi / 1e6).toFixed(1) + 'M';
    return money(lo) + '–' + money(hi);
  }
  // Row fields: 0 rank 1 slug 2 name 3 cat 4 tvl 5 chg7d 6 age 7 nChains 8 implied 9 lo 10 hi
  // 11 odds 12 notional 13 cost 14 hours 15 ev 16 net/h 17 worth 18 watchlist 19 chainIdx
  function stepsFor(r) {
    var cat = catName(r[3]);
    var acts = D.templates[cat] || D.templates.Generic;
    var chain = D.chains[r[19]] || 'Ethereum';
    var gas = D.assumptions.gas[chain] || 'native token';
    var notional = r[12];
    var hold = holdDays(r[6]);
    var perTx = txCost(chain);
    return acts.map(function (st) {
      var cost = st[1] * perTx;
      var text = st[0].split('{N}').join(r[2]).split('{C}').join(chain).split('{G}').join(gas)
        .split('{A2}').join(usd(notional / 2)).split('{A}').join(usd(notional)).split('{H}').join(String(hold));
      var costStr = cost === 0 ? '$0 fees' : '~' + usd(cost) + ' fees';
      return text + ' \u2014 ' + st[1] + ' tx, ' + costStr + ', ' + fmtTime(st[2]) + '.';
    });
  }
  window.__stepsFor = stepsFor; // test hook: main.ts output is checked against board.json

  // ---- Header strip + metric cards -------------------------------------------------------
  $('#strip').innerHTML =
    '<span>Snapshot <b>' + D.meta.asOf + '</b></span>' +
    '<span><b>' + D.meta.total + '</b> protocols</span>' +
    '<span><b>' + D.meta.board + '</b> ranked</span>' +
    '<span>Watchlist <b>' + D.meta.watchlist + '/' + D.meta.watchlist + '</b></span>' +
    '<span>Model <b>' + D.meta.model + '</b> (Huber size-curve)</span>' +
    '<span>Worth farming <b>' + D.meta.worth + '</b></span>';
  $('#coef').textContent = M.beta[0].toFixed(3) + ' + ' + M.beta[1].toFixed(3);
  var brierAvg = ((M.brierHold[0] + M.brierHold[1]) / 2).toFixed(3);
  var cards = [
    ['MISS (4-fold CV)', '\u00d7' + M.missCv.toFixed(2), 'in-sample \u00d7' + M.missIn.toFixed(2) + '; holdouts \u00d7' + M.missHold.join(' / \u00d7')],
    ['Token odds Brier', brierAvg, 'holdout ' + M.brierHold.join(' / ') + '; all ' + M.brierAll.toFixed(3)],
    ['Range honesty', M.rangeCentral.covered + '% / ' + M.rangeWide.covered + '%', 'central (' + M.rangeCentral.nominal + '% nominal) / wide (' + M.rangeWide.nominal + '%) bands, 4-fold CV'],
    ['Terms survived', M.termsSurvived + ' / ' + M.termsTested, 'candidates tested on two holdouts; the rest were removed'],
    ['Worth farming', D.meta.worth + ' / ' + D.meta.board, 'net \u2265 $10/h and token odds \u2265 0.35'],
    ['Watchlist covered', D.meta.watchlist + ' / ' + D.meta.watchlist, 'the snapshot\u2019s own 40, all ranked'],
  ];
  $('#metrics').innerHTML = cards.map(function (c) {
    return '<div class="card"><div class="k">' + c[0] + '</div><div class="v">' + c[1] + '</div><div class="s">' + c[2] + '</div></div>';
  }).join('');

  // ---- Audit, bands, accounting ----------------------------------------------------------
  function verdict(kept, base) {
    return base ? '<span class="tag worth">KEPT — the model</span>'
      : (kept ? '<span class="tag worth">PASS — kept</span>' : '<span class="tag skip">FAIL — removed</span>');
  }
  $('#audit tbody').innerHTML = D.audit.map(function (a) {
    return '<tr><td><b>' + esc(a[0]) + '</b> — ' + esc(a[1]) + '</td><td class="num">' + a[2].toFixed(3) + '</td><td class="num">' + a[3].toFixed(3) + '</td><td>' + verdict(a[4], a[0] === 'base') + '</td></tr>';
  }).join('');
  $('#oddsaudit tbody').innerHTML = D.oddsAudit.map(function (o) {
    return '<tr><td><b>' + esc(o[0]) + '</b> — ' + esc(o[1]) + '</td><td class="num">' + o[2].toFixed(3) + '</td><td>' + verdict(o[3], false) + '</td></tr>';
  }).join('');
  $('#bands tbody').innerHTML = D.bands.map(function (b) {
    return '<tr><td>' + b[0] + '</td><td class="num">' + b[1] + '</td><td class="num">' + b[2].toFixed(3) + '</td><td class="num">' + money(b[3]) + '</td></tr>';
  }).join('');
  $('#account tbody').innerHTML =
    '<tr><td><b>Ranked board</b></td><td class="num">' + D.meta.board + '</td><td>Pre-token, board-eligible, ranked by implied value</td></tr>' +
    '<tr><td><b>Live-token</b></td><td class="num">' + D.meta.live + '</td><td>Already have a token; shown at real market value</td></tr>' +
    '<tr><td><b>Set aside</b></td><td class="num">' + D.meta.setAside + '</td><td>Pre-token but excluded (see reasons)</td></tr>' +
    '<tr><td><b>Total</b></td><td class="num">' + D.meta.total + '</td><td>Every protocol in the snapshot</td></tr>';
  $('#setaside tbody').innerHTML = D.setAside.map(function (s) {
    return '<tr><td>' + esc(s[0]) + '</td><td class="num">' + s[1] + '</td></tr>';
  }).join('');
  $('#livecat tbody').innerHTML = D.liveByCategory.slice(0, 12).map(function (c) {
    return '<tr><td>' + esc(catName(c[0])) + '</td><td class="num">' + c[1] + '</td><td class="num">' + money(c[2]) + '</td><td class="num">' + money(c[3]) + '</td></tr>';
  }).join('');

  // ---- Board table -----------------------------------------------------------------------
  var catSel = $('#cat');
  D.cats.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    catSel.appendChild(o);
  });
  function filtered() {
    var q = $('#q').value.trim().toLowerCase();
    var cat = catSel.value;
    var watch = $('#watch').checked;
    var worth = $('#worth').checked;
    var rows = D.rows.filter(function (r) {
      if (q && r[2].toLowerCase().indexOf(q) < 0 && r[1].toLowerCase().indexOf(q) < 0) return false;
      if (cat && catName(r[3]) !== cat) return false;
      if (watch && !r[18]) return false;
      if (worth && !r[17]) return false;
      return true;
    });
    var sort = $('#sort').value;
    var key = { rank: 0, tvl: 4, implied: 8, odds: 11, net: 16 }[sort];
    rows = rows.slice().sort(function (a, b) { return sort === 'rank' ? a[0] - b[0] : b[key] - a[key]; });
    return rows;
  }
  function rowHtml(r, live) {
    var verdict = live
      ? '<span class="tag live">LIVE TOKEN</span>'
      : (r[17] ? '<span class="tag worth">WORTH FARMING</span>' : '') + (r[18] ? ' <span class="tag wl">WATCHLIST</span>' : '');
    var chg = r[5] === null ? '—' : (r[5] > 0 ? '+' : '') + r[5].toFixed(1) + '%';
    var imp = live ? money(r[4]) : money(r[8]);
    var range = live ? '—' : rangeStr(r[9], r[10]);
    var odds = live ? '1.00' : r[11].toFixed(2);
    var net = live ? '—' : (r[16] >= 0 ? '$' : '−$') + Math.abs(r[16]).toFixed(0) + '/h';
    return '<tr data-slug="' + esc(r[1]) + '"' + (live ? ' class="live-row"' : '') + '><td>' + (live ? '—' : r[0]) + '</td>' +
      '<td><b>' + esc(r[2]) + '</b><br><span style="color:var(--muted);font-size:12px">' + esc(r[1]) + '</span></td>' +
      '<td>' + esc(catName(r[3])) + '</td>' +
      '<td class="num">' + money(r[4]) + '</td><td class="num">' + chg + '</td>' +
      '<td class="num"><b>' + imp + '</b></td><td class="num">' + range + '</td>' +
      '<td class="num">' + odds + '</td><td class="num">' + net + '</td><td>' + verdict + '</td></tr>';
  }
  function renderBoard() {
    var rows = filtered();
    var html = rows.map(function (r) { return rowHtml(r, false); }).join('');
    if ($('#live').checked) {
      html += D.liveTop.map(function (l) {
        return rowHtml([0, l[0], l[1], l[2], l[3], null, null, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0], true);
      }).join('');
    }
    $('#rows').innerHTML = html || '<tr><td colspan="10">No protocols match the filters.</td></tr>';
    $('#count').textContent = rows.length + ' of ' + D.meta.board + ' ranked protocols shown' +
      ($('#live').checked ? ' + ' + D.liveTop.length + ' live-token protocols (top by market cap)' : '') + '.';
    document.querySelectorAll('#rows tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { location.hash = '#detail=' + tr.getAttribute('data-slug'); });
    });
  }
  ['q', 'cat', 'watch', 'live', 'worth', 'sort'].forEach(function (id) {
    $('#' + id).addEventListener('input', renderBoard);
    $('#' + id).addEventListener('change', renderBoard);
  });
  $('#csv').addEventListener('click', function () {
    var rows = filtered();
    var csv = 'rank,slug,name,category,tvl_usd,change_7d,implied_value_usd,range_lo_usd,range_hi_usd,token_odds,notional_usd,cost_usd,hours,expected_value_usd,net_per_hour_usd,worth_farming,watchlist\n' +
      rows.map(function (r) {
        return [r[0], r[1], '"' + r[2].replace(/"/g, '""') + '"', '"' + catName(r[3]) + '"', r[4], r[5] === null ? '' : r[5], r[8], r[9], r[10], r[11], r[12], r[13], r[14], r[15], r[16], r[17], r[18]].join(',');
      }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'token-radar-board.csv';
    a.click();
  });

  // ---- Size-curve chart (inline SVG, drawn from the priced points) -------------------------
  function renderChart(highlightSlug) {
    var W = 960, H = 340, PL = 52, PR = 14, PT = 14, PB = 34;
    var x0 = 6.7, x1 = 10.6, y0 = 5.0, y1 = 9.6;
    var X = function (x) { return PL + (x - x0) / (x1 - x0) * (W - PL - PR); };
    var Y = function (y) { return PT + (1 - (y - y0) / (y1 - y0)) * (H - PT - PB); };
    var b0 = M.beta[0], b1 = M.beta[1];
    var line = 'M' + X(x0).toFixed(1) + ' ' + Y(b0 + b1 * x0).toFixed(1) + ' L' + X(x1).toFixed(1) + ' ' + Y(b0 + b1 * x1).toFixed(1);
    var band = 'M' + X(x0).toFixed(1) + ' ' + Y(b0 + b1 * x0 + M.rangeCentral.hi).toFixed(1) +
      ' L' + X(x1).toFixed(1) + ' ' + Y(b0 + b1 * x1 + M.rangeCentral.hi).toFixed(1) +
      ' L' + X(x1).toFixed(1) + ' ' + Y(b0 + b1 * x1 + M.rangeCentral.lo).toFixed(1) +
      ' L' + X(x0).toFixed(1) + ' ' + Y(b0 + b1 * x0 + M.rangeCentral.lo).toFixed(1) + ' Z';
    var dots = D.priced.map(function (p) {
      var hl = highlightSlug && p[0] === highlightSlug;
      return '<circle cx="' + X(p[1]).toFixed(1) + '" cy="' + Y(p[2]).toFixed(1) + '" r="' + (hl ? 6 : 3) + '" fill="' + (hl ? '#d97706' : '#0f766e') + '" opacity="' + (hl ? 1 : 0.55) + '"' + (hl ? ' stroke="#92400e" stroke-width="1.5"' : '') + '/>';
    }).join('');
    var hlRow = highlightSlug ? D.rows.find(function (r) { return r[1] === highlightSlug; }) : null;
    var hlDot = '';
    if (hlRow) {
      var lx = Math.log10(hlRow[4]), ly = b0 + b1 * lx;
      hlDot = '<circle cx="' + X(lx).toFixed(1) + '" cy="' + Y(ly).toFixed(1) + '" r="7" fill="#d97706" stroke="#92400e" stroke-width="1.5"/>' +
        '<text x="' + (X(lx) + 10) + '" y="' + (Y(ly) - 8) + '" font-size="12" fill="#92400e" font-weight="700">' + esc(hlRow[2]) + ' — implied ' + money(hlRow[8]) + '</text>';
    }
    $('#chart').innerHTML =
      '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Size curve: log TVL versus log market cap">' +
      '<path d="' + band + '" fill="#0f766e" opacity="0.10"/>' +
      '<path d="' + line + '" stroke="#0f766e" stroke-width="2.5" fill="none"/>' + dots + hlDot +
      '<text x="' + (W / 2) + '" y="' + (H - 8) + '" font-size="12" fill="#6b6257" text-anchor="middle">log10 TVL (USD)</text>' +
      '<text x="14" y="' + (H / 2) + '" font-size="12" fill="#6b6257" text-anchor="middle" transform="rotate(-90 14 ' + (H / 2) + ')">log10 market cap (USD)</text>' +
      '</svg>';
  }

  // ---- Detail view -------------------------------------------------------------------------
  function peersFor(r) {
    var lx = Math.log10(r[4]);
    return D.priced.map(function (p) {
      return { slug: p[0], dx: Math.abs(p[1] - lx), tvl: Math.pow(10, p[1]), mcap: Math.pow(10, p[2]) };
    }).sort(function (a, b) { return a.dx - b.dx; }).slice(0, 3);
  }
  function renderDetail(slug) {
    var panel = $('#detail');
    var r = D.rows.find(function (x) { return x[1] === slug; });
    if (!r) { panel.hidden = true; renderChart(null); return; }
    var steps = stepsFor(r);
    var peers = peersFor(r);
    var b1 = M.beta[1];
    var sens = function (f) { return money(Math.pow(10, M.beta[0] + b1 * Math.log10(r[4] * f))); };
    panel.hidden = false;
    panel.innerHTML =
      '<div class="detail-head"><h2>' + esc(r[2]) + '</h2><span class="sub">rank #' + r[0] + ' &middot; ' + esc(catName(r[3])) +
      ' &middot; TVL ' + money(r[4]) + ' &middot; ' + r[7] + ' chain' + (r[7] > 1 ? 's' : '') +
      (r[18] ? ' &middot; <span class="tag wl">WATCHLIST</span>' : '') +
      (r[17] ? ' &middot; <span class="tag worth">WORTH FARMING</span>' : '') + '</span></div>' +
      '<div class="econ">' +
      '<div><div class="k">Implied value</div><div class="v">' + money(r[8]) + '</div><div class="s">range ' + money(r[9]) + '–' + money(r[10]) + '</div></div>' +
      '<div><div class="k">Token odds</div><div class="v">' + r[11].toFixed(2) + '</div><div class="s">ridge logistic, all 758</div></div>' +
      '<div><div class="k">Expected value</div><div class="v">' + usd(r[15]) + '</div><div class="s">odds &times; implied &times; 1% / 2,000</div></div>' +
      '<div><div class="k">Cost / time</div><div class="v">' + usd(r[13]) + ' / ' + r[14] + ' h</div><div class="s">notional ' + usd(r[12]) + '</div></div>' +
      '<div><div class="k">Net $/hour</div><div class="v">' + (r[16] >= 0 ? '$' : '−$') + Math.abs(r[16]).toFixed(2) + '</div><div class="s">' + (r[17] ? 'clears $10/h and odds \u2265 0.35' : (r[16] < 10 ? 'net below the $10/h bar' : 'token odds below 0.35')) + '</div></div>' +
      '</div>' +
      '<h3>Farm plan — 6 steps, costed and timed</h3><ol class="steps">' +
      steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<p class="small">Hold ' + holdDays(r[6]) + ' days (' + (r[6] === null ? 'listing date unknown' : 'listed ' + r[6] + ' days before the snapshot') +
      '), 5 min/day of monitoring. Fees assume ' + (D.chains[r[19]] || 'Ethereum') + ' at $' + txCost(D.chains[r[19]] || 'Ethereum') + ' per transaction.</p>' +
      '<div class="peers"><div><h3>Sensitivity — what if TVL moves?</h3>' +
      '<table class="mini"><thead><tr><th>TVL</th><th class="num">Implied value</th></tr></thead><tbody>' +
      '<tr><td>−20% (' + money(r[4] * 0.8) + ')</td><td class="num">' + sens(0.8) + '</td></tr>' +
      '<tr><td>As listed (' + money(r[4]) + ')</td><td class="num"><b>' + money(r[8]) + '</b></td></tr>' +
      '<tr><td>+20% (' + money(r[4] * 1.2) + ')</td><td class="num">' + sens(1.2) + '</td></tr>' +
      '</tbody></table></div>' +
      '<div><h3>Nearest priced peers</h3>' +
      '<table class="mini"><thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">Mcap</th><th class="num">Mcap/TVL</th></tr></thead><tbody>' +
      peers.map(function (p) {
        return '<tr><td>' + esc(p.slug) + '</td><td class="num">' + money(p.tvl) + '</td><td class="num">' + money(p.mcap) + '</td><td class="num">' + (p.mcap / p.tvl).toFixed(3) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
    document.querySelectorAll('#rows tr').forEach(function (tr) {
      tr.classList.toggle('sel', tr.getAttribute('data-slug') === slug);
    });
    renderChart(slug);
    if (!document.body.classList.contains('focus')) {
      panel.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }

  // ---- Hash routing: #detail=<slug>, #cat=<category>, #watch=1, #worth=1, #focus=1 -----------
  function route() {
    var h = location.hash.slice(1);
    var params = new URLSearchParams(h.replace(/;/g, '&'));
    if (params.get('focus')) document.body.classList.add('focus');
    if (params.get('cat')) { catSel.value = params.get('cat'); }
    if (params.get('watch')) { $('#watch').checked = true; }
    if (params.get('worth')) { $('#worth').checked = true; }
    renderBoard();
    if (params.get('detail')) renderDetail(params.get('detail'));
    else { $('#detail').hidden = true; renderChart(null); }
  }
  window.addEventListener('hashchange', route);
  route();
})();
