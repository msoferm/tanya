/**
 * סליקה - יצירת עסקאות CardCom ושליפת היסטוריה.
 * הוובהוק עצמו ב-/api/webhooks/cardcom (אין JWT).
 */
const express = require('express');
const db = require('../db');
const config = require('../config');
const cardcom = require('../services/cardcom');
const { authenticate } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate);

/** דומיין שאליו CardCom יחזיר אותנו אחרי הסליקה */
function publicBase(req) {
  return (config.publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

/**
 * POST /api/payments/create
 * Body: { lead_id, amount, num_payments, description, ld_course_id, create_invoice }
 * החזרה: { transaction_id, iframe_url, share_url, lp_id }
 */
router.post('/create', async (req, res, next) => {
  try {
    if (!cardcom.enabled()) {
      return res.status(400).json({ error: 'CardCom לא מוגדר. מלאו פרטי .env' });
    }
    const {
      lead_id, amount, num_payments = 1,
      description, ld_course_id, create_invoice = true,
    } = req.body;

    if (!lead_id) return res.status(400).json({ error: 'נדרש lead_id' });
    if (!amount || Number(amount) <= 0) {
      return res.status(400).json({ error: 'סכום חייב להיות חיובי' });
    }

    // שליפת ליד לבדיקת הרשאה ולמילוי פרטי לקוח לחשבונית
    const { rows: leadRows } = await db.query(`SELECT * FROM leads WHERE id = $1`, [lead_id]);
    const lead = leadRows[0];
    if (!lead) return res.status(404).json({ error: 'הליד לא נמצא' });
    if (req.user.role === 'telephonist' && lead.assigned_to !== req.user.id) {
      return res.status(403).json({ error: 'הליד לא משויך אליך' });
    }

    // 1) שומרים שורה ב-DB עם סטטוס pending - לפני הקריאה ל-CardCom
    const insRes = await db.query(
      `INSERT INTO transactions
        (lead_id, created_by, amount, num_payments, description, ld_course_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending')
       RETURNING *`,
      [lead.id, req.user.id, Number(amount), parseInt(num_payments, 10) || 1,
       description || null, ld_course_id || null]
    );
    const tx = insRes.rows[0];

    // 2) קוראים ל-CardCom ליצור LowProfile
    const base = publicBase(req);
    const { lpId, url, raw } = await cardcom.createLowProfile({
      amount: Number(amount),
      numPayments: parseInt(num_payments, 10) || 1,
      description: description || lead.course_name || 'תשלום לאקדמיה לתניא',
      customer: { name: lead.name, email: lead.email, phone: lead.phone },
      returnValue: tx.id,
      webhookUrl: `${base}/api/webhooks/cardcom`,
      successUrl: `${base}/payment/success?tx=${tx.id}`,
      failedUrl: `${base}/payment/failed?tx=${tx.id}`,
      createInvoice: create_invoice,
    });

    // 3) מעדכנים את ה-tx עם ה-URL וה-lp_id
    const upd = await db.query(
      `UPDATE transactions
       SET lp_id = $1, payment_url = $2, raw_response = $3::jsonb, updated_at = NOW()
       WHERE id = $4 RETURNING *`,
      [lpId, url, raw ? JSON.stringify(raw) : null, tx.id]
    );

    await db.query(
      `INSERT INTO lead_history (lead_id, user_id, action, details)
       VALUES ($1, $2, 'payment_link_created', $3)`,
      [lead.id, req.user.id,
       `נוצר קישור תשלום על סך ₪${amount}${num_payments > 1 ? ` ב-${num_payments} תשלומים` : ''}`]
    );

    res.status(201).json({
      transaction: upd.rows[0],
      iframe_url: url,
      share_url: url, // אותה כתובת ניתנת לשליחה ללקוח
      lp_id: lpId,
    });
  } catch (err) {
    const msg = err.cardcomCode
      ? `CardCom שגיאה ${err.cardcomCode}: ${err.message}`
      : err.message;
    res.status(502).json({ error: 'יצירת עסקה נכשלה', details: msg });
  }
});

/** GET /api/payments?lead_id=X - היסטוריית עסקאות */
router.get('/', async (req, res, next) => {
  try {
    const { lead_id, status } = req.query;
    const params = [];
    const where = [];
    if (lead_id) { params.push(lead_id); where.push(`t.lead_id = $${params.length}`); }
    if (status)  { params.push(status); where.push(`t.status = $${params.length}`); }
    // טלפן רואה רק את העסקאות של הלידים שלו
    if (req.user.role === 'telephonist') {
      params.push(req.user.id);
      where.push(`(t.created_by = $${params.length} OR EXISTS
                   (SELECT 1 FROM leads l WHERE l.id = t.lead_id AND l.assigned_to = $${params.length}))`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const { rows } = await db.query(`
      SELECT t.id, t.lead_id, t.amount, t.num_payments, t.description,
             t.status, t.lp_id, t.approval_number, t.last_4, t.card_brand,
             t.invoice_number, t.invoice_url, t.error_message,
             t.created_at, t.paid_at,
             l.name AS lead_name, l.phone AS lead_phone,
             u.name AS created_by_name
        FROM transactions t
        LEFT JOIN leads l ON l.id = t.lead_id
        LEFT JOIN users u ON u.id = t.created_by
       ${whereSql}
       ORDER BY t.created_at DESC
       LIMIT 200
    `, params);
    res.json(rows);
  } catch (err) { next(err); }
});

/** GET /api/payments/:id - פרטי עסקה בודדת */
router.get('/:id', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT t.*, l.name AS lead_name, l.assigned_to
         FROM transactions t LEFT JOIN leads l ON l.id = t.lead_id
        WHERE t.id = $1`, [req.params.id]
    );
    const tx = rows[0];
    if (!tx) return res.status(404).json({ error: 'עסקה לא נמצאה' });
    if (req.user.role === 'telephonist' &&
        tx.created_by !== req.user.id && tx.assigned_to !== req.user.id) {
      return res.status(403).json({ error: 'אין הרשאה' });
    }
    res.json(tx);
  } catch (err) { next(err); }
});

/**
 * POST /api/payments/:id/refresh
 * שאילתא ידנית ל-CardCom לסטטוס עסקה (אם ה-webhook לא הגיע מסיבה כלשהי).
 */
router.post('/:id/refresh', async (req, res, next) => {
  try {
    const { rows } = await db.query(`SELECT * FROM transactions WHERE id = $1`, [req.params.id]);
    const tx = rows[0];
    if (!tx) return res.status(404).json({ error: 'עסקה לא נמצאה' });
    if (!tx.lp_id) return res.status(400).json({ error: 'לעסקה אין lp_id - לא ניתן לרענן' });

    const result = await cardcom.getLpResult(tx.lp_id);
    // נשתמש ב-helper מאוחד מ-webhooks.js כדי להחיל את אותה לוגיקה
    const wh = require('./webhooks');
    if (wh.applyCardComResult) {
      await wh.applyCardComResult(tx.id, result, { actor: req.user });
    }
    const updated = await db.query(`SELECT * FROM transactions WHERE id = $1`, [tx.id]);
    res.json(updated.rows[0]);
  } catch (err) {
    res.status(502).json({ error: 'רענון נכשל', details: err.message });
  }
});

module.exports = router;
