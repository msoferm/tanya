import { useState, useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth, ROLE_LABELS } from '../auth.jsx';
import { messagesAPI } from '../api';
import { useToast } from './Toast.jsx';

// כל פריטי התפריט עם התפקידים שמורשים לראות אותם
const NAV = [
  { to: '/dashboard', icon: '📊', label: 'דשבורד', roles: ['team_lead', 'manager', 'super_admin'] },
  { to: '/leads', icon: '👥', label: 'לידים', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'] },
  { to: '/leads-cycle8', icon: '🗂️', label: 'לידים מחזור 8', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'] },
  { to: '/leads-cycle7', icon: '🗂️', label: 'לידים מחזור 7', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'] },
  { to: '/customers', icon: '💎', label: 'לקוחות', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'] },
  { to: '/reminders', icon: '⏰', label: 'תזכורות', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'] },
  { to: '/calendar', icon: '📅', label: 'לוח שנה', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'] },
  { to: '/messages', icon: '💌', label: 'הודעות', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'], badge: 'unread' },
  { to: '/whatsapp-templates', icon: '💬', label: 'תבניות וואטסאפ', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'] },
  { to: '/reports', icon: '📈', label: 'דוח ביצועים', roles: ['team_lead', 'manager', 'super_admin'] },
  { to: '/useful', icon: '⭐', label: 'שימושי', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'] },
  { to: '/work-hours', icon: '🕐', label: 'שעות עבודה', roles: ['telephonist', 'team_lead', 'manager', 'super_admin'] },
  { to: '/statuses', icon: '🏷️', label: 'סטטוסים', roles: ['manager', 'super_admin'] },
  { to: '/users', icon: '🧑‍💼', label: 'משתמשים', roles: ['super_admin'] },
  { to: '/import-export', icon: '📁', label: 'ייבוא / ייצוא', roles: ['super_admin'] },
  { to: '/settings', icon: '⚙️', label: 'הגדרות ואינטגרציות', roles: ['super_admin'] },
];

export default function Sidebar({ open, onClose }) {
  const { user } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const items = NAV.filter((n) => n.roles.includes(user.role));
  const [unread, setUnread] = useState(0);
  const prevUnread = useRef(null);  // null = טרם נטען (לא להציג טוסט בטעינה ראשונה)
  const isOnMessagesPage = location.pathname.startsWith('/messages');

  // רענון מונה + זיהוי הודעות חדשות → toast
  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      try {
        const r = await messagesAPI.unreadCount();
        if (!mounted) return;
        const newCount = r.data.count || 0;
        const prev = prevUnread.current;
        setUnread(newCount);

        // אם זה לא הטעינה הראשונה, ויש עלייה במונה, ולא בתוך עמוד ההודעות → toast
        if (prev !== null && newCount > prev && !isOnMessagesPage) {
          // לוקחים את השיחה עם הכי הרבה חדשות כדי להציג את השם
          try {
            const conv = await messagesAPI.conversations();
            const top = (conv.data || [])
              .filter((c) => Number(c.unread_count) > 0)
              .sort((a, b) => Number(b.unread_count) - Number(a.unread_count))[0];
            if (top) {
              const diff = newCount - prev;
              toast.info(`💌 ${diff === 1 ? 'הודעה חדשה' : `${diff} הודעות חדשות`} מ-${top.partner_name?.trim() || '?'}`);
            } else {
              toast.info(`💌 ${newCount - prev} הודעות חדשות`);
            }
          } catch (_) {
            toast.info('💌 הודעות חדשות התקבלו');
          }
        }
        prevUnread.current = newCount;
      } catch (_) {}
    };
    refresh();
    const t = setInterval(refresh, 30000);
    return () => { mounted = false; clearInterval(t); };
  }, [isOnMessagesPage]);

  return (
    <aside className={`sidebar ${open ? 'open' : ''}`}>
      <div className="sidebar-brand">
        <span className="dot" />
        <span>אקדמיה לתניא</span>
        <button className="sidebar-x" aria-label="סגירה" onClick={onClose}>×</button>
      </div>
      <nav className="sidebar-nav">
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={onClose}
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            <span className="nav-icon">{item.icon}</span>
            <span style={{ flex: 1 }}>{item.label}</span>
            {item.badge === 'unread' && unread > 0 && (
              <span style={{
                background: 'var(--red)', color: '#fff',
                borderRadius: 999, padding: '1px 7px',
                fontSize: 11, fontWeight: 700,
              }}>{unread}</span>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-footer">
        מערכת ניהול לידים<br />
        {ROLE_LABELS[user.role]}
      </div>
    </aside>
  );
}
