/**
 * מרכז "שימושי" - משותף לכל המשתמשים המחוברים.
 * כל אחד יכול להוסיף קבצים/לינקים/פתקים, וכולם רואים את הכל.
 * הקבצים נשמרים ישירות ב-DB (bytea) כדי להיות עצמאיים מסביבת Cloud Functions.
 */
const express = require('express');
const db = require('../db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate);

// גבול גודל קובץ (בייטים אחרי פענוח base64) - ~8MB
const MAX_FILE_BYTES = 8 * 1024 * 1024;

// ==================== קבצים ====================

/** GET /api/useful/files - רשימת קבצים (ללא התוכן) */
router.get('/files', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT f.id, f.title, f.filename, f.mime_type, f.size_bytes, f.created_at,
              u.name AS created_by_name
         FROM useful_files f
         LEFT JOIN users u ON u.id = f.created_by
        ORDER BY f.created_at DESC`
    );
    res.json(rows);
  } catch (err) { next(err); }
});

/**
 * POST /api/useful/files - העלאת קובץ.
 * גוף: { title?, filename, mime_type?, content_base64 }
 */
router.post('/files', async (req, res, next) => {
  try {
    const { title, filename, mime_type, content_base64 } = req.body;
    if (!filename || !content_base64) {
      return res.status(400).json({ error: 'חסר שם קובץ או תוכן' });
    }
    // תומך גם ב-data URL (data:...;base64,XXXX) וגם ב-base64 גולמי
    const base64 = String(content_base64).includes(',')
      ? String(content_base64).split(',').pop()
      : content_base64;
    let buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch (_) {
      return res.status(400).json({ error: 'תוכן הקובץ אינו תקין' });
    }
    if (!buffer.length) return res.status(400).json({ error: 'הקובץ ריק' });
    if (buffer.length > MAX_FILE_BYTES) {
      return res.status(413).json({ error: 'הקובץ גדול מדי (מקסימום 8MB)' });
    }
    const { rows } = await db.query(
      `INSERT INTO useful_files (title, filename, mime_type, size_bytes, content, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, title, filename, mime_type, size_bytes, created_at`,
      [title || null, filename, mime_type || 'application/octet-stream',
       buffer.length, buffer, req.user.id]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

/** GET /api/useful/files/:id/download - הורדת הקובץ עצמו */
router.get('/files/:id/download', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT filename, mime_type, content FROM useful_files WHERE id = $1`,
      [req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'הקובץ לא נמצא' });
    const f = rows[0];
    res.setHeader('Content-Type', f.mime_type || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}`
    );
    res.send(f.content);
  } catch (err) { next(err); }
});

/** PUT /api/useful/files/:id - עדכון כותרת הקובץ */
router.put('/files/:id', async (req, res, next) => {
  try {
    const { title } = req.body;
    const { rows } = await db.query(
      `UPDATE useful_files SET title = $1
       WHERE id = $2
       RETURNING id, title, filename, mime_type, size_bytes, created_at`,
      [title || null, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'הקובץ לא נמצא' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

/** DELETE /api/useful/files/:id */
router.delete('/files/:id', async (req, res, next) => {
  try {
    await db.query(`DELETE FROM useful_files WHERE id = $1`, [req.params.id]);
    res.json({ message: 'הקובץ נמחק' });
  } catch (err) { next(err); }
});

// ==================== לינקים ====================

router.get('/links', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT l.*, u.name AS created_by_name
         FROM useful_links l
         LEFT JOIN users u ON u.id = l.created_by
        ORDER BY l.created_at DESC`
    );
    res.json(rows);
  } catch (err) { next(err); }
});

router.post('/links', async (req, res, next) => {
  try {
    const { title, url, note } = req.body;
    if (!title || !url) return res.status(400).json({ error: 'חסר כותרת או כתובת' });
    const { rows } = await db.query(
      `INSERT INTO useful_links (title, url, note, created_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [title, url, note || null, req.user.id]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

router.put('/links/:id', async (req, res, next) => {
  try {
    const { title, url, note } = req.body;
    const { rows } = await db.query(
      `UPDATE useful_links SET
         title = COALESCE($1, title),
         url   = COALESCE($2, url),
         note  = $3
       WHERE id = $4 RETURNING *`,
      [title || null, url || null, note ?? null, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'הלינק לא נמצא' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

router.delete('/links/:id', async (req, res, next) => {
  try {
    await db.query(`DELETE FROM useful_links WHERE id = $1`, [req.params.id]);
    res.json({ message: 'הלינק נמחק' });
  } catch (err) { next(err); }
});

// ==================== פתקים ותזכורות ====================

router.get('/notes', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT n.*, u.name AS created_by_name
         FROM useful_notes n
         LEFT JOIN users u ON u.id = n.created_by
        ORDER BY n.is_done ASC,
                 COALESCE(n.remind_at, n.created_at) DESC`
    );
    res.json(rows);
  } catch (err) { next(err); }
});

router.post('/notes', async (req, res, next) => {
  try {
    const { body, remind_at } = req.body;
    if (!body || !String(body).trim()) return res.status(400).json({ error: 'הפתק ריק' });
    const { rows } = await db.query(
      `INSERT INTO useful_notes (body, remind_at, created_by)
       VALUES ($1, $2, $3) RETURNING *`,
      [String(body).trim(), remind_at || null, req.user.id]
    );
    res.status(201).json(rows[0]);
  } catch (err) { next(err); }
});

router.put('/notes/:id', async (req, res, next) => {
  try {
    const { body, remind_at, is_done } = req.body;
    // remind_at מתעדכן רק אם נשלח במפורש (undefined = לא לגעת, שומר על הקיים בעריכת done)
    const touchRemind = remind_at !== undefined;
    const { rows } = await db.query(
      `UPDATE useful_notes SET
         body      = COALESCE($1, body),
         remind_at = CASE WHEN $2 THEN $3 ELSE remind_at END,
         is_done   = COALESCE($4, is_done)
       WHERE id = $5 RETURNING *`,
      [body ? String(body).trim() : null,
       touchRemind,
       remind_at || null,
       typeof is_done === 'boolean' ? is_done : null,
       req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'הפתק לא נמצא' });
    res.json(rows[0]);
  } catch (err) { next(err); }
});

router.delete('/notes/:id', async (req, res, next) => {
  try {
    await db.query(`DELETE FROM useful_notes WHERE id = $1`, [req.params.id]);
    res.json({ message: 'הפתק נמחק' });
  } catch (err) { next(err); }
});

module.exports = router;
