const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const BASE_URL = 'https://pettycash.site';
const LANGS = ['en', 'ar'];

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getLocale(article, lang) {
  const t = article.translations?.[lang] || article.translations?.en || {};
  return {
    title: t.title || article.title || article.slug || 'Article',
    summary: t.summary || article.summary || '',
    content: t.content || article.content || '',
    metaTitle: t.metaTitle || '',
    metaDescription: t.metaDescription || '',
    keywords: Array.isArray(t.keywords) ? t.keywords : [],
  };
}

// Markdown-ish body -> HTML: ## / ### headers, - bullets, 1. lists, paragraphs
function renderContent(content, summary) {
  const src = (content || summary || '').trim();
  if (!src) return `<p class="text-slate-500">${esc(summary)}</p>`;
  const out = [];
  let list = null;
  const closeList = () => {
    if (list) { out.push(`</${list}>`); list = null; }
  };
  for (const block of src.split(/\n{2,}/)) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        closeList();
        const level = Math.min(h[1].length, 4);
        out.push(`<h${level}>${esc(h[2])}</h${level}>`);
        i++;
        continue;
      }
      const bullet = line.match(/^[-*]\s+(.*)$/);
      const num = line.match(/^\d+[.)]\s+(.*)$/);
      if (bullet || num) {
        const tag = bullet ? 'ul' : 'ol';
        if (list !== tag) { closeList(); out.push(`<${tag}>`); list = tag; }
        out.push(`<li>${esc((bullet || num)[1])}</li>`);
        i++;
        continue;
      }
      closeList();
      const para = lines.slice(i).filter(l => !/^(#{1,4}\s|[-*]\s|\d+[.)]\s)/.test(l));
      if (para.length) {
        out.push(`<p>${para.map(esc).join('<br>')}</p>`);
        i += para.length;
      } else {
        i++;
      }
    }
  }
  closeList();
  return out.join('\n');
}

