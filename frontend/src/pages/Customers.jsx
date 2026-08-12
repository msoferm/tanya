import { useState, useEffect, useCallback } from 'react';
import { leadsAPI, statusesAPI, usersAPI, errMsg } from '../api';
import { useAuth } from '../auth.jsx';
import { useToast } from '../components/Toast.jsx';
import LeadModal from '../components/LeadModal.jsx';

/**
 * מסך לקוחות - לידים שסומנו כ"רכשו" (is_customer=TRUE).
 * נראה דומה למסך לידים אבל ממוקד בלקוחות + עמודות ייעודיות.
 */
export default function Customers() {
  const { user } = useAuth();
  const toast = useToast();
  const canAssign = user.role !== 'telephonist';

  const [filters, setFilters] = useState({
    q: '', assigned_to: '', sort: 'purchased_desc',
  });
  const [data, setData] = useState({ leads: [], total: 0, page: 1, limit: 50 });
  const [statuses, setStatuses] = useState([]);
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState(null);

  useEffect(() => {
    statusesAPI.list().then((r) => setStatuses(r.data));
    if (canAssign) usersAPI.list({ role: 'telephonist' }).then((r) => setAgents(r.data)).catch(() => {});
  }, [canAssign]);

  const load = useCallback(() => {
    setLoading(true);
    leadsAPI.list({ ...filters, is_customer: 'true', page })
      .then((r) => setData(r.data))
      .catch((err) => toast.error(errMsg(err)))
      .finally(() => setLoading(false));
  }, [filters, page]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const setFilter = (k, v) => { setPage(1); setFilters((f) => ({ ...f, [k]: v })); };

  const openNew = () => setModal({ leadId: null, isNew: true, mode: 'customer' });
  const openEdit = (lead) => setModal({ leadId: lead.id, isNew: false, mode: 'customer' });
  const onSaved = () => { setModal(null); load(); };

  const removeLead = async (lead, e) => {
    e?.stopPropagation();
    if (!window.confirm(`למחוק את הלקוח ${lead.name || ''}?\nפעולה זו מוחקת לצמיתות את הליד, כולל היסטוריית עסקאות ותזכורות.`)) return;
    try {
      await leadsAPI.remove(lead.id);
      toast.success('נמחק');
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const totalPages = Math.max(1, Math.ceil(data.total / data.limit));

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">💎 לקוחות</div>
          <div className="page-subtitle">
            לידים שרכשו - סך הכל {data.total} לקוחות במערכת
          </div>
        </div>
        <button className="btn btn-primary" onClick={openNew}>+ לקוח חדש</button>
      </div>

      {/* סינון */}
      <div className="card">
        <div className="form-row">
          <div className="field" style={{ flex: 1 }}>
            <label>חיפוש</label>
            <input className="input" placeholder="שם, מייל או טלפון"
              value={filters.q} onChange={(e) => setFilter('q', e.target.value)} />
          </div>
          {canAssign && (
            <div className="field">
              <label>טלפן מטפל</label>
              <select className="select" value={filters.assigned_to}
                onChange={(e) => setFilter('assigned_to', e.target.value)}>
                <option value="">— כולם —</option>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          )}
          <div className="field">
            <label>מיון</label>
            <select className="select" value={filters.sort}
              onChange={(e) => setFilter('sort', e.target.value)}>
              <option value="purchased_desc">רכשו אחרונים (תאריך רכישה)</option>
              <option value="purchased_asc">רכשו ראשונים (תאריך רכישה)</option>
              <option value="created_desc">נרשמו אחרונים</option>
              <option value="created_asc">נרשמו ראשונים</option>
              <option value="updated_desc">עודכנו לאחרונה</option>
              <option value="name_asc">לפי שם</option>
            </select>
          </div>
        </div>
      </div>

      {/* טבלה */}
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>שם</th>
                <th>מייל</th>
                <th>טלפון</th>
                <th>קורס</th>
                <th>מחזור</th>
                <th title="כמה הלקוח שילם">שילם</th>
                <th>סטטוס לקוח</th>
                <th>תאריך רכישה</th>
                {canAssign && <th>טלפן מטפל</th>}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={canAssign ? 11 : 10} className="hint" style={{ padding: 24, textAlign: 'center' }}>טוען...</td></tr>
              ) : data.leads.length === 0 ? (
                <tr><td colSpan={canAssign ? 11 : 10} className="hint" style={{ padding: 24, textAlign: 'center' }}>
                  אין לקוחות במערכת עדיין. כשליד עובר לסטטוס "סגר/רכש" הוא מופיע כאן.
                </td></tr>
              ) : data.leads.map((l, i) => (
                <tr key={l.id} style={{ cursor: 'pointer' }} onClick={() => openEdit(l)}>
                  <td data-label="#" className="muted">{(page - 1) * data.limit + i + 1}</td>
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
                  <td data-label="מייל" dir="ltr">{l.email || '—'}</td>
                  <td data-label="טלפון" onClick={(e) => e.stopPropagation()}>
                    <div className="row" style={{ gap: 6 }}>
                      <span dir="ltr">{l.phone || '—'}</span>
                      {l.whatsapp && (
                        <a className="btn btn-sm btn-wa" href={`https://wa.me/${l.whatsapp}`}
                          target="_blank" rel="noreferrer" title="שליחת וואטסאפ">💬</a>
                      )}
                    </div>
                  </td>
                  <td data-label="קורס">{l.course_name || '—'}</td>
                  <td data-label="מחזור">{l.cycle || '—'}</td>
                  <td data-label="שילם" dir="ltr">
                    {l.amount_paid != null ? `₪${Number(l.amount_paid).toLocaleString('he-IL')}` : '—'}
                  </td>
                  <td data-label="סטטוס לקוח">{l.customer_status || '—'}</td>
                  <td data-label="תאריך רכישה">
                    {l.purchased_at
                      ? new Date(l.purchased_at).toLocaleDateString('he-IL')
                      : '—'}
                  </td>
                  {canAssign && (
                    <td data-label="טלפן">{l.assigned_to_name || '—'}</td>
                  )}
                  <td data-label="פעולות" onClick={(e) => e.stopPropagation()}>
                    <div className="row" style={{ gap: 4 }}>
                      <button className="btn btn-sm" onClick={() => openEdit(l)}>פתח</button>
                      <button className="btn btn-sm btn-danger"
                        title="מחיקה"
                        onClick={(e) => removeLead(l, e)}>🗑️</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="row" style={{ padding: 12, justifyContent: 'center', gap: 8 }}>
            <button className="btn btn-sm" disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}>הקודם</button>
            <span className="hint" style={{ alignSelf: 'center' }}>
              עמוד {page} מתוך {totalPages}
            </span>
            <button className="btn btn-sm" disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}>הבא</button>
          </div>
        )}
      </div>

      {modal && (
        <LeadModal
          leadId={modal.leadId}
          isNew={modal.isNew}
          mode={modal.mode}
          statuses={statuses}
          agents={agents}
          onClose={() => setModal(null)}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}
