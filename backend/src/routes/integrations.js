/**
 * נתיבי אינטגרציה - WooCommerce, LearnDash, מיילים, חלוקת לידים, וובהוקים, מיפוי קורסים.
 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const wc = require('../services/woocommerce');
const ld = require('../services/learndash');
const cardcom = require('../services/cardcom');
const email = require('../services/email');
const { authenticate, isSuperAdmin } = require('../middleware/auth');
const { normalizePhone } = require('../utils/phone');

const router = express.Router();
router.use(authenticate);

/** GET /api/integrations/status - מצב החיבורים + כתובות הוובהוק */
router.get('/status', isSuperAdmin, (req, res) => {
  // PUBLIC_URL מוודא שכתובות הוובהוק מופיעות עם הדומיין הציבורי הקבוע
  // (ולא עם כתובת ה-Cloud Function הזמנית).
  const base = (config.publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  res.json({
    woocommerce: { enabled: wc.enabled(), url: config.woocommerce.url },
    learndash: { enabled: ld.enabled(), url: config.learndash.url },
    cardcom: {
      enabled: cardcom.enabled(),
      terminal: config.cardcom.terminalNumber,
      testMode: config.cardcom.testMode,
      invoiceEnabled: config.cardcom.invoice.enabled,
      maxPayments: config.cardcom.maxPayments,
    },
    email: { enabled: email.isEnabled() },
    webhooks: {
      token: config.webhookToken,
      elementorUrl: `${base}/api/webhooks/elementor?token=${config.webhookToken}`,
      woocommerceUrl: `${base}/api/webhooks/woocommerce?token=${config.webhookToken}`,
      formUrl: `${base}/api/webhooks/form`,
      formAllowedOrigins: config.publicForm.allowedOrigins,
      cardcomUrl: `${base}/api/webhooks/cardcom`,
    },
  });
});

/** POST /api/integrations/cardcom/test - בדיקת חיבור */
router.post('/cardcom/test', isSuperAdmin, async (req, res) => {
  try {
    if (!cardcom.enabled()) {
      return res.status(400).json({ error: 'CardCom לא מוגדר ב-.env' });
    }
    const r = await cardcom.testConnection();
    res.json(r);
  } catch (err) {
    res.status(502).json({ error: 'בדיקת CardCom נכשלה', details: err.message });
  }
});

/** POST /api/integrations/woocommerce/test - בדיקת חיבור */
router.post('/woocommerce/test', isSuperAdmin, async (req, res) => {
  try {
    if (!wc.enabled()) {
      return res.status(400).json({ error: 'WooCommerce לא מוגדר בקובץ .env' });
    }
    const result = await wc.testConnection();
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: 'החיבור ל-WooCommerce נכשל', details: err.message });
  }
});

/** POST /api/integrations/learndash/test - בדיקת חיבור */
router.post('/learndash/test', isSuperAdmin, async (req, res) => {
  try {
    if (!ld.enabled()) {
      return res.status(400).json({ error: 'LearnDash לא מוגדר - מלאו WP_URL, WP_APP_USERNAME, WP_APP_PASSWORD' });
    }
    const result = await ld.testConnection();
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: 'החיבור ל-LearnDash נכשל', details: err.message });
  }
});

/** GET /api/integrations/learndash/courses - רשימת קורסים (למסך מיפוי) */
router.get('/learndash/courses', isSuperAdmin, async (req, res) => {
  try {
    if (!ld.enabled()) return res.json([]);
    const courses = await ld.listCourses();
    res.json(courses);
  } catch (err) {
    res.status(502).json({ error: 'שליפת הקורסים נכשלה', details: err.message });
  }
});

