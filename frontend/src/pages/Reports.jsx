import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { reportsAPI, errMsg } from '../api';
import { useToast } from '../components/Toast.jsx';

const PERIODS = [
  { key: 'today', label: 'היום' },
  { key: 'week',  label: '7 ימים' },
  { key: 'month', label: '30 ימים' },
  { key: 'all',   label: 'הכל' },
];

/** ממיר זמן (שעות) לטקסט קצר: 0.4ש → "24 דק", 3.2ש → "3:12 שעות" */
function formatHours(h) {
  if (h == null) return '—';
  if (h < 1) return `${Math.round(h * 60)} דק'`;
  const hours = Math.floor(h);
  const mins = Math.round((h - hours) * 60);
  if (h >= 24) {
    const days = Math.floor(h / 24);
    const rem = Math.round(h - days * 24);
    return `${days} י׳ ${rem ? `+ ${rem} ש׳` : ''}`;
  }
  return `${hours}:${String(mins).padStart(2, '0')} ש׳`;
}

export default function Reports() {
  const toast = useToast();
  const navigate = useNavigate();
  const [period, setPeriod] = useState('month');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(null); // id של טלפן שפתחו פירוט

  useEffect(() => {
    setLoading(true);
    reportsAPI.telephonists(period)
      .then((r) => setData(r.data))
      .catch((err) => toast.error(errMsg(err)))
      .finally(() => setLoading(false));
  }, [period]);

  const drillDown = (userId) => {
    navigate(`/leads?assigned_to=${userId}`);
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">📊 דוח ביצועים לטלפן</div>
          <div className="page-subtitle">
            לידים שהתקבלו, יחס המרה, זמן תגובה ראשון, תזכורות
          </div>
        </div>
        <div className="row">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              className={`btn ${period === p.key ? 'btn-primary' : ''}`}
              onClick={() => setPeriod(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {loading && <div className="card hint">טוען...</div>}

      {data && !loading && (
        <>
          {/* סיכום כללי לטווח */}
          <div className="row" style={{ gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
            <SummaryTile label="סך הכל לידים" value={data.totals.leads} />
            <SummaryTile label="סגירות" value={data.totals.conversions} highlight />
            <SummaryTile label="יחס המרה" value={`${data.totals.conversion_rate}%`} />
            <SummaryTile
              label="טלפנים פעילים"
              value={data.telephonists.filter((t) => !t.is_frozen).length}
              note={data.telephonists.filter((t) => t.is_frozen).length > 0
                ? `(${data.telephonists.filter((t) => t.is_frozen).length} מוקפאים)`
                : ''}
            />
          </div>

          {data.telephonists.length === 0 ? (
            <div className="card hint">אין טלפנים במערכת.</div>
          ) : (
            <div className="card" style={{ padding: 0 }}>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>טלפן</th>
                      <th title="לידים שנכנסו בטווח הנבחר">לידים בטווח</th>
                      <th title="לידים שהפכו ללקוח (is_customer=TRUE או סטטוס סגירה)">סגירות</th>
                      <th title="סגירות חלקי לידים בטווח">יחס המרה</th>
                      <th title="זמן ממוצע מהיווצרות הליד עד הפעולה הראשונה של הטלפן">
                        זמן תגובה ממוצע
                      </th>
                      <th>תזכורות</th>
                      <th title="לידים שהשתתפו בוובינר ועברו לטלפן זה">וובינר</th>
                      <th title="לידים שהשתתפו ביום פתוח ועברו לטלפן זה">יום פתוח</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.telephonists.map((t) => {
                      const isOpen = expanded === t.id;
                      return (
                        <>
                          <tr key={t.id}>
                            <td data-label="טלפן">
                              <strong>{t.name}</strong>
                              {t.is_frozen && (
                                <span className="hint" style={{ marginInlineStart: 8 }}>
                                  ❄️ מוקפא
                                  {t.frozen_until ? ` עד ${String(t.frozen_until).slice(0, 10)}` : ''}
                                </span>
                              )}
                            </td>
                            <td data-label="לידים בטווח">
                              <strong style={{ fontSize: 16 }}>{t.leads_in_period}</strong>
                              {t.leads_total !== t.leads_in_period && (
                                <span className="hint" style={{ marginInlineStart: 6 }}>
                                  / {t.leads_total} סה"כ
                                </span>
                              )}
                            </td>
                            <td data-label="סגירות">{t.conversions}</td>
                            <td data-label="יחס המרה">
                              <ConversionPill rate={t.conversion_rate} />
                            </td>
                            <td data-label="זמן תגובה">
                              {formatHours(t.avg_response_hours)}
                              {t.leads_touched > 0 && (
                                <span className="hint" style={{ marginInlineStart: 6, fontSize: 11 }}>
                                  ({t.leads_touched} לידים)
                                </span>
                              )}
                            </td>
                            <td data-label="תזכורות">
                              {t.reminders_set === 0 ? '—' : (
                                <span>
                                  {t.reminders_done}/{t.reminders_set}
                                </span>
                              )}
                            </td>
                            <td data-label="וובינר">{t.webinar_count || '—'}</td>
                            <td data-label="יום פתוח">{t.open_day_count || '—'}</td>
                            <td data-label="פעולות">
                              <div className="row">
                                {t.status_counts.length > 0 && (
                                  <button className="btn btn-sm"
                                    onClick={() => setExpanded(isOpen ? null : t.id)}>
                                    {isOpen ? 'סגור' : 'פירוט'}
                                  </button>
                                )}
                                <button className="btn btn-sm btn-dark"
                                  onClick={() => drillDown(t.id)}>
                                  הצג לידים
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isOpen && (
                            <tr key={`${t.id}-detail`}>
                              <td colSpan={9} style={{ background: 'var(--gray-50)' }}>
                                <div className="hint" style={{ fontWeight: 600, marginBottom: 8 }}>
                                  פיזור הלידים בטווח לפי סטטוס:
                                </div>
                                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                                  {t.status_counts.map((s) => (
                                    <span key={s.status}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 6,
                                        padding: '4px 10px',
                                        borderRadius: 999,
                                        background: '#fff',
                                        border: `1px solid ${s.color}`,
                                        color: s.color,
                                        fontSize: 13,
                                      }}>
                                      <span style={{
                                        width: 8, height: 8, borderRadius: '50%',
                                        background: s.color,
                                      }} />
                                      {s.status}: <strong>{s.count}</strong>
                                    </span>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="hint" style={{ marginTop: 12, fontSize: 12 }}>
            💡 <strong>זמן תגובה</strong> מחושב לפי הפעולה הראשונה שהטלפן עשה על הליד (עריכה, שינוי סטטוס, תזכורת).
            לידים שטרם נגעו בהם לא נכללים בממוצע.
          </div>
        </>
      )}
    </div>
  );
}

function SummaryTile({ label, value, highlight, note }) {
  return (
    <div className="card" style={{
      flex: '1 1 180px',
      minWidth: 180,
      padding: '14px 18px',
      borderInlineStart: highlight ? '3px solid var(--green)' : '3px solid transparent',
    }}>
      <div className="hint" style={{ fontSize: 12, marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: highlight ? 'var(--green)' : 'var(--black)' }}>
        {value}
      </div>
      {note && <div className="hint" style={{ fontSize: 11, marginTop: 2 }}>{note}</div>}
    </div>
  );
}

function ConversionPill({ rate }) {
  let color = 'var(--gray-500)';
  if (rate >= 20) color = 'var(--green)';
  else if (rate >= 10) color = '#0ea5e9';
  else if (rate >= 5) color = 'var(--amber)';
  else if (rate > 0) color = '#dc2626';

  return (
    <span style={{
      display: 'inline-block', padding: '2px 10px', borderRadius: 999,
      background: `${color}22`, color, fontWeight: 600, fontSize: 13,
    }}>
      {rate}%
    </span>
  );
}
