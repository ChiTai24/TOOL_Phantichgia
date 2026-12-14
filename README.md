# Tool phân tích & so sánh giá đối thủ – Việt An Nông & IGreen

Bấm chạy trên giao diện web nội bộ (`npm run web`), dòng lệnh (`npm start` / `npm run rematch`), hoặc tự chạy 8h17 sáng thứ Hai hằng tuần. Mỗi lần chạy, tool làm 4 việc:

1. Quét giá trên `vietannong.vn`, `igreendecor.vn` và danh sách website đối thủ trong `config/sites.json` (tự lọc trước URL sitemap theo mã model & thương hiệu của mình để bỏ qua trang không liên quan, tăng tốc quét 3–5 lần).
2. Đối chiếu **chính xác 100% cùng một sản phẩm (`MATCH_MODE=strict`)** dựa trên 3 trụ cột: **Cùng thương hiệu + Cùng mã/phiên bản + Cùng đặc điểm kỹ thuật & cấu tạo** (kết hợp 10 tầng luật kỹ thuật + AI Gemini/Claude kiểm định chéo).
3. Xuất file Excel `So_Sanh_Gia_Doi_Thu_YYYY-MM-DD_HHMM.xlsx` gồm 4 sheet:
   - `Tong_Quan` (KPI tách riêng Việt An Nông & IGreen + thống kê từng đối thủ + trạng thái quét)
   - `Viet_An_Nong` (so sánh chi tiết từng SP Việt An Nông với các đối thủ)
   - `IGreen` (so sánh chi tiết từng SP IGreen với các đối thủ)
   - `Bien_Dong_Gia` (biến động giá đối thủ so với kỳ trước)
4. Lưu file lên Google Drive (nếu cấu hình `DRIVE_FOLDER_ID`).

## Cơ chế đối chiếu chính xác 100% (`src/match/strict.js` & `src/match/normalize.js`)

| Tầng kiểm định | Nội dung xử lý | Tốn AI? |
|---|---|---|
| 1. Chuẩn hóa chuyên ngành | Nhận diện 70+ thương hiệu tưới; quy đổi đồng nhất đường kính `phi/mm ⇄ inch ⇄ DN` (`phi 34 == 1" == DN25`); bóc tách lưu lượng, số kênh, điện áp, chất liệu (đồng/nhựa/inox), cấu tạo (lọc đĩa/lưới, bù áp, mặt bích/ren) | Không |
| 2. 10 cửa chặn kỹ thuật | Loại ngay trong 0ms nếu khác hãng, thương hiệu độc quyền (`Percent`, `Việt An Nông`, `IGreen`), khác phiên bản (`Pro`/`Plus`/`Max`/`Super`/`PC`), phụ kiện vs SP chính, combo vs lẻ, thiếu quy cách ở dòng nhiều cỡ, hoặc giá lệch bất thường ($> 2.2\times$) | Không |
| 3. AI kiểm định chéo | Gemini (`GEMINI_API_KEY`) hoặc Claude (`ANTHROPIC_API_KEY`) xác nhận lần cuối cả 4 tiêu chí (Hãng · Mã · Cấu tạo kỹ thuật · Đơn vị bán) với độ tin cậy $\ge 88\%$ | Có (~20–35 lượt ở lần đầu) |
| 4. Lưu Cache | Kết quả lưu vào `data/match-cache.json`. Từ lần chạy sau tốn **0 lượt gọi AI** cho các cặp đã biết | Không |

## Chạy dạng web trên máy nội bộ (khuyên dùng)

Web chỉ mở được trên chính máy cài tool, qua địa chỉ `http://localhost:3000`. Máy khác trong mạng không truy cập được.

Trên web có:
- Đăng nhập bằng Google, chỉ nhận email công ty.
- Nút **Chạy so giá**, kèm tiến độ quét từng web và tiến độ AI ghép.
- Kết quả, link tải Excel, link Google Drive.
- Lịch sử 15 lần chạy gần nhất.
- Tự chạy hằng tuần khi web đang bật.

### Cài lần đầu
1. Cài **Node.js 20+** (nodejs.org).
2. Giải nén tool, mở terminal tại thư mục, chạy `npm install`.
3. Copy `.env.example` thành `.env`, điền:
   - `ANTHROPIC_API_KEY`, `DRIVE_FOLDER_ID`, `GOOGLE_CLIENT_ID`/`SECRET`/`REFRESH_TOKEN` (xem mục Cài đặt bên dưới, bước 2–3).
   - **Đăng nhập web:** trong Google Cloud → Credentials → Create OAuth client ID → loại **Web application**. Ở *Authorized redirect URIs* thêm `http://localhost:3000/auth/callback`. Điền Client ID và Secret vào `LOGIN_CLIENT_ID` / `LOGIN_CLIENT_SECRET`.
   - `SESSION_SECRET`: chạy lệnh `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` rồi dán kết quả vào.
