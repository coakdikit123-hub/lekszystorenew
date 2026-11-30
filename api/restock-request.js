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
        if (!(await checkRateLimit(db, req, 'restock', 10))) {
            return res.status(429).json({ error: 'Terlalu banyak percobaan. Silakan coba lagi dalam 15 menit.' });
        }

        const productId = Number(req.body?.productId);
        const email = String(req.body?.email || '').trim().toLowerCase();
        const phone = normalizeWhatsapp(req.body?.phone);

        if (!Number.isSafeInteger(productId) || productId <= 0) {
            return res.status(400).json({ error: 'Produk tidak valid.' });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
            return res.status(400).json({ error: 'Masukkan email yang valid.' });
        }
        if (phone && !/^62\d{8,13}$/.test(phone)) {
            return res.status(400).json({ error: 'Nomor WhatsApp tidak valid.' });
        }

        const product = await db.collection('products').findOne({ id: productId }, { projection: { id: 1, name: 1, stock: 1 } });
        if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan.' });
        if (Number(product.stock) > 0) {
            return res.status(409).json({ error: 'Stok produk ini sedang tersedia. Silakan pesan langsung.' });
        }

        const collection = db.collection('restock_requests');
        const now = new Date();
        const result = await collection.updateOne(
            { productId, email, status: 'waiting' },
            {
                $setOnInsert: {
                    productId,
                    productName: String(product.name || ''),
                    email,
                    phone,
                    createdAt: now,
                    status: 'waiting',
                    attempts: 0
                }
            },
            { upsert: true }
        );

        await collection.createIndex({ productId: 1, status: 1 }).catch(() => {});
        await collection.createIndex({ email: 1 }).catch(() => {});

        return res.status(result.upsertedCount ? 201 : 200).json({
            success: true,
            alreadyWaiting: result.upsertedCount === 0,
            message: result.upsertedCount
                ? 'Kami kabari lewat email saat stok kembali.'
                : 'Email ini sudah terdaftar untuk notifikasi restock produk ini.'
        });
    } catch (error) {
        console.error('Restock request error:', error);
        return res.status(500).json({ error: 'Gagal menyimpan permintaan. Silakan coba lagi.' });
    }
}
