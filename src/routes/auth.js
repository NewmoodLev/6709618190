const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const pool = require('../db');

const router = express.Router();

const emailPattern = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

// Used when the email is not found, so login takes about the same time either way
const dummyHash = bcrypt.hashSync('not-a-real-password', 10);

// Max 10 failed logins per 15 minutes per IP (successful logins are not counted)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: { error: 'Too many login attempts, try again later' },
});

router.post('/register', async (req, res) => {
  const body = req.body || {};

  if ('role' in body) {
    return res.status(400).json({ error: 'role cannot be set when registering' });
  }

  const { email, password, name } = body;

  if (typeof email !== 'string' || email.length > 255 || !emailPattern.test(email.trim())) {
    return res.status(400).json({ error: 'Invalid email' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  if (typeof name !== 'string' || name.trim() === '' || name.length > 100) {
    return res.status(400).json({ error: 'Name is required (max 100 characters)' });
  }

  const passwordHash = await bcrypt.hash(password, 10);

  try {
    const result = await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, 'member')
       RETURNING id, email, name, role, created_at`,
      [email.trim().toLowerCase(), passwordHash, name.trim()]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Email already registered' });
    }
    throw err;
  }
});

router.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = req.body || {};

  if (typeof email !== 'string' || email.trim() === '' || typeof password !== 'string' || password === '') {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const result = await pool.query(
    'SELECT id, role, password_hash FROM users WHERE email = $1',
    [email.trim().toLowerCase()]
  );
  const user = result.rows[0];

  const passwordOk = await bcrypt.compare(password, user ? user.password_hash : dummyHash);
  if (!user || !passwordOk) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const token = jwt.sign(
    { id: user.id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '1h' }
  );

  res.json({ token });
});

module.exports = router;
