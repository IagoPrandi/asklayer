// Browser QA only: does not submit registrations or initiate consultations.
// Container: install playwright in its isolated node_modules, then run this script.
// A host run may explicitly set PLAYWRIGHT_MODULE and PLAYWRIGHT_EXECUTABLE.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE || undefined });
const origin = process.env.LANDING_QA_ORIGIN ?? 'http://localhost:3100';
const destination = 'output/playwright/institutional-landing';
const headlines = { en: 'Is AI always right?', 'pt-BR': 'Será que a IA está sempre certa?' };
const expertHeadlines = { en: 'Work with AI. Don’t be replaced by it.', 'pt-BR': 'Trabalhe com a IA. Não seja substituído por ela.' };
const heroFontSizes = new Map();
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
  // The local preview doesn't serve the hosted analytics script.
  await page.route('**/_vercel/insights/script.js', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  for (const [language, headline] of Object.entries(headlines)) {
    for (const width of [320, 390, 768, 769, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const response = await page.goto(`${origin}/?lang=${language}`);
      assert.equal(response.status(), 200);
      assert.equal(await page.locator('h1').innerText(), headline);
      assert.equal(await page.title(), headline);
      const intro = page.locator('.hero-copy .intro > p');
      assert.equal(await intro.count(), 2);
      const [titleSize, introSize] = await page.locator('.hero h1, .hero .intro').evaluateAll(elements => elements.map(element => parseFloat(getComputedStyle(element).fontSize)));
      assert.ok(titleSize >= 32 && titleSize <= 48, `Hero title size: ${language}/${width}`);
      assert.ok(introSize >= 16 && introSize <= 20, `Hero intro size: ${language}/${width}`);
      heroFontSizes.set(width, [titleSize, introSize]);
      assert.equal(await page.locator('meta[name=description]').getAttribute('content'), await intro.first().innerText());
      assert.equal(await intro.last().locator('strong').innerText(), 'AskHuman');
      assert.equal(await page.locator('html').getAttribute('lang'), language);
      assert.equal(await page.locator('h1').count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Overflow: ${language}/${width}`);
      assert.equal(await page.locator('header nav').count(), 0);
      assert.equal(await page.locator('.hero-actions .button:visible').count(), 2);
      assert.equal(await page.locator('.button').evaluateAll(buttons => buttons.some(button => button.textContent.includes('↗'))), false);
      const header = page.locator('header');
      const brand = header.locator('.brand');
      const languagePicker = header.locator('#language');
      const menu = header.locator('.header-menu summary');
      const actions = header.locator('.button:visible');
      const compact = width <= 768;
      const row = await brand.boundingBox();
      const languageBox = await languagePicker.boundingBox();
      assert.ok(Math.abs(row.y + row.height / 2 - languageBox.y - languageBox.height / 2) < 1, `Header wrapped: ${language}/${width}`);
      assert.equal(await menu.isVisible(), compact);
      assert.equal(await actions.count(), compact ? 0 : 2);
      await brand.focus();
      await page.keyboard.press('Tab');
      if (compact) {
        const menuBox = await menu.boundingBox();
        const menuIcon = await menu.locator('svg').boundingBox();
        const headerHeight = (await header.boundingBox()).height;
        assert.equal(await languagePicker.evaluate(element => element.matches(':focus-visible')), true);
        assert.ok(Math.abs(menuBox.y - languageBox.y) < 1 && languageBox.x + languageBox.width <= menuBox.x, `Language picker is not beside the menu: ${language}/${width}`);
        assert.ok(Math.abs(menuBox.x + menuBox.width / 2 - menuIcon.x - menuIcon.width / 2) < 1, `Menu icon is not centered: ${language}/${width}`);
        await page.keyboard.press('Tab');
        assert.equal(await menu.evaluate(element => element.matches(':focus-visible')), true);
        await page.keyboard.press('Enter');
        assert.equal(await actions.count(), 2);
        assert.equal((await header.boundingBox()).height, headerHeight);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        if (width === 390) await page.screenshot({ path: `${destination}/mobile-menu-${language}.png` });
        await page.keyboard.press('Tab');
      }
      const connect = actions.first();
      assert.equal(await connect.evaluate(element => element.matches(':focus-visible')), true);
      assert.equal(await connect.evaluate(element => getComputedStyle(element).color), 'rgb(255, 255, 255)');
      if (compact) {
        await menu.focus();
        await page.keyboard.press('Enter');
        assert.equal(await actions.count(), 0);
      }
      assert.equal(await languagePicker.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)');
      assert.equal(await languagePicker.evaluate(element => getComputedStyle(element).borderTopWidth), '0px');
      const first = page.locator('.hero-actions .button').first();
      if (width >= 390) {
        const box = await first.boundingBox();
        assert(box.y + box.height <= 900, `Hero CTA: ${language}/${width}`);
      }
      const faq = page.locator('#faq summary').first();
      await faq.focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#faq details[open]').count(), 1);
      await page.keyboard.press('Enter');
      await page.locator('#for-experts').scrollIntoViewIfNeeded();
      await page.locator('.jerome-painting').scrollIntoViewIfNeeded();
      await page.waitForFunction(() => [...document.querySelectorAll('img')].every(image => image.complete && image.naturalWidth > 0));
      assert.equal(await page.locator('img:not([alt])').count(), 0);
      await page.evaluate(() => window.scrollTo(0, 0));
      if ([390, 1440].includes(width)) await page.screenshot({ path: `${destination}/${language}-${width}.png`, fullPage: true });
      results.push({ language, width, overflow: false, faq: 'keyboard passed', header: compact ? 'single row; keyboard menu passed' : 'single row; visible CTAs', images: 'decoded' });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${origin}/?lang=${language}`);
    await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `200% zoom: ${language}`);
    await page.screenshot({ path: `${destination}/${language}-zoom-200.png`, fullPage: true });
  }
  assert.deepEqual(posts, [], 'The institutional page must not send pre-registration events');
  const editorialHeroSection = (await readFile('AskHuman-Landing-Page-Institucional.md', 'utf8'))
    .split('## 02. Hero')[1].split('## 03. Como funciona')[0];
  const editorialHero = editorialHeroSection.split('**CTA principal:**')[0].trim().split(/\r?\n\r?\n/);
  await page.goto(`${origin}/?lang=pt-BR`);
  assert.equal(await page.locator('h1').innerText(), editorialHero[0].replace(/^# /, ''));
  assert.deepEqual(await page.locator('.hero-copy .intro > p').allInnerTexts(), editorialHero.slice(1).map(paragraph => paragraph.replaceAll('**', '')));
  assert.equal(await page.getByText('Respostas confirmadas pelos especialistas', { exact: true }).count(), 0);
  assert.equal(await page.locator('header .button-secondary:visible').innerText(), 'Torne-se especialista');
  assert.equal(await page.locator('.hero-actions .button-secondary').innerText(), 'Faça parte como especialista');
  // Reduced motion still plays the conversation, without movement effects.
  await page.waitForFunction(() => document.querySelector('.composer-text').textContent.length > 8);
  const reducedQuestion = page.locator('.turn-user').first();
  await page.locator('.turn-user[data-state=shown]').first().waitFor({ timeout: 10000 });
  assert.equal(await reducedQuestion.evaluate(element => getComputedStyle(element).animationName), 'none');
  assert.equal(await page.locator('.composer-text').evaluate(element => getComputedStyle(element, '::after').animationName), 'none');
  // Both user turns are typed and the whole exchange plays in order.
  const motion = await browser.newContext({ reducedMotion: 'no-preference', locale: 'pt-BR', viewport: { width: 1440, height: 900 } });
  const animated = await motion.newPage();
  animated.on('pageerror', error => errors.push(error.message));
  animated.on('response', response => { if (response.status() >= 400) failures.push({ url: response.url(), status: response.status() }); });
  animated.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await animated.goto(`${origin}/?lang=pt-BR`);
  // A wheel gesture over the animated transcript scrolls the page in either direction.
  await animated.locator('.is-animated .conversation-window').hover();
  await animated.mouse.wheel(0, 160);
  await animated.waitForFunction(() => scrollY >= 160, null, { timeout: 2000 });
  await animated.mouse.wheel(0, -160);
  await animated.waitForFunction(() => scrollY === 0, null, { timeout: 2000 });
  const turns = animated.locator('.conversation [data-step]');
  const shown = animated.locator('.conversation [data-state=shown]');
  assert.equal(await turns.count(), 6);
  await animated.waitForFunction(() => document.querySelector('.composer-text').textContent.length > 8);
  assert.equal(await shown.count(), 0);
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
  const messages = {
    'pt-BR': [/Minha loja virtual/, /desconto ou dar frete grátis/, /Não sei qual ajudaria mais/, /começaria pelo frete grátis.*confirmar com uma especialista/s, /cadastro obrigatório.*comprem sem criar uma conta/s, /Marina tinha razão.*desconto.*frete grátis.*compra sem cadastro/s],
    en: [/My online store/, /discount or make shipping free/, /I’m not sure which would help/, /start with free shipping.*ask a specialist to check/s, /required sign-up.*buy as guests/s, /Marina was right.*discount.*free shipping.*Guest checkout/s],
  };
  for (const [language, width] of [['pt-BR', 1440], ['en', 390]]) {
    if (language === 'en') {
      await animated.setViewportSize({ width, height: 900 });
      await animated.locator('.conversation').scrollIntoViewIfNeeded();
    }
    for (const [index, message] of messages[language].entries()) {
      if (index === 2) {
        await animated.waitForFunction(start => document.querySelector('.composer-text').textContent.startsWith(start), language === 'en' ? 'I’m not' : 'Não sei');
        assert.equal(await shown.count(), 2);
      }
      const turn = turns.nth(index);
      await turn.and(shown).waitFor({ timeout: 8000 });
      assert.equal(await shown.count(), index + 1);
      assert.match(await turn.innerText(), message);
    }
    await animated.waitForFunction(element => {
      const area = element.closest('.conversation-window').getBoundingClientRect();
      const message = element.getBoundingClientRect();
      return message.top >= area.top + 12 && message.bottom <= area.bottom;
    }, await turns.last().elementHandle(), { timeout: 2000 });
    await animated.locator('.conversation').screenshot({ path: `${destination}/hero-chat-${language}-${width}.png` });
    if (language === 'pt-BR') {
      await animated.locator('#language').selectOption('en');
      await animated.waitForFunction(() => document.querySelector('.composer-text').textContent.startsWith('My online'));
      assert.equal(await shown.count(), 0);
    }
  }
  // After the conclusion, the loop restarts with the initial question.
  await animated.waitForFunction(() => document.querySelector('.composer-text').textContent.startsWith('My online'));
  assert.equal(await shown.count(), 0);
  await motion.close();
  // Migrate a pre-existing expert-only cookie using the client-side selector.
  await page.setViewportSize({ width: 390, height: 900 });
  await context.clearCookies();
  await context.addCookies([{ name: 'askhuman_language', value: 'pt-BR', domain: new URL(origin).hostname, path: '/experts' }]);
  await page.goto(`${origin}/`);
  await page.locator('#language').selectOption('pt-BR');
  assert.equal(await page.locator('h1').innerText(), headlines['pt-BR']);
  assert.equal(await page.title(), headlines['pt-BR']);
  assert.equal(await page.locator('.hero-copy strong').innerText(), 'AskHuman');
  assert.match(await page.locator('.hero-copy .intro > p').last().innerText(), /^Com a AskHuman,/);
  const cookies = (await context.cookies()).filter(cookie => cookie.name === 'askhuman_language');
  assert.equal(cookies.length, 1);
  assert.equal(cookies[0].path, '/');
  assert.equal(cookies[0].value, 'pt-BR');
  const mobileMenu = page.locator('header .header-menu summary');
  const headerExpert = page.locator('header .header-menu .button-secondary');
  const heroExpert = page.locator('.hero-actions .button-secondary');
  assert.equal(await heroExpert.getAttribute('href'), `${origin}/experts?lang=pt-BR`);
  await mobileMenu.click();
  await page.locator('header .header-menu .button').first().click();
  await page.waitForURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === '/app' && url.searchParams.get('lang') === 'pt-BR');
  await page.goto(`${origin}/?lang=pt-BR`);
  await mobileMenu.click();
  await headerExpert.click();
  await page.waitForURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === '/expert' && url.searchParams.get('lang') === 'pt-BR');
  await page.goto(`${origin}/?lang=pt-BR`);
  await heroExpert.click();
  await page.waitForURL(url => url.pathname === '/experts' && url.searchParams.get('lang') === 'pt-BR');
  assert.equal(await page.locator('html').getAttribute('lang'), 'pt-BR');
  const expertEditorial = (await readFile('docs/PRDs/PRD-Landing-Pre-Cadastro-Especialistas.md', 'utf8'))
    .split('### 4.2 Hero')[1].split('### 4.3')[0].trim().split(/\r?\n\r?\n/);
  assert.deepEqual(await page.locator('.hero .intro > p').allInnerTexts(), expertEditorial.slice(1, 3));
  for (const language of ['pt-BR', 'en']) {
    await page.locator('#language').selectOption(language);
    assert.equal(await page.locator('.hero h1').innerText(), expertHeadlines[language]);
    assert.equal(await page.locator('.hero .intro > p').count(), 2);
    assert.equal(await page.locator('.hero-actions .micro').count(), 0);
    assert.equal(await page.locator('#join').count(), 0);
    assert.equal(await page.locator('section:has(> .closing) + section.faq').count(), 1);
    assert.equal(await page.locator('.faq-list details').count(), 8);
    for (const width of [320, 390, 768, 769, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const compact = width <= 768;
      const buttons = page.locator('header .button:visible');
      const fontSizes = await page.locator('.hero h1, .hero .intro').evaluateAll(elements => elements.map(element => parseFloat(getComputedStyle(element).fontSize)));
      assert.equal(fontSizes[0], heroFontSizes.get(width)[0], `Shared hero title typography: ${language}/${width}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Expert overflow: ${language}/${width}`);
      assert.equal(await mobileMenu.isVisible(), compact);
      assert.equal(await buttons.count(), compact ? 0 : 2);
      const logoBox = await page.locator('header .brand').boundingBox();
      const pickerBox = await page.locator('#language').boundingBox();
      assert.equal(logoBox.y + logoBox.height / 2, pickerBox.y + pickerBox.height / 2);
      assert.equal(await page.locator('#language').evaluate(element => getComputedStyle(element).borderTopWidth), '0px');
      if (compact) await mobileMenu.press('Enter');
      assert.equal(await buttons.count(), 2);
      const register = new URL(await buttons.first().getAttribute('href'), origin);
      const connect = new URL(await buttons.last().getAttribute('href'), origin);
      assert.equal(register.searchParams.get('next'), '/expert');
      assert.equal(connect.searchParams.get('next'), '/app');
      assert.equal(register.searchParams.get('lang'), language);
      assert.equal(connect.searchParams.get('lang'), language);
      assert.equal(await page.locator('.landing-footer nav a:visible').count(), 5);
      assert.equal(await page.locator('.button:not(.button-secondary)').evaluateAll(links => links.every(link => getComputedStyle(link).color === 'rgb(255, 255, 255)' && !link.textContent.includes('↗'))), true);
      if ([390, 1440].includes(width)) await page.screenshot({ path: `${destination}/experts-${language}-${width}.png`, fullPage: true });
      if (compact) await mobileMenu.press('Enter');
    }
  }
  await page.getByRole('link', { name: 'Become an expert', exact: true }).first().click();
  await page.waitForURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === '/expert' && url.searchParams.get('lang') === 'en');
  await page.goto(`${origin}/experts/privacy`);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.locator('#language').selectOption('pt-BR');
  assert.match(await page.locator('main').innerText(), /todo o site AskHuman/);
  // Native GET language selection still works with scripts disabled.
  const noScript = await browser.newContext({ javaScriptEnabled: false, locale: 'en-US', viewport: { width: 320, height: 850 } });
  const native = await noScript.newPage();
  await native.goto(`${origin}/`);
  await native.locator('#language').selectOption('pt-BR');
  await native.locator('.language-picker button').click();
  assert.equal(await native.locator('h1').innerText(), headlines['pt-BR']);
  await native.locator('header .header-menu summary').click();
  assert.equal(await native.locator('header .button:visible').count(), 2);
  assert.equal(await native.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  // Without scripts, all six turns are present and scrollable.
  const transcript = native.getByRole('region', { name: 'Exemplo de conversa' });
  assert.equal(await transcript.locator('[data-step]:visible').count(), 6);
  const editorialTranscript = editorialHeroSection.split(/\r?\nAskHuman\r?\n/)[1]
    .split('---')[0].trim().split(/\r?\n\r?\n/)
    .map(paragraph => paragraph.replaceAll('**', ''));
  assert.deepEqual(await transcript.locator('[data-step] p').allTextContents(), editorialTranscript);
  assert.equal(await transcript.evaluate(element => getComputedStyle(element).overflowY), 'auto');
  await native.goto(`${origin}/experts?lang=pt-BR`);
  await native.locator('header .header-menu summary').click();
  assert.deepEqual(await native.locator('header .button:visible').allInnerTexts(), ['Torne-se especialista', 'Conecte seu agente']);
  await noScript.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
  assert.deepEqual(posts, []);
  await writeFile(`${destination}/verification.json`, JSON.stringify({ results, copy: 'PT hero and transcript match the editorial source; EN/PT metadata and AskHuman emphasis checked', chat: 'Six ordered turns, two typed user turns, visible conclusion on desktop PT and mobile EN, language restart, loop, reduced motion and page scrolling with the pointer over the chat', zoom: ['en', 'pt-BR'], languageCookie: 'root preference; legacy removed', destinations: ['agent sign-in', 'expert landing', 'expert sign-in'], noScript: 'GET language, mobile menu and complete transcript passed', expertOnlyStubs: ['Vercel analytics bootstrap'], pageErrors: errors, httpFailures: failures, postRequests: posts }, null, 2));
  console.log(`PASS: ${results.length} language/viewport layouts, EN/PT chat sequence, 200% zoom, keyboard, images, localized destinations, cookie migration and no-JS.`);
} catch (error) {
  await page.screenshot({ path: `${destination}/failure.png`, fullPage: true });
  throw error;
} finally { await browser.close(); }
