import clientPromise from '../lib/db.js';
import { checkRateLimit, normalizeWhatsapp } from '../lib/orders.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(200).end();
  }

  try {
    const client = await clientPromise;
    const db = client.db(process.env.DB_NAME || 'lekszystore');

    if (req.method === 'GET') {
      const transactionId = String(req.query.transactionId || '').trim();
      const phone = normalizeWhatsapp(req.query.phone);
      if (!/^#?LS-[A-Za-z0-9-]{4,60}$/.test(transactionId) || !/^62\d{8,13}$/.test(phone)) {
        return res.status(400).json({ error: 'ID transaksi atau nomor WhatsApp tidak valid.' });
      }
      const claims = await db.collection('warranty_claims')
        .find({ transactionId, phone })
        .sort({ createdAt: -1 })
        .toArray();
      const order = await db.collection('transactions').findOne(
        { transactionId, 'customer.phone': phone },
        { projection: { transactionId: 1, productName: 1, status: 1, createdAt: 1 } }
      );
      if (!order && !claims.length) {
        return res.status(404).json({ error: 'Pesanan atau klaim tidak ditemukan. Periksa ID transaksi dan nomor WhatsApp.' });
      }
      return res.status(200).json({
        order: order ? {
          transactionId: order.transactionId,
          productName: order.productName,
          status: order.status,
          createdAt: order.createdAt
        } : null,
        claims: claims.map(c => ({
          id: String(c._id),
          issueType: c.issueType,
          description: c.description,
          status: c.status,
          adminNote: c.adminNote || '',
          createdAt: c.createdAt,
          updatedAt: c.updatedAt
        }))
      });
    }

    if (req.method === 'POST') {
      if (!(await checkRateLimit(db, req, 'warranty', 10))) {
        return res.status(429).json({ error: 'Terlalu banyak percobaan. Silakan coba lagi dalam 15 menit.' });
      }
      const transactionId = String(req.body?.transactionId || '').trim();
      const phone = normalizeWhatsapp(req.body?.phone);
      const issueType = String(req.body?.issueType || '').trim();
      const description = String(req.body?.description || '').trim();

      if (!/^#?LS-[A-Za-z0-9-]{4,60}$/.test(transactionId) || !/^62\d{8,13}$/.test(phone)) {
        return res.status(400).json({ error: 'ID transaksi atau nomor WhatsApp tidak valid.' });
      }
      const allowedTypes = ['expired', 'login_error', 'downgrade', 'other'];
      if (!allowedTypes.includes(issueType)) {
        return res.status(400).json({ error: 'Jenis kendala tidak valid.' });
      }
      if (description.length < 5 || description.length > 500) {
        return res.status(400).json({ error: 'Deskripsi kendala harus 5–500 karakter.' });
      }

      const order = await db.collection('transactions').findOne(
        { transactionId, 'customer.phone': phone },
        { projection: { transactionId: 1, productName: 1, status: 1 } }
      );
      if (!order) {
        return res.status(404).json({ error: 'Pesanan tidak ditemukan. Periksa ID transaksi dan nomor WhatsApp.' });
      }
      if (!['completed', 'paid'].includes(order.status)) {
        return res.status(409).json({ error: 'Klaim garansi hanya tersedia untuk pesanan yang sudah selesai.' });
      }

      const now = new Date();
      const result = await db.collection('warranty_claims').insertOne({
        transactionId,
        phone,
        productName: order.productName,
        issueType,
        description,
        status: 'open',
        adminNote: '',
        createdAt: now,
        updatedAt: now
      });

      const botToken = process.env.TELEGRAM_BOT_TOKEN;
      const ownerId = Number.parseInt(process.env.ADMIN_ID, 10) || 0;
      if (botToken && ownerId) {
        const msg = [
          '🔧 *Klaim Garansi Baru*',
          `🆔 ID Transaksi: ${transactionId}`,
          `📦 Produk: ${order.productName}`,
          `📌 Kendala: ${issueType}`,
          `📝 Deskripsi: ${description}`,
          'Cek di panel admin untuk diproses.'
        ].join('\n');
        try {
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: ownerId, text: msg, parse_mode: 'Markdown' })
          });
        } catch (e) { console.error('Gagal notifikasi klaim garansi:', e); }
      }

      return res.status(201).json({ success: true, id: String(result.insertedId) });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Warranty error:', error);
    return res.status(500).json({ error: 'Gagal memproses klaim garansi. Silakan coba lagi.' });
  }
}
