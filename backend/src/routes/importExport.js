const express = require('express');
const Busboy = require('busboy');
const db = require('../db');
const { authenticate, isManager, isSuperAdmin } = require('../middleware/auth');
const { parseBuffer, mapRow, buildLeadsWorkbook, FIELD_LABELS, EXPORT_ONLY_LABELS } = require('../services/excel');
const { createLead } = require('../services/leads');
const { normalizePhone } = require('../utils/phone');

const router = express.Router();
router.use(authenticate);

/**
 * Parser למולטיפארט מותאם ל-Firebase Functions / Cloud Run.
 * multer לא עובד שם בגלל שהבodi כבר נצרך - חייבים להשתמש ב-req.rawBody.
 * מחזיר { file: { originalname, buffer, mimetype }, fields: { key: value } }
 */
function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    let bb;
    try {
      bb = Busboy({ headers: req.headers, limits: { fileSize: 20 * 1024 * 1024 } });
    } catch (e) { return reject(e); }

    const fields = {};
    let file = null;

    bb.on('file', (name, stream, info) => {
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('limit', () => reject(new Error('הקובץ גדול מדי (מקס 20MB)')));
      stream.on('end', () => {
        file = {
          fieldname: name,
          buffer: Buffer.concat(chunks),
          originalname: info.filename || 'upload.xlsx',
          mimetype: info.mimeType || 'application/octet-stream',
        };
      });
    });
    bb.on('field', (name, val) => { fields[name] = val; });
    bb.on('error', reject);
    bb.on('close', () => resolve({ file, fields }));

    // Firebase מספקים את הbody הגולמי ב-req.rawBody.
    // נופלים ל-pipe(bb) אם זה רץ מקומית עם express רגיל.
    if (req.rawBody) {
      bb.end(req.rawBody);
    } else {
      req.pipe(bb);
    }
  });
}

/** רשימת השדות הזמינים לייבוא/ייצוא */
router.get('/fields', (req, res) => {
  res.json([
    ...Object.entries(FIELD_LABELS).map(([key, label]) => ({ key, label })),
    ...Object.entries(EXPORT_ONLY_LABELS).map(([key, label]) => ({ key, label, exportOnly: true })),
  ]);
});

/**
 * POST /api/import-export/import
 * שדות: file, columnMap (JSON), dryRun ('true' לתצוגה מקדימה), autoAssign
 * dryRun=true -> מנתח ומחזיר אילו שורות ייובאו ואילו ייחסמו, ללא שמירה.
 */
