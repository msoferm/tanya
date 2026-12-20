import { useState, useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth, ROLE_LABELS } from '../auth.jsx';
import { messagesAPI } from '../api';
import { useToast } from './Toast.jsx';
import NavIcon from './NavIcons.jsx';

// כל פריטי התפריט עם התפקידים שמורשים לראות אותם
const ALL = ['telephonist', 'team_lead', 'manager', 'super_admin'];
const MGMT = ['team_lead', 'manager', 'super_admin'];
const NAV = [
  { to: '/dashboard', icon: 'dashboard', label: 'דשבורד', roles: MGMT },
  { to: '/leads', icon: 'leads', label: 'לידים', roles: ALL },
  { to: '/leads-cycle8', icon: 'archive', label: 'לידים מחזור 8', short: 'מחזור 8', roles: ALL },
  { to: '/leads-cycle7', icon: 'archive', label: 'לידים מחזור 7', short: 'מחזור 7', roles: ALL },
  { to: '/customers', icon: 'gem', label: 'לקוחות', roles: ALL },
  { to: '/reminders', icon: 'alarm', label: 'תזכורות', roles: ALL },
  { to: '/calendar', icon: 'calendar', label: 'לוח שנה', roles: ALL },
  { to: '/messages', icon: 'mail', label: 'הודעות', roles: ALL, badge: 'unread' },
  { to: '/whatsapp-templates', icon: 'chat', label: 'תבניות וואטסאפ', short: 'וואטסאפ', roles: ALL },
  { to: '/reports', icon: 'chart', label: 'דוח ביצועים', short: 'ביצועים', roles: MGMT },
  { to: '/useful', icon: 'star', label: 'שימושי', roles: ALL },
  { to: '/work-hours', icon: 'clock', label: 'שעות עבודה', roles: ALL },
  { to: '/statuses', icon: 'tag', label: 'סטטוסים', roles: ['manager', 'super_admin'] },
  { to: '/users', icon: 'userCog', label: 'משתמשים', roles: ['super_admin'] },
  { to: '/import-export', icon: 'transfer', label: 'ייבוא / ייצוא', short: 'ייבוא/ייצוא', roles: ['super_admin'] },
  { to: '/settings', icon: 'sliders', label: 'הגדרות ואינטגרציות', short: 'הגדרות', roles: ['super_admin'] },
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
        <span className="brand-mark">ת</span>
        <span className="brand-name">אקדמיה לתניא</span>
        <button className="sidebar-x" aria-label="סגירה" onClick={onClose}>×</button>
      </div>
      <nav className="sidebar-nav">
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={onClose}
            title={item.label}
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            <span className="nav-icon">
              <NavIcon name={item.icon} />
              {item.badge === 'unread' && unread > 0 && (
                <span className="nav-badge">{unread > 99 ? '99+' : unread}</span>
              )}
            </span>
            <span className="nav-label nav-label-short">{item.short || item.label}</span>
            <span className="nav-label nav-label-full">{item.label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-footer">{ROLE_LABELS[user.role]}</div>
    </aside>
  );
}
