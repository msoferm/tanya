-- ============================================================
--  מערכת ניהול לידים - אקדמיה לתניא
--  סכמת מסד נתונים PostgreSQL
-- ============================================================

-- ---------- משתמשים ----------
-- 3 סוגי משתמשים:
--   telephonist  - טלפן: רואה רק את הלידים שלו
--   manager      - מנהל: רואה את כל הלידים, דשבורד, סטטוסים
--   super_admin  - משתמש על: הכל כולל ניהול משתמשים, ייבוא/ייצוא והגדרות
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(120) NOT NULL,
  email         VARCHAR(160) NOT NULL UNIQUE,
  password_hash VARCHAR(200) NOT NULL,
  role          VARCHAR(20)  NOT NULL DEFAULT 'telephonist'
                CHECK (role IN ('telephonist', 'team_lead', 'manager', 'super_admin')),
  phone         VARCHAR(40),
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
-- עדכון אילוץ ה-role לתמיכה ב-team_lead על DB קיים
DO $$ BEGIN
  ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
  ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('telephonist', 'team_lead', 'manager', 'super_admin'));
EXCEPTION WHEN OTHERS THEN NULL; END $$;

-- ---------- סטטוסים של לקוח (ניתנים ליצירה חופשית) ----------
CREATE TABLE IF NOT EXISTS lead_statuses (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(80) NOT NULL UNIQUE,
  color      VARCHAR(20) NOT NULL DEFAULT '#079965',
  sort_order INTEGER     NOT NULL DEFAULT 0,
  is_won     BOOLEAN     NOT NULL DEFAULT FALSE,  -- סטטוס שמסמן "סגר/קנה"
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------- לידים ----------
CREATE TABLE IF NOT EXISTS leads (
  id                SERIAL PRIMARY KEY,
  name              VARCHAR(160),
  phone             VARCHAR(40),
  phone_normalized  VARCHAR(40),                 -- מספר מנורמל לזיהוי כפילויות
  email             VARCHAR(160),
  status_id         INTEGER REFERENCES lead_statuses(id) ON DELETE SET NULL,
  notes             TEXT,
  assigned_to       INTEGER REFERENCES users(id) ON DELETE SET NULL,

  -- מקור הליד + UTM (נקלט מטופס האלמנטור)
  source            VARCHAR(160),
  utm_source        VARCHAR(160),
  utm_medium        VARCHAR(160),
  utm_campaign      VARCHAR(160),
  utm_term          VARCHAR(160),
  utm_content       VARCHAR(160),
  landing_page      TEXT,

  -- נתוני מעורבות
  attended_open_day BOOLEAN NOT NULL DEFAULT FALSE,  -- היה ביום פתוח
  attended_webinar  BOOLEAN NOT NULL DEFAULT FALSE,  -- היה בוובינר
  webinar_minutes   INTEGER,                         -- כמה דקות היה בוובינר

  -- מצב רכישה / סנכרון WooCommerce
  is_customer       BOOLEAN NOT NULL DEFAULT FALSE,
  purchased_at      TIMESTAMPTZ,
  wc_order_id       BIGINT,
  wc_customer_id    BIGINT,
  course_name       VARCHAR(200),

  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),  -- מתי הליד נרשם
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()   -- עדכון אחרון
);

-- מניעת כפילויות: מספר טלפון מנורמל ייחודי, ומייל ייחודי (כשקיים)
CREATE UNIQUE INDEX IF NOT EXISTS uniq_leads_phone
  ON leads (phone_normalized) WHERE phone_normalized IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_leads_email
  ON leads (lower(email)) WHERE email IS NOT NULL AND email <> '';

CREATE INDEX IF NOT EXISTS idx_leads_assigned ON leads (assigned_to);
CREATE INDEX IF NOT EXISTS idx_leads_status   ON leads (status_id);
CREATE INDEX IF NOT EXISTS idx_leads_created  ON leads (created_at);
CREATE INDEX IF NOT EXISTS idx_leads_phone_search ON leads (phone_normalized text_pattern_ops);

