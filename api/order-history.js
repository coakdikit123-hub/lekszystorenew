import clientPromise from '../lib/db.js';
import { checkRateLimit, expirePendingOrders, normalizeWhatsapp, publicOrder } from '../lib/orders.js';

function tokenKey(transactionId, index) {
    return `${transactionId}:${index}`;
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'POST');
        return res.status(200).end();
    }
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        const client = await clientPromise;
        const db = client.db(process.env.DB_NAME || 'lekszystore');
        if (!(await checkRateLimit(db, req, 'order-history', 10))) {
            return res.status(429).json({ error: 'Terlalu banyak percobaan. Silakan coba lagi dalam 15 menit.' });
        }

        const email = String(req.body?.email || '').trim().toLowerCase();
        const phone = normalizeWhatsapp(req.body?.phone);
        const tokens = req.body?.tokens && typeof req.body.tokens === 'object' ? req.body.tokens : {};

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
            return res.status(400).json({ error: 'Masukkan email yang valid.' });
        }
        if (phone && !/^62\d{8,13}$/.test(phone)) {
            return res.status(400).json({ error: 'Nomor WhatsApp tidak valid.' });
        }

        // Riwayat hanya diberikan untuk pesanan yang token aksesnya sudah
        // dimiliki browser ini saat checkout. Peran email/WA sebagai penyaring.
        const idPattern = /^#?LS-[A-Za-z0-9-]{4,60}$/;
        const ids = Object.keys(tokens).filter(id => idPattern.test(id)).slice(0, 100);
        if (!ids.length) {
            return res.status(200).json({ orders: [], unmatched: [] });
        }
        const variants = new Set();
        ids.forEach(id => {
            variants.add(id);
            variants.add(id.startsWith('#') ? id.slice(1) : `#${id}`);
        });

        await expirePendingOrders(db);
        const owned = await db.collection('transactions')
            .find({ transactionId: { $in: [...variants] } })
            .sort({ createdAt: -1 })
            .limit(100)
            .toArray();

        const { orderAccessMatches } = await import('../lib/orders.js');
        const orders = [];
        const unmatched = [];
        for (const order of owned) {
            const submitted = tokens[tokenKey(order.transactionId, 0)] ?? tokens[order.transactionId] ?? tokens[order.transactionId.replace(/^#/, '')];
            if (!orderAccessMatches(order, submitted)) {
                unmatched.push(order.transactionId);
                continue;
            }
            const customer = order.customer || {};
            const emailMatches = String(customer.email || '').trim().toLowerCase() === email;
            const phoneMatches = phone && normalizeWhatsapp(customer.phone) === phone;
            if (!emailMatches && !phoneMatches) continue;
            orders.push({ ...publicOrder(order), hasReview: false });
        }

        if (orders.length) {
            const reviewed = await db.collection('reviews')
                .find({ transactionId: { $in: orders.map(o => o.transactionId) } }, { projection: { transactionId: 1 } })
                .toArray();
            const reviewedIds = new Set(reviewed.map(r => r.transactionId));
            orders.forEach(o => { o.hasReview = reviewedIds.has(o.transactionId); });
        }

        return res.status(200).json({ orders, unmatched });
    } catch (error) {
        console.error('Order history error:', error);
        return res.status(500).json({ error: 'Gagal memuat riwayat pesanan. Silakan coba lagi.' });
    }
}
