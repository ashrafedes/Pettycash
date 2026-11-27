#!/usr/bin/env node
/**
 * Post blog articles to Facebook pages via browser automation
 * (Meta Business Suite composer — no Graph API token needed).
 *
 * One "Create post" publishes to ALL selected pages at once.
 *
 * FIRST TIME — save your Facebook session:
 *   node scripts/post-to-facebook-browser.cjs --login
 *   (a browser opens -> log in to facebook.com -> press Enter here)
 *
 * Then:
 *   node scripts/post-to-facebook-browser.cjs --dry        # preview
 *   node scripts/post-to-facebook-browser.cjs --max=10     # post 10 articles
 *   node scripts/post-to-facebook-browser.cjs --lang=ar    # Arabic versions
 *   node scripts/post-to-facebook-browser.cjs --headed     # watch it work
 *
 * State is kept in fb-posted.json — re-runs only post NEW articles.
 */

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const SESSION_FILE = path.join(ROOT, 'fb-browser-session.json');
const STATE_FILE = path.join(ROOT, 'fb-posted.json');
const LOG_DIR = path.join(ROOT, 'logs');
const SITE = 'https://pettycash.site';
const COMPOSER = 'https://business.facebook.com/latest/composer';

const args = process.argv.slice(2);
const flag = n => args.includes('--' + n);
const opt = (n, d) => { const a = args.find(x => x.startsWith('--' + n + '=')); return a ? a.split('=')[1] : d; };

const DRY = flag('dry');
const LOGIN = flag('login');
const HEADED = flag('headed');
const MAX = parseInt(opt('max', '0'), 10) || Infinity;
const LANG = opt('lang', 'en');
const DELAY_MS = parseInt(opt('delay', '20000'), 10);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const loadState = () => fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {};
const saveState = s => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));

function loadArticles() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'articles-data.js'), 'utf8');
  const articles = eval(src.replace(/export const articles\s*=/, 'const __a =') + '\n;__a;');
  const seen = new Set();
  return articles.filter(a => a.published !== false && a.slug && !seen.has(a.slug) && seen.add(a.slug));
}

const hashtag = kw => '#' + String(kw).trim().replace(/[^\p{L}\p{N}]+/gu, '');

function buildPost(article, lang) {
  const tr = (article.translations && article.translations[lang]) || article.translations.en || {};
  const title = tr.title || tr.metaTitle || article.slug;
  const desc = tr.metaDescription || tr.summary || '';
  const tags = (tr.keywords || []).slice(0, 5).map(hashtag).join(' ');
  const link = `${SITE}/${lang}/articles/${encodeURIComponent(article.slug)}`;
  return { text: [title, '', desc, tags, '', link].filter(Boolean).join('\n'), link, slug: article.slug };
}

// ── login flow ──
async function login() {
  const browser = await chromium.launch({ headless: false });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' });
  console.log('\nLog in to Facebook in the opened window (complete any 2FA).');
  console.log('Session saves automatically once login is detected — you can just watch it close.');

  // c_user cookie is set by Facebook only after a successful login;
  // check both the cookie jar and the page's document.cookie
  for (let i = 0; i < 120; i++) {          // up to 10 minutes
    let loggedIn = false;
    const cookies = await ctx.cookies().catch(() => []);
    if (cookies.some(c => c.name === 'c_user' && /facebook/.test(c.domain))) loggedIn = true;
    if (!loggedIn) {
      const dc = await page.evaluate(() => document.cookie).catch(() => '');
      if (/\bc_user=/.test(dc)) loggedIn = true;
    }
    if (loggedIn) {
      await ctx.storageState({ path: SESSION_FILE });
      await browser.close();
      console.log('Logged in — session saved to', SESSION_FILE);
      return;
    }
    if (!browser.isConnected()) { console.log('Browser closed before login was detected.'); return; }
    await sleep(3000);
  }
  console.log('Timed out waiting for login.');
}

async function dump(page, tag) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const stamp = `${tag}-${Date.now()}`;
  await page.screenshot({ path: path.join(LOG_DIR, stamp + '.png'), fullPage: false }).catch(() => {});
  fs.writeFileSync(path.join(LOG_DIR, stamp + '.html'), await page.content().catch(() => ''), 'utf8');
  console.log(`  debug dump: logs/${stamp}.{png,html}`);
}

