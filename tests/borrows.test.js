require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db');
const { resetDb, login, createMember, createEquipment, availableQty, activeBorrows, warmUpPool, dueDate } = require('./helpers');

let adminToken;
let member1Token;
let member2Token;
let server;

before(async () => {
  await resetDb();
  // one running server, so requests sent with Promise.all really overlap
  server = app.listen(0);
  adminToken = await login('admin@lablend.local', 'admin1234');
  member1Token = await login('member1@lablend.local', 'member1234');
  member2Token = await login('member2@lablend.local', 'member1234');
});

after(async () => {
  server.close();
  await pool.end();
});

function borrow(token, equipmentId, due) {
  return request(server)
    .post('/borrows')
    .set('Authorization', `Bearer ${token}`)
    .send({ equipment_id: equipmentId, due_date: due });
}

function giveBack(token, borrowId) {
  return request(server)
    .patch(`/borrows/${borrowId}/return`)
    .set('Authorization', `Bearer ${token}`);
}

test('case 1: borrow succeeds -> 201 and stock -1', async () => {
  const stockBefore = await availableQty(1);

  const res = await borrow(member1Token, 1, dueDate(7));

  assert.strictEqual(res.status, 201);
  assert.ok(res.body.id);
  assert.strictEqual(res.body.status, 'borrowed');
  assert.strictEqual(res.body.due_date, dueDate(7));
  assert.strictEqual(await availableQty(1), stockBefore - 1);

  const db = await pool.query('SELECT user_id, status, returned_at FROM borrow_records WHERE id = $1', [res.body.id]);
  assert.strictEqual(db.rows[0].user_id, 2);
  assert.strictEqual(db.rows[0].status, 'borrowed');
  assert.strictEqual(db.rows[0].returned_at, null);
});

test('case 2: borrow equipment that is out of stock -> 409 and stock is not negative', async () => {
  await pool.query('UPDATE equipment SET available_qty = 0 WHERE id = 5');

  const res = await borrow(member1Token, 5, dueDate(7));

  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.error, 'Equipment is out of stock');
  assert.strictEqual(await availableQty(5), 0);

  const db = await pool.query('SELECT COUNT(*)::int AS count FROM borrow_records WHERE equipment_id = 5');
  assert.strictEqual(db.rows[0].count, 0);
});

test('POST /borrows without a token -> 401', async () => {
  const res = await request(app).post('/borrows').send({ equipment_id: 2, due_date: dueDate(7) });

  assert.strictEqual(res.status, 401);
});

test('case 5: POST /borrows without equipment_id or with bad data -> 400 and nothing changes', async () => {
  const stockBefore = await availableQty(2);
  const countBefore = await pool.query('SELECT COUNT(*)::int AS count FROM borrow_records');

  const noEquipmentId = await request(app).post('/borrows').set('Authorization', `Bearer ${member1Token}`).send({ due_date: dueDate(7) });
  const stringId = await borrow(member1Token, 'abc', dueDate(7));
  const noDueDate = await request(app).post('/borrows').set('Authorization', `Bearer ${member1Token}`).send({ equipment_id: 2 });
  const wrongFormat = await borrow(member1Token, 2, '15/12/2026');
  const notRealDate = await borrow(member1Token, 2, '2026-02-30');

  assert.strictEqual(noEquipmentId.status, 400);
  assert.strictEqual(stringId.status, 400);
  assert.strictEqual(noDueDate.status, 400);
  assert.strictEqual(wrongFormat.status, 400);
  assert.strictEqual(notRealDate.status, 400);

  assert.strictEqual(await availableQty(2), stockBefore);
  const countAfter = await pool.query('SELECT COUNT(*)::int AS count FROM borrow_records');
  assert.strictEqual(countAfter.rows[0].count, countBefore.rows[0].count);
});

test('case 10: due_date more than 14 days -> 400', async () => {
  const stockBefore = await availableQty(2);

  const res = await borrow(member1Token, 2, dueDate(15));

  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.body.error, 'due_date must be 1 to 14 days after the borrow date');
  assert.strictEqual(await availableQty(2), stockBefore);
});

