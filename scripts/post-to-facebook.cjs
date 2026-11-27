#!/usr/bin/env node
/**
 * Post all blog articles to Facebook pages via the Graph API.
 *
 * Setup (one time):
 *   1. Create an app at https://developers.facebook.com (type: Business)
 *   2. Get a USER access token with permissions:
 *        pages_show_list, pages_read_engagement, pages_manage_posts
 *      (Graph API Explorer -> your app -> Add Permission)
 *   3. Extend it to a long-lived token (60 days) via the debugger or:
 *      GET /oauth/access_token?grant_type=fb_exchange_token
 *          &client_id=APP_ID&client_secret=APP_SECRET
 *          &fb_exchange_token=SHORT_TOKEN
 *   4. Copy .env.example to .env and paste the token.
 *
 * Usage:
 *   node scripts/post-to-facebook.cjs --dry          # preview, no posting
 *   node scripts/post-to-facebook.cjs --max=10       # post at most 10 links this run
 *   node scripts/post-to-facebook.cjs --lang=ar      # post Arabic versions
 *   node scripts/post-to-facebook.cjs --pages=123,456# only these page IDs
 *
 * The script keeps state in fb-posted.json so re-runs only post NEW articles.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const STATE_FILE = path.join(__dirname, '..', 'fb-posted.json');
const GRAPH = 'https://graph.facebook.com/v21.0';
const SITE = 'https://pettycash.site';

// ── tiny .env loader (no dependency) ──
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const args = process.argv.slice(2);
const flag = n => args.includes('--' + n);
const opt = (n, d) => { const a = args.find(x => x.startsWith('--' + n + '=')); return a ? a.split('=')[1] : d; };

const DRY = flag('dry');
const MAX = parseInt(opt('max', '0'), 10) || Infinity;
const LANG = opt('lang', 'en');                    // en | ar
const ONLY_PAGES = opt('pages', '').split(',').filter(Boolean);
const DELAY_MS = parseInt(opt('delay', process.env.FB_DELAY_MS || '45000'), 10);

const USER_TOKEN = process.env.FB_USER_ACCESS_TOKEN;
if (!USER_TOKEN && !DRY) {
  console.error('Missing FB_USER_ACCESS_TOKEN in .env — see header comments.');
  process.exit(1);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function graphGet(p, token) {
  const res = await fetch(GRAPH + p + (p.includes('?') ? '&' : '?') + 'access_token=' + encodeURIComponent(token));
  const data = await res.json();
  if (data.error) throw new Error(data.error.message + ' (code ' + data.error.code + ')');
  return data;
}

async function graphPost(p, params, token) {
  const body = new URLSearchParams({ ...params, access_token: token });
  const res = await fetch(GRAPH + p, { method: 'POST', body });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message + ' (code ' + data.error.code + ')');
  return data;
}

function loadArticles() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'articles-data.js'), 'utf8');
  const articles = eval(src.replace(/export const articles\s*=/, 'const __a =') + '\n;__a;');
  const seen = new Set();
  return articles.filter(a => a.published !== false && a.slug && !seen.has(a.slug) && seen.add(a.slug));
}

const loadState = () => fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {};
const saveState = s => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));

function hashtag(kw) {
  return '#' + String(kw).trim().replace(/[^\p{L}\p{N}]+/gu, '');
}

function buildPost(article, lang) {
  const tr = (article.translations && article.translations[lang]) || article.translations.en || {};
  const title = tr.metaTitle || tr.title || article.slug;
  const desc = tr.metaDescription || tr.summary || '';
  const tags = (tr.keywords || []).slice(0, 5).map(hashtag).join(' ');
  return {
    message: [tr.title || title, '', desc, tags].filter(Boolean).join('\n'),
    link: `${SITE}/${lang}/articles/${encodeURIComponent(article.slug)}`,
    picture: article.image || undefined,
    name: title,
    description: desc,
    caption: 'pettycash.site'
  };
}

async function getPages() {
  const data = await graphGet('/me/accounts?fields=id,name,access_token&limit=100', USER_TOKEN);
  let pages = data.data || [];
  if (ONLY_PAGES.length) pages = pages.filter(p => ONLY_PAGES.includes(p.id));
  return pages;
}

async function main() {
  const articles = loadArticles();
  const state = loadState();

  console.log(`Articles loaded: ${articles.length} | lang=${LANG} | delay=${DELAY_MS / 1000}s`);

  let pages;
  if (DRY) {
    pages = ONLY_PAGES.length ? ONLY_PAGES.map(id => ({ id, name: 'page ' + id })) : [{ id: '<page>', name: '(your pages from /me/accounts)' }];
  } else {
    pages = await getPages();
    console.log(`Pages found: ${pages.length}`);
    pages.forEach(p => console.log(`  ${p.id}  ${p.name}`));
    if (!pages.length) { console.error('No manageable pages on this token.'); process.exit(1); }
  }

  // Build work list: newest articles first
  const sorted = [...articles].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const queue = [];
  for (const page of pages) {
    for (const art of sorted) {
      if (state[art.slug] && state[art.slug][page.id]) continue;
      queue.push({ page, art });
    }
  }

  console.log(`Pending posts: ${queue.length}` + (MAX < Infinity ? ` (this run: ${Math.min(MAX, queue.length)})` : ''));
  if (!queue.length) { console.log('Nothing to post — all articles already posted to all pages.'); return; }

  let done = 0, failed = 0;
  for (const { page, art } of queue) {
    if (done >= MAX) break;
    const post = buildPost(art, LANG);
    if (DRY) {
      console.log(`[DRY] ${page.name} <- ${art.slug}: "${post.name}" | ${post.link}`);
      done++;
      continue;
    }
    try {
      const r = await graphPost(`/${page.id}/feed`, post, page.access_token);
      (state[art.slug] = state[art.slug] || {})[page.id] = new Date().toISOString();
      saveState(state);
      done++;
      console.log(`[OK ${done}] ${page.name} <- ${art.slug} (post ${r.id})`);
    } catch (e) {
      failed++;
      console.error(`[FAIL] ${page.name} <- ${art.slug}: ${e.message}`);
      if (/rate limit|spam|368|code 32/i.test(e.message)) {
        console.error('Rate/Spam limited — stopping. Re-run later.');
        break;
      }
    }
    await sleep(DELAY_MS);
  }
  console.log(`Done. posted=${done} failed=${failed} remaining=${queue.length - done - failed}`);
}

main().catch(e => { console.error('Fatal:', e.message); process.exit(1); });
