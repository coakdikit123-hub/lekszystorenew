import clientPromise from '../lib/db.js';

function normalizeAnnouncement(doc) {
  if (!doc) return null;
  const isActive = doc.isActive === true || doc.active === true;
  return {
    ...doc,
    isActive,
    active: isActive,
    content: doc.content ?? doc.message ?? '',
    message: doc.message ?? doc.content ?? ''
  };
}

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
    const [announcements, settings] = await Promise.all([
      db.collection('announcements')
        .find({ $or: [{ active: true }, { isActive: true }] })
        .sort({ order: 1, createdAt: -1 })
        .toArray(),
      db.collection('settings').findOne({ _id: 'announcements' })
    ]);
    const seconds = Number(settings?.slideIntervalSeconds);
    res.setHeader('X-Announcement-Slide-Interval', String(Number.isFinite(seconds) && seconds >= 2 && seconds <= 60 ? seconds : 6));
    const activeAnnouncements = announcements
      .map(normalizeAnnouncement)
      .filter(Boolean);
    res.status(200).json(activeAnnouncements);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
}
