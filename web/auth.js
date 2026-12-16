// Đăng nhập Google, chỉ cho email thuộc tên miền công ty.
// Phiên đăng nhập lưu trong cookie có ký HMAC (không cần database).
import crypto from 'node:crypto';
import { google } from 'googleapis';

const COOKIE = 'van_sid';
const STATE_COOKIE = 'van_state';
const SESSION_HOURS = 12;

const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'); // không đặt → khởi động lại là phải đăng nhập lại
const CLIENT_ID = process.env.LOGIN_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.LOGIN_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;
const DOMAINS = (process.env.ALLOWED_EMAIL_DOMAINS || 'igreendecor.vn,vietannong.vn').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const EMAILS = (process.env.ALLOWED_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((x) => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}

function setCookie(res, name, value, maxAgeSec) {
  res.append('Set-Cookie', `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`);
}

export function isAllowed(email) {
  const e = String(email || '').toLowerCase();
  return EMAILS.includes(e) || DOMAINS.includes(e.split('@')[1]);
}

export function currentUser(req) {
  const raw = parseCookies(req)[COOKIE];
  if (!raw) return null;
  const [body, sig] = raw.split('.');
  if (!body || !sig || sign(body) !== sig) return null;
  try {
    const u = JSON.parse(Buffer.from(body, 'base64url').toString());
    return u.exp > Date.now() ? u : null;
  } catch { return null; }
}

function oauthClient(req) {
  const base = (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');
  return new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, `${base}/auth/callback`);
}

export function mountAuth(app) {
  app.get('/auth/google', (req, res) => {
    if (!CLIENT_ID || !CLIENT_SECRET) return res.status(500).send('Chưa cấu hình LOGIN_CLIENT_ID / LOGIN_CLIENT_SECRET trong .env');
    const state = crypto.randomBytes(16).toString('hex');
    setCookie(res, STATE_COOKIE, state, 600);
    const url = oauthClient(req).generateAuthUrl({
      scope: ['openid', 'email', 'profile'],
      state,
      prompt: 'select_account',
      ...(DOMAINS.length === 1 ? { hd: DOMAINS[0] } : {})
    });
    res.redirect(url);
  });

  app.get('/auth/callback', async (req, res) => {
    const { code, state } = req.query;
    if (!state || state !== parseCookies(req)[STATE_COOKIE]) return res.status(400).send('Phiên đăng nhập không hợp lệ, thử lại.');
    try {
      const client = oauthClient(req);
      const { tokens } = await client.getToken(String(code));
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: CLIENT_ID });
      const p = ticket.getPayload();
      if (!p.email_verified || !isAllowed(p.email)) {
        return res.status(403).send(`Tài khoản ${p.email} không được phép. Hãy dùng email công ty.`);
      }
      const body = Buffer.from(JSON.stringify({ email: p.email, name: p.name || p.email, exp: Date.now() + SESSION_HOURS * 3600e3 })).toString('base64url');
      setCookie(res, COOKIE, `${body}.${sign(body)}`, SESSION_HOURS * 3600);
      setCookie(res, STATE_COOKIE, '', 0);
      res.redirect('/');
    } catch (e) {
      res.status(500).send('Đăng nhập lỗi: ' + e.message);
    }
  });

  app.post('/auth/logout', (req, res) => {
    setCookie(res, COOKIE, '', 0);
    res.json({ ok: true });
  });
}

// Chặn API khi chưa đăng nhập; chặn POST từ trang web khác (CSRF)
export function requireUser(req, res, next) {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: 'Chưa đăng nhập' });
  if (req.method !== 'GET') {
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (origin && new URL(origin).host !== host) return res.status(403).json({ error: 'Sai nguồn gọi' });
  }
  req.user = u;
  next();
}
