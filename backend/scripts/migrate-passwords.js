// One-off migration: hashes every password that is still stored in plaintext and
// removes the old `visiblePassword` copies from customers, managers and users.
// Safe to run more than once. Prints counts only, never passwords.
// Usage: npm run migrate:passwords   (reads MONGO_URI from backend/.env)
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const mongoose = require('mongoose');
const { hashPassword, isBcryptHash } = require('../src/security');

const COLLECTIONS = ['customers', 'managers', 'users'];

async function migrateCollection(db, name) {
  const collection = db.collection(name);
  let hashed = 0;
  const cursor = collection.find({ password: { $type: 'string' } }, { projection: { password: 1 } });
  for await (const doc of cursor) {
    if (!doc.password || isBcryptHash(doc.password)) continue;
    await collection.updateOne({ _id: doc._id }, { $set: { password: await hashPassword(doc.password) } });
    hashed += 1;
  }
  const { modifiedCount } = await collection.updateMany(
    { visiblePassword: { $exists: true } },
    { $unset: { visiblePassword: '' } },
  );
  return { hashed, plaintextCopiesRemoved: modifiedCount };
}

async function migrate(db) {
  const results = {};
  for (const name of COLLECTIONS) results[name] = await migrateCollection(db, name);
  return results;
}

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set in backend/.env.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  const results = await migrate(mongoose.connection.db);
  for (const [name, r] of Object.entries(results)) {
    console.log(`${name}: ${r.hashed} password(s) hashed, ${r.plaintextCopiesRemoved} plaintext copy(ies) removed`);
  }
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Migration failed:', error.message);
    process.exit(1);
  });
}

module.exports = { migrate };
