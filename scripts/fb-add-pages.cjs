// One-off: add all owned FB pages to the Business portfolio via
// Settings > Pages > Add > Add an existing Page (3-step wizard).
const { chromium } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const BUSINESS_ID = '1574623099304069';
const PAGES = [
  { name: 'اخبار بلدنا مصر', url: 'https://www.facebook.com/akbarbaladnamasr' },
  { name: 'القناة التعليمية للمتفوقين', url: 'https://www.facebook.com/schoolonline.eg' },
  { name: 'قناة نص مشكل', url: 'https://www.facebook.com/mcent1channel' },
  { name: 'تعليم الابتدائى المتوسط الثانوى السعودية', url: 'https://www.facebook.com/onlineschool.sa' },
  { name: 'هيا نعمل', url: 'https://www.facebook.com/na3mal' },
  { name: 'كاميرات المراقبة فى مصر', url: 'https://www.facebook.com/profile.php?id=61584450954608' },
  { name: 'شركات صيانة المنازل', url: 'https://www.facebook.com/Housescleanereg' },
];

async function clickText(page, texts, timeout = 30000) {
  for (const t of texts) {
    const el = page.locator(`div[role=button]:has-text("${t}"), button:has-text("${t}")`).last();
    if (await el.count()) {
      const dis = await el.getAttribute('aria-disabled');
      if (dis !== 'true') { await el.click().catch(() => {}); return t; }
    }
  }
  return null;
}

(async () => {
  const b = await chromium.launch({ headless: true });
  const ctx = await b.newContext({ storageState: 'fb-browser-session.json' });
  const p = await ctx.newPage();

  for (const pg of PAGES) {
    try {
      await p.goto(`https://business.facebook.com/latest/settings/pages?business_id=${BUSINESS_ID}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await sleep(6000);
      await p.locator('div[role=button]:has-text("Add")').first().click();
      await sleep(2000);
      await p.locator('[role=menuitem], [role=option]').filter({ hasText: /Add an existing/ }).first().click();
      await sleep(3000);
      await p.locator('[role=dialog] input').first().fill(pg.url);
      await sleep(3500);                                  // wait for suggestion list
      const sug = p.locator('[role=dialog] [role=option], [role=dialog] li, [role=listbox] [role=option]').first();
      if (!(await sug.count())) { console.log(`SKIP ${pg.name}: no suggestion`); continue; }
      await sug.click();
      await sleep(1200);
      // Next (Find Page) -> Next (Review people) -> Request approval / Done
      for (let step = 0; step < 3; step++) {
        const c = await clickText(p, ['Next', 'Request approval', 'Send request', 'Done', 'Finish', 'Confirm']);
        if (!c) break;
        await sleep(3000);
      }
      // verify page now appears in the list
      const text = await p.innerText('body').catch(() => '');
      console.log(`${pg.name}: ${text.includes(pg.name.split(' ')[0]) ? 'ADDED' : 'NOT CONFIRMED'}`);
    } catch (e) {
      console.log(`FAIL ${pg.name}: ${e.message.slice(0, 80)}`);
    }
  }
  await b.close();
})();
