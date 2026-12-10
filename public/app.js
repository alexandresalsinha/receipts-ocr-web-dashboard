/* Receipts dashboard — data from /api/dashboard, charts via Chart.js */

const state = {
    all: [],
    range: 'all',
    from: '',
    to: '',
    category: '',
    tags: [],
    search: '',
    showAll: false,
    meta: {},
};

const charts = {}; // chart instances by key
let categorySlots = new Map(); // category -> css var name (fixed on full data)

const MONTH_FMT = new Intl.DateTimeFormat('en', { month: 'short', year: '2-digit' });
const DATE_FMT = new Intl.DateTimeFormat('pt-PT', { day: '2-digit', month: 'short', year: 'numeric' });

function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
function euros(n, decimals = 2) {
    return n.toLocaleString('pt-PT', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + ' €';
}
function monthKey(iso) { return iso.slice(0, 7); }
function monthLabel(key) { return MONTH_FMT.format(new Date(key + '-01T12:00:00')); }

/* ---------- filtering ---------- */

function rangeBounds() {
    const iso = d => d.toISOString().slice(0, 10);
    if (state.range === 'custom') {
        return { fromIso: state.from || null, toIso: state.to || null };
    }
    const now = new Date();
    if (state.range === 'mtd') {
        return { fromIso: iso(new Date(now.getFullYear(), now.getMonth(), 1, 12)), toIso: null };
    }
    if (state.range === 'lastMonth' || state.range === 'last3Months') {
        const months = state.range === 'lastMonth' ? 1 : 3;
        return {
            fromIso: iso(new Date(now.getFullYear(), now.getMonth() - months, 1, 12)),
            toIso: iso(new Date(now.getFullYear(), now.getMonth(), 0, 12)),
        };
    }
    return { fromIso: null, toIso: null };
}

function filteredReceipts() {
    const { fromIso, toIso } = rangeBounds();

    const q = state.search.trim().toLowerCase();
    const matchesSearch = r => !q ||
        r.merchantName.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.tags.some(t => t.toLowerCase().includes(q)) ||
        r.items.some(it => (it.name || '').toLowerCase().includes(q));

    return state.all.filter(r =>
        (!fromIso || r.date >= fromIso) &&
        (!toIso || r.date <= toIso) &&
        (!state.category || r.category === state.category) &&
        (!state.tags.length || state.tags.some(t => r.tags.includes(t))) &&
        matchesSearch(r)
    );
}

/* ---------- aggregation ---------- */

function sumBy(receipts, keyFn) {
    const map = new Map();
    for (const r of receipts) {
        const k = keyFn(r);
        map.set(k, (map.get(k) || 0) + r.totalAmount);
    }
    return map;
}

function monthRange(receipts) {
    if (!receipts.length) return [];
    const keys = receipts.map(r => monthKey(r.date)).sort();
    const months = [];
    let [y, m] = keys[0].split('-').map(Number);
    const last = keys[keys.length - 1];
    let cur = keys[0];
    while (cur <= last) {
        months.push(cur);
        m += 1;
        if (m > 12) { m = 1; y += 1; }
        cur = `${y}-${String(m).padStart(2, '0')}`;
    }
    return months;
}

/* ---------- category color assignment (fixed on full dataset) ---------- */

function assignCategorySlots() {
    const totals = [...sumBy(state.all, r => r.category).entries()].sort((a, b) => b[1] - a[1]);
    categorySlots = new Map();
    totals.slice(0, 5).forEach(([cat], i) => categorySlots.set(cat, `--series-${i + 1}`));
}
function categoryColor(cat) {
    return cssVar(categorySlots.get(cat) || '--other-gray');
}

/* ---------- chart chrome ---------- */

function baseScales(opts = {}) {
    const muted = cssVar('--text-muted');
    const grid = cssVar('--grid');
    return {
        x: {
            grid: { display: !!opts.xGrid, color: grid },
            border: { color: cssVar('--baseline') },
            ticks: { color: muted, font: { size: 11 } },
            stacked: !!opts.stacked,
        },
        y: {
            grid: { display: opts.yGrid !== false, color: grid },
            border: { display: false },
            ticks: { color: muted, font: { size: 11 } },
            stacked: !!opts.stacked,
            beginAtZero: true,
        },
    };
}

function tooltipStyle() {
    return {
        backgroundColor: cssVar('--surface-1'),
        titleColor: cssVar('--text-primary'),
        bodyColor: cssVar('--text-secondary'),
        borderColor: cssVar('--grid'),
        borderWidth: 1,
        padding: 10,
        cornerRadius: 8,
        callbacks: {
            label: ctx => ` ${ctx.dataset.label ? ctx.dataset.label + ': ' : ''}${euros(ctx.parsed.x !== undefined && ctx.chart.options.indexAxis === 'y' ? ctx.parsed.x : ctx.parsed.y)}`,
        },
    };
}

/* Draw the value at the tip of each horizontal bar (selective direct labels). */
const tipLabels = {
    id: 'tipLabels',
    afterDatasetsDraw(chart) {
        if (chart.options.indexAxis !== 'y') return;
        const { ctx } = chart;
        ctx.save();
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillStyle = cssVar('--text-secondary');
        ctx.textBaseline = 'middle';
        chart.getDatasetMeta(0).data.forEach((bar, i) => {
            const v = chart.data.datasets[0].data[i];
            ctx.fillText(euros(v, 0), bar.x + 6, bar.y);
        });
        ctx.restore();
    },
};

function makeChart(key, canvasId, config) {
    if (charts[key]) charts[key].destroy();
    charts[key] = new Chart(document.getElementById(canvasId), config);
}

/* ---------- renders ---------- */

const RANGE_NAMES = {
    all: 'All time',
    mtd: 'This month',
    lastMonth: 'Last month',
    last3Months: 'Last 3 months',
    custom: 'Custom range',
};

function renderRangeLabel(receipts) {
    const el = document.getElementById('rangeLabel');
    const { fromIso, toIso } = rangeBounds();
    const dates = receipts.map(r => r.date).sort();
    const start = fromIso || dates[0] || null;
    const end = toIso || dates.at(-1) || null;
    const name = RANGE_NAMES[state.range] || RANGE_NAMES.all;
    if (!start && !end) {
        el.textContent = `${name} · no receipts`;
        return;
    }
    const fmt = d => DATE_FMT.format(new Date(d + 'T12:00:00'));
    const span = start && end ? `${fmt(start)} – ${fmt(end)}` : fmt(start || end);
    el.textContent = `${name} · metrics and charts cover ${span} (${receipts.length} receipts)`;
}

function renderKpis(receipts) {
    const total = receipts.reduce((s, r) => s + r.totalAmount, 0);
    const avg = receipts.length ? total / receipts.length : 0;
    const merchants = new Set(receipts.map(r => r.merchantName)).size;

    const now = new Date();
    const thisKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevKey = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
    const byMonth = sumBy(state.all, r => monthKey(r.date));
    const thisMonth = byMonth.get(thisKey) || 0;
    const prevMonth = byMonth.get(prevKey) || 0;

    let deltaHtml = '<span class="delta flat">no previous month</span>';
    if (prevMonth > 0) {
        const pct = ((thisMonth - prevMonth) / prevMonth) * 100;
        const up = pct > 0;
        deltaHtml = `<span class="delta ${up ? 'bad' : 'good'}">${up ? '▲' : '▼'} ${Math.abs(pct).toFixed(0)}% vs last month</span>`;
    }

    document.getElementById('kpis').innerHTML = `
        <div class="tile"><div class="label">Total spend</div><div class="value">${euros(total, 0)}</div></div>
        <div class="tile"><div class="label">Receipts</div><div class="value">${receipts.length}</div></div>
        <div class="tile"><div class="label">Average receipt</div><div class="value">${euros(avg, 2)}</div></div>
        <div class="tile"><div class="label">This month</div><div class="value">${euros(thisMonth, 0)}</div>${deltaHtml}</div>
        <div class="tile"><div class="label">Merchants</div><div class="value">${merchants}</div></div>`;
}

function renderInsights(receipts) {
    const ul = document.getElementById('insights');
    if (!receipts.length) {
        ul.innerHTML = '<li>No receipts in the selected range.</li>';
        return;
    }
    const total = receipts.reduce((s, r) => s + r.totalAmount, 0);
    const insights = [];

    const byCat = [...sumBy(receipts, r => r.category).entries()].sort((a, b) => b[1] - a[1]);
    const [topCat, topCatVal] = byCat[0];
    insights.push(`<strong>${topCat}</strong> is the biggest category: <strong>${euros(topCatVal, 0)}</strong> (${((topCatVal / total) * 100).toFixed(0)}% of spend).`);

    const byMonth = sumBy(receipts, r => monthKey(r.date));
    const months = monthRange(receipts);
    if (months.length >= 2) {
        const lastM = months[months.length - 1];
        const prevM = months[months.length - 2];
        const a = byMonth.get(prevM) || 0;
        const b = byMonth.get(lastM) || 0;
        if (a > 0) {
            const pct = ((b - a) / a) * 100;
            insights.push(`${monthLabel(lastM)} spend is <strong>${Math.abs(pct).toFixed(0)}% ${pct >= 0 ? 'higher' : 'lower'}</strong> than ${monthLabel(prevM)} (${euros(b, 0)} vs ${euros(a, 0)}).`);
        }
    }

    const visitCounts = new Map();
    receipts.forEach(r => visitCounts.set(r.merchantName, (visitCounts.get(r.merchantName) || 0) + 1));
    const [topVisits, visits] = [...visitCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const bySpendMerchant = [...sumBy(receipts, r => r.merchantName).entries()].sort((a, b) => b[1] - a[1])[0];
    insights.push(`Most visited merchant: <strong>${topVisits}</strong> (${visits} receipts); biggest by spend: <strong>${bySpendMerchant[0]}</strong> (${euros(bySpendMerchant[1], 0)}).`);

    const biggest = receipts.reduce((m, r) => (r.totalAmount > m.totalAmount ? r : m));
    insights.push(`Largest single receipt: <strong>${euros(biggest.totalAmount)}</strong> at ${biggest.merchantName} on ${DATE_FMT.format(new Date(biggest.date + 'T12:00:00'))}.`);

    const days = new Set(receipts.map(r => r.date)).size;
    const spanDays = Math.max(1, Math.round((new Date(receipts.map(r => r.date).sort().at(-1)) - new Date(receipts.map(r => r.date).sort()[0])) / 86400000) + 1);
    insights.push(`Average of <strong>${euros(total / spanDays, 2)}</strong> per day across ${spanDays} days (purchases on ${days} of them).`);

    const dows = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dowTotals = new Map();
    receipts.forEach(r => {
        const d = dows[new Date(r.date + 'T12:00:00').getDay()];
        dowTotals.set(d, (dowTotals.get(d) || 0) + r.totalAmount);
    });
    const [topDow, dowVal] = [...dowTotals.entries()].sort((a, b) => b[1] - a[1])[0];
    insights.push(`<strong>${topDow}</strong> is the most expensive day of the week (${euros(dowVal, 0)} total).`);

    const nonEuro = receipts.filter(r => r.currency !== '€').length;
    if (nonEuro) {
        insights.push(`${nonEuro} receipts use a non-€ currency symbol — their amounts are aggregated as-is, so treat totals as approximate.`);
    }

    ul.innerHTML = insights.map(t => `<li>${t}</li>`).join('');
}

function renderTableView(id, headers, rows) {
    const el = document.getElementById(id);
    el.innerHTML = `<div class="table-scroll"><table class="data-table"><thead><tr>${headers.map((h, i) => `<th${i === headers.length - 1 ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i === r.length - 1 ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function renderMonthlyChart(receipts) {
    const months = monthRange(receipts);
    const byMonth = sumBy(receipts, r => monthKey(r.date));
    const data = months.map(m => byMonth.get(m) || 0);

    makeChart('monthly', 'monthlyChart', {
        type: 'bar',
        data: {
            labels: months.map(monthLabel),
            datasets: [{
                data,
                backgroundColor: cssVar('--series-1'),
                maxBarThickness: 24,
                borderRadius: 4,
                borderSkipped: 'start',
            }],
        },
        options: {
            maintainAspectRatio: false,
            plugins: { legend: { display: false }, tooltip: tooltipStyle() },
            scales: baseScales(),
        },
    });
    renderTableView('monthly-table', ['Month', 'Spend'], months.map((m, i) => [monthLabel(m), euros(data[i])]));
}

function renderCategoryChart(receipts) {
    const entries = [...sumBy(receipts, r => r.category).entries()].sort((a, b) => b[1] - a[1]);
    makeChart('category', 'categoryChart', {
        type: 'bar',
        data: {
            labels: entries.map(e => e[0]),
            datasets: [{
                data: entries.map(e => e[1]),
                backgroundColor: cssVar('--series-1'),
                maxBarThickness: 20,
                borderRadius: 4,
                borderSkipped: 'start',
            }],
        },
        options: {
            indexAxis: 'y',
            maintainAspectRatio: false,
            layout: { padding: { right: 56 } },
            plugins: { legend: { display: false }, tooltip: tooltipStyle() },
            scales: {
                x: { ...baseScales().x, grid: { display: true, color: cssVar('--grid') }, beginAtZero: true },
                y: { ...baseScales().y, grid: { display: false } },
            },
        },
        plugins: [tipLabels],
    });
    renderTableView('category-table', ['Category', 'Receipts', 'Spend'],
        entries.map(([cat, val]) => [cat, receipts.filter(r => r.category === cat).length, euros(val)]));
}

function renderMerchantsChart(receipts) {
    const entries = [...sumBy(receipts, r => r.merchantName).entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    makeChart('merchants', 'merchantsChart', {
        type: 'bar',
        data: {
            labels: entries.map(e => e[0]),
            datasets: [{
                data: entries.map(e => e[1]),
                backgroundColor: cssVar('--series-1'),
                maxBarThickness: 20,
                borderRadius: 4,
                borderSkipped: 'start',
            }],
        },
        options: {
            indexAxis: 'y',
            maintainAspectRatio: false,
            layout: { padding: { right: 56 } },
            plugins: { legend: { display: false }, tooltip: tooltipStyle() },
            scales: {
                x: { ...baseScales().x, grid: { display: true, color: cssVar('--grid') }, beginAtZero: true },
                y: { ...baseScales().y, grid: { display: false } },
            },
        },
        plugins: [tipLabels],
    });
    renderTableView('merchants-table', ['Merchant', 'Receipts', 'Spend'],
        entries.map(([m, val]) => [m, receipts.filter(r => r.merchantName === m).length, euros(val)]));
}

function renderMixChart(receipts) {
    const months = monthRange(receipts);
    const topCats = [...categorySlots.keys()];
    const catOf = r => (categorySlots.has(r.category) ? r.category : 'Other');
    const series = [...topCats, 'Other'];

    const totals = new Map(); // `${cat}|${month}` -> sum
    receipts.forEach(r => {
        const k = `${catOf(r)}|${monthKey(r.date)}`;
        totals.set(k, (totals.get(k) || 0) + r.totalAmount);
    });

    const surface = cssVar('--surface-1');
    const datasets = series
        .map(cat => ({
            label: cat,
            data: months.map(m => totals.get(`${cat}|${m}`) || 0),
            backgroundColor: cat === 'Other' ? cssVar('--other-gray') : categoryColor(cat),
            maxBarThickness: 24,
            borderColor: surface,
            borderWidth: 1,
        }))
        .filter(ds => ds.data.some(v => v > 0));

    makeChart('mix', 'mixChart', {
        type: 'bar',
        data: { labels: months.map(monthLabel), datasets },
        options: {
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { color: cssVar('--text-secondary'), boxWidth: 10, boxHeight: 10, font: { size: 11 } },
                },
                tooltip: tooltipStyle(),
            },
            scales: baseScales({ stacked: true }),
        },
    });
    renderTableView('mix-table', ['Month', ...datasets.map(d => d.label)],
        months.map((m, i) => [monthLabel(m), ...datasets.map(d => euros(d.data[i]))]));
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function receiptDetailHtml(r) {
    const items = r.items.length
        ? `<table class="data-table items-table">
             <thead><tr><th>Item</th><th class="num">Price</th></tr></thead>
             <tbody>${r.items.map(it => `<tr><td>${escapeHtml(it.name || '—')}</td><td class="num">${(Number(it.price) || 0).toLocaleString('pt-PT', { minimumFractionDigits: 2 })} ${escapeHtml(r.currency)}</td></tr>`).join('')}</tbody>
           </table>`
        : '<p class="meta">No line items were captured for this receipt.</p>';
    const itemsSum = r.items.reduce((s, it) => s + (Number(it.price) || 0), 0);
    const diff = r.totalAmount - itemsSum;
    const reconcile = r.items.length
        ? `<span class="meta">Items sum to ${itemsSum.toLocaleString('pt-PT', { minimumFractionDigits: 2 })} ${escapeHtml(r.currency)}${Math.abs(diff) > 0.01 ? ` · ${diff > 0 ? '+' : ''}${diff.toLocaleString('pt-PT', { minimumFractionDigits: 2 })} vs receipt total` : ' · matches the receipt total'}</span>`
        : '';
    return `
        <div class="receipt-detail">
            ${items}
            <div class="receipt-detail-meta">
                ${reconcile}
                <span class="meta">Receipt ID: ${escapeHtml(r.id || '—')}</span>
                ${r.timestamp ? `<span class="meta">Captured: ${new Date(r.timestamp).toLocaleString('pt-PT')}</span>` : ''}
            </div>
        </div>`;
}

function renderRecent(receipts) {
    let rows = [...receipts].sort((a, b) =>
        b.date.localeCompare(a.date) || (b.timestamp || 0) - (a.timestamp || 0));
    const total = rows.length;
    if (!state.showAll) rows = rows.slice(0, 15);

    document.querySelector('#recentTable tbody').innerHTML = rows.map(r => `
        <tr class="receipt-row" data-id="${escapeHtml(r.id)}" tabindex="0" role="button" aria-expanded="false">
            <td class="chevron">▸</td>
            <td>${DATE_FMT.format(new Date(r.date + 'T12:00:00'))}</td>
            <td>${escapeHtml(r.merchantName)}</td>
            <td>${escapeHtml(r.category)}</td>
            <td>${r.items.length}</td>
            <td>${r.tags.map(t => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}</td>
            <td class="num">${r.totalAmount.toLocaleString('pt-PT', { minimumFractionDigits: 2 })} ${escapeHtml(r.currency)}</td>
        </tr>`).join('');

    document.getElementById('recentCount').textContent = `showing ${rows.length} of ${total}`;
    document.getElementById('showAllBtn').textContent = state.showAll ? 'Show fewer' : 'Show all';
}

function toggleReceiptRow(row) {
    const open = row.getAttribute('aria-expanded') === 'true';
    const next = row.nextElementSibling;
    if (next && next.classList.contains('detail-row')) next.remove();
    row.setAttribute('aria-expanded', String(!open));
    row.querySelector('.chevron').textContent = open ? '▸' : '▾';
    if (!open) {
        const r = state.all.find(x => x.id === row.dataset.id);
        if (!r) return;
        const tr = document.createElement('tr');
        tr.className = 'detail-row';
        tr.innerHTML = `<td colspan="7">${receiptDetailHtml(r)}</td>`;
        row.after(tr);
    }
}

function renderProductSearch(receipts) {
    const card = document.getElementById('productResults');
    const q = state.search.trim().toLowerCase();
    if (!q) {
        card.hidden = true;
        return;
    }

    // Item-level aggregation: every line item whose name matches the search,
    // across the receipts in the current filter slice.
    const groups = new Map(); // lowercased name -> { name, count, total }
    for (const r of receipts) {
        for (const it of r.items) {
            const name = (it.name || '').trim();
            if (!name || !name.toLowerCase().includes(q)) continue;
            const key = name.toLowerCase();
            const g = groups.get(key) || { name, count: 0, total: 0 };
            g.count += 1;
            g.total += Number(it.price) || 0;
            groups.set(key, g);
        }
    }

    card.hidden = false;
    document.getElementById('productQuery').textContent = state.search.trim();
    const body = document.getElementById('productResultsBody');

    if (!groups.size) {
        document.getElementById('productTotal').textContent = '';
        body.innerHTML = '<p class="meta">No products match this search — results below are matching by merchant, category or tag instead.</p>';
        return;
    }

    const rows = [...groups.values()].sort((a, b) => b.total - a.total);
    const grandTotal = rows.reduce((s, g) => s + g.total, 0);
    const grandCount = rows.reduce((s, g) => s + g.count, 0);
    document.getElementById('productTotal').textContent =
        `${grandCount}× · ${euros(grandTotal)}`;

    body.innerHTML = `
        <table class="data-table">
            <thead><tr><th>Product</th><th class="num">Times bought</th><th class="num">Avg price</th><th class="num">Total</th></tr></thead>
            <tbody>${rows.map(g => `
                <tr>
                    <td>${escapeHtml(g.name)}</td>
                    <td class="num">${g.count}</td>
                    <td class="num">${euros(g.total / g.count)}</td>
                    <td class="num">${euros(g.total)}</td>
                </tr>`).join('')}
            </tbody>
        </table>`;
}

function renderAll() {
    const receipts = filteredReceipts();
    renderRangeLabel(receipts);
    renderProductSearch(receipts);
    renderKpis(receipts);
    renderInsights(receipts);
    renderMonthlyChart(receipts);
    renderCategoryChart(receipts);
    renderMerchantsChart(receipts);
    renderMixChart(receipts);
    renderRecent(receipts);
}

/* ---------- data load & events ---------- */

function showError(msg) {
    const el = document.getElementById('error');
    el.textContent = msg;
    el.hidden = false;
    setTimeout(() => { el.hidden = true; }, 8000);
}

async function loadData() {
    const metaEl = document.getElementById('meta');
    metaEl.textContent = 'Loading data from Google Drive…';
    try {
        const res = await fetch('/api/dashboard');
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || res.statusText);

        state.all = body.receipts;
        state.meta = body;
        assignCategorySlots();

        const cats = [...new Set(state.all.map(r => r.category))].sort();
        const tags = [...new Set(state.all.flatMap(r => r.tags))].sort();
        document.getElementById('categoryFilter').innerHTML =
            '<option value="">All categories</option>' + cats.map(c => `<option${c === state.category ? ' selected' : ''}>${c}</option>`).join('');
        state.tags = state.tags.filter(t => tags.includes(t));
        renderTagMenu(tags);

        const modified = body.fileModifiedTime ? new Date(body.fileModifiedTime).toLocaleString('pt-PT') : 'unknown';
        metaEl.textContent = `${state.all.length} receipts · receipts_backup.json updated ${modified}${body.stale ? ' · OFFLINE COPY (Drive unreachable)' : ''}`;

        renderAll();
    } catch (err) {
        metaEl.textContent = 'Failed to load data.';
        showError(err.message);
    }
}

document.getElementById('rangeGroup').addEventListener('click', e => {
    const btn = e.target.closest('button[data-range]');
    if (!btn) return;
    state.range = btn.dataset.range;
    state.from = '';
    state.to = '';
    document.getElementById('fromDate').value = '';
    document.getElementById('toDate').value = '';
    document.getElementById('clearDates').hidden = true;
    document.querySelectorAll('#rangeGroup button').forEach(b => b.classList.toggle('active', b === btn));
    renderAll();
});

function onCustomDateChange() {
    state.from = document.getElementById('fromDate').value;
    state.to = document.getElementById('toDate').value;
    const hasCustom = Boolean(state.from || state.to);
    document.getElementById('clearDates').hidden = !hasCustom;
    if (hasCustom) {
        state.range = 'custom';
        document.querySelectorAll('#rangeGroup button').forEach(b => b.classList.remove('active'));
    } else {
        state.range = 'all';
        document.querySelectorAll('#rangeGroup button').forEach(b => b.classList.toggle('active', b.dataset.range === 'all'));
    }
    renderAll();
}
document.getElementById('fromDate').addEventListener('change', onCustomDateChange);
document.getElementById('toDate').addEventListener('change', onCustomDateChange);
document.getElementById('clearDates').addEventListener('click', () => {
    document.getElementById('fromDate').value = '';
    document.getElementById('toDate').value = '';
    onCustomDateChange();
});
document.getElementById('categoryFilter').addEventListener('change', e => { state.category = e.target.value; renderAll(); });

/* ---- tag multi-select ---- */

function renderTagMenu(tags) {
    const menu = document.getElementById('tagFilterMenu');
    menu.innerHTML = tags.length
        ? '<button type="button" class="multi-select-clear" id="tagFilterClear">Clear selection</button>' +
          tags.map(t => `
            <label class="multi-select-item">
                <input type="checkbox" value="${escapeHtml(t)}"${state.tags.includes(t) ? ' checked' : ''}>
                <span>${escapeHtml(t)}</span>
            </label>`).join('')
        : '<p class="meta multi-select-empty">No tags found.</p>';
    updateTagButton();
}

function updateTagButton() {
    const btn = document.getElementById('tagFilterBtn');
    const n = state.tags.length;
    btn.textContent = n === 0 ? 'All tags' : n === 1 ? state.tags[0] : `${n} tags`;
    btn.classList.toggle('has-selection', n > 0);
}

document.getElementById('tagFilterBtn').addEventListener('click', () => {
    const menu = document.getElementById('tagFilterMenu');
    menu.hidden = !menu.hidden;
    document.getElementById('tagFilterBtn').setAttribute('aria-expanded', String(!menu.hidden));
});

document.getElementById('tagFilterMenu').addEventListener('change', e => {
    if (e.target.type !== 'checkbox') return;
    const t = e.target.value;
    state.tags = e.target.checked ? [...state.tags, t] : state.tags.filter(x => x !== t);
    updateTagButton();
    renderAll();
});

document.getElementById('tagFilterMenu').addEventListener('click', e => {
    if (!e.target.closest('#tagFilterClear')) return;
    state.tags = [];
    document.querySelectorAll('#tagFilterMenu input:checked').forEach(cb => { cb.checked = false; });
    updateTagButton();
    renderAll();
});

document.addEventListener('click', e => {
    const menu = document.getElementById('tagFilterMenu');
    if (menu.hidden || e.target.closest('#tagFilterWrap')) return;
    menu.hidden = true;
    document.getElementById('tagFilterBtn').setAttribute('aria-expanded', 'false');
});
document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const menu = document.getElementById('tagFilterMenu');
    if (menu.hidden) return;
    menu.hidden = true;
    document.getElementById('tagFilterBtn').setAttribute('aria-expanded', 'false');
});
document.getElementById('refreshBtn').addEventListener('click', () => loadData());
let searchDebounce = null;
document.getElementById('receiptSearch').addEventListener('input', e => {
    state.search = e.target.value;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(renderAll, 200);
});
document.getElementById('showAllBtn').addEventListener('click', () => {
    state.showAll = !state.showAll;
    renderRecent(filteredReceipts());
});
document.querySelector('#recentTable tbody').addEventListener('click', e => {
    const row = e.target.closest('tr.receipt-row');
    if (row) toggleReceiptRow(row);
});
document.querySelector('#recentTable tbody').addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('tr.receipt-row');
    if (row) { e.preventDefault(); toggleReceiptRow(row); }
});

document.getElementById('themeBtn').addEventListener('click', () => {
    const root = document.documentElement;
    const osDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const current = root.dataset.theme || (osDark ? 'dark' : 'light');
    root.dataset.theme = current === 'dark' ? 'light' : 'dark';
    renderAll(); // charts re-read CSS variables
});
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!document.documentElement.dataset.theme) renderAll();
});

document.querySelectorAll('.table-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
        const el = document.getElementById(`${btn.dataset.chart}-table`);
        el.hidden = !el.hidden;
        btn.textContent = el.hidden ? 'Table' : 'Hide table';
    });
});

Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", sans-serif';
loadData();
