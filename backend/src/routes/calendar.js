/**
 * אירועי לוח-שנה.
 * - אירוע כללי (owner_id IS NULL): כל המשתמשים רואים אותו.
 * - אירוע אישי (owner_id = X): רק הבעלים והמנהלים רואים אותו.
 * - כל משתמש יכול ליצור אירוע אישי לעצמו.
 * - יצירת אירוע כללי - מנהל ומעלה בלבד.
 */
const express = require('express');
const db = require('../db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate);

const ADMIN_ROLES = ['manager', 'super_admin'];

/** GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD&scope=mine|shared|all */
router.get('/', async (req, res, next) => {
  try {
    const fromDate = req.query.from || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const toDate = req.query.to || new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
    const scope = req.query.scope || 'all';

    const params = [fromDate, toDate];
    let visibility;
    if (scope === 'mine') {
      params.push(req.user.id);
      visibility = `owner_id = $${params.length}`;
    } else if (scope === 'shared') {
      visibility = `owner_id IS NULL`;
    } else {
      // all = אירועים כללים + האישיים שלי
      params.push(req.user.id);
      visibility = `(owner_id IS NULL OR owner_id = $${params.length})`;
    }

    const { rows } = await db.query(
      `SELECT e.*, u.name AS created_by_name,
              (e.owner_id IS NOT NULL) AS is_personal
       FROM calendar_events e
       LEFT JOIN users u ON u.id = e.created_by
       WHERE start_at >= $1::date AND start_at <= ($2::date + INTERVAL '1 day')
         AND ${visibility}
       ORDER BY start_at ASC`,
      params
    );
    res.json(rows);
  } catch (err) { next(err); }
});

/** POST /api/calendar - יצירת אירוע (כללי או אישי)
 *  כל המשתמשים (כולל טלפן) יכולים ליצור אירוע משותף או אישי לפי בחירתם.
 *  is_personal=true → אירוע אישי (רק היוצר רואה)
 *  is_personal=false (ברירת מחדל) → אירוע משותף (כולם רואים) */
router.post('/', async (req, res, next) => {
  try {
    const { title, description, start_at, end_at, color, all_day, is_personal } = req.body;
    if (!title || !start_at) {
      return res.status(400).json({ error: 'נדרשים כותרת ותאריך התחלה' });
    }
    const ownerId = is_personal ? req.user.id : null;

    const { rows } = await db.query(
      `INSERT INTO calendar_events (title, description, start_at, end_at, color, all_day, created_by, owner_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *,
         (owner_id IS NOT NULL) AS is_personal`,
      [title.trim(), description || null, start_at, end_at || null,
       color || '#079965', !!all_day, req.user.id, ownerId]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

/** PUT /api/calendar/:id - עדכון */
router.put('/:id', async (req, res, next) => {
  try {
    // בדיקת הרשאה
    const ev = (await db.query('SELECT * FROM calendar_events WHERE id = $1', [req.params.id])).rows[0];
    if (!ev) return res.status(404).json({ error: 'האירוע לא נמצא' });
    const isAdmin = ADMIN_ROLES.includes(req.user.role);
    const isOwner = ev.owner_id === req.user.id;
    if (ev.owner_id && !isOwner && !isAdmin) {
      return res.status(403).json({ error: 'אין הרשאה לערוך אירוע אישי של משתמש אחר' });
    }
    if (!ev.owner_id && !isAdmin && req.user.role !== 'team_lead') {
      // אירוע כללי - רק אדמין/team_lead יכולים לערוך
      return res.status(403).json({ error: 'אין הרשאה לערוך אירוע כללי' });
    }

    const { title, description, start_at, end_at, color, all_day, is_personal } = req.body;
    // אם is_personal מועבר במפורש, גם מעדכנים owner_id
    let ownerUpdate = '';
    const params2 = [title || null, description ?? null, start_at || null,
       end_at !== undefined ? end_at : null,
       color || null, all_day ?? null];
    if (is_personal !== undefined) {
      params2.push(is_personal ? req.user.id : null);
      ownerUpdate = `, owner_id = $${params2.length}`;
    }
    params2.push(req.params.id);
    const { rows } = await db.query(
      `UPDATE calendar_events SET
         title = COALESCE($1, title),
         description = COALESCE($2, description),
         start_at = COALESCE($3, start_at),
         end_at = $4,
         color = COALESCE($5, color),
         all_day = COALESCE($6, all_day)
         ${ownerUpdate},
         updated_at = NOW()
       WHERE id = $${params2.length} RETURNING *,
         (owner_id IS NOT NULL) AS is_personal`,
      params2
    );
    res.json(rows[0]);
  } catch (err) { next(err); }
});

/** DELETE /api/calendar/:id */
router.delete('/:id', async (req, res, next) => {
  try {
    const ev = (await db.query('SELECT * FROM calendar_events WHERE id = $1', [req.params.id])).rows[0];
    if (!ev) return res.status(404).json({ error: 'האירוע לא נמצא' });
    const isAdmin = ADMIN_ROLES.includes(req.user.role);
    const isOwner = ev.owner_id === req.user.id;
    if (ev.owner_id && !isOwner && !isAdmin) {
      return res.status(403).json({ error: 'אין הרשאה' });
    }
    if (!ev.owner_id && !isAdmin && req.user.role !== 'team_lead') {
      return res.status(403).json({ error: 'אין הרשאה למחוק אירוע כללי' });
    }
    await db.query(`DELETE FROM calendar_events WHERE id = $1`, [req.params.id]);
    res.json({ message: 'האירוע נמחק' });
  } catch (err) { next(err); }
});

module.exports = router;
