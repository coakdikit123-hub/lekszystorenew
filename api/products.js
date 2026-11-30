import clientPromise from '../lib/db.js';
import { publicProduct } from '../lib/products.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const client = await clientPromise;
    const db = client.db(process.env.DB_NAME || 'lekszystore');
    // Sembunyikan produk milik kategori yang di-hide admin.
    const hidden = await db.collection('categories')
      .find({ hidden: { $ne: true } }, { projection: { _id: 0, name: 1 } })
      .toArray();
    const visibleCat = new Set(hidden.map(c => c.name));
    const products = await db.collection('products').find({}, {
      projection: { _id: 0, id: 1, name: 1, category: 1, image: 1, price: 1, stock: 1, hot: 1, order: 1, createdAt: 1 }
    }).sort({ order: 1, id: 1 }).toArray();
    res.status(200).json(products.filter(p => visibleCat.has(p.category)).map(publicProduct));
  } catch (error) {
    console.error('Products error:', error);
    res.status(500).json({ error: 'Gagal memuat produk' });
  }
}