-- ---------- תזכורות ----------
CREATE TABLE IF NOT EXISTS reminders (
  id         SERIAL PRIMARY KEY,
  lead_id    INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  remind_at  TIMESTAMPTZ NOT NULL,
  note       TEXT,
  is_done    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reminders_user ON reminders (user_id, remind_at);
CREATE INDEX IF NOT EXISTS idx_reminders_lead ON reminders (lead_id);

-- ---------- יומן פעילות על ליד ----------
CREATE TABLE IF NOT EXISTS lead_history (
  id         SERIAL PRIMARY KEY,
  lead_id    INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     VARCHAR(60) NOT NULL,
  details    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_history_lead ON lead_history (lead_id, created_at DESC);

-- ---------- יומן ייבוא ----------
CREATE TABLE IF NOT EXISTS import_logs (
  id            SERIAL PRIMARY KEY,
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  filename      VARCHAR(260),
  total_rows    INTEGER NOT NULL DEFAULT 0,
  imported      INTEGER NOT NULL DEFAULT 0,
  skipped       INTEGER NOT NULL DEFAULT 0,
  errors        JSONB   NOT NULL DEFAULT '[]'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------- הגדרות מערכת (מפתח/ערך) ----------
CREATE TABLE IF NOT EXISTS settings (
  key        VARCHAR(80) PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- אינדקס סדר רוטציה לחלוקת לידים שווה בין הטלפנים
CREATE TABLE IF NOT EXISTS distribution_state (
  id            INTEGER PRIMARY KEY DEFAULT 1,
  last_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (id = 1)
);
INSERT INTO distribution_state (id) VALUES (1) ON CONFLICT DO NOTHING;

-- ---------- תבניות הודעות וואטסאפ ----------
-- ניתן להוסיף פלייסהולדרים: {name}, {first_name}, {course}
CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(120) NOT NULL UNIQUE,
  body        TEXT         NOT NULL,
  sort_order  INTEGER      NOT NULL DEFAULT 0,
  is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
-- בטיחות לגבי DBs קיימים שבהם הטבלה כבר נוצרה ללא UNIQUE
DO $$ BEGIN
  ALTER TABLE whatsapp_templates ADD CONSTRAINT whatsapp_templates_name_key UNIQUE (name);
EXCEPTION WHEN duplicate_object THEN NULL;
              WHEN duplicate_table  THEN NULL;
END $$;

-- ---------- עסקאות סליקה (CardCom) ----------
-- כל ניסיון סליקה נשמר כאן: pending → success/failed.
-- בעת קבלת webhook מ-CardCom השורה מתעדכנת עם פרטי הסליקה.
CREATE TABLE IF NOT EXISTS transactions (
  id                SERIAL PRIMARY KEY,
  lead_id           INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,

  -- פרטי העסקה שהוגדרה ע"י הטלפן
  amount            NUMERIC(10, 2) NOT NULL,
  num_payments      INTEGER        NOT NULL DEFAULT 1,
  currency          VARCHAR(10)    NOT NULL DEFAULT 'ILS',
  description       VARCHAR(200),
  ld_course_id      BIGINT,                       -- קורס LearnDash לשיוך אוטומטי בהצלחה

  -- זיהוי מול CardCom
  provider          VARCHAR(40)    NOT NULL DEFAULT 'cardcom',
  lp_id             VARCHAR(100),                 -- LowProfileId שמחזירה CardCom
  payment_url       TEXT,                         -- ה-URL ל-iframe / לשליחה ללקוח
  status            VARCHAR(20)    NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','success','failed','canceled','expired')),

  -- תוצאות שמתקבלות ב-webhook
  approval_number   VARCHAR(40),
  last_4            VARCHAR(8),
  card_brand        VARCHAR(40),
  invoice_number    VARCHAR(40),                  -- מספר חשבונית שהפיקה CardCom
  invoice_url       TEXT,                         -- קישור לחשבונית מודפסת ב-CardCom
  error_message     TEXT,
  raw_response      JSONB,                        -- תיעוד מלא מ-CardCom לדיבוג

  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at           TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_transactions_lead   ON transactions (lead_id);
CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_lp_id  ON transactions (lp_id);

-- ---------- מיפוי מוצרים ל-קורסים ב-LearnDash ----------
-- כשמגיעה הזמנת WooCommerce, לפי product_id מצרפים את הקורס המתאים ללקוח
CREATE TABLE IF NOT EXISTS course_mapping (
  id              SERIAL PRIMARY KEY,
  wc_product_id   BIGINT  NOT NULL UNIQUE,
  ld_course_id    BIGINT  NOT NULL,
  course_label    VARCHAR(200),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------- ALTERים idempotent למבני נתונים מתפתחים ----------
-- הקפאה ידנית של טלפנים (חופשה / יציאה זמנית מהחלוקה האוטומטית)
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_frozen     BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS frozen_until  DATE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS frozen_reason VARCHAR(200);

-- מועד הבקשה האחרונה לאיפוס סיסמה (להגבלת קצב שליחת המיילים)
ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_requested_at TIMESTAMPTZ;

-- ---------- שדות נוספים מהמערכת הישנה ----------
-- שם פרטי + שם משפחה (מעודכן גם name המאוחד אם מסופקים)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS first_name        VARCHAR(80);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS last_name         VARCHAR(80);
-- שם התלמיד (לעיתים שונה משם הליד עצמו)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS student_name      VARCHAR(160);
-- מין (זכר/נקבה)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS gender            VARCHAR(20);
-- מחזור (לאיזה מחזור של הקורס שייך)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS cycle             VARCHAR(80);
-- סטטוס לקוח (פעיל/בוגר/לא פעיל) - בנוסף לסטטוס תהליך המכירה ב-status_id
ALTER TABLE leads ADD COLUMN IF NOT EXISTS customer_status   VARCHAR(80);
-- פרטי תשלום
ALTER TABLE leads ADD COLUMN IF NOT EXISTS payment_notes     TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS amount_paid       NUMERIC(10, 2);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS payment_period    VARCHAR(60);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS invoice_amount    NUMERIC(10, 2);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS next_billing_date DATE;
-- פורמט הקורס שהלקוח נרשם אליו
ALTER TABLE leads ADD COLUMN IF NOT EXISTS is_frontal        BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS is_zoom           BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS is_monthly        BOOLEAN NOT NULL DEFAULT FALSE;
-- הפעולה הבאה שצריך לבצע על הליד
ALTER TABLE leads ADD COLUMN IF NOT EXISTS next_action       TEXT;
-- שיוך לקבוצות (לימוד / וואטסאפ / מייל)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS group_assignment        TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS active_group_assignment TEXT;
-- שם הטופס באלמנטור שממנו הגיע הליד (מוצג בטבלה במקום "מחזור")
ALTER TABLE leads ADD COLUMN IF NOT EXISTS form_name         VARCHAR(200);
-- תשובת הליד לשדה "אני רוצה להירשם ל..." בטופס (סיבת ההרשמה / תחום עניין)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS interest          VARCHAR(300);

-- ---------- הודעות פנימיות בין משתמשים ----------
-- DM בין משתמשים. אופציונלית אפשר לקשר הודעה לליד ספציפי (lead_id).
CREATE TABLE IF NOT EXISTS messages (
  id           SERIAL PRIMARY KEY,
  from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lead_id      INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  body         TEXT NOT NULL,
  read_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messages_to_unread ON messages (to_user_id) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages (from_user_id, to_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_lead ON messages (lead_id) WHERE lead_id IS NOT NULL;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;

-- ---------- אירועים בלוח שנה משותף ----------
-- אירועים שכל המשתמשים רואים בדשבורד (ימי פתוחים, וובינרים, ישיבות צוות, וכו')
CREATE TABLE IF NOT EXISTS calendar_events (
  id          SERIAL PRIMARY KEY,
  title       VARCHAR(200) NOT NULL,
  description TEXT,
  start_at    TIMESTAMPTZ NOT NULL,
  end_at      TIMESTAMPTZ,
  color       VARCHAR(20)  NOT NULL DEFAULT '#079965',
  all_day     BOOLEAN      NOT NULL DEFAULT FALSE,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- אם owner_id IS NULL = אירוע כללי (כולם רואים).
  -- אחרת = אירוע אישי שרק הבעלים והאדמין רואים.
  owner_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
ALTER TABLE calendar_events ADD COLUMN IF NOT EXISTS owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_calendar_events_start ON calendar_events (start_at);
CREATE INDEX IF NOT EXISTS idx_calendar_events_owner ON calendar_events (owner_id);

-- ---------- ליד כפול (duplicate of original) ----------
-- כשמגיע webhook עם מייל/טלפון שכבר קיימים, אנחנו יוצרים ליד חדש (לא מעדכנים בלבד)
-- ושומרים כאן את ה-id של הליד המקורי, כדי שאפשר יהיה לסמן זאת בממשק.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS duplicate_of INTEGER REFERENCES leads(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_leads_duplicate_of ON leads (duplicate_of);

-- אינדקסי ייחודיות למניעת כפילויות - חלים רק על המחזור הנוכחי
-- (מ-6.12.2026 = config.cycleCutoff). כך ליד שכבר קיים במחזור 7 או 8
-- יכול להיכנס שוב כליד חדש במחזור הנוכחי בלי להתנגש.
-- שכפולים (duplicate_of) מוחרגים ממילא.
DROP INDEX IF EXISTS uniq_leads_phone;
DROP INDEX IF EXISTS uniq_leads_email;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_leads_phone
  ON leads (phone_normalized)
  WHERE phone_normalized IS NOT NULL AND duplicate_of IS NULL
    AND created_at >= '2026-12-06 00:00:00+02'::timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_leads_email
  ON leads (lower(email))
  WHERE email IS NOT NULL AND email <> '' AND duplicate_of IS NULL
    AND created_at >= '2026-12-06 00:00:00+02'::timestamptz;

-- ---------- מרכז "שימושי" (למנהלים) ----------
-- קבצי סילבוס/חומרים - התוכן נשמר ישירות ב-DB (bytea) כדי להיות עצמאי
-- מסביבת Cloud Functions חסרת דיסק קבוע. מתאים לקבצים עד ~8MB.
CREATE TABLE IF NOT EXISTS useful_files (
  id          SERIAL PRIMARY KEY,
  title       VARCHAR(200),
  filename    VARCHAR(300) NOT NULL,
  mime_type   VARCHAR(120),
  size_bytes  INTEGER,
  content     BYTEA NOT NULL,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_useful_files_created ON useful_files (created_at DESC);

-- לינקים שימושיים
CREATE TABLE IF NOT EXISTS useful_links (
  id          SERIAL PRIMARY KEY,
  title       VARCHAR(200) NOT NULL,
  url         TEXT NOT NULL,
  note        TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_useful_links_created ON useful_links (created_at DESC);

-- פתקים ותזכורות כלליים (לא קשורים לליד ספציפי)
CREATE TABLE IF NOT EXISTS useful_notes (
  id          SERIAL PRIMARY KEY,
  body        TEXT NOT NULL,
  remind_at   TIMESTAMPTZ,
  is_done     BOOLEAN NOT NULL DEFAULT FALSE,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_useful_notes_created ON useful_notes (created_at DESC);

-- ---------- שעות עבודה (לכל משתמש, נראה רק לו + למנהל על) ----------
-- כל משתמש מתעד כמה שעות עבד בכל יום. שורה אחת ליום למשתמש (upsert).
CREATE TABLE IF NOT EXISTS work_hours (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date  DATE NOT NULL,
  hours      NUMERIC(5, 2) NOT NULL DEFAULT 0,
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_work_hours_user ON work_hours (user_id, work_date);

-- ---------- אבטחה: הפעלת RLS על כל הטבלאות ----------
-- חוסם גישה ישירה דרך PostgREST של Supabase (anon/authenticated keys).
-- השרת שלנו מתחבר עם user 'postgres' שעוקף RLS אוטומטית, אז זה לא משפיע
-- על תפקוד המערכת. ללא RLS, מישהו עם מפתח Supabase הציבורי היה יכול
-- לקרוא ולכתוב ישירות לטבלאות ולעקוף את ה-API שלנו (כולל לזהות סיסמאות).
ALTER TABLE users               ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_statuses       ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads               ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminders           ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_history        ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_logs         ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings            ENABLE ROW LEVEL SECURITY;
ALTER TABLE distribution_state  ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_templates  ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_mapping      ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE useful_files        ENABLE ROW LEVEL SECURITY;
ALTER TABLE useful_links        ENABLE ROW LEVEL SECURITY;
ALTER TABLE useful_notes        ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_hours          ENABLE ROW LEVEL SECURITY;
