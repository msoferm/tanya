require('dotenv').config();

module.exports = {
  // PORT אינו נקרא מ-.env בכוונה - הוא שמור ע"י Cloud Run בפרודקשן.
  port: process.env.PORT || 5001,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5174',
  jwt: {
    secret: process.env.JWT_SECRET || 'dev_insecure_secret',
    expiresIn: process.env.JWT_EXPIRES_IN || '12h',
  },
  webhookToken: process.env.WEBHOOK_TOKEN || 'dev_webhook_token',
  // פיצול המחזורים (שעון ישראל):
  //   מחזור 7  = לפני cycle7End
  //   מחזור 8  = מ-cycle7End ועד לפני cycleCutoff
  //   נוכחי    = מ-cycleCutoff והלאה (מחזור 9 / קורסים נוספים)
  // cycleCutoff משפיע על תצוגת הלידים, זיהוי כפילויות (רק בתוך המחזור
  // הנוכחי) והסטטיסטיקות. שינוי שלו מחייב גם עדכון האינדקסים ב-schema.sql.
  cycle7End: '2026-07-01T00:00:00+03:00',
  cycleCutoff: process.env.CYCLE_CUTOFF || '2026-12-06T00:00:00+02:00',
  db: {
    // אם הוגדר DATABASE_URL (למשל Supabase) הוא קודם לפרמטרים הבדידים
    connectionString: process.env.DATABASE_URL || null,
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    database: process.env.DB_NAME || 'tanya_leads',
    user: process.env.DB_USER || 'tanya_user',
    password: process.env.DB_PASSWORD || 'tanya_secret_2024',
    // SSL נדרש לחיבור מנוהל בענן (Supabase). מקומית - כבוי.
    ssl: process.env.DB_SSL === 'true' || Boolean(process.env.DATABASE_URL),
  },
  woocommerce: {
    url: process.env.WC_URL || '',
    consumerKey: process.env.WC_CONSUMER_KEY || '',
    consumerSecret: process.env.WC_CONSUMER_SECRET || '',
    get enabled() {
      return Boolean(this.url && this.consumerKey && this.consumerSecret);
    },
  },
  learndash: {
    // משתמש לרוב באותו אתר WordPress של WooCommerce
    url: process.env.WP_URL || process.env.WC_URL || '',
    username: process.env.WP_APP_USERNAME || '',
    password: process.env.WP_APP_PASSWORD || '',
    get enabled() {
      return Boolean(this.url && this.username && this.password);
    },
  },
  publicForm: {
    // דומיינים מורשים לפנייה ישירה מ-browser ל-/api/webhooks/form (CORS)
    // ערכים מופרדים בפסיק. ברירת מחדל: tanya.academy + הסאב-דומיינים שלו.
    allowedOrigins: (process.env.PUBLIC_FORM_ORIGINS ||
      'https://tanya.academy,https://www.tanya.academy')
      .split(',').map((s) => s.trim()).filter(Boolean),
  },
  cardcom: {
    // ערכים מתוך לוח הבקרה של CardCom (הגדרות → ניהול API)
    terminalNumber: parseInt(process.env.CARDCOM_TERMINAL || '0', 10) || null,
    apiName: process.env.CARDCOM_API_NAME || '',
    apiPassword: process.env.CARDCOM_API_PASSWORD || '',
    // כשטסטים - CardCom נותנים מסוף שלא מחייב כרטיסים אמיתיים
    testMode: process.env.CARDCOM_TEST_MODE === 'true',
    // ברירת מחדל: 10 תשלומים מקסימום. אפשר להעלות עד 36 בהגדרת CardCom.
    maxPayments: parseInt(process.env.CARDCOM_MAX_PAYMENTS || '10', 10),
    // פיצ'ר Documents של CardCom - הפקת חשבונית מס/קבלה אוטומטית.
    invoice: {
      enabled: process.env.CARDCOM_INVOICE_ENABLED === 'true',
      businessName: process.env.CARDCOM_BUSINESS_NAME || 'אקדמיה לתניא',
      businessVatId: process.env.CARDCOM_BUSINESS_VAT_ID || '',
      // 'TaxInvoiceAndReceipt' = חשבונית מס + קבלה במסמך אחד (הנפוץ)
      documentType: process.env.CARDCOM_DOCUMENT_TYPE || 'TaxInvoiceAndReceipt',
    },
    // מייל לקבלת התראות על כל עסקה שעוברת בהצלחה
    notificationEmail: process.env.MANAGER_NOTIFICATION_EMAIL || '',
    get enabled() {
      return Boolean(this.terminalNumber && this.apiName && this.apiPassword);
    },
  },
  // כתובת ה-frontend הציבורית - בשימוש לבניית קישורי תשלום שנשלחים ללקוחות.
  // אם ריק, נופלים ל-CORS_ORIGIN.
  publicUrl: process.env.PUBLIC_URL || process.env.CORS_ORIGIN || '',
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || 'אקדמיה לתניא',
    // תיבה אחת שאליה מגיעות כל בקשות איפוס הסיסמה של משתמשי המערכת
    passwordResetTo: process.env.PASSWORD_RESET_EMAIL || '',
    get enabled() {
      return Boolean(this.host && this.user && this.pass);
    },
  },
};
