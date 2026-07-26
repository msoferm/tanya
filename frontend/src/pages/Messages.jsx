import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { messagesAPI, usersAPI, errMsg } from '../api';
import { useAuth } from '../auth.jsx';
import { useToast } from '../components/Toast.jsx';

/**
 * עמוד הודעות פנימיות. שמאל: רשימת שיחות. ימין: שיחה נבחרת.
 * תומך גם ב-?to=USER_ID או ?to=USER_ID&lead=LEAD_ID להתחלת שיחה חדשה.
 */
export default function Messages() {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const initialTo = searchParams.get('to') ? parseInt(searchParams.get('to'), 10) : null;
  const initialLead = searchParams.get('lead') ? parseInt(searchParams.get('lead'), 10) : null;

  const [conversations, setConversations] = useState([]);
  const [activeUserId, setActiveUserId] = useState(initialTo);
  const [activePartner, setActivePartner] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [draftLeadId, setDraftLeadId] = useState(initialLead);
  const [users, setUsers] = useState([]);
  const [newRecipient, setNewRecipient] = useState(false);
  const messagesEndRef = useRef(null);

  const loadConversations = useCallback(async () => {
    try {
      const r = await messagesAPI.conversations();
      setConversations(r.data);
      // אם יש פרטנר פעיל - עדכן את ה-active partner
      if (activeUserId) {
        const conv = r.data.find((c) => c.partner_id === activeUserId);
        if (conv) {
          setActivePartner({ id: conv.partner_id, name: conv.partner_name, role: conv.partner_role });
        }
      }
    } catch (err) { toast.error(errMsg(err)); }
  }, [activeUserId]);

  const loadMessages = useCallback(async () => {
    if (!activeUserId) return;
    try {
      const r = await messagesAPI.withUser(activeUserId);
      setMessages(r.data);
      // סימון כנקראו
      await messagesAPI.markRead(activeUserId);
      // רענון הרשימה כדי לאפס את הסיכום של "לא נקראו"
      loadConversations();
    } catch (err) { toast.error(errMsg(err)); }
  }, [activeUserId]);

  useEffect(() => { loadConversations(); }, []);
  useEffect(() => { loadMessages(); }, [activeUserId]);

  // טעינת רשימת המשתמשים פעם אחת (לבחירת נמען חדש)
  useEffect(() => {
    usersAPI.list().then((r) => {
      // טלפן יכול לקבל רק טלפנים. מנהל+ - את כולם.
      setUsers(r.data.filter((u) => u.id !== user.id && u.is_active));
    }).catch(() => {
      // אם אין הרשאה, fallback לטלפנים בלבד
      usersAPI.list({ role: 'telephonist' }).then((r) => {
        setUsers(r.data.filter((u) => u.id !== user.id && u.is_active));
      }).catch(() => {});
    });
  }, [user.id]);

  // טעינת פרטי הפרטנר אם הגענו מ-?to=ID
  useEffect(() => {
    if (initialTo && !activePartner) {
      usersAPI.list().then((r) => {
        const u = r.data.find((x) => x.id === initialTo);
        if (u) setActivePartner({ id: u.id, name: u.name, role: u.role });
      }).catch(() => {
        usersAPI.list({ role: 'telephonist' }).then((r) => {
          const u = r.data.find((x) => x.id === initialTo);
          if (u) setActivePartner({ id: u.id, name: u.name, role: u.role });
        }).catch(() => {});
      });
    }
  }, [initialTo]);

  // גלילה לתחתית כשהודעה חדשה נוספת
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // רענון אוטומטי כל 20 שניות
  useEffect(() => {
    const t = setInterval(() => {
      loadConversations();
      if (activeUserId) loadMessages();
    }, 20000);
    return () => clearInterval(t);
  }, [activeUserId]);

  const openConversation = (conv) => {
    setActiveUserId(conv.partner_id);
    setActivePartner({ id: conv.partner_id, name: conv.partner_name, role: conv.partner_role });
    setNewRecipient(false);
    setDraftLeadId(null);
    setSearchParams({ to: String(conv.partner_id) });
  };

  const send = async () => {
    if (!draft.trim() || !activeUserId) return;
    try {
      await messagesAPI.send({
        to_user_id: activeUserId,
        body: draft.trim(),
        lead_id: draftLeadId || null,
      });
      setDraft('');
      setDraftLeadId(null);
      loadMessages();
      loadConversations();
    } catch (err) { toast.error(errMsg(err)); }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const startNew = () => {
    setActiveUserId(null);
    setActivePartner(null);
    setMessages([]);
    setNewRecipient(true);
    setSearchParams({});
  };

  const pickRecipient = (u) => {
    setActiveUserId(u.id);
    setActivePartner(u);
    setNewRecipient(false);
    setSearchParams({ to: String(u.id) });
  };

  const fmt = (d) => {
    const date = new Date(d);
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    return isToday
      ? date.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="page" style={{ paddingBottom: 0 }}>
      <div className="page-header">
        <div>
          <div className="page-title">💌 הודעות פנימיות</div>
          <div className="page-subtitle">תקשורת בין הצוות, כולל קישור הודעות ללידים ספציפיים</div>
        </div>
        <button className="btn btn-primary" onClick={startNew}>+ הודעה חדשה</button>
      </div>

      <div className="card" style={{ padding: 0, height: 'calc(100vh - 200px)', minHeight: 500, display: 'flex' }}>
        {/* רשימת שיחות */}
        <div style={{
          width: 300, borderInlineEnd: '1px solid var(--gray-200)',
          overflowY: 'auto', flexShrink: 0,
        }}>
          {conversations.length === 0 && !newRecipient && (
            <div className="hint" style={{ padding: 16, textAlign: 'center' }}>
              עדיין אין הודעות.
              <br />לחץ "+ הודעה חדשה" כדי להתחיל.
            </div>
          )}
          {conversations.map((c) => (
            <div key={c.partner_id}
              onClick={() => openConversation(c)}
              style={{
                padding: 12,
                borderBottom: '1px solid var(--gray-100)',
                cursor: 'pointer',
                background: activeUserId === c.partner_id ? 'var(--green-light)' : '#fff',
              }}
              onMouseEnter={(e) => {
                if (activeUserId !== c.partner_id) e.currentTarget.style.background = '#f9fafb';
              }}
              onMouseLeave={(e) => {
                if (activeUserId !== c.partner_id) e.currentTarget.style.background = '#fff';
              }}>
              <div className="spread">
                <strong>{c.partner_name?.trim() || '?'}</strong>
                {Number(c.unread_count) > 0 && (
                  <span style={{
                    background: 'var(--red)', color: '#fff',
                    borderRadius: 999, padding: '1px 8px',
                    fontSize: 11, fontWeight: 700,
                  }}>{c.unread_count}</span>
                )}
              </div>
              <div className="hint" style={{
                marginTop: 4, fontSize: 12,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {c.last_from === user.id && <span>אתה: </span>}
                {c.last_body}
              </div>
              <div className="hint" style={{ fontSize: 10, marginTop: 2 }}>
                {fmt(c.last_at)}
              </div>
            </div>
          ))}
        </div>

        {/* אזור השיחה */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {newRecipient ? (
            <div style={{ padding: 24 }}>
              <div className="card-title">בחר נמען להתחלת שיחה</div>
              <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                {users.map((u) => (
                  <button key={u.id} className="btn"
                    onClick={() => pickRecipient(u)}>
                    {u.name?.trim() || '?'}
                  </button>
                ))}
              </div>
            </div>
          ) : !activePartner ? (
            <div className="hint" style={{ padding: 40, textAlign: 'center', fontSize: 14 }}>
              👈 בחר שיחה מהרשימה או התחל חדשה
            </div>
          ) : (
            <>
              <div style={{
                padding: 12, borderBottom: '1px solid var(--gray-200)',
                display: 'flex', alignItems: 'center', gap: 8,
              }}>
                <strong>{activePartner.name?.trim() || '?'}</strong>
              </div>

              <div style={{ flex: 1, overflowY: 'auto', padding: 16, background: '#fafafa' }}>
                {messages.length === 0 && (
                  <div className="hint" style={{ textAlign: 'center', padding: 20 }}>
                    אין הודעות עדיין. כתוב את הראשונה למטה ⬇️
                  </div>
                )}
                {messages.map((m) => {
                  const isMe = m.from_user_id === user.id;
                  return (
                    <div key={m.id} style={{
                      display: 'flex',
                      justifyContent: isMe ? 'flex-start' : 'flex-end',
                      marginBottom: 8,
                    }}>
                      <div style={{
                        maxWidth: '70%',
                        background: isMe ? 'var(--green)' : '#fff',
                        color: isMe ? '#fff' : 'inherit',
                        padding: '8px 12px',
                        borderRadius: 12,
                        boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
                      }}>
                        {m.lead_name && (
                          <div style={{
                            fontSize: 11,
                            opacity: 0.85,
                            marginBottom: 4,
                            padding: '2px 6px',
                            background: isMe ? 'rgba(255,255,255,0.2)' : 'var(--green-light)',
                            color: isMe ? '#fff' : 'var(--green)',
                            borderRadius: 4,
                            display: 'inline-block',
                            cursor: 'pointer',
                          }}
                            onClick={() => navigate(`/leads?q=${encodeURIComponent(m.lead_name)}`)}
                            title="פתח את הליד">
                            🔗 על הליד: {m.lead_name}
                          </div>
                        )}
                        <div style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{m.body}</div>
                        <div style={{
                          fontSize: 10, opacity: 0.7, marginTop: 4,
                          textAlign: isMe ? 'start' : 'end',
                        }}>
                          {fmt(m.created_at)}
                          {isMe && m.read_at && ' · נקרא ✓✓'}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              <div style={{ padding: 12, borderTop: '1px solid var(--gray-200)' }}>
                {draftLeadId && (
                  <div className="hint" style={{
                    marginBottom: 6, padding: '4px 8px',
                    background: 'var(--green-light)', color: 'var(--green)',
                    borderRadius: 4, display: 'inline-block',
                  }}>
                    🔗 קושר לליד #{draftLeadId}
                    <button onClick={() => setDraftLeadId(null)}
                      style={{
                        background: 'none', border: 'none', cursor: 'pointer',
                        color: 'inherit', marginInlineStart: 6, fontSize: 14,
                      }}>✕</button>
                  </div>
                )}
                <div className="row" style={{ alignItems: 'end' }}>
                  <textarea className="textarea" rows={2}
                    placeholder="כתוב הודעה... (Enter לשליחה, Shift+Enter לשורה חדשה)"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={onKeyDown}
                    style={{ flex: 1, resize: 'vertical', minHeight: 50 }} />
                  <button className="btn btn-primary" onClick={send} disabled={!draft.trim()}>
                    שלח
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
