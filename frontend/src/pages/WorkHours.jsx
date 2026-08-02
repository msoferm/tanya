import { useState, useEffect, useCallback, Fragment } from 'react';
import { workHoursAPI, errMsg } from '../api';
import { useAuth } from '../auth.jsx';
import { useToast } from '../components/Toast.jsx';

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const WEEKDAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const fmtHours = (h) => {
  const n = Number(h);
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
};

export default function WorkHours() {
  const { user } = useAuth();
  const isAdmin = user.role === 'super_admin';
  const [view, setView] = useState('mine'); // mine | team

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">שעות עבודה</div>
          <div className="page-subtitle">
            {view === 'team' ? 'סקירת שעות של כל הצוות' : 'תיעוד שעות העבודה היומיות שלך'}
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="useful-tabs">
          <button className={`useful-tab ${view === 'mine' ? 'active' : ''}`} onClick={() => setView('mine')}>🕐 השעות שלי</button>
          <button className={`useful-tab ${view === 'team' ? 'active' : ''}`} onClick={() => setView('team')}>👥 סקירת הצוות</button>
        </div>
      )}

      {view === 'team' && isAdmin ? <TeamOverview /> : <MyHours />}
    </div>
  );
}

// ==================== התצוגה האישית ====================
function MyHours() {
  const toast = useToast();
  const today = new Date();
  const [cursor, setCursor] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [byDate, setByDate] = useState({}); // dateStr -> {id, hours, note}
  const [total, setTotal] = useState(0);
  const [sel, setSel] = useState(null); // {date, hours, note, id}

  const daysInMonth = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const startWeekday = new Date(cursor.y, cursor.m, 1).getDay();
  const from = ymd(cursor.y, cursor.m, 1);
  const to = ymd(cursor.y, cursor.m, daysInMonth);

  const load = useCallback(() => {
    workHoursAPI.list({ from, to })
      .then((r) => {
        const map = {};
        r.data.entries.forEach((e) => { map[e.work_date] = e; });
        setByDate(map);
        setTotal(r.data.total);
      })
      .catch((err) => toast.error(errMsg(err)));
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  const move = (delta) => {
    setSel(null);
    setCursor((c) => {
      const d = new Date(c.y, c.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  };

  const pickDay = (dateStr) => {
    const e = byDate[dateStr];
    setSel({ date: dateStr, hours: e ? String(e.hours) : '', note: e?.note || '', id: e?.id });
  };

  const save = async () => {
    if (!sel?.date || sel.hours === '') return;
    try {
      await workHoursAPI.save({ work_date: sel.date, hours: sel.hours, note: sel.note });
      toast.success('נשמר');
      setSel(null);
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const remove = async (id) => {
    if (!window.confirm('למחוק את רישום השעות ליום זה?')) return;
    try { await workHoursAPI.remove(id); toast.success('נמחק'); setSel(null); load(); }
    catch (err) { toast.error(errMsg(err)); }
  };

  const todayStr = ymd(today.getFullYear(), today.getMonth(), today.getDate());
  const cells = [];
  for (let i = 0; i < startWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const entriesList = Object.values(byDate).sort((a, b) => a.work_date.localeCompare(b.work_date));

  return (
    <>
      <div className="card">
        <div className="wh-cal-head">
          <button className="btn btn-sm" onClick={() => move(-1)}>← קודם</button>
          <strong>{MONTHS[cursor.m]} {cursor.y}</strong>
          <button className="btn btn-sm" onClick={() => move(1)}>הבא →</button>
        </div>

        <div className="wh-grid wh-weekdays">
          {WEEKDAYS.map((w) => <div key={w} className="wh-weekday">{w}</div>)}
        </div>
        <div className="wh-grid">
          {cells.map((d, i) => {
            if (d == null) return <div key={`b${i}`} className="wh-cell empty" />;
            const dateStr = ymd(cursor.y, cursor.m, d);
            const e = byDate[dateStr];
            const isToday = dateStr === todayStr;
            const isSel = sel?.date === dateStr;
            return (
              <button key={dateStr} type="button"
                className={`wh-cell ${e ? 'has' : ''} ${isToday ? 'today' : ''} ${isSel ? 'sel' : ''}`}
                onClick={() => pickDay(dateStr)}>
                <span className="wh-daynum">{d}</span>
                {e && <span className="wh-hours">{fmtHours(e.hours)}ש'</span>}
              </button>
            );
          })}
        </div>

        <div className="wh-total">סה"כ החודש: <strong>{fmtHours(total)}</strong> שעות</div>
      </div>

      {/* עורך הזנה - נפתח בלחיצה על יום, או הזנה ישירה לפי תאריך */}
      <div className="card">
        <div className="card-title">{sel?.id ? 'עריכת יום' : 'הזנת שעות'}</div>
        <div className="form-row" style={{ alignItems: 'end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>תאריך</label>
            <input className="input" type="date"
              value={sel?.date || ''}
              onChange={(e) => {
                const ex = byDate[e.target.value];
                setSel({ date: e.target.value, hours: ex ? String(ex.hours) : '', note: ex?.note || '', id: ex?.id });
              }} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>שעות</label>
            <input className="input" type="number" min="0" max="24" step="0.5" dir="ltr"
              value={sel?.hours ?? ''} placeholder="לדוגמה: 8"
              onChange={(e) => setSel((s) => ({ ...(s || { date: '', note: '' }), hours: e.target.value }))} />
          </div>
        </div>
        <div className="field" style={{ marginTop: 10 }}>
          <label>הערה (אופציונלי)</label>
          <input className="input" value={sel?.note || ''}
            placeholder="לדוגמה: משמרת בוקר / חצי יום"
            onChange={(e) => setSel((s) => ({ ...(s || { date: '', hours: '' }), note: e.target.value }))} />
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-primary" onClick={save} disabled={!sel?.date || sel?.hours === ''}>
            {sel?.id ? 'עדכן' : 'שמור'}
          </button>
          {sel?.id && <button className="btn btn-danger" onClick={() => remove(sel.id)}>מחק</button>}
          {sel && <button className="btn btn-ghost" onClick={() => setSel(null)}>ביטול</button>}
        </div>
      </div>

      <div className="card">
        <div className="card-title">רישומים החודש</div>
        {entriesList.length === 0 ? (
          <p className="hint">אין רישומים לחודש זה. לחץ על יום בלוח או הזן תאריך כדי להתחיל.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>תאריך</th><th>שעות</th><th>הערה</th><th></th></tr></thead>
              <tbody>
                {entriesList.map((e) => (
                  <tr key={e.id}>
                    <td data-label="תאריך">{new Date(e.work_date).toLocaleDateString('he-IL')}</td>
                    <td data-label="שעות">{fmtHours(e.hours)}</td>
                    <td data-label="הערה">{e.note || '—'}</td>
                    <td data-label="פעולות">
                      <button className="btn btn-sm" onClick={() => pickDay(e.work_date)}>✏️</button>
                      <button className="btn btn-sm btn-danger" onClick={() => remove(e.id)}>🗑️</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// ==================== סקירת הצוות (מנהל על) ====================
function TeamOverview() {
  const toast = useToast();
  const today = new Date();
  const [cursor, setCursor] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [data, setData] = useState({ users: [], grandTotal: 0 });
  const [expanded, setExpanded] = useState(null);

  const daysInMonth = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const from = ymd(cursor.y, cursor.m, 1);
  const to = ymd(cursor.y, cursor.m, daysInMonth);

  useEffect(() => {
    workHoursAPI.summary({ from, to })
      .then((r) => setData(r.data))
      .catch((err) => toast.error(errMsg(err)));
  }, [from, to]);

  const move = (delta) => {
    setExpanded(null);
    setCursor((c) => {
      const d = new Date(c.y, c.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  };

  return (
    <div className="card">
      <div className="wh-cal-head">
        <button className="btn btn-sm" onClick={() => move(-1)}>← קודם</button>
        <strong>{MONTHS[cursor.m]} {cursor.y}</strong>
        <button className="btn btn-sm" onClick={() => move(1)}>הבא →</button>
      </div>

      <div className="wh-total" style={{ marginTop: 0, marginBottom: 12 }}>
        סה"כ שעות הצוות החודש: <strong>{fmtHours(data.grandTotal)}</strong>
      </div>

      <div className="table-wrap">
        <table>
          <thead><tr><th>עובד</th><th>סה"כ שעות</th><th>ימי עבודה</th><th></th></tr></thead>
          <tbody>
            {data.users.length === 0 ? (
              <tr><td colSpan="4" className="table-empty">אין נתונים</td></tr>
            ) : data.users.map((u) => (
              <Fragment key={u.user_id}>
                <tr>
                  <td data-label="עובד" style={{ fontWeight: 600 }}>{u.name?.trim()}</td>
                  <td data-label="שעות">{fmtHours(u.total_hours)}</td>
                  <td data-label="ימים">{u.days}</td>
                  <td data-label="פירוט">
                    {Number(u.days) > 0 && (
                      <button className="btn btn-sm"
                        onClick={() => setExpanded(expanded === u.user_id ? null : u.user_id)}>
                        {expanded === u.user_id ? 'הסתר' : 'פירוט יומי'}
                      </button>
                    )}
                  </td>
                </tr>
                {expanded === u.user_id && (
                  <tr>
                    <td colSpan="4" style={{ background: 'var(--gray-50)' }}>
                      <ul className="useful-list" style={{ margin: 0 }}>
                        {u.entries.map((e) => (
                          <li key={e.id} className="useful-item" style={{ padding: '8px 4px' }}>
                            <span style={{ minWidth: 120 }}>{new Date(e.work_date).toLocaleDateString('he-IL')}</span>
                            <strong style={{ minWidth: 60 }}>{fmtHours(e.hours)} ש'</strong>
                            <span className="hint" style={{ flex: 1 }}>{e.note || ''}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
