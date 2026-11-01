// Browser QA only: does not submit registrations or initiate consultations.
// Container: install playwright in its isolated node_modules, then run this script.
// A host run may explicitly set PLAYWRIGHT_MODULE and PLAYWRIGHT_EXECUTABLE.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE || undefined });
const origin = process.env.LANDING_QA_ORIGIN ?? 'http://127.0.0.1:3101';
const destination = 'output/playwright/institutional-landing';
await mkdir(destination, { recursive: true });
const context = await browser.newContext({ reducedMotion: 'reduce', locale: 'en-US' });
const page = await context.newPage();
const errors = [];
const failures = [];
const posts = [];
page.on('pageerror', error => errors.push(error.message));
page.on('response', response => { if (response.status() >= 400) failures.push({ url: response.url(), status: response.status() }); });
page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
const results = [];
try {
  // The visual-only fixture intentionally has no analytics service or database.
  await page.route('**/_vercel/insights/script.js', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await page.route('**/public/expert-landing-events', route => route.fulfill({ status: 204, body: '' }));
  for (const [language, headline] of [['en', 'Wisdom, a prompt away.'], ['pt-BR', 'A sabedoria a um prompt de distância.']]) {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const response = await page.goto(`${origin}/?lang=${language}`);
      assert.equal(response.status(), 200);
      assert.equal(await page.locator('h1').innerText(), headline);
      assert.equal(await page.locator('html').getAttribute('lang'), language);
      assert.equal(await page.locator('h1').count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Overflow: ${language}/${width}`);
      assert.equal(await page.locator('header nav a:visible').count(), 4, `Navigation: ${language}/${width}`);
      const first = page.locator('.hero-actions .button');
      if (width >= 390) {
        const box = await first.boundingBox();
        assert(box.y + box.height <= 900, `Hero CTA: ${language}/${width}`);
      }
      const faq = page.locator('#faq summary').first();
      await faq.focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#faq details[open]').count(), 1);
      await page.keyboard.press('Enter');
      await page.locator('header .button').click();
      assert.equal(new URL(page.url()).hash, '#connect');
      assert.equal(await page.locator('#connect').evaluate(element => element === document.activeElement), true);
      await page.locator('#for-experts').scrollIntoViewIfNeeded();
      await page.locator('.jerome-painting').scrollIntoViewIfNeeded();
      await page.waitForFunction(() => [...document.querySelectorAll('img')].every(image => image.complete && image.naturalWidth > 0));
      assert.equal(await page.locator('img:not([alt])').count(), 0);
      await page.evaluate(() => window.scrollTo(0, 0));
      if ([390, 1440].includes(width)) await page.screenshot({ path: `${destination}/${language}-${width}.png`, fullPage: true });
      results.push({ language, width, overflow: false, faq: 'keyboard passed', connect: 'focus passed', images: 'decoded' });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${origin}/?lang=${language}`);
    await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `200% zoom: ${language}`);
    await page.screenshot({ path: `${destination}/${language}-zoom-200.png`, fullPage: true });
  }
  assert.deepEqual(posts, [], 'The institutional page must not send pre-registration events');
  const originalCopy = (await readFile('AskHuman-Landing-Page-Institucional.md', 'utf8')).split('# Recomenda')[0].split('## 01. Header')[1];
  const suppliedCopy = originalCopy.replace(/[*#]/g, '').replace(/\s+/g, ' ');
  await page.goto(`${origin}/?lang=pt-BR`);
  for (const chunk of await page.locator('main [data-copy], header nav [data-copy], footer [data-copy]').allTextContents()) {
    assert(suppliedCopy.includes(chunk.replace(/\s+/g, ' ').trim()), `Copy absent from supplied document: ${chunk}`);
  }
  // Preserve authored casing and include answers inside the native closed accordions.
  const visibleCopy = (await page.locator('body').textContent()).replace(/\s+/g, ' ');
  for (const line of originalCopy.split('\n').map(value => value.trim())) {
    // Lines quoted with > describe illustrations and are not displayed.
    if (!line || line === '---' || line.startsWith('>') || /^## \d+\./.test(line)) continue;
    const authored = line.replace(/^#+\s*/, '').replace(/\*/g, '')
      .replace(/^(?:Navegação|CTA(?: principal| secundário)?):\s*/, '').replace(/^\d+\s+—\s+/, '');
    for (const chunk of authored.split(' · ')) assert(visibleCopy.includes(chunk.replace(/\s+/g, ' ')), `Supplied copy missing from page: ${chunk}`);
  }
  // Reduced motion still plays the conversation, without movement effects.
  await page.waitForFunction(() => document.querySelector('.composer-text').textContent.length > 8);
  await page.locator('.scene.is-active .turn-user[data-state=shown]').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.scene.is-active .turn-user').evaluate(element => getComputedStyle(element).animationName), 'none');
  // With motion, messages are typed, sent and received in order; language changes restart the scene.
  const motion = await browser.newContext({ reducedMotion: 'no-preference', locale: 'pt-BR', viewport: { width: 1440, height: 900 } });
  const animated = await motion.newPage();
  animated.on('pageerror', error => errors.push(error.message));
  await animated.goto(`${origin}/?lang=pt-BR`);
  const scene = animated.locator('.scene').first();
  await animated.waitForFunction(() => document.querySelector('.composer-text').textContent.length > 8);
  assert.equal(await scene.locator('.turn-user').getAttribute('data-state'), 'hidden');
  const cardBeforeWrap = await animated.locator('.conversation').boundingBox();
  // A long question being typed wraps inside the composer, stays inside the card and does not change the card height.
  await animated.waitForFunction(() => document.querySelector('.composer-text').textContent.length > 90);
  const card = await animated.locator('.conversation').boundingBox();
  assert.equal(card.height, cardBeforeWrap.height, 'The conversation card changed height while typing');
  const lineHeight = await animated.locator('.composer-text').evaluate(element => parseFloat(getComputedStyle(element).lineHeight));
  assert((await animated.locator('.composer-text').boundingBox()).height > lineHeight * 1.5, 'The typed question did not wrap');
  for (const control of ['.composer', '.composer-send']) {
    const box = await animated.locator(control).boundingBox();
    assert(box.x + box.width <= card.x + card.width, `${control} overflows the conversation card`);
  }
  await scene.locator('.turn-user[data-state=shown]').waitFor({ timeout: 10000 });
  await scene.locator('.expert-answer[data-state=typing]').waitFor({ timeout: 6000 });
  await animated.screenshot({ path: `${destination}/hero-animated-pt-1440.png` });
  await scene.locator('.agent-closing[data-state=shown]').waitFor({ timeout: 25000 });
  assert.equal(await scene.locator('.contact-chip').isVisible(), true);
  // A new scene starts empty, so wait for its activation rather than visible content.
  await animated.locator('.scene.is-active').nth(0).and(animated.locator('.scene').nth(1)).waitFor({ state: 'attached', timeout: 15000 });
  await animated.locator('#language').selectOption('en');
  await animated.waitForFunction(() => document.querySelector('.composer-text').textContent.startsWith('Our software'));
  assert.equal(await animated.locator('.scene.is-active .turn-user').getAttribute('data-state'), 'hidden');
  await motion.close();
  // Migrate a pre-existing expert-only cookie using the client-side selector.
  await context.clearCookies();
  await context.addCookies([{ name: 'askhuman_language', value: 'pt-BR', domain: new URL(origin).hostname, path: '/experts' }]);
  await page.goto(`${origin}/`);
  await page.locator('#language').selectOption('pt-BR');
  assert.equal(await page.locator('h1').innerText(), 'A sabedoria a um prompt de distância.');
  assert.match(await page.title(), /A sabedoria/);
  const cookies = (await context.cookies()).filter(cookie => cookie.name === 'askhuman_language');
  assert.equal(cookies.length, 1);
  assert.equal(cookies[0].path, '/');
  assert.equal(cookies[0].value, 'pt-BR');
  assert.equal(await page.locator('.hero-actions a[data-language-link]').getAttribute('href'), `${origin}/experts?lang=pt-BR`);
  await page.locator('.hero-actions a[data-language-link]').click();
  await page.waitForLoadState('load');
  assert.equal(await page.locator('html').getAttribute('lang'), 'pt-BR');
  await page.locator('#registration button[type=submit]').click();
  assert.equal(await page.locator('#fullName').getAttribute('aria-invalid'), 'true');
  await page.locator('#fullName').fill('Browser QA');
  await page.locator('#email').fill('browser-qa@example.org');
  await page.locator('#language').selectOption('en');
  assert.equal(await page.locator('#fullName').inputValue(), 'Browser QA');
  assert.equal(await page.locator('#email').inputValue(), 'browser-qa@example.org');
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Expert regression: ${width}`);
  }
  await page.goto(`${origin}/experts/privacy`);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.locator('#language').selectOption('pt-BR');
  assert.match(await page.locator('main').innerText(), /todo o site AskHuman/);
  // Native GET language selection still works with scripts disabled.
  const noScript = await browser.newContext({ javaScriptEnabled: false, locale: 'en-US' });
  const native = await noScript.newPage();
  await native.goto(`${origin}/`);
  await native.locator('#language').selectOption('pt-BR');
  await native.locator('.language-picker button').click();
  assert.equal(await native.locator('h1').innerText(), 'A sabedoria a um prompt de distância.');
  // Without scripts, the first conversation is complete and static.
  assert.equal(await native.locator('.scene.is-active .agent-closing').isVisible(), true);
  await noScript.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
  // Existing expert analytics sends view events only after a user action on its CTA/form.
  assert(posts.every(url => new URL(url).pathname === '/public/expert-landing-events'));
  await writeFile(`${destination}/verification.json`, JSON.stringify({ results, copy: 'PT compared with supplied document: no added editorial text and no missing authored copy', zoom: ['en', 'pt-BR'], languageCookie: 'root preference; legacy removed', expertForm: 'validation and input preservation; no submission', noScript: 'GET language passed', expertOnlyStubs: ['Vercel analytics bootstrap', 'aggregate form-start event'], pageErrors: errors, httpFailures: failures, postRequests: posts }, null, 2));
  console.log(`PASS: ${results.length} language/viewport layouts, 200% zoom, keyboard, images, cookie migration, no-JS and expert form regression.`);
} catch (error) {
  await page.screenshot({ path: `${destination}/failure.png`, fullPage: true });
  throw error;
} finally { await browser.close(); }
