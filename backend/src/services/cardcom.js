/**
 * אינטגרציה עם CardCom - LowProfile API v11 (iFrame + Hosted Page).
 *
 * תיעוד: https://kb.cardcom.solutions/article/api-rest-v11
 *
 * Flow:
 *   1. createLowProfile() קוראת ל-CardCom עם הסכום, מקבלת LowProfileId + URL.
 *   2. הטלפן משבץ את ה-URL ב-iframe או שולח כקישור ללקוח.
 *   3. בהצלחה, CardCom שולחים POST ל-WebHookUrl שלנו.
 *   4. אנחנו מאמתים את ההצלחה בקריאה חוזרת ל-getLpResult() (לא סומכים על הbody).
 */
const axios = require('axios');
const config = require('../config');

const BASE_URL = 'https://secure.cardcom.solutions/api/v11';

function client() {
  if (!config.cardcom.enabled) {
    throw new Error('CardCom לא מוגדר - מלאו CARDCOM_TERMINAL/API_NAME/API_PASSWORD');
  }
  return axios.create({
    baseURL: BASE_URL,
    timeout: 20000,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** בסיס שמופיע בכל קריאה - מזהי טרמינל ו-API */
function authPayload() {
  return {
    TerminalNumber: config.cardcom.terminalNumber,
    ApiName: config.cardcom.apiName,
  };
}

/**
 * יוצר עסקה חדשה ומחזיר ה-URL לסליקה ב-iFrame.
 *
 * @param {object} args
 * @param {number} args.amount         סכום בש"ח (יומר לאגורות פנימית)
 * @param {number} args.numPayments    1-X תשלומים
 * @param {string} args.description    תיאור לחשבונית/קבלה
 * @param {object} args.customer       { name, email, phone }
 * @param {string} args.returnValue    מזהה שלנו (transaction_id) שיחזור ב-webhook
 * @param {string} args.webhookUrl
 * @param {string} args.successUrl
 * @param {string} args.failedUrl
 * @param {boolean} args.createInvoice האם להפיק חשבונית מס/קבלה אוטומטית
 */
async function createLowProfile(args) {
  const {
    amount, numPayments = 1, description, customer = {},
    returnValue, webhookUrl, successUrl, failedUrl, createInvoice,
  } = args;

  if (!amount || amount <= 0) throw new Error('סכום עסקה חייב להיות חיובי');

  const body = {
    ...authPayload(),
    ApiPassword: config.cardcom.apiPassword,
    Operation: 'ChargeOnly',
    Amount: Number(amount),
    ReturnValue: String(returnValue),
    Language: 'he',
    ISOCoinId: 1, // 1 = ILS
    MaxNumOfPayments: Math.min(numPayments, config.cardcom.maxPayments),
    MinNumOfPayments: 1,
    WebHookUrl: webhookUrl,
    SuccessRedirectUrl: successUrl,
    FailedRedirectUrl: failedUrl,
    ProductName: description || 'תשלום',
    UIDefinition: {
      IsHideCardOwnerName: false,
      IsHideCardOwnerPhone: false,
      IsHideCardOwnerEmail: false,
      CssUrl: '', // אפשר להוסיף CSS מותאם בעתיד
    },
  };

  // אם פיצ'ר Documents פעיל - מבקשים מ-CardCom להפיק חשבונית בהצלחה.
  // שמות השדות בדיוק לפי הסכמה הרשמית של CardCom API v11 - DocumentLP.
  if (createInvoice && config.cardcom.invoice.enabled) {
    body.Document = {
      DocumentTypeToCreate: config.cardcom.invoice.documentType, // למשל "TaxInvoiceAndReceipt"
      Name: customer.name || 'לקוח',                              // שדה חובה
      Email: customer.email || undefined,
      Mobile: customer.phone || undefined,
      TaxId: customer.taxId || undefined,                         // ע.מ. של הלקוח (אם יש)
      IsSendByEmail: Boolean(customer.email),                     // מייל אוטומטי ללקוח
      Language: 'he',
      Products: [{
        Description: description || 'שירות',
        UnitCost: Number(amount),
        Quantity: 1,
      }],
    };
  }

  const res = await client().post('/LowProfile/Create', body);
  if (res.data.ResponseCode !== 0) {
    const err = new Error(res.data.Description || 'יצירת עסקה נכשלה');
    err.cardcomCode = res.data.ResponseCode;
    err.cardcomRaw = res.data;
    throw err;
  }
  return {
    lpId: res.data.LowProfileId,
    url: res.data.Url,
    raw: res.data,
  };
}

/**
 * מאמת תוצאת עסקה מול CardCom (לא סומכים על תוכן ה-webhook ישירות).
 * מחזיר { status: 'success'|'failed'|'pending', details: {...} }.
 */
async function getLpResult(lpId) {
  const body = {
    ...authPayload(),
    ApiPassword: config.cardcom.apiPassword,
    LowProfileId: lpId,
  };
  const res = await client().post('/LowProfile/GetLpResult', body);
  const data = res.data;

  if (data.ResponseCode !== 0) {
    return { status: 'failed', details: data, errorMessage: data.Description };
  }
  // ResponseCode=0 על Get הוא רק "בקשה תקינה" - יש לבדוק את תוצאת העסקה
  const txStatus = data.TranzactionInfo?.ResponseCode;
  const status = txStatus === 0 ? 'success' : (txStatus == null ? 'pending' : 'failed');

  // המרה מפורשת למחרוזות - CardCom מחזירים חלק מהשדות כמספרים, אבל
  // העמודות שלנו ב-DB מסוג VARCHAR. בלי המרה מקבלים שגיאת
  // "inconsistent types deduced for parameter" מ-PostgreSQL.
  const toStr = (v) => (v == null || v === '') ? null : String(v);
  const tx = data.TranzactionInfo || {};
  return {
    status,
    approvalNumber: toStr(tx.ApprovalNumber),
    last4: toStr(tx.Last4CardDigitsString || tx.Last4CardDigits),
    cardBrand: toStr(tx.CardName),
    cardOwnerName: tx.CardOwnerName || null,
    cardOwnerEmail: tx.CardOwnerEmail || null,
    cardOwnerPhone: tx.CardOwnerPhone || null,
    amount: tx.Amount || null,
    returnValue: toStr(data.ReturnValue),
    invoiceNumber: toStr(data.DocumentInfo?.DocumentNumber),
    invoiceUrl: toStr(data.DocumentInfo?.DocumentLink),
    errorMessage: txStatus !== 0 ? (tx.Description || null) : null,
    details: data,
  };
}

/** בדיקת חיבור פשוטה - מנסה ליצור LowProfile עם סכום מינימלי על מסוף test */
async function testConnection() {
  if (!config.cardcom.enabled) {
    throw new Error('CardCom לא מוגדר');
  }
  // לא נוצר באמת - רק בודקים שהקריאה מתקבלת. בלי URL חוזר אם השדות חסרים.
  const res = await client().post('/LowProfile/Create', {
    ...authPayload(),
    ApiPassword: config.cardcom.apiPassword,
    Operation: 'ChargeOnly',
    Amount: 1,
    ReturnValue: 'connection-test',
    Language: 'he',
    ISOCoinId: 1,
    WebHookUrl: 'https://example.com/test',
    SuccessRedirectUrl: 'https://example.com/ok',
    FailedRedirectUrl: 'https://example.com/fail',
    ProductName: 'בדיקת חיבור',
  });
  return {
    ok: res.data.ResponseCode === 0,
    code: res.data.ResponseCode,
    description: res.data.Description,
    testMode: config.cardcom.testMode,
    terminal: config.cardcom.terminalNumber,
  };
}

module.exports = {
  enabled: () => config.cardcom.enabled,
  createLowProfile,
  getLpResult,
  testConnection,
};
