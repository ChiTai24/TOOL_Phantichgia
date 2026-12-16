// Web nội bộ: npm run web → mở http://localhost:3000
// Chỉ nghe trên 127.0.0.1 nên máy khác trong mạng không truy cập được.
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runComparison } from '../src/run.js';
import { load, save } from '../src/lib/store.js';
import { mountAuth, requireUser, currentUser } from './auth.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
const OUT_DIR = fileURLToPath(new URL('../out/', import.meta.url));
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));

const app = express();
app.disable('x-powered-by');
app.use(express.json());
mountAuth(app);

// ---------------- Trạng thái lần chạy (chỉ 1 lần chạy tại một thời điểm) ----------------
let job = null;

function startJob(by, reuse = false) {
  if (job && job.status === 'running') return null;
  job = {
    id: Date.now().toString(36),
    by,
    status: 'running',
    startedAt: new Date().toISOString(),
    phase: 'start',
    phaseLabel: 'Đang chuẩn bị',
    sites: {},
    ai: { done: 0, total: 0 },
    logs: [],
    result: null,
    error: null
  };
  const current = job;
  const addLog = (m) => { current.logs.push(`${new Date().toLocaleTimeString('vi-VN')}  ${m}`); if (current.logs.length > 200) current.logs.shift(); };

  runComparison({
    reuse,
    onEvent: (e) => {
      if (e.type === 'phase') { current.phase = e.phase; current.phaseLabel = e.label; addLog(e.label); }
      else if (e.type === 'sites') e.sites.forEach((s) => { current.sites[s.id] = { ...s, status: 'waiting' }; });
      else if (e.type === 'site') {
        Object.assign(current.sites[e.id] || (current.sites[e.id] = { id: e.id }), e);
        if (e.status === 'error') addLog(`Lỗi ${e.id}: ${e.error}`);
      } else if (e.type === 'ai') current.ai = { done: e.done, total: e.total };
      else if (e.type === 'log') addLog(e.message);
    }
  })
    .then((r) => {
      current.status = 'done';
      current.result = { fileName: r.fileName, driveLink: r.driveLink, driveError: r.driveError, summary: r.summary };
      addLog('Hoàn tất');
    })
    .catch((e) => {
      current.status = 'error';
      current.error = e.message;
      addLog(`Dừng vì lỗi: ${e.message}`);
    })
    .finally(() => {
      current.finishedAt = new Date().toISOString();
      const runs = load('runs.json', []);
      runs.unshift({
        id: current.id, by: current.by, startedAt: current.startedAt, finishedAt: current.finishedAt,
        status: current.status, error: current.error, ...(current.result || {})
      });
      save('runs.json', runs.slice(0, 50));
    });
  return job;
}

// ---------------- API ----------------
app.get('/health', (req, res) => res.json({ ok: true }));

app.get('/api/me', (req, res) => {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: 'Chưa đăng nhập' });
  res.json({ email: u.email, name: u.name });
});

app.post('/api/run', requireUser, (req, res) => {
  const j = startJob(req.user.email, Boolean(req.body?.reuse));
  if (!j) return res.status(409).json({ error: 'Đang có một lần chạy, vui lòng chờ' });
  res.json({ id: j.id });
});

app.get('/api/status', requireUser, (req, res) => {
  if (!job) return res.json({ status: 'idle' });
  const sites = Object.values(job.sites);
  const finished = sites.filter((s) => s.status === 'done' || s.status === 'error').length;
  res.json({ ...job, sites, sitesFinished: finished, sitesTotal: sites.length });
});

app.get('/api/runs', requireUser, (req, res) => {
  res.json(load('runs.json', []).slice(0, 15));
});

app.delete('/api/runs/:id', requireUser, (req, res) => {
  const runs = load('runs.json', []);
  const idx = runs.findIndex((r) => r.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'Không tìm thấy bản chạy' });
  const [removed] = runs.splice(idx, 1);
  if (removed?.fileName) {
    const f = path.join(OUT_DIR, path.basename(removed.fileName));
    if (fs.existsSync(f)) try { fs.unlinkSync(f); } catch { /* bỏ qua */ }
  }
  save('runs.json', runs);
  res.json({ ok: true });
});

