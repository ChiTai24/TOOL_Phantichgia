// Giao diện: đăng nhập → bấm chạy → hỏi trạng thái mỗi 2 giây → hiện kết quả.
// Chỉ dùng textContent khi đưa dữ liệu vào trang (tránh chèn mã HTML lạ từ tên sản phẩm/web).
const $ = (id) => document.getElementById(id);
let timer = null;
let currentView = 'overview';

function switchView(view) {
  currentView = view;
  document.querySelectorAll('.nav-item[data-view]').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === view);
  });
  document.querySelectorAll('[data-view-panel]').forEach((panel) => {
    const match = panel.dataset.viewPanel === view;
    if (panel.id === 'resultBox') panel.hidden = !match || !panel.dataset.hasResult;
    else panel.hidden = !match;
  });
}

document.querySelectorAll('.nav-item[data-view]').forEach((a) => {
  a.addEventListener('click', (e) => {
    e.preventDefault();
    switchView(a.dataset.view);
  });
});

const STATUS_TEXT = { waiting: 'Đang chờ', running: 'Đang quét…', done: 'Xong', error: 'Lỗi' };
const RUN_TEXT = { done: 'Hoàn tất', error: 'Lỗi', running: 'Đang chạy' };
const BADGE_TEXT = { idle: 'Chờ lệnh', running: 'Đang xử lý', done: 'Hoàn tất', error: 'Có lỗi' };
const SEG_TEXT = { 'nong-nghiep': 'Nông nghiệp', 'canh-quan': 'Cảnh quan', 'ca-hai': 'Cả hai' };

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined && text !== null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

