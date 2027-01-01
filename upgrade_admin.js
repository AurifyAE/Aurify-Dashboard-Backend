// Creates (or resets) the super admin account.
// Usage: ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='strong-password' node upgrade_admin.js
// Credentials are never hardcoded: both env vars are required.
require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

async function upgrade() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    console.error('ADMIN_EMAIL and ADMIN_PASSWORD environment variables are required.');
    process.exit(1);
  }
  if (ADMIN_PASSWORD.length < 12) {
    console.error('ADMIN_PASSWORD must be at least 12 characters.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.collection('users');
  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);

  const existingAdmin = await db.findOne({ email: ADMIN_EMAIL });
  if (!existingAdmin) {
    await db.insertOne({
      companyName: 'Super Admin',
      email: ADMIN_EMAIL,
      phone: '0000000000',
      passwordHash,
      role: 'super_admin',
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log('Created admin user successfully.');
  } else {
    await db.updateOne(
      { email: ADMIN_EMAIL },
      { $set: { role: 'super_admin', passwordHash, updatedAt: new Date() } }
    );
    console.log('Admin user already exists. Reset password and role.');
  }

  await mongoose.disconnect();
  process.exit(0);
}

upgrade().catch((err) => {
  console.error(err);
  process.exit(1);
});
