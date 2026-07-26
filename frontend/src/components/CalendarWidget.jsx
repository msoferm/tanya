import { useState, useEffect, useMemo } from 'react';
import { calendarAPI, errMsg } from '../api';
import { useToast } from './Toast.jsx';
import { useAuth } from '../auth.jsx';

const HE_DAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
const HE_MONTHS = ['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'];

/** מפתח תאריך בזמן מקומי (לא UTC). מונע באג שאירוע מופיע ביום שאחרי בגלל TZ. */
function localDateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

const PRESET_COLORS = ['#079965', '#0ea5e9', '#8b5cf6', '#f59e0b', '#dc2626', '#6366f1'];

/** ויג'ט לוח שנה חודשי עם הצגת אירועים + הוספה/עריכה/מחיקה */
export default function CalendarWidget() {
  const toast = useToast();
  const { user } = useAuth();
  // כל המשתמשים יכולים ליצור גם אירוע משותף וגם אישי (לבחירה במודאל)
  const canCreateShared = true;
  const [today] = useState(() => new Date());
  const [viewDate, setViewDate] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null); // {id?, title, description, start_at, end_at, color, all_day, is_personal}

  // מציאת התאריכים של החודש המוצג + הגלישות לשבוע הראשון והאחרון
  const cells = useMemo(() => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const startDow = firstDay.getDay(); // 0=א, 6=ש
    // התחלה מיום ראשון של השבוע הראשון של החודש
    const start = new Date(year, month, 1 - startDow);
    const arr = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      arr.push(d);
    }
    return arr;
  }, [viewDate]);

  const load = () => {
    const from = new Date(cells[0]);
    const to = new Date(cells[cells.length - 1]);
    setLoading(true);
    calendarAPI.list({ from: localDateKey(from), to: localDateKey(to) })
      .then((r) => setEvents(r.data))
      .catch((err) => toast.error(errMsg(err)))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [viewDate]);

  // קיבוץ אירועים לפי תאריך מקומי (לא UTC) - מונע מאירוע ב-22:00 לקפוץ ליום הבא
  const eventsByDay = useMemo(() => {
    const m = {};
    for (const e of events) {
      const key = localDateKey(new Date(e.start_at));
      (m[key] = m[key] || []).push(e);
    }
    return m;
  }, [events]);

  const isSameDate = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const isCurrentMonth = (d) => d.getMonth() === viewDate.getMonth();

  const openNew = (date) => {
    const d = date ? new Date(date) : new Date();
    d.setHours(12, 0, 0, 0);
    const iso = d.toISOString().slice(0, 16);
    setModal({
      id: null, title: '', description: '',
      start_at: iso, end_at: '',
      color: PRESET_COLORS[0], all_day: false,
      // ברירת מחדל: אירוע משותף. המשתמש יכול לסמן "אישי" אם רוצה רק לעצמו
      is_personal: false,
    });
  };

  const openEdit = (ev) => {
    setModal({
      id: ev.id,
      title: ev.title,
      description: ev.description || '',
      start_at: new Date(ev.start_at).toISOString().slice(0, 16),
      end_at: ev.end_at ? new Date(ev.end_at).toISOString().slice(0, 16) : '',
      color: ev.color || PRESET_COLORS[0],
      all_day: !!ev.all_day,
      is_personal: !!ev.is_personal,
    });
  };

  const save = async () => {
    if (!modal.title.trim()) return toast.error('נדרש כותרת');
    if (!modal.start_at) return toast.error('נדרש תאריך');
    try {
      const payload = {
        title: modal.title.trim(),
        description: modal.description || null,
        start_at: new Date(modal.start_at).toISOString(),
        end_at: modal.end_at ? new Date(modal.end_at).toISOString() : null,
        color: modal.color,
        all_day: modal.all_day,
        is_personal: modal.is_personal,
      };
      if (modal.id) {
        await calendarAPI.update(modal.id, payload);
        toast.success('האירוע עודכן');
      } else {
        await calendarAPI.create(payload);
        toast.success('האירוע נוסף');
      }
      setModal(null);
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const remove = async () => {
    if (!modal.id) return;
    if (!window.confirm(`למחוק את האירוע "${modal.title}"?`)) return;
    try {
      await calendarAPI.remove(modal.id);
      toast.success('האירוע נמחק');
      setModal(null);
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  return (
    <div className="card">
      <div className="row" style={{ alignItems: 'center', marginBottom: 12 }}>
        <div className="card-title" style={{ margin: 0, flex: 1 }}>
          📅 לוח שנה משותף
        </div>
        <button className="btn btn-sm" onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1))}>
          ←
        </button>
        <div style={{ minWidth: 140, textAlign: 'center', fontWeight: 600 }}>
          {HE_MONTHS[viewDate.getMonth()]} {viewDate.getFullYear()}
        </div>
        <button className="btn btn-sm" onClick={() => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1))}>
          →
        </button>
        <button className="btn btn-sm" onClick={() => setViewDate(new Date(today.getFullYear(), today.getMonth(), 1))}>
          היום
        </button>
        <button className="btn btn-primary btn-sm" onClick={() => openNew(new Date())}>
          + אירוע
        </button>
      </div>

      {loading && <div className="hint" style={{ padding: 12 }}>טוען...</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
        {HE_DAYS.map((d) => (
          <div key={d} style={{
            padding: 6, textAlign: 'center', fontSize: 12, fontWeight: 600,
            color: 'var(--gray-500)', background: 'var(--gray-50)',
          }}>{d}</div>
        ))}
        {cells.map((d, i) => {
          const key = localDateKey(d);
          const dayEvents = eventsByDay[key] || [];
          const isToday = isSameDate(d, today);
          const inMonth = isCurrentMonth(d);
          return (
            <div key={i}
              onClick={() => openNew(d)}
              style={{
                minHeight: 80,
                padding: 4,
                background: inMonth ? '#fff' : '#fafafa',
                border: isToday ? '2px solid var(--green)' : '1px solid #eee',
                cursor: 'pointer',
                position: 'relative',
              }}
            >
              <div style={{
                fontSize: 12, fontWeight: isToday ? 700 : 400,
                color: inMonth ? 'inherit' : '#bbb',
                marginBottom: 4,
              }}>{d.getDate()}</div>
              {dayEvents.slice(0, 3).map((e) => (
                <div key={e.id}
                  onClick={(ev) => { ev.stopPropagation(); openEdit(e); }}
                  title={(e.is_personal ? '🔒 אישי\n' : '') + e.title + (e.description ? '\n' + e.description : '')}
                  style={{
                    background: e.color || '#079965',
                    color: '#fff', fontSize: 10, padding: '1px 4px',
                    borderRadius: 3, marginBottom: 2,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    // אירוע אישי עם קו מקווקו דק
                    border: e.is_personal ? '1px dashed rgba(255,255,255,0.6)' : 'none',
                  }}>
                  {e.is_personal && <span style={{ marginInlineEnd: 3 }}>🔒</span>}
                  {!e.all_day && (
                    <span style={{ opacity: 0.7, marginInlineEnd: 3 }}>
                      {new Date(e.start_at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                  {e.title}
                </div>
              ))}
              {dayEvents.length > 3 && (
                <div className="hint" style={{ fontSize: 10 }}>+{dayEvents.length - 3} עוד</div>
              )}
            </div>
          );
        })}
      </div>

      {modal && (
        <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && setModal(null)}>
          <div className="modal" style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <h3>{modal.id ? '✏️ עריכת אירוע' : '+ אירוע חדש'}</h3>
              <button className="modal-close" onClick={() => setModal(null)}>×</button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>כותרת *</label>
                <input className="input" autoFocus value={modal.title}
                  onChange={(e) => setModal({ ...modal, title: e.target.value })}
                  placeholder="לדוגמה: יום פתוח, ישיבת צוות, וובינר..." />
              </div>
              <div className="form-row">
                <div className="field">
                  <label>תאריך ושעת התחלה *</label>
                  <input className="input" type="datetime-local" dir="ltr"
                    value={modal.start_at}
                    onChange={(e) => setModal({ ...modal, start_at: e.target.value })} />
                </div>
                <div className="field">
                  <label>סיום (אופציונלי)</label>
                  <input className="input" type="datetime-local" dir="ltr"
                    value={modal.end_at}
                    onChange={(e) => setModal({ ...modal, end_at: e.target.value })} />
                </div>
              </div>
              <div className="row" style={{ gap: 20, flexWrap: 'wrap' }}>
                <label className="checkbox-row">
                  <input type="checkbox" checked={modal.all_day}
                    onChange={(e) => setModal({ ...modal, all_day: e.target.checked })} />
                  אירוע יום שלם
                </label>
                {/* טלפן יוצר רק אישי. team_lead+ יכולים לבחור */}
                {canCreateShared ? (
                  <label className="checkbox-row" title="אירוע אישי - רק אתה רואה אותו">
                    <input type="checkbox" checked={modal.is_personal}
                      onChange={(e) => setModal({ ...modal, is_personal: e.target.checked })} />
                    🔒 אירוע אישי
                  </label>
                ) : (
                  <span className="hint">🔒 כל האירועים שלך הם אישיים</span>
                )}
              </div>
              <div className="field">
                <label>צבע</label>
                <div className="row" style={{ gap: 6 }}>
                  {PRESET_COLORS.map((c) => (
                    <button key={c} type="button"
                      onClick={() => setModal({ ...modal, color: c })}
                      style={{
                        width: 28, height: 28, borderRadius: '50%',
                        background: c, cursor: 'pointer',
                        border: modal.color === c ? '3px solid #111' : '2px solid #ddd',
                      }} />
                  ))}
                </div>
              </div>
              <div className="field">
                <label>פירוט (אופציונלי)</label>
                <textarea className="textarea" rows={2} value={modal.description}
                  onChange={(e) => setModal({ ...modal, description: e.target.value })} />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-primary" onClick={save}>
                {modal.id ? 'עדכן' : 'הוסף'}
              </button>
              {modal.id && (
                <button className="btn btn-danger" onClick={remove}>🗑️ מחק</button>
              )}
              <button className="btn" onClick={() => setModal(null)}>ביטול</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
