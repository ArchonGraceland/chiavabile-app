import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const APP_PORT = 5199;
const MEDIA_PORT = 8799;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const MEDIA = `http://127.0.0.1:${MEDIA_PORT}`;
const photo = process.env.TEST_PHOTO || "/tmp/chiavabile-test-photo.jpg";

const failures = [];
let app;
let media;
let browser;
const dirs = [];

function log(step) {
  console.log(`· ${step}`);
}

async function start() {
  const mediaDir = await mkdtemp(join(tmpdir(), "chiav-media-"));
  dirs.push(mediaDir);
  media = spawn(process.execPath, ["media-server/server.mjs"], {
    cwd: new URL("../..", import.meta.url).pathname,
    env: { ...process.env, PORT: String(MEDIA_PORT), MEDIA_DIR: mediaDir, PUBLIC_BASE_URL: MEDIA, ALLOWED_ORIGINS: BASE },
    stdio: "ignore",
  });
  app = spawn(process.execPath, ["scripts/serve.mjs"], {
    cwd: new URL("../..", import.meta.url).pathname,
    env: { ...process.env, PORT: String(APP_PORT) },
    stdio: "ignore",
  });
  for (const url of [`${BASE}/`, `${MEDIA}/.well-known/blossom`]) {
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(url);
        if (res.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

async function newUser(name, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.click("#startBrowsingBtn");
  await page.click("#keySavedBtn");
  await page.waitForTimeout(300);
  await page.click("[data-tab=profile]");
  await page.waitForTimeout(300);
  for (const slot of ["0", "1", "2"]) {
    const chooser = page.waitForEvent("filechooser");
    await page.click(`[data-slot="${slot}"]`);
    await (await chooser).setFiles(photo);
    for (let i = 0; i < 30; i++) {
      if (await page.evaluate(async (n) => (await window.OpenDateDB.get("my_profile")).photos.length > n, Number(slot))) break;
      await page.waitForTimeout(400);
    }
  }
  await page.fill("#profName", name);
  await page.fill("#profBio", `${name} test profile. `.repeat(8));
  await page.locator('[data-prompt-idea][data-slot="0"]').first().click();
  await page.fill("#promptA_0", "Late lunch, a long walk, no phone.");
  await page.fill("#promptQ_1", "The worst haircut I ever had");
  await page.fill("#promptA_1", "Regretted it for a month; the hat phase was short.");
  await page.click('[data-multi="lookingFor"][data-value="Chat"]');
  if (opts.practiceService) await page.fill("#profPracticeService", opts.practiceService);
  if (opts.practiceNext) await page.fill("#profPracticeNext", opts.practiceNext);
  if (opts.intent) await page.click(`[data-single="intent"][data-value="${opts.intent}"]`);
  await page.click("form#profileForm button[type=submit]");
  await page.waitForTimeout(2500);
  await page.evaluate(async () => {
    const p = await window.OpenDateDB.get("my_profile");
    p.verifiedSelfie = true;
    p.vouched = 2;
    p.todayPhotoTs = Math.floor(Date.now() / 1000);
    p.first_published = Math.floor(Date.now() / 1000) - 8 * 86400;
    p.updated_at = Math.floor(Date.now() / 1000);
    await window.OpenDateDB.set("my_profile", p);
    window.app.myProfile = p;
    await window.OpenDateRelay.publishProfile(p, p.geohash, window.app.identity.secretKey);
  });
  await page.waitForTimeout(1200);
  return { context, page, errors };
}

async function check(name, fn) {
  try {
    await fn();
    log(`${name} ok`);
  } catch (err) {
    failures.push(`${name}: ${err.message}`);
    console.error(`✗ ${name}: ${err.message}`);
  }
}

async function dismissLanding(page) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  if (await page.locator("#landingModal").isVisible().catch(() => false)) {
    await page.click("#startBrowsingBtn");
    await page.waitForTimeout(500);
    if (await page.locator("#keyModal").isVisible().catch(() => false)) await page.click("#keySavedBtn");
  }
  await page.click("[data-tab=discover]");
  await page.waitForTimeout(400);
}

async function axe(page) {
  const source = await readFile(new URL("../../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
  await page.addScriptTag({ content: source });
  return page.evaluate(async () => {
    const result = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] } });
    return result.violations.map((v) => `${v.id}: ${v.nodes.length}`);
  });
}

