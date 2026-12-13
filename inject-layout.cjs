/**
 * inject-layout.cjs — Bake JS-rendered layout & content into the static pages.
 *
 * Every generated page under en/ and ar/ relies on runtime JS to fill empty
 * containers (#navbar, #footer, #pctool-nav, #cmp-nav, hero grids, blog lists,
 * data-i18n text, ...). This script renders each page in headless Chromium
 * against a local static server, captures the *actual* rendered DOM state,
 * and writes it back into the HTML file. Result: fully static pages whose
 * markup is identical to what the live JS produces. The scripts stay, so
 * runtime re-render remains identical and event handlers still attach.
 *
 * Usage:
 *   node inject-layout.cjs            # process all en/ + ar/ pages
 *   node inject-layout.cjs --limit 5  # first 5 pages only (testing)
 *   node inject-layout.cjs --file en/index.html
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const cheerio = require('cheerio');
const { chromium } = require('playwright');

const ROOT = __dirname;
const LANG_DIRS = ['en', 'ar'];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.xml': 'application/xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.txt': 'text/plain', '.webmanifest': 'application/manifest+json', '.pdf': 'application/pdf',
};

function findHtml(dir, base) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...findHtml(path.join(dir, e.name), rel));
    else if (e.name.endsWith('.html')) out.push(rel);
  }
  return out;
}

function startServer() {
  const server = http.createServer((req, res) => {
    let urlPath = decodeURIComponent(req.url.split('?')[0]);
    if (urlPath.endsWith('/')) urlPath += 'index.html';
    const file = path.normalize(path.join(ROOT, urlPath));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// Runs in the browser: capture rendered state of every id'd element,
// every translatable element, and head meta that JS may update.
const CAPTURE_FN = `(() => {
  const ids = {};
  document.querySelectorAll('[id]').forEach(el => {
    ids[el.id] = {
      h: el.innerHTML,
      c: typeof el.className === 'string' ? el.className : '',
    };
  });
  const pick = (el) => {
    const o = { k: el.getAttribute('data-i18n'), t: el.textContent };
    const a = el.getAttribute('data-i18n-attr');
    if (a) o.attr = [a, el.getAttribute(a)];
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      o.ph = el.getAttribute('placeholder'); o.val = el.value;
    }
    return o;
  };
  const meta = {};
  ['meta[name="description"]', 'meta[property="og:title"]', 'meta[property="og:description"]',
   'meta[name="twitter:title"]', 'meta[name="twitter:description"]'].forEach(sel => {
    const el = document.querySelector(sel);
    if (el) meta[sel] = el.getAttribute('content');
  });
  return {
    title: document.title,
    ids,
    i18n: [...document.querySelectorAll('[data-i18n]')].map(pick),
    i18nHtml: [...document.querySelectorAll('[data-i18n-html]')].map(el => el.innerHTML),
    i18nPh: [...document.querySelectorAll('[data-i18n-placeholder]')].map(el => el.getAttribute('placeholder')),
    i18nEn: [...document.querySelectorAll('[data-i18n-en]')].map(el => el.textContent),
    meta,
  };
})()`;

// Apply captured render state to the static source. Returns changed html or null.
function applyRendered(srcHtml, rendered) {
  const $ = cheerio.load(srcHtml, { decodeEntities: false });
  let changed = false;

  // 1) Elements with an id: sync innerHTML + class when rendered differs.
  $('[id]').each((i, el) => {
    const r = rendered.ids[el.attribs.id];
    if (!r) return;
    const cur = $(el).html() ?? '';
    // Fill only when rendered content is non-empty; never wipe source content.
    if (r.h !== '' && cur !== r.h) { $(el).html(r.h); changed = true; }
    if (r.c && el.attribs.class !== r.c) { $(el).attr('class', r.c); changed = true; }
  });

  // 2) data-i18n text/attr — index-matched, key-verified.
  $('[data-i18n]').each((i, el) => {
    const r = rendered.i18n[i];
    if (!r || (r.k && el.attribs['data-i18n'] !== r.k)) return;
    if (r.attr) {
      if (el.attribs[r.attr[0]] !== r.attr[1]) { $(el).attr(r.attr[0], r.attr[1]); changed = true; }
    } else if (el.tagName === 'input' || el.tagName === 'textarea') {
      if (el.attribs.placeholder !== undefined && r.ph != null && el.attribs.placeholder !== r.ph) {
        $(el).attr('placeholder', r.ph); changed = true;
      } else if (r.val != null && el.attribs.value !== r.val) {
        $(el).attr('value', r.val); changed = true;
      }
    } else if ($(el).children().length === 0 && $(el).text() !== r.t) {
      $(el).text(r.t); changed = true;
    }
  });

  // 3) data-i18n-html / data-i18n-placeholder / data-i18n-en — index-matched.
  $('[data-i18n-html]').each((i, el) => {
    const r = rendered.i18nHtml[i];
    if (r != null && $(el).html() !== r) { $(el).html(r); changed = true; }
  });
  $('[data-i18n-placeholder]').each((i, el) => {
    const r = rendered.i18nPh[i];
    if (r != null && el.attribs.placeholder !== r) { $(el).attr('placeholder', r); changed = true; }
  });
  $('[data-i18n-en]').each((i, el) => {
    const r = rendered.i18nEn[i];
    if (r != null && $(el).children().length === 0 && $(el).text() !== r) { $(el).text(r); changed = true; }
  });

  // 4) Title + meta tags JS may rewrite (e.g. PCTools initHeadMeta).
  if (rendered.title && $('title').text() !== rendered.title) {
    $('title').text(rendered.title); changed = true;
  }
  for (const [sel, val] of Object.entries(rendered.meta)) {
    const el = $(sel);
    if (el.length && el.attr('content') !== val) { el.attr('content', val); changed = true; }
  }

  return changed ? $.html() : null;
}

async function main() {
  const args = process.argv.slice(2);
  const limitIdx = args.indexOf('--limit');
  const fileIdx = args.indexOf('--file');

  let files = [];
  if (fileIdx !== -1) {
    files = [args[fileIdx + 1]];
  } else {
    for (const lang of LANG_DIRS) {
      const dir = path.join(ROOT, lang);
      if (fs.existsSync(dir)) files.push(...findHtml(dir, '').map(f => lang + '/' + f));
    }
    files.sort();
  }
  if (limitIdx !== -1) files = files.slice(0, parseInt(args[limitIdx + 1], 10));

  console.log(`Pages to process: ${files.length}`);

  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  // Block all external requests (analytics, fonts, images) — only local files matter.
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(base) || url.startsWith('about:') || url.startsWith('data:')) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', () => {}); // tolerate per-page script errors

  let changed = 0, unchanged = 0, failed = 0;
  for (const rel of files) {
    const abs = path.join(ROOT, rel);
    try {
      await page.goto(`${base}/${rel}`, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.waitForTimeout(200); // settle for DOMContentLoaded handlers
      const rendered = await page.evaluate(CAPTURE_FN);
      const src = fs.readFileSync(abs, 'utf8');
      const out = applyRendered(src, rendered);
      if (out !== null) {
        fs.writeFileSync(abs, out);
        changed++;
        console.log(`  ✓ ${rel}`);
      } else {
        unchanged++;
      }
    } catch (e) {
      failed++;
      console.error(`  ✗ ${rel}: ${e.message.split('\n')[0]}`);
    }
  }

  await browser.close();
  server.close();
  console.log(`\nDone: ${changed} updated, ${unchanged} already static, ${failed} failed`);
}

main().catch(e => { console.error(e); process.exit(1); });
