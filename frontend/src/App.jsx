import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import Login from './pages/Login.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Leads from './pages/Leads.jsx';
import Customers from './pages/Customers.jsx';
import Reminders from './pages/Reminders.jsx';
import Statuses from './pages/Statuses.jsx';
import Users from './pages/Users.jsx';
import ImportExport from './pages/ImportExport.jsx';
import Settings from './pages/Settings.jsx';
import Reports from './pages/Reports.jsx';
import PaymentResult from './pages/PaymentResult.jsx';
import WhatsAppTemplates from './pages/WhatsAppTemplates.jsx';
import Calendar from './pages/Calendar.jsx';
import Messages from './pages/Messages.jsx';
import Useful from './pages/Useful.jsx';
import WorkHours from './pages/WorkHours.jsx';

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return <div className="loading">טוען...</div>;
  }

  // עמוד הבית לפי תפקיד
  const home = user
    ? (user.role === 'telephonist' ? '/leads' : '/dashboard')
    : '/login';

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to={home} /> : <Login />} />

      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      {/* דפי תוצאת סליקה - נטענים בתוך iframe של CardCom, ללא layout/auth */}
      <Route path="/payment/success" element={<PaymentResult status="success" />} />
      <Route path="/payment/failed" element={<PaymentResult status="failed" />} />

      <Route element={<ProtectedRoute><Layout /></ProtectedRoute>}>
        <Route path="/" element={<Navigate to={home} />} />
        <Route path="/leads" element={<Leads />} />
        <Route path="/leads-cycle8" element={<Leads cycle="prev8" title="לידים מחזור 8" />} />
        <Route path="/leads-cycle7" element={<Leads cycle="prev7" title="לידים מחזור 7" />} />
        <Route path="/customers" element={<Customers />} />
        <Route path="/reminders" element={<Reminders />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/messages" element={<Messages />} />
        <Route path="/whatsapp-templates" element={<WhatsAppTemplates />} />
        <Route path="/useful" element={<Useful />} />
        <Route path="/work-hours" element={<WorkHours />} />
        <Route path="/account" element={<Settings />} />

        <Route element={<ProtectedRoute roles={['team_lead', 'manager', 'super_admin']} />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/reports" element={<Reports />} />
        </Route>

        <Route element={<ProtectedRoute roles={['manager', 'super_admin']} />}>
          <Route path="/statuses" element={<Statuses />} />
        </Route>

        <Route element={<ProtectedRoute roles={['super_admin']} />}>
          <Route path="/users" element={<Users />} />
          <Route path="/import-export" element={<ImportExport />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to={home} />} />
    </Routes>
  );
}
