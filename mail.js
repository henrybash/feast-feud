'use strict';
// SMTP setup shared by server.js and test-email.js.

const nodemailer = require('nodemailer');

// Read an env var, trimming whitespace and any wrapping quotes.
const env = (k, d = '') => {
  let v = (process.env[k] ?? '').toString().trim();
  if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1).trim();
  return v || d;
};
const isEmail = (s) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(s);

// SMTP settings from .env. The admin panel can override any of these at runtime.
function envConfig() {
  return {
    host: env('SMTP_HOST'),
    port: parseInt(env('SMTP_PORT', '587'), 10) || 587,
    secure: env('SMTP_SECURE'),
    user: env('SMTP_USER'),
    pass: env('SMTP_PASS'),
    fromName: env('MAIL_FROM_NAME', 'Photo Booth'),
    from: env('MAIL_FROM'),
    subject: env('MAIL_SUBJECT', 'Your photo booth pictures'),
    text: env('MAIL_TEXT', 'Thanks for stopping by the photo booth! Your picture is attached.'),
  };
}

function load(overrides = {}) {
  const c = { ...envConfig() };
  for (const [k, v] of Object.entries(overrides || {})) if (v !== undefined && v !== null && v !== '') c[k] = v;
  const host = String(c.host || '').trim();
  const port = parseInt(c.port, 10) || 587;
  const user = String(c.user || '').trim();
  const pass = String(c.pass || '');
  const warnings = [];

  // Port 465 = TLS from the start (secure=true). 587/25/2525 = STARTTLS (secure=false).
  // A mismatch is the #1 SMTP mistake, so fix it instead of failing.
  const secureRaw = String(c.secure ?? '');
  let secure = secureRaw ? /^(1|true|yes)$/i.test(secureRaw) : port === 465;
  if (port === 465 && !secure) { secure = true; warnings.push('SMTP_PORT is 465, so SMTP_SECURE was switched to true'); }
  if ([25, 587, 2525].includes(port) && secure) { secure = false; warnings.push(`SMTP_PORT is ${port}, so SMTP_SECURE was switched to false`); }

  // Most providers (Outlook, Gmail, iCloud) refuse to send "from" an address that isn't the
  // account you logged in as. Use the login address unless MAIL_FROM is a real, matching one.
  const name = String(c.fromName || 'Photo Booth').replace(/["<>]/g, '');
  let from = String(c.from || '').trim();
  const fromAddr = (from.match(/<([^>]+)>/) || [null, from])[1].trim();
  if (!from || /example\.(com|org)$/i.test(fromAddr) || !isEmail(fromAddr)) {
    if (from) warnings.push(`MAIL_FROM "${from}" is a placeholder or invalid, using SMTP_USER instead`);
    from = isEmail(user) ? `"${name}" <${user}>` : '';
  } else if (isEmail(user) && fromAddr.toLowerCase() !== user.toLowerCase()) {
    warnings.push(`MAIL_FROM (${fromAddr}) differs from SMTP_USER (${user}); some providers will reject this`);
  }

  if (user && !pass) warnings.push('SMTP_PASS is empty - the login will fail');

  const enabled = Boolean(host && from);
  if (host && !from) warnings.push('Set SMTP_USER to an email address (or MAIL_FROM) so emails have a sender');

  const transporter = enabled
    ? nodemailer.createTransport({
        host, port, secure,
        auth: user ? { user, pass } : undefined,
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 60000,
      })
    : null;

  return {
    enabled, transporter, from, warnings, host,
    summary: `${host}:${port} (${secure ? 'SSL/TLS' : 'STARTTLS'}) as ${user || '(no login)'}`,
    subject: c.subject,
    text: c.text,
    // safe to show in the admin panel (no password)
    public: { host, port, secure, user, hasPass: Boolean(pass), fromName: name, from: String(c.from || ''), subject: c.subject, text: c.text },
  };
}

// Turn nodemailer errors into something a person at a party can act on.
function explain(e, host = '') {
  const msg = String((e && (e.response || e.message)) || e);
  const code = e && e.code;
  const rc = e && e.responseCode;
  if (code === 'EAUTH' || rc === 535 || rc === 534) {
    if (/basic authentication is disabled|SmtpClientAuthentication/i.test(msg)) {
      return 'The mail account does not allow SMTP sign-in (Microsoft has turned this off for many Outlook accounts). Use a Gmail account with an App Password.';
    }
    if (/Missing credentials/i.test(msg)) return 'SMTP_PASS is empty. Add the password in .env and restart the booth.';
    if (/gmail|google/i.test(host)) {
      return 'Gmail rejected the login. SMTP_PASS must be a 16-letter App Password (not your normal Gmail password), and SMTP_USER the full Gmail address.';
    }
    if (/outlook|office365|hotmail|live\.com/i.test(host)) {
      return 'Outlook rejected the login. Outlook.com accounts often block SMTP sign-in even with the right password; an App Password may work, but a Gmail account with an App Password is the reliable option.';
    }
    return 'The email login was rejected. Check SMTP_USER and SMTP_PASS.';
  }
  if (/wrong version number|ssl3_get_record|unknown protocol/i.test(msg)) {
    return 'SSL mismatch: use port 465 with SMTP_SECURE=true, or port 587 with SMTP_SECURE=false.';
  }
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code) || /getaddrinfo/i.test(msg)) {
    return 'Mail server not found. Check SMTP_HOST, and that the booth computer has internet.';
  }
  if (['ETIMEDOUT', 'ECONNREFUSED', 'ECONNECTION', 'ESOCKET', 'ECONNRESET'].includes(code) || /timeout|ECONNREFUSED/i.test(msg)) {
    return "Can't connect to the mail server. Check SMTP_HOST and SMTP_PORT, and that the network isn't blocking it.";
  }
  if (/SendAsDenied|not owned by user|sender address rejected|553|554 5\.2\.0/i.test(msg)) {
    return 'The mail server refused the sender address. Make MAIL_FROM the same address as SMTP_USER (or leave MAIL_FROM blank).';
  }
  if (code === 'EENVELOPE' || rc === 550 || rc === 501) {
    return 'The mail server refused that email address. Please check it and try again.';
  }
  return `Email could not be sent: ${msg.slice(0, 160)}`;
}

module.exports = { load, envConfig, explain, env, isEmail };