function formatDate(dateStr, lang) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d)) return dateStr;
  return d.toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function pageHtml(article, lang) {
  const loc = getLocale(article, lang);
  const altLang = lang === 'ar' ? 'en' : 'ar';
  const slug = encodeURIComponent(article.slug || article.id);
  const url = `${BASE_URL}/${lang}/articles/${slug}`;
  const altUrl = `${BASE_URL}/${altLang}/articles/${slug}`;
  const title = loc.title;
  const metaTitle = loc.metaTitle || title;
  const description = loc.metaDescription || loc.summary;
  const imageUrl = article.image || article.imageUrl || `${BASE_URL}/images/favicon.png`;
  const keywords = loc.keywords.join(', ');
  const date = article.date || '';
  const dateText = [formatDate(date, lang), article.readTime ? `${article.readTime} min read` : ''].filter(Boolean).join(' · ');
  const homeLabel = lang === 'ar' ? 'الرئيسية' : 'Home';
  const articlesLabel = lang === 'ar' ? 'المقالات' : 'Articles';
  const tagsHtml = loc.keywords.length
    ? `<div class="flex flex-wrap gap-2 justify-center">${loc.keywords.map(k => `<span class="inline-block text-sm bg-white/20 text-white px-3 py-1 rounded-full">#${esc(k)}</span>`).join('')}</div>`
    : '';
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: homeLabel, item: `${BASE_URL}/${lang}/` },
          { '@type': 'ListItem', position: 2, name: articlesLabel, item: `${BASE_URL}/${lang}/blog.html` },
          { '@type': 'ListItem', position: 3, name: title, item: url },
        ],
      },
      {
        '@type': 'Article',
        headline: title,
        description: loc.summary,
        image: imageUrl,
        datePublished: date,
        dateModified: date,
        author: { '@type': 'Organization', name: 'PettyCash', logo: `${BASE_URL}/images/favicon.png` },
        publisher: { '@type': 'Organization', name: 'PettyCash', logo: `${BASE_URL}/images/favicon.png` },
        mainEntityOfPage: { '@type': 'WebPage', '@id': url },
        inLanguage: lang,
        keywords,
      },
    ],
  };

  return `<!DOCTYPE html>
<html lang='${lang}' dir='${lang === 'ar' ? 'rtl' : 'ltr'}'>
<head>
<base href="/${lang}/">
<!-- Google Tag Manager -->
<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','GTM-WXFGWBQD');</script>
<!-- End Google Tag Manager -->
  <meta charset='UTF-8'>
  <meta name='viewport' content='width=device-width, initial-scale=1.0'>
  <title>${esc(metaTitle)}</title>
  <meta name="description" content="${esc(description)}">
  <meta name="keywords" content="${esc(keywords)}">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${url}">
  <link rel="alternate" hreflang="${lang}" href="${url}">
  <link rel="alternate" hreflang="${altLang}" href="${altUrl}">
  <link rel="alternate" hreflang="x-default" href="${BASE_URL}/en/articles/${slug}">
  <meta property="og:title" content="${esc(metaTitle)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${esc(imageUrl)}">
  <meta property="article:tag" content="${esc(loc.keywords.slice(0, 5).join(','))}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(metaTitle)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${esc(imageUrl)}">
  <meta name="twitter:url" content="${url}">
  <script type="application/ld+json">
${JSON.stringify(schema, null, 2)}
  </script>
  <link rel='icon' type='image/png' href='/images/favicon.png'>
  <link rel='preconnect' href='https://fonts.gstatic.com' crossorigin>
  <link rel='preload' as='style' href='https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap' onload="this.onload=null;this.rel='stylesheet'">
  <noscript><link href='https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap' rel='stylesheet'></noscript>
  <link rel="stylesheet" href="/css/tailwind.min.css">
<script type="text/javascript">
    (function(c,l,a,r,i,t,y){
        c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
        t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
        y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
    })(window, document, "clarity", "script", "xof0loht8l");
</script>
<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-4E21GQ00FC"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());

  gtag('config', 'G-4E21GQ00FC');
</script>
</head>
<body class='min-h-screen flex flex-col bg-white'>
  <div id='navbar'></div>
  <main class='flex-1'>
    <section id='article-hero' class='bg-gradient-to-br from-blue-600 to-indigo-700 text-white py-16 text-center'>
      <div class='max-w-3xl mx-auto px-4 sm:px-6'>
        <div id='article-meta' class='text-blue-100 text-sm mb-3'>${esc(dateText)}</div>
        <h1 id='article-title' class='text-3xl sm:text-4xl font-extrabold mb-4'>${esc(title)}</h1>
        <div id='article-tags' class='mt-4'>${tagsHtml}</div>
      </div>
    </section>
    <section class='py-12 sm:py-16 bg-white'>
      <div class='max-w-3xl mx-auto px-4 sm:px-6'>
        <nav id='article-breadcrumb' class='text-sm text-slate-500 mb-6'>
          <a href='/${lang}/' class='hover:text-blue-600'>${homeLabel}</a> >
          <a href='/${lang}/blog.html' class='hover:text-blue-600'>${articlesLabel}</a> >
          <span>${esc(title)}</span>
        </nav>
        <div id='article-image' class='mb-8 rounded-2xl overflow-hidden'>
          <img src="${esc(imageUrl)}" alt="${esc(title)}" class="w-full h-auto object-cover" loading="eager">
        </div>
        <div id='article-content' class='prose prose-slate max-w-none'>
${renderContent(loc.content, loc.summary)}
        </div>
      </div>
    </section>
  </main>
  <div id='footer'></div>
  <script defer src='/js/translations.js'></script>
  <script defer src='/js/main.js'></script>
<script defer src="/js/pettycash-widget.js"></script>
<script defer src="/js/ai-assistant.js"></script>
<script defer src="/js/analytics.js"></script>
<script defer src="/js/marquee-banner.js?v=4"></script>
</body>
</html>
`;
}

async function generate() {
  const articlesPath = path.join(__dirname, 'js', 'articles-data.js');
  const { articles } = await import(pathToFileURL(articlesPath).href);

  const published = articles.filter(a => a && a.slug && a.published !== false);
  let written = 0;
  for (const lang of LANGS) {
    const dir = path.join(__dirname, lang, 'articles');
    fs.mkdirSync(dir, { recursive: true });
    const validFiles = new Set();
    for (const article of published) {
      const file = `${article.slug}.html`;
      validFiles.add(file);
      fs.writeFileSync(path.join(dir, file), pageHtml(article, lang), 'utf8');
      written++;
    }
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.html') && !validFiles.has(f)) fs.unlinkSync(path.join(dir, f));
    }
  }
  console.log(`Generated ${written} article pages (${published.length} articles x ${LANGS.length} languages).`);
}

generate().catch(err => {
  console.error('Failed to generate articles:', err);
  process.exit(1);
});
