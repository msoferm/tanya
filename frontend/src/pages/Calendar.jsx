import CalendarWidget from '../components/CalendarWidget.jsx';

/**
 * עמוד לוח שנה - זמין לכולם.
 * - אדמין/team_lead: רואה אירועים כללים + יוצר כללים/אישיים.
 * - טלפן: רואה אירועים כללים + האישיים שלו, יוצר רק אישיים.
 */
export default function Calendar() {
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">📅 לוח שנה</div>
          <div className="page-subtitle">
            אירועים כלליים שכולם רואים + אירועים אישיים שרק אתה רואה
          </div>
        </div>
      </div>
      <CalendarWidget />
    </div>
  );
}
