/**
 * הודעות פנימיות בין משתמשים (DM + הודעות הקשורות לליד).
 *
 * נתיבים:
 *   GET    /api/messages/conversations           - רשימת שיחות עם ספירת לא נקרא
 *   GET    /api/messages/unread-count            - מונה לא נקראו (לבדג'ת ב-sidebar)
 *   GET    /api/messages/with/:userId            - כל ההודעות עם משתמש מסוים
 *   GET    /api/messages/lead/:leadId            - כל ההודעות על ליד מסוים
 *   POST   /api/messages                         - שליחה
 *   POST   /api/messages/mark-read/:userId       - סימון כל ההודעות מ-userId כנקראו
 *   DELETE /api/messages/:id                     - מחיקת הודעה (רק שולח)
 */
const express = require('express');
const db = require('../db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate);

/** GET /conversations - רשימת שיחות (אחרון לכל משתמש) + ספירת לא נקרא */
router.get('/conversations', async (req, res, next) => {
  try {
    // לכל משתמש שאני שוחחתי איתו - מחזירים את ההודעה האחרונה + ספירת לא נקראו
    const { rows } = await db.query(`
      WITH partners AS (
        SELECT CASE WHEN from_user_id = $1 THEN to_user_id ELSE from_user_id END AS partner_id
        FROM messages
        WHERE from_user_id = $1 OR to_user_id = $1
      ),
      last_msg AS (
        SELECT DISTINCT ON (partner_id) *
        FROM (
          SELECT
            CASE WHEN from_user_id = $1 THEN to_user_id ELSE from_user_id END AS partner_id,
            id, body, lead_id, read_at, created_at, from_user_id
          FROM messages
          WHERE from_user_id = $1 OR to_user_id = $1
          ORDER BY created_at DESC
        ) m
        ORDER BY partner_id, created_at DESC
      ),
      unread AS (
        SELECT from_user_id AS partner_id, COUNT(*) AS unread_count
        FROM messages
        WHERE to_user_id = $1 AND read_at IS NULL
        GROUP BY from_user_id
      )
      SELECT lm.partner_id, u.name AS partner_name, u.role AS partner_role,
             lm.body AS last_body, lm.created_at AS last_at,
             lm.from_user_id AS last_from,
             lm.lead_id,
             COALESCE(unr.unread_count, 0) AS unread_count
      FROM last_msg lm
      LEFT JOIN unread unr ON unr.partner_id = lm.partner_id
      LEFT JOIN users u ON u.id = lm.partner_id
      ORDER BY lm.created_at DESC
    `, [req.user.id]);
    res.json(rows);
  } catch (err) { next(err); }
});

/** GET /unread-count - ספירת הודעות לא נקראו (לרענון badge) */
router.get('/unread-count', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS count FROM messages WHERE to_user_id = $1 AND read_at IS NULL`,
      [req.user.id]
    );
    res.json({ count: rows[0].count });
  } catch (err) { next(err); }
});

/** GET /with/:userId - כל ההודעות בין המשתמש המחובר לבין userId */
router.get('/with/:userId', async (req, res, next) => {
  try {
    const otherId = parseInt(req.params.userId, 10);
    if (!otherId) return res.status(400).json({ error: 'userId לא תקין' });

    const { rows } = await db.query(`
      SELECT m.*, l.name AS lead_name
      FROM messages m
      LEFT JOIN leads l ON l.id = m.lead_id
      WHERE (m.from_user_id = $1 AND m.to_user_id = $2)
         OR (m.from_user_id = $2 AND m.to_user_id = $1)
      ORDER BY m.created_at ASC
      LIMIT 500
    `, [req.user.id, otherId]);
    res.json(rows);
  } catch (err) { next(err); }
});

/** GET /lead/:leadId - הודעות הקשורות לליד מסוים. רק משתתפים רואים. */
router.get('/lead/:leadId', async (req, res, next) => {
  try {
    const { rows } = await db.query(`
      SELECT m.*,
             fu.name AS from_name,
             tu.name AS to_name
      FROM messages m
      LEFT JOIN users fu ON fu.id = m.from_user_id
      LEFT JOIN users tu ON tu.id = m.to_user_id
      WHERE m.lead_id = $1
        AND (m.from_user_id = $2 OR m.to_user_id = $2
             OR $3 IN ('manager', 'super_admin', 'team_lead'))
      ORDER BY m.created_at ASC
    `, [req.params.leadId, req.user.id, req.user.role]);
    res.json(rows);
  } catch (err) { next(err); }
});

/** POST / - שליחה */
router.post('/', async (req, res, next) => {
  try {
    const { to_user_id, body, lead_id } = req.body;
    if (!to_user_id || !body || !body.trim()) {
      return res.status(400).json({ error: 'נדרשים נמען וטקסט' });
    }
    if (to_user_id === req.user.id) {
      return res.status(400).json({ error: 'לא ניתן לשלוח הודעה לעצמך' });
    }
    // וידוא שהנמען קיים
    const tgt = await db.query(`SELECT id FROM users WHERE id = $1 AND is_active = TRUE`, [to_user_id]);
    if (!tgt.rows[0]) return res.status(404).json({ error: 'הנמען לא נמצא' });

    const { rows } = await db.query(`
      INSERT INTO messages (from_user_id, to_user_id, lead_id, body)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    `, [req.user.id, to_user_id, lead_id || null, body.trim()]);

    // רישום ביומן הליד אם רלוונטי
    if (lead_id) {
      const recipient = (await db.query(`SELECT name FROM users WHERE id = $1`, [to_user_id])).rows[0];
      await db.query(`
        INSERT INTO lead_history (lead_id, user_id, action, details)
        VALUES ($1, $2, 'message', $3)
      `, [lead_id, req.user.id,
          `הודעה ל-${recipient?.name || '?'}: ${body.trim().slice(0, 80)}`]);
    }
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

/** POST /mark-read/:userId - מסמן את כל ההודעות שהתקבלו מאותו משתמש כנקראו */
router.post('/mark-read/:userId', async (req, res, next) => {
  try {
    const otherId = parseInt(req.params.userId, 10);
    const { rowCount } = await db.query(`
      UPDATE messages SET read_at = NOW()
      WHERE to_user_id = $1 AND from_user_id = $2 AND read_at IS NULL
    `, [req.user.id, otherId]);
    res.json({ marked: rowCount });
  } catch (err) { next(err); }
});

/** DELETE /:id - מחיקת הודעה (רק השולח יכול) */
router.delete('/:id', async (req, res, next) => {
  try {
    const { rows } = await db.query(`SELECT from_user_id FROM messages WHERE id = $1`, [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'הודעה לא נמצאה' });
    if (rows[0].from_user_id !== req.user.id) {
      return res.status(403).json({ error: 'רק השולח יכול למחוק' });
    }
    await db.query(`DELETE FROM messages WHERE id = $1`, [req.params.id]);
    res.json({ message: 'נמחק' });
  } catch (err) { next(err); }
});

module.exports = router;
