const fs = require('fs');
const path = require('path');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const seed = require('../db/seed');

async function resetDb() {
  const schema = fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8');
  const client = await pool.connect();
  try {
    await client.query(schema);
    await seed(client);
  } finally {
    client.release();
  }
}

async function login(email, password) {
  const res = await request(app).post('/auth/login').send({ email, password });
  return res.body.token;
}

async function createMember(email) {
  const res = await request(app)
    .post('/auth/register')
    .send({ email, password: 'password123', name: 'Test Member' });
  assert.strictEqual(res.status, 201);
  const token = await login(email, 'password123');
  return { id: res.body.id, token };
}

async function createEquipment(name, qty) {
  const result = await pool.query(
    'INSERT INTO equipment (name, category, total_qty, available_qty) VALUES ($1, $2, $3, $3) RETURNING id',
    [name, 'test', qty]
  );
  return result.rows[0].id;
}

async function availableQty(equipmentId) {
  const result = await pool.query('SELECT available_qty FROM equipment WHERE id = $1', [equipmentId]);
  return result.rows[0].available_qty;
}

async function activeBorrows(userId) {
  const result = await pool.query(
    "SELECT COUNT(*)::int AS count FROM borrow_records WHERE user_id = $1 AND status = 'borrowed'",
    [userId]
  );
  return result.rows[0].count;
}

// open the connections first, otherwise new connections are made one by one and the requests do not overlap
async function warmUpPool(size) {
  const clients = await Promise.all(Array.from({ length: size }, () => pool.connect()));
  clients.forEach((client) => client.release());
}

function dueDate(days) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const date = new Date(today + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

module.exports = { resetDb, login, createMember, createEquipment, availableQty, activeBorrows, warmUpPool, dueDate };
