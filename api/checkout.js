import clientPromise from '../lib/db.js';
import { checkRateLimit, expirePendingOrders, generateOrderAccessToken, generateTransactionId, getOrderTotal, hashOrderAccessToken, normalizeWhatsapp, orderAccessMatches } from '../lib/orders.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const client = await clientPromise;
    const db = client.db(process.env.DB_NAME || 'lekszystore');
    if (!(await checkRateLimit(db, req, 'checkout', 12))) {
      return res.status(429).json({ error: 'Terlalu banyak percobaan. Silakan coba lagi dalam 15 menit.' });
    }
    await expirePendingOrders(db);
    await db.collection('transactions').createIndex({ transactionId: 1 }, { unique: true }).catch(() => {});

    const productId = Number(req.body?.productId);
    const quantity = Number(req.body?.quantity ?? 1);
    const requestedId = String(req.body?.transactionId || '').trim();
    const requestedAccessToken = String(req.body?.accessToken || '').trim();
    const customer = req.body?.customer || {};
    const name = String(customer.name || '').trim();
    const email = String(customer.email || '').trim().toLowerCase();
    const phone = normalizeWhatsapp(customer.phone);

    if (!Number.isSafeInteger(productId) || productId <= 0) {
      return res.status(400).json({ error: 'ID produk tidak valid' });
    }
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20) {
      return res.status(400).json({ error: 'Jumlah pesanan harus antara 1 dan 20' });
    }
    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({ error: 'Nama pembeli wajib diisi dengan benar' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      return res.status(400).json({ error: 'Alamat email tidak valid' });
    }
    if (!/^62\d{8,13}$/.test(phone)) {
      return res.status(400).json({ error: 'Nomor WhatsApp tidak valid' });
    }
    if (requestedId && !/^#?LS-[A-Za-z0-9-]{4,60}$/.test(requestedId)) {
      return res.status(400).json({ error: 'ID transaksi tidak valid' });
    }

    const existing = requestedId ? await db.collection('transactions').findOne({ transactionId: requestedId }) : null;
    if (existing) {
      if (existing.customer?.phone !== phone || existing.customer?.email !== email || existing.productId !== productId || existing.quantity !== quantity) {
        return res.status(409).json({ error: 'ID pesanan sudah digunakan. Muat ulang halaman lalu coba lagi.' });
      }
      if (['expired', 'cancelled', 'rejected', 'completed', 'paid'].includes(existing.status)) {
        return res.status(409).json({ error: 'Pesanan ini sudah tidak aktif. Silakan buat pesanan baru.' });
      }
      if (!orderAccessMatches(existing, requestedAccessToken)) {
        return res.status(409).json({ error: 'Akses pesanan tidak cocok. Gunakan browser yang dipakai saat memesan.' });
      }
      return res.status(200).json({
        success: true,
        transactionId: existing.transactionId,
        accessToken: requestedAccessToken || null,
        total: getOrderTotal(existing),
        quantity: existing.quantity,
        status: existing.status,
        paymentProofUploaded: Boolean(existing.paymentProofUploadedAt),
        duplicate: true
      });
    }

    const product = await db.collection('products').findOne({ id: productId });
    if (!product) return res.status(404).json({ error: 'Produk tidak ditemukan' });
    if (product.disabled === true || product.isActive === false) {
      return res.status(409).json({ error: 'Produk sedang tidak tersedia.' });
    }

    const price = Number(product.price);
    const cost = Number(product.cost) || 0;
    if (!Number.isFinite(price) || price < 0 || !Number.isFinite(cost) || cost < 0) {
      return res.status(409).json({ error: 'Harga produk belum valid. Silakan hubungi admin.' });
    }

    const stockUpdate = await db.collection('products').updateOne(
      { id: productId, stock: { $gte: quantity } },
      { $inc: { stock: -quantity }, $set: { updatedAt: new Date().toISOString() } }
    );
    if (stockUpdate.modifiedCount !== 1) {
      return res.status(409).json({ error: 'Stok tidak mencukupi. Silakan muat ulang produk.' });
    }

    const now = new Date();
    const accessToken = generateOrderAccessToken();
    const transactionId = requestedId || generateTransactionId();
    const total = price * quantity;
    const transaction = {
      transactionId,
      accessToken: hashOrderAccessToken(accessToken),
      productId,
      productName: String(product.name),
      price,
      cost,
      quantity,
      total,
      totalAmount: total,
      profit: (price - cost) * quantity,
      status: 'awaiting_payment',
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      customer: { name, email, phone },
      items: [{ name: String(product.name), price, cost, quantity }],
      stockReserved: true,
      reservedQuantity: quantity,
      stockRestored: false,
      salesCounted: false,
      paymentProofUploadedAt: null,
      deliveryMethod: 'manual_whatsapp'
    };

    try {
      await db.collection('transactions').insertOne(transaction);
    } catch (error) {
      await db.collection('products').updateOne(
        { id: productId },
        { $inc: { stock: quantity }, $set: { updatedAt: new Date().toISOString() } }
      );
      if (error.code === 11000) {
        return res.status(409).json({ error: 'ID pesanan sudah digunakan. Muat ulang halaman lalu coba lagi.' });
      }
      throw error;
    }

    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const ownerId = Number.parseInt(process.env.ADMIN_ID, 10) || 0;
    if (botToken && ownerId) {
      const formatIdr = (n) => 'Rp ' + Number(n).toLocaleString('id-ID');
      const expiry = new Date(transaction.expiresAt);
      const expiryText = Number.isNaN(expiry.getTime()) ? '24 jam' : expiry.toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
      const message = [
        '🛍️ *PESANAN BARU* 🔔',
        '━━━━━━━━━━━━━━━━━━━━━',
        `📦 Produk     : *${transaction.productName}*`,
        `🔢 Jumlah     : ${quantity} x`,
        `💰 Harga      : ${formatIdr(price)}`,
        `💵 *Total      : ${formatIdr(total)}*`,
        `🧾 Profit est : ${formatIdr(Number(transaction.profit) || 0)}`,
        '━━━━━━━━━━━━━━━━━━━━━',
        `🆔 ID         : \`${transactionId}\``,
        `👤 Nama       : ${name}`,
        `📱 WhatsApp   : ${phone}`,
        `📧 Email      : ${email}`,
        `⏱️ Kedaluwarsa: ${expiryText}`,
        '━━━━━━━━━━━━━━━━━━━━━',
        '⏳ Stok sudah direservasi. Periksa pembayaran sebelum menyetujui.'
      ].join('\n');
      try {
        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: ownerId, text: message, parse_mode: 'Markdown' })
        });
      } catch (notificationError) {
        console.error('Gagal kirim notifikasi Telegram:', notificationError);
      }
    }

    return res.status(201).json({
      success: true,
      transactionId,
      accessToken,
      total,
      quantity,
      status: transaction.status,
      expiresAt: transaction.expiresAt,
      paymentProofUploaded: false
    });
  } catch (error) {
    console.error('Checkout error:', error);
    return res.status(500).json({ error: 'Gagal membuat pesanan. Silakan coba lagi.' });
  }
}