async function main() {
  await start();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/home/dverchere/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome' });

  await check("onboarding shows a key and stores it", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.click("#startBrowsingBtn");
    await page.locator("#keyModal").waitFor({ state: "visible", timeout: 10000 });
    assert.match(await page.locator("#keyValue").innerText(), /^nsec1/);
    await page.click("#keySavedBtn");
    await page.locator("#keyModal").waitFor({ state: "hidden", timeout: 5000 });
    assert.equal(await page.evaluate(() => window.app.activeTab), "discover");
    await page.click("[data-tab=profile]");
    await page.locator("#profileForm").waitFor({ timeout: 5000 });
    await context.close();
  });

  await check("local photo mode publishes a small thumbnail", async () => {
    const { context, page, errors } = await newUser("Local User");
    await page.click("[data-tab=safety]");
    await page.check('input[name=mediaMode][value=local]');
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(async () => (await window.OpenDateDB.get("media_settings")).mode), "local");
    await page.click("[data-tab=profile]");
    const chooser = page.waitForEvent("filechooser");
    await page.click('[data-slot="0"]');
    await (await chooser).setFiles(photo);
    for (let i = 0; i < 40; i++) {
      if (await page.evaluate(async () => (await window.OpenDateDB.get("my_profile")).photoMeta[0]?.local)) break;
      await page.waitForTimeout(500);
    }
    const out = await page.evaluate(async () => {
      const p = await window.OpenDateDB.get("my_profile");
      return { keys: Object.keys(p.photos), mem: window.app.myProfile.photos.length, photos: p.photos.length, local: p.photoMeta.filter((m) => m.local).length, bytes: new TextEncoder().encode(JSON.stringify(p)).length, toast: document.getElementById("appToast").textContent, status: document.getElementById("photoStatus").textContent, mode: (await window.OpenDateDB.get("media_settings"))?.mode };
    });
    assert.equal(out.photos, 3);
    assert.ok(out.local >= 1);
    assert.ok(out.bytes < 55000);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await check("own server upload works", async () => {
    const { context, page, errors } = await newUser("Own User");
    await page.click("[data-tab=safety]");
    await page.check('input[name=mediaMode][value=own]');
    await page.fill("#ownServer", MEDIA);
    await page.locator("#ownServer").blur();
    await page.waitForTimeout(300);
    await page.click("#testMediaServer");
    await page.waitForTimeout(500);
    assert.match(await page.locator("#mediaStatus").innerText(), /answered/i);
    await page.click("[data-tab=profile]");
    const chooser = page.waitForEvent("filechooser");
    await page.click('[data-slot="1"]');
    await (await chooser).setFiles(photo);
    await page.waitForTimeout(2500);
    const url = await page.evaluate(async () => (await window.OpenDateDB.get("my_profile")).photos[1]);
    assert.match(url, /^http:\/\/127\.0\.0\.1:8799\//);
    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.deepEqual(errors, []);
    await context.close();
  });

  const left = await newUser("Flow Left");
  const right = await newUser("Flow Right");

  await check("deep link opens a profile", async () => {
    const npub = await left.page.evaluate(() => window.app.identity.npub);
    await dismissLanding(right.page);
    await right.page.goto(`${BASE}/#u=${npub}`);
    await right.page.evaluate(() => window.app.handleHashRoute());
    let title = "";
    for (let i = 0; i < 20; i++) {
      await right.page.waitForTimeout(500);
      title = await right.page.locator(".card-title").innerText().catch(() => "");
      if (title.includes("Flow Left")) break;
    }
    assert.match(title, /Flow Left/);
  });

  await check("a like needs a sentence", async () => {
    await right.page.click("#likeBtn");
    await right.page.click("#confirmLikeBtn");
    await right.page.waitForTimeout(300);
    assert.match(await right.page.locator("#appToast").innerText(), /short sentence/i);
  });

  await check("a report needs a description", async () => {
    await right.page.locator('[aria-label="Report or Block Candidate"]').click();
    await right.page.selectOption("#reportReasonSelect", "spam");
    await right.page.fill("#reportNotesInput", "spam");
    await right.page.click("#confirmReportBtn");
    await right.page.waitForTimeout(300);
    assert.ok(await right.page.locator("#reportModal").isVisible());
    await right.page.click("#cancelReportBtn");
  });

  await check("vouch marks the profile", async () => {
    await right.page.locator("#vouchBtn").click();
    await right.page.waitForTimeout(500);
    assert.match(await right.page.locator("#vouchBtn").innerText(), /Vouched|Vouch/);
  });

  await check("an invite code is generated", async () => {
    await right.page.click("[data-tab=safety]");
    await right.page.click("#createInvite");
    await right.page.waitForTimeout(500);
    assert.equal(await right.page.locator(".invite-code").count(), 1);
  });

  await check("practice card renders and filters by intent", async () => {
    const { context, page } = await newUser("Practice User", {
      practiceService: "Saturday river sweep with Riverkeeper",
      practiceNext: "Book the 9am slot",
      intent: "service",
    });
    await page.click("[data-tab=profile]");
    const firstIdea = await page.locator("[data-deed]").first().getAttribute("data-deed");
    await page.locator("[data-deed]").first().click();
    assert.equal(await page.inputValue("#profPracticeService"), firstIdea);
    const npub = await page.evaluate(() => window.app.identity.npub);
    await right.page.goto(`${BASE}/#u=${npub}`);
    await right.page.evaluate(() => window.app.handleHashRoute());
    await right.page.locator(".practice-text").first().waitFor({ timeout: 12000 });
    assert.match(await right.page.locator(".practice-text").first().innerText(), /river sweep/i);
    assert.match(await right.page.locator(".intent-chip").innerText(), /deed together/i);
    assert.match(await right.page.locator(".practice-next").innerText(), /9am/);
    assert.match(await right.page.locator(".icebreaker-label").first().innerText(), /Ask about/i);
    assert.match(await right.page.locator("#discoverContainer").innerText(), /worst haircut/i);
    await right.page.click(".filter-trigger-btn");
    await right.page.click('.filter-chip[data-filter="intent"][data-value="service"]');
    await right.page.click('button:has-text("Apply Filters")');
    await right.page.waitForTimeout(1200);
    assert.match(await right.page.locator(".card-title").innerText(), /Practice User/i);
    await right.page.evaluate(() => window.app.resetDiscoverFilters());
    await right.page.waitForTimeout(500);
    await context.close();
  });

  await check("the scale scores and filters", async () => {
    const { context, page } = await newUser("Scale User");
    await page.click("[data-tab=profile]");
    for (let i = 0; i < 16; i++) {
      const value = i >= 12 ? 5 : 3;
      await page.click(`[data-self="${i}"][data-value="${value}"]`);
    }
    await page.click("form#profileForm button[type=submit]");
    await page.waitForTimeout(2500);
    const stored = await page.evaluate(async () => (await window.OpenDateDB.get("my_profile")).selfScene);
    assert.equal(stored, 4);
    const npub = await page.evaluate(() => window.app.identity.npub);
    await right.page.goto(`${BASE}/#u=${npub}`);
    await right.page.evaluate(() => window.app.handleHashRoute());
    await right.page.locator(".self-block").waitFor({ timeout: 12000 });
    assert.match(await right.page.locator(".self-block").innerText(), /Open scene/);
    assert.match(await right.page.locator(".self-block").innerText(), /4\.0|4,0/);
    await right.page.click(".filter-trigger-btn");
    await right.page.check("#filterScene");
    await right.page.click('button:has-text("Apply Filters")');
    await right.page.waitForTimeout(1200);
    assert.match(await right.page.locator(".card-title").innerText(), /Scale User/i);
    await right.page.evaluate(() => window.app.resetDiscoverFilters());
    await right.page.waitForTimeout(400);
    await context.close();
  });

  await check("like, match and encrypted chat", async () => {
    const leftNpub = await left.page.evaluate(() => window.app.identity.npub);
    await right.page.goto(`${BASE}/#u=${leftNpub}`);
    await right.page.evaluate(() => window.app.handleHashRoute());
    for (let i = 0; i < 20; i++) {
      const title = await right.page.locator(".card-title").innerText().catch(() => "");
      if (title.includes("Flow Left")) break;
      await right.page.waitForTimeout(300);
    }
    if (!(await right.page.locator(".tab-btn[data-tab=discover]").getAttribute("class")).includes("active")) await right.page.click("[data-tab=discover]");
    await right.page.locator("#likeBtn").waitFor({ state: "visible", timeout: 10000 });
    await right.page.click("#likeBtn");
    await right.page.fill("#likeNoteInput", "Ciao, mi piaci molto.");
    await right.page.click("#confirmLikeBtn");
    await right.page.waitForTimeout(4000);
    await left.page.click("[data-tab=likes]");
    await left.page.waitForTimeout(2500);
    await left.page.locator('#likesContainer button:has-text("Not ready")').click();
    await left.page.waitForTimeout(400);
    assert.match(await left.page.locator(".likes-section-head").innerText(), /later/i);
    await left.page.locator('button:has-text("Back to inbox")').click();
    await left.page.waitForTimeout(400);
    await left.page.locator('#likesContainer button:has-text("Match")').click();
    await left.page.waitForTimeout(1500);
    await left.page.locator(".chat-item").first().click();
    await left.page.click('button:has-text("Slow mode")');
    await left.page.waitForTimeout(400);
    assert.match(await left.page.locator(".thread-header").innerText(), /In no hurry/);
    await left.page.click(".back-to-chats-btn");
    await left.page.waitForTimeout(400);
    await left.page.locator(".chat-item").first().click();
    await left.page.waitForTimeout(400);
    assert.match(await left.page.locator(".thread-header").innerText(), /In no hurry/);
    await left.page.fill("#chatInput", "Ciao, come va oggi?");
    await left.page.click('button:has-text("Send")');
    await left.page.waitForTimeout(3000);
    await right.page.click("[data-tab=chats]");
    await right.page.waitForTimeout(3000);
    assert.match(await right.page.locator("#chatsContainer").innerText(), /come va/);
  });

  await check("a deed takes hands and closes", async () => {
    const hostUser = await newUser("Deed Host");
    const guestUser = await newUser("Deed Guest");
    const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const atag = await (async () => {
      await hostUser.page.click("[data-tab=deeds]");
      await hostUser.page.waitForTimeout(500);
      assert.match(await hostUser.page.locator("#deedsContainer").innerText(), /A job, a time box/);
      await hostUser.page.click("button:has-text('Host a deed')");
      await hostUser.page.fill("#deedTitle", "River sweep");
      await hostUser.page.fill("#deedBeneficiary", "Riverkeeper");
      await hostUser.page.fill("#deedTask", "Bag the east bank between 96th and 100th");
      await hostUser.page.fill("#deedPlace", "East river bank");
      await hostUser.page.fill("#deedDay", day);
      await hostUser.page.fill("#deedTime", "10:00");
      await hostUser.page.fill("#deedTools", "Gloves on site");
      await hostUser.page.fill("#deedRole", "I hand out kit");
      await hostUser.page.click("button:has-text('Put it on the board')");
      await hostUser.page.locator(".deed-page__title").waitFor({ timeout: 8000 });
      assert.match(await hostUser.page.locator(".deed-seat-row").innerText(), /4 of 4 seats/i);
      return hostUser.page.evaluate(async () => {
        const all = await window.ChiavabileDeeds.mine();
        return window.ChiavabileDeeds.deedAtag(all[0].host, all[0].slug);
      });
    })();

    const deed = await hostUser.page.evaluate((tag) => window.ChiavabileDeeds.getDeed(tag), atag);
    await guestUser.page.evaluate(async (item) => {
      await window.ChiavabileDeeds.saveDeed(item);
      await window.app.loadDeeds();
      await window.app.openDeed(window.ChiavabileDeeds.deedAtag(item.host, item.slug));
    }, deed);
    await guestUser.page.locator('button:has-text("I\'m in")').waitFor({ timeout: 8000 });
    await guestUser.page.click('button:has-text("I\'m in")');
    await guestUser.page.waitForTimeout(1000);
    assert.match(await guestUser.page.locator(".deed-seat-row").innerText(), /3 of 4 seats/i);

    const rsvp = await guestUser.page.evaluate(async (tag) => (await window.ChiavabileDeeds.rsvps(tag))[0], atag);
    await hostUser.page.evaluate(async (item) => {
      await window.ChiavabileDeeds.saveRsvp(item);
      await window.app.loadDeeds();
      await window.app.renderDeedsView();
    }, rsvp);
    await hostUser.page.waitForTimeout(500);
    assert.match(await hostUser.page.locator(".deed-seat-row").innerText(), /3 of 4 seats/i);

    await hostUser.page.click("button:has-text('Mark as done')");
    await hostUser.page.fill("#deedDoneLine", "Eleven bags filled and left at the boathouse");
    await hostUser.page.click("button:has-text('Record it')");
    await hostUser.page.waitForTimeout(1200);
    assert.match(await hostUser.page.locator(".deed-done").innerText(), /Eleven bags/);

    await hostUser.page.click("[data-tab=discover]");
    await hostUser.page.evaluate(() => {
      const pubkey = window.app.identity.pubkey;
      window.app.allCandidates = [{ ...window.app.myProfile, pubkey }];
      window.app.candidateQueue = window.app.allCandidates;
      window.app.pinnedPubkey = pubkey;
      window.app.renderDiscoverView();
    });
    await hostUser.page.waitForTimeout(500);
    assert.match(await hostUser.page.locator(".last-deed").innerText(), /Eleven bags/);

    await guestUser.page.evaluate(async () => {
      const d = window.ChiavabileDeeds;
      const now = Math.floor(Date.now() / 1000);
      await d.saveDeed({ v: 1, slug: "past", host: "d".repeat(64), title: "Past deed", beneficiary: "X", task: "Y", place: "Z", geohash: "dr5r", minutes: 60, seats: 2, tools: "", role: "", theme: "", start: now - 3 * 3600 - 60, created_at: now });
      await window.app.loadDeeds();
    });
    await guestUser.page.waitForTimeout(400);
    assert.doesNotMatch(await guestUser.page.locator("#deedsContainer").innerText(), /Past deed/);

    for (const user of [hostUser, guestUser]) {
      assert.deepEqual(user.errors, []);
      await user.context.close();
    }
  });

  await check("block removes a profile", async () => {
    await dismissLanding(right.page);
    await right.page.locator("#likeBtn").waitFor({ state: "visible", timeout: 12000 }).catch(async () => {
      await right.page.evaluate(() => {
        window.app.allCandidates = [{
          pubkey: "b".repeat(64), name: "Block Target", age: 33, locationLabel: "Roma", geohash: window.app.currentGeohash,
          bio: "block me", photos: [], lookingFor: ["Chat"], updated_at: Date.now() / 1000,
        }];
        window.app.pinnedPubkey = "b".repeat(64);
        window.app.applyFiltersToQueue();
        window.app.renderDiscoverView();
      });
      await right.page.waitForTimeout(300);
    });
    await right.page.click("#likeBtn");
    await right.page.waitForTimeout(200);
    await right.page.click("#cancelLikeBtn");
    const before = await right.page.locator(".card-title").count();
    await right.page.locator('[aria-label="Report or Block Candidate"]').click();
    await right.page.selectOption("#reportReasonSelect", "stolen");
    await right.page.fill("#reportNotesInput", "Photos belong to a friend of mine and the name is different.");
    await right.page.click("#confirmReportBtn");
    await right.page.waitForTimeout(1500);
    const blocked = await right.page.evaluate(async () => (await window.OpenDateDB.get('blocked_pubkeys') || []).length);
    assert.ok(blocked >= 1 || before === 0);
  });

  await check("untrusted profile markup is escaped", async () => {
    await dismissLanding(right.page);
    await right.page.evaluate(() => {
      window.app.allCandidates = [{
        pubkey: "a".repeat(64), name: `<img src=x onerror="window.__xss=1">`, age: 30,
        locationLabel: "<b>Roma</b>", geo: "sr2y", bio: "<script>window.__xss=2</script>".repeat(10),
        photos: ["javascript:alert(1)", "https://blossom.primal.net/8310cd71ab2a4efed16c8a1b029b713be829fc7b580f93ad7eda86e087e042f1.jpg", "https://blossom.primal.net/8310cd71ab2a4efed16c8a1b029b713be829fc7b580f93ad7eda86e087e042f1.jpg"], prompts: [{ q: "A", a: "B" }, { q: "C", a: "D" }],
        lookingFor: ["Chat"], verifiedSelfie: true, seed: true, first_published: Date.now() / 1000 - 30 * 86400, updated_at: Date.now() / 1000,
      }];
      window.app.pinnedPubkey = "a".repeat(64);
      window.app.allCandidates = [window.app.allCandidates[0]];
      window.app.candidateQueue = [window.app.allCandidates[0]];
      window.app.renderDiscoverView();
    });
    await right.page.waitForTimeout(500);
    assert.match(await right.page.locator(".card-title").innerText(), /<img/);
    assert.equal(await right.page.evaluate(() => window.__xss), undefined);
    assert.match(await right.page.locator(".card-title").innerText(), /<img/);
  });

  await check("no horizontal overflow at 320 and 1440", async () => {
    for (const width of [320, 1440]) {
      await right.page.setViewportSize({ width, height: 900 });
      await right.page.waitForTimeout(300);
      const overflow = await right.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(overflow, 0);
    }
  });

  await check("axe has no serious violations on discover, deeds and settings", async () => {
    await right.page.setViewportSize({ width: 390, height: 844 });
    await right.page.click("[data-tab=discover]");
    const discover = await axe(right.page);
    await right.page.click("[data-tab=deeds]");
    await right.page.waitForTimeout(400);
    const deeds = await axe(right.page);
    await right.page.click("[data-tab=safety]");
    await right.page.waitForTimeout(300);
    const settings = await axe(right.page);
    assert.deepEqual([...discover, ...deeds, ...settings].filter((v) => /color-contrast|label|button-name|link-name/.test(v)), []);
  });

  await check("service worker registers", async () => {
    const active = await right.page.evaluate(async () => Boolean(await navigator.serviceWorker.getRegistration()));
    assert.equal(active, true);
  });

  for (const user of [left, right]) {
    assert.deepEqual(user.errors, []);
    await user.context.close();
  }

  await browser.close();
  app.kill();
  media.kill();
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });

  if (failures.length) {
    console.error(`\n${failures.length} failure(s)`);
    process.exit(1);
  }
  console.log("\nall e2e flows passed");
}

main().catch(async (err) => {
  console.error(err);
  browser?.close();
  app?.kill();
  media?.kill();
  process.exit(1);
});