test('due_date today or in the past -> 400, exactly 1 and 14 days -> 201', async () => {
  const member = await createMember('dates@test.com');
  const itemId = await createEquipment('Date test', 5);

  const today = await borrow(member.token, itemId, dueDate(0));
  const yesterday = await borrow(member.token, itemId, dueDate(-1));
  const oneDay = await borrow(member.token, itemId, dueDate(1));
  const fourteenDays = await borrow(member.token, itemId, dueDate(14));

  assert.strictEqual(today.status, 400);
  assert.strictEqual(yesterday.status, 400);
  assert.strictEqual(oneDay.status, 201);
  assert.strictEqual(fourteenDays.status, 201);
  assert.strictEqual(await availableQty(itemId), 3);
});

test('equipment that does not exist -> 404', async () => {
  const res = await borrow(member1Token, 9999, dueDate(7));

  assert.strictEqual(res.status, 404);
});

test('checks 400 before 404 (bad due_date and unknown equipment)', async () => {
  const res = await borrow(member1Token, 9999, dueDate(30));

  assert.strictEqual(res.status, 400);
});

test('case 9: borrow more than 3 unreturned items -> 409', async () => {
  await borrow(member2Token, 3, dueDate(7));
  await borrow(member2Token, 3, dueDate(7));
  await borrow(member2Token, 3, dueDate(7));
  const stockBefore = await availableQty(3);

  const res = await borrow(member2Token, 3, dueDate(7));

  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.error, 'Borrow limit reached (max 3 unreturned items)');
  assert.strictEqual(await activeBorrows(3), 3);
  assert.strictEqual(await availableQty(3), stockBefore);
});

test('the borrow limit also applies to admin', async () => {
  await borrow(adminToken, 4, dueDate(7));
  await borrow(adminToken, 4, dueDate(7));
  await borrow(adminToken, 4, dueDate(7));
  const stockBefore = await availableQty(4);

  const res = await borrow(adminToken, 4, dueDate(7));

  assert.strictEqual(res.status, 409);
  assert.strictEqual(await activeBorrows(1), 3);
  assert.strictEqual(await availableQty(4), stockBefore);
});

test('token of a user that no longer exists -> 401', async () => {
  const member = await createMember('gone@test.com');
  await pool.query('DELETE FROM users WHERE id = $1', [member.id]);

  const res = await borrow(member.token, 2, dueDate(7));

  assert.strictEqual(res.status, 401);
});

test('case 7: return succeeds -> 200 and stock +1', async () => {
  const member = await createMember('return@test.com');
  const borrowed = await borrow(member.token, 2, dueDate(7));
  assert.strictEqual(borrowed.status, 201);
  const stockBefore = await availableQty(2);

  const res = await giveBack(member.token, borrowed.body.id);

  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.status, 'returned');
  assert.ok(res.body.returned_at);
  assert.strictEqual(await availableQty(2), stockBefore + 1);

  const db = await pool.query('SELECT status, returned_at FROM borrow_records WHERE id = $1', [borrowed.body.id]);
  assert.strictEqual(db.rows[0].status, 'returned');
  assert.ok(db.rows[0].returned_at);
});

test('case 6: return the same borrow twice -> 409 and stock does not go up twice', async () => {
  const member = await createMember('twice@test.com');
  const borrowed = await borrow(member.token, 2, dueDate(7));
  assert.strictEqual(borrowed.status, 201);
  await giveBack(member.token, borrowed.body.id);
  const stockBefore = await availableQty(2);

  const res = await giveBack(member.token, borrowed.body.id);

  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.error, 'This borrow has already been returned');
  assert.strictEqual(await availableQty(2), stockBefore);
});

