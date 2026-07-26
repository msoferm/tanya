import { useState, useEffect } from 'react';
import { whatsappAPI, errMsg } from '../api';
import { useToast } from '../components/Toast.jsx';

/**
 * עמוד ניהול תבניות וואטסאפ - זמין לכל הטלפנים.
 * עורכים את ההודעות המוכנות מראש שמופיעות בכפתור הוואטסאפ בכרטיס הליד.
 */
export default function WhatsAppTemplates() {
  const toast = useToast();
  const [templates, setTemplates] = useState([]);
  const [draft, setDraft] = useState({ id: null, name: '', body: '' });
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    whatsappAPI.listAll().then((r) => setTemplates(r.data))
      .catch((err) => toast.error(errMsg(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const save = async () => {
    if (!draft.name.trim() || !draft.body.trim()) {
      return toast.error('נדרשים שם וגוף הודעה');
    }
    try {
      if (draft.id) {
        await whatsappAPI.update(draft.id, { name: draft.name, body: draft.body });
        toast.success('התבנית עודכנה');
      } else {
        await whatsappAPI.create({ name: draft.name, body: draft.body });
        toast.success('התבנית נוספה');
      }
      setDraft({ id: null, name: '', body: '' });
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const edit = (t) => setDraft({ id: t.id, name: t.name, body: t.body });

  const remove = async (t) => {
    if (!window.confirm(`למחוק את התבנית "${t.name}"?`)) return;
    try {
      await whatsappAPI.remove(t.id);
      toast.success('נמחקה');
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const toggleActive = async (t) => {
    try {
      await whatsappAPI.update(t.id, { is_active: !t.is_active });
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">💬 תבניות וואטסאפ</div>
          <div className="page-subtitle">
            הודעות מוכנות מראש שמופיעות בלחיצה על חץ ▾ ליד כפתור הוואטסאפ בכרטיס הליד
          </div>
        </div>
      </div>

      {/* טופס יצירה / עריכה */}
      <div className="card">
        <div className="card-title">
          {draft.id ? '✏️ עריכת תבנית' : '+ הוסף תבנית חדשה'}
        </div>
        <p className="hint" style={{ marginBottom: 12 }}>
          תוכל להשתמש בפלייסהולדרים שיתמלאו אוטומטית:{' '}
          <code>{'{first_name}'}</code> (שם פרטי),{' '}
          <code>{'{name}'}</code> (שם מלא),{' '}
          <code>{'{course}'}</code> (קורס),{' '}
          <code>{'{agent_name}'}</code> (שם הטלפן),{' '}
          <code>{'{phone}'}</code> (טלפון)
        </p>

        <div className="form-row" style={{ alignItems: 'end' }}>
          <div className="field" style={{ flex: 1 }}>
            <label>שם התבנית *</label>
            <input className="input" value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="לדוגמה: פתיחה ראשונית, תיאום שיחה..." />
          </div>
          <button className="btn btn-primary" onClick={save} style={{ marginBottom: 16 }}>
            {draft.id ? 'עדכן' : 'הוסף'}
          </button>
          {draft.id && (
            <button className="btn" onClick={() => setDraft({ id: null, name: '', body: '' })}
              style={{ marginBottom: 16 }}>ביטול</button>
          )}
        </div>
        <div className="field">
          <label>גוף ההודעה *</label>
          <textarea className="textarea" rows={4} value={draft.body}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            placeholder="שלום {first_name}, אני {agent_name} מהאקדמיה לתניא 🌿..." />
        </div>
      </div>

      {/* רשימת תבניות קיימות */}
      <div className="card" style={{ padding: 0 }}>
        <div className="card-title" style={{ padding: '14px 16px 6px' }}>
          תבניות במערכת ({templates.length})
        </div>
        {loading ? (
          <div className="hint" style={{ padding: 24, textAlign: 'center' }}>טוען...</div>
        ) : templates.length === 0 ? (
          <div className="hint" style={{ padding: 24, textAlign: 'center' }}>
            אין תבניות עדיין. הוסף את הראשונה למעלה ⬆️
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>שם</th><th>תצוגה מקדימה</th><th>פעיל</th><th></th></tr>
              </thead>
              <tbody>
                {templates.map((t) => (
                  <tr key={t.id}>
                    <td><strong>{t.name}</strong></td>
                    <td style={{ maxWidth: 420 }}>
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
                        onChange={() => toggleActive(t)} />
                    </td>
                    <td>
                      <div className="row">
                        <button className="btn btn-sm" onClick={() => edit(t)}>עריכה</button>
                        <button className="btn btn-sm btn-danger" onClick={() => remove(t)}>מחק</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
