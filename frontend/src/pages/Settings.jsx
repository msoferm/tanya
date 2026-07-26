import { useState, useEffect } from 'react';
import { integrationsAPI, whatsappAPI, authAPI, errMsg } from '../api';
import { useToast } from '../components/Toast.jsx';
import { useAuth } from '../auth.jsx';

export default function Settings() {
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = user.role === 'super_admin';

  const [status, setStatus] = useState(null);
  const [distribution, setDistribution] = useState({ enabled: true });
  const [autoAccount, setAutoAccount] = useState({ enabled: false, sendEmail: true, enrollLearnDash: true });
  const [syncDays, setSyncDays] = useState(30);
  const [busy, setBusy] = useState('');

  // תבניות וואטסאפ
  const [templates, setTemplates] = useState([]);
  const [tplDraft, setTplDraft] = useState({ id: null, name: '', body: '' });

  // מיפוי קורסים
  const [courses, setCourses] = useState([]); // רשימת קורסי LD
  const [mappings, setMappings] = useState([]);
  const [mapDraft, setMapDraft] = useState({ wc_product_id: '', ld_course_id: '', course_label: '' });

  // שינוי סיסמה
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });

  useEffect(() => {
    if (!isAdmin) return;
    integrationsAPI.status().then((r) => setStatus(r.data)).catch(() => {});
    integrationsAPI.getDistribution().then((r) => setDistribution(r.data)).catch(() => {});
    integrationsAPI.getAutoAccount().then((r) => setAutoAccount(r.data)).catch(() => {});
    whatsappAPI.listAll().then((r) => setTemplates(r.data)).catch(() => {});
    integrationsAPI.listCourseMapping().then((r) => setMappings(r.data)).catch(() => {});
  }, [isAdmin]);

  // טעינת קורסי LearnDash רק אם החיבור פעיל
  useEffect(() => {
    if (status?.learndash?.enabled) {
      integrationsAPI.ldCourses().then((r) => setCourses(r.data)).catch(() => {});
    }
  }, [status?.learndash?.enabled]);

  const testWC = async () => {
    setBusy('test');
    try {
      const r = await integrationsAPI.wcTest();
      toast.success(`חיבור תקין · WooCommerce ${r.data.wcVersion || ''}`);
    } catch (err) {
      toast.error(errMsg(err));
    } finally { setBusy(''); }
  };

  const testLD = async () => {
    setBusy('ld');
    try {
      await integrationsAPI.ldTest();
      toast.success('חיבור LearnDash תקין');
    } catch (err) { toast.error(errMsg(err)); }
    finally { setBusy(''); }
  };

  const testCardCom = async () => {
    setBusy('cardcom');
    try {
      const r = await integrationsAPI.cardcomTest();
      if (r.data.ok) {
        toast.success(`חיבור CardCom תקין · מסוף ${r.data.terminal}` +
          (r.data.testMode ? ' (TEST MODE)' : ''));
      } else {
        toast.error(`CardCom החזיר שגיאה ${r.data.code}: ${r.data.description}`);
      }
    } catch (err) { toast.error(errMsg(err) + ' · ' + (err.response?.data?.details || '')); }
    finally { setBusy(''); }
  };

  const syncWC = async () => {
    setBusy('sync');
    try {
      const r = await integrationsAPI.wcSync(syncDays);
      toast.success(`נבדקו ${r.data.ordersChecked} הזמנות · ${r.data.leadsMatched} לידים סומנו כרכשו`);
    } catch (err) { toast.error(errMsg(err)); }
    finally { setBusy(''); }
  };

  const toggleDistribution = async (enabled) => {
    try {
      const r = await integrationsAPI.setDistribution(enabled);
      setDistribution(r.data);
      toast.success('ההגדרה נשמרה');
    } catch (err) { toast.error(errMsg(err)); }
  };

  const saveAutoAccount = async (patch) => {
    try {
      const r = await integrationsAPI.setAutoAccount({ ...autoAccount, ...patch });
      setAutoAccount(r.data);
      toast.success('ההגדרה נשמרה');
    } catch (err) { toast.error(errMsg(err)); }
  };

  const copy = (text) => {
    navigator.clipboard.writeText(text);
    toast.success('הועתק');
  };

  const changePassword = async () => {
    if (pw.next.length < 6) return toast.error('הסיסמה החדשה קצרה מדי');
    if (pw.next !== pw.confirm) return toast.error('הסיסמאות אינן תואמות');
    try {
      await authAPI.changePassword(pw.current, pw.next);
      toast.success('הסיסמה עודכנה');
      setPw({ current: '', next: '', confirm: '' });
    } catch (err) { toast.error(errMsg(err)); }
  };

  // ---------- תבניות וואטסאפ ----------
  const reloadTemplates = () => whatsappAPI.listAll().then((r) => setTemplates(r.data));

  const saveTpl = async () => {
    if (!tplDraft.name.trim() || !tplDraft.body.trim()) {
      return toast.error('נדרשים שם וגוף הודעה');
    }
    try {
      if (tplDraft.id) {
        await whatsappAPI.update(tplDraft.id, {
          name: tplDraft.name, body: tplDraft.body,
        });
        toast.success('התבנית עודכנה');
      } else {
        await whatsappAPI.create({ name: tplDraft.name, body: tplDraft.body });
        toast.success('התבנית נוספה');
      }
      setTplDraft({ id: null, name: '', body: '' });
      reloadTemplates();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const editTpl = (t) => setTplDraft({ id: t.id, name: t.name, body: t.body });

  const removeTpl = async (t) => {
    if (!window.confirm(`למחוק את התבנית "${t.name}"?`)) return;
    try {
      await whatsappAPI.remove(t.id);
      reloadTemplates();
      toast.success('נמחקה');
    } catch (err) { toast.error(errMsg(err)); }
  };

  const toggleTplActive = async (t) => {
    try {
      await whatsappAPI.update(t.id, { is_active: !t.is_active });
      reloadTemplates();
    } catch (err) { toast.error(errMsg(err)); }
  };

  // ---------- מיפוי קורסים ----------
  const saveMapping = async () => {
    if (!mapDraft.wc_product_id || !mapDraft.ld_course_id) {
      return toast.error('יש למלא מזהה מוצר ומזהה קורס');
    }
    try {
      await integrationsAPI.saveCourseMapping(mapDraft);
      toast.success('המיפוי נשמר');
      setMapDraft({ wc_product_id: '', ld_course_id: '', course_label: '' });
      integrationsAPI.listCourseMapping().then((r) => setMappings(r.data));
    } catch (err) { toast.error(errMsg(err)); }
  };

  const removeMapping = async (id) => {
    if (!window.confirm('למחוק את המיפוי?')) return;
    try {
      await integrationsAPI.removeCourseMapping(id);
      integrationsAPI.listCourseMapping().then((r) => setMappings(r.data));
    } catch (err) { toast.error(errMsg(err)); }
  };

  // snippet HTML לטופס באתר
  const formSnippet = status ? buildFormSnippet(status.webhooks.formUrl) : '';

  return (
    <div className="page">
      <div className="page-header">
        <div className="page-title">{isAdmin ? 'הגדרות ואינטגרציות' : 'החשבון שלי'}</div>
      </div>

      {/* שינוי סיסמה - לכל המשתמשים */}
      <div className="card" style={{ maxWidth: 480 }}>
        <div className="card-title">שינוי סיסמה</div>
        <div className="field">
          <label>סיסמה נוכחית</label>
          <input className="input" type="password" value={pw.current}
            onChange={(e) => setPw({ ...pw, current: e.target.value })} />
        </div>
        <div className="form-row">
          <div className="field">
            <label>סיסמה חדשה</label>
            <input className="input" type="password" value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          </div>
          <div className="field">
            <label>אימות סיסמה</label>
            <input className="input" type="password" value={pw.confirm}
              onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
          </div>
        </div>
        <button className="btn btn-primary" onClick={changePassword}>עדכון סיסמה</button>
      </div>

      {isAdmin && status && (
        <>
          {/* כתובות וובהוק */}
          <div className="card">
            <div className="card-title">כתובות Webhook</div>
            <p className="hint" style={{ marginBottom: 10 }}>
              הדביקו את הכתובות הבאות במערכות החיצוניות. הטוקן כלול בכתובת.
            </p>

            <label className="hint"><strong>טופס אלמנטור</strong> (פעולת Webhook):</label>
            <div className="row" style={{ marginBottom: 10 }}>
              <div className="code-box" style={{ flex: 1 }}>{status.webhooks.elementorUrl}</div>
              <button className="btn btn-sm" onClick={() => copy(status.webhooks.elementorUrl)}>העתק</button>
            </div>

            <label className="hint"><strong>WooCommerce</strong> (Webhook על "Order created" + "Order updated"):</label>
            <div className="row" style={{ marginBottom: 10 }}>
              <div className="code-box" style={{ flex: 1 }}>{status.webhooks.woocommerceUrl}</div>
              <button className="btn btn-sm" onClick={() => copy(status.webhooks.woocommerceUrl)}>העתק</button>
            </div>

            <label className="hint">
              <strong>טופס באתר tanya.academy/form/</strong> (POST ישיר מהדפדפן):
            </label>
            <div className="row" style={{ marginBottom: 6 }}>
              <div className="code-box" style={{ flex: 1 }}>{status.webhooks.formUrl}</div>
              <button className="btn btn-sm" onClick={() => copy(status.webhooks.formUrl)}>העתק</button>
            </div>
            <p className="hint" style={{ marginBottom: 8 }}>
              דומיינים מורשים: {status.webhooks.formAllowedOrigins.join(', ') || 'כולם'}
              {' '}— ניתן לשנות במשתנה <code>PUBLIC_FORM_ORIGINS</code> ב-.env של השרת.
            </p>
            <details>
              <summary style={{ cursor: 'pointer', color: 'var(--green)' }}>
                הצג קוד HTML/JS להדבקה בדף הטופס
              </summary>
              <pre className="code-box" style={{
                whiteSpace: 'pre-wrap', marginTop: 8,
                maxHeight: 280, overflowY: 'auto', fontSize: 12, padding: 12,
              }}>{formSnippet}</pre>
              <button className="btn btn-sm" onClick={() => copy(formSnippet)}>העתק קוד</button>
            </details>
          </div>

          {/* WooCommerce */}
          <div className="card">
            <div className="card-title">חיבור WooCommerce</div>
            <p className="hint" style={{ marginBottom: 10 }}>
              סטטוס: {status.woocommerce.enabled
                ? <span className="success-msg">מוגדר ({status.woocommerce.url})</span>
                : <span className="error-msg">לא מוגדר — מלאו WC_URL ומפתחות API בקובץ .env של השרת</span>}
            </p>
            <div className="row">
              <button className="btn btn-dark" onClick={testWC}
                disabled={!status.woocommerce.enabled || busy === 'test'}>
                {busy === 'test' ? 'בודק...' : 'בדיקת חיבור'}
              </button>
              <span className="muted">סנכרון רכישות מ-</span>
              <input className="input" type="number" style={{ width: 70 }} value={syncDays}
                onChange={(e) => setSyncDays(e.target.value)} />
              <span className="muted">ימים אחרונים</span>
              <button className="btn btn-primary" onClick={syncWC}
                disabled={!status.woocommerce.enabled || busy === 'sync'}>
                {busy === 'sync' ? 'מסנכרן...' : 'סנכרן עכשיו'}
              </button>
            </div>
          </div>

          {/* CardCom */}
          <div className="card">
            <div className="card-title">💳 חיבור CardCom (סליקה)</div>
            <p className="hint" style={{ marginBottom: 10 }}>
              סטטוס: {status.cardcom.enabled
                ? (
                  <span className="success-msg">
                    מסוף #{status.cardcom.terminal}
                    {status.cardcom.testMode && <strong style={{ color: 'var(--amber)' }}> · TEST MODE</strong>}
                  </span>
                )
                : <span className="error-msg">
                    לא מוגדר — מלאו CARDCOM_TERMINAL, CARDCOM_API_NAME, CARDCOM_API_PASSWORD ב-.env של השרת
                  </span>}
            </p>
            {status.cardcom.enabled && (
              <p className="hint" style={{ marginBottom: 10 }}>
                מקסימום תשלומים מוצע: {status.cardcom.maxPayments} ·
                {' '}חשבוניות אוטומטיות: {status.cardcom.invoiceEnabled ? '✓ מופעלות' : 'כבויות'}
              </p>
            )}
            <button className="btn btn-dark" onClick={testCardCom}
              disabled={!status.cardcom.enabled || busy === 'cardcom'}>
              {busy === 'cardcom' ? 'בודק...' : 'בדיקת חיבור CardCom'}
            </button>
            <p className="hint" style={{ marginTop: 10, fontSize: 12 }}>
              📌 כתובת ה-webhook שצריך להגדיר אצל CardCom (אם בכלל - לרוב לא נדרש כי
              היא נשלחת בכל עסקה ב-API):
              <code style={{ display: 'block', marginTop: 6, padding: 6,
                background: 'var(--gray-100)', borderRadius: 4 }}>
                {status.webhooks.cardcomUrl}
              </code>
            </p>
          </div>

          {/* LearnDash */}
          <div className="card">
            <div className="card-title">חיבור LearnDash (קורסים)</div>
            <p className="hint" style={{ marginBottom: 10 }}>
              סטטוס: {status.learndash.enabled
                ? <span className="success-msg">מוגדר ({status.learndash.url})</span>
                : <span className="error-msg">לא מוגדר — מלאו WP_URL, WP_APP_USERNAME, WP_APP_PASSWORD ב-.env של השרת</span>}
            </p>
            <p className="hint" style={{ marginBottom: 8 }}>
              💡 <code>WP_APP_PASSWORD</code> נוצר ב-WordPress תחת <em>Users → Profile → Application Passwords</em>.
              למשתמש שיוצרים את הסיסמה צריכה להיות הרשאת <em>administrator</em>.
            </p>
            <button className="btn btn-dark" onClick={testLD}
              disabled={!status.learndash.enabled || busy === 'ld'}>
              {busy === 'ld' ? 'בודק...' : 'בדיקת חיבור LearnDash'}
            </button>
          </div>

          {/* יצירת חשבון אוטומטית בעת רכישה */}
          <div className="card">
            <div className="card-title">יצירת חשבון אוטומטית בעת רכישה</div>
            <label className="checkbox-row">
              <input type="checkbox" checked={autoAccount.enabled}
                onChange={(e) => saveAutoAccount({ enabled: e.target.checked })} />
              כשמתקבל webhook של תשלום מ-WooCommerce — צור משתמש באתר, שייך אותו לקורס המתאים (לפי המיפוי), ושלח לו מייל עם פרטי כניסה
            </label>
            <p className="hint" style={{ marginTop: 6 }}>
              דורש שיהיו מוגדרים: WooCommerce + LearnDash + SMTP, ומיפוי מוצרים → קורסים (למטה).
              הפעולה מתבצעת רק כשסטטוס ההזמנה הוא <em>completed</em> או <em>processing</em>.
            </p>
          </div>

          {/* מיפוי מוצרים → קורסים */}
          <div className="card">
            <div className="card-title">מיפוי מוצרים → קורסי LearnDash</div>
            <p className="hint" style={{ marginBottom: 10 }}>
              כל שורה ממפה מזהה מוצר ב-WooCommerce למזהה קורס ב-LearnDash. את מזהה המוצר רואים בכתובת
              עריכת המוצר ב-WP (<code>post={'{id}'}</code>). את הקורסים אפשר לבחור מהרשימה (אם LearnDash מוגדר).
            </p>
            <div className="form-row" style={{ alignItems: 'end' }}>
              <div className="field">
                <label>מזהה מוצר WooCommerce</label>
                <input className="input" type="number" dir="ltr"
                  value={mapDraft.wc_product_id}
                  onChange={(e) => setMapDraft({ ...mapDraft, wc_product_id: e.target.value })} />
              </div>
              <div className="field">
                <label>קורס LearnDash</label>
                {courses.length > 0 ? (
                  <select className="select" value={mapDraft.ld_course_id}
                    onChange={(e) => {
                      const c = courses.find((x) => String(x.id) === e.target.value);
                      setMapDraft({
                        ...mapDraft,
                        ld_course_id: e.target.value,
                        course_label: c?.title || mapDraft.course_label,
                      });
                    }}>
                    <option value="">— בחר קורס —</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                ) : (
                  <input className="input" type="number" dir="ltr"
                    placeholder="מזהה קורס"
                    value={mapDraft.ld_course_id}
                    onChange={(e) => setMapDraft({ ...mapDraft, ld_course_id: e.target.value })} />
                )}
              </div>
              <div className="field">
                <label>תווית (אופציונלי)</label>
                <input className="input" value={mapDraft.course_label}
                  onChange={(e) => setMapDraft({ ...mapDraft, course_label: e.target.value })} />
              </div>
              <button className="btn btn-primary" onClick={saveMapping} style={{ marginBottom: 16 }}>
                שמור מיפוי
              </button>
            </div>

            {mappings.length > 0 && (
              <div className="table-wrap" style={{ marginTop: 12 }}>
                <table>
                  <thead><tr><th>מוצר #</th><th>קורס #</th><th>תווית</th><th></th></tr></thead>
                  <tbody>
                    {mappings.map((m) => (
                      <tr key={m.id}>
                        <td dir="ltr">{m.wc_product_id}</td>
                        <td dir="ltr">{m.ld_course_id}</td>
                        <td>{m.course_label || '—'}</td>
                        <td>
                          <button className="btn btn-sm btn-danger" onClick={() => removeMapping(m.id)}>מחק</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* תבניות וואטסאפ */}
          <div className="card">
            <div className="card-title">תבניות הודעות וואטסאפ</div>
            <p className="hint" style={{ marginBottom: 10 }}>
              כל טלפן רואה את התבניות הפעילות בכפתור הוואטסאפ בכרטיס הליד.
              ניתן להשתמש בפלייסהולדרים:{' '}
              <code>{'{first_name}'}</code>, <code>{'{name}'}</code>,{' '}
              <code>{'{course}'}</code>, <code>{'{agent_name}'}</code>, <code>{'{phone}'}</code>
            </p>

            <div className="form-row" style={{ alignItems: 'end' }}>
              <div className="field" style={{ flex: 1 }}>
                <label>שם התבנית</label>
                <input className="input" value={tplDraft.name}
                  onChange={(e) => setTplDraft({ ...tplDraft, name: e.target.value })} />
              </div>
              <button className="btn btn-primary" onClick={saveTpl} style={{ marginBottom: 16 }}>
                {tplDraft.id ? 'עדכן' : 'הוסף'}
              </button>
              {tplDraft.id && (
                <button className="btn" onClick={() => setTplDraft({ id: null, name: '', body: '' })}
                  style={{ marginBottom: 16 }}>ביטול</button>
              )}
            </div>
            <div className="field">
              <label>גוף ההודעה</label>
              <textarea className="textarea" rows={4} value={tplDraft.body}
                onChange={(e) => setTplDraft({ ...tplDraft, body: e.target.value })}
                placeholder="שלום {first_name}, אני {agent_name} מהאקדמיה לתניא..." />
            </div>

            {templates.length > 0 && (
              <div className="table-wrap" style={{ marginTop: 12 }}>
                <table>
                  <thead><tr><th>שם</th><th>תצוגה מקדימה</th><th>פעיל</th><th></th></tr></thead>
                  <tbody>
                    {templates.map((t) => (
                      <tr key={t.id}>
                        <td><strong>{t.name}</strong></td>
                        <td style={{ maxWidth: 380 }}>
                          <div style={{
                            whiteSpace: 'pre-wrap', fontSize: 12,
                            color: 'var(--gray-700)',
                            maxHeight: 60, overflow: 'hidden',
                          }}>
                            {t.body}
                          </div>
                        </td>
                        <td>
                          <input type="checkbox" checked={t.is_active}
                            onChange={() => toggleTplActive(t)} />
                        </td>
                        <td>
                          <div className="row">
                            <button className="btn btn-sm" onClick={() => editTpl(t)}>עריכה</button>
                            <button className="btn btn-sm btn-danger" onClick={() => removeTpl(t)}>מחק</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* שליחת מיילים */}
          <div className="card">
            <div className="card-title">שליחת מיילים</div>
            <p className="hint">
              סטטוס: {status.email.enabled
                ? <span className="success-msg">מוגדר</span>
                : <span className="error-msg">לא מוגדר — מלאו פרטי SMTP בקובץ .env</span>}
            </p>
          </div>

          {/* חלוקת לידים */}
          <div className="card">
            <div className="card-title">חלוקת לידים אוטומטית</div>
            <label className="checkbox-row">
              <input type="checkbox" checked={distribution.enabled !== false}
                onChange={(e) => toggleDistribution(e.target.checked)} />
              חלק לידים חדשים שווה בשווה בין הטלפנים הפעילים
            </label>
            <p className="hint" style={{ marginTop: 6 }}>
              כאשר מופעל — כל ליד חדש משויך אוטומטית לטלפן עם הכי מעט לידים שהתקבלו היום.
              <strong> טלפנים מוקפאים מוחרגים אוטומטית</strong> ולא צוברים חוב בזמן ההקפאה.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

/** Snippet HTML/JS להדבקה בדף הטופס באתר tanya.academy/form/. */
function buildFormSnippet(formUrl) {
  return `<!-- טופס הרשמה לאקדמיה לתניא -->
<form id="tanya-lead-form" class="tanya-form" novalidate>
  <input name="name"  placeholder="שם מלא" required>
  <input name="phone" placeholder="טלפון"   type="tel" required>
  <input name="email" placeholder="מייל"    type="email">
  <textarea name="message" placeholder="הודעה (אופציונלי)"></textarea>
  <button type="submit">שליחה</button>
  <div class="tanya-form-status" hidden></div>
</form>

<script>
(function () {
  var form = document.getElementById('tanya-lead-form');
  var statusEl = form.querySelector('.tanya-form-status');

  function utm(name) {
    var m = new URLSearchParams(location.search).get(name);
    return m || '';
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    statusEl.hidden = false;
    statusEl.textContent = 'שולח...';
    var fd = new FormData(form);
    var payload = {
      name:  fd.get('name'),
      phone: fd.get('phone'),
      email: fd.get('email'),
      message: fd.get('message'),
      utm_source:   utm('utm_source'),
      utm_medium:   utm('utm_medium'),
      utm_campaign: utm('utm_campaign'),
      utm_term:     utm('utm_term'),
      utm_content:  utm('utm_content'),
      landing_page: location.href,
    };
    try {
      var res = await fetch('${formUrl}', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      var data = await res.json();
      if (!res.ok) throw new Error(data.error || 'שגיאה');
      statusEl.textContent = data.message || 'תודה! קיבלנו את הפנייה שלך.';
      form.reset();
    } catch (err) {
      statusEl.textContent = 'אופס - ' + (err.message || 'אירעה שגיאה. נסה שוב.');
    }
  });
})();
</script>`;
}