test("case 8: member returns someone else's borrow -> 403", async () => {
  const owner = await createMember('owner@test.com');
  const other = await createMember('other@test.com');
  const borrowed = await borrow(owner.token, 2, dueDate(7));
  assert.strictEqual(borrowed.status, 201);
  const stockBefore = await availableQty(2);

  const res = await giveBack(other.token, borrowed.body.id);

  assert.strictEqual(res.status, 403);
  assert.strictEqual(await availableQty(2), stockBefore);

  const db = await pool.query('SELECT status FROM borrow_records WHERE id = $1', [borrowed.body.id]);
  assert.strictEqual(db.rows[0].status, 'borrowed');
});

test("admin returns another user's borrow -> 200", async () => {
  const member = await createMember('byadmin@test.com');
  const borrowed = await borrow(member.token, 2, dueDate(7));
  assert.strictEqual(borrowed.status, 201);
  const stockBefore = await availableQty(2);

  const res = await giveBack(adminToken, borrowed.body.id);

  assert.strictEqual(res.status, 200);
  assert.strictEqual(await availableQty(2), stockBefore + 1);
});

test('checks 403 before 409 (other member on a returned borrow)', async () => {
  const owner = await createMember('order-owner@test.com');
  const other = await createMember('order-other@test.com');
  const borrowed = await borrow(owner.token, 2, dueDate(7));
  assert.strictEqual(borrowed.status, 201);
  await giveBack(owner.token, borrowed.body.id);

  const res = await giveBack(other.token, borrowed.body.id);

  assert.strictEqual(res.status, 403);
});

test('return with a borrow id that does not exist -> 404', async () => {
  const res = await giveBack(member1Token, 9999);

  assert.strictEqual(res.status, 404);
});

test('return with a malformed id -> 400', async () => {
  const text = await giveBack(member1Token, 'abc');
  const zero = await giveBack(member1Token, 0);

  assert.strictEqual(text.status, 400);
  assert.strictEqual(zero.status, 400);
});

test('return without a token -> 401', async () => {
  const res = await request(app).patch('/borrows/1/return');

  assert.strictEqual(res.status, 401);
});

test('concurrency: 10 users borrow at once when stock is 1 -> one 201, nine 409, stock 0', async () => {
  const itemId = await createEquipment('Race stock', 1);
  const members = [];
  for (let i = 1; i <= 10; i++) {
    members.push(await createMember(`race-${i}@test.com`));
  }

  await warmUpPool(10);

  const results = await Promise.all(members.map((m) => borrow(m.token, itemId, dueDate(7))));

  const statuses = results.map((r) => r.status);
  assert.strictEqual(statuses.filter((s) => s === 201).length, 1);
  assert.strictEqual(statuses.filter((s) => s === 409).length, 9);
  assert.strictEqual(await availableQty(itemId), 0);
});

test('concurrency: one user sends 10 borrows of different items at once -> only 3 succeed', async () => {
  const member = await createMember('race-limit@test.com');
  const itemIds = [];
  for (let i = 1; i <= 10; i++) {
    itemIds.push(await createEquipment(`Race limit ${i}`, 1));
  }

  await warmUpPool(10);

  const results = await Promise.all(itemIds.map((id) => borrow(member.token, id, dueDate(7))));

  const statuses = results.map((r) => r.status);
  assert.strictEqual(statuses.filter((s) => s === 201).length, 3);
  assert.strictEqual(statuses.filter((s) => s === 409).length, 7);
  assert.strictEqual(await activeBorrows(member.id), 3);
});

test('concurrency: 2 returns of the same borrow at once -> one 200, one 409, stock +1 only', async () => {
  const itemId = await createEquipment('Race return', 1);
  const member = await createMember('race-return@test.com');
  const borrowed = await borrow(member.token, itemId, dueDate(7));
  assert.strictEqual(borrowed.status, 201);

  await warmUpPool(10);

  const results = await Promise.all([
    giveBack(member.token, borrowed.body.id),
    giveBack(member.token, borrowed.body.id),
  ]);

  const statuses = results.map((r) => r.status).sort();
  assert.deepStrictEqual(statuses, [200, 409]);
  assert.strictEqual(await availableQty(itemId), 1);
});
