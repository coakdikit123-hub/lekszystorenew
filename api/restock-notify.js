import clientPromise from '../lib/db.js';
import { checkRateLimit, expirePendingOrders, normalizeWhatsapp } from '../lib/orders.js';

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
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
        if (!(await checkRateLimit(db, req, 'restock-notify', 30))) {
            return res.status(429).json({ error: 'Terlalu banyak permintaan.' });
        }
        if (!process.env.RESTOCK_SECRET || String(req.headers['x-restock-secret'] || '') !== process.env.RESTOCK_SECRET) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        await expirePendingOrders(db);
        const restocks = db.collection('restock_requests');
        await restocks.createIndex({ productId: 1, status: 1 }).catch(() => {});

        const waiting = await restocks.find({ status: 'waiting' }).sort({ createdAt: 1 }).limit(300).toArray();
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        const ownerId = Number.parseInt(process.env.ADMIN_ID, 10) || 0;

        let notified = 0;
        let skipped = 0;
        for (const request of waiting) {
            const product = await db.collection('products').findOne({ id: request.productId }, { projection: { stock: 1, name: 1 } });
            if (!product || Number(product.stock) <= 0) {
                // Produk dihapus / stok kembali habis: lepaskan antrean agar tidak menggantung.
                await restocks.updateOne({ _id: request._id, status: 'waiting' }, { $set: { status: 'cancelled', notifiedAt: new Date() } });
                continue;
            }

            const lines = [
                '🔔 *Stok kembali*',
                `📦 ${product.name || request.productName}`,
                `👤 ${request.email}`,
                request.phone ? `📱 ${normalizeWhatsapp(request.phone)}` : ''
            ].filter(Boolean);
            if (botToken && ownerId) {
                try {
                    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ chat_id: ownerId, text: lines.join('\n'), parse_mode: 'Markdown' })
                    });
                } catch (error) {
                    console.error('Gagal kirim notifikasi restock:', error);
                    skipped += 1;
                    continue;
                }
            }

            await restocks.updateOne(
                { _id: request._id, status: 'waiting' },
                { $set: { status: 'notified', notifiedAt: new Date() }, $inc: { attempts: 1 } }
            );
            notified += 1;
        }

        return res.status(200).json({ success: true, notified, skipped });
    } catch (error) {
        console.error('Restock notify error:', error);
        return res.status(500).json({ error: 'Gagal memproses notifikasi restock.' });
    }
}
