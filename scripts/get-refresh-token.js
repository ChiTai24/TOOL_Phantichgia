// Chạy 1 lần trên máy tính: npm run token
// Mở link in ra, đăng nhập tài khoản Google công ty, cho phép → in ra GOOGLE_REFRESH_TOKEN.
import 'dotenv/config';
import http from 'node:http';
import { google } from 'googleapis';

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.error('Thiếu GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET trong file .env');
  process.exit(1);
}
const PORT = 53682;
const redirect = `http://localhost:${PORT}/callback`;
const oauth = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, redirect);
const url = oauth.generateAuthUrl({
  access_type: 'offline',
  prompt: 'consent',
  scope: ['https://www.googleapis.com/auth/drive']
});

http.createServer(async (req, res) => {
  if (!req.url.startsWith('/callback')) { res.end(); return; }
  const code = new URL(req.url, redirect).searchParams.get('code');
  try {
    const { tokens } = await oauth.getToken(code);
    res.end('Xong. Quay lại cửa sổ terminal để copy refresh token.');
    console.log('\nGOOGLE_REFRESH_TOKEN=' + tokens.refresh_token + '\n');
  } catch (e) {
    res.end('Lỗi: ' + e.message);
    console.error(e.message);
  }
  process.exit(0);
}).listen(PORT, () => {
  console.log('Mở link này trong trình duyệt:\n\n' + url + '\n');
});
