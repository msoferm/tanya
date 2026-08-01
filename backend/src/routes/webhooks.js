/**
 * נתיבי וובהוק - נקראים ע"י מערכות חיצוניות (אלמנטור, טופס באתר, WooCommerce).
 * אין כאן JWT - האימות נעשה ע"י WEBHOOK_TOKEN.
 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const { createLead } = require('../services/leads');
const { normalizePhone } = require('../utils/phone');
const wc = require('../services/woocommerce');
const ld = require('../services/learndash');
const cardcom = require('../services/cardcom');
const email = require('../services/email');

const router = express.Router();

/** אימות הטוקן - מתוך query, header או גוף הבקשה */
function checkToken(req, res, next) {
  const token = req.query.token || req.headers['x-webhook-token'] || req.body.token;
  // לוג זמני - מציג כל קריאת webhook גם אם נכשלה באימות
  console.log('🔐 Webhook auth check:',
    'path=', req.path,
    'token_present=', !!token,
    'token_in_query=', !!req.query.token,
    'token_in_body=', !!req.body.token,
    'content_type=', req.headers['content-type'] || 'none',
    'user_agent=', (req.headers['user-agent'] || '').slice(0, 50)
  );
  if (token !== config.webhookToken) {
    console.log('❌ Webhook token mismatch. Got:', token ? token.slice(0, 20) + '...' : '(none)');
    return res.status(401).json({ error: 'טוקן וובהוק שגוי' });
  }
  next();
}

/** משטח אובייקט מקונן (form_fields[name]) למפתחות פשוטים */
function flatten(obj, out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      // אלמנטור שולח לעיתים { value: '...' }
      if ('value' in v) out[k.toLowerCase()] = v.value;
      else flatten(v, out);
    } else {
      out[k.toLowerCase()] = v;
    }
  }
  return out;
}

/** מאתר ערך לפי כמה שמות מפתח אפשריים */
function pick(flat, names) {
  for (const n of names) {
    if (flat[n] != null && flat[n] !== '') return flat[n];
  }
  return null;
}

/** הוצאת UTM params מתוך URL (אם יש בו ?utm_source=... וכו') */
function extractUtmFromUrl(urlStr) {
  if (!urlStr) return {};
  try {
    const u = new URL(urlStr);
    return {
      utm_source: u.searchParams.get('utm_source') || null,
      utm_medium: u.searchParams.get('utm_medium') || null,
      utm_campaign: u.searchParams.get('utm_campaign') || null,
      utm_term: u.searchParams.get('utm_term') || null,
      utm_content: u.searchParams.get('utm_content') || null,
    };
  } catch (_) { return {}; }
}

