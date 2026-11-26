// Pengurangan stok hanya dilakukan oleh /api/checkout dengan harga dan stok dari database.
export default async function handler(req, res) {
  res.setHeader('Allow', 'POST');
  return res.status(req.method === 'POST' ? 410 : 405).json({
    error: 'Endpoint ini tidak lagi tersedia. Gunakan alur checkout untuk membuat pesanan.'
  });
}
