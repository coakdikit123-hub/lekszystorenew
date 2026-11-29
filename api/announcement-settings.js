import clientPromise from '../lib/db.js';

const DEFAULTS = { slideIntervalSeconds: 6 };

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
    const settings = await db.collection('settings').findOne({ _id: 'announcements' });
    const seconds = Number(settings?.slideIntervalSeconds);
    return res.status(200).json({
      slideIntervalSeconds: Number.isFinite(seconds) && seconds >= 2 && seconds <= 60 ? seconds : DEFAULTS.slideIntervalSeconds
    });
  } catch (error) {
    console.error('Announcement settings error:', error);
    return res.status(200).json(DEFAULTS);
  }
}
