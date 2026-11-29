import clientPromise from '../lib/db.js';
import { checkRateLimit, expirePendingOrders, normalizeWhatsapp, orderAccessMatches, publicOrder } from '../lib/orders.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const client = await clientPromise;
    const db = client.db(process.env.DB_NAME || 'lekszystore');
    if (!(await checkRateLimit(db, req, 'order-status', 15))) {
      return res.status(429).json({ error: 'Terlalu banyak percobaan. Silakan coba lagi dalam 15 menit.' });
    }
    const transactionId = String(req.body?.transactionId || '').trim();
    const phone = normalizeWhatsapp(req.body?.phone);
    const accessToken = String(req.body?.accessToken || '').trim();
    if (!/^#?LS-[A-Za-z0-9-]{4,60}$/.test(transactionId) || !/^62\d{8,13}$/.test(phone)) {
      return res.status(400).json({ error: 'Masukkan ID transaksi dan nomor WhatsApp yang valid.' });
    }
    await expirePendingOrders(db);
    const order = await db.collection('transactions').findOne({ transactionId, 'customer.phone': phone });
    if (!order || !orderAccessMatches(order, accessToken)) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan. Periksa kembali ID transaksi, WhatsApp, dan gunakan browser yang dipakai saat memesan.' });
    }
    const review = await db.collection('reviews').findOne(
      { transactionId: order.transactionId },
      { projection: { _id: 1 } }
    );
    return res.status(200).json({ order: { ...publicOrder(order), hasReview: Boolean(review) } });
  } catch (error) {
    console.error('Order status error:', error);
    return res.status(500).json({ error: 'Gagal memeriksa pesanan. Silakan coba lagi.' });
  }
}
