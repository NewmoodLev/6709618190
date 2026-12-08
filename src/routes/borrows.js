const express = require('express');
const pool = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

const MAX_INT = 2147483647;
const MAX_ACTIVE_BORROWS = 3;
const MAX_BORROW_DAYS = 14;
const TIME_ZONE = 'Asia/Bangkok';

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !isNaN(date) && date.toISOString().slice(0, 10) === value;
}

// Calendar days between today (Bangkok time) and the given YYYY-MM-DD date
function daysFromToday(value) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: TIME_ZONE });
  return (Date.parse(value + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000;
}

router.post('/', requireAuth, async (req, res) => {
  const { equipment_id, due_date } = req.body || {};

  if (!Number.isInteger(equipment_id) || equipment_id < 1 || equipment_id > MAX_INT) {
    return res.status(400).json({ error: 'equipment_id must be a positive integer' });
  }
  if (!isValidDate(due_date)) {
    return res.status(400).json({ error: 'due_date must be a valid date in YYYY-MM-DD format' });
  }
  const days = daysFromToday(due_date);
  if (days < 1 || days > MAX_BORROW_DAYS) {
    return res.status(400).json({ error: 'due_date must be 1 to 14 days after the borrow date' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
    if (user.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(401).json({ error: 'Invalid or expired token'});
    }
    const equipment = await client.query(
      'SELECT available_qty FROM equipment WHERE id = $1 FOR UPDATE',
      [equipment_id]
    );
    if (equipment.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Equipment not found' });
    }
    if (equipment.rows[0].available_qty === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Equipment is out of stock' });
    }

    const active = await client.query(
      "SELECT COUNT(*)::int AS count FROM borrow_records WHERE user_id = $1 AND status = 'borrowed'",
      [req.user.id]
    );
    if (active.rows[0].count >= MAX_ACTIVE_BORROWS) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Borrow limit reached (max 3 unreturned items)' });
    }

    await client.query(
      'UPDATE equipment SET available_qty = available_qty - 1 WHERE id = $1',
      [equipment_id]
    );
    const result = await client.query(
      `INSERT INTO borrow_records (user_id, equipment_id, due_date)
       VALUES ($1, $2, $3)
       RETURNING id, user_id, equipment_id, borrowed_at, due_date::text AS due_date, returned_at, status`,
      [req.user.id, equipment_id, due_date]
    );

    await client.query('COMMIT');
    res.status(201).json(result.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

router.patch('/:id/return', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!/^\d+$/.test(req.params.id) || id < 1 || id > MAX_INT) {
    return res.status(400).json({ error: 'Invalid borrow id' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const found = await client.query(
      'SELECT user_id, equipment_id, status FROM borrow_records WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (found.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Borrow record not found' });
    }
    const record = found.rows[0];
    if (record.user_id !== req.user.id && req.user.role !== 'admin') {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'You can only return your own borrows' });
    }
    if (record.status === 'returned') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This borrow has already been returned' });
    }

    const result = await client.query(
      `UPDATE borrow_records SET status = 'returned', returned_at = now()
       WHERE id = $1
       RETURNING id, user_id, equipment_id, borrowed_at, due_date::text AS due_date, returned_at, status`,
      [id]
    );
    await client.query(
      'UPDATE equipment SET available_qty = available_qty + 1 WHERE id = $1',
      [record.equipment_id]
    );

    await client.query('COMMIT');
    res.json(result.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

module.exports = router;
