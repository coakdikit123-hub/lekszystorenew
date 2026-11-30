import clientPromise from '../lib/db.js';
import { checkRateLimit, normalizeWhatsapp, orderAccessMatches } from '../lib/orders.js';

export const config = { api: { bodyParser: { sizeLimit: '3mb' } } };

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const client = await clientPromise;
    const db = client.db(process.env.DB_NAME || 'lekszystore');
    if (!(await checkRateLimit(db, req, 'payment-proof', 20))) {
      return res.status(429).json({ error: 'Terlalu banyak unggahan. Silakan coba lagi dalam 15 menit.' });
    }

    const transactionId = String(req.body?.transactionId || '').trim();
    const phone = normalizeWhatsapp(req.body?.phone);
    const accessToken = String(req.body?.accessToken || '').trim();
    const mimeType = String(req.body?.mimeType || '').toLowerCase();
    const data = String(req.body?.data || '').replace(/\s/g, '');
    if (!/^#?LS-[A-Za-z0-9-]{4,60}$/.test(transactionId) || !/^62\d{8,13}$/.test(phone)) {
      return res.status(400).json({ error: 'ID transaksi atau nomor WhatsApp tidak valid.' });
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
      return res.status(400).json({ error: 'Bukti harus berupa gambar JPG, PNG, atau WebP.' });
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length > 2_800_000) {
      return res.status(400).json({ error: 'Ukuran gambar maksimal 2 MB.' });
    }
    const image = Buffer.from(data, 'base64');
    const validSignature = (mimeType === 'image/jpeg' && image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])))
      || (mimeType === 'image/png' && image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
      || (mimeType === 'image/webp' && image.subarray(0, 4).toString() === 'RIFF' && image.subarray(8, 12).toString() === 'WEBP');
    if (!validSignature) return res.status(400).json({ error: 'Isi file tidak sesuai dengan format gambar.' });

    const order = await db.collection('transactions').findOne({ transactionId, 'customer.phone': phone });
    if (!order || !orderAccessMatches(order, accessToken)) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan. Gunakan browser yang dipakai saat memesan atau kirim bukti melalui WhatsApp admin.' });
    }
    if (!['awaiting_payment', 'pending'].includes(order.status)) {
      return res.status(409).json({ error: 'Bukti tidak dapat diunggah karena pesanan sudah diproses atau tidak aktif.' });
    }
    const expiry = order.expiresAt ? new Date(order.expiresAt) : null;
    if (expiry && !Number.isNaN(expiry.getTime()) && expiry < new Date()) {
      return res.status(409).json({ error: 'Pesanan sudah kedaluwarsa. Silakan buat pesanan baru.' });
    }

    const now = new Date();
    const updateResult = await db.collection('transactions').updateOne(
      { _id: order._id, status: order.status, expiresAt: order.expiresAt || null },
      {
        $set: {
          status: 'pending',
          paymentProof: { data, mimeType, size: image.length, uploadedAt: now },
          paymentProofUploadedAt: now,
          updatedAt: now
        }
      }
    );
    if (updateResult.modifiedCount !== 1) {
      return res.status(409).json({ error: 'Pesanan berubah saat bukti diunggah. Muat ulang status pesanan.' });
    }

    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const ownerId = Number.parseInt(process.env.ADMIN_ID, 10) || 0;
    if (botToken && ownerId) {
      try {
        const formatIdr = (n) => 'Rp ' + Number(n).toLocaleString('id-ID');
        const caption = [
          '🧾 *BUKTI PEMBAYARAN BARU* 💰',
          '━━━━━━━━━━━━━━━━━━━━━',
          `🆔 ID       : \`${transactionId}\``,
          `📦 Produk   : ${order.productName}`,
          `🔢 Jumlah   : ${order.quantity} x`,
          `💵 Total    : *${formatIdr(order.total)}\u00A0*`,
          `👤 Pembeli  : ${order.customer.name}`,
          `📱 WhatsApp : ${order.customer.phone}`,
          '━━━━━━━━━━━━━━━━━━━━━',
          'Periksa & setujui di panel admin ✅'
        ].join('\n');
        const form = new FormData();
        form.append('chat_id', String(ownerId));
        form.append('caption', caption);
        form.append('photo', new Blob([image], { type: mimeType }), `bukti-${Date.now()}.${mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg'}`);
        await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, { method: 'POST', body: form });
      } catch (notificationError) {
        console.error('Gagal mengirim bukti ke Telegram:', notificationError);
      }
    }
    return res.status(200).json({ success: true, status: 'pending' });
  } catch (error) {
    console.error('Payment proof error:', error);
    return res.status(500).json({ error: 'Gagal mengunggah bukti. Anda tetap dapat mengirimnya melalui WhatsApp.' });
  }
}
