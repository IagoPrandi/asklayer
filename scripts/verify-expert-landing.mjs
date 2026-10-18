// Run inside the official Playwright container against an isolated test landing.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const origin = process.env.LANDING_QA_ORIGIN ?? 'http://localhost:3001';
const destination = '/work/output/playwright/expert-landing';
await mkdir(destination, { recursive: true });
// Route loopback development to the Windows host without disabling secure-context checks.
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP localhost host.docker.internal'] });
const context = await browser.newContext({ reducedMotion: 'reduce', locale: 'en-US' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
process.once('uncaughtException', async error => {
  console.error(error.message);
  console.error(JSON.stringify({ errors, context: await page.evaluate(() => ({ secure: isSecureContext, uuid: typeof crypto.randomUUID, origin: location.origin })), status: await page.locator('#status').innerText(), fieldErrors: await page.locator('.field-error:not([hidden])').allTextContents() }));
  await page.screenshot({ path: `${destination}/failure.png`, fullPage: false });
  await browser.close();
  process.exit(1);
});
const response = await page.goto(`${origin}/experts`);
assert.equal(response.status(), 200);
const snapshot = await page.locator('main').ariaSnapshot();
assert.match(snapshot, /Turn years of study and experience/);
assert.doesNotMatch(snapshot, /November 20, 2026|launch/i);
await page.getByRole('combobox', { name: 'Area of expertise', exact: true }).click();
assert.equal(await page.locator('#area-options [role=option]').count(), 16);
await page.getByRole('combobox', { name: 'Area of expertise', exact: true }).press('Escape');
await page.evaluate(() => window.scrollTo(0, 0));
assert.equal(await page.locator('#experience option[value=under_5]').innerText(), 'Less than 5 years');
assert.equal(await page.locator('.expertise-marquee > .sr-only li').count(), 15);
assert.equal(await page.locator('.expertise-track').count(), 2);
assert.deepEqual(await page.locator('.expertise-track').evaluateAll(elements => elements.map(element => getComputedStyle(element).animationPlayState)), ['running', 'running']);
assert.equal(await page.locator('#expertise-motion').count(), 0);
let layouts = 0;
for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
  await page.setViewportSize({ width, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Overflow at ${width}`);
  assert.equal(await page.locator('h1').count(), 1);
  assert.equal(await page.locator('input:not([type=hidden]),select').evaluateAll(elements => elements.some(element => !element.labels?.length)), false);
  const singleLine = await page.locator('#experience-hint').evaluate(element => element.scrollHeight <= Math.ceil(parseFloat(getComputedStyle(element).lineHeight)));
  assert.equal(singleLine, true, `Experience hint must fit one line at ${width}`);
  const cta = await page.locator('.hero .button').boundingBox();
  assert(cta.y + cta.height < 800, `Hero CTA below fold at ${width}`);
  if (width >= 1024) {
    const left = await page.locator('.hero-copy').boundingBox();
    const right = await page.locator('.hero-side').boundingBox();
    assert(right.x > left.x + left.width, `Hero needs two occupied columns at ${width}`);
    for (const [section, content] of [['.faq', '.faq-list'], ['#protected', '.protection']]) {
      const outer = await page.locator(section).boundingBox();
      const inner = await page.locator(content).boundingBox();
      assert(Math.abs(outer.x + outer.width - inner.x - inner.width) < 2, `Content does not reach the right edge of ${section}`);
    }
  }
  layouts++;
  if ([320, 390, 1440].includes(width)) await page.screenshot({ path: `${destination}/landing-${width}.png`, fullPage: true });
}
await page.setViewportSize({ width: 1440, height: 1000 });
await page.getByText('Who can join AskHuman?', { exact: true }).press('Enter');
assert.equal(await page.locator('.faq details[open]').count(), 1);
await page.locator('.faq').screenshot({ path: `${destination}/faq-open-1440.png` });
await page.getByText('Who can join AskHuman?', { exact: true }).press('Enter');
// Chromium browser zoom at 200% (desktop effective viewport 720 CSS pixels).
await page.setViewportSize({ width: 1440, height: 1000 });
await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, '200% zoom overflow');
await page.screenshot({ path: `${destination}/zoom-200.png`, fullPage: true });
await page.evaluate(() => { document.documentElement.style.zoom = ''; });
await page.setViewportSize({ width: 390, height: 844 });
await page.locator('.hero .button').click();
assert.equal(await page.locator('#form-title').evaluate(element => element === document.activeElement), true);
await page.keyboard.press('Tab');
assert.equal(await page.locator('#fullName').evaluate(element => element === document.activeElement), true);
await page.getByRole('button', { name: 'Pre-register as an expert' }).click();
assert.equal(await page.locator('#fullName').getAttribute('aria-invalid'), 'true');
assert.equal(await page.locator('#fullName').evaluate(element => element === document.activeElement), true);
await page.getByLabel('Full name', { exact: true }).fill('Browser QA María 李');
await page.getByLabel('Email address').fill(`qa-${Date.now()}@example.org`);
const areaSearch = page.getByRole('combobox', { name: 'Area of expertise', exact: true });
await areaSearch.fill('software');
assert.equal(await page.locator('#area-options [role=option]').count(), 3);
await areaSearch.press('ArrowDown');
await areaSearch.press('Enter');
assert.equal(await page.locator('#specialty').inputValue(), 'software_development');
assert.equal(await page.getByLabel('Your area of expertise', { exact: true }).isVisible(), false);
await areaSearch.fill('Astrophysics');
assert.equal(await page.getByRole('option', { name: 'Other', exact: true }).count(), 1);
assert.equal(await page.locator('#area-options [role=option]').count(), 1);
await areaSearch.press('Enter');
assert.equal(await page.getByLabel('Your area of expertise', { exact: true }).isVisible(), true);
assert.equal(await page.getByLabel('Your area of expertise', { exact: true }).inputValue(), 'Astrophysics');
await page.getByLabel('Your area of expertise', { exact: true }).fill('Urban planning');
await page.getByLabel('Years of experience in your field').selectOption('under_5');
await page.getByRole('button', { name: 'Pre-register as an expert' }).click();
assert.equal(await page.locator('#consent').getAttribute('aria-invalid'), 'true');
assert.equal(await page.getByLabel('Full name', { exact: true }).inputValue(), 'Browser QA María 李');
await page.locator('#consent').check();
await page.screenshot({ path: `${destination}/form-390.png`, fullPage: false });

let requests = [];
await page.route('**/public/expert-pre-registrations', async route => {
  requests.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() });
  await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"SAVE_UNAVAILABLE"}}' });
});
await page.getByRole('button', { name: 'Pre-register as an expert' }).click();
await page.getByText('We couldn’t save your pre-registration. Please try again.', { exact: true }).waitFor();
assert.equal(await page.locator('#registration').isVisible(), true);
await page.unroute('**/public/expert-pre-registrations');

// Persist the real request, then lose the response: retry must confirm the same row.
let committed;
await page.route('**/public/expert-pre-registrations', async route => {
  requests.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() });
  // Playwright's Node HTTP client does not use Chromium's host resolver mapping.
  const result = await route.fetch({ url: route.request().url().replace('://localhost:', '://host.docker.internal:') });
  assert.equal(result.status(), 200); committed = true;
  await route.abort('failed');
});
await page.getByRole('button', { name: 'Pre-register as an expert' }).click();
await page.getByText('We couldn’t confirm whether your pre-registration was saved. Retry to confirm.', { exact: true }).waitFor();
assert(committed);
await page.unroute('**/public/expert-pre-registrations');
await page.route('**/public/expert-pre-registrations', async route => {
  requests.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() });
  await route.continue();
});
await page.getByRole('button', { name: 'Pre-register as an expert' }).click();
await page.getByRole('heading', { name: 'Your pre-registration is saved.' }).waitFor();
assert.equal(requests.length, 3);
assert.equal(new Set(requests.map(request => request.key)).size, 1);
assert.equal(new Set(requests.map(request => request.body)).size, 1);
assert.equal(await page.locator('#registration').isVisible(), false);
assert.doesNotMatch(await page.locator('#status').innerText(), /November 20, 2026|launch/i);
await page.screenshot({ path: `${destination}/saved-390.png`, fullPage: false });

const states = await context.newPage();
await states.setViewportSize({ width: 320, height: 800 });
await states.goto(`${origin}/experts`);
await states.getByLabel('Full name', { exact: true }).fill('Á'.repeat(120));
await states.getByLabel('Email address').fill('state-check@example.org');
await states.getByRole('combobox', { name: 'Area of expertise', exact: true }).fill('Medicine');
await states.getByRole('option', { name: 'Medicine', exact: true }).click();
await states.getByLabel('Years of experience in your field').selectOption('over_20');
await states.locator('#consent').check();
await states.locator('.hero .button').click();
assert.equal(await states.getByLabel('Full name', { exact: true }).inputValue(), 'Á'.repeat(120));
assert.equal(await states.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
await states.route('**/public/expert-pre-registrations', route => route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, contentType: 'application/json', body: '{"error":{"code":"RATE_LIMITED"}}' }));
await states.getByRole('button', { name: 'Pre-register as an expert' }).click();
await states.getByText('Too many attempts. Please wait and try again.', { exact: true }).waitFor();
assert.equal(await states.locator('button[type=submit]').isDisabled(), true);
await states.getByRole('button', { name: 'Pre-register as an expert' }).waitFor();
await states.unroute('**/public/expert-pre-registrations');
let release;
await states.route('**/public/expert-pre-registrations', async route => {
  await new Promise(resolve => { release = resolve; });
  await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"SAVE_UNAVAILABLE"}}' });
});
await states.getByRole('button', { name: 'Pre-register as an expert' }).click();
await states.getByRole('button', { name: 'Submitting…' }).waitFor();
assert.equal(await states.locator('button[type=submit]').isDisabled(), true);
assert.equal(await states.locator('#registration').getAttribute('aria-busy'), 'true');
while (!release) await new Promise(resolve => setTimeout(resolve, 10));
release();
await states.getByText('We couldn’t save your pre-registration. Please try again.', { exact: true }).waitFor();
await states.unroute('**/public/expert-pre-registrations');
// Leave the request unanswered to exercise the real 15-second timeout.
await states.route('**/public/expert-pre-registrations', () => {});
await states.getByRole('button', { name: 'Pre-register as an expert' }).click();
await states.getByText('We couldn’t confirm whether your pre-registration was saved. Retry to confirm.', { exact: true }).waitFor({ timeout: 20000 });
assert.equal(await states.getByLabel('Full name', { exact: true }).inputValue(), 'Á'.repeat(120));
await states.close();

function luminance(hex) {
  const channels = hex.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}
const contrasts = [];
for (const [foreground, background] of [['4e342e','ffffff'],['4e342e','faf7f0'],['4e342e','f5ebdd'],['4e342e','67e8f9'],['4e342e','a5f3fc'],['0e7490','ffffff'],['0e7490','faf7f0'],['0e7490','f5ebdd'],['8b2020','f5ebdd']]) {
  const a = luminance(foreground), b = luminance(background);
  const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  assert(ratio >= 4.5, `Insufficient text contrast: ${foreground}/${background}`);
  contrasts.push({ foreground, background, ratio });
}

// Cold mobile page: no cache, 150 ms RTT, 1.6 Mbps down / 750 Kbps up.
const cold = await context.newPage();
await cold.setViewportSize({ width: 390, height: 844 });
const cdp = await context.newCDPSession(cold);
await cdp.send('Network.enable');
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1600000 / 8, uploadThroughput: 750000 / 8, connectionType: 'cellular4g' });
const start = Date.now();
await cold.goto(`${origin}/experts`, { waitUntil: 'networkidle' });
const loadMs = Date.now() - start;
const assets = await cold.evaluate(() => performance.getEntriesByType('resource').map(entry => ({ name: new URL(entry.name).pathname, bytes: entry.transferSize })));
const navigationBytes = await cold.evaluate(() => performance.getEntriesByType('navigation')[0].transferSize);
const transferredBytes = navigationBytes + assets.reduce((sum, asset) => sum + asset.bytes, 0);
assert(transferredBytes < 300000, `Initial transfer exceeds 300 KB: ${transferredBytes}`);
assert.equal(assets.some(asset => !asset.name.startsWith('/experts/assets/')), false);
assert.deepEqual(errors, []);
const motionContext = await browser.newContext({ reducedMotion: 'no-preference' });
const moving = await motionContext.newPage({ viewport: { width: 1440, height: 1000 } });
await moving.goto(`${origin}/experts`);
assert.equal(await moving.locator('.expertise-track').count(), 2);
const movingTrack = moving.locator('.expertise-track').first();
const reverseTrack = moving.locator('.expertise-track').nth(1);
assert.equal(await reverseTrack.evaluate(element => getComputedStyle(element).animationDirection), 'reverse');
assert.equal(await movingTrack.evaluate(element => getComputedStyle(element).animationTimingFunction), 'linear');
assert.equal(await movingTrack.evaluate(element => getComputedStyle(element).animationIterationCount), 'infinite');
const groupWidths = await movingTrack.locator('.marquee-group').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width));
assert.equal(groupWidths.length, 2);
assert(Math.abs(groupWidths[0] - groupWidths[1]) < .01, 'Loop copies must have identical width within subpixel precision');
const reverseStart = await reverseTrack.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m41);
const startPosition = await movingTrack.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m41);
await new Promise(resolve => setTimeout(resolve, 600));
const nextPosition = await movingTrack.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m41);
assert(nextPosition < startPosition - 5, 'First row should move left');
const reverseNext = await reverseTrack.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m41);
assert(reverseNext > reverseStart + 5, 'Second row should move right');
await moving.locator('.audience').screenshot({ path: `${destination}/areas-ribbon-1440.png` });
await motionContext.close();
await writeFile(`${destination}/verification.json`, JSON.stringify({ layouts, zoom: '200%', keyboard: true, validation: true,
  realPersistenceAndLostResponseRetry: true, loadingAndRateLimitAndTimeout: true, longUnicodeName: true, contrasts,
  occupiedDesktopHeroColumns: true, fullWidthAnswerColumns: true, keyboardFaq: true,
  noLaunchAnnouncement: true, suggestedAreas: 15, continuousLinearRibbon: true, twoOppositeMarqueeRows: true, noMotionPauseControl: true, continuousMotionBothPreferences: true,
  searchableAreaPicker: true, unmatchedSearchOtherField: true, experienceStartsUnderFive: true, singleLineExperienceHint: true, areaNamesOnly: true,
  retryKeys: 'same key and payload across all retries', transferredBytes, simulatedMobileLoadMs: loadMs, assets, errors }, null, 2));
console.log(JSON.stringify({ layouts, transferredBytes, simulatedMobileLoadMs: loadMs, browserChecks: 'passed' }));
await browser.close();