/** הוצאת נתוני ליד סטנדרטיים מאובייקט שטוח (משותף לטופס ולאלמנטור) */
function extractLeadData(flat) {
  // אלמנטור ממיר רווחים בשמות שדות לקווים תחתונים. ננסה התאמה
  // גם לערכים עם רווחים וגם עם _ - וגם לפי "מכיל את המילה".
  const findByKeyword = (keywords) => {
    for (const [k, v] of Object.entries(flat)) {
      if (v == null || v === '') continue;
      const key = String(k).toLowerCase();
      for (const kw of keywords) {
        if (key === kw.toLowerCase()) return v;
      }
    }
    for (const [k, v] of Object.entries(flat)) {
      if (v == null || v === '') continue;
      const key = String(k).toLowerCase();
      for (const kw of keywords) {
        if (key.includes(kw.toLowerCase())) return v;
      }
    }
    return null;
  };

  // landing_page יכול להיות בשדה נפרד או "קישור לעמוד" של אלמנטור
  const landingPage = findByKeyword([
    'page_url', 'landing_page', 'referrer', 'page-url',
    'קישור לעמוד', 'קישור_לעמוד', 'page url',
  ]);

  // UTM ראשון מתוך השדות המוסתרים בטופס (אם הוגדרו)
  const fromFields = {
    utm_source: pick(flat, ['utm_source']),
    utm_medium: pick(flat, ['utm_medium']),
    utm_campaign: pick(flat, ['utm_campaign']),
    utm_term: pick(flat, ['utm_term']),
    utm_content: pick(flat, ['utm_content']),
  };
  // UTM שני - חולץ מ-URL של דף הטופס אם השדות לא הוגדרו כשדות נסתרים
  const fromUrl = extractUtmFromUrl(landingPage);
  // עדיפות: שדה מפורש -> חילוץ מ-URL
  const utm = {
    utm_source: fromFields.utm_source || fromUrl.utm_source,
    utm_medium: fromFields.utm_medium || fromUrl.utm_medium,
    utm_campaign: fromFields.utm_campaign || fromUrl.utm_campaign,
    utm_term: fromFields.utm_term || fromUrl.utm_term,
    utm_content: fromFields.utm_content || fromUrl.utm_content,
  };

  // תשובת השדה "אני רוצה להירשם ל..." בטופס (dropdown / רדיו / טקסט).
  // מתאים לפי ה-ID המדויק של השדה בטופס תניא מאמנים (field_abb9adf),
  // וגם לכל שדה שה-ID/התווית שלו מכילים מילת מפתח של הרשמה/עניין
  // (כדי שגם טפסים אחרים ייקלטו בלי שינוי).
  const interest = findByKeyword([
    'field_abb9adf',
    'interest', 'register', 'registration', 'signup', 'reason',
    'רוצה להירשם', 'רוצה_להירשם', 'להירשם', 'רוצה', 'מעוניין',
    'סיבה', 'תחום', 'קורס_מבוקש', 'קורס מבוקש',
  ]);

  const data = {
    name: findByKeyword(['name', 'full_name', 'fullname', 'שם', 'שם מלא', 'שם_מלא']),
    phone: findByKeyword(['phone', 'tel', 'telephone', 'mobile', 'טלפון', 'נייד', 'טלפון_נייד']),
    email: findByKeyword(['email', 'e-mail', 'מייל', 'אימייל', 'דואל', 'אי-מייל', 'כתובת_אימייל', 'כתובת אימייל']),
    notes: findByKeyword(['message', 'notes', 'הודעה', 'הערות', 'תגובה', 'תגובה_באינסטגרם']),
    interest,
    // שם הטופס - אלמנטור שולח form_name בגוף הבקשה
    form_name: pick(flat, ['form_name']),
    ...utm,
    landing_page: landingPage,
  };
  data.source = data.utm_source || data.utm_campaign || 'טופס אתר';
  return data;
}

/**
 * POST /api/webhooks/elementor?token=...
 * קולט שליחת טופס מאלמנטור Pro (פעולת Webhook) כולל פרמטרי UTM.
 */
