import clientPromise from '../lib/db.js';
import { checkRateLimit } from '../lib/orders.js';
import { publicProduct } from '../lib/products.js';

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
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            const rows = await db.collection('restock_requests')
                .find({ email, productId: { $in: productIds } }, { projection: { productId: 1 } })
                .limit(50)
                .toArray();
            allowed = [...new Set(rows.map(r => r.productId))];
        }

        const products = await db.collection('products')
            .find({ id: { $in: allowed }, stock: { $gt: 0 } }, { projection: { _id: 0, id: 1, name: 1, price: 1, image: 1, category: 1, stock: 1, hot: 1, order: 1, createdAt: 1 } })
            .toArray();
        return res.status(200).json({ products: products.map(publicProduct) });
    } catch (error) {
        console.error('Restock status error:', error);
        return res.status(500).json({ error: 'Gagal memeriksa status stok.' });
    }
}
