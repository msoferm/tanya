import { useState, useEffect, useRef } from 'react';
import { toWa } from '../util.js';
import { leadsAPI, remindersAPI, integrationsAPI, whatsappAPI, paymentsAPI, messagesAPI, usersAPI, errMsg } from '../api';
import { useToast } from './Toast.jsx';
import { useAuth } from '../auth.jsx';
import PaymentModal from './PaymentModal.jsx';

/** מחליף פלייסהולדרים בתבנית וואטסאפ בערכים אמיתיים מהליד והטלפן המחובר. */
function fillTemplate(body, lead, agent) {
  const firstName = String(lead.name || '').trim().split(/\s+/)[0] || '';
  return body
    .replace(/\{first_name\}/g, firstName)
    .replace(/\{name\}/g, lead.name || '')
    .replace(/\{phone\}/g, lead.phone || '')
    .replace(/\{course\}/g, lead.course_name || 'הקורס שלנו')
    .replace(/\{agent_name\}/g, agent?.name || '');
}

const EMPTY = {
  name: '', phone: '', email: '', status_id: '', assigned_to: '',
  source: '', notes: '', course_name: '',
  form_name: '', interest: '',
  attended_open_day: false, attended_webinar: false, webinar_minutes: '',
  // שדות נוספים מהמערכת הישנה
  first_name: '', last_name: '', student_name: '', gender: '',
  cycle: '', customer_status: '',
  payment_notes: '', amount_paid: '', payment_period: '',
  invoice_amount: '', next_billing_date: '',
  is_frontal: false, is_zoom: false, is_monthly: false,
  next_action: '', group_assignment: '', active_group_assignment: '',
  // UTM - מקור תנועה
  utm_source: '', utm_medium: '', utm_campaign: '',
  utm_term: '', utm_content: '', landing_page: '',
};

/** מודאל יצירה/עריכה של ליד - כולל תזכורות ויומן פעילות.
 *  mode='customer' = פותח כלקוח (בוחר אוטומטית סטטוס "סגר/רכש", מציג קורס/חשבון). */
