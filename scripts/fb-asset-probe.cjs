// One-off: enumerate Business Suite page asset IDs via the Content filter.
const { chromium } = require('playwright');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch({ headless: true });
  const ctx = await b.newContext({ storageState: 'fb-browser-session.json' });
  const p = await ctx.newPage();
  const url = 'https://business.facebook.com/latest/posts/published_posts/?business_id=1574623099304069&asset_id=204200590285980';
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(6000);

  const results = [];
  for (let k = 0; k < 5; k++) {
    // open Business assets dropdown
    await p.locator('div[role=button], [role=combobox]').filter({ hasText: /Business assets/ }).last().click().catch(() => {});
    await sleep(2500);
    // uncheck everything via "Select all" (twice may toggle; ensure all off by clicking each checked box)
    for (let tries = 0; tries < 8; tries++) {
      const checked = p.locator('input[type=checkbox][checked], input[type=checkbox][aria-checked="true"]');
      if (!(await checked.count())) break;
      await checked.first().click().catch(() => {});
      await sleep(400);
    }
    // now check only the k-th page checkbox (skip "Select all" + select-item labels)
    const boxes = p.locator('input[type=checkbox]').filter({ hasNot: p.locator('[aria-label="Select all"]') });
    const n = await boxes.count();
    if (k >= n) { console.log('only', n, 'boxes'); break; }
    await boxes.nth(k).check().catch(() => boxes.nth(k).click().catch(() => {}));
    await sleep(600);
    await p.locator('div[role=button]:has-text("Apply")').first().click().catch(() => {});
    await sleep(4500);
    const id = (p.url().match(/asset_id=(\d+)/) || [])[1] || '?';
    // which name is now shown in the filter button?
    const btn = p.locator('div[role=button], [role=combobox]').filter({ hasText: /Business assets/ }).last();
    results.push({ k, id, url: p.url() });
    console.log(`row ${k}: asset_id=${id}`);
  }
  console.log('RESULT ' + JSON.stringify(results));
  await b.close();
})();