4. Chạy `npm run web`, mở trình duyệt vào `http://localhost:3000`.

### Cho web tự bật cùng máy (để lịch hằng tuần chạy được)
Lịch chỉ chạy khi web đang bật và máy không ngủ.
- **Windows:**
  ```
  npm i -g pm2 pm2-windows-startup
  pm2-startup install
  pm2 start web/server.js --name so-gia
  pm2 save
  ```
- **macOS / Linux:**
  ```
  npm i -g pm2
  pm2 start web/server.js --name so-gia
  pm2 save
  pm2 startup
  ```

Nếu bạn đã dùng lịch trên web thì không cần GitHub Actions nữa. Phần GitHub Actions bên dưới chỉ cần khi muốn chạy trên cloud.

## Cài đặt GitHub Actions (tùy chọn, chạy trên cloud – dành cho lập trình viên, khoảng 30 phút)

### 1. Tạo repo GitHub **private** và đẩy code lên
```bash
git init && git add . && git commit -m "init" && git branch -M main
git remote add origin git@github.com:<org>/van-price-tool.git && git push -u origin main
```

### 2. Lấy API key Claude
Vào console.anthropic.com → API Keys, tạo key mới.

### 3. Cho phép tool ghi lên Google Drive (cách A, OAuth)
1. Vào console.cloud.google.com, tạo project, rồi bật **Google Drive API**.
2. Vào **OAuth consent screen**:
   - Nếu dùng Google Workspace: chọn **Internal**.
   - Nếu không: chọn External rồi bấm **Publish app**.

   ⚠️ App để ở chế độ *Testing* thì refresh token hết hạn sau 7 ngày.
3. Vào **Credentials → Create OAuth client ID**, chọn loại *Desktop app*. Ghi lại Client ID và Client Secret.
4. Trên máy tính, tạo file `.env` từ `.env.example`, điền `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET`, rồi chạy:
   ```bash
   npm install
   npm run token
   ```
   Mở link được in ra, đăng nhập bằng tài khoản công ty (ví dụ marketing@igreendecor.vn), rồi copy `GOOGLE_REFRESH_TOKEN`.
5. Tạo thư mục trên Drive, copy ID thư mục (phần cuối của URL) để điền vào `DRIVE_FOLDER_ID`.

### 4. Khai báo trên GitHub
Vào repo → **Settings → Secrets and variables → Actions**:
- **Secrets:** `ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `DRIVE_FOLDER_ID`
- **Variables (không bắt buộc):** `CLAUDE_MODEL`, `MAX_AI_CALLS`

### 5. Chạy
- **Bấm tay:** tab **Actions** → *So sánh giá đối thủ* → **Run workflow**.
- **Tự động:** 8h17 sáng thứ Hai. Muốn đổi giờ thì sửa `cron` trong `.github/workflows/so-sanh-gia.yml`.

### Chạy thử trên máy
```bash
npm install
npm run selftest   # kiểm tra không cần mạng
npm start          # chạy thật (cần .env)
```

## Rà soát từng web trước khi quét (nên chạy khi thêm đối thủ mới hoặc khi web báo lỗi)
```bash
npm run check                               # tất cả web
npm run check -- vietannong.vn bancongxanh.com   # chỉ vài web
```
Lệnh này kiểm tra từng web:
- Woo Store API có dùng được không.
- Sitemap có bao nhiêu URL sản phẩm.
- Đọc thử 3 trang sản phẩm xem có ra giá không.

Sau đó lệnh **đề xuất cấu hình** cho web đó trong `config/sites.json`. Kết quả được lưu vào `out/kiem-tra-web.txt`.

## Thêm, bớt đối thủ
Sửa `config/sites.json`. Đặt `"enabled": false` để tạm tắt một đối thủ.

Các giá trị `adapter`:
- `auto`: tự nhận WooCommerce; nếu không phải thì đọc sitemap + trang sản phẩm.
- `woo`
- `generic`

Nếu một web `generic` không ra giá, thêm `"priceSelector": ".css-chua-gia"` cho web đó.

## Lưu ý
- Tool chỉ đọc dữ liệu công khai, có giãn cách giữa các lần gọi (`REQUEST_DELAY_MS`) để không làm nặng web đối thủ.
- Một số web chặn IP máy chủ nước ngoài (Cloudflare). Web nào lỗi sẽ hiện trong sheet Tổng quan. Khi đó có thể chạy tool trên máy tính ở Việt Nam.
- Giá 0đ, 1đ hoặc "Liên hệ" được ghi là **Liên hệ**; tool không tự đoán giá.
- AI có thể ghép sai. Cột **Độ tin cậy** và **Lý do ghép** giúp kiểm tra nhanh. Muốn sửa một cặp, xóa dòng tương ứng trong `data/match-cache.json`.
- Không commit file `.env`. Repo phải để private.