/** GET/POST /api/integrations/course-mapping - מיפוי מוצרי WooCommerce לקורסי LearnDash */
router.get('/course-mapping', isSuperAdmin, async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT id, wc_product_id, ld_course_id, course_label
         FROM course_mapping ORDER BY wc_product_id`
    );
    res.json(rows);
  } catch (err) { next(err); }
});

router.post('/course-mapping', isSuperAdmin, async (req, res, next) => {
  try {
    const { wc_product_id, ld_course_id, course_label } = req.body;
    if (!wc_product_id || !ld_course_id) {
      return res.status(400).json({ error: 'נדרשים מזהה מוצר WooCommerce ומזהה קורס LearnDash' });
    }
    const { rows } = await db.query(
      `INSERT INTO course_mapping (wc_product_id, ld_course_id, course_label)
       VALUES ($1, $2, $3)
       ON CONFLICT (wc_product_id) DO UPDATE
       SET ld_course_id = EXCLUDED.ld_course_id,
           course_label = EXCLUDED.course_label
       RETURNING *`,
      [wc_product_id, ld_course_id, course_label || null]
    );
    res.json(rows[0]);
  } catch (err) { next(err); }
});

router.delete('/course-mapping/:id', isSuperAdmin, async (req, res, next) => {
  try {
    await db.query(`DELETE FROM course_mapping WHERE id = $1`, [req.params.id]);
    res.json({ message: 'המיפוי נמחק' });
  } catch (err) { next(err); }
});

/**
 * POST /api/integrations/woocommerce/sync
 * מושך הזמנות אחרונות ומסמן לידים תואמים כ"רכשו".
 */
router.post('/woocommerce/sync', isSuperAdmin, async (req, res, next) => {
  try {
    if (!wc.enabled()) {
      return res.status(400).json({ error: 'WooCommerce לא מוגדר' });
    }
    const days = parseInt(req.body.days, 10) || 30;
    const after = new Date(Date.now() - days * 86400000).toISOString();
    const orders = await wc.listRecentOrders({ after, perPage: 100 });

    let matched = 0;
    for (const order of orders) {
      const emailAddr = order.billing?.email ? order.billing.email.toLowerCase() : null;
      const phoneNorm = normalizePhone(order.billing?.phone);
      if (!emailAddr && !phoneNorm) continue;
      const course = order.line_items?.[0]?.name || null;

      const { rows } = await db.query(
        `UPDATE leads SET is_customer = TRUE,
           purchased_at = COALESCE(purchased_at, $1),
           wc_order_id = $2, wc_customer_id = $3,
           course_name = COALESCE(course_name, $4), updated_at = NOW()
         WHERE ($5::text IS NOT NULL AND lower(email) = $5)
            OR ($6::text IS NOT NULL AND phone_normalized = $6)
         RETURNING id`,
        [order.date_created || new Date(), order.id, order.customer_id || null,
         course, emailAddr, phoneNorm]
      );
      matched += rows.length;
    }
    res.json({ ordersChecked: orders.length, leadsMatched: matched });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/integrations/leads/:id/create-account
 * יוצר משתמש באתר ה-WordPress עבור הליד ושולח אליו פרטי התחברות במייל.
 * טלפן יכול ליצור חשבון רק לליד שמשויך אליו.
 */
router.post('/leads/:id/create-account', async (req, res, next) => {
  try {
    if (!wc.enabled()) {
      return res.status(400).json({ error: 'WooCommerce לא מוגדר' });
    }
    const { rows } = await db.query(`SELECT * FROM leads WHERE id = $1`, [req.params.id]);
    const lead = rows[0];
    if (!lead) return res.status(404).json({ error: 'הליד לא נמצא' });
    if (req.user.role === 'telephonist' && lead.assigned_to !== req.user.id) {
      return res.status(403).json({ error: 'הליד לא משויך אליך' });
    }
    if (!lead.email) return res.status(400).json({ error: 'לליד אין כתובת מייל' });

    const password = crypto.randomBytes(6).toString('base64').replace(/[^a-zA-Z0-9]/g, '') + '!7';
    const [firstName, ...rest] = String(lead.name || '').trim().split(/\s+/);

    const { customer, created } = await wc.createCustomer({
      email: lead.email,
      firstName: firstName || '',
      lastName: rest.join(' '),
      password,
      phone: lead.phone,
    });

    // שיוך קורס LearnDash ידני (אם super admin בחר)
    let enrolledLabel = null;
    if (ld.enabled() && req.body.ldCourseId) {
      try {
        await ld.enrollUserInCourse(customer.id, req.body.ldCourseId);
        enrolledLabel = `קורס #${req.body.ldCourseId}`;
      } catch (e) {
        console.error('❌ LearnDash enroll נכשל:', e.message);
      }
    }

    const mailResult = await email.sendCourseCredentials({
      to: lead.email,
      name: lead.name,
      username: customer.username || lead.email,
      password,
      loginUrl: wc.loginUrl(),
      courseName: req.body.courseName || lead.course_name,
    });

    await db.query(
      `UPDATE leads SET wc_customer_id = $1, course_name = COALESCE($2, course_name),
         updated_at = NOW() WHERE id = $3`,
      [customer.id, req.body.courseName || null, lead.id]
    );
    await db.query(
      `INSERT INTO lead_history (lead_id, user_id, action, details)
       VALUES ($1, $2, 'account_created', $3)`,
      [lead.id, req.user.id,
       `נוצר חשבון באתר (#${customer.id})` +
       (enrolledLabel ? ` + ${enrolledLabel}` : '') +
       (mailResult.sent ? ' ונשלח מייל' : ' - המייל לא נשלח')]
    );

    res.json({
      ok: true,
      wcCustomerId: customer.id,
      alreadyExisted: !created,
      emailSent: mailResult.sent,
      enrolled: enrolledLabel,
    });
  } catch (err) {
    const detail = err.response?.data?.message || err.message;
    res.status(502).json({ error: 'יצירת החשבון נכשלה', details: detail });
  }
});

/** GET / PUT  /api/integrations/distribution - הגדרות חלוקת לידים */
router.get('/distribution', isSuperAdmin, async (req, res, next) => {
  try {
    const { rows } = await db.query(`SELECT value FROM settings WHERE key = 'distribution'`);
    res.json(rows[0]?.value || { mode: 'balanced', enabled: true });
  } catch (err) {
    next(err);
  }
});

router.put('/distribution', isSuperAdmin, async (req, res, next) => {
  try {
    const value = { mode: 'balanced', enabled: req.body.enabled !== false };
    await db.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ('distribution', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
      [JSON.stringify(value)]
    );
    res.json(value);
  } catch (err) {
    next(err);
  }
});

/** GET / PUT /api/integrations/auto-account - הגדרת יצירת חשבון אוטומטית בעת רכישה */
router.get('/auto-account', isSuperAdmin, async (req, res, next) => {
  try {
    const { rows } = await db.query(`SELECT value FROM settings WHERE key = 'auto_account'`);
    res.json(rows[0]?.value || { enabled: false, sendEmail: true, enrollLearnDash: true });
  } catch (err) { next(err); }
});

router.put('/auto-account', isSuperAdmin, async (req, res, next) => {
  try {
    const value = {
      enabled: req.body.enabled === true,
      sendEmail: req.body.sendEmail !== false,
      enrollLearnDash: req.body.enrollLearnDash !== false,
    };
    await db.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ('auto_account', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
      [JSON.stringify(value)]
    );
    res.json(value);
  } catch (err) { next(err); }
});

module.exports = router;
