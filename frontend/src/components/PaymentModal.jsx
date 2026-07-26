import { useState, useEffect } from 'react';
import { paymentsAPI, integrationsAPI, whatsappAPI, errMsg } from '../api';
import { useToast } from './Toast.jsx';
import { useAuth } from '../auth.jsx';

/**
 * מודאל סליקה - יוצר עסקה ב-CardCom ומציג iFrame + קישור לשליחה.
 * שלב 1: טופס סכום + תשלומים + קורס
 * שלב 2: iFrame של CardCom + אפשרות שליחת קישור ללקוח בוואטסאפ
 */
export default function PaymentModal({ lead, onClose, onSuccess }) {
  const toast = useToast();
  const { user } = useAuth();

  const [form, setForm] = useState({
    amount: '', num_payments: 1, description: '',
    ld_course_id: '', create_invoice: true,
  });
  const [courses, setCourses] = useState([]);
  const [busy, setBusy] = useState(false);
  const [transaction, setTransaction] = useState(null); // אחרי יצירה
  const [waTemplate, setWaTemplate] = useState('');
  // מצב מסך אחרי סליקה: 'iframe' (לפני) | 'success' | 'failed'
  const [resultView, setResultView] = useState(null);
  // בחירת קורס ידנית אחרי הסליקה
  const [enrollCourseId, setEnrollCourseId] = useState('');
  const [accountCreated, setAccountCreated] = useState(null);

  // טעינת רשימת קורסי LearnDash (אופציונלי - לשיוך אוטומטי)
  useEffect(() => {
    integrationsAPI.ldCourses().then((r) => setCourses(r.data)).catch(() => {});
    whatsappAPI.list().then((r) => {
      const matched = r.data.find((t) => /תשלום|קישור|סליקה/.test(t.name));
      if (matched) setWaTemplate(matched.body);
    }).catch(() => {});
  }, []);

  // מאזין להודעה מה-iframe (דף /payment/success או /payment/failed)
  useEffect(() => {
    function onMessage(ev) {
      if (ev.data?.type !== 'cardcom-payment-result') return;
      if (!transaction || ev.data.transactionId !== transaction.transaction.id) return;
      // קריאה לשרת לאמת את התוצאה (לא סומכים על client לבדו)
      paymentsAPI.refresh(transaction.transaction.id)
        .then((r) => {
          const tx = r.data;
          setTransaction((t) => ({ ...t, transaction: tx }));
          if (tx.status === 'success') {
            setResultView('success');
            // אם התלפן בחר קורס מראש - נשתמש בו כברירת מחדל
            if (tx.ld_course_id) setEnrollCourseId(String(tx.ld_course_id));
            onSuccess?.();
          } else if (tx.status === 'failed') {
            setResultView('failed');
          }
        })
        .catch(() => {});
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [transaction, onSuccess]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const create = async () => {
    if (!form.amount || Number(form.amount) <= 0) {
      return toast.error('יש להזין סכום חיובי');
    }
    setBusy(true);
    try {
      const r = await paymentsAPI.create({
        lead_id: lead.id,
        amount: Number(form.amount),
        num_payments: parseInt(form.num_payments, 10) || 1,
        description: form.description || lead.course_name || 'תשלום לאקדמיה לתניא',
        ld_course_id: form.ld_course_id || null,
        create_invoice: form.create_invoice,
      });
      setTransaction(r.data);
    } catch (err) {
      toast.error(errMsg(err) + (err.response?.data?.details ? ` (${err.response.data.details})` : ''));
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    if (!transaction) return;
    try {
      const r = await paymentsAPI.refresh(transaction.transaction.id);
      const tx = r.data;
      setTransaction({ ...transaction, transaction: tx });
      if (tx.status === 'success') {
        toast.success('🎉 התשלום עבר בהצלחה!');
        setResultView('success');
        if (tx.ld_course_id) setEnrollCourseId(String(tx.ld_course_id));
        onSuccess?.();
      } else if (tx.status === 'failed') {
        toast.error('התשלום נדחה: ' + (tx.error_message || ''));
        setResultView('failed');
      } else {
        toast.success('עדיין ממתינים לתשלום');
      }
    } catch (err) { toast.error(errMsg(err)); }
  };

  const createAccountAndEnroll = async () => {
    setBusy(true);
    try {
      const r = await integrationsAPI.createAccount(lead.id, {
        courseName: form.description || lead.course_name,
        ldCourseId: enrollCourseId || null,
      });
      setAccountCreated({
        existed: r.data.alreadyExisted,
        emailSent: r.data.emailSent,
        enrolled: r.data.enrolled,
        customerId: r.data.wcCustomerId,
      });
      toast.success(
        `החשבון ${r.data.alreadyExisted ? 'כבר היה קיים' : 'נוצר'}` +
        (r.data.enrolled ? ` · שויך ל${r.data.enrolled}` : '') +
        (r.data.emailSent ? ' · מייל פרטי כניסה נשלח' : '')
      );
    } catch (err) {
      toast.error(errMsg(err) + (err.response?.data?.details ? ` · ${err.response.data.details}` : ''));
    } finally {
      setBusy(false);
    }
  };

  const copyLink = () => {
    if (!transaction) return;
    navigator.clipboard.writeText(transaction.share_url);
    toast.success('הקישור הועתק');
  };

  const sendWhatsApp = () => {
    if (!transaction || !lead.whatsapp) return;
    const firstName = String(lead.name || '').trim().split(/\s+/)[0] || '';
    const tpl = waTemplate
      ? waTemplate
          .replace(/\{first_name\}/g, firstName)
          .replace(/\{name\}/g, lead.name || '')
          .replace(/\{agent_name\}/g, user?.name || '')
      : `שלום ${firstName}, אני ${user?.name || 'מהאקדמיה לתניא'}. מצרף קישור לתשלום:`;
    const text = `${tpl}\n\n${transaction.share_url}`;
    window.open(`https://wa.me/${lead.whatsapp}?text=${encodeURIComponent(text)}`, '_blank');
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 150 }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: transaction ? 720 : 520 }}>
        <div className="modal-header">
          <h3>💳 {transaction ? 'תשלום בעבודה' : `יצירת תשלום: ${lead.name || 'לקוח'}`}</h3>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="modal-body">
          {!transaction && (
            <>
              <div className="form-row">
                <div className="field">
                  <label>סכום (₪) *</label>
                  <input className="input" type="number" dir="ltr" autoFocus
                    min="1" step="0.01"
                    value={form.amount}
                    onChange={(e) => set('amount', e.target.value)} />
                </div>
                <div className="field">
                  <label>תשלומים</label>
                  <select className="select" value={form.num_payments}
                    onChange={(e) => set('num_payments', e.target.value)}>
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>{n} {n === 1 ? 'תשלום' : 'תשלומים'}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field">
                <label>תיאור (יופיע על החשבונית)</label>
                <input className="input" placeholder={lead.course_name || 'קורס תניא'}
                  value={form.description}
                  onChange={(e) => set('description', e.target.value)} />
              </div>

              <div className="field">
                <label>קורס באתר (אופציונלי - לשיוך אוטומטי בהצלחת הסליקה)</label>
                {courses.length > 0 ? (
                  <select className="select" value={form.ld_course_id}
                    onChange={(e) => set('ld_course_id', e.target.value)}>
                    <option value="">— ללא שיוך לקורס —</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}
                        dangerouslySetInnerHTML={{ __html: c.title }} />
                    ))}
                  </select>
                ) : (
                  <div className="hint" style={{ fontSize: 12 }}>
                    ⚠️ רשימת הקורסים לא נטענה. בדוק חיבור LearnDash בהגדרות.
                  </div>
                )}
              </div>

              <label className="checkbox-row">
                <input type="checkbox" checked={form.create_invoice}
                  onChange={(e) => set('create_invoice', e.target.checked)} />
                הפק חשבונית מס/קבלה אוטומטית (דרך CardCom)
              </label>

              <div className="hint" style={{ marginTop: 12, fontSize: 12 }}>
                💡 לאחר היצירה תוכל לבחור:
                <strong> לשבץ iFrame</strong> ולסלוק מולך עכשיו, או
                <strong> לשלוח קישור</strong> ללקוח בוואטסאפ/מייל לתשלום במועד שיתאים לו.
              </div>
            </>
          )}

          {transaction && (
            <>
              <div className="hint" style={{ marginBottom: 12 }}>
                ✅ נוצרה עסקה <strong>#{transaction.transaction.id}</strong>
                {' '}על סך <strong>₪{transaction.transaction.amount}</strong>
                {' '}ב-{transaction.transaction.num_payments} תשלומים.
              </div>

              {/* כפתורי שיתוף */}
              <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
                <button className="btn btn-dark" onClick={copyLink}>📋 העתק קישור</button>
                {lead.whatsapp && (
                  <button className="btn btn-wa" onClick={sendWhatsApp}>
                    💬 שלח בוואטסאפ
                  </button>
                )}
                <a className="btn" href={transaction.share_url} target="_blank" rel="noreferrer">
                  🔗 פתח בלשונית חדשה
                </a>
                <button className="btn" onClick={refresh}>🔄 בדוק סטטוס</button>
              </div>

              {resultView === 'success' || transaction.transaction.status === 'success' ? (
                <>
                  <div className="card" style={{
                    borderInlineStart: '4px solid var(--green)',
                    background: '#f0fdf4',
                    marginBottom: 12,
                  }}>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--green)', marginBottom: 6 }}>
                      🎉 התשלום עבר בהצלחה
                    </div>
                    <div className="hint">
                      ₪{transaction.transaction.amount}
                      {' · '}
                      {transaction.transaction.last_4 && `כרטיס ****${transaction.transaction.last_4} · `}
                      {transaction.transaction.approval_number && `אישור ${transaction.transaction.approval_number}`}
                    </div>
                    {transaction.transaction.invoice_url && (
                      <div style={{ marginTop: 8 }}>
                        <a className="btn btn-sm" href={transaction.transaction.invoice_url}
                          target="_blank" rel="noreferrer">📄 הצג חשבונית</a>
                      </div>
                    )}
                  </div>

                  {!accountCreated ? (
                    <div className="card" style={{ borderInlineStart: '4px solid #0ea5e9' }}>
                      <div className="card-title">
                        🎓 פתיחת חשבון באתר לקורס
                      </div>
                      <p className="hint" style={{ marginBottom: 10 }}>
                        האם לפתוח עבור <strong>{lead.name}</strong> חשבון באתר
                        ולשייך אותו לקורס? מייל פרטי כניסה יישלח אוטומטית אל
                        {' '}<code dir="ltr">{lead.email || '—'}</code>.
                      </p>
                      {!lead.email && (
                        <div className="error-msg" style={{ marginBottom: 10 }}>
                          ⚠️ ללקוח אין כתובת מייל - לא ניתן ליצור חשבון. הוסף מייל בכרטיס הליד ונסה שוב.
                        </div>
                      )}
                      {courses.length > 0 && (
                        <div className="field">
                          <label>בחר קורס לשיוך</label>
                          <select className="select" value={enrollCourseId}
                            onChange={(e) => setEnrollCourseId(e.target.value)}>
                            <option value="">— ללא שיוך לקורס (רק יצירת משתמש) —</option>
                            {courses.map((c) => (
                              <option key={c.id} value={c.id}>{c.title}</option>
                            ))}
                          </select>
                        </div>
                      )}
                      {courses.length === 0 && (
                        <div className="hint" style={{ marginBottom: 10, fontSize: 12 }}>
                          ℹ️ אין קורסים זמינים מ-LearnDash (אולי החיבור לא מוגדר). יווצר משתמש בלבד.
                        </div>
                      )}
                      <div className="row">
                        <button className="btn btn-primary" onClick={createAccountAndEnroll}
                          disabled={busy || !lead.email}>
                          {busy ? 'יוצר...' : '🎓 צור חשבון ושלח פרטים'}
                        </button>
                        <button className="btn" onClick={() => setAccountCreated({ skipped: true })}
                          disabled={busy}>
                          דלג - בלי חשבון כרגע
                        </button>
                      </div>
                    </div>
                  ) : accountCreated.skipped ? (
                    <div className="hint">
                      ℹ️ דילגת על יצירת חשבון. תוכל לעשות זאת מאוחר יותר בכרטיס הלקוח.
                    </div>
                  ) : (
                    <div className="card" style={{ borderInlineStart: '4px solid var(--green)' }}>
                      <div style={{ fontWeight: 700, color: 'var(--green)', marginBottom: 4 }}>
                        ✅ {accountCreated.existed ? 'החשבון כבר היה קיים באתר' : 'החשבון נוצר באתר'}
                      </div>
                      <div className="hint">
                        {accountCreated.enrolled && `שויך ל-${accountCreated.enrolled} · `}
                        {accountCreated.emailSent
                          ? 'נשלח מייל עם פרטי כניסה ללקוח'
                          : 'מייל לא נשלח (בדוק הגדרות SMTP)'}
                      </div>
                    </div>
                  )}
                </>
              ) : resultView === 'failed' || transaction.transaction.status === 'failed' ? (
                <div className="card" style={{
                  borderInlineStart: '4px solid #dc2626',
                  background: '#fef2f2',
                }}>
                  <div style={{ fontSize: 18, fontWeight: 700, color: '#dc2626', marginBottom: 6 }}>
                    ❌ התשלום לא הושלם
                  </div>
                  <div className="hint">
                    {transaction.transaction.error_message || 'הלקוח לא השלים את התשלום או שהעסקה נדחתה.'}
                  </div>
                  <p className="hint" style={{ marginTop: 10 }}>
                    תוכל ליצור עסקה חדשה או לסגור את החלון.
                  </p>
                </div>
              ) : (
                <>
                  <div className="card-title" style={{ marginTop: 8 }}>סליקה כאן (iFrame):</div>
                  <iframe
                    src={transaction.iframe_url}
                    title="CardCom Payment"
                    style={{
                      width: '100%', height: 560, border: '1px solid var(--gray-300)',
                      borderRadius: 8, background: '#fff',
                    }}
                    allow="payment"
                  />
                  <div className="hint" style={{ marginTop: 6, fontSize: 12 }}>
                    כאשר הלקוח יסיים את התשלום (פה או דרך הקישור), העסקה תסומן בהצלחה אוטומטית.
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          {!transaction ? (
            <>
              <button className="btn btn-primary" onClick={create} disabled={busy}>
                {busy ? 'יוצר עסקה...' : 'צור עסקה'}
              </button>
              <button className="btn" onClick={onClose}>ביטול</button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={onClose}>סגור</button>
          )}
        </div>
      </div>
    </div>
  );
}
