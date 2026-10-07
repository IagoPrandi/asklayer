// One-off design QA, not a production integration test. Run inside the Playwright container.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
const destination = '/work/output/playwright/m1';
await mkdir(destination, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
await page.goto('file:///work/docs/mini-app-m1/index.html');
await page.locator('#preview-controls summary').click();
await page.evaluate(() => document.fonts.ready);
console.log((await page.locator('main').innerText()).slice(0, 350));
const screens = await page.locator('#screen option').evaluateAll(options => options.map(option => option.value));
const widths = [320, 360, 390, 430, 768, 1024, 1440];
const failures = [];
if (!await page.evaluate(() => document.fonts.check('600 36px "Cormorant Garamond"'))) failures.push('Local Cormorant Garamond font did not load');
let layouts = 0;
for (const theme of ['light', 'dark']) {
  if (theme === 'dark') await page.getByRole('button', { name: 'Dark theme', exact: true }).click();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    for (const screen of screens) {
      await page.locator('#screen').selectOption(screen);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) failures.push(`${theme}/${width}/${screen}: horizontal overflow`);
      if (await page.locator('main h1').count() !== 1) failures.push(`${screen}: heading hierarchy`);
      const unlabeled = await page.locator('main input, main textarea, main select').evaluateAll(elements => elements.filter(el => !el.labels?.length).length);
      if (unlabeled) failures.push(`${screen}: missing field labels`);
      if (screen === 'home') {
        const separated = await page.locator('.account-summary').evaluate(section => {
          const status = section.querySelector('.badge').getBoundingClientRect();
          const action = section.querySelector('button').getBoundingClientRect();
          return action.top >= status.bottom + 8;
        });
        if (!separated) failures.push(`${theme}/${width}: identity status and settings button need separate lines and spacing`);
      }
      layouts++;
      if (width === 390 && ['goal', 'details', 'home', 'history', 'settings', 'checkout'].includes(screen)) {
        await page.locator('#preview-controls summary').click();
        await page.locator('.brand').click();
        await page.screenshot({ path: `${destination}/${theme}-${screen}-390.png`, fullPage: true });
        await page.locator('#preview-controls summary').click();
      }
    }
  }
}
await page.locator('#screen').selectOption('goal');
await page.locator('main button[data-screen="type"]').click();
if (!(await page.locator('#feedback').innerText()).includes('Choose a participation')) failures.push('Goal selection did not block progression');
await page.locator('[data-goal="earn_answers"]').click();
await page.locator('main button[data-screen="type"]').click();
await page.locator('[data-type="company"]').click();
await page.locator('main button[data-screen="details"]').click();
if (!(await page.locator('main').innerText()).includes('Company LinkedIn page')) failures.push('Company fields absent');
await page.locator('#company').fill('Example Studio');
await page.locator('#industry').selectOption('software');
await page.locator('.brand').click();
await page.setViewportSize({ width: 390, height: 900 });
await page.screenshot({ path: `${destination}/dark-company-details-390.png`, fullPage: true });
await page.locator('#name').fill('<script>alert("private")</script>');
await page.locator('#screen').selectOption('review');
if (await page.locator('main script').count()) failures.push('Private profile HTML executed');
await page.locator('#screen').selectOption('details');
if (await page.locator('#name').inputValue() !== '<script>alert("private")</script>') failures.push('Draft values lost on Back');
await page.locator('#screen').selectOption('payout');
await page.locator('#wallet').fill('11111111111111111111111111111111');
await page.getByLabel('This wallet is authorized').check();
await page.getByRole('button', { name: 'Continue', exact: true }).click();
if (!(await page.locator('#feedback').innerText()).includes('Ownership proof is required')) failures.push('Paid registration advanced without proof');
await page.locator('#screen').selectOption('background');
await page.locator('#summary').fill('Fictional representative background for design QA.');
await page.getByLabel('No previous experience', { exact: true }).check();
await page.getByLabel('No formal education listed', { exact: true }).check();
await page.getByRole('button', { name: 'Continue', exact: true }).click();
if (await page.locator('#screen').inputValue() !== 'expertise') failures.push('Explicit background declarations blocked progression');
await page.locator('#screen').selectOption('profile');
page.once('dialog', dialog => dialog.dismiss());
await page.getByRole('button', { name: 'Apply recommended settings', exact: true }).click();
if (!(await page.locator('main').innerText()).includes('Current goal: Earn by answering')) failures.push('Cancelled preset modified goal');
await page.locator('#screen').selectOption('home');
if (await page.locator('main h1').innerText() !== '<script>alert("private")</script>') failures.push('Home must show the entered private name as escaped text');
if (await page.locator('.profile-company').innerText() !== 'Example Studio') failures.push('Home must show the entered company');
if (await page.locator('.profile-specialty').innerText() !== 'Software') failures.push('Home must show the company industry separately');
if (await page.locator('.profile-response-area').innerText() !== 'Response area not selected') failures.push('An incomplete draft must not borrow sample response-area data');
if (await page.locator('#navigation button').count() !== 3) failures.push('Account navigation must have three destinations');
if (!(await page.locator('#earned-title').innerText()).includes('Earned')) failures.push('Earned is missing from Home');
if ((await page.locator('main').innerText()).includes('Pending earnings')) failures.push('Pending earnings must not be displayed');
await page.locator('#screen').selectOption('history');
if (await page.locator('.answer-list > li').count() !== 2) failures.push('History must show two sample answer rows');
if (await page.getByRole('button', { name: 'Open answer', exact: true }).count()) failures.push('History must open by clicking the row');
await page.locator('#filter').selectOption('paid');
if (await page.locator('.answer-list > li').count() !== 1) failures.push('Paid filter must show one answer');
await page.locator('[data-answer="fit"] .answer-question').click();
if (!(await page.locator('main').innerText()).includes('Look for consistent retention')) failures.push('Paid row opened the wrong answer');
if (!(await page.locator('main').innerText()).includes('Held for settlement')) failures.push('Held answer incorrectly displayed as delivered');
await page.getByRole('button', { name: 'Back to history', exact: true }).click();
if (await page.locator('#filter').inputValue() !== 'paid') failures.push('History filter lost on return');
await page.locator('#filter').selectOption('free');
await page.locator('[data-answer="lead"]').focus();
await page.keyboard.press('Enter');
if (!(await page.locator('main').innerText()).includes('Start with the business problem')) failures.push('Keyboard activation opened the wrong answer');
await page.locator('#screen').selectOption('home');
if (!await page.locator('.earned').evaluate(el => getComputedStyle(el).backgroundImage.includes('05-green-botanical-pattern'))) failures.push('Earned must use the ornamented background');
await page.locator('#screen').selectOption('settings');
if (await page.locator('main .card').count()) failures.push('Settings must not use cards');
if (await page.locator('main .settings-list').count() !== 3) failures.push('Settings must use section lists');
await page.locator('#scenario').selectOption('error');
await page.getByText('Wallet details', { exact: true }).click();
if (!(await page.locator('main').innerText()).includes('Wallet balance unavailable')) failures.push('RPC error design missing');
if ((await page.locator('main').innerText()).includes('12.40')) failures.push('Wallet value shown under RPC error');
await page.locator('#screen').selectOption('checkout');
for (const state of ['pending', 'uncertain', 'confirmed', 'request_expired', 'error']) {
  await page.locator('#scenario').selectOption(state);
  if (await page.getByRole('button', { name: 'Connect wallet and review payment' }).isEnabled()) failures.push(`Checkout allowed new payment in ${state}`);
}
await page.locator('#screen').selectOption('home');
await page.locator('#scenario').selectOption('expired');
if ((await page.locator('main').innerText()).includes('5.00')) failures.push('Expired session displays private balance');
await page.locator('#scenario').selectOption('default');
const individualPage = await browser.newPage();
individualPage.on('pageerror', error => errors.push(error.message));
await individualPage.goto('file:///work/docs/mini-app-m1/index.html');
await individualPage.locator('#preview-controls summary').click();
await individualPage.locator('#screen').selectOption('type');
await individualPage.locator('[data-type="individual"]').click();
await individualPage.locator('#screen').selectOption('details');
await individualPage.locator('#name').fill('Renée Morgan de Albuquerque');
await individualPage.locator('#screen').selectOption('background');
await individualPage.locator('#organization').fill('Example Design Studio');
await individualPage.locator('#role').fill('Software Engineering');
await individualPage.locator('#screen').selectOption('expertise');
await individualPage.locator('#area').selectOption('logistics');
await individualPage.locator('#screen').selectOption('home');
if (await individualPage.locator('main h1').innerText() !== 'Renée Morgan de Albuquerque') failures.push('Individual Home must show the entered personal name');
if (await individualPage.locator('.profile-company').innerText() !== 'Example Design Studio') failures.push('Individual Home must show the current organization');
if (await individualPage.locator('.profile-specialty').innerText() !== 'Software Engineering') failures.push('Individual Home must show the professional specialty');
if (await individualPage.locator('.profile-response-area').innerText() !== 'Logistics') failures.push('Response area must remain distinct from professional specialty');
await individualPage.setViewportSize({ width: 320, height: 900 });
if (await individualPage.evaluate(() => document.documentElement.scrollWidth > innerWidth)) failures.push('Personal header must wrap at 320 px');
await individualPage.setViewportSize({ width: 390, height: 900 });
await individualPage.locator('#preview-controls summary').click();
for (const theme of ['light', 'dark']) {
  await individualPage.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
  await individualPage.screenshot({ path: `${destination}/${theme}-home-390.png`, fullPage: true });
}
await individualPage.close();
const contrasts = [];
const luminance = hex => {
  const rgb = hex.match(/\w\w/g).map(value => parseInt(value, 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
};
for (const theme of ['light', 'dark']) {
  await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
  const tokens = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return Object.fromEntries(['paper', 'surface', 'ink', 'muted', 'primary', 'on-primary', 'accent', 'control-line', 'soft', 'pattern-ink'].map(name => [name, style.getPropertyValue(`--${name}`).trim().slice(1)]));
  });
  for (const [foreground, background, threshold] of [['ink', 'paper', 4.5], ['ink', 'surface', 4.5], ['muted', 'surface', 4.5], ['muted', 'paper', 4.5], ['primary', 'surface', 4.5], ['primary', 'soft', 4.5], ['accent', 'soft', 4.5], ['on-primary', 'primary', 4.5], ['control-line', 'surface', 3], ['control-line', 'paper', 3]]) {
    const values = [luminance(tokens[foreground]), luminance(tokens[background])].sort((a, b) => a - b);
    const ratio = (values[1] + .05) / (values[0] + .05);
    contrasts.push({ theme, foreground, background, ratio: Number(ratio.toFixed(2)), threshold });
    if (ratio < threshold) failures.push(`${theme}: ${foreground}/${background} contrast ${ratio.toFixed(2)}`);
  }
  // Bound image pixels under the base tint; the irregular wear wash adds only paper color.
  const tint = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--button-shade').match(/[\d.]+/g).map(Number));
  for (const pixel of [0, 255]) {
    const blended = tint.slice(0, 3).map(channel => Math.round(channel * tint[3] + pixel * (1 - tint[3]))).map(channel => channel.toString(16).padStart(2, '0')).join('');
    const values = [luminance(tokens['pattern-ink']), luminance(blended)].sort((a, b) => a - b);
    const ratio = (values[1] + .05) / (values[0] + .05);
    contrasts.push({ theme, foreground: 'patterned-button text', background: `tinted pixel ${pixel}`, ratio: Number(ratio.toFixed(2)), threshold: 4.5 });
    if (ratio < 4.5) failures.push(`${theme}: patterned-button contrast ${ratio.toFixed(2)}`);
  }
  const wornValues = [luminance(tokens['pattern-ink']), luminance(tokens.paper)].sort((a, b) => a - b);
  const wornRatio = (wornValues[1] + .05) / (wornValues[0] + .05);
  contrasts.push({ theme, foreground: 'patterned-button text', background: 'fully worn paper wash', ratio: Number(wornRatio.toFixed(2)), threshold: 4.5 });
  if (wornRatio < 4.5) failures.push(`${theme}: worn paper wash contrast ${wornRatio.toFixed(2)}`);
}
await page.locator('#screen').selectOption('goal');
await page.locator('#preview-controls summary').click();
await page.setViewportSize({ width: 1440, height: 1000 });
await page.screenshot({ path: `${destination}/dark-goal-1440.png`, fullPage: true });
const report = { layouts, widths, screens, themes: ['light', 'dark'], contrasts, errors, failures, limitations: ['Fictional data only; no authentication, database, RPC, wallet, or payment integration', 'No Telegram client, virtual keyboard, screen reader, or 4G timing homologation'] };
await writeFile(`${destination}/verification.json`, JSON.stringify(report, null, 2) + '\n');
await browser.close();
console.log(JSON.stringify(report));
if (errors.length || failures.length) process.exitCode = 1;