router.post('/import', isSuperAdmin, async (req, res, next) => {
  let client;
  try {
    // פרסור multipart עם תמיכה ב-Firebase Cloud Run (req.rawBody)
    const { file, fields } = await parseMultipart(req);
    if (!file || !file.buffer || file.buffer.length === 0) {
      return res.status(400).json({ error: 'לא צורף קובץ' });
    }
    const dryRun = fields.dryRun === 'true';
    const autoAssign = fields.autoAssign === 'true';
    const columnMap = fields.columnMap ? JSON.parse(fields.columnMap) : null;

    client = await db.getClient();
    const { headers, rows } = parseBuffer(file.buffer);

    // מיפוי סטטוסים ומשתמשים לפי שם
    const statusRows = (await client.query(`SELECT id, name FROM lead_statuses`)).rows;
    const statusByName = new Map(statusRows.map((s) => [s.name.trim().toLowerCase(), s.id]));
    const userRows = (await client.query(
      `SELECT id, name FROM users WHERE role IN ('telephonist', 'team_lead')`
    )).rows;
    const userByName = new Map(userRows.map((u) => [u.name.trim().toLowerCase(), u.id]));

    const report = { total: rows.length, imported: 0, skipped: 0, errors: [], headers };
    const seenInFile = new Set(); // למניעת כפילויות בתוך הקובץ עצמו

    await client.query('BEGIN');
    for (let idx = 0; idx < rows.length; idx++) {
      const rowNum = idx + 2; // שורה 1 = כותרות
      const mapped = mapRow(rows[idx], columnMap);

      // אימות בסיסי
      if (!mapped.name && !mapped.phone && !mapped.email) {
        report.skipped++;
        report.errors.push({ row: rowNum, reason: 'שורה ריקה - אין שם, טלפון או מייל' });
        continue;
      }

      // כפילות בתוך הקובץ
      const norm = normalizePhone(mapped.phone);
      const emailKey = mapped.email ? String(mapped.email).trim().toLowerCase() : null;
      const fileKey = norm || emailKey;
      if (fileKey && seenInFile.has(fileKey)) {
        report.skipped++;
        report.errors.push({ row: rowNum, reason: 'כפילות בתוך הקובץ', value: fileKey });
        continue;
      }
      if (fileKey) seenInFile.add(fileKey);

      // התאמת סטטוס/טלפן לפי שם
      if (mapped.status) {
        const sid = statusByName.get(String(mapped.status).trim().toLowerCase());
        if (sid) mapped.status_id = sid;
        else report.errors.push({ row: rowNum, reason: `סטטוס לא מוכר: "${mapped.status}" - יוגדר ברירת מחדל`, warning: true });
      }
      if (mapped.assigned_to_name) {
        const uid = userByName.get(String(mapped.assigned_to_name).trim().toLowerCase());
        if (uid) mapped.assigned_to = uid;
      }

      const result = await createLead(client, mapped, {
        autoAssign,
        actorId: req.user.id,
        sourceLabel: mapped.source || 'ייבוא אקסל',
      });
      if (result.duplicate) {
        report.skipped++;
        report.errors.push({
          row: rowNum,
          reason: 'הליד כבר קיים במערכת - לא נדרס',
          value: result.lead.phone || result.lead.email,
          existingLeadId: result.lead.id,
        });
      } else {
        report.imported++;
      }
    }

    if (dryRun) {
      await client.query('ROLLBACK');
      report.dryRun = true;
      return res.json(report);
    }

    // שמירת יומן הייבוא
    await client.query(
      `INSERT INTO import_logs (user_id, filename, total_rows, imported, skipped, errors)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [req.user.id, file.originalname, report.total, report.imported,
       report.skipped, JSON.stringify(report.errors)]
    );
    await client.query('COMMIT');
    res.json(report);
  } catch (err) {
    if (client) { try { await client.query('ROLLBACK'); } catch (_) {} }
    next(err);
  } finally {
    if (client) client.release();
  }
});

/** GET /api/import-export/logs - יומני ייבוא קודמים */
router.get('/logs', isSuperAdmin, async (req, res, next) => {
  try {
    const { rows } = await db.query(`
      SELECT il.*, u.name AS user_name FROM import_logs il
      LEFT JOIN users u ON u.id = il.user_id
      ORDER BY il.created_at DESC LIMIT 50
    `);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/import-export/export
 * ?fields=name,phone,...  + אותם פילטרים כמו במסך הלידים
 * מייצא קובץ Excel.
 */
router.get('/export', isManager, async (req, res, next) => {
  try {
    const fields = req.query.fields ? String(req.query.fields).split(',') : null;
    const params = [];
    const where = [];
    if (req.query.status_id) { params.push(req.query.status_id); where.push(`l.status_id = $${params.length}`); }
    if (req.query.assigned_to) { params.push(req.query.assigned_to); where.push(`l.assigned_to = $${params.length}`); }
    if (req.query.is_customer === 'true') where.push('l.is_customer = TRUE');
    if (req.query.date_from) { params.push(req.query.date_from); where.push(`l.created_at >= $${params.length}`); }
    if (req.query.date_to) { params.push(req.query.date_to); where.push(`l.created_at <= ($${params.length}::date + 1)`); }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const { rows } = await db.query(`
      SELECT l.*, s.name AS status, u.name AS assigned_to_name,
             to_char(fs.created_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD HH24:MI')
               AS first_status_change_at,
             fs.user_name AS first_status_change_by,
             -- מספר (לא טקסט) כדי שאפשר יהיה לחשב ממוצע באקסל. ריק אם יצא שלילי:
             -- ליד כפול שנשלח שוב מקבל created_at חדש, אחרי השינוי הראשון.
             CASE WHEN fs.created_at >= l.created_at
                  THEN ROUND(EXTRACT(EPOCH FROM (fs.created_at - l.created_at)) / 3600.0, 1)::float8
             END AS hours_to_first_status_change
      FROM leads l
      LEFT JOIN lead_statuses s ON s.id = l.status_id
      LEFT JOIN users u ON u.id = l.assigned_to
      -- שינוי הסטטוס הראשון מתוך יומן הפעילות (שעון ישראל)
      LEFT JOIN LATERAL (
        SELECT h.created_at, hu.name AS user_name
        FROM lead_history h
        LEFT JOIN users hu ON hu.id = h.user_id
        WHERE h.lead_id = l.id AND h.action = 'status_change'
        ORDER BY h.created_at, h.id
        LIMIT 1
      ) fs ON TRUE
      ${whereSql}
      ORDER BY l.created_at DESC
    `, params);

    const buffer = buildLeadsWorkbook(rows, fields);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition',
      `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

/** GET /api/import-export/template - תבנית אקסל ריקה לייבוא */
router.get('/template', isSuperAdmin, (req, res) => {
  const buffer = buildLeadsWorkbook([{
    name: 'ישראל ישראלי', phone: '0501234567', email: 'demo@example.com',
    status: 'ליד חדש', source: 'דוגמה',
  }], ['name', 'phone', 'email', 'status', 'source', 'notes',
       'attended_open_day', 'attended_webinar', 'webinar_minutes', 'course_name']);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="leads-template.xlsx"');
  res.send(buffer);
});

module.exports = router;
