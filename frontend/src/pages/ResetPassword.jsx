import { useState } from 'react';
import { Link } from 'react-router-dom';
import { authAPI, errMsg } from '../api';

export default function ResetPassword() {
  const token = window.location.hash.slice(1);
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (next.length < 6) return setError('הסיסמה חייבת להכיל לפחות 6 תווים');
    if (next !== confirm) return setError('הסיסמאות אינן תואמות');
    setBusy(true);
    try {
      const r = await authAPI.resetPassword(token, next);
      setDone(r.data.message);
    } catch (err) { setError(errMsg(err)); }
    finally { setBusy(false); }
  };

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={submit}>
        <div className="login-logo">
          <div className="mark">ת</div>
          <h1>בחירת סיסמה חדשה</h1>
        </div>
        {error && <div className="error-msg" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
        {done ? <p role="status">{done}</p> : (
          <>
            <div className="field">
              <label htmlFor="new-password">סיסמה חדשה</label>
              <input id="new-password" className="input" type="password" dir="ltr"
                autoComplete="new-password" value={next}
                onChange={(e) => setNext(e.target.value)} required autoFocus />
            </div>
            <div className="field">
              <label htmlFor="confirm-password">אימות סיסמה</label>
              <input id="confirm-password" className="input" type="password" dir="ltr"
                autoComplete="new-password" value={confirm}
                onChange={(e) => setConfirm(e.target.value)} required />
            </div>
            <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center' }}
              disabled={busy}>{busy ? 'רגע...' : 'שמירת הסיסמה'}</button>
          </>
        )}
        <p style={{ textAlign: 'center', marginTop: 14, fontSize: 13 }}>
          <Link to="/login">חזרה לכניסה</Link>
        </p>
      </form>
    </div>
  );
}
