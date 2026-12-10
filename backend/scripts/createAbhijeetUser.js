const crypto = require('crypto');
const { connectDatabase, query } = require('../config/db');

/**
 * Create or update the Abhijeet Collection Agent account in crm_users.
 */
async function createAbhijeetUser() {
  try {
    await connectDatabase();

    const email = 'abhijeet@waqtfinance.com';
    const name = 'Abhijeet';
    const role = 'collection';
    const password = process.env.USER_PASSWORD || process.argv[2];
    if (!password) {
      console.error('Usage: node scripts/createAbhijeetUser.js <password>');
      process.exit(1);
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.pbkdf2Sync(String(password), salt, 120000, 32, 'sha256').toString('hex');

    await query(
      `INSERT INTO crm_users (name, email, role, password_salt, password_hash, is_active, on_duty, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name),
         password_salt = VALUES(password_salt),
         password_hash = VALUES(password_hash),
         is_active = 1,
         on_duty = 1`,
      [name, email, role, salt, hash]
    );

    const rows = await query(`SELECT id FROM crm_users WHERE email = ? AND role = ? LIMIT 1`, [email, role]);
    if (rows && rows[0]) {
      await query(
        `INSERT IGNORE INTO user_product_mappings (user_id, product_slug) VALUES (?, 'waqtfinance')`,
        [rows[0].id]
      );
    }

    console.log(`✅ Collection account ${email} (${role}) created/updated successfully!`);
    console.log('\n======================================================');
    console.log('         ABHIJEET COLLECTION ACCOUNT READY            ');
    console.log('======================================================');
    console.log(`Email:    ${email}`);
    console.log(`Name:     ${name}`);
    console.log(`Role:     ${role} (Collection Agent)`);
    console.log('OTP 2FA:  Enabled (Login via email OTP)');
    console.log('======================================================\n');

    process.exit(0);
  } catch (err) {
    console.error('❌ Failed to create Abhijeet collection account:', err);
    process.exit(1);
  }
}

createAbhijeetUser();
