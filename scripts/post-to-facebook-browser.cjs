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
const readline = require('readline');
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
  console.log('When you see your News Feed, come back here and press Enter.');
  await new Promise(res => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question('', () => { rl.close(); res(); }); });
  await ctx.storageState({ path: SESSION_FILE });
  await browser.close();
  console.log('Session saved to', SESSION_FILE);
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
  await sleep(4000);

  if (/login|checkpoint/i.test(page.url()) || await page.locator('input[name="email"]').count()) {
    throw new Error('Session expired — re-run with --login');
  }

  // open the composer dialog if it didn't open automatically
  const dialog = page.getByRole('dialog').last();
  const createBtn = page.getByRole('button', { name: /create post/i }).first();
  if (!(await dialog.isVisible().catch(() => false)) && await createBtn.count()) {
    await createBtn.click();
    await sleep(3000);
  }

  // ── Post to: select all pages ──
  const selectAll = page.getByRole('checkbox', { name: /select all/i }).first();
  if (await selectAll.count() && !(await selectAll.isChecked().catch(() => true))) {
    await selectAll.check().catch(() => selectAll.click());
    await sleep(500);
  } else if (!(await selectAll.count())) {
    // no "select all" — check every unchecked checkbox in the Post to panel
    const boxes = page.locator('[role="dialog"] [role="checkbox"], [role="dialog"] input[type="checkbox"]');
    const n = await boxes.count();
    for (let i = 0; i < n; i++) {
      const b = boxes.nth(i);
      if (!(await b.isChecked().catch(() => true))) await b.check().catch(() => b.click().catch(() => {}));
    }
    await sleep(500);
  }

  // ── write the message ──
  const editor = page.locator('[role="dialog"] [contenteditable="true"]').first();
  if (!(await editor.count())) throw new Error('Composer text box not found');
  await editor.click();
  // paste multi-line text via clipboard for reliability
  await page.evaluate(t => navigator.clipboard.writeText(t), post.text).catch(() => {});
  await page.keyboard.press('ControlOrMeta+v').catch(async () => {
    await editor.fill('').catch(() => {});
    await page.keyboard.insertText(post.text);
  });
  await sleep(2500); // let the link preview card render

  // ── publish ──
  const shareBtn = page.getByRole('button', { name: /^(share now|share|publish)$/i }).first()
    .or(page.locator('[role="dialog"] [role="button"]:has-text("Share now")').first())
    .or(page.locator('[role="dialog"] [role="button"]:has-text("Publish")').first());
  if (!(await shareBtn.count())) throw new Error('Share button not found');
  await shareBtn.first().click();
  await sleep(5000);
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