router.post('/elementor', checkToken, async (req, res, next) => {
  const client = await db.getClient();
  try {
    const source = req.body.form_fields || req.body.fields || req.body;
    const flat = flatten(source);
    flatten(req.body, flat);
    const data = extractLeadData(flat);

    // שם הטופס: אלמנטור שולח אותו בתוך form.name (מקונן), ולעיתים כ-form_name שטוח.
    // חשוב לקרוא ישירות מ-req.body ולא מהאובייקט המשוטח, כי שם השדה "name" של
    // הליד דורס את form.name בתהליך השיטוח.
    data.form_name = req.body?.form?.name || req.body?.form_name || data.form_name || null;

    // סיבת הרשמה / בחירת מסלול: קליטה גנרית של כל שדה בחירה (select/radio)
    // מכל טופס - בלי צורך למפות ID ספציפי לכל טופס. מדלגים על שדות אישור
    // (acceptance) כמו תיבת הסכמה לדיוור.
    const rawFields = req.body?.fields || req.body?.form_fields || {};
    const choiceVals = [];
    if (rawFields && typeof rawFields === 'object') {
      for (const f of Object.values(rawFields)) {
        if (f && typeof f === 'object' && ['select', 'radio'].includes(f.type)) {
          const v = String(f.value ?? f.raw_value ?? '').trim();
          if (v) choiceVals.push(v);
        }
      }
    }
    if (choiceVals.length) data.interest = choiceVals.join(' · ');

    // לוג מפורט - מציג את ה-UTM וכל מה שנקלט מהטופס
    console.log('📨 Elementor extracted:', JSON.stringify({
      form_name: data.form_name,
      name: data.name, phone: data.phone, email: data.email,
      utm_source: data.utm_source, utm_medium: data.utm_medium,
      utm_campaign: data.utm_campaign,
      landing_page: data.landing_page,
    }));

    await client.query('BEGIN');
    const result = await createLead(client, data, {
      autoAssign: true,
      sourceLabel: `אלמנטור${data.utm_source ? ' / ' + data.utm_source : ''}`,
    });
    await client.query('COMMIT');
    const utmInfo = result.lead?.utm_source
      ? ` | UTM: ${result.lead.utm_source}/${result.lead.utm_medium || '-'}/${result.lead.utm_campaign || '-'}`
      : '';
    console.log('📨 Elementor result:', result.duplicate
      ? `duplicate of #${result.lead.id} (${result.lead.name || result.lead.email})${utmInfo}`
      : `created #${result.lead.id}${utmInfo}`);

    // אלמנטור מצפה ל-200 OK. 201 (Created) גורם לו להציג שגיאה במשתמש.
    if (result.duplicate) {
      return res.status(200).json({ ok: true, duplicate: true, leadId: result.lead.id });
    }
    res.status(200).json({ ok: true, leadId: result.lead.id, assignedTo: result.lead.assigned_to });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

/**
 * POST /api/webhooks/form
 * נתיב ציבורי לטופס באתר tanya.academy/form/. מקבל JSON ישירות מהדפדפן.
 * ה-CORS מטופל ב-server.js (allowlist לדומיינים מורשים).
 * דוגמת fetch ב-frontend:
 *   fetch('https://tanya-cc32b.web.app/api/webhooks/form', {
 *     method: 'POST',
 *     headers: { 'Content-Type': 'application/json' },
 *     body: JSON.stringify({ name, phone, email, message,
 *                            utm_source, utm_medium, utm_campaign })
 *   })
 */
router.post('/form', async (req, res, next) => {
  const client = await db.getClient();
  try {
    const flat = flatten(req.body);
    const data = extractLeadData(flat);

    if (!data.phone && !data.email) {
      return res.status(400).json({ error: 'נדרש טלפון או מייל' });
    }

    await client.query('BEGIN');
    const result = await createLead(client, data, {
      autoAssign: true,
      sourceLabel: `טופס אתר${data.utm_source ? ' / ' + data.utm_source : ''}`,
    });
    await client.query('COMMIT');

    if (result.duplicate) {
      return res.json({ ok: true, duplicate: true, message: 'תודה! פנייה דומה כבר התקבלה.' });
    }
    res.status(201).json({ ok: true, message: 'הפנייה התקבלה. ניצור איתך קשר בקרוב.' });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
});

/**
 * יוצר חשבון WP + קורס LearnDash + מייל ללקוח.
 * משמש את ה-webhook של WooCommerce ואת הכפתור הידני בכרטיס ליד.
 */
async function provisionAccountForLead(lead, order) {
  // אם אין מייל לליד - אי אפשר לפתוח חשבון
  if (!lead.email) return { skipped: true, reason: 'אין מייל לליד' };
  if (!wc.enabled()) return { skipped: true, reason: 'WooCommerce לא מוגדר' };

  const password = crypto.randomBytes(6).toString('base64').replace(/[^a-zA-Z0-9]/g, '') + '!7';
  const [firstName, ...rest] = String(lead.name || '').trim().split(/\s+/);

  const { customer, created } = await wc.createCustomer({
    email: lead.email,
    firstName: firstName || '',
    lastName: rest.join(' '),
    password,
    phone: lead.phone,
  });

  // שיוך קורסי LearnDash לפי המוצרים שבהזמנה
  const enrolled = [];
  if (order && ld.enabled() && Array.isArray(order.line_items)) {
    const productIds = order.line_items.map((li) => li.product_id).filter(Boolean);
    if (productIds.length) {
      const { rows: mappings } = await db.query(
        `SELECT wc_product_id, ld_course_id, course_label
           FROM course_mapping
           WHERE wc_product_id = ANY($1::bigint[])`,
        [productIds]
      );
      for (const m of mappings) {
        try {
          await ld.enrollUserInCourse(customer.id, m.ld_course_id);
          enrolled.push(m.course_label || `Course #${m.ld_course_id}`);
        } catch (err) {
          console.error(`❌ LearnDash enroll נכשל למוצר ${m.wc_product_id}:`, err.message);
        }
      }
    }
  }

  const courseName = enrolled.join(', ') ||
                     order?.line_items?.[0]?.name ||
                     lead.course_name;

  const mailResult = await email.sendCourseCredentials({
    to: lead.email,
    name: lead.name,
    username: customer.username || lead.email,
    password,
    loginUrl: wc.loginUrl(),
    courseName,
  });

  return {
    created: !created ? false : true,
    customerId: customer.id,
    enrolledCourses: enrolled,
    emailSent: mailResult.sent,
    courseName,
  };
}

/**
 * POST /api/webhooks/woocommerce?token=...
 * קולט וובהוק הזמנה מ-WooCommerce ומסמן את הליד התואם כ"רכש".
 * אם ההגדרה auto_account.enabled - יוצר אוטומטית חשבון + מצרף קורס LearnDash + מייל.
 */
router.post('/woocommerce', checkToken, async (req, res, next) => {
  try {
    const order = req.body;
    if (!order || !order.id) return res.json({ ok: true, ping: true });

    const orderEmail = order.billing?.email ? order.billing.email.toLowerCase() : null;
    const phoneNorm = normalizePhone(order.billing?.phone);
    const course = order.line_items?.[0]?.name || null;

    // עדכון ליד תואם (אם קיים)
    const { rows: matched } = await db.query(
      `UPDATE leads SET
         is_customer = TRUE,
         purchased_at = COALESCE(purchased_at, NOW()),
         wc_order_id = $1,
         wc_customer_id = COALESCE(wc_customer_id, $2),
         course_name = COALESCE(course_name, $3),
         updated_at = NOW()
       WHERE ($4::text IS NOT NULL AND lower(email) = $4)
          OR ($5::text IS NOT NULL AND phone_normalized = $5)
       RETURNING *`,
      [order.id, order.customer_id || null, course, orderEmail, phoneNorm]
    );

    // אם אין ליד מקדים - ניצור אחד מההזמנה (לקוח ישיר ללא ליד מקדים)
    let leads = matched;
    if (!leads.length && (orderEmail || phoneNorm)) {
      const client = await db.getClient();
      try {
        await client.query('BEGIN');
        const fullName = `${order.billing?.first_name || ''} ${order.billing?.last_name || ''}`.trim();
        const result = await createLead(client, {
          name: fullName || orderEmail,
          phone: order.billing?.phone || null,
          email: orderEmail,
          source: 'רכישה ישירה - WooCommerce',
          course_name: course,
        }, {
          autoAssign: true,
          sourceLabel: `רכישה ישירה (הזמנה #${order.id})`,
        });
        if (result.lead) {
          await client.query(
            `UPDATE leads SET is_customer = TRUE, purchased_at = NOW(),
               wc_order_id = $1, wc_customer_id = $2, updated_at = NOW()
             WHERE id = $3`,
            [order.id, order.customer_id || null, result.lead.id]
          );
          leads = [{ ...result.lead, is_customer: true }];
        }
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        console.error('❌ יצירת ליד מהזמנה נכשלה:', e.message);
      } finally {
        client.release();
      }
    }

    // האם להפעיל יצירת חשבון אוטומטית? בודקים הגדרה + סטטוס ההזמנה
    const cfgRes = await db.query(`SELECT value FROM settings WHERE key = 'auto_account'`);
    const cfg = cfgRes.rows[0]?.value || {};
    const isPaid = ['completed', 'processing'].includes((order.status || '').toLowerCase());

    let provisionSummary = null;
    if (cfg.enabled && isPaid) {
      for (const lead of leads) {
        try {
          const r = await provisionAccountForLead(lead, order);
          provisionSummary = r;
          await db.query(
            `INSERT INTO lead_history (lead_id, action, details)
             VALUES ($1, 'account_provisioned', $2)`,
            [lead.id,
             `הזמנה #${order.id} - ${r.skipped ? 'דולג: ' + r.reason
                : 'נוצר חשבון' + (r.enrolledCourses?.length
                    ? ` + שויכו קורסים: ${r.enrolledCourses.join(', ')}` : '')
                + (r.emailSent ? ' + נשלח מייל' : ' (מייל לא נשלח)')}`]
          );
        } catch (e) {
          console.error('❌ יצירת חשבון אוטומטית נכשלה:', e.message);
        }
      }
    }

    for (const r of leads) {
      await db.query(
        `INSERT INTO lead_history (lead_id, action, details)
         VALUES ($1, 'purchase', $2)`,
        [r.id, `רכישה זוהתה - הזמנה #${order.id}${course ? ' / ' + course : ''}`]
      );
    }
    res.json({
      ok: true,
      matchedLeads: leads.length,
      autoAccount: provisionSummary,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * מחילה תוצאת עסקה מ-CardCom על שורת ה-transaction ועל הליד:
 *   - מעדכנת סטטוס + פרטי כרטיס + חשבונית
 *   - בהצלחה: מסמנת ליד כלקוח, יוצרת WP user + LearnDash enrollment, שולחת מייל למנהל
 *
 * Idempotent - אם העסקה כבר במצב סופי, לא חוזרים על הפעולות.
 */
async function applyCardComResult(transactionId, result, opts = {}) {
  const { rows } = await db.query(`SELECT * FROM transactions WHERE id = $1`, [transactionId]);
  const tx = rows[0];
  if (!tx) throw new Error(`transaction ${transactionId} not found`);

  // אם כבר success - לא חוזרים על ה-provisioning (idempotent)
  const alreadyDone = tx.status === 'success';
  if (alreadyDone && result.status !== 'failed') return tx;

  // עדכון שורת העסקה.
  // raw_response מועבר כ-JSON string במפורש כדי להבטיח שמירה נכונה ב-JSONB.
  await db.query(
    `UPDATE transactions SET
       status = $1::varchar,
       approval_number = COALESCE($2, approval_number),
       last_4 = COALESCE($3, last_4),
       card_brand = COALESCE($4, card_brand),
       invoice_number = COALESCE($5, invoice_number),
       invoice_url = COALESCE($6, invoice_url),
       error_message = $7,
       raw_response = $8::jsonb,
       paid_at = CASE WHEN $1::varchar = 'success' THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
       updated_at = NOW()
     WHERE id = $9`,
    [
      result.status,
      result.approvalNumber, result.last4, result.cardBrand,
      result.invoiceNumber, result.invoiceUrl,
      result.errorMessage || null,
      result.details ? JSON.stringify(result.details) : null,
      tx.id,
    ]
  );

  if (result.status !== 'success' || alreadyDone) {
    return tx;
  }

  // ----- הצלחה: סימון ליד כלקוח, יצירת חשבון WP, שיוך קורס, התראת מנהל -----
  if (tx.lead_id) {
    const { rows: leadRows } = await db.query(
      `UPDATE leads SET
         is_customer = TRUE,
         purchased_at = COALESCE(purchased_at, NOW()),
         course_name = COALESCE(course_name, $1),
         updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [tx.description || null, tx.lead_id]
    );
    const lead = leadRows[0];

    await db.query(
      `INSERT INTO lead_history (lead_id, action, details)
       VALUES ($1, 'payment_success', $2)`,
      [tx.lead_id,
       `תשלום ₪${tx.amount} עבר בהצלחה${tx.invoice_number ? ` · חשבונית #${tx.invoice_number}` : ''}`]
    );

    // יצירת WP user + שיוך קורס - רק אם auto_account.enabled = true בהגדרות.
    // ברירת מחדל: הטלפן בוחר ידנית במסך אחרי הסליקה איזה קורס לשייך.
    const cfgRes = await db.query(`SELECT value FROM settings WHERE key = 'auto_account'`);
    const autoAccount = cfgRes.rows[0]?.value || {};
    if (autoAccount.enabled && lead && lead.email && wc.enabled()) {
      try {
        const fakeOrder = tx.ld_course_id
          ? { line_items: [{ product_id: null, name: tx.description }] }
          : null;
        const provision = await provisionAccountForLead(lead, fakeOrder);
        if (tx.ld_course_id && ld.enabled() && provision.customerId) {
          try {
            await ld.enrollUserInCourse(provision.customerId, tx.ld_course_id);
            await db.query(
              `INSERT INTO lead_history (lead_id, action, details)
               VALUES ($1, 'course_enrolled', $2)`,
              [tx.lead_id, `שויך אוטומטית לקורס LearnDash #${tx.ld_course_id}`]
            );
          } catch (e) {
            console.error(`❌ LearnDash enroll נכשל בעסקה ${tx.id}:`, e.message);
          }
        }
      } catch (e) {
        console.error(`❌ יצירת חשבון נכשלה בעסקה ${tx.id}:`, e.message);
      }
    }

    // התראה למנהל
    if (config.cardcom.notificationEmail && email.isEnabled()) {
      try {
        await email.sendMail({
          to: config.cardcom.notificationEmail,
          subject: `💳 עסקה חדשה: ₪${tx.amount} - ${lead?.name || 'לקוח'}`,
          html: `
            <div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.7">
              <h3>עסקה עברה בהצלחה</h3>
              <p><strong>לקוח:</strong> ${lead?.name || '—'} (${lead?.phone || '—'})</p>
              <p><strong>סכום:</strong> ₪${tx.amount} ב-${tx.num_payments} תשלומים</p>
              <p><strong>תיאור:</strong> ${tx.description || '—'}</p>
              <p><strong>אישור CardCom:</strong> ${result.approvalNumber || '—'}</p>
              ${result.invoiceUrl ? `<p><a href="${result.invoiceUrl}">קישור לחשבונית</a></p>` : ''}
              <p style="color:#666;font-size:12px">בוצע ע"י ${opts.actor?.name || 'webhook'}</p>
            </div>`,
          text: `עסקה חדשה: ₪${tx.amount} - ${lead?.name || 'לקוח'} - אישור ${result.approvalNumber}`,
        });
      } catch (e) {
        console.error(`❌ מייל התראה נכשל בעסקה ${tx.id}:`, e.message);
      }
    }
  }

  const final = await db.query(`SELECT * FROM transactions WHERE id = $1`, [tx.id]);
  return final.rows[0];
}

/**
 * POST /api/webhooks/cardcom
 * נקרא ע"י CardCom כשעסקה מסתיימת. לא מאמתים את ה-body, אלא קוראים חזרה ל-CardCom
 * כדי לוודא את התוצאה - מונע זיוף.
 */
router.post('/cardcom', async (req, res, next) => {
  try {
    const lpId = req.body.LowProfileId || req.body.lowProfileId || req.body.lp_id;
    const txId = req.body.ReturnValue || req.body.returnValue;

    if (!lpId) {
      console.warn('⚠️  CardCom webhook ללא LowProfileId', req.body);
      return res.status(400).json({ error: 'missing LowProfileId' });
    }

    // ראשית - מאתרים את ה-transaction. ReturnValue הוא הדרך הראשונה,
    // ואם לא קיים, מחפשים לפי lp_id.
    let tx;
    if (txId) {
      const r = await db.query(`SELECT id FROM transactions WHERE id = $1`, [parseInt(txId, 10)]);
      tx = r.rows[0];
    }
    if (!tx) {
      const r = await db.query(`SELECT id FROM transactions WHERE lp_id = $1`, [lpId]);
      tx = r.rows[0];
    }
    if (!tx) {
      console.warn('⚠️  CardCom webhook על עסקה לא מוכרת', { lpId, txId });
      return res.status(404).json({ error: 'transaction not found' });
    }

    // קוראים חזרה ל-CardCom לאימות
    const result = await cardcom.getLpResult(lpId);
    const updated = await applyCardComResult(tx.id, result);

    res.json({ ok: true, status: updated.status });
  } catch (err) {
    console.error('❌ CardCom webhook error:', err.message);
    next(err);
  }
});

router.provisionAccountForLead = provisionAccountForLead;
router.applyCardComResult = applyCardComResult;
module.exports = router;
