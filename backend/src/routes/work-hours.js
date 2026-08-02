/**
 * שעות עבודה - כל משתמש מתעד ורואה רק את שלו.
 * מנהל על (super_admin) מקבל סקירה כוללת של כל הצוות.
 */
const express = require('express');
const db = require('../db');
const { authenticate, isSuperAdmin } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate);

/** ממיר ערך לשעות (מספר עשרוני חוקי בין 0 ל-24) */
function parseHours(v) {
  const n = Number(v);
  if (isNaN(n) || n < 0) return null;
  return Math.min(n, 24);
}

/**
 * GET /api/work-hours?from=&to=
 * מחזיר את רשומות המשתמש המחובר בלבד, בטווח תאריכים (ברירת מחדל: החודש הנוכחי).
 */
router.get('/', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const params = [req.user.id];
    let where = 'user_id = $1';
    if (from) { params.push(from); where += ` AND work_date >= $${params.length}`; }
    if (to) { params.push(to); where += ` AND work_date <= $${params.length}`; }
    const { rows } = await db.query(
      `SELECT id, to_char(work_date,'YYYY-MM-DD') AS work_date, hours, note
       FROM work_hours
       WHERE ${where} ORDER BY work_date`, params
    );
    const total = rows.reduce((s, r) => s + Number(r.hours), 0);
    res.json({ entries: rows, total });
  } catch (err) { next(err); }
});

/**
 * POST /api/work-hours { work_date, hours, note }
 * יוצר/מעדכן רשומה של המשתמש המחובר ליום מסוים (upsert לפי user_id+work_date).
 */
router.post('/', async (req, res, next) => {
  try {
    const { work_date, note } = req.body;
    const hours = parseHours(req.body.hours);
    if (!work_date) return res.status(400).json({ error: 'חסר תאריך' });
    if (hours == null) return res.status(400).json({ error: 'מספר שעות לא תקין' });
    const { rows } = await db.query(
      `INSERT INTO work_hours (user_id, work_date, hours, note)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, work_date)
       DO UPDATE SET hours = EXCLUDED.hours, note = EXCLUDED.note, updated_at = NOW()
       RETURNING id, to_char(work_date,'YYYY-MM-DD') AS work_date, hours, note`,
      [req.user.id, work_date, hours, note || null]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

/** DELETE /api/work-hours/:id - מחיקת רשומה של המשתמש המחובר בלבד */
router.delete('/:id', async (req, res, next) => {
  try {
    const { rowCount } = await db.query(
      `DELETE FROM work_hours WHERE id = $1 AND user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'הרשומה לא נמצאה' });
    res.json({ message: 'נמחק' });
  } catch (err) { next(err); }
});

/**
 * GET /api/work-hours/summary?from=&to=
 * מנהל על בלבד: סקירת כל הצוות - לכל משתמש סה"כ שעות + מספר ימים + פירוט יומי.
 */
router.get('/summary', isSuperAdmin, async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const params = [];
    let dateWhere = '';
    if (from) { params.push(from); dateWhere += ` AND w.work_date >= $${params.length}`; }
    if (to) { params.push(to); dateWhere += ` AND w.work_date <= $${params.length}`; }

    // כל המשתמשים הפעילים + השעות שלהם בטווח (LEFT JOIN כדי לכלול גם מי שלא דיווח)
    const { rows } = await db.query(
      `SELECT u.id AS user_id, u.name, u.role,
              COALESCE(SUM(w.hours), 0) AS total_hours,
              COUNT(w.id) AS days,
              COALESCE(
                json_agg(
                  json_build_object('id', w.id, 'work_date', to_char(w.work_date,'YYYY-MM-DD'),
                                    'hours', w.hours, 'note', w.note)
                  ORDER BY w.work_date
                ) FILTER (WHERE w.id IS NOT NULL), '[]'
              ) AS entries
         FROM users u
         LEFT JOIN work_hours w ON w.user_id = u.id${dateWhere}
        WHERE u.is_active = TRUE
        GROUP BY u.id, u.name, u.role
        ORDER BY total_hours DESC, u.name`, params
    );
    const grandTotal = rows.reduce((s, r) => s + Number(r.total_hours), 0);
    res.json({ users: rows, grandTotal });
  } catch (err) { next(err); }
});

module.exports = router;
