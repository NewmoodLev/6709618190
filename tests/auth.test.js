require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const pool = require('../src/db');
const { resetDb } = require('./helpers');

before(resetDb);

after(() => pool.end());

test('register succeeds -> 201, role member, no password_hash in response', async () => {
  const body = { email: 'new@test.com', password: 'password123', name: 'New User' };

  const res = await request(app).post('/auth/register').send(body);

  assert.strictEqual(res.status, 201);
  assert.ok(res.body.id);
  assert.strictEqual(res.body.role, 'member');
  assert.strictEqual(res.body.password_hash, undefined);

  const db = await pool.query('SELECT role, password_hash FROM users WHERE email = $1', ['new@test.com']);
  assert.strictEqual(db.rows[0].role, 'member');
  assert.notStrictEqual(db.rows[0].password_hash, 'password123');
  assert.match(db.rows[0].password_hash, /^\$2[aby]\$10\$/);
});

test('case 11: register with an existing email -> 409', async () => {
  const body = { email: 'member1@lablend.local', password: 'password123', name: 'Duplicate' };

  const res = await request(app).post('/auth/register').send(body);

  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.error, 'Email already registered');

  const db = await pool.query('SELECT COUNT(*)::int AS count FROM users WHERE email = $1', ['member1@lablend.local']);
  assert.strictEqual(db.rows[0].count, 1);
});

test('case 13: register sending role admin -> 400 and no account is created', async () => {
  const body = { email: 'hacker@test.com', password: 'password123', name: 'Hacker', role: 'admin' };

  const res = await request(app).post('/auth/register').send(body);

  assert.strictEqual(res.status, 400);

  const db = await pool.query('SELECT id FROM users WHERE email = $1', ['hacker@test.com']);
  assert.strictEqual(db.rows.length, 0);
});

test('register with bad email, short password or no name -> 400', async () => {
  const badEmail = await request(app).post('/auth/register').send({ email: 'not-an-email', password: 'password123', name: 'A' });
  const shortPassword = await request(app).post('/auth/register').send({ email: 'short@test.com', password: '123', name: 'A' });
  const noName = await request(app).post('/auth/register').send({ email: 'noname@test.com', password: 'password123' });

  assert.strictEqual(badEmail.status, 400);
  assert.strictEqual(shortPassword.status, 400);
  assert.strictEqual(noName.status, 400);

  const db = await pool.query("SELECT COUNT(*)::int AS count FROM users WHERE email IN ('not-an-email', 'short@test.com', 'noname@test.com')");
  assert.strictEqual(db.rows[0].count, 0);
});

test('register with a bad email domain (a@b..c, a@.b.c, a@b) -> 400', async () => {
  const emails = ['a@b..c', 'a@.b.c', 'a@b.c.', 'a@b'];

  for (const email of emails) {
    const res = await request(app).post('/auth/register').send({ email, password: 'password123', name: 'A' });
    assert.strictEqual(res.status, 400, email);
  }

  const db = await pool.query('SELECT COUNT(*)::int AS count FROM users WHERE email = ANY($1)', [emails]);
  assert.strictEqual(db.rows[0].count, 0);
});

test('login succeeds -> 200 and a token that expires', async () => {
  const res = await request(app).post('/auth/login').send({ email: 'member1@lablend.local', password: 'member1234' });

  assert.strictEqual(res.status, 200);
  assert.ok(res.body.token);

  const payload = jwt.decode(res.body.token);
  assert.strictEqual(payload.role, 'member');
  assert.ok(payload.exp > payload.iat);
});

test('case 12: login with a wrong password -> 401', async () => {
  const res = await request(app).post('/auth/login').send({ email: 'member1@lablend.local', password: 'wrongpassword' });

  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error, 'Invalid email or password');
  assert.strictEqual(res.body.token, undefined);
});

test('login with an unknown email -> 401 with the same message as a wrong password', async () => {
  const res = await request(app).post('/auth/login').send({ email: 'nobody@lablend.local', password: 'member1234' });

  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error, 'Invalid email or password');
});

test('login without a password -> 400', async () => {
  const res = await request(app).post('/auth/login').send({ email: 'member1@lablend.local' });

  assert.strictEqual(res.status, 400);
});

test('login with a body larger than 100kb -> 413', async () => {
  const body = { email: 'member1@lablend.local', password: 'a'.repeat(101 * 1024) };

  const res = await request(app).post('/auth/login').send(body);

  assert.strictEqual(res.status, 413);
  assert.strictEqual(res.body.error, 'Request body too large');
});

test('more than 10 failed logins -> 429, even with the right password', async () => {
  let res;
  for (let i = 0; i < 11; i++) {
    res = await request(app).post('/auth/login').send({ email: 'member1@lablend.local', password: 'wrongpassword' });
  }

  assert.strictEqual(res.status, 429);
  assert.strictEqual(res.body.error, 'Too many login attempts, try again later');

  const rightPassword = await request(app).post('/auth/login').send({ email: 'member1@lablend.local', password: 'member1234' });
  assert.strictEqual(rightPassword.status, 429);
});