async function api(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json' } });
  if (res.status === 401) { showLogin(); throw new Error('401'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
  return data;
}

function showLogin() {
  $('loginView').hidden = false;
  $('appView').hidden = true;
  $('user').hidden = true;
  clearInterval(timer);
}

async function init() {
  try {
    const me = await api('/api/me');
    $('userEmail').textContent = me.email;
    $('userAvatar').textContent = (me.email || 'U')[0].toUpperCase();
    $('loginView').hidden = true;
    $('user').hidden = false;
    $('appView').hidden = false;
    await refresh();
    await loadHistory();
    await loadSites();
    timer = setInterval(refresh, 2000);
  } catch { /* đã chuyển sang màn đăng nhập */ }
}

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('vi-VN') : '');
function fmtElapsed(from, to) {
  const s = Math.round(((to ? new Date(to) : new Date()) - new Date(from)) / 1000);
  return `${Math.floor(s / 60)} phút ${s % 60} giây`;
}

let lastStatus = '';
async function refresh() {
  let st;
  try { st = await api('/api/status'); } catch { return; }
  const running = st.status === 'running';
  $('runBtn').disabled = running;
  if ($('rematchBtn')) $('rematchBtn').disabled = running;
  $('runBtn').querySelector('span').textContent = running ? 'Đang chạy…' : 'Chạy so giá';

  const statusKey = st.status || 'idle';
  const badge = $('statusBadge');
  badge.className = `badge ${statusKey}`;
  badge.textContent = BADGE_TEXT[statusKey] || statusKey;

  if (st.status === 'idle') return;

  $('phaseLabel').textContent = running ? st.phaseLabel : st.status === 'done' ? 'Đã chạy xong' : 'Lần chạy bị lỗi';
  $('runMeta').textContent = `Bắt đầu ${fmtTime(st.startedAt)} bởi ${st.by}${st.error ? ' — ' + st.error : ''}`;
  $('progressEmpty').hidden = true;
  $('progressBox').hidden = false;

  const scrape = st.sitesTotal ? st.sitesFinished / st.sitesTotal : 0;
  const ai = st.ai.total ? st.ai.done / st.ai.total : (['excel', 'drive'].includes(st.phase) ? 1 : 0);
  let pct = scrape * 70 + ai * 25 + (st.phase === 'drive' ? 3 : 0);
  if (st.status !== 'running') pct = 100;
  const pctVal = Math.min(100, Math.round(pct));
  $('bar').style.width = `${pctVal}%`;
  $('pctLabel').textContent = `${pctVal}%`;
  $('sitesInfo').textContent = `Web: ${st.sitesFinished}/${st.sitesTotal}`;
  $('aiInfo').textContent = st.ai.total ? `AI ghép: ${st.ai.done}/${st.ai.total}` : '';
  $('elapsed').textContent = `Thời gian: ${fmtElapsed(st.startedAt, st.finishedAt)}`;

  const body = $('sitesBody');
  body.replaceChildren(...st.sites.map((s) => {
    const tr = el('tr');
    tr.append(
      el('td', s.id),
      el('td', s.own ? 'Web mình' : `Đối thủ${s.group ? ' · ' + s.group : ''}`),
      el('td', null, null),
      el('td', s.count ?? '', 'num'),
      el('td', s.priced ?? '', 'num')
    );
    tr.children[2].append(el('span', s.status === 'error' ? `Lỗi: ${s.error}` : STATUS_TEXT[s.status] || s.status, `st ${s.status}`));
    return tr;
  }));
  $('logs').textContent = st.logs.join('\n');

  if (st.status === 'done' && st.result) showResult(st.result);
  else {
    $('resultBox').dataset.hasResult = '';
    $('resultBox').hidden = true;
  }

  if (lastStatus === 'running' && st.status !== 'running') loadHistory();
  lastStatus = st.status;
}

function showResult(r) {
  const s = r.summary;
  const items = [
    ['SP của mình có giá', s.ownWithPrice],
    ['SP đã ghép được đối thủ', s.matchedOwn],
    ['Cặp so sánh', s.pairs],
    ['Đối thủ rẻ hơn ≥ 5%', s.competitorCheaper, s.competitorCheaper > 0],
    ['Đối thủ đổi giá', s.priceChanges],
    ['Web bị lỗi', s.sitesError, s.sitesError > 0]
  ];
  $('kpis').replaceChildren(...items.map(([label, val, warn]) => {
    const d = el('div', null, `kpi${warn ? ' warn' : ''}`);
    d.append(el('b', val), el('span', label));
    return d;
  }));
  $('downloadLink').href = `/download/${encodeURIComponent(r.fileName)}`;
  $('driveLink').hidden = !r.driveLink;
  if (r.driveLink) $('driveLink').href = r.driveLink;
  $('driveNote').textContent = (r.driveError ? `Không lưu được lên Drive: ${r.driveError}`
    : (!r.driveLink ? 'Chưa cấu hình Google Drive – file chỉ lưu trên máy.' : ''))
    + (s.aiPending ? ` Còn ${s.aiPending} SP chưa ghép xong, lần chạy sau sẽ làm tiếp.` : '');
  $('resultBox').dataset.hasResult = '1';
  $('resultBox').hidden = currentView !== 'overview';
}

async function loadHistory() {
  let runs = [];
  try { runs = await api('/api/runs'); } catch { return; }

  $('ovTotalRuns').textContent = runs.length;
  const latest = runs.find((r) => r.status === 'done') || runs[0];
  if (latest) {
    $('ovLastTime').textContent = fmtTime(latest.startedAt);
    $('ovLastBy').textContent = `Thực hiện bởi ${latest.by}`;
    if (latest.summary) {
      $('ovPairs').textContent = latest.summary.pairs ?? '0';
      $('ovMatchedOwn').textContent = `${latest.summary.matchedOwn ?? 0} SP của mình khớp đối thủ`;
      $('ovCheaper').textContent = latest.summary.competitorCheaper ?? '0';
    }
  } else {
    $('ovLastTime').textContent = '—';
    $('ovLastBy').textContent = 'Chưa có dữ liệu';
    $('ovPairs').textContent = '—';
    $('ovMatchedOwn').textContent = 'Đang chờ dữ liệu';
    $('ovCheaper').textContent = '—';
  }

  $('historyBody').replaceChildren(...runs.map((r) => {
    const tr = el('tr');
    const fileTd = el('td', null, 'num');
    const wrap = el('div', null, 'table-actions');
    if (r.fileName) {
      const a = el('a', 'Tải Excel', 'pill-link');
      a.href = `/download/${encodeURIComponent(r.fileName)}`;
      wrap.append(a);
      if (r.driveLink) {
        const d = el('a', 'Drive', 'pill-link');
        d.href = r.driveLink; d.target = '_blank'; d.rel = 'noopener';
        wrap.append(d);
      }
    }
    const del = el('button', 'Xóa', 'pill-link danger');
    del.type = 'button';
    del.addEventListener('click', async () => {
      if (!confirm('Xóa bản chạy này và file Excel tương ứng cho nhẹ máy?')) return;
      await api(`/api/runs/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
      loadHistory();
    });
    wrap.append(del);
    fileTd.append(wrap);

    const statusTd = el('td');
    statusTd.append(el('span', r.status === 'error' ? `Lỗi: ${r.error}` : RUN_TEXT[r.status] || r.status, `st ${r.status}`));
    tr.append(
      el('td', fmtTime(r.startedAt)),
      el('td', r.by),
      statusTd,
      el('td', r.summary?.pairs ?? '', 'num'),
      fileTd
    );
    return tr;
  }));
}

async function loadSites() {
  let cfg;
  try { cfg = await api('/api/sites'); } catch { return; }
  const comps = cfg.competitors || [];
  const activeCount = comps.filter((s) => s.enabled !== false).length;
  $('ovSitesCount').textContent = `${activeCount}/${comps.length} đối thủ đang bật`;

  $('compSitesBody').replaceChildren(...comps.map((s) => {
    const tr = el('tr');
    const actTd = el('td', null, 'num');
    const wrap = el('div', null, 'table-actions');

    const toggle = el('button', s.enabled !== false ? 'Tắt' : 'Bật', 'pill-link');
    toggle.type = 'button';
    toggle.addEventListener('click', async () => {
      await api(`/api/sites/${encodeURIComponent(s.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: s.enabled === false })
      });
      loadSites();
    });

    const del = el('button', 'Xóa', 'pill-link danger');
    del.type = 'button';
    del.addEventListener('click', async () => {
      if (!confirm(`Xóa đối thủ ${s.id} khỏi danh sách?`)) return;
      await api(`/api/sites/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
      loadSites();
    });

    wrap.append(toggle, del);
    actTd.append(wrap);

    const stTd = el('td');
    stTd.append(el('span', s.enabled !== false ? 'Đang bật' : 'Đã tắt', `st ${s.enabled !== false ? 'done' : 'waiting'}`));

    tr.append(
      el('td', s.id),
      el('td', s.name),
      el('td', SEG_TEXT[s.segment] || s.segment),
      el('td', s.group || ''),
      stTd,
      actTd
    );
    return tr;
  }));
}

$('addSiteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/sites', {
      method: 'POST',
      body: JSON.stringify({
        url: $('siteUrl').value.trim(),
        name: $('siteName').value.trim(),
        segment: $('siteSegment').value,
        group: $('siteGroup').value
      })
    });
    $('siteUrl').value = '';
    $('siteName').value = '';
    loadSites();
  } catch (err) {
    alert(err.message);
  }
});

$('clearHistoryBtn').addEventListener('click', async () => {
  if (!confirm('Xóa toàn bộ lịch sử chạy và các file Excel cũ?')) return;
  await api('/api/runs', { method: 'DELETE' });
  loadHistory();
});

async function triggerRun(reuse = false) {
  $('runBtn').disabled = true;
  if ($('rematchBtn')) $('rematchBtn').disabled = true;
  try {
    await api('/api/run', { method: 'POST', body: JSON.stringify({ reuse }) });
    switchView('progress');
  } catch (e) { if (e.message !== '401') alert(e.message); }
  refresh();
}

$('runBtn').addEventListener('click', () => triggerRun(false));
if ($('rematchBtn')) $('rematchBtn').addEventListener('click', () => triggerRun(true));

$('logoutBtn').addEventListener('click', async () => {
  await fetch('/auth/logout', { method: 'POST' });
  showLogin();
});

init();
