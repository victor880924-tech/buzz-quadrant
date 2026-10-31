// MongoDB Atlas 連線(serverless 環境重複使用同一個連線)
import { MongoClient } from 'mongodb';

const KEEP_DAYS = 20; // 免費叢集 512MB(已用約 143MB)，只留最近 20 天

let clientPromise = globalThis.__buzzMongo;

export async function getDb() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('缺少 MONGODB_URI 環境變數');
  if (!clientPromise) {
    const client = new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000 });
    clientPromise = client.connect();
    globalThis.__buzzMongo = clientPromise;
  }
  const client = await clientPromise;
  const db = client.db(process.env.MONGODB_DB || 'buzz');
  await ensureIndexes(db);
  return db;
}

let indexed = false;
async function ensureIndexes(db) {
  if (indexed) return;
  const ttl = KEEP_DAYS * 86400;
  await Promise.all([
    db.collection('snapshots').createIndex({ updated_at: 1 }, { unique: true }),
    db.collection('snapshots').createIndex({ expire_at: 1 }, { expireAfterSeconds: 0 }),
    db.collection('points').createIndex({ code: 1, updated_at: 1 }),
    db.collection('points').createIndex({ snapshot_id: 1 }),
  ]);
  // 保留天數可能改過：先建，已存在就用 collMod 更新到期秒數
  for (const [coll, name] of [['points', 'ttl_updated_at'], ['collect_log', 'ttl_at']]) {
    const key = coll === 'points' ? { updated_at: 1 } : { at: 1 };
    try {
      await db.collection(coll).createIndex(key, { expireAfterSeconds: ttl, name });
    } catch {
      await db.command({ collMod: coll, index: { name, expireAfterSeconds: ttl } }).catch(() => {});
    }
  }
  indexed = true;
}

export function expireAt(updatedAt) {
  return new Date(new Date(updatedAt).getTime() + KEEP_DAYS * 86400e3);
}

export async function log(db, status, message) {
  try {
    await db.collection('collect_log').insertOne({ at: new Date(), status, message: String(message).slice(0, 2000) });
  } catch { /* 記錄失敗不影響主流程 */ }
}

// 台北日期字串 YYYY-MM-DD
export function tpeDay(d) {
  return new Date(new Date(d).getTime() + 8 * 3600e3).toISOString().slice(0, 10);
}
