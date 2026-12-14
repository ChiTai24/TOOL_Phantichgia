// Chạy bằng dòng lệnh: node src/index.js  (GitHub Actions cũng gọi file này)
import 'dotenv/config';
import { runComparison } from './run.js';

const t0 = Date.now();
runComparison({
  reuse: process.argv.includes('--reuse'), // npm run rematch
  onEvent: (e) => {
    if (e.type === 'phase') console.log(`\n== ${e.label} ==`);
    else if (e.type === 'site' && e.status === 'done') console.log(`✓ ${e.id}: ${e.count} SP (${e.adapter})`);
    else if (e.type === 'site' && e.status === 'error') console.warn(`✗ ${e.id}: ${e.error}`);
    else if (e.type === 'log') console.log(e.message);
  }
})
  .then((r) => {
    console.log(`\nXong sau ${Math.round((Date.now() - t0) / 60000)} phút →`, r.fileName, r.driveLink || '');
    if (r.driveError) process.exitCode = 1;
  })
  .catch((e) => { console.error(e); process.exit(1); });
