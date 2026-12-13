import { useState, useEffect } from 'react';
import { usersAPI, errMsg } from '../api';
import { useToast } from '../components/Toast.jsx';
import { ROLE_LABELS, useAuth } from '../auth.jsx';

const EMPTY = { name: '', email: '', password: '', confirm: '', role: 'telephonist', phone: '' };

export default function Users() {
  const toast = useToast();
  const { user: me } = useAuth();
  const [list, setList] = useState([]);
  const [modal, setModal] = useState(null); // {form, editId}

  const load = () => usersAPI.list().then((r) => setList(r.data));
  useEffect(() => { load(); }, []);

  const openNew = () => setModal({ editId: null, form: { ...EMPTY } });
  // הקפאה מנוהלת בנפרד דרך toggleFreeze כדי לא לשמור ערך מיושן בשמירה רגילה.
  const openEdit = (u) => setModal({
    editId: u.id,
    form: {
      name: u.name, email: u.email, password: '', confirm: '', role: u.role,
      phone: u.phone || '', is_active: u.is_active,
    },
  });

  const toggleFreeze = async (u) => {
    const turningOn = !u.is_frozen;
    let until = '';
    let reason = '';
    if (turningOn) {
      until = window.prompt(
        `הקפאה של ${u.name}.\nתאריך הפשרה אוטומטי (YYYY-MM-DD) - השאר ריק להקפאה ללא מועד:`,
        ''
      );
      if (until === null) return; // משתמש ביטל
      reason = window.prompt('סיבה (חופשה / מחלה / אחר):', 'חופשה') || '';
    } else {
      if (!window.confirm(`להפשיר את ${u.name} ולהחזיר לחלוקה האוטומטית?`)) return;
    }
    try {
      await usersAPI.freeze(u.id, turningOn, until || null, reason);
      toast.success(turningOn ? `🥶 ${u.name} הוקפא` : `🔥 ${u.name} הופשר`);
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const save = async () => {
    const { editId } = modal;
    const { confirm, ...form } = modal.form;
    if (form.password || confirm || !editId) {
      if (form.password.length < 6) return toast.error('הסיסמה חייבת להכיל לפחות 6 תווים');
      if (form.password !== confirm) return toast.error('הסיסמאות אינן תואמות');
    }
    if (editId && form.password) {
      const who = editId === me.id ? 'החשבון שלך' : form.name;
      if (!window.confirm(
        `להחליף את הסיסמה של ${who} (${form.email})?\n\n` +
        'הסיסמה הקודמת תפסיק לעבוד לכל מי שמשתמש בחשבון הזה.'
      )) return;
    }
    try {
      if (editId) {
        const payload = { ...form };
        if (!payload.password) delete payload.password;
        await usersAPI.update(editId, payload);
        toast.success('המשתמש עודכן');
      } else {
        await usersAPI.create(form);
        toast.success('המשתמש נוצר');
      }
      setModal(null);
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const remove = async (u) => {
    if (!window.confirm(`למחוק את ${u.name}?`)) return;
    try {
      await usersAPI.remove(u.id);
      toast.success('נמחק');
      load();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const setF = (k, v) => setModal((m) => ({ ...m, form: { ...m.form, [k]: v } }));

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">משתמשים</div>
          <div className="page-subtitle">טלפנים, מנהלים ומשתמשי על</div>
        </div>
        <button className="btn btn-primary" onClick={openNew}>+ משתמש חדש</button>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>שם</th><th>מייל</th><th>תפקיד</th><th>טלפון</th><th>לידים</th><th>סטטוס</th><th></th></tr>
          </thead>
          <tbody>
            {list.map((u) => {
              const frozenActive = u.is_frozen &&
                (!u.frozen_until || new Date(u.frozen_until) >= new Date().setHours(0,0,0,0));
              return (
                <tr key={u.id}>
                  <td data-label="שם"><strong>{u.name}</strong></td>
                  <td data-label="מייל" dir="ltr">{u.email}</td>
                  <td data-label="תפקיד"><span className="role-pill">{ROLE_LABELS[u.role]}</span></td>
                  <td data-label="טלפון" dir="ltr">{u.phone || '—'}</td>
                  <td data-label="לידים">{u.leads_count}</td>
                  <td data-label="סטטוס">
                    {!u.is_active ? '— מושבת —'
                      : frozenActive ? (
                        <span title={u.frozen_reason || ''}>
                          ❄️ מוקפא
                          {u.frozen_until ? ` עד ${String(u.frozen_until).slice(0, 10)}` : ''}
                        </span>
                      ) : '✓ פעיל'}
                  </td>
                  <td data-label="פעולות">
                    <div className="row">
                      <button className="btn btn-sm" onClick={() => openEdit(u)}>עריכה</button>
                      {(u.role === 'telephonist' || u.role === 'team_lead') && (
                        <button className="btn btn-sm" onClick={() => toggleFreeze(u)}
                          title={frozenActive ? 'הפשרה' : 'הקפאה זמנית'}>
                          {frozenActive ? '🔥 הפשר' : '❄️ הקפא'}
                        </button>
                      )}
                      <button className="btn btn-sm btn-danger" onClick={() => remove(u)}>מחק</button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {modal && (
        <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && setModal(null)}>
          <div className="modal" style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <h3>{modal.editId ? 'עריכת משתמש' : 'משתמש חדש'}</h3>
              <button className="modal-close" onClick={() => setModal(null)}>×</button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>שם מלא</label>
                <input className="input" value={modal.form.name}
                  onChange={(e) => setF('name', e.target.value)} />
              </div>
              <div className="field">
                <label>כתובת מייל</label>
                <input className="input" dir="ltr" value={modal.form.email}
                  onChange={(e) => setF('email', e.target.value)} />
              </div>
              <div className="form-row">
                <div className="field">
                  <label>תפקיד</label>
                  <select className="select" value={modal.form.role}
                    onChange={(e) => setF('role', e.target.value)}>
                    <option value="telephonist">טלפן</option>
                    <option value="team_lead">אחראי טלפנים</option>
                    <option value="manager">מנהל</option>
                    <option value="super_admin">משתמש על</option>
                  </select>
                </div>
                <div className="field">
                  <label>טלפון</label>
                  <input className="input" dir="ltr" value={modal.form.phone}
                    onChange={(e) => setF('phone', e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label>{modal.editId ? 'סיסמה חדשה (אופציונלי)' : 'סיסמה'}</label>
                <input className="input" type="text" dir="ltr" autoComplete="off"
                  value={modal.form.password}
                  onChange={(e) => setF('password', e.target.value)}
                  placeholder={modal.editId ? 'להשארה ריקה ללא שינוי' : ''} />
              </div>
              {(!modal.editId || modal.form.password) && (
                <div className="field">
                  <label>אימות סיסמה</label>
                  <input className="input" type="text" dir="ltr" autoComplete="off"
                    value={modal.form.confirm}
                    onChange={(e) => setF('confirm', e.target.value)} />
                  {modal.form.confirm && modal.form.confirm !== modal.form.password && (
                    <div className="error-msg" style={{ marginTop: 6 }}>הסיסמאות אינן תואמות</div>
                  )}
                  {modal.editId && (
                    <p className="hint">
                      ⚠️ הסיסמה הקודמת תפסיק לעבוד לכל מי שמשתמש בחשבון הזה.
                    </p>
                  )}
                </div>
              )}
              {modal.editId && (
                <>
                  <label className="checkbox-row">
                    <input type="checkbox" checked={modal.form.is_active}
                      onChange={(e) => setF('is_active', e.target.checked)} />
                    משתמש פעיל
                  </label>
                  <p className="hint" style={{ marginTop: 6, fontSize: 12 }}>
                    ⚠️ ביטול הסימון <strong>חוסם כניסה</strong> למערכת. כדי להוציא טלפן זמנית
                    מחלוקת הלידים <strong>בלי</strong> לחסום כניסה — השאר מסומן והשתמש בכפתור
                    ❄️ <strong>הקפא</strong> בטבלה.
                  </p>
                </>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn btn-primary" onClick={save}>שמירה</button>
              <button className="btn" onClick={() => setModal(null)}>ביטול</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
