import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { leadsAPI, statusesAPI, usersAPI, errMsg } from '../api';
import { useAuth } from '../auth.jsx';
import { useToast } from '../components/Toast.jsx';
import LeadModal from '../components/LeadModal.jsx';

// ברירת מחדל: לא מציג לקוחות (הם בלשונית "לקוחות" הנפרדת).
// המשתמש יכול לבחור "הכל" או "לקוחות בלבד" בסינון.
const BLANK_FILTERS = {
  q: '', status_id: '', assigned_to: '', source: '', is_customer: 'false',
  attended_webinar: '', attended_open_day: '', date_from: '', date_to: '',
  sort: 'created_desc',
};

/** מאתחל את הסינון מפרמטרי URL (?assigned_to=5&status_id=2 וכו') */
function filtersFromUrl(searchParams) {
  const initial = { ...BLANK_FILTERS };
  for (const key of Object.keys(BLANK_FILTERS)) {
    const v = searchParams.get(key);
    if (v != null && v !== '') initial[key] = v;
  }
  return initial;
}

export default function Leads({ cycle = 'current', title = 'לידים' }) {
  const { user } = useAuth();
  const toast = useToast();
  const canAssign = user.role !== 'telephonist';
  const isPrev = cycle === 'prev7' || cycle === 'prev8';
  const PREV_NOTE = { prev7: ' (נרשמו לפני 1.7.2026)', prev8: ' (נרשמו בין 1.7.2026 ל-6.12.2026)' };
  const [searchParams] = useSearchParams();

  const [filters, setFilters] = useState(() => filtersFromUrl(searchParams));
  const [data, setData] = useState({ leads: [], total: 0, page: 1, limit: 50 });
  const [statuses, setStatuses] = useState([]);
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(new Set());
  const [modal, setModal] = useState(null); // {leadId, isNew}
  const [bulkStatus, setBulkStatus] = useState('');
  const [bulkAgent, setBulkAgent] = useState('');

  useEffect(() => {
    statusesAPI.list().then((r) => setStatuses(r.data));
    usersAPI.list({ role: 'telephonist' }).then((r) => setAgents(r.data)).catch(() => {});
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    leadsAPI.list({ ...filters, cycle, page })
      .then((r) => setData(r.data))
      .catch((err) => toast.error(errMsg(err)))
      .finally(() => setLoading(false));
  }, [filters, page, cycle]);

  // טעינה מחדש בכל שינוי סינון (עם השהיה קצרה לחיפוש)
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const setFilter = (k, v) => { setPage(1); setFilters((f) => ({ ...f, [k]: v })); };
  const resetFilters = () => { setPage(1); setFilters(BLANK_FILTERS); };

  const toggleSelect = (id) => {
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };
  const toggleAll = () => {
    setSelected((s) =>
      s.size === data.leads.length ? new Set() : new Set(data.leads.map((l) => l.id))
    );
  };

  const applyBulk = async () => {
    if (!selected.size || (!bulkStatus && !bulkAgent)) return;
    try {
      const payload = { ids: [...selected] };
      if (bulkStatus) payload.status_id = bulkStatus;
      if (bulkAgent && canAssign) payload.assigned_to = bulkAgent === 'none' ? null : bulkAgent;
      const r = await leadsAPI.bulk(payload);
      toast.success(`${r.data.updated} לידים עודכנו`);
      setSelected(new Set());
      setBulkStatus(''); setBulkAgent('');
      load();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };

  const bulkDelete = async () => {
    if (!selected.size) return;
    if (!window.confirm(`למחוק ${selected.size} לידים לצמיתות? פעולה זו אינה הפיכה.`)) return;
    try {
      const r = await leadsAPI.bulkDelete([...selected]);
      toast.success(`${r.data.deleted} לידים נמחקו`);
      setSelected(new Set());
      load();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };

  const removeLead = async (id, e) => {
    e.stopPropagation();
    if (!window.confirm('למחוק את הליד?')) return;
    try {
      await leadsAPI.remove(id);
      toast.success('הליד נמחק');
      load();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };

  const totalPages = Math.ceil(data.total / data.limit) || 1;
  const fmt = (d) => d ? new Date(d).toLocaleDateString('he-IL') : '—';
  const fmtTime = (d) => d
    ? new Date(d).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : '—';

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">{title}</div>
          <div className="page-subtitle">
            {data.total} לידים{isPrev ? PREV_NOTE[cycle] : ' במערכת'}
          </div>
        </div>
        {!isPrev && (
          <button className="btn btn-primary" onClick={() => setModal({ isNew: true })}>
            + ליד חדש
          </button>
        )}
      </div>

      {/* סרגל חיפוש וסינון */}
      <div className="filter-bar">
        <div className="field search-box">
          <label>חיפוש</label>
          <input className="input" placeholder="שם, מייל או טלפון (גם חלקי)..."
            value={filters.q} onChange={(e) => setFilter('q', e.target.value)} />
        </div>
        <div className="field">
          <label>סטטוס</label>
          <select className="select" value={filters.status_id}
            onChange={(e) => setFilter('status_id', e.target.value)}>
            <option value="">הכל</option>
            {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        {canAssign && (
          <div className="field">
            <label>טלפן</label>
            <select className="select" value={filters.assigned_to}
              onChange={(e) => setFilter('assigned_to', e.target.value)}>
              <option value="">הכל</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        )}
        <div className="field">
          <label>תצוגה</label>
          <select className="select" value={filters.is_customer}
            onChange={(e) => setFilter('is_customer', e.target.value)}>
            <option value="false">לידים פתוחים</option>
            <option value="">כולל לקוחות</option>
            <option value="true">לקוחות בלבד</option>
          </select>
        </div>
        <div className="field">
          <label>מתאריך</label>
          <input className="input" type="date" value={filters.date_from}
            onChange={(e) => setFilter('date_from', e.target.value)} />
        </div>
        <div className="field">
          <label>עד תאריך</label>
          <input className="input" type="date" value={filters.date_to}
            onChange={(e) => setFilter('date_to', e.target.value)} />
        </div>
        <div className="field">
          <label>מיון</label>
          <select className="select" value={filters.sort}
            onChange={(e) => setFilter('sort', e.target.value)}>
            <option value="created_desc">נרשם – חדש לישן</option>
            <option value="created_asc">נרשם – ישן לחדש</option>
            <option value="updated_desc">עודכן לאחרונה</option>
            <option value="name_asc">לפי שם</option>
          </select>
        </div>
        <div className="row">
          <label className="checkbox-row">
            <input type="checkbox" checked={filters.attended_webinar === 'true'}
              onChange={(e) => setFilter('attended_webinar', e.target.checked ? 'true' : '')} />
            וובינר
          </label>
          <label className="checkbox-row">
            <input type="checkbox" checked={filters.attended_open_day === 'true'}
              onChange={(e) => setFilter('attended_open_day', e.target.checked ? 'true' : '')} />
            יום פתוח
          </label>
        </div>
        <button className="btn btn-ghost" onClick={resetFilters}>נקה</button>
      </div>

      {/* סרגל עריכה מרובה */}
      {selected.size > 0 && (
        <div className="filter-bar" style={{ background: 'var(--green-light)' }}>
          <strong>{selected.size} נבחרו</strong>
          <select className="select" value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)}>
            <option value="">— שינוי סטטוס —</option>
            {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {canAssign && (
            <select className="select" value={bulkAgent} onChange={(e) => setBulkAgent(e.target.value)}>
              <option value="">— שיוך לטלפן —</option>
              <option value="none">ביטול שיוך</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          <button className="btn btn-primary" onClick={applyBulk}>החל</button>
          <button className="btn btn-danger" onClick={bulkDelete}>🗑️ מחק נבחרים</button>
          <button className="btn btn-ghost" onClick={() => setSelected(new Set())}>ביטול בחירה</button>
        </div>
      )}

      {/* טבלה */}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th><input type="checkbox"
                checked={data.leads.length > 0 && selected.size === data.leads.length}
                onChange={toggleAll} /></th>
              <th>שם</th>
              <th>מייל</th>
              <th>טלפון</th>
              <th>סטטוס</th>
              <th>טופס</th>
              <th>מקור</th>
              {canAssign && <th>טלפן</th>}
              <th>נרשם</th>
              <th>שעה</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={canAssign ? 11 : 10} className="table-empty">טוען...</td></tr>
            ) : data.leads.length === 0 ? (
              <tr><td colSpan={canAssign ? 11 : 10} className="table-empty">לא נמצאו לידים</td></tr>
            ) : data.leads.map((l, i) => (
              <tr key={l.id} className={selected.has(l.id) ? 'selected' : ''}
                onClick={() => setModal({ leadId: l.id })} style={{ cursor: 'pointer' }}>
                <td data-label="#" className="muted">{(page - 1) * data.limit + i + 1}</td>
                <td data-label="בחירה" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={selected.has(l.id)}
                    onChange={() => toggleSelect(l.id)} />
                </td>
                <td data-label="שם" style={{ fontWeight: 600 }}>
                  {l.name || '—'}
                  {l.duplicate_of && (
                    <span
                      style={{
                        display: 'inline-block',
                        marginInlineStart: 6,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: '#fef3c7',
                        color: '#92400e',
                        fontSize: 10,
                        fontWeight: 700,
                        border: '1px solid #fbbf24',
                      }}
                      title="שליחה חוזרת של לקוח קיים במערכת"
                    >
                      ⚠️ ליד כפול
                    </span>
                  )}
                </td>
                <td data-label="מייל" dir="ltr" style={{ textAlign: 'right' }}>{l.email || '—'}</td>
                <td data-label="טלפון" onClick={(e) => e.stopPropagation()}>
                  <div className="row" style={{ gap: 6 }}>
                    <span dir="ltr">{l.phone || '—'}</span>
                    {l.whatsapp && (
                      <a className="btn btn-sm btn-wa" href={`https://wa.me/${l.whatsapp}`}
                        target="_blank" rel="noreferrer" title="שליחת וואטסאפ">💬</a>
                    )}
                  </div>
                </td>
                <td data-label="סטטוס">
                  {l.status_name
                    ? <span className="badge" style={{ background: l.status_color }}>{l.status_name}</span>
                    : <span className="badge badge-soft">ללא</span>}
                </td>
                <td data-label="טופס">{l.form_name || '—'}</td>
                <td data-label="מקור">{l.utm_source || l.source || '—'}</td>
                {canAssign && <td data-label="טלפן">{l.assigned_to_name || <span className="muted">לא משויך</span>}</td>}
                <td data-label="נרשם">{fmt(l.created_at)}</td>
                <td data-label="שעה">{fmtTime(l.created_at)}</td>
                <td data-label="פעולות" onClick={(e) => e.stopPropagation()}>
                  <button className="btn btn-sm btn-danger" title="מחיקה"
                    onClick={(e) => removeLead(l.id, e)}>🗑️</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="pagination">
          <button className="btn btn-sm" disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}>הקודם</button>
          <span>עמוד {page} מתוך {totalPages}</span>
          <button className="btn btn-sm" disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}>הבא</button>
        </div>
      )}

      {modal && (
        <LeadModal
          leadId={modal.leadId}
          isNew={!!modal.isNew}
          statuses={statuses}
          agents={agents}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); load(); }}
        />
      )}
    </div>
  );
}
