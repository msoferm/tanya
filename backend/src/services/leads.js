/**
 * לוגיקה משותפת ליצירת לידים - בשימוש ע"י הוספה ידנית, וובהוק אלמנטור וייבוא אקסל.
 * אחראית על נרמול, מניעת כפילויות, חלוקה אוטומטית ורישום ביומן.
 */
const { normalizePhone } = require('../utils/phone');
const { pickTelephonist } = require('./distribution');
const config = require('../config');

/** מחזיר את מזהה סטטוס ברירת המחדל (הראשון לפי סדר) */
async function defaultStatusId(client) {
  const { rows } = await client.query(
    `SELECT id FROM lead_statuses ORDER BY sort_order, id LIMIT 1`
  );
  return rows[0]?.id || null;
}

/** ממיר ערך טקסט/בוליאני ל-boolean */
function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (v == null) return false;
  return ['1', 'true', 'כן', 'yes', 'y', 'v', '✓', '✔'].includes(String(v).trim().toLowerCase());
}

/** ממיר ערך לתאריך - תומך בפורמט ישראלי dd-mm-yy [hh:mm], dd/mm/yyyy, וב-ISO.
 *  חשוב: לא משאיר את הפענוח ל-new Date() כי הוא מתפרש כ-MM-DD-YY בפורמט אמריקאי. */
