#!/usr/bin/env node
/**
 * Post blog articles to Facebook pages via browser automation —
 * posts directly on each page (facebook.com), no Business Suite.
 *
 * Flow per page: open page -> "Switch Now" (act as the page) ->
 * "What's on your mind?" -> paste text -> Next -> Post.
 *
 * FIRST TIME — save your Facebook session:
 *   node scripts/post-to-facebook-browser.cjs --login
 *   (a browser opens -> log in -> session saves automatically on detection)
 *
 * Then:
 *   node scripts/post-to-facebook-browser.cjs --dry        # preview
 *   node scripts/post-to-facebook-browser.cjs --max=10     # post 10
 *   node scripts/post-to-facebook-browser.cjs --lang=ar    # Arabic versions
 *   node scripts/post-to-facebook-browser.cjs --headed     # watch it work
 *
 * State is kept in fb-posted.json — re-runs only post what's missing.
 */

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const SESSION_FILE = path.join(ROOT, 'fb-browser-session.json');
const STATE_FILE = path.join(ROOT, 'fb-posted.json');
const LOG_DIR = path.join(ROOT, 'logs');
const SITE = 'https://pettycash.site';

// All 12 pages you manage (facebook.com URLs)
const PAGES = [
  { id: 'masrtube', name: 'قناة مصرتيوب', url: 'https://www.facebook.com/profile.php?id=100063949755538' },
  { id: 'akbarbaladnamasr', name: 'اخبار بلدنا مصر', url: 'https://www.facebook.com/akbarbaladnamasr' },
  { id: 'schoolonline', name: 'القناة التعليمية للمتفوقين', url: 'https://www.facebook.com/schoolonline.eg' },
  { id: 'mcent1channel', name: 'قناة نص مشكل', url: 'https://www.facebook.com/mcent1channel' },
  { id: 'onlineschool', name: 'تعليم الابتدائى المتوسط الثانوى السعودية', url: 'https://www.facebook.com/onlineschool.sa' },
  { id: 'na3mal', name: 'هيا نعمل', url: 'https://www.facebook.com/na3mal' },
  { id: 'fivestarsmart', name: 'مشتريات اونلاين', url: 'https://www.facebook.com/fivestarsmart' },
  { id: 'h2ostore', name: 'H2o STORE', url: 'https://www.facebook.com/marwan2ldesoky' },
  { id: 'camerasegypt', name: 'كاميرات المراقبة فى مصر', url: 'https://www.facebook.com/profile.php?id=61584450954608' },
  { id: 'masrpharm', name: 'Pharmacies', url: 'https://www.facebook.com/masrpharm' },
  { id: 'housecleaning', name: 'شركات صيانة المنازل', url: 'https://www.facebook.com/Housescleanereg' },
  { id: 'ebsmba', name: 'ماجستير ادارة الاعمال هيريوت وات', url: 'https://www.facebook.com/EBS.MBA.Arabic' },
];

const args = process.argv.slice(2);
const flag = n => args.includes('--' + n);
const opt = (n, d) => { const a = args.find(x => x.startsWith('--' + n + '=')); return a ? a.split('=')[1] : d; };

const DRY = flag('dry');
const LOGIN = flag('login');
const HEADED = flag('headed');
const MAX = parseInt(opt('max', '0'), 10) || Infinity;
const LANG = opt('lang', 'en');
const DELAY_MS = parseInt(opt('delay', '25000'), 10);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const loadState = () => fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {};
const saveState = s => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
const p_text = page => page.innerText('body').catch(() => '');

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
  console.log('Session saves automatically once login is detected.');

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

// ── direct page posting (New Pages Experience) ──
async function createPost(page, post, pg) {
  await page.goto(pg.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(5000);

  if (/login|checkpoint/i.test(page.url()) || await page.locator('input[name="email"]').count()) {
    throw new Error('Session expired — re-run with --login');
  }

  // act as the page if a switch is offered (only needed on first page per run)
  const sw = page.locator('[aria-label="Switch Now"]').first();
  if (await sw.count()) { await sw.click(); await sleep(3500); }

  // open the composer
  const prompt = page.locator('[aria-label*="on your mind"], div[role=button]:has-text("What\'s on your mind")').first();
  if (!(await prompt.count())) throw new Error('Composer prompt not found (not acting as page?)');
  await prompt.click();
  await sleep(3000);

  // write the message
  const ed = page.locator('[role=dialog] [contenteditable=true]').first();
  if (!(await ed.count())) throw new Error('Dialog editor not found');
  await ed.click();
  await page.evaluate(t => navigator.clipboard.writeText(t), post.text).catch(() => {});
  await page.keyboard.press('ControlOrMeta+v');
  await sleep(3000); // link preview renders

  // Next -> Post
  for (const label of ['Next', 'Post', 'Share', 'Publish']) {
    const btn = page.locator(`[role=dialog] div[role=button]:has-text("${label}")`).last();
    if (await btn.count()) {
      for (let i = 0; i < 20; i++) {
        if ((await btn.getAttribute('aria-disabled')) !== 'true') break;
        await sleep(1000);
      }
      await btn.click().catch(() => {});
      await sleep(2500);
    }
  }

  // success: dialog closed or a success toast appears
  for (let i = 0; i < 20; i++) {
    const dialogOpen = await page.locator('[role=dialog] [contenteditable=true]').count();
    if (!dialogOpen) return;
    const body = await p_text(page);
    if (/post is now published|was published|post is shared|Your post is now/i.test(body)) return;
    await sleep(1500);
  }
  throw new Error('Post did not confirm — dialog still open');
}

async function main() {
  if (LOGIN) return login();

  const articles = loadArticles();
  const state = loadState();
  const sorted = [...articles].sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const queue = [];
  for (const art of sorted)
    for (const pg of PAGES)
      if (!(state[art.slug] && state[art.slug][pg.id])) queue.push({ art, pg });

  console.log(`Articles: ${articles.length} | pages: ${PAGES.length} | pending posts: ${queue.length} | lang=${LANG}`);
  if (!queue.length) { console.log('All articles already posted to all pages.'); return; }

  if (DRY) {
    queue.slice(0, 10).forEach(({ art, pg }) => { const p = buildPost(art, LANG); console.log(`[DRY] ${pg.name} <- ${art.slug}\n${p.text.split('\n').slice(0, 4).join('\n')}\n`); });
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
  for (const { art, pg } of queue) {
    if (done >= MAX) break;
    const post = buildPost(art, LANG);
    try {
      await createPost(page, post, pg);
      (state[art.slug] = state[art.slug] || {})[pg.id] = new Date().toISOString();
      saveState(state);
      done++;
      console.log(`[OK ${done}] ${pg.name} <- ${art.slug}`);
    } catch (e) {
      failed++;
      console.error(`[FAIL] ${pg.name} <- ${art.slug}: ${e.message}`);
      await dump(page, 'fb-fail');
      if (/session expired/i.test(e.message)) break;
    }
    await sleep(DELAY_MS);
  }
  await browser.close();
  console.log(`Done. posted=${done} failed=${failed} remaining=${queue.length - done - failed}`);
}

main().catch(e => { console.error('Fatal:', e.message); process.exit(1); });
