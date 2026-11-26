import { MongoClient } from 'mongodb';

let clientPromise;

async function getClient() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI belum dikonfigurasi di environment Vercel.');
  }
  if (!global._mongoClientPromise) {
    const client = new MongoClient(process.env.MONGODB_URI);
    global._mongoClientPromise = client.connect();
  }
  clientPromise = global._mongoClientPromise;
  return clientPromise;
}

export default { then: (onFulfilled, onRejected) => getClient().then(onFulfilled, onRejected) };
