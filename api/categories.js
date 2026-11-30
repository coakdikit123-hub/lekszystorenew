import clientPromise from '../lib/db.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const client = await clientPromise;
    const db = client.db(process.env.DB_NAME || 'lekszystore');
    const categories = await db.collection('categories')
      .find({ hidden: { $ne: true } }, { projection: { _id: 0, name: 1, icon: 1, image: 1 } })
      .sort({ order: 1, name: 1 })
      .toArray();
    return res.status(200).json(categories);
  } catch (error) {
    console.error('Categories API error:', error);
    return res.status(500).json({ error: 'Gagal memuat kategori.' });
  }
}