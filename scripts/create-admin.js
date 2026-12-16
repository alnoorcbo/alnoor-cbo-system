// Creates the first officer account. Usage: node scripts/create-admin.js <username> <email> <password> "<First>" "<Last>" <phone> [role]
require('dotenv').config();
const passwords = require('../src/passwords');
const { createPool } = require('../src/db');
const { ROLES } = require('../src/validate');

async function createOfficer(pool, { username, email, password, firstName, lastName, phone, role }) {
  if (!ROLES.includes(role) || role === 'Ordinary Member') throw new Error('role must be one of: ' + ROLES.filter(r => r !== 'Ordinary Member').join(', '));
  if (!passwords.isValid(password)) throw new Error(passwords.RULE);
  const hash = await passwords.hashPassword(password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const u = await client.query('INSERT INTO users (username,email,password_hash,role) VALUES ($1,$2,$3,$4) RETURNING id', [username, email.toLowerCase(), hash, role]);
    const m = await client.query("INSERT INTO members (user_id,first_name,last_name,phone_number,status) VALUES ($1,$2,$3,$4,'active') RETURNING id", [u.rows[0].id, firstName, lastName, phone]);
    await client.query('UPDATE members SET an_number=$1 WHERE id=$2', ['AN' + String(m.rows[0].id).padStart(4, '0'), m.rows[0].id]);
    await client.query('INSERT INTO membership_status_history (member_id,old_status,new_status,changed_by,reason) VALUES ($1,NULL,$2,$3,$4)', [m.rows[0].id, 'active', u.rows[0].id, 'Initial officer account']);
    await client.query("INSERT INTO audit_logs (actor_user_id,action,target_type,target_id) VALUES ($1,'OFFICER_CREATED','user',$1)", [u.rows[0].id]);
    await client.query('COMMIT');
    return { userId: u.rows[0].id, memberId: m.rows[0].id };
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}

module.exports = { createOfficer };

if (require.main === module) {
  const [username, email, password, firstName, lastName, phone, role = 'Chairperson'] = process.argv.slice(2);
  const pool = createPool(process.env.DATABASE_URL);
  createOfficer(pool, { username, email, password, firstName, lastName, phone, role })
    .then(r => { console.log('Created officer account, user id', r.userId); return pool.end(); })
    .catch(e => { console.error(e.message); process.exit(1); });
}
