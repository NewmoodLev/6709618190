require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const pool = require('../src/db');
const { resetDb, login, createMember } = require('./helpers');

let adminToken;
let memberToken;

before(async () => {
  await resetDb();
  adminToken = await login('admin@lablend.local', 'admin1234');
  memberToken = await login('member1@lablend.local', 'member1234');
});

after(() => pool.end());

test('case 3: no token on a protected endpoint -> 401', async () => {
  const res = await request(app).get('/equipment');

  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error, 'Missing token');
});

test('invalid, expired or forged token -> 401', async () => {
  const expired = jwt.sign({ id: 2, role: 'member' }, process.env.JWT_SECRET, { expiresIn: -10 });
  const forged = jwt.sign({ id: 1, role: 'admin' }, 'wrong-secret');

  const invalidRes = await request(app).get('/equipment').set('Authorization', 'Bearer not-a-real-token');
  const expiredRes = await request(app).get('/equipment').set('Authorization', `Bearer ${expired}`);
  const forgedRes = await request(app).get('/equipment').set('Authorization', `Bearer ${forged}`);

  assert.strictEqual(invalidRes.status, 401);
  assert.strictEqual(expiredRes.status, 401);
  assert.strictEqual(forgedRes.status, 401);
});

test('list all equipment -> 200', async () => {
  const res = await request(app).get('/equipment').set('Authorization', `Bearer ${memberToken}`);

  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.length, 5);
});

test('response does not have the x-powered-by header', async () => {
  const res = await request(app).get('/equipment').set('Authorization', `Bearer ${memberToken}`);

  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers['x-powered-by'], undefined);
});

test('filter by category and available=true together', async () => {
  await pool.query("UPDATE equipment SET available_qty = 0 WHERE name = 'Oscilloscope'");

  const res = await request(app)
    .get('/equipment?category=measurement&available=true')
    .set('Authorization', `Bearer ${memberToken}`);

  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.body.map((e) => e.name), ['Multimeter']);
});

test('invalid available value -> 400', async () => {
  const res = await request(app).get('/equipment?available=abc').set('Authorization', `Bearer ${memberToken}`);

  assert.strictEqual(res.status, 400);
});

test('case 4: member calls POST /equipment -> 403 and nothing is added', async () => {
  const countBefore = await pool.query('SELECT COUNT(*)::int AS count FROM equipment');

  const res = await request(app)
    .post('/equipment')
    .set('Authorization', `Bearer ${memberToken}`)
    .send({ name: 'ESP32 DevKit', category: 'board', total_qty: 6 });

  assert.strictEqual(res.status, 403);

  const countAfter = await pool.query('SELECT COUNT(*)::int AS count FROM equipment');
  assert.strictEqual(countAfter.rows[0].count, countBefore.rows[0].count);
});

test('POST /equipment without a token -> 401', async () => {
  const res = await request(app).post('/equipment').send({ name: 'ESP32 DevKit', total_qty: 6 });

  assert.strictEqual(res.status, 401);
});

test('admin with invalid body -> 400', async () => {
  const noName = await request(app).post('/equipment').set('Authorization', `Bearer ${adminToken}`).send({ total_qty: 2 });
  const notInteger = await request(app).post('/equipment').set('Authorization', `Bearer ${adminToken}`).send({ name: 'X', total_qty: 2.5 });
  const zero = await request(app).post('/equipment').set('Authorization', `Bearer ${adminToken}`).send({ name: 'X', total_qty: 0 });

  assert.strictEqual(noName.status, 400);
  assert.strictEqual(notInteger.status, 400);
  assert.strictEqual(zero.status, 400);
});

test('admin adds equipment -> 201 and available_qty starts at total_qty', async () => {
  const res = await request(app)
    .post('/equipment')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'ESP32 DevKit', category: 'board', total_qty: 6 });

  assert.strictEqual(res.status, 201);
  assert.ok(res.body.id);
  assert.strictEqual(res.body.available_qty, 6);

  const db = await pool.query('SELECT total_qty, available_qty FROM equipment WHERE id = $1', [res.body.id]);
  assert.deepStrictEqual(db.rows[0], { total_qty: 6, available_qty: 6 });
});

test('token of a user that no longer exists -> GET /equipment 401', async () => {
  const member = await createMember('deleted-eq@test.com');
  await pool.query('DELETE FROM users WHERE id = $1', [member.id]);

  const res = await request(app).get('/equipment').set('Authorization', `Bearer ${member.token}`);

  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error, 'Invalid or expired token');
});

test('role changed to admin in the DB -> the same token can POST /equipment (201)', async () => {
  const member = await createMember('promoted@test.com');
  await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [member.id]);

  const res = await request(app)
    .post('/equipment')
    .set('Authorization', `Bearer ${member.token}`)
    .send({ name: 'Logic Analyzer', category: 'measurement', total_qty: 2 });

  assert.strictEqual(res.status, 201);

  const db = await pool.query('SELECT id FROM equipment WHERE id = $1', [res.body.id]);
  assert.strictEqual(db.rows.length, 1);
});
