// End-to-end checks of sign-in, route protection and password storage against an
// in-memory MongoDB (mongodb-memory-server). No real database or credentials are used.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');

const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { app, Manager, Customer, Bill } = require('../src/server');
const { hashPassword, isBcryptHash } = require('../src/security');
const { migrate } = require('../scripts/migrate-passwords');

let mongo;
let adminToken;
let customerToken;
let customerId;
let otherCustomerId;

test.before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
  await mongoose.connect(mongo.getUri());
  await Manager.create({
    fullName: 'Test Admin', username: '@testadmin', email: 'admin@example.invalid', phone: '000',
    password: await hashPassword('admin-pass-123'), role: 'admin',
  });
  // A legacy customer whose password is still stored in plaintext, with a plaintext copy.
  const legacy = await Customer.collection.insertOne({
    fullName: 'Legacy Customer', phone: '111', username: '@legacy', password: 'legacy-pass-1', visiblePassword: 'legacy-pass-1',
  });
  customerId = String(legacy.insertedId);
  const other = await Customer.create({ fullName: 'Other', phone: '222', username: '@other', password: await hashPassword('other-pass-1') });
  otherCustomerId = String(other._id);
  await Bill.create({ customer: customerId, billNumber: 'BILL-1', amount: 5, status: 'Pending' });
  await Bill.create({ customer: otherCustomerId, billNumber: 'BILL-2', amount: 7, status: 'Pending' });
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('the old hard-coded admin/admin login no longer works', async () => {
  const res = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'admin' });
  assert.equal(res.status, 400);
  assert.equal(res.body.token, undefined);
});

test('old static tokens are rejected', async () => {
  for (const token of ['admin-secure-token', 'manager-secure-token', `shaba-${otherCustomerId}`]) {
    const res = await request(app).get('/api/customers').set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 401, token);
  }
});

test('data routes require sign-in', async () => {
  for (const path of ['/api/customers', '/api/managers', '/api/meters', '/api/bills', '/api/transactions', '/api/dashboard/stats']) {
    const res = await request(app).get(path);
    assert.equal(res.status, 401, path);
  }
});

test('admin signs in and gets a signed token', async () => {
  const res = await request(app).post('/api/auth/login').send({ username: 'testadmin', password: 'admin-pass-123' });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.role, 'admin');
  assert.equal(res.body.token.split('.').length, 3);
  adminToken = res.body.token;
});

test('a legacy plaintext password still signs in once and is upgraded to a hash', async () => {
  const res = await request(app).post('/api/auth/login').send({ username: 'legacy', password: 'legacy-pass-1' });
  assert.equal(res.status, 200);
  customerToken = res.body.token;
  const raw = await Customer.collection.findOne({ _id: new mongoose.Types.ObjectId(customerId) });
  assert.ok(isBcryptHash(raw.password));
  assert.equal(raw.visiblePassword, undefined);
});

test('customer lists never include passwords', async () => {
  const res = await request(app).get('/api/customers').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(res.status, 200);
  for (const c of res.body) {
    assert.equal(c.password, undefined);
    assert.equal(c.visiblePassword, undefined);
  }
});

test('creating a customer stores only a hash', async () => {
  const res = await request(app).post('/api/customers').set('Authorization', `Bearer ${adminToken}`)
    .send({ fullName: 'New', phone: '333', username: '@new', password: 'new-pass-123', visiblePassword: 'new-pass-123' });
  assert.equal(res.status, 201);
  assert.equal(res.body.customer.password, undefined);
  const raw = await Customer.collection.findOne({ username: '@new' });
  assert.ok(isBcryptHash(raw.password));
  assert.equal(raw.visiblePassword, undefined);
});

test('a customer only sees their own bills, even when asking for someone else', async () => {
  const res = await request(app).get('/api/bills').query({ customerId: otherCustomerId })
    .set('Authorization', `Bearer ${customerToken}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 1);
  assert.equal(String(res.body[0].customer._id), customerId);
  assert.equal(res.body[0].customer.password, undefined);
});

test('a customer cannot use staff routes', async () => {
  const res = await request(app).get('/api/customers').set('Authorization', `Bearer ${customerToken}`);
  assert.equal(res.status, 403);
});

test('a customer cannot mark another customer\'s bill as paid', async () => {
  const res = await request(app).post('/api/payments/pay').set('Authorization', `Bearer ${customerToken}`)
    .send({ customerId: otherCustomerId, amount: 7 });
  assert.equal(res.status, 200);
  const otherBill = await Bill.findOne({ billNumber: 'BILL-2' });
  assert.equal(otherBill.status, 'Pending');
});

test('profile update only touches the signed-in customer', async () => {
  const res = await request(app).put('/api/customer/profile/update').set('Authorization', `Bearer ${customerToken}`)
    .send({ username: 'other', address: 'changed' });
  assert.equal(res.status, 200);
  const other = await Customer.findById(otherCustomerId);
  assert.notEqual(other.address, 'changed');
});

test('migration hashes leftover plaintext passwords and removes plaintext copies', async () => {
  await Manager.collection.insertOne({ fullName: 'M', username: '@m', email: 'm@example.invalid', phone: '4', password: 'plain-text-1', visiblePassword: 'plain-text-1' });
  const results = await migrate(mongoose.connection.db);
  assert.equal(results.managers.hashed, 1);
  const raw = await Manager.collection.findOne({ username: '@m' });
  assert.ok(isBcryptHash(raw.password));
  assert.equal(raw.visiblePassword, undefined);
  const again = await migrate(mongoose.connection.db);
  assert.equal(again.managers.hashed, 0);
});
