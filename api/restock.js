import clientPromise from '../lib/db.js';
import { checkRateLimit, expirePendingOrders, normalizeWhatsapp } from '../lib/orders.js';
import { publicProduct } from '../lib/products.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^62\d{8,13}$/;

// Satu function untuk ketiga rute restock (request/status/notify) karena
// paket Vercel Hobby hanya mengizinkan 12 function per deployment.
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

    const action = String((req.query && req.query.action) || req.body?.action || '').trim();

    try {
        const client = await clientPromise;
        const db = client.db(process.env.DB_NAME || 'lekszystore');

        if (action === 'request') return await requestRestock(db, req, res);
        if (action === 'status') return await restockStatus(db, req, res);
        if (action === 'notify') return await notifyRestock(db, req, res);
        return res.status(400).json({ error: 'Action tidak dikenali.' });
    } catch (error) {
        console.error('Restock error:', error);
        return res.status(500).json({ error: 'Gagal memproses permintaan restock.' });
    }
}

async function requestRestock(db, req, res) {
    if (!(await checkRateLimit(db, req, 'restock', 10))) {
        return res.status(429).json({ error: 'Terlalu banyak percobaan. Silakan coba lagi dalam 15 menit.' });
    }

    const productId = Number(req.body?.productId);
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = normalizeWhatsapp(req.body?.phone);

    if (!Number.isSafeInteger(productId) || productId <= 0) {
        return res.status(400).json({ error: 'Produk tidak valid.' });
    }
    if (!EMAIL.test(email) || email.length > 160) {
        return res.status(400).json({ error: 'Masukkan email yang valid.' });
    }
    if (phone && !PHONE.test(phone)) {
        return res.status(400).json({ error: 'Nomor WhatsApp tidak valid.' });
    }

    const product = await db.collection('products').findOne({ id: productId }, { projection: { id: 1, name: 1, stock: 1 } });
    if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan.' });
    if (Number(product.stock) > 0) {
        return res.status(409).json({ error: 'Stok produk ini sedang tersedia. Silakan pesan langsung.' });
    }

    const collection = db.collection('restock_requests');
    const result = await collection.updateOne(
        { productId, email, status: 'waiting' },
        {
            $setOnInsert: {
                productId,
                productName: String(product.name || ''),
                email,
                phone,
                createdAt: new Date(),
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
}

async function restockStatus(db, req, res) {
    if (!(await checkRateLimit(db, req, 'restock-status', 30))) {
        return res.status(429).json({ error: 'Terlalu banyak permintaan.' });
    }

    const productIds = (Array.isArray(req.body?.productIds) ? req.body.productIds : [])
        .map(Number)
        .filter(id => Number.isSafeInteger(id) && id > 0)
        .slice(0, 50);
    if (!productIds.length) return res.status(200).json({ products: [] });

    // Popup hanya untuk permintaan milik email yang sama di server.
    // Bila tidak cocok, penyaring tetap dilanjutkan agar pengumuman/produk baru tidak terblokir.
    const email = String(req.body?.email || '').trim().toLowerCase();
    let allowed = productIds;
    if (EMAIL.test(email)) {
        const rows = await db.collection('restock_requests')
            .find({ email, productId: { $in: productIds } }, { projection: { productId: 1 } })
            .limit(50)
            .toArray();
        allowed = [...new Set(rows.map(r => r.productId))];
    }

    const products = await db.collection('products')
        .find({ id: { $in: allowed }, stock: { $gt: 0 } }, {
            projection: { _id: 0, id: 1, name: 1, price: 1, image: 1, category: 1, stock: 1, hot: 1, order: 1, createdAt: 1 }
        })
        .toArray();
    return res.status(200).json({ products: products.map(publicProduct) });
}

async function notifyRestock(db, req, res) {
    if (!(await checkRateLimit(db, req, 'restock-notify', 30))) {
        return res.status(429).json({ error: 'Terlalu banyak permintaan.' });
    }
    // Secret, bukan token admin: endpoint ini dipicu cron/eksternal.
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

        if (botToken && ownerId) {
            const lines = [
                '🔔 *Stok kembali*',
                `📦 ${product.name || request.productName}`,
                `👤 ${request.email}`,
                request.phone ? `📱 ${normalizeWhatsapp(request.phone)}` : ''
            ].filter(Boolean);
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
}
