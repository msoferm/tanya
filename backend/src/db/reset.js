/**
 * איפוס נתוני תפעול - מוחק לידים, תזכורות, היסטוריה ולוגי ייבוא.
 * שומר על: משתמשים, סטטוסים, תבניות וואטסאפ, מיפוי קורסים, הגדרות.
 *
 * שימוש:  npm run db:reset
 */
const { pool } = require('../db');

async function run() {
  const client = await pool.connect();
  try {
    console.log('⚠️  מוחק נתוני תפעול (לידים + תזכורות + היסטוריה + לוגי ייבוא)...');

    // CASCADE ב-FK של leads ידאג לתזכורות/היסטוריה - אבל TRUNCATE מהיר יותר וגם מאפס SERIAL.
    await client.query(`TRUNCATE
      lead_history,
      reminders,
      import_logs,
      leads
      RESTART IDENTITY CASCADE`);

    // איפוס סדר הרוטציה כדי שהחלוקה תתחיל מהטלפן הראשון
    await client.query(`UPDATE distribution_state SET last_user_id = NULL WHERE id = 1`);

    // בדיקת מצב סופי
    const counts = await client.query(`
      SELECT
        (SELECT COUNT(*) FROM users)               AS users,
        (SELECT COUNT(*) FROM lead_statuses)       AS statuses,
        (SELECT COUNT(*) FROM whatsapp_templates)  AS templates,
        (SELECT COUNT(*) FROM course_mapping)      AS mappings,
        (SELECT COUNT(*) FROM leads)               AS leads,
        (SELECT COUNT(*) FROM reminders)           AS reminders,
        (SELECT COUNT(*) FROM lead_history)        AS history
    `);
    const r = counts.rows[0];

    console.log('✅ איפוס הושלם.');
    console.log(`   נשמרו:   ${r.users} משתמשים, ${r.statuses} סטטוסים,`
              + ` ${r.templates} תבניות וואטסאפ, ${r.mappings} מיפויי קורסים`);
    console.log(`   נמחקו:   לידים, תזכורות, היסטוריה, יומני ייבוא`);
    console.log(`   ספירה:   ${r.leads} לידים, ${r.reminders} תזכורות, ${r.history} רשומות היסטוריה`);
  } catch (err) {
    console.error('❌ איפוס נכשל:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run();
