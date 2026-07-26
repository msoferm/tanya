/**
 * נקודת הכניסה ל-Firebase Cloud Functions.
 * כל ה-API נחשף כפונקציה אחת בשם "api"; Firebase Hosting מנתב אליה /api/**.
 */
const { onRequest } = require('firebase-functions/v2/https');
const app = require('./src/server');

exports.api = onRequest(
  {
    region: 'us-central1',
    memory: '1GiB',           // עלה מ-512MiB - דרוש לפרסור Excel גדול בייבוא
    timeoutSeconds: 540,      // עלה מ-60 - ייבוא של אלפי לידים יכול לקחת זמן
    maxInstances: 10,
  },
  app
);
