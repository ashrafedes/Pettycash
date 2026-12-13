const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const BASE_URL = 'https://pettycash.site';
const ROOT = __dirname;
const today = new Date().toISOString().split('T')[0];

const esc = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

function lastmodOf(rel) {
  try {
    const st = fs.statSync(path.join(ROOT, rel));
    return st.mtime.toISOString().split('T')[0];
  } catch { return today; }
}

function htmlFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.html'));
}

// Bilingual URL entry with hreflang alternates (x-default -> en)
function urlEntry(loc, { lastmod = today, changefreq = 'monthly', priority = '0.7' } = {}) {
  const locEn = loc.replace(`${BASE_URL}/ar/`, `${BASE_URL}/en/`).replace(`${BASE_URL}/ar`, `${BASE_URL}/en`);
  const locAr = locEn.replace(`${BASE_URL}/en/`, `${BASE_URL}/ar/`).replace(`${BASE_URL}/en`, `${BASE_URL}/ar`);
  return `  <url>
    <loc>${esc(loc)}</loc>
    <xhtml:link rel="alternate" hreflang="en" href="${esc(locEn)}"/>
    <xhtml:link rel="alternate" hreflang="ar" href="${esc(locAr)}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${esc(locEn)}"/>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`;
}

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">`;

function writeSitemap(name, entries) {
  fs.writeFileSync(path.join(ROOT, name), `${HEAD}\n${entries.join('\n')}\n</urlset>\n`, 'utf8');
  console.log(`${name}: ${entries.length} URLs`);
}

const SKIP_EN = new Set(['index.html', 'article.html', 'changelog.html', 'roadmap.html', 'status.html']);
const TOOL_DIRS = new Set(['tools', 'pdf-tools', 'ai', 'templates']);
const OTHER_DIRS = new Set(['industries', 'compare']);

async function generate() {
  // --- pages sitemap: home + top-level en pages (each mirrored to ar) ---
  const pages = [
    urlEntry(`${BASE_URL}/en/`, { changefreq: 'weekly', priority: '1.0', lastmod: lastmodOf('en/index.html') }),
    urlEntry(`${BASE_URL}/ar/`, { changefreq: 'weekly', priority: '1.0', lastmod: lastmodOf('ar/index.html') }),
  ];
  for (const f of htmlFiles(path.join(ROOT, 'en'))) {
    if (SKIP_EN.has(f)) continue;
    const isBlog = f === 'blog.html';
    pages.push(urlEntry(`${BASE_URL}/en/${f}`, {
      changefreq: isBlog ? 'weekly' : 'monthly',
      priority: isBlog ? '0.8' : '0.7',
      lastmod: lastmodOf(`en/${f}`),
    }));
    pages.push(urlEntry(`${BASE_URL}/ar/${f}`, {
      changefreq: isBlog ? 'weekly' : 'monthly',
      priority: isBlog ? '0.8' : '0.7',
      lastmod: lastmodOf(`ar/${f}`),
    }));
  }
  for (const sub of OTHER_DIRS) {
    for (const f of htmlFiles(path.join(ROOT, 'en', sub))) {
      const p = f === 'index.html' ? '0.8' : '0.7';
      pages.push(urlEntry(`${BASE_URL}/en/${sub}/${f}`, { priority: p, lastmod: lastmodOf(`en/${sub}/${f}`) }));
      pages.push(urlEntry(`${BASE_URL}/ar/${sub}/${f}`, { priority: p, lastmod: lastmodOf(`ar/${sub}/${f}`) }));
    }
  }
  writeSitemap('sitemap-pages.xml', pages);

  // --- tools sitemap: tools, pdf-tools, ai, templates ---
  const tools = [];
  for (const sub of TOOL_DIRS) {
    for (const f of htmlFiles(path.join(ROOT, 'en', sub))) {
      const p = f === 'index.html' ? '0.8' : '0.7';
      tools.push(urlEntry(`${BASE_URL}/en/${sub}/${f}`, { priority: p, lastmod: lastmodOf(`en/${sub}/${f}`) }));
      tools.push(urlEntry(`${BASE_URL}/ar/${sub}/${f}`, { priority: p, lastmod: lastmodOf(`ar/${sub}/${f}`) }));
    }
  }
  writeSitemap('sitemap-tools.xml', tools);

  // --- articles sitemap (35 curated articles, en + ar) ---
  const articlesPath = path.join(ROOT, 'js', 'articles-data.js');
  const { articles } = await import(pathToFileURL(articlesPath).href);
  const published = articles.filter(a => a && a.slug && a.published !== false);
  const art = [];
  for (const a of published) {
    const lm = a.date || lastmodOf(`en/articles/${a.slug}.html`);
    art.push(urlEntry(`${BASE_URL}/en/articles/${a.slug}`, { lastmod: lm, priority: '0.6' }));
    art.push(urlEntry(`${BASE_URL}/ar/articles/${a.slug}`, { lastmod: lm, priority: '0.6' }));
  }
  writeSitemap('sitemap-articles.xml', art);

  // --- sitemap index ---
  const idx = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${BASE_URL}/sitemap-pages.xml</loc><lastmod>${today}</lastmod></sitemap>
  <sitemap><loc>${BASE_URL}/sitemap-tools.xml</loc><lastmod>${today}</lastmod></sitemap>
  <sitemap><loc>${BASE_URL}/sitemap-articles.xml</loc><lastmod>${today}</lastmod></sitemap>
</sitemapindex>
`;
  fs.writeFileSync(path.join(ROOT, 'sitemap_index.xml'), idx, 'utf8');
  console.log('sitemap_index.xml written');
}

generate().catch(err => { console.error('Failed to generate sitemap:', err); process.exit(1); });
