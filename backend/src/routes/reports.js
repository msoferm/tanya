/**
 * דוחות ניהוליים - ביצועי טלפנים, יחס המרה, זמני תגובה.
 * זמין למנהל ולמשתמש על.
 */
const express = require('express');
const db = require('../db');
const config = require('../config');
const { authenticate, isManagerOrLead } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate);

/** ממיר period לתאריך התחלה. תוקף 'all' = לכל הזמנים. */
function periodStart(period) {
  const now = new Date();
  switch (period) {
    case 'today':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    case 'week': {
      // 7 ימים אחורה (כולל היום)
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      d.setHours(0, 0, 0, 0);
      return d;
    }
    case 'month': {
      const d = new Date(now);
      d.setDate(d.getDate() - 29);
      d.setHours(0, 0, 0, 0);
      return d;
    }
    case 'all':
    default:
      return new Date('2000-01-01');
  }
}

/**
 * GET /api/reports/telephonists?period=today|week|month|all
 *
 * מחזיר רשימה של טלפנים עם מדדי ביצוע:
 *   - leads_in_period:    לידים שנכנסו אליו בטווח התאריכים
 *   - conversions:        מתוך הלידים בטווח - כמה הפכו ללקוח (is_customer)
 *   - conversion_rate:    יחס המרה ב-%
 *   - status_counts:      פירוט סטטוסים עדכניים של הלידים בטווח
 *   - avg_response_hours: זמן ממוצע (שעות) מהיווצרות הליד עד הפעולה הראשונה
 *   - reminders_set/done: תזכורות שנקבעו / בוצעו בטווח
 *   - webinar/open_day:   נוכחות שיוחסה
 */
router.get('/telephonists', isManagerOrLead, async (req, res, next) => {
  try {
    const period = req.query.period || 'month';
    // לא סופרים לידים מלפני פיצול המחזור - הסטטיסטיקות רק מהמחזור הנוכחי.
    const cutoff = new Date(config.cycleCutoff);
    const rawStart = periodStart(period);
    const start = rawStart < cutoff ? cutoff : rawStart;

    // מדדי בסיס לכל טלפן: לידים בטווח, סגירות, נוכחות
    const baseQuery = `
      SELECT
        u.id, u.name, u.email, u.is_frozen, u.frozen_until,
        COUNT(l.id) FILTER (WHERE l.created_at >= $1) AS leads_in_period,
        COUNT(l.id) AS leads_total,
        COUNT(l.id) FILTER (
          WHERE l.created_at >= $1 AND (l.is_customer = TRUE OR s.is_won = TRUE)
        ) AS conversions,
        COUNT(l.id) FILTER (WHERE l.created_at >= $1 AND l.attended_webinar) AS webinar_count,
        COUNT(l.id) FILTER (WHERE l.created_at >= $1 AND l.attended_open_day) AS open_day_count
      FROM users u
      LEFT JOIN leads l ON l.assigned_to = u.id
      LEFT JOIN lead_statuses s ON s.id = l.status_id
      WHERE u.role IN ('telephonist', 'team_lead')
      GROUP BY u.id
      ORDER BY leads_in_period DESC, u.name
    `;
    const base = await db.query(baseQuery, [start]);

    // התפלגות סטטוסים נוכחית של הלידים בטווח, לכל טלפן
    const statusQuery = `
      SELECT l.assigned_to AS user_id, s.name AS status, s.color, COUNT(*) AS cnt
      FROM leads l
      LEFT JOIN lead_statuses s ON s.id = l.status_id
      WHERE l.assigned_to IS NOT NULL AND l.created_at >= $1
      GROUP BY l.assigned_to, s.name, s.color
      ORDER BY l.assigned_to, cnt DESC
    `;
    const statusRes = await db.query(statusQuery, [start]);
    const statusByUser = {};
    for (const r of statusRes.rows) {
      (statusByUser[r.user_id] ||= []).push({
        status: r.status || '— ללא —', color: r.color || '#9ca3af', count: parseInt(r.cnt, 10),
      });
    }

    // זמן תגובה ממוצע: מהיווצרות הליד ועד הפעולה הראשונה של אותו טלפן עליו
    // (לא כולל את ה-'created' האוטומטי).
    const responseQuery = `
      WITH first_actions AS (
        SELECT l.id AS lead_id, l.assigned_to, l.created_at,
               MIN(h.created_at) AS first_at
        FROM leads l
        JOIN lead_history h
          ON h.lead_id = l.id
         AND h.user_id = l.assigned_to
         AND h.action <> 'created'
        WHERE l.created_at >= $1
        GROUP BY l.id, l.assigned_to, l.created_at
      )
      SELECT assigned_to AS user_id,
             AVG(EXTRACT(EPOCH FROM (first_at - created_at)) / 3600.0) AS avg_hours,
             COUNT(*) AS leads_touched
      FROM first_actions
      GROUP BY assigned_to
    `;
    const respRes = await db.query(responseQuery, [start]);
    const respByUser = {};
    for (const r of respRes.rows) {
      respByUser[r.user_id] = {
        avg_response_hours: r.avg_hours ? Number(r.avg_hours) : null,
        leads_touched: parseInt(r.leads_touched, 10),
      };
    }

    // תזכורות שנקבעו ע"י כל טלפן בטווח
    const remQuery = `
      SELECT user_id,
             COUNT(*) AS set_count,
             COUNT(*) FILTER (WHERE is_done) AS done_count
      FROM reminders
      WHERE created_at >= $1
      GROUP BY user_id
    `;
    const remRes = await db.query(remQuery, [start]);
    const remByUser = {};
    for (const r of remRes.rows) {
      remByUser[r.user_id] = {
        reminders_set: parseInt(r.set_count, 10),
        reminders_done: parseInt(r.done_count, 10),
      };
    }

    const rows = base.rows.map((u) => {
      const leadsInPeriod = parseInt(u.leads_in_period, 10);
      const conversions = parseInt(u.conversions, 10);
      const conversionRate = leadsInPeriod > 0 ? Math.round((conversions / leadsInPeriod) * 1000) / 10 : 0;
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        is_frozen: u.is_frozen,
        frozen_until: u.frozen_until,
        leads_in_period: leadsInPeriod,
        leads_total: parseInt(u.leads_total, 10),
        conversions,
        conversion_rate: conversionRate,
        webinar_count: parseInt(u.webinar_count, 10),
        open_day_count: parseInt(u.open_day_count, 10),
        ...(respByUser[u.id] || { avg_response_hours: null, leads_touched: 0 }),
        ...(remByUser[u.id] || { reminders_set: 0, reminders_done: 0 }),
        status_counts: statusByUser[u.id] || [],
      };
    });

    // סיכומים גלובליים לטווח
    const totals = rows.reduce((acc, r) => {
      acc.leads += r.leads_in_period;
      acc.conversions += r.conversions;
      return acc;
    }, { leads: 0, conversions: 0 });
    totals.conversion_rate = totals.leads > 0
      ? Math.round((totals.conversions / totals.leads) * 1000) / 10 : 0;

    res.json({
      period,
      since: start.toISOString(),
      totals,
      telephonists: rows,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
