import { useState } from 'react';
import { Link } from 'react-router-dom';
import { authAPI, errMsg } from '../api';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await authAPI.forgotPassword(email);
      setDone(r.data.message);
    } catch (err) { setError(errMsg(err)); }
    finally { setBusy(false); }
  };

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={submit}>
        <div className="login-logo">
          <div className="mark">ת</div>
          <h1>שכחתי סיסמה</h1>
        </div>
        {error && <div className="error-msg" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
        {done ? <p role="status">{done}</p> : (
          <>
            <div className="field">
              <label htmlFor="login-email">המייל שאיתו נכנסים למערכת</label>
              <input id="login-email" className="input" type="email" dir="ltr" value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@tanya.local" required autoFocus />
            </div>
            <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center' }}
              disabled={busy}>{busy ? 'רגע...' : 'שליחת בקשת איפוס'}</button>
          </>
        )}
        <p style={{ textAlign: 'center', marginTop: 14, fontSize: 13 }}>
          <Link to="/login">חזרה לכניסה</Link>
        </p>
      </form>
    </div>
  );
}