export default function LeadModal({ leadId, isNew, statuses, agents, onClose, onSaved, mode }) {
  const toast = useToast();
  const { user } = useAuth();
  const canAssign = user.role !== 'telephonist';
  const isCustomerMode = mode === 'customer';
  const wonStatus = statuses.find((s) => s.is_won);

  const [tab, setTab] = useState('details');
  const [form, setForm] = useState(EMPTY);
  const [detail, setDetail] = useState(null); // נתוני ליד מלאים (היסטוריה, תזכורות)
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [remindAt, setRemindAt] = useState('');
  const [remindNote, setRemindNote] = useState('');
  const [waTemplates, setWaTemplates] = useState([]);
  const [waMenuOpen, setWaMenuOpen] = useState(false);
  const waMenuRef = useRef(null);

  // סגירת תפריט תבניות וואטסאפ בלחיצה מחוץ
  useEffect(() => {
    if (!waMenuOpen) return;
    const onClickOutside = (e) => {
      if (waMenuRef.current && !waMenuRef.current.contains(e.target)) {
        setWaMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [waMenuOpen]);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [transactions, setTransactions] = useState([]);
  const [ldCourses, setLdCourses] = useState([]);
  const [selectedLdCourse, setSelectedLdCourse] = useState('');
  // הודעות פנימיות הקשורות לליד
  const [leadMessages, setLeadMessages] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [msgDraft, setMsgDraft] = useState({ to_user_id: '', body: '' });

  useEffect(() => {
    if (isNew) {
      // ביצירת לקוח חדש - בוחרים אוטומטית את סטטוס "סגר/רכש" (is_won=TRUE).
      // הצד השרת מסיק מ-status_id ש-is_customer=TRUE ויקבע purchased_at=NOW().
      const defaultStatus = isCustomerMode
        ? (wonStatus?.id || statuses[0]?.id || '')
        : (statuses[0]?.id || '');
      setForm({ ...EMPTY, status_id: defaultStatus });
      return;
    }
    leadsAPI.get(leadId).then((res) => {
      const l = res.data;
      setDetail(l);
      setForm({
        name: l.name || '', phone: l.phone || '', email: l.email || '',
        status_id: l.status_id || '', assigned_to: l.assigned_to || '',
        source: l.source || '', notes: l.notes || '', course_name: l.course_name || '',
        form_name: l.form_name || '', interest: l.interest || '',
        attended_open_day: l.attended_open_day, attended_webinar: l.attended_webinar,
        webinar_minutes: l.webinar_minutes || '',
        first_name: l.first_name || '', last_name: l.last_name || '',
        student_name: l.student_name || '', gender: l.gender || '',
        cycle: l.cycle || '', customer_status: l.customer_status || '',
        payment_notes: l.payment_notes || '',
        amount_paid: l.amount_paid || '',
        payment_period: l.payment_period || '',
        invoice_amount: l.invoice_amount || '',
        next_billing_date: l.next_billing_date ? String(l.next_billing_date).slice(0, 10) : '',
        is_frontal: !!l.is_frontal, is_zoom: !!l.is_zoom, is_monthly: !!l.is_monthly,
        next_action: l.next_action || '',
        group_assignment: l.group_assignment || '',
        active_group_assignment: l.active_group_assignment || '',
        utm_source: l.utm_source || '', utm_medium: l.utm_medium || '',
        utm_campaign: l.utm_campaign || '', utm_term: l.utm_term || '',
        utm_content: l.utm_content || '', landing_page: l.landing_page || '',
      });
    }).catch((err) => setError(errMsg(err)));
  }, [leadId, isNew]);

  // טעינת תבניות וואטסאפ + קורסי LearnDash פעם אחת
  useEffect(() => {
    whatsappAPI.list().then((r) => setWaTemplates(r.data)).catch(() => {});
    integrationsAPI.ldCourses().then((r) => setLdCourses(r.data)).catch(() => {});
  }, []);

  // טעינת היסטוריית עסקאות סליקה של הליד
  const loadTransactions = () => {
    if (!leadId) return;
    paymentsAPI.list({ lead_id: leadId }).then((r) => setTransactions(r.data)).catch(() => {});
  };
  useEffect(() => { loadTransactions(); }, [leadId]);

  // טעינת הודעות פנימיות הקשורות לליד + רשימת משתמשים לבחירת נמען
  const loadLeadMessages = () => {
    if (!leadId) return;
    messagesAPI.forLead(leadId).then((r) => setLeadMessages(r.data)).catch(() => {});
  };
  useEffect(() => { loadLeadMessages(); }, [leadId]);
  useEffect(() => {
    // טוענים פעם אחת רשימת משתמשים (בלי אותי) לדרופ-דאון של נמען
    usersAPI.list().then((r) => {
      setAllUsers(r.data.filter((u) => u.id !== user.id && u.is_active));
    }).catch(() => {
      usersAPI.list({ role: 'telephonist' }).then((r) => {
        setAllUsers(r.data.filter((u) => u.id !== user.id && u.is_active));
      }).catch(() => {});
    });
  }, [user.id]);

  const sendLeadMessage = async () => {
    if (!msgDraft.to_user_id || !msgDraft.body.trim() || !leadId) return;
    try {
      await messagesAPI.send({
        to_user_id: parseInt(msgDraft.to_user_id, 10),
        body: msgDraft.body.trim(),
        lead_id: leadId,
      });
      toast.success('ההודעה נשלחה');
      setMsgDraft({ to_user_id: '', body: '' });
      loadLeadMessages();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const [errorDetail, setErrorDetail] = useState(null); // { existingLeadId, existingLeadName, assignedToName }

  const save = async () => {
    setBusy(true);
    setError('');
    setErrorDetail(null);
    try {
      const payload = { ...form };
      if (!canAssign) delete payload.assigned_to;
      if (payload.assigned_to === '') payload.assigned_to = null;
      if (isNew) {
        await leadsAPI.create(payload);
        toast.success('הליד נוצר');
      } else {
        await leadsAPI.update(leadId, payload);
        toast.success('הליד עודכן');
      }
      onSaved();
    } catch (err) {
      setError(errMsg(err));
      // אם השגיאה היא כפילות - שומרים את פרטי הליד הקיים לתצוגה מורחבת
      const d = err?.response?.data;
      if (d?.existingLeadId) {
        setErrorDetail({
          existingLeadId: d.existingLeadId,
          existingLeadName: d.existingLeadName,
          assignedToName: d.assignedToName,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const addReminder = async () => {
    if (!remindAt) return;
    try {
      await remindersAPI.create({ lead_id: leadId, remind_at: remindAt, note: remindNote });
      toast.success('התזכורת נוספה');
      setRemindAt('');
      setRemindNote('');
      const res = await leadsAPI.get(leadId);
      setDetail(res.data);
    } catch (err) {
      toast.error(errMsg(err));
    }
  };

  /** פתיחת סליקה. אם ליד חדש - שומר קודם אז פותח. */
  const openPayment = async () => {
    if (!form.phone && !form.email) return;
    if (isNew || !detail) {
      // שמירה ראשונה לקבלת ID
      setBusy(true);
      setError('');
      try {
        const payload = { ...form };
        if (!canAssign) delete payload.assigned_to;
        if (payload.assigned_to === '') payload.assigned_to = null;
        const res = isNew
          ? await leadsAPI.create(payload)
          : await leadsAPI.update(leadId, payload);
        const saved = res.data;
        // מטעין את הליד החדש כ-detail ופותח את הסליקה
        const full = await leadsAPI.get(saved.id);
        setDetail(full.data);
        // קריאת onSaved כדי שגם הרשימה מאחור תתעדכן
        if (isNew) onSaved && onSaved(saved);
        setPaymentOpen(true);
      } catch (err) {
        setError(errMsg(err));
      } finally {
        setBusy(false);
      }
    } else {
      setPaymentOpen(true);
    }
  };

  const createAccount = async () => {
    const courseLabel = selectedLdCourse
      ? ldCourses.find((c) => String(c.id) === String(selectedLdCourse))?.title
      : null;
    const confirmMsg = courseLabel
      ? `ליצור עבור ${detail?.name || 'הלקוח'} חשבון באתר ולשייך לקורס "${courseLabel}"?`
      : 'ליצור חשבון באתר ללא שיוך לקורס?';
    if (!window.confirm(confirmMsg)) return;
    setBusy(true);
    try {
      const r = await integrationsAPI.createAccount(leadId, {
        courseName: form.course_name || courseLabel,
        ldCourseId: selectedLdCourse || null,
      });
      toast.success(
        `החשבון ${r.data.alreadyExisted ? 'כבר קיים' : 'נוצר'}` +
        (r.data.enrolled ? ` · שויך ${r.data.enrolled}` : '') +
        (r.data.emailSent ? ' · מייל נשלח' : ' · המייל לא נשלח (בדקו הגדרות SMTP)')
      );
      // ריענון פרטי הליד כדי להציג wc_customer_id חדש
      leadsAPI.get(leadId).then((res) => setDetail(res.data));
    } catch (err) {
      toast.error(errMsg(err) + (err.response?.data?.details ? ` · ${err.response.data.details}` : ''));
    } finally {
      setBusy(false);
    }
  };

  // מספר וואטסאפ - מהליד השמור, ואם אין (ליד חדש/לא נטען) מחושב מהטלפון בטופס.
  // כך כפתור ההתכתבות עובד תמיד כשיש טלפון, ולא נשאר אפור.
  const waNumber = detail?.whatsapp || toWa(form.phone);
  const waLink = waNumber ? `https://wa.me/${waNumber}` : null;

  /** פותח את WhatsApp Web עם תבנית מוכנה (מחליף פלייסהולדרים אוטומטית) */
  const sendWaTemplate = (template) => {
    if (!waNumber) return;
    const text = fillTemplate(template.body, detail || form, user);
    window.open(
      `https://wa.me/${waNumber}?text=${encodeURIComponent(text)}`,
      '_blank'
    );
    setWaMenuOpen(false);
  };

  const showCourse = isCustomerMode || detail?.is_customer || user.role === 'super_admin';
  const TABS = [
    { key: 'details', label: 'פרטים' },
    { key: 'traffic', label: 'מקור ודף נחיתה' },
    ...(showCourse ? [{ key: 'course', label: 'קורס וחשבון' }] : []),
    { key: 'payment', label: 'סליקה' },
    ...(!isNew ? [{ key: 'activity', label: 'הודעות ותזכורות' }] : []),
  ];
  // אם הלשונית הפעילה כבר לא זמינה (למשל ליד חדש) - חוזרים לפרטים
  const activeTab = TABS.some((t) => t.key === tab) ? tab : 'details';

  return (
    <>
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <h3>
            {isNew
              ? (isCustomerMode ? '💎 לקוח חדש' : 'ליד חדש')
              : (detail?.is_customer
                  ? `💎 עריכת לקוח: ${detail?.name || ''}`
                  : `עריכת ליד: ${detail?.name || ''}`)}
          </h3>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="tab-bar sticky">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`tab-btn ${activeTab === t.key ? 'active' : ''}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="modal-body">
          {error && (
            <div style={{
              background: '#fef2f2',
              border: '1px solid #fecaca',
              color: '#991b1b',
              padding: 12,
              borderRadius: 8,
              marginBottom: 12,
            }}>
              <div style={{ fontWeight: 600 }}>{error}</div>
              {errorDetail && (
                <div style={{ marginTop: 8, fontSize: 13 }}>
                  {errorDetail.existingLeadName && (
                    <div>שם הליד הקיים: <strong>{errorDetail.existingLeadName}</strong></div>
                  )}
                  {errorDetail.assignedToName ? (
                    <div>בטיפול: <strong>{errorDetail.assignedToName}</strong></div>
                  ) : (
                    <div className="hint">הליד לא משויך לאף טלפן</div>
                  )}
                  {(user.role !== 'telephonist' ||
                    errorDetail.assignedToName === user.name) && (
                    <button className="btn btn-sm" style={{ marginTop: 8 }}
                      onClick={() => {
                        onClose();
                        setTimeout(() => {
                          window.location.href = `/leads?q=${encodeURIComponent(form.phone || form.email || '')}`;
                        }, 50);
                      }}>
                      🔍 חפש את הליד הקיים
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'details' && (
          <>
          <div className="form-row">
            <div className="field">
              <label>שם</label>
              <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} />
            </div>
            <div className="field">
              <label>טלפון</label>
              <input className="input" value={form.phone} onChange={(e) => set('phone', e.target.value)} dir="ltr" />
            </div>
          </div>

          <div className="form-row">
            <div className="field">
              <label>מייל</label>
              <input className="input" value={form.email} onChange={(e) => set('email', e.target.value)} dir="ltr" />
            </div>
            <div className="field">
              <label>סטטוס</label>
              <select className="select" value={form.status_id} onChange={(e) => set('status_id', e.target.value)}>
                <option value="">— ללא —</option>
                {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          </div>

          <div className="form-row">
            {canAssign && (
              <div className="field">
                <label>טלפן מטפל</label>
                <select className="select" value={form.assigned_to} onChange={(e) => set('assigned_to', e.target.value)}>
                  <option value="">— לא משויך —</option>
                  {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            )}
            <div className="field">
              <label>מקור הליד</label>
              <input className="input" value={form.source} onChange={(e) => set('source', e.target.value)} />
            </div>
          </div>

          <div className="field">
            <label>מעוניין להירשם ל / סיבת ההרשמה</label>
            <input className="input" value={form.interest}
              onChange={(e) => set('interest', e.target.value)}
              placeholder="נמשך אוטומטית מהשדה 'אני רוצה להירשם ל...' בטופס" />
          </div>

          <div className="field">
            <label>הערות חופשיות</label>
            <textarea className="textarea" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </div>

          <div className="row" style={{ gap: 20 }}>
            <label className="checkbox-row">
              <input type="checkbox" checked={form.attended_open_day}
                onChange={(e) => set('attended_open_day', e.target.checked)} />
              היה ביום פתוח
            </label>
            <label className="checkbox-row">
              <input type="checkbox" checked={form.attended_webinar}
                onChange={(e) => set('attended_webinar', e.target.checked)} />
              היה בוובינר
            </label>
            {form.attended_webinar && (
              <div className="field" style={{ marginBottom: 0 }}>
                <input className="input" style={{ width: 130 }} type="number" min="0"
                  placeholder="דקות בוובינר" value={form.webinar_minutes}
                  onChange={(e) => set('webinar_minutes', e.target.value)} />
              </div>
            )}
          </div>

          {/* קטע פרטים מורחבים - מתקפל. מציג את כל השדות מהמערכת הישנה.
              פתוח כברירת מחדל ללקוחות (כדי שיראו פרטי תשלום) ובמצב יצירת לקוח. */}
          <div className="divider" />
          <details open={isCustomerMode || detail?.is_customer}>
            <summary style={{ cursor: 'pointer', color: 'var(--green)', fontWeight: 600, padding: '6px 0' }}>
              ▸ פרטים מורחבים (שם פרטי/משפחה, תשלום, פורמט קורס, קבוצות)
            </summary>

            <div style={{ marginTop: 12 }}>
              <div className="card-title" style={{ fontSize: 13 }}>פרטים אישיים</div>
              <div className="form-row">
                <div className="field">
                  <label>שם פרטי</label>
                  <input className="input" value={form.first_name}
                    onChange={(e) => set('first_name', e.target.value)} />
                </div>
                <div className="field">
                  <label>שם משפחה</label>
                  <input className="input" value={form.last_name}
                    onChange={(e) => set('last_name', e.target.value)} />
                </div>
                <div className="field">
                  <label>מין</label>
                  <select className="select" value={form.gender}
                    onChange={(e) => set('gender', e.target.value)}>
                    <option value="">—</option>
                    <option value="זכר">זכר</option>
                    <option value="נקבה">נקבה</option>
                  </select>
                </div>
              </div>
              <div className="form-row">
                <div className="field">
                  <label>תלמיד (אם שונה משם הליד)</label>
                  <input className="input" value={form.student_name}
                    onChange={(e) => set('student_name', e.target.value)} />
                </div>
                <div className="field">
                  <label>מחזור</label>
                  <input className="input" value={form.cycle}
                    onChange={(e) => set('cycle', e.target.value)}
                    placeholder="לדוגמה: שביעי" />
                </div>
                <div className="field">
                  <label>סטטוס לקוח</label>
                  <input className="input" value={form.customer_status}
                    onChange={(e) => set('customer_status', e.target.value)}
                    placeholder="פעיל / בוגר / לא פעיל" />
                </div>
              </div>

              <div className="card-title" style={{ fontSize: 13, marginTop: 12 }}>פורמט הקורס</div>
              <div className="row" style={{ gap: 20, flexWrap: 'wrap' }}>
                <label className="checkbox-row">
                  <input type="checkbox" checked={form.is_frontal}
                    onChange={(e) => set('is_frontal', e.target.checked)} />
                  פרונטלי
                </label>
                <label className="checkbox-row">
                  <input type="checkbox" checked={form.is_zoom}
                    onChange={(e) => set('is_zoom', e.target.checked)} />
                  זום
                </label>
                <label className="checkbox-row">
                  <input type="checkbox" checked={form.is_monthly}
                    onChange={(e) => set('is_monthly', e.target.checked)} />
                  חודשי
                </label>
              </div>

              <div className="card-title" style={{ fontSize: 13, marginTop: 12 }}>תשלום מתקדם</div>
              <div className="form-row">
                <div className="field">
                  <label>כמה שילם (₪)</label>
                  <input className="input" type="number" dir="ltr" step="0.01"
                    value={form.amount_paid}
                    onChange={(e) => set('amount_paid', e.target.value)} />
                </div>
                <div className="field">
                  <label>סכום לחשבונית (₪)</label>
                  <input className="input" type="number" dir="ltr" step="0.01"
                    value={form.invoice_amount}
                    onChange={(e) => set('invoice_amount', e.target.value)} />
                </div>
                <div className="field">
                  <label>תקופת התשלום</label>
                  <input className="input" value={form.payment_period}
                    onChange={(e) => set('payment_period', e.target.value)}
                    placeholder="חודשי / שנתי / חד פעמי" />
                </div>
                <div className="field">
                  <label>תאריך חיוב הבא</label>
                  <input className="input" type="date" dir="ltr"
                    value={form.next_billing_date}
                    onChange={(e) => set('next_billing_date', e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label>הערות תשלום</label>
                <textarea className="textarea" rows={2} value={form.payment_notes}
                  onChange={(e) => set('payment_notes', e.target.value)} />
              </div>

              <div className="card-title" style={{ fontSize: 13, marginTop: 12 }}>ניהול וקבוצות</div>
              <div className="field">
                <label>הפעולה הבאה</label>
                <input className="input" value={form.next_action}
                  onChange={(e) => set('next_action', e.target.value)}
                  placeholder="לדוגמה: לחזור ב-15.6, לשלוח חומר" />
              </div>
              <div className="form-row">
                <div className="field">
                  <label>שיוך לקבוצות</label>
                  <input className="input" value={form.group_assignment}
                    onChange={(e) => set('group_assignment', e.target.value)} />
                </div>
                <div className="field">
                  <label>שיוך לקבוצות פעילות</label>
                  <input className="input" value={form.active_group_assignment}
                    onChange={(e) => set('active_group_assignment', e.target.value)} />
                </div>
              </div>
            </div>
          </details>
          </>
          )}

          {/* לשונית קורס וחשבון - מוצגת רק כשרלוונטי (מצב לקוח / לקוח / משתמש על) */}
          {activeTab === 'course' && showCourse && (
            <>
              <div className="card-title">
                {isCustomerMode || detail?.is_customer ? '💎 ' : ''}
                קורס וחשבון באתר
              </div>

              <div className="field">
                <label>שם הקורס (לתצוגה בכרטיס הלקוח)</label>
                <input className="input" value={form.course_name}
                  onChange={(e) => set('course_name', e.target.value)}
                  placeholder="לדוגמה: יסודות התניא" />
              </div>

              {/* פתיחת חשבון / שיוך קורס - לכל לקוח, גם אם שילם במזומן */}
              {!isNew && detail?.is_customer && (
                <div className="card" style={{
                  borderInlineStart: '4px solid #0ea5e9',
                  marginTop: 8,
                  background: '#f0f9ff',
                }}>
                  <div style={{ fontWeight: 600, marginBottom: 6 }}>
                    🎓 {detail.wc_customer_id ? 'שיוך לקורס באתר' : 'פתיחת חשבון באתר + שיוך לקורס'}
                  </div>
                  <p className="hint" style={{ marginBottom: 10 }}>
                    {detail.wc_customer_id
                      ? <>החשבון של הלקוח באתר כבר קיים (#{detail.wc_customer_id}). תוכל לשייך לקורסים נוספים בכל עת.</>
                      : (detail.email
                        ? <>פרטי כניסה ישלחו ל-<code dir="ltr">{detail.email}</code></>
                        : <span className="error-msg">⚠️ אין מייל ללקוח - לא ניתן לפתוח חשבון</span>)}
                  </p>
                  {ldCourses.length > 0 ? (
                    <div className="field">
                      <label>בחר קורס לשיוך</label>
                      <select className="select" value={selectedLdCourse}
                        onChange={(e) => setSelectedLdCourse(e.target.value)}>
                        <option value="">— ללא שיוך לקורס (רק יצירת משתמש) —</option>
                        {ldCourses.map((c) => (
                          <option key={c.id} value={c.id}
                            dangerouslySetInnerHTML={{ __html: c.title }} />
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="hint" style={{ marginBottom: 10, fontSize: 12 }}>
                      ℹ️ אין קורסים זמינים מ-LearnDash (אולי החיבור לא מוגדר).
                    </div>
                  )}
                  <button className="btn btn-primary" onClick={createAccount}
                    disabled={busy || !detail.email}>
                    {busy ? 'מעבד...'
                      : (detail.wc_customer_id
                          ? '🎓 שייך לקורס'
                          : '🎓 צור חשבון ושלח פרטים')}
                  </button>
                </div>
              )}

              {detail?.is_customer && (
                <div className="hint" style={{ marginTop: 6 }}>
                  ✅ סומן כלקוח{detail.purchased_at
                    ? ` בתאריך ${new Date(detail.purchased_at).toLocaleDateString('he-IL')}` : ''}
                  {detail.wc_order_id ? ` · הזמנה #${detail.wc_order_id}` : ''}
                  {detail.wc_customer_id && (
                    <span className="success-msg" style={{ marginInlineStart: 8 }}>
                      ✓ חשבון באתר #{detail.wc_customer_id}
                    </span>
                  )}
                </div>
              )}
              {isNew && isCustomerMode && (
                <div className="hint" style={{ marginTop: 6 }}>
                  💡 לקוח חדש יקבל אוטומטית סטטוס "סגר/רכש" ויסומן כלקוח עם תאריך רכישה היום.
                </div>
              )}
            </>
          )}

          {activeTab === 'traffic' && (
          <>
          <div className="card-title" style={{ fontSize: 13 }}>📊 מקור תנועה ודף נחיתה</div>

          {/* שם הטופס שממנו הגיע הליד - נמשך אוטומטית מהאלמנטור */}
          <div className="field">
            <label>שם הטופס (נמשך מהאלמנטור)</label>
            <input className="input" value={form.form_name}
              onChange={(e) => set('form_name', e.target.value)}
              placeholder="לדוגמה: טופס הרשמה תניא מאמנים" />
          </div>

          {/* דף הנחיתה - בולט עם קישור לחיץ אם קיים */}
          <div className="field">
            <label>📍 דף נחיתה — מאיזה דף הליד הגיע</label>
            {form.landing_page ? (
              <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                <input className="input" dir="ltr" value={form.landing_page}
                  onChange={(e) => set('landing_page', e.target.value)}
                  style={{ flex: 1 }} />
                <a href={form.landing_page} target="_blank" rel="noreferrer"
                  className="btn btn-sm btn-dark" title="פתח בדף חדש">↗</a>
              </div>
            ) : (
              <input className="input" dir="ltr" value={form.landing_page}
                placeholder="https://tanya.academy/contact/?utm_source=..."
                onChange={(e) => set('landing_page', e.target.value)} />
            )}
          </div>

          <div className="form-row">
            <div className="field">
              <label>מקור תנועה (utm_source)</label>
              <input className="input" dir="ltr" value={form.utm_source}
                placeholder="facebook, google, instagram..."
                onChange={(e) => set('utm_source', e.target.value)} />
            </div>
            <div className="field">
              <label>אמצעי הגעה (utm_medium)</label>
              <input className="input" dir="ltr" value={form.utm_medium}
                placeholder="cpc, organic, email..."
                onChange={(e) => set('utm_medium', e.target.value)} />
            </div>
            <div className="field">
              <label>קמפיין (utm_campaign)</label>
              <input className="input" dir="ltr" value={form.utm_campaign}
                placeholder="tanya-summer..."
                onChange={(e) => set('utm_campaign', e.target.value)} />
            </div>
          </div>
          <div className="form-row">
            <div className="field">
              <label>utm_term</label>
              <input className="input" dir="ltr" value={form.utm_term}
                onChange={(e) => set('utm_term', e.target.value)} />
            </div>
            <div className="field">
              <label>utm_content</label>
              <input className="input" dir="ltr" value={form.utm_content}
                onChange={(e) => set('utm_content', e.target.value)} />
            </div>
          </div>

          </>
          )}

          {activeTab === 'payment' && (
          <>
          {/* קטע סליקה - גלוי תמיד כשיש פרטי קשר. בליד חדש - שומר אוטומטית קודם */}
          <div className="card-title">💳 סליקה ועסקאות</div>
          <div className="row" style={{ alignItems: 'center' }}>
            <button className="btn btn-primary" onClick={openPayment}
              disabled={!form.phone && !form.email}>
              💳 צור קישור תשלום
            </button>
            {(!form.phone && !form.email) && (
              <span className="hint">דרוש טלפון או מייל לסליקה</span>
            )}
            {isNew && (form.phone || form.email) && (
              <span className="hint">✨ הליד יישמר אוטומטית לפני הסליקה</span>
            )}
          </div>
          {!isNew && detail && transactions.length > 0 && (
                <ul style={{ listStyle: 'none', marginTop: 10 }}>
                  {transactions.map((t) => (
                    <li key={t.id} className="hint" style={{ marginBottom: 4 }}>
                      {t.status === 'success' ? '✅' : t.status === 'failed' ? '❌'
                       : t.status === 'pending' ? '⏳' : '◯'}
                      {' '}
                      ₪{t.amount}
                      {t.num_payments > 1 ? ` ב-${t.num_payments} תשלומים` : ''}
                      {' · '}
                      {new Date(t.created_at).toLocaleDateString('he-IL')}
                      {t.approval_number && ` · אישור ${t.approval_number}`}
                      {t.invoice_url && (
                        <> · <a href={t.invoice_url} target="_blank" rel="noreferrer">חשבונית</a></>
                      )}
                      {t.error_message && ` · ${t.error_message}`}
                    </li>
                  ))}
                </ul>
          )}
          </>
          )}

          {activeTab === 'activity' && !isNew && detail && (
            <>
              <div className="card-title">💌 הודעות פנימיות על הליד</div>
              <p className="hint" style={{ marginBottom: 8, fontSize: 12 }}>
                שלח הודעה לעמית על הליד הזה. ההודעה תופיע גם בעמוד "הודעות" שלו וביומן הליד.
              </p>
              {leadMessages.length > 0 && (
                <div style={{
                  maxHeight: 180, overflowY: 'auto',
                  background: '#fafafa', padding: 8, borderRadius: 6, marginBottom: 8,
                }}>
                  {leadMessages.map((m) => {
                    const isMe = m.from_user_id === user.id;
                    return (
                      <div key={m.id} style={{
                        display: 'flex',
                        justifyContent: isMe ? 'flex-start' : 'flex-end',
                        marginBottom: 6,
                      }}>
                        <div style={{
                          maxWidth: '80%',
                          background: isMe ? 'var(--green)' : '#fff',
                          color: isMe ? '#fff' : 'inherit',
                          padding: '6px 10px',
                          borderRadius: 8,
                          fontSize: 13,
                        }}>
                          <div style={{ fontSize: 11, opacity: 0.85, marginBottom: 2 }}>
                            {isMe ? `אתה → ${m.to_name?.trim() || '?'}` : `${m.from_name?.trim() || '?'} → אתה`}
                            {' · '}
                            {new Date(m.created_at).toLocaleString('he-IL', {
                              day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
                            })}
                          </div>
                          <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="form-row" style={{ alignItems: 'end' }}>
                <div className="field">
                  <label>נמען</label>
                  <select className="select" value={msgDraft.to_user_id}
                    onChange={(e) => setMsgDraft({ ...msgDraft, to_user_id: e.target.value })}>
                    <option value="">— בחר —</option>
                    {allUsers.map((u) => (
                      <option key={u.id} value={u.id}>{u.name?.trim() || '?'}</option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ flex: 2 }}>
                  <label>הודעה</label>
                  <input className="input" value={msgDraft.body}
                    placeholder="לדוגמה: הליד הזה ביקש שיחזרו אליו אחרי 18:00"
                    onChange={(e) => setMsgDraft({ ...msgDraft, body: e.target.value })} />
                </div>
                <button className="btn btn-dark" onClick={sendLeadMessage}
                  disabled={!msgDraft.to_user_id || !msgDraft.body.trim()}
                  style={{ marginBottom: 16 }}>
                  💬 שלח
                </button>
              </div>

              <div className="divider" />
              <div className="card-title">קביעת תזכורת</div>
              <div className="row">
                <input className="input" type="datetime-local" style={{ width: 210 }}
                  value={remindAt} onChange={(e) => setRemindAt(e.target.value)} />
                <input className="input" placeholder="הערה לתזכורת" style={{ flex: 1 }}
                  value={remindNote} onChange={(e) => setRemindNote(e.target.value)} />
                <button className="btn btn-dark" onClick={addReminder}>הוסף</button>
              </div>
              {detail.reminders?.length > 0 && (
                <ul style={{ listStyle: 'none', marginTop: 10 }}>
                  {detail.reminders.map((r) => (
                    <li key={r.id} className="hint">
                      ⏰ {new Date(r.remind_at).toLocaleString('he-IL')} {r.note && `– ${r.note}`}
                      {r.is_done && ' ✓'}
                    </li>
                  ))}
                </ul>
              )}

              {detail.history?.length > 0 && (
                <>
                  <div className="divider" />
                  <div className="card-title">יומן פעילות</div>
                  <ul style={{ listStyle: 'none', maxHeight: 140, overflowY: 'auto' }}>
                    {detail.history.map((h) => (
                      <li key={h.id} className="hint">
                        {new Date(h.created_at).toLocaleString('he-IL')} – {h.details}
                        {h.user_name && ` (${h.user_name})`}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? 'שומר...' : 'שמירה'}
          </button>
          <button className="btn" onClick={onClose}>ביטול</button>
          {waLink && (
            <div ref={waMenuRef} style={{ marginInlineStart: 'auto', position: 'relative' }}>
              <div className="row" style={{ gap: 0 }}>
                <a className="btn btn-wa" href={waLink} target="_blank" rel="noreferrer"
                  style={{ borderTopLeftRadius: 0, borderBottomLeftRadius: 0 }}>
                  💬 וואטסאפ
                </a>
                {detail && waTemplates.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-wa"
                    onClick={() => setWaMenuOpen((o) => !o)}
                    title="הודעות מוכנות מראש"
                    style={{
                      borderTopRightRadius: 0,
                      borderBottomRightRadius: 0,
                      borderInlineEnd: '1px solid rgba(255,255,255,0.25)',
                      padding: '0 10px',
                    }}
                  >
                    ▾
                  </button>
                )}
              </div>
              {waMenuOpen && detail && waTemplates.length > 0 && (
                <div
                  className="card"
                  style={{
                    position: 'absolute',
                    bottom: '110%',
                    insetInlineStart: 0,
                    minWidth: 280,
                    maxWidth: 360,
                    maxHeight: 320,
                    overflowY: 'auto',
                    padding: 6,
                    zIndex: 1000,
                    boxShadow: '0 6px 24px rgba(0,0,0,0.18)',
                  }}
                >
                  <div className="hint" style={{ padding: '6px 8px', fontWeight: 600 }}>
                    בחר הודעה לשליחה ל-{detail.name || 'לקוח'}:
                  </div>
                  {waTemplates.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => sendWaTemplate(t)}
                      style={{
                        display: 'block',
                        width: '100%',
                        textAlign: 'inherit',
                        padding: '8px 10px',
                        background: 'transparent',
                        border: 'none',
                        borderRadius: 6,
                        cursor: 'pointer',
                        marginBottom: 2,
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = '#f3f4f6')}
                      onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                    >
                      <div style={{ fontWeight: 600, marginBottom: 2 }}>{t.name}</div>
                      <div className="hint" style={{
                        whiteSpace: 'pre-wrap',
                        fontSize: 12,
                        maxHeight: 60,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}>
                        {fillTemplate(t.body, detail, user).slice(0, 140)}
                        {t.body.length > 140 && '…'}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
    {paymentOpen && detail && (
      <PaymentModal
        lead={detail}
        onClose={() => { setPaymentOpen(false); loadTransactions(); }}
        onSuccess={() => { loadTransactions(); leadsAPI.get(leadId).then((r) => setDetail(r.data)); }}
      />
    )}
    </>
  );
}
