import { createRequire } from 'node:module';
import { mkdir, access, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Run in the repository's official Playwright container. Record the live monitor,
// not an events replay. A stop file lets the executor close and finalize WebM.
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH ?? 'playwright');
const [origin, directory] = process.argv.slice(2);
if (!origin || !directory) throw new Error('Use record-monitor.mjs <origin> <output-directory>');
await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 },
  recordVideo: { dir: directory, size: { width: 1600, height: 1000 } } });
const page = await context.newPage();
try {
  // The live monitor polls continuously; network idle is not a readiness signal.
  await page.goto(`${origin}/monitor`, { waitUntil: 'domcontentloaded' });
  await page.locator('#state').filter({ hasText: 'runId' }).waitFor();
  await page.screenshot({ path: path.join(directory, 'monitor-start.png') });
  await writeFile(path.join(directory, 'recording-ready.json'), JSON.stringify({ startedAt: new Date().toISOString(),
    format: 'WebM', viewport: '1600x1000', source: 'live_application_monitor', accelerated: false }));
  console.log('Live monitor recording started');
  let stoppedByExecutor = false;
  const recordingDeadline = Date.now() + 7200000;
  while (Date.now() < recordingDeadline) {
    try { await access(path.join(directory, 'stop-recording')); stoppedByExecutor = true; break; } catch { /* Executor has not stopped recording. */ }
    await page.waitForTimeout(1000);
  }
  await page.screenshot({ path: path.join(directory, 'monitor-final.png') });
  await context.close();
  const video = await page.video().path();
  await writeFile(path.join(directory, 'recording-final.json'), JSON.stringify({ video: path.basename(video), endedAt: new Date().toISOString(),
    complete: stoppedByExecutor, stopReason: stoppedByExecutor ? 'executor_stop' : 'two_hour_recording_limit' }));
  console.log(`Live recording finalized: ${path.basename(video)}`);
} finally { await browser.close(); }