function toDate(v) {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v) ? null : v;
  const s = String(v).trim();
  if (!s) return null;
  // dd-mm-yy או dd-mm-yyyy עם או בלי שעה (פורמט ישראלי)
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:[\sT]+(\d{1,2}):(\d{2}))?/);
  if (m) {
    let [, d, mo, y, hh, mm] = m;
    if (y.length === 2) y = '20' + y;
    const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${(hh || '0').padStart(2, '0')}:${mm || '00'}:00`;
    const dt = new Date(iso);
    return isNaN(dt) ? null : dt;
  }
  // ISO וכל פורמט שמובן ל-Date constructor
  const dt = new Date(s);
  return isNaN(dt) ? null : dt;
}

/** ממיר מחרוזת/מספר למספר עשרוני, מחזיר null אם ריק */
function toNum(v) {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^\d.-]/g, ''));
  return isNaN(n) ? null : n;
}

/**
 * יוצר ליד יחיד בתוך טרנזקציה נתונה (client).
 * options: { autoAssign, actorId, sourceLabel }
 * מחזיר { created, duplicate, lead }
 */
async function createLead(client, data, options = {}) {
  const phoneNorm = normalizePhone(data.phone);
  const email = data.email ? String(data.email).trim().toLowerCase() : null;

  // ----- זיהוי כפילויות -----
  // לוגיקה:
  //   1) אם ליד מקורי קיים + עוד אין ליד "כפול" עבורו → יוצרים ליד כפול חדש
  //   2) אם כבר יש ליד "כפול" קיים → רק מעדכנים אותו, לא יוצרים חדש
  //   3) המקורי תמיד מתעדכן עם UTM/landing_page חדשים
  let duplicateOf = null;
  let existingDuplicateId = null;
  if (phoneNorm || email) {
    // זיהוי כפילות רק בתוך המחזור הנוכחי (מ-cycleCutoff). ליד שקיים רק
    // ב"מחזור 7" (לפני התאריך) לא ייחשב כפילות - הוא ייכנס כליד חדש.
    const dup = await client.query(
      `SELECT * FROM leads
       WHERE duplicate_of IS NULL
         AND created_at >= $3::timestamptz
         AND (($1::text IS NOT NULL AND phone_normalized = $1)
              OR ($2::text IS NOT NULL AND lower(email) = $2))
       LIMIT 1`,
      [phoneNorm, email, config.cycleCutoff]
    );
    if (dup.rows[0]) {
      duplicateOf = dup.rows[0].id;

      // עדכון UTM/landing_page על הליד המקורי
      const newUtm = {
        utm_source: data.utm_source || null,
        utm_medium: data.utm_medium || null,
        utm_campaign: data.utm_campaign || null,
        utm_term: data.utm_term || null,
        utm_content: data.utm_content || null,
        landing_page: data.landing_page || null,
      };
      const hasAny = Object.values(newUtm).some((v) => v);
      if (hasAny) {
        await client.query(
          `UPDATE leads SET
             utm_source   = COALESCE($1, utm_source),
             utm_medium   = COALESCE($2, utm_medium),
             utm_campaign = COALESCE($3, utm_campaign),
             utm_term     = COALESCE($4, utm_term),
             utm_content  = COALESCE($5, utm_content),
             landing_page = COALESCE($6, landing_page),
             updated_at = NOW()
           WHERE id = $7`,
          [newUtm.utm_source, newUtm.utm_medium, newUtm.utm_campaign,
           newUtm.utm_term, newUtm.utm_content, newUtm.landing_page, duplicateOf]
        );
        const utmStr = ['utm_source','utm_medium','utm_campaign']
          .filter((k) => newUtm[k]).map((k) => `${k}=${newUtm[k]}`).join(' · ');
        await client.query(
          `INSERT INTO lead_history (lead_id, user_id, action, details)
           VALUES ($1, $2, 'resubmitted', $3)`,
          [duplicateOf, options.actorId || null,
           `שליחה חוזרת של טופס${utmStr ? ' עם UTM: ' + utmStr : ''}`]
        );
      }

      // בדיקה: האם כבר יש ליד-כפול קיים עבור המקורי הזה?
      const existingDup = await client.query(
        `SELECT * FROM leads WHERE duplicate_of = $1 LIMIT 1`,
        [duplicateOf]
      );
      if (existingDup.rows[0]) {
        // יש כבר ליד כפול - נעדכן אותו במקום ליצור חדש.
        // created_at = NOW() כדי שהליד יקפוץ לראש הרשימה בכל שליחה חוזרת
        // (למשל ליד ישן מטיקטוק שנרשם שוב דרך הטופס).
        existingDuplicateId = existingDup.rows[0].id;
        await client.query(
          `UPDATE leads SET
             utm_source   = COALESCE($1, utm_source),
             utm_medium   = COALESCE($2, utm_medium),
             utm_campaign = COALESCE($3, utm_campaign),
             utm_term     = COALESCE($4, utm_term),
             utm_content  = COALESCE($5, utm_content),
             landing_page = COALESCE($6, landing_page),
             notes        = COALESCE($7, notes),
             created_at   = NOW(),
             updated_at   = NOW()
           WHERE id = $8`,
          [newUtm.utm_source, newUtm.utm_medium, newUtm.utm_campaign,
           newUtm.utm_term, newUtm.utm_content, newUtm.landing_page,
           data.notes || null, existingDuplicateId]
        );
        await client.query(
          `INSERT INTO lead_history (lead_id, user_id, action, details)
           VALUES ($1, $2, 'resubmitted', 'שליחה נוספת של טופס - הליד הכפול עודכן')`,
          [existingDuplicateId, options.actorId || null]
        );
        const final = await client.query(`SELECT * FROM leads WHERE id = $1`, [existingDuplicateId]);
        return { created: false, duplicate: true, lead: final.rows[0] };
      }
      // אין עדיין ליד כפול - ממשיכים ליצור אחד חדש
    }
  }

  let statusId = data.status_id || (await defaultStatusId(client));

  let assignedTo = data.assigned_to || null;
  // ליד כפול עובר לאותו טלפן של המקורי, כדי שהוא ידע על השליחה החוזרת
  if (!assignedTo && duplicateOf) {
    const orig = await client.query(`SELECT assigned_to FROM leads WHERE id = $1`, [duplicateOf]);
    assignedTo = orig.rows[0]?.assigned_to || null;
  }
  if (!assignedTo && options.autoAssign) {
    assignedTo = await pickTelephonist(client);
  }

  // אם הסטטוס שנבחר הוא "סגר/רכש" - הליד נחשב מיד ללקוח גם אם is_customer לא הועבר.
  const wonRes = await client.query(
    `SELECT is_won FROM lead_statuses WHERE id = $1`, [statusId]
  );
  const statusIsWon = wonRes.rows[0]?.is_won === true;
  const isCustomer = toBool(data.is_customer) || statusIsWon;
  const purchasedAt = data.purchased_at || (isCustomer ? new Date() : null);

  // חישוב name משם פרטי + משפחה אם name לא הועבר במפורש
  let composedName = data.name || null;
  if (!composedName && (data.first_name || data.last_name)) {
    composedName = [data.first_name, data.last_name].filter(Boolean).join(' ').trim() || null;
  }

  const { rows } = await client.query(
    `INSERT INTO leads (
       name, first_name, last_name, student_name, gender,
       phone, phone_normalized, email,
       status_id, customer_status, cycle,
       notes, payment_notes,
       assigned_to, next_action,
       source, utm_source, utm_medium, utm_campaign, utm_term, utm_content, landing_page,
       attended_open_day, attended_webinar, webinar_minutes,
       course_name, is_customer, purchased_at,
       amount_paid, payment_period, invoice_amount, next_billing_date,
       is_frontal, is_zoom, is_monthly,
       group_assignment, active_group_assignment,
       form_name, interest,
       duplicate_of,
       created_at
     )
     VALUES (
       $1, $2, $3, $4, $5,
       $6, $7, $8,
       $9, $10, $11,
       $12, $13,
       $14, $15,
       $16, $17, $18, $19, $20, $21, $22,
       $23, $24, $25,
       $26, $27, $28,
       $29, $30, $31, $32,
       $33, $34, $35,
       $36, $37,
       $38, $39,
       $40,
       COALESCE($41, NOW())
     )
     RETURNING *`,
    [
      composedName,
      data.first_name || null,
      data.last_name || null,
      data.student_name || null,
      data.gender || null,

      data.phone || null,
      phoneNorm,
      email,

      statusId,
      data.customer_status || null,
      data.cycle || null,

      data.notes || null,
      data.payment_notes || null,

      assignedTo,
      data.next_action || null,

      data.source || options.sourceLabel || null,
      data.utm_source || null,
      data.utm_medium || null,
      data.utm_campaign || null,
      data.utm_term || null,
      data.utm_content || null,
      data.landing_page || null,

      toBool(data.attended_open_day),
      toBool(data.attended_webinar),
      data.webinar_minutes != null && data.webinar_minutes !== ''
        ? parseInt(data.webinar_minutes, 10) : null,

      data.course_name || null,
      isCustomer,
      purchasedAt,

      toNum(data.amount_paid),
      data.payment_period || null,
      toNum(data.invoice_amount),
      toDate(data.next_billing_date),

      toBool(data.is_frontal),
      toBool(data.is_zoom),
      toBool(data.is_monthly),

      data.group_assignment || null,
      data.active_group_assignment || null,

      data.form_name || null,
      data.interest || null,

      duplicateOf,
      toDate(data.created_at),
    ]
  );
  const lead = rows[0];

  await client.query(
    `INSERT INTO lead_history (lead_id, user_id, action, details)
     VALUES ($1, $2, 'created', $3)`,
    [lead.id, options.actorId || null,
     duplicateOf
       ? `ליד כפול של #${duplicateOf} · ${options.sourceLabel || 'נוצר ליד'}`
       : (options.sourceLabel || 'נוצר ליד')]
  );

  return { created: true, duplicate: !!duplicateOf, lead };
}

module.exports = { createLead, defaultStatusId, toBool, toDate, toNum };
