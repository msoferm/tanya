/**
 * תבניות הודעות וואטסאפ - הודעות מוכנות מראש לשליחה ללקוחות.
 * כל טלפן יכול לבחור תבנית, המערכת תחליף פלייסהולדרים ותפתח את WhatsApp Web.
 *
 * פלייסהולדרים נתמכים: {name}, {first_name}, {agent_name}, {course}, {phone}
 * (ההחלפה נעשית ב-frontend בעת השליחה - כאן רק שומרים/מנהלים את התבניות).
 */
const express = require('express');
const db = require('../db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate);

/** GET /api/whatsapp-templates - כולם רואים את התבניות הפעילות */
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT id, name, body, sort_order, is_active
       FROM whatsapp_templates
       WHERE is_active = TRUE
       ORDER BY sort_order, id`
    );
    res.json(rows);
  } catch (err) { next(err); }
});

/** GET /api/whatsapp-templates/all - גם הלא פעילות (מנהל ומעלה) */
router.get('/all', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT id, name, body, sort_order, is_active, created_at, updated_at
       FROM whatsapp_templates ORDER BY sort_order, id`
    );
    res.json(rows);
  } catch (err) { next(err); }
});

/** POST /api/whatsapp-templates - יצירת תבנית (מנהל ומעלה) */
router.post('/', async (req, res, next) => {
  try {
    const { name, body, sort_order = 0, is_active = true } = req.body;
    if (!name || !body) {
      return res.status(400).json({ error: 'נדרשים שם וטקסט התבנית' });
    }
    const { rows } = await db.query(
      `INSERT INTO whatsapp_templates (name, body, sort_order, is_active)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [name.trim(), body, parseInt(sort_order, 10) || 0, is_active !== false]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

/** PUT /api/whatsapp-templates/:id - עדכון תבנית */
router.put('/:id', async (req, res, next) => {
  try {
    const { name, body, sort_order, is_active } = req.body;
    const fields = [];
    const vals = [];
    let i = 1;
    for (const [col, val] of Object.entries({ name, body, sort_order, is_active })) {
      if (val !== undefined) {
        fields.push(`${col} = $${i++}`);
        vals.push(val);
      }
    }
    if (!fields.length) return res.status(400).json({ error: 'אין שדות לעדכון' });
    vals.push(req.params.id);
    const { rows } = await db.query(
      `UPDATE whatsapp_templates SET ${fields.join(', ')}, updated_at = NOW()
       WHERE id = $${i} RETURNING *`, vals
    );
    if (!rows[0]) return res.status(404).json({ error: 'התבנית לא נמצאה' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

/** DELETE /api/whatsapp-templates/:id - מחיקה */
router.delete('/:id', async (req, res, next) => {
  try {
    await db.query(`DELETE FROM whatsapp_templates WHERE id = $1`, [req.params.id]);
    res.json({ message: 'התבנית נמחקה' });
  } catch (err) { next(err); }
});

module.exports = router;
