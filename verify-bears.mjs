import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: '/home/dverchere/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome' });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, geolocation: { latitude: 40.7128, longitude: -74.006 }, permissions: ['geolocation'] });
const page = await ctx.newPage();
page.on('console', m => { if (m.type() === 'error') console.log('console error:', m.text()); });
await page.goto('https://chiavabile.com', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
// dismiss landing
for (const sel of ['#closeLandingBtn', '#startBrowsingBtn']) {
  const el = page.locator(sel).first();
  if (await el.isVisible().catch(() => false)) { await el.click().catch(() => {}); break; }
}
await page.waitForTimeout(500);
const keyModal = page.locator('#keyModal');
if (await keyModal.isVisible().catch(() => false)) {
  await page.locator('#keySavedBtn').click().catch(() => {});
}
await page.waitForTimeout(500);
// set region
await page.locator('#locationBtn').click();
await page.locator('#locInput').fill('New York, NY');
await page.locator('#saveLocBtn').click();
await page.waitForTimeout(9000);
const state = await page.evaluate(() => ({
  label: document.getElementById('locationLabel')?.textContent,
  names: (window.app?.allCandidates || []).map(c => c.name),
  queue: (window.app?.candidateQueue || []).map(c => ({ name: c.name, photos: c.photos, age: c.age, interests: c.interests })),
  card: document.querySelector('.card-title')?.textContent || '',
}));
console.log('label', state.label);
console.log('candidates', JSON.stringify(state.names));
console.log('queue', JSON.stringify(state.queue));
console.log('card', state.card);
// check photos load for the three
const checks = await page.evaluate(async () => {
  const q = window.app?.candidateQueue || [];
  const picks = q.filter(c => ['Ray','Michael','Rico'].includes(c.name));
  return Promise.all(picks.map(async c => {
    const out = [];
    for (const u of c.photos) {
      const img = new Image();
      out.push(await new Promise(r => { img.onload = () => r({ u, w: img.naturalWidth, h: img.naturalHeight }); img.onerror = () => r({ u, err: true }); img.src = u; }));
    }
    return { name: c.name, out };
  }));
});
console.log('photos', JSON.stringify(checks));
await page.screenshot({ path: '/tmp/verify-deck.png', fullPage: false });
// Walk the deck to find Ray and like him
let found = false;
for (let i = 0; i < 12; i++) {
  const name = await page.locator('.card-title').textContent().catch(() => '');
  if (name && name.includes('Ray')) { found = true; break; }
  const pass = page.locator('#passBtn');
  if (!(await pass.isVisible().catch(() => false))) break;
  await pass.click();
  await page.waitForTimeout(500);
}
console.log('found Ray', found);
if (found) {
  await page.locator('#likeBtn').click();
  await page.locator('#likeNoteInput').fill('Great beard. The Sunday gravy sold me.');
  await page.locator('#confirmLikeBtn').click();
  await page.waitForTimeout(4000);
  console.log('toast', await page.locator('#appToast').textContent().catch(() => ''));
  await page.screenshot({ path: '/tmp/verify-like.png' });
}
await browser.close();
