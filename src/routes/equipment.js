const express = require('express');
const pool = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const MAX_INT = 2147483647;

router.get('/', requireAuth, async (req, res) => {
  const { category, available } = req.query;
  const conditions = [];
  const values = [];

  if (category !== undefined) {
    if (typeof category !== 'string' || category.trim() === '') {
      return res.status(400).json({ error: 'category must not be empty' });
    }
    values.push(category.trim());
    conditions.push(`category = $${values.length}`);
  }

  if (available !== undefined) {
    if (available === 'true') {
      conditions.push('available_qty > 0');
    } else if (available === 'false') {
      conditions.push('available_qty = 0');
    } else {
      return res.status(400).json({ error: 'available must be true or false' });
    }
  }

  let sql = 'SELECT id, name, category, total_qty, available_qty, created_at FROM equipment';
  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ');
  }
  sql += ' ORDER BY id';

  const result = await pool.query(sql, values);
  res.json(result.rows);
});

// Checked before requireRole so the order is 401 -> 400 -> 403
function validateEquipment(req, res, next) {
  const { name, category, total_qty } = req.body || {};

  if (typeof name !== 'string' || name.trim() === '' || name.length > 100) {
    return res.status(400).json({ error: 'name is required (max 100 characters)' });
  }
  if (category !== undefined && (typeof category !== 'string' || category.trim() === '' || category.length > 50)) {
    return res.status(400).json({ error: 'category must be a non-empty string (max 50 characters)' });
  }
  if (!Number.isInteger(total_qty) || total_qty < 1 || total_qty > MAX_INT) {
    return res.status(400).json({ error: 'total_qty must be a positive integer' });
  }
  next();
}

router.post('/', requireAuth, validateEquipment, requireRole('admin'), async (req, res) => {
  const { name, category, total_qty } = req.body;

  const result = await pool.query(
    `INSERT INTO equipment (name, category, total_qty, available_qty)
     VALUES ($1, $2, $3, $3)
     RETURNING id, name, category, total_qty, available_qty, created_at`,
    [name.trim(), category === undefined ? null : category.trim(), total_qty]
  );

  res.status(201).json(result.rows[0]);
});

module.exports = router;
