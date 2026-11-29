import clientPromise from '../lib/db.js';
import { checkRateLimit, isCompleted, normalizeWhatsapp, orderAccessMatches } from '../lib/orders.js';

function displayName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Pembeli';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1][0].toUpperCase()}.`;
}

function publicReview(review) {
  return {
    _id: String(review._id),
    customerName: review.displayName || displayName(review.customerName),
    productName: review.productName || '',
    rating: Number(review.rating) || 5,
    message: review.message || '',
    createdAt: review.createdAt
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
    return res.status(200).end();
  }

  try {
    const client = await clientPromise;
    const db = client.db(process.env.DB_NAME || 'lekszystore');
    const reviews = db.collection('reviews');

    // ================================================================
    // GET: testimoni yang sudah disetujui admin (publik)
    // ================================================================
    if (req.method === 'GET') {
      const list = await reviews
        .find({ status: 'approved' })
        .sort({ createdAt: -1 })
        .limit(30)
        .toArray();

      const publicList = list.map(publicReview);
      const average = publicList.length
        ? Math.round((publicList.reduce((sum, item) => sum + item.rating, 0) / publicList.length) * 10) / 10
        : 0;

      return res.status(200).json({ reviews: publicList, total: publicList.length, average });
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    // ================================================================
    // POST: kirim testimoni untuk pesanan yang sudah selesai
    // ================================================================
    if (!(await checkRateLimit(db, req, 'reviews', 8))) {
      return res.status(429).json({ error: 'Terlalu banyak percobaan. Silakan coba lagi nanti.' });
    }

    const transactionId = String(req.body?.transactionId || '').trim();
    const phone = normalizeWhatsapp(req.body?.phone);
    const accessToken = String(req.body?.accessToken || '').trim();
    const rating = Number.parseInt(req.body?.rating, 10);
    const message = String(req.body?.message || '').trim().slice(0, 500);

    if (!/^#?LS-[A-Za-z0-9-]{4,60}$/.test(transactionId) || !/^62\d{8,13}$/.test(phone)) {
      return res.status(400).json({ error: 'Data pesanan tidak valid.' });
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Pilih rating antara 1 sampai 5 bintang.' });
    }
    if (message.length < 5) {
      return res.status(400).json({ error: 'Tulis testimoni minimal 5 karakter.' });
    }

    const order = await db.collection('transactions').findOne({
      transactionId: { $in: transactionId.startsWith('#') ? [transactionId, transactionId.slice(1)] : [transactionId, `#${transactionId}`] },
      'customer.phone': phone
    });

    if (!order) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan. Periksa kembali ID transaksi dan nomor WhatsApp yang dipakai saat memesan.' });
    }
    if (accessToken && !orderAccessMatches(order, accessToken)) {
      return res.status(404).json({ error: 'Akses pesanan tidak cocok. Kosongkan atau gunakan browser yang dipakai saat memesan.' });
    }
    if (!isCompleted(order)) {
      return res.status(400).json({ error: 'Testimoni dapat dikirim setelah pesanan selesai diproses admin.' });
    }

    const existing = await reviews.findOne({ transactionId: order.transactionId });
    if (existing) {
      return res.status(409).json({ error: 'Testimoni untuk pesanan ini sudah pernah dikirim. Terima kasih!' });
    }

    const customerName = String(order.customer?.name || '').trim().slice(0, 80);
    const now = new Date();

    await reviews.insertOne({
      transactionId: order.transactionId,
      productId: order.productId,
      productName: String(order.productName || '').slice(0, 120),
      customerName,
      displayName: displayName(customerName),
      phone,
      rating,
      message,
      status: 'pending',
      source: 'order-status',
      createdAt: now,
      updatedAt: now
    });

    await reviews.createIndex({ transactionId: 1 }, { unique: true }).catch(() => {});
    await reviews.createIndex({ status: 1, createdAt: -1 }).catch(() => {});

    return res.status(201).json({
      success: true,
      message: 'Terima kasih! Testimoni Anda akan tampil setelah disetujui admin.'
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'Testimoni untuk pesanan ini sudah pernah dikirim. Terima kasih!' });
    }
    console.error('Reviews API error:', error);
    return res.status(500).json({ error: 'Gagal memproses testimoni. Silakan coba lagi.' });
  }
}