// ── Business Suite composer ──
async function createPost(page, post) {
  await page.goto(COMPOSER, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(5000);

  if (/login|checkpoint/i.test(page.url()) || await page.locator('input[name="email"]').count()) {
    throw new Error('Session expired — re-run with --login');
  }

  // dismiss the "Want to create an ad post?" nux and similar popups
  for (const sel of ['[aria-label="Close"]', 'div[role="button"]:has-text("Not now")', 'div[role="button"]:has-text("×")']) {
    const el = page.locator(sel).first();
    if (await el.count()) await el.click().catch(() => {});
  }
  await sleep(800);

  // ── Post to: open the page selector and tick every page ──
  const postTo = page.locator('div[role="combobox"][tabindex="0"]').first();
  if (await postTo.count()) {
    await postTo.click().catch(() => {});
    await sleep(1500);
    const options = page.locator('[role="listbox"] [role="option"], [role="listbox"] [role="checkbox"]');
    const n = await options.count();
    for (let i = 0; i < n; i++) {
      const o = options.nth(i);
      const checked = (await o.getAttribute('aria-checked')) === 'true' || await o.locator('input[type="checkbox"]:checked').count();
      if (!checked) await o.click().catch(() => {});
      await sleep(250);
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page.locator('h3:has-text("Text"), div:has-text("Post details")').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
    await sleep(800);
  }

  // ── write the message (the editor is a contenteditable div on the page) ──
  const editor = page.locator('[contenteditable="true"][aria-label*="dialogue box"], [contenteditable="true"].notranslate').first();
  if (!(await editor.count())) throw new Error('Composer text box not found');
  await editor.click();
  await page.evaluate(t => navigator.clipboard.writeText(t), post.text).catch(() => {});
  await page.keyboard.press('ControlOrMeta+v');
  await sleep(3000); // let the link preview card render

  // ── publish (disabled until text exists; it is a div[role=button]) ──
  const publish = page.locator('div[role="button"]:has-text("Publish")').last();
  if (!(await publish.count())) throw new Error('Publish button not found');
  for (let i = 0; i < 20; i++) {                       // wait for it to enable
    if ((await publish.getAttribute('aria-disabled')) !== 'true') break;
    await sleep(1000);
  }
  await publish.click();
  await sleep(6000);

  // confirm: editor cleared or composer closed
  const ed = page.locator('[contenteditable="true"][aria-label*="dialogue box"]').first();
  const remaining = await ed.count() ? (await ed.innerText().catch(() => '')) : '';
  if (remaining.trim().length > 10) throw new Error('Publish did not confirm — text still in composer');
}

async function main() {
  if (LOGIN) return login();

  const articles = loadArticles();
  const state = loadState();
  const sorted = [...articles].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const pending = sorted.filter(a => !(state[a.slug] && state[a.slug].browser));

  console.log(`Articles: ${articles.length} | pending: ${pending.length} | lang=${LANG}`);
  if (!pending.length) { console.log('All articles already posted.'); return; }

  const queue = pending.slice(0, MAX === Infinity ? pending.length : MAX);
  if (DRY) {
    queue.forEach(a => { const p = buildPost(a, LANG); console.log(`[DRY] ${a.slug}\n${p.text.split('\n').slice(0, 4).join('\n')}\n`); });
    return;
  }
  if (!fs.existsSync(SESSION_FILE)) { console.error('No saved session — run: node scripts/post-to-facebook-browser.cjs --login'); process.exit(1); }

  const browser = await chromium.launch({ headless: !HEADED });
  const ctx = await browser.newContext({
    storageState: SESSION_FILE,
    viewport: { width: 1280, height: 900 },
    permissions: ['clipboard-write', 'clipboard-read'],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  });
  const page = await ctx.newPage();

  let done = 0, failed = 0;
  for (const art of queue) {
    const post = buildPost(art, LANG);
    try {
      await createPost(page, post);
      (state[art.slug] = state[art.slug] || {}).browser = new Date().toISOString();
      saveState(state);
      done++;
      console.log(`[OK ${done}] ${art.slug}`);
    } catch (e) {
      failed++;
      console.error(`[FAIL] ${art.slug}: ${e.message}`);
      await dump(page, 'fb-fail');
      if (/session expired/i.test(e.message)) break;
    }
    if (done >= MAX) break;
    await sleep(DELAY_MS);
  }
  await browser.close();
  console.log(`Done. posted=${done} failed=${failed}`);
}

main().catch(e => { console.error('Fatal:', e.message); process.exit(1); });
