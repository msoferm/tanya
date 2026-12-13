const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const config = require('../config');
const email = require('../services/email');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, phone: u.phone,
    // הקפאה לא חוסמת התחברות - רק מחריגה מקבלת לידים. מוחזר כדי להציג חיווי.
    is_frozen: u.is_frozen, frozen_until: u.frozen_until,
  };
}

/** התחברות */
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'נדרשים מייל וסיסמה' });
    }
    const { rows } = await db.query(
      `SELECT * FROM users WHERE lower(email) = lower($1)`,
      [email.trim()]
    );
    const user = rows[0];
    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'פרטי התחברות שגויים או שהמשתמש מושבת' });
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      return res.status(401).json({ error: 'פרטי התחברות שגויים' });
    }
    const token = jwt.sign(
      { id: user.id, name: user.name, role: user.role, email: user.email },
      config.jwt.secret,
      { expiresIn: config.jwt.expiresIn }
    );
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

/** פרטי המשתמש המחובר */
router.get('/me', authenticate, async (req, res, next) => {
  try {
    const { rows } = await db.query(`SELECT * FROM users WHERE id = $1`, [req.user.id]);
    if (!rows[0]) return res.status(404).json({ error: 'המשתמש לא נמצא' });
    res.json({ user: publicUser(rows[0]) });
  } catch (err) {
    next(err);
  }
});

/** שינוי סיסמה של המשתמש המחובר */
router.post('/change-password', authenticate, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'הסיסמה החדשה חייבת להכיל לפחות 6 תווים' });
    }
    const { rows } = await db.query(`SELECT * FROM users WHERE id = $1`, [req.user.id]);
    const ok = await bcrypt.compare(currentPassword || '', rows[0].password_hash);
    // 400 ולא 401: בממשק 401 נחשב לפקיעת התחברות ומנתק את המשתמש.
    if (!ok) return res.status(400).json({ error: 'הסיסמה הנוכחית שגויה' });

    const hash = await bcrypt.hash(newPassword, 10);
    await db.query(
      `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
      [hash, req.user.id]
    );
    res.json({ message: 'הסיסמה עודכנה' });
  } catch (err) {
    next(err);
  }
});

const RESET_MINUTES = 30;
// המפתח כולל את הסיסמה הנוכחית: אחרי החלפת סיסמה הקישור מפסיק לעבוד (שימוש אחד),
// והטוקן אינו תקף כטוקן התחברות.
const resetSecret = (user) => `${config.jwt.secret}:reset:${user.password_hash}`;

/** בקשת קישור לאיפוס סיסמה. התשובה זהה תמיד, כדי לא לחשוף אילו משתמשים קיימים. */
router.post('/forgot-password', async (req, res, next) => {
  try {
    const login = typeof req.body.email === 'string' ? req.body.email.trim() : '';
    if (!login) return res.status(400).json({ error: 'נדרשת כתובת המייל של המשתמש' });
    if (!email.isEnabled() || !config.smtp.passwordResetTo || !process.env.PUBLIC_URL) {
      return res.status(503).json({ error: 'שליחת מיילים אינה זמינה כרגע. פנו למנהל המערכת.' });
    }
    // לכל היותר מייל אחד ב-2 דקות למשתמש
    const { rows } = await db.query(
      `UPDATE users SET reset_requested_at = NOW()
       WHERE lower(email) = lower($1) AND is_active
         AND (reset_requested_at IS NULL OR reset_requested_at < NOW() - INTERVAL '2 minutes')
       RETURNING id, name, email, password_hash`,
      [login]
    );
    const user = rows[0];
    if (user) {
      const token = jwt.sign({ id: user.id }, resetSecret(user), { expiresIn: `${RESET_MINUTES}m` });
      // הטוקן אחרי # כדי שלא יישלח לשרת ולא יישמר ביומנים
      const resetUrl = `${process.env.PUBLIC_URL.replace(/\/+$/, '')}/reset-password#${token}`;
      try {
        await email.sendPasswordReset({
          to: config.smtp.passwordResetTo, name: user.name, login: user.email,
          resetUrl, minutes: RESET_MINUTES,
        });
      } catch (err) {
        console.error('❌ שליחת מייל איפוס נכשלה:', err.message);
      }
    }
    res.json({
      message: 'אם המשתמש קיים, בקשת האיפוס נשלחה לתיבת המייל של המשרד. פנו למנהל כדי לקבל את הקישור. הוא תקף ל-30 דקות.',
    });
  } catch (err) {
    next(err);
  }
});

/** קביעת סיסמה חדשה באמצעות הקישור מהמייל */
router.post('/reset-password', async (req, res, next) => {
  try {
    const { token, newPassword } = req.body;
    if (typeof newPassword !== 'string' || newPassword.length < 6) {
      return res.status(400).json({ error: 'הסיסמה החדשה חייבת להכיל לפחות 6 תווים' });
    }
    const invalid = () => res.status(400).json({ error: 'הקישור אינו תקף או שפג תוקפו. בקשו קישור חדש.' });
    const id = Number(jwt.decode(String(token || ''))?.id);
    if (!Number.isInteger(id)) return invalid();
    const { rows } = await db.query(`SELECT * FROM users WHERE id = $1`, [id]);
    const user = rows[0];
    if (!user || !user.is_active) return invalid();
    try {
      jwt.verify(token, resetSecret(user));
    } catch {
      return invalid();
    }
    const hash = await bcrypt.hash(newPassword, 10);
    const updated = await db.query(
      `UPDATE users SET password_hash = $1, updated_at = NOW()
       WHERE id = $2 AND password_hash = $3 RETURNING id`,
      [hash, user.id, user.password_hash]
    );
    if (!updated.rows[0]) return invalid();
    res.json({ message: 'הסיסמה עודכנה. אפשר להיכנס עם הסיסמה החדשה.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
