/**
 * ייבוא/ייצוא לידים מקובצי Excel.
 *
 * תומך ב-27 העמודות של המערכת הישנה + השדות החדשים.
 * שמות שדות במערכת הם באנגלית, התאמה לשמות בעברית נעשית דרך FIELD_LABELS + HEADER_ALIASES.
 */
const XLSX = require('xlsx');

// מיפוי שם-שדה במערכת -> כותרת בעברית בקובץ ייצוא
const FIELD_LABELS = {
  // זהות
  first_name: 'שם פרטי',
  last_name: 'שם משפחה',
  name: 'שם מלא',
  student_name: 'תלמיד',
  gender: 'מין',

  // צור קשר
  phone: 'טלפון נייד',
  email: 'כתובת אימייל',

  // סיווג ליד
  source: 'מקור הליד / אופן הגעה',
  customer_status: 'סטטוס לקוח',
  cycle: 'מחזור',
  status: 'סטטוס תהליך',

  // הערות
  notes: 'הערות',
  payment_notes: 'הערות תשלום',

  // תשלום
  amount_paid: 'כמה שילם',
  payment_period: 'תקופת התשלום',
  invoice_amount: 'סכום לחשבונית',
  next_billing_date: 'תאריך חיוב הבא',

  // פורמט קורס
  is_frontal: 'פורנטלי',
  is_zoom: 'זום',
  is_monthly: 'חודשי',

  // UTM
  utm_source: 'מקור תנועה',
  utm_medium: 'אמצעי הגעה',
  utm_campaign: 'קמפיין',
  utm_term: 'UTM Term',
  utm_content: 'UTM Content',

  // ניהול
  assigned_to_name: 'איש הצוות האחראי',
  next_action: 'הפעולה הבאה',
  group_assignment: 'שיוך לקבוצות',
  active_group_assignment: 'שיוך לקבוצות פעילות',

  // אירועים
  attended_open_day: 'יום פתוח',
  attended_webinar: 'וובינר',
  webinar_minutes: 'דקות בוובינר',

  // לקוח
  is_customer: 'רכש',
  course_name: 'קורס',
  purchased_at: 'תאריך רכישה',

  // מטא
  created_at: 'נוצר בתאריך',
  updated_at: 'עדכון אחרון',
};

// שדות לייצוא בלבד - מחושבים מיומן הפעילות, ולא ניתנים לייבוא
const EXPORT_ONLY_LABELS = {
  first_status_change_at: 'שינוי סטטוס ראשון',
  first_status_change_by: 'שינה סטטוס ראשון',
  hours_to_first_status_change: 'שעות עד שינוי סטטוס ראשון',
};
const ALL_LABELS = { ...FIELD_LABELS, ...EXPORT_ONLY_LABELS };

// כותרות מקובלות בקבצים נכנסים -> שם השדה במערכת (לזיהוי גמיש)
const HEADER_ALIASES = {};
for (const [field, label] of Object.entries(FIELD_LABELS)) {
  HEADER_ALIASES[label.toLowerCase()] = field;
  HEADER_ALIASES[field.toLowerCase()] = field;
}
// כינויים נוספים נפוצים
Object.assign(HEADER_ALIASES, {
  // שם
  'שם': 'name',
  'שם פרטי': 'first_name',
  'שם משפחה': 'last_name',
  'full name': 'name',
  'first name': 'first_name',
  'last name': 'last_name',

  // טלפון
  'טלפון': 'phone',
  'נייד': 'phone',
  'מספר': 'phone',
  'phone number': 'phone',
  'mobile': 'phone',

  // מייל
  'מייל': 'email',
  'אימייל': 'email',
  'דוא"ל': 'email',
  'דואל': 'email',
  'e-mail': 'email',

  // הערות
  'הערה': 'notes',
  'comment': 'notes',
  'comments': 'notes',

  // סטטוס
  'סטטוס': 'status',
  'סטטוס תהליך': 'status',

  // טלפן
  'טלפן': 'assigned_to_name',
  'טלפן מטפל': 'assigned_to_name',
  'איש הצוות האחראי': 'assigned_to_name',
  'אחראי': 'assigned_to_name',

  // תשלום
  'שילם': 'amount_paid',
  'סכום ששולם': 'amount_paid',
  'תאריך חיוב': 'next_billing_date',
});

/** קורא buffer של xlsx/csv ומחזיר { headers, rows } כאשר rows הם אובייקטים גולמיים */
function parseBuffer(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  const headers = rows.length ? Object.keys(rows[0]) : [];
  return { headers, rows };
}

/** ממפה שורה גולמית לאובייקט עם שמות שדות מוכרים, לפי בחירת המשתמש או זיהוי אוטומטי */
function mapRow(rawRow, columnMap) {
  const out = {};
  for (const [header, value] of Object.entries(rawRow)) {
    let field = columnMap && columnMap[header];
    if (!field) field = HEADER_ALIASES[String(header).trim().toLowerCase()];
    if (field && field !== '__ignore__') out[field] = value;
  }
  // אם יש first_name + last_name ואין name - נחבר אותם
  if (!out.name && (out.first_name || out.last_name)) {
    out.name = [out.first_name, out.last_name].filter(Boolean).join(' ').trim();
  }
  return out;
}

/** ממיר ערך טקסט/בוליאני ל-boolean (כן/לא/V וכו') */
function parseBool(v) {
  if (v == null || v === '') return false;
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  return ['1', 'true', 'כן', 'yes', 'y', 'v', '✓', '✔'].includes(s);
}

/** ממיר ערך לתאריך או מחזיר null */
function parseDate(v) {
  if (!v) return null;
  if (v instanceof Date) return v;
  const s = String(v).trim();
  if (!s) return null;
  // פורמט dd/mm/yyyy או dd.mm.yyyy
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (m) {
    let [, d, mo, y] = m;
    if (y.length === 2) y = '20' + y;
    return new Date(`${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`);
  }
  const dt = new Date(s);
  return isNaN(dt) ? null : dt;
}

/** בונה workbook של לידים לייצוא. fields = רשימת שמות שדות שנבחרו לייצוא */
function buildLeadsWorkbook(leads, fields) {
  const cols = (fields && fields.length ? fields : Object.keys(FIELD_LABELS))
    .filter((f) => ALL_LABELS[f]);
  const data = leads.map((lead) => {
    const row = {};
    for (const f of cols) {
      let v = lead[f];
      if (typeof v === 'boolean') v = v ? 'כן' : 'לא';
      if (v instanceof Date) v = v.toISOString().slice(0, 10);
      if (v == null) v = '';
      row[ALL_LABELS[f]] = v;
    }
    return row;
  });
  const ws = XLSX.utils.json_to_sheet(data, { header: cols.map((f) => ALL_LABELS[f]) });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'לידים');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = {
  FIELD_LABELS,
  EXPORT_ONLY_LABELS,
  HEADER_ALIASES,
  parseBuffer,
  mapRow,
  parseBool,
  parseDate,
  buildLeadsWorkbook,
};
