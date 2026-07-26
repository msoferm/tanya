/**
 * אינטגרציה עם LearnDash (תוסף LMS ל-WordPress).
 * שיוך לקוח לקורס נעשה דרך WordPress REST API + LearnDash endpoints.
 *
 * דרישות ב-.env:
 *   WP_URL                - כתובת האתר (https://tanya.academy)
 *   WP_APP_USERNAME       - שם משתמש WP עם הרשאות ניהול
 *   WP_APP_PASSWORD       - "Application Password" שנוצר ב-WP (Users → Profile)
 *
 * הערה: הסיסמה היא Application Password של WordPress 5.6+, לא הסיסמה הרגילה.
 */
const axios = require('axios');
const config = require('../config');

function client() {
  if (!config.learndash.enabled) {
    throw new Error('LearnDash לא מוגדר - מלאו WP_URL, WP_APP_USERNAME, WP_APP_PASSWORD');
  }
  return axios.create({
    baseURL: `${config.learndash.url.replace(/\/$/, '')}/wp-json`,
    auth: {
      username: config.learndash.username,
      password: config.learndash.password,
    },
    timeout: 20000,
  });
}

/**
 * שיוך משתמש (WP user) לקורס LearnDash.
 * משתמש ב-endpoint הרשמי /ldlms/v2/users/{user_id}/courses (LearnDash 4.x+).
 */
async function enrollUserInCourse(wpUserId, courseId) {
  const res = await client().post(
    `/ldlms/v2/users/${wpUserId}/courses`,
    { course_ids: [Number(courseId)] }
  );
  return res.data;
}

/** בדיקת חיבור בסיסית - מנסה לקרוא את רשימת הקורסים */
async function testConnection() {
  const res = await client().get('/ldlms/v2/sfwd-courses', { params: { per_page: 1 } });
  return { ok: true, sample: res.data[0]?.title?.rendered || null };
}

/** שליפת רשימת קורסים (לשימוש במסך מיפוי מוצרים → קורסים) */
async function listCourses() {
  const res = await client().get('/ldlms/v2/sfwd-courses', { params: { per_page: 100 } });
  return res.data.map((c) => ({
    id: c.id,
    title: c.title?.rendered || `קורס ${c.id}`,
  }));
}

module.exports = {
  enabled: () => config.learndash.enabled,
  enrollUserInCourse,
  testConnection,
  listCourses,
};
