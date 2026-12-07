require('dotenv').config();
const path = require('path');
const express = require('express');
const { loadDatabase } = require('./src/driveService');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/chart.js', express.static(
    path.join(__dirname, 'node_modules', 'chart.js', 'dist', 'chart.umd.js')
));

// Parse "DD/MM/YYYY" into an ISO date, falling back to the capture timestamp.
function toIsoDate(receipt) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(receipt.date || '');
    if (m) {
        const [, d, mo, y] = m.map(Number);
        if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
            return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
    }
    if (receipt.timestamp) {
        return new Date(receipt.timestamp).toISOString().slice(0, 10);
    }
    return null;
}

app.get('/api/dashboard', async (req, res) => {
    try {
        const result = await loadDatabase({ force: req.query.refresh === '1' });
        const db = result.data || {};
        const receipts = (db.receipts || [])
            .map(r => ({
                id: r.id,
                merchantName: (r.merchantName || 'Unknown').trim(),
                date: toIsoDate(r),
                totalAmount: Number(r.totalAmount) || 0,
                currency: r.currency || '€',
                category: r.category || 'Uncategorized',
                items: Array.isArray(r.items) ? r.items : [],
                tags: Array.isArray(r.tags) ? r.tags : [],
                timestamp: r.timestamp || null,
            }))
            .filter(r => r.date);

        res.json({
            exportedAt: db.exportedAt || null,
            receiptCount: db.receiptCount ?? receipts.length,
            fetchedAt: new Date(result.fetchedAt).toISOString(),
            fileModifiedTime: result.fileMeta?.modifiedTime || null,
            stale: result.stale || false,
            receipts,
        });
    } catch (err) {
        console.error('Dashboard error:', err.message);
        res.status(502).json({ error: `Could not load data from Google Drive: ${err.message}` });
    }
});

app.listen(PORT, () => {
    console.log(`Receipts dashboard running at http://localhost:${PORT}`);
});