app.delete('/api/runs', requireUser, (req, res) => {
  const runs = load('runs.json', []);
  for (const r of runs) {
    if (r?.fileName) {
      const f = path.join(OUT_DIR, path.basename(r.fileName));
      if (fs.existsSync(f)) try { fs.unlinkSync(f); } catch { /* bỏ qua */ }
    }
  }
  save('runs.json', []);
  res.json({ ok: true });
});

const SITES_FILE = fileURLToPath(new URL('../config/sites.json', import.meta.url));
const readSites = () => JSON.parse(fs.readFileSync(SITES_FILE, 'utf8'));
const writeSites = (cfg) => fs.writeFileSync(SITES_FILE, JSON.stringify(cfg, null, 2));

app.get('/api/sites', requireUser, (req, res) => {
  res.json(readSites());
});

app.post('/api/sites', requireUser, (req, res) => {
  const { url, name, segment = 'ca-hai', group = 'Theo dõi' } = req.body || {};
  if (!url) return res.status(400).json({ error: 'Vui lòng nhập URL website' });
  let u;
  try { u = new URL(url.startsWith('http') ? url : `https://${url}`); } catch { return res.status(400).json({ error: 'URL không hợp lệ' }); }
  const id = u.hostname.replace(/^www\./, '').toLowerCase();
  const cfg = readSites();
  if (cfg.competitors.some((s) => s.id === id) || cfg.own.some((s) => s.id === id)) {
    return res.status(409).json({ error: `Website ${id} đã có trong danh sách` });
  }
  const site = { id, name: (name || id).trim(), url: u.origin, segment, group, adapter: 'auto', enabled: true };
  cfg.competitors.push(site);
  writeSites(cfg);
  res.json(site);
});

app.patch('/api/sites/:id', requireUser, (req, res) => {
  const cfg = readSites();
  const s = cfg.competitors.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Không tìm thấy đối thủ' });
  if (typeof req.body?.enabled === 'boolean') s.enabled = req.body.enabled;
  writeSites(cfg);
  res.json(s);
});

app.delete('/api/sites/:id', requireUser, (req, res) => {
  const cfg = readSites();
  const before = cfg.competitors.length;
  cfg.competitors = cfg.competitors.filter((x) => x.id !== req.params.id);
  if (cfg.competitors.length === before) return res.status(404).json({ error: 'Không tìm thấy đối thủ' });
  writeSites(cfg);
  res.json({ ok: true });
});

app.get('/download/:file', requireUser, (req, res) => {
  const name = path.basename(req.params.file); // chặn ../ đọc file ngoài thư mục out
  const file = path.join(OUT_DIR, name);
  if (!/\.xlsx$/i.test(name) || !fs.existsSync(file)) return res.status(404).send('Không tìm thấy file');
  res.download(file);
});

app.use(express.static(PUBLIC_DIR));

// ---------------- Lịch chạy tự động hằng tuần (khi web đang bật) ----------------
// SCHEDULE_ENABLED=true, SCHEDULE_DAY=1 (thứ Hai, 0 = Chủ nhật), SCHEDULE_TIME=08:17 – giờ Việt Nam
if (process.env.SCHEDULE_ENABLED === 'true') {
  const day = Number(process.env.SCHEDULE_DAY ?? 1);
  const time = process.env.SCHEDULE_TIME || '08:17';
  let lastRunDate = '';
  setInterval(() => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    if (wd === day && `${parts.hour}:${parts.minute}` === time && lastRunDate !== today) {
      lastRunDate = today;
      if (startJob('lịch tự động')) console.log(`[lịch] Bắt đầu chạy ${today} ${time}`);
    }
  }, 30 * 1000);
  console.log(`Lịch tự động: thứ ${day === 0 ? 'CN' : day + 1} lúc ${time} (giờ VN)`);
}

app.listen(PORT, HOST, () => {
  console.log(`Web so giá đang chạy: http://localhost:${PORT}`);
});
