const { ROLES } = require('./validate');

const PERMISSIONS = {
  'members.view_all': 'See the full member list',
  'members.change_status': 'Approve members and change their status',
  'members.view_history': 'See a member\'s status history',
  'contributions.record': 'Record contributions',
  'contributions.reverse': 'Reverse contributions',
  'contributions.view_ledger': 'See any member\'s contribution ledger',
  'contributions.view_summary': 'See group contribution totals',
  'offices.view': 'See office holders and transfers',
  'offices.propose': 'Propose an office transfer',
  'offices.approve': 'Approve or reject office transfers',
  'permissions.manage': 'Change which role has which permission',
  'audit.view': 'Read the audit log',
  'constitution.manage': 'Publish and replace the constitution',
  'income.record': 'Record donations, grants, fines and other income',
  'income.reverse': 'Reverse an income entry',
  'income.view': 'See all donations, grants, fines and other income',
  'projects.manage': 'Publish and update projects',
  'users.issue_reset': 'Issue a one-time password reset code to a member',
};
const OFFICE_ROLES = ROLES.filter(r => r !== 'Ordinary Member');

async function permissionsFor(db, role) {
  const r = await db.query('SELECT permission FROM role_permissions WHERE role = $1 ORDER BY permission', [role]);
  return r.rows.map(x => x.permission);
}
async function hasPermission(db, role, permission) {
  const r = await db.query('SELECT 1 FROM role_permissions WHERE role = $1 AND permission = $2', [role, permission]);
  return r.rows.length > 0;
}
module.exports = { PERMISSIONS, OFFICE_ROLES, permissionsFor, hasPermission };
