import { useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import Sidebar from './Sidebar.jsx';
import { ToastProvider } from './Toast.jsx';

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [navOpen, setNavOpen] = useState(false);
  const initials = (user.name || '?').trim().charAt(0);

  // מצב הקפאה פעיל: מוקפא וללא תאריך הפשרה שכבר חלף.
  const frozenActive = user.is_frozen &&
    (!user.frozen_until || new Date(user.frozen_until) >= new Date().setHours(0, 0, 0, 0));

  return (
    <ToastProvider>
      <div className="app-shell">
        <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
        {navOpen && <div className="sidebar-backdrop" onClick={() => setNavOpen(false)} />}

        <div className="main-area">
          <header className="topbar">
            <div className="topbar-left">
              <button className="hamburger" aria-label="תפריט"
                onClick={() => setNavOpen(true)}>☰</button>
              <div className="muted greeting">שלום, {user.name}</div>
            </div>
            <div className="topbar-user">
              <button className="btn btn-sm btn-ghost" onClick={() => navigate('/account')}>
                ⚙️<span className="btn-account-text"> החשבון שלי</span>
              </button>
              <button className="btn btn-sm" onClick={logout}>יציאה</button>
              <div className="avatar">{initials}</div>
            </div>
          </header>
          {frozenActive && (
            <div style={{
              background: '#eff6ff', borderInlineStart: '4px solid #3b82f6',
              color: '#1e3a8a', padding: '10px 16px', margin: '12px 16px 0',
              borderRadius: 8, fontSize: 13.5,
            }}>
              ❄️ החשבון שלך במצב <strong>מוקפא</strong> — אתה מחובר ויכול לעבוד כרגיל,
              אך לא תקבל לידים חדשים בחלוקה האוטומטית
              {user.frozen_until ? ` עד ${String(user.frozen_until).slice(0, 10)}` : ''}.
            </div>
          )}
          <Outlet />
        </div>
      </div>
    </ToastProvider>
  );
}
