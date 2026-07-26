import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * דף תוצאה שנטען בתוך ה-iframe של CardCom אחרי סיום סליקה.
 * תפקידו היחיד: לעדכן את חלון ה-CRM (parent) ש-הסליקה הסתיימה, דרך postMessage.
 * אין כאן layout/sidebar - רק הודעה קצרה שמופיעה בתוך ה-iframe לרגע.
 */
export default function PaymentResult({ status }) {
  const [params] = useSearchParams();
  const txId = params.get('tx');

  useEffect(() => {
    // שולח הודעה לחלון האב (PaymentModal ב-CRM)
    if (window.parent && window.parent !== window) {
      try {
        window.parent.postMessage({
          type: 'cardcom-payment-result',
          status,
          transactionId: txId ? parseInt(txId, 10) : null,
        }, '*');
      } catch (_) { /* same-origin or cross-origin - לא משנה כאן */ }
    }
  }, [status, txId]);

  const ok = status === 'success';
  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: ok ? '#f0fdf4' : '#fef2f2',
      padding: 20,
    }}>
      <div style={{
        background: '#fff',
        borderRadius: 12,
        padding: '32px 40px',
        textAlign: 'center',
        maxWidth: 420,
        boxShadow: '0 10px 30px rgba(0,0,0,0.08)',
        borderTop: `4px solid ${ok ? 'rgb(7,153,101)' : '#dc2626'}`,
      }}>
        <div style={{ fontSize: 48, marginBottom: 12 }}>{ok ? '🎉' : '❌'}</div>
        <h2 style={{
          color: ok ? 'rgb(7,153,101)' : '#dc2626',
          marginBottom: 12,
          fontSize: 22,
        }}>
          {ok ? 'התשלום עבר בהצלחה' : 'התשלום לא הושלם'}
        </h2>
        <p style={{ color: '#4b5563', lineHeight: 1.6 }}>
          {ok
            ? 'הקבלה נשלחה אליך במייל. הסוכן ימשיך איתך מכאן.'
            : 'תוכל לנסות שוב או לפנות אלינו בכל שאלה.'}
        </p>
      </div>
    </div>
  );
}
