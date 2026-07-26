import { useState, useEffect, useCallback } from 'react';
import { remindersAPI, leadsAPI, errMsg } from '../api';
import { useToast } from '../components/Toast.jsx';
import { toWa } from '../util.js';

export default function Reminders() {
  const toast = useToast();
  const [scope, setScope] = useState('today');
  const [showDone, setShowDone] = useState(false);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  // מצב מודאל הוספת תזכורת חדשה
  const [newForm, setNewForm] = useState(null); // { leadQuery, leadOptions, lead_id, remind_at, note, busy }

  const load = useCallback(() => {
    setLoading(true);
    remindersAPI.list({ scope, done: showDone ? undefined : 'false' })
      .then((r) => setItems(r.data))
      .catch((err) => toast.error(errMsg(err)))
      .finally(() => setLoading(false));
  }, [scope, showDone]);

  useEffect(() => { load(); }, [load]);

  const markDone = async (r) => {
    try {
      await remindersAPI.update(r.id, { is_done: !r.is_done });
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const remove = async (id) => {
    if (!window.confirm('למחוק את התזכורת?')) return;
    try {
      await remindersAPI.remove(id);
      toast.success('נמחק');
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  // הוספת תזכורת חדשה
  const openNew = () => {
    // ברירת מחדל: שעה מעכשיו, מעוגלת למעלה
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    setNewForm({
      leadQuery: '', leadOptions: [], lead_id: '', lead_label: '',
      remind_at: d.toISOString().slice(0, 16), // YYYY-MM-DDTHH:mm
      note: '', busy: false,
    });
  };

  // חיפוש לידים (debounced) למילוי השדה
  const searchLeads = async (query) => {
    setNewForm((f) => ({ ...f, leadQuery: query }));
    if (!query || query.trim().length < 2) {
      setNewForm((f) => ({ ...f, leadOptions: [] }));
      return;
    }
    try {
      const r = await leadsAPI.list({ q: query, limit: 10, is_customer: '' });
      setNewForm((f) => ({ ...f, leadOptions: r.data.leads || [] }));
    } catch (_) {}
  };

  const pickLead = (l) => {
    setNewForm((f) => ({
      ...f,
      lead_id: l.id,
      lead_label: `${l.name || '—'}${l.phone ? ' · ' + l.phone : ''}`,
      leadQuery: '',
      leadOptions: [],
    }));
  };

  const saveNew = async () => {
    if (!newForm.lead_id) return toast.error('יש לבחור ליד');
    if (!newForm.remind_at) return toast.error('יש להזין תאריך ושעה');
    setNewForm((f) => ({ ...f, busy: true }));
    try {
      await remindersAPI.create({
        lead_id: newForm.lead_id,
        remind_at: new Date(newForm.remind_at).toISOString(),
        note: newForm.note || null,
      });
      toast.success('תזכורת נוספה');
      setNewForm(null);
      load();
    } catch (err) {
      toast.error(errMsg(err));
      setNewForm((f) => ({ ...f, busy: false }));
    }
  };

  // קיבוץ לפי תאריך
  const groups = {};
  for (const r of items) {
    const day = new Date(r.remind_at).toLocaleDateString('he-IL', {
      weekday: 'long', day: 'numeric', month: 'long',
    });
    (groups[day] = groups[day] || []).push(r);
  }

  const now = new Date();

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">תזכורות</div>
          <div className="page-subtitle">לידים שצריך לחזור אליהם</div>
        </div>
        <button className="btn btn-primary" onClick={openNew}>+ תזכורת חדשה</button>
      </div>

      <div className="filter-bar">
        <div className="row">
          {[['today', 'היום'], ['upcoming', 'הקרובים'], ['all', 'הכל']].map(([k, label]) => (
            <button key={k} className={`btn btn-sm ${scope === k ? 'btn-primary' : ''}`}
              onClick={() => setScope(k)}>{label}</button>
          ))}
        </div>
        <label className="checkbox-row" style={{ marginInlineStart: 'auto' }}>
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          הצג גם שבוצעו
        </label>
      </div>

      {loading ? (
        <div className="loading">טוען...</div>
      ) : items.length === 0 ? (
        <div className="card table-empty">אין תזכורות 🎉</div>
      ) : (
        Object.entries(groups).map(([day, list]) => (
          <div className="card" key={day}>
            <div className="card-title">{day}</div>
            {list.map((r) => {
              const overdue = !r.is_done && new Date(r.remind_at) < now;
              return (
                <div key={r.id}
                  className={`reminder-item ${r.is_done ? 'done' : ''} ${overdue ? 'overdue' : ''}`}>
                  <div>
                    <span className="reminder-time">
                      {new Date(r.remind_at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {' · '}
                    <strong>{r.lead_name || 'ליד'}</strong>
                    {r.lead_phone && <span className="muted" dir="ltr"> · {r.lead_phone}</span>}
                    {r.note && <div className="hint">{r.note}</div>}
                  </div>
                  <div className="row">
                    {r.lead_phone && toWa(r.lead_phone) && (
                      <a className="btn btn-sm btn-wa" target="_blank" rel="noreferrer"
                        href={`https://wa.me/${toWa(r.lead_phone)}`}>💬</a>
                    )}
                    <button className="btn btn-sm" onClick={() => markDone(r)}>
                      {r.is_done ? 'בטל' : '✓ בוצע'}
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => remove(r.id)}>מחק</button>
                  </div>
                </div>
              );
            })}
          </div>
        ))
      )}

      {newForm && (
        <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && setNewForm(null)}>
          <div className="modal" style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <h3>+ תזכורת חדשה</h3>
              <button className="modal-close" onClick={() => setNewForm(null)}>×</button>
            </div>
            <div className="modal-body">
              <div className="field" style={{ position: 'relative' }}>
                <label>חיפוש ליד *</label>
                {newForm.lead_id ? (
                  <div className="row" style={{ alignItems: 'center' }}>
                    <strong>{newForm.lead_label}</strong>
                    <button className="btn btn-sm"
                      onClick={() => setNewForm({ ...newForm, lead_id: '', lead_label: '' })}>
                      ✕ החלף
                    </button>
                  </div>
                ) : (
                  <>
                    <input className="input" autoFocus
                      placeholder="שם / מייל / טלפון (לפחות 2 תווים)"
                      value={newForm.leadQuery}
                      onChange={(e) => searchLeads(e.target.value)} />
                    {newForm.leadOptions.length > 0 && (
                      <div className="card" style={{
                        position: 'absolute', top: '100%', insetInlineStart: 0, insetInlineEnd: 0,
                        maxHeight: 220, overflowY: 'auto', zIndex: 10, padding: 4,
                        boxShadow: '0 6px 24px rgba(0,0,0,0.18)',
                      }}>
                        {newForm.leadOptions.map((l) => (
                          <button key={l.id} type="button" onClick={() => pickLead(l)}
                            style={{
                              display: 'block', width: '100%', textAlign: 'inherit',
                              padding: '8px 10px', background: 'transparent', border: 'none',
                              borderRadius: 6, cursor: 'pointer',
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = '#f3f4f6')}
                            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}>
                            <strong>{l.name || '—'}</strong>
                            {l.phone && <span className="hint" dir="ltr"> · {l.phone}</span>}
                            {l.email && <span className="hint" dir="ltr"> · {l.email}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="field">
                <label>מועד התזכורת *</label>
                <input className="input" type="datetime-local" dir="ltr"
                  value={newForm.remind_at}
                  onChange={(e) => setNewForm({ ...newForm, remind_at: e.target.value })} />
              </div>

              <div className="field">
                <label>הערה (אופציונלי)</label>
                <input className="input" value={newForm.note}
                  placeholder="למשל: לחזור אחרי 14:00"
                  onChange={(e) => setNewForm({ ...newForm, note: e.target.value })} />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-primary" onClick={saveNew} disabled={newForm.busy}>
                {newForm.busy ? 'שומר...' : 'הוסף תזכורת'}
              </button>
              <button className="btn" onClick={() => setNewForm(null)}>ביטול</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
