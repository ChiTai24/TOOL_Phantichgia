// Tải file lên Google Drive. Hỗ trợ 2 cách đăng nhập:
//  A) OAuth refresh token của tài khoản Google công ty (khuyên dùng, lưu vào My Drive bình thường)
//  B) Service account – chỉ dùng được với Shared Drive (service account không có dung lượng riêng)
import fs from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';

function getAuth() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GOOGLE_SERVICE_ACCOUNT_JSON } = process.env;
  if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && GOOGLE_REFRESH_TOKEN) {
    const o = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET);
    o.setCredentials({ refresh_token: GOOGLE_REFRESH_TOKEN });
    return o;
  }
  if (GOOGLE_SERVICE_ACCOUNT_JSON) {
    return new google.auth.GoogleAuth({
      credentials: JSON.parse(GOOGLE_SERVICE_ACCOUNT_JSON),
      scopes: ['https://www.googleapis.com/auth/drive']
    });
  }
  return null;
}

export async function uploadToDrive(filePath) {
  const folderId = process.env.DRIVE_FOLDER_ID;
  const auth = getAuth();
  if (!auth || !folderId) return null; // chưa cấu hình → chỉ lưu file local / artifact
  const drive = google.drive({ version: 'v3', auth });
  const res = await drive.files.create({
    requestBody: { name: path.basename(filePath), parents: [folderId] },
    media: {
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: fs.createReadStream(filePath)
    },
    fields: 'id, webViewLink',
    supportsAllDrives: true
  });
  return res.data;
}
