async function audit(db, actorUserId, action, targetType, targetId, details) {
  await db.query(
    'INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, details) VALUES ($1,$2,$3,$4,$5)',
    [actorUserId || null, action, targetType || null, targetId || null, details ? JSON.stringify(details) : null]
  );
}
module.exports = { audit };
