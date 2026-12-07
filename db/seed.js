const bcrypt = require('bcrypt');

const users = [
  { email: 'admin@lablend.local', password: 'admin1234', name: 'Admin', role: 'admin' },
  { email: 'member1@lablend.local', password: 'member1234', name: 'Member 1', role: 'member' },
  { email: 'member2@lablend.local', password: 'member1234', name: 'Member 2', role: 'member' },
];

const equipment = [
  { name: 'Raspberry Pi 4', category: 'board', qty: 5 },
  { name: 'Multimeter', category: 'measurement', qty: 4 },
  { name: 'Arduino Uno', category: 'board', qty: 10 },
  { name: 'Breadboard', category: 'component', qty: 15 },
  { name: 'Oscilloscope', category: 'measurement', qty: 2 },
];

async function seed(client) {
  for (const u of users) {
    const hash = await bcrypt.hash(u.password, 10);
    await client.query(
      'INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)',
      [u.email, hash, u.name, u.role]
    );
  }

  for (const e of equipment) {
    await client.query(
      'INSERT INTO equipment (name, category, total_qty, available_qty) VALUES ($1, $2, $3, $3)',
      [e.name, e.category, e.qty]
    );
  }
}

module.exports = seed;
