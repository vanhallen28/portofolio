#!/usr/bin/env node
/* End-to-end check of the whole site + admin, in local mode (no Supabase needed).
   npm run test:e2e            build, start, test
   npm run test:e2e -- --no-build   reuse the last build (must have been built with PORTO_LOCAL=1)

   Uses the Chromium that ships with Playwright in this workspace. Exit code 1 on any failure. */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

/* Playwright is not a project dependency (keeps installs small). Use a local or global install:
   npm i -D playwright && npx playwright install chromium */
let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
}

const ROOT = path.resolve(import.meta.dirname, "../..");
const PORT = Number(process.env.E2E_PORT) || 3217;
const BASE = `http://localhost:${PORT}`;
const tmp = mkdtempSync(path.join(tmpdir(), "porto-e2e-"));
const env = {
  ...process.env,
  PORTO_LOCAL: "1",
  PORTO_DATA_FILE: path.join(tmp, "content.json"),
  ADMIN_LOCAL_PASSWORD: "rahasia-uji",
  NEXT_PUBLIC_SUPABASE_URL: "",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
  NEXT_TELEMETRY_DISABLED: "1",
};

const results = [];
let current = "";
async function test(name, fn) {
  current = name;
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}`);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    console.log(`  ✗ ${name}\n      ${String(e?.message ?? e).split("\n").join("\n      ")}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
/** Click "Simpan & tayangkan" and wait for the result toast; fails with the toast text. */
async function saveAndWait(p) {
  await p.getByRole("button", { name: "Simpan & tayangkan" }).click();
  const toast = p.locator(".adm-toast").last();
  await toast.waitFor({ timeout: 15000 });
  const bad = await toast.evaluate((el) => el.classList.contains("is-bad"));
  if (bad) throw new Error(`simpan gagal: ${await toast.textContent()}`);
  await toast.locator("button").click();
}
/** Public pages refresh right after a save; allow a short moment for regeneration. */
async function pageHas(url, text, want = true) {
  for (let i = 0; i < 10; i++) {
    const html = await (await fetch(url)).text();
    if (html.includes(text) === want) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

// The content file both the build and the server use: a fresh copy of the seed for every run.
const dump = spawnSync("npx", ["tsx", "-e", `import { writeFileSync } from "node:fs"; import { seed } from "./lib/content/seed"; writeFileSync(${JSON.stringify(path.join(tmp, "content.json"))}, JSON.stringify(seed));`], { cwd: ROOT, env, stdio: "inherit" });
if (dump.status !== 0) process.exit(1);

if (!process.argv.includes("--no-build")) {
  console.log("Build (mode lokal)…");
  rmSync(path.join(ROOT, ".next", "cache"), { recursive: true, force: true }); // no content cached by earlier runs
  const b = spawnSync("npx", ["next", "build"], { cwd: ROOT, env, stdio: "inherit" });
  if (b.status !== 0) process.exit(1);
}

console.log("Menjalankan server…");
try {
  await fetch(`${BASE}/robots.txt`);
  console.error(`Port ${PORT} sudah dipakai server lain. Hentikan dulu, lalu jalankan ulang.`);
  process.exit(1);
} catch { /* free */ }
// Own process group, so stopping it also stops the next-server child.
const server = spawn("npx", ["next", "start", "-p", String(PORT)], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
const stopServer = () => { try { process.kill(-server.pid, "SIGTERM"); } catch { /* already gone */ } };
process.on("exit", stopServer);
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(`${BASE}/robots.txt`)).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch();
const consoleErrors = [];
async function page(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
  const p = await ctx.newPage();
  p.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`[${current}] ${m.text()}`); });
  p.on("pageerror", (e) => consoleErrors.push(`[${current}] ${e.message}`));
  return p;
}
const seed = JSON.parse(readFileSync(env.PORTO_DATA_FILE, "utf8"));
const firstSlug = seed.projects[0].slug;

try {
  console.log("\nSitus publik");
  const p = await page();

  await test("beranda Indonesia & English", async () => {
    await p.goto(`${BASE}/`);
    assert((await p.textContent("h1")).includes(seed.sections.hero.title.id.slice(0, 20)), "judul ID tidak tampil");
    assert((await p.getAttribute("html", "lang")) === "id", "lang bukan id");
    await p.goto(`${BASE}/en`);
    assert((await p.textContent("h1")).includes(seed.sections.hero.title.en.slice(0, 20)), "judul EN tidak tampil");
    assert((await p.getAttribute("html", "lang")) === "en", "lang bukan en");
  });

  await test("tombol bahasa menuju halaman padanan", async () => {
    await p.goto(`${BASE}/karya/${firstSlug}`);
    assert((await p.getAttribute('.lang a[hreflang="en"]', "href")) === `/en/work/${firstSlug}`, "link EN salah");
    await p.goto(`${BASE}/en/work/${firstSlug}`);
    assert((await p.getAttribute('.lang a[hreflang="id"]', "href")) === `/karya/${firstSlug}`, "link ID salah");
  });

  await test("semua ruang dan filter jalur", async () => {
    await p.goto(`${BASE}/`);
    await p.waitForTimeout(400);
    assert((await p.locator(".room").count()) === seed.projects.length, "jumlah ruang salah");
    await p.click('[data-filter="serve"]');
    const visible = await p.locator(".room:not([hidden])").count();
    const expected = seed.projects.filter((x) => x.lines.includes("serve")).length;
    assert(visible === expected, `filter Melayani: ${visible} ruang, harusnya ${expected}`);
    await p.click('[data-filter="all"]');
    assert((await p.locator(".room:not([hidden])").count()) === seed.projects.length, "filter Semua tidak mengembalikan semua ruang");
  });

  await test("tombol Preview membuka file yang benar di tab baru", async () => {
    const links = await p.$$eval("a[data-preview]", (as) => as.map((a) => ({ href: a.getAttribute("href"), target: a.target, rel: a.rel })));
    assert(links.length >= 6, `hanya ${links.length} tombol preview`);
    for (const l of links) {
      assert(l.target === "_blank" && l.rel.includes("noopener"), `${l.href} tidak membuka tab baru`);
      const r = await fetch(`${BASE}${l.href}`);
      assert(r.ok && (r.headers.get("content-type") ?? "").includes("text/html"), `${l.href} → ${r.status}`);
      assert(/sandbox/.test(r.headers.get("content-security-policy") ?? ""), `${l.href} tidak di-sandbox`);
    }
  });

  await test("file preview tetap berjalan di dalam sandbox", async () => {
    const files = [...new Set(seed.projects.map((x) => x.previewUrl).filter(Boolean))];
    for (const f of files) {
      const v = await page();
      const errors = [];
      // The Biansa screens load Tailwind from its CDN; without internet that global is missing.
      v.on("pageerror", (e) => { if (!/tailwind is not defined/.test(e.message)) errors.push(e.message); });
      await v.goto(`${BASE}${f}`, { waitUntil: "load" });
      await v.waitForTimeout(800);
      // Some previews render inside their own iframes, so count those as content too.
      const hasContent = await v.evaluate(() => document.body.innerText.trim().length > 40 || document.querySelectorAll("iframe").length > 0);
      assert(hasContent, `${f}: halaman kosong`);
      assert(errors.length === 0, `${f}: ${errors[0]}`);
      await v.context().close();
    }
  });

  await test("dinding berganti warna dan isi ruang tampil saat digulir", async () => {
    for (const proj of seed.projects.slice(0, 3)) {
      await p.evaluate((id) => document.getElementById(id).scrollIntoView({ block: "start" }), `ruang-${proj.slug}`);
      await p.waitForTimeout(1900);
      const wall = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--wall").trim().toUpperCase());
      assert(wall === proj.theme.wall.toUpperCase(), `${proj.slug}: --wall ${wall}, harusnya ${proj.theme.wall}`);
      const op = await p.$eval(`#ruang-${proj.slug} .room-text`, (el) => getComputedStyle(el).opacity);
      assert(op === "1", `${proj.slug}: teks ruang belum tampil (opacity ${op})`);
    }
  });

  await test("studi kasus ID/EN dan 404", async () => {
    await p.goto(`${BASE}/karya/${firstSlug}`);
    assert((await p.textContent("h1")).includes(seed.projects[0].name), "judul studi kasus tidak tampil");
    assert((await p.locator(".case-label dt").count()) >= 4, "label studi kasus kurang");
    await p.goto(`${BASE}/en/work/${firstSlug}`);
    assert((await p.textContent(".case-label")).includes("Client"), "label EN tidak tampil");
    const r = await fetch(`${BASE}/karya/tidak-ada`);
    assert(r.status === 404, `slug salah → ${r.status}`);
    const g = await fetch(`${BASE}/halaman-acak`);
    assert(g.status === 404, `URL acak → ${g.status}`);
  });

  await test("membuka studi kasus lain selalu mulai dari atas", async () => {
    await p.goto(`${BASE}/karya/${firstSlug}`);
    await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await p.waitForTimeout(400);
    const from = p.url();
    await p.click(".next-room");
    await p.waitForURL((u) => u.toString() !== from);
    await p.waitForTimeout(600);
    const y = await p.evaluate(() => window.scrollY);
    assert(y < 5, `halaman baru terbuka di posisi ${y}px, bukan di atas`);
    // From a room on the home page, too.
    await p.goto(`${BASE}/`);
    await p.evaluate((id) => document.getElementById(id).scrollIntoView({ behavior: "instant" }), `ruang-${seed.projects[2].slug}`);
    await p.waitForTimeout(900);
    await p.click(`#ruang-${seed.projects[2].slug} .room-actions a.btn-quiet`);
    await p.waitForURL(`**/karya/${seed.projects[2].slug}`);
    await p.waitForTimeout(600);
    const y2 = await p.evaluate(() => window.scrollY);
    assert(y2 < 5, `studi kasus dari ruang terbuka di posisi ${y2}px`);
    // The header link from a case study goes to the Karya section of the home page.
    await p.click('.site-head .nav a[href="/#karya"]');
    await p.waitForURL("**/#karya");
    await p.waitForTimeout(900);
    const off = await p.evaluate(() => Math.abs(document.getElementById("karya").getBoundingClientRect().top));
    assert(off < 120, `menu Karya tidak berhenti di bagian Karya (selisih ${Math.round(off)}px)`);
    await p.goBack();
    await p.waitForTimeout(600);
    // Footer "back to top" really reaches the top.
    await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await p.waitForTimeout(300);
    await p.click(".site-foot a[href='#top']");
    await p.waitForTimeout(1600);
    assert(await p.evaluate(() => window.scrollY) < 5, "Kembali ke atas tidak sampai ke atas");
    await p.goto(`${BASE}/`);
    await p.evaluate((id) => document.getElementById(id).scrollIntoView({ behavior: "instant" }), `ruang-${seed.projects[2].slug}`);
    await p.waitForTimeout(900);
    await p.click(`#ruang-${seed.projects[2].slug} .room-actions a.btn-quiet`);
    await p.waitForURL(`**/karya/${seed.projects[2].slug}`);
    await p.waitForTimeout(600);
    // Back keeps the spot in the list of rooms.
    await p.goBack();
    await p.waitForTimeout(900);
    assert(await p.evaluate(() => window.scrollY) > 200, "tombol Back tidak kembali ke posisi ruang");
  });

  await test("SEO: sitemap, robots, gambar kartu link", async () => {
    const sm = await (await fetch(`${BASE}/sitemap.xml`)).text();
    assert(sm.includes("/en</loc>") && sm.includes(`/karya/${firstSlug}`), "sitemap kurang lengkap");
    const rb = await (await fetch(`${BASE}/robots.txt`)).text();
    assert(/Disallow: \/admin/.test(rb), "robots tidak melarang /admin");
    await p.goto(`${BASE}/`);
    const og = await p.getAttribute('meta[property="og:image"]', "content");
    const r = await fetch(og.replace(/^https?:\/\/[^/]+/, BASE));
    assert(r.ok && r.headers.get("content-type") === "image/png", `og:image ${r.status} ${r.headers.get("content-type")}`);
  });

  await test("deretan klien, FAQ, dan riwayat kerja tampil", async () => {
    await p.goto(`${BASE}/`);
    const clients = seed.sections.hero.clients.items.length;
    assert((await p.locator(".clients-list li").count()) === clients, "jumlah klien salah");
    assert((await p.locator(".clients-list a").first().getAttribute("href")).startsWith("#ruang-"), "nama klien tidak menuju ruangnya");
    assert((await p.locator(".faq-list details").count()) === seed.sections.faq.items.length, "FAQ tidak lengkap");
    assert((await p.locator(".exp-list li").count()) === seed.sections.about.experience.length, "riwayat kerja tidak tampil");
    const withResult = seed.projects.find((x) => x.result);
    assert(await p.isVisible(`#ruang-${withResult.slug} .room-result`), "kalimat hasil tidak tampil di ruang");
  });

  await test("studi kasus memakai warna kliennya dan menampilkan blok hasil", async () => {
    const cs = seed.caseStudies.find((c) => c.theme && c.blocks.some((b) => b.type === "results"));
    await p.goto(`${BASE}/karya/${cs.projectSlug}`);
    const wall = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--wall").trim().toUpperCase());
    assert(wall === cs.theme.wall.toUpperCase(), `--wall ${wall}, harusnya ${cs.theme.wall}`);
    assert(await p.isVisible(".case-results .res-after"), "blok hasil tidak tampil");
  });

  await p.context().close();

  await test("bilah WhatsApp di HP muncul setelah hero dan sembunyi di kontak", async () => {
    const m = await page({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await m.goto(`${BASE}/`);
    await m.waitForTimeout(500);
    const hidden = () => m.$eval("[data-sticky-cta]", (el) => el.classList.contains("is-hidden"));
    assert(await hidden(), "bilah tampil padahal tombol hero masih terlihat");
    await m.evaluate(() => document.getElementById("karya").scrollIntoView({ behavior: "instant" }));
    await m.waitForTimeout(700);
    assert(!(await hidden()), "bilah tidak muncul setelah hero");
    assert((await m.getAttribute("[data-sticky-cta] a", "href")).startsWith("https://wa.me/"), "link bilah bukan WhatsApp");
    await m.evaluate(() => document.getElementById("kontak").scrollIntoView({ behavior: "instant" }));
    await m.waitForTimeout(700);
    assert(await hidden(), "bilah tidak sembunyi di bagian kontak");
    await m.context().close();
  });

  await test("menu HP terbuka dan tertutup", async () => {
    const m = await page({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await m.goto(`${BASE}/`);
    await m.click(".menu-btn");
    assert(await m.isVisible("#mnav"), "menu tidak terbuka");
    await m.keyboard.press("Escape");
    assert(!(await m.isVisible("#mnav")), "menu tidak tertutup dengan Escape");
    await m.click(".menu-btn");
    await m.click("#mnav li a >> nth=0");
    assert(!(await m.isVisible("#mnav")), "menu tidak tertutup setelah memilih link");
    await m.context().close();
  });

  await test("reduced motion: tidak ada isi yang tersembunyi", async () => {
    const r = await page({ reducedMotion: "reduce" });
    await r.goto(`${BASE}/`);
    await r.waitForTimeout(600);
    const hidden = await r.$$eval("h1, h2, h3, .room-text, .facts dt, .btn, .shot, .hero-lede", (els) =>
      els.filter((el) => getComputedStyle(el).opacity === "0" || getComputedStyle(el).visibility === "hidden").map((el) => el.className || el.tagName));
    assert(hidden.length === 0, `tersembunyi: ${hidden.slice(0, 5).join(", ")}`);
    await r.context().close();
  });

  await test("tanpa JavaScript: isi dan warna ruang tetap tampil", async () => {
    const n = await page({ javaScriptEnabled: false });
    await n.goto(`${BASE}/`);
    const bg = await n.$eval(`#ruang-${firstSlug}`, (el) => getComputedStyle(el).backgroundColor);
    assert(bg !== "rgba(0, 0, 0, 0)", "ruang tidak berwarna tanpa JS");
    assert(await n.isVisible(`#ruang-${firstSlug} .room-title`), "judul ruang tidak terlihat");
    await n.context().close();
  });

  // Visits are only counted from real browsers (the other tests run as HeadlessChrome, a robot).
  const CHROME_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
  await test("statistik: kunjungan dan klik WhatsApp terkirim tanpa cookie", async () => {
    const v = await page({ userAgent: CHROME_UA });
    await v.goto(`${BASE}/karya/${firstSlug}`);
    await v.waitForTimeout(600);
    await v.goto(`${BASE}/`);
    await v.waitForTimeout(600);
    // a WhatsApp click is counted; the chat itself is not opened in the test
    await v.evaluate(() => {
      document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest('a[href*="wa.me"]')) e.preventDefault(); });
      document.querySelector('a[href*="wa.me"]').click();
    });
    await v.waitForTimeout(800);
    const cookies = await v.context().cookies();
    assert(cookies.length === 0, `situs memasang cookie: ${cookies.map((c) => c.name).join(", ")}`);
    await v.context().close();
  });

  console.log("\nPanel admin");
  const a = await page();

  await test("login: tanpa sesi dialihkan, sandi salah ditolak, sandi benar masuk", async () => {
    await a.goto(`${BASE}/admin`);
    assert(a.url().includes("/admin/login"), `tidak dialihkan ke login: ${a.url()}`);
    await a.fill('input[name="password"]', "salah");
    await a.click('button[type="submit"]');
    await a.waitForSelector(".adm-error");
    assert((await a.textContent(".adm-error")).includes("salah"), "pesan sandi salah tidak jelas");
    await a.fill('input[name="password"]', env.ADMIN_LOCAL_PASSWORD);
    await a.click('button[type="submit"]');
    await a.waitForURL(`${BASE}/admin`);
    assert((await a.textContent("h1")) === "Ringkasan", "ringkasan tidak tampil");
  });

  await test("ubah judul hero → tampil di beranda", async () => {
    await a.goto(`${BASE}/admin/sections/hero`);
    await a.locator('textarea[aria-label="Kalimat utama (Indonesia)"]').fill("Judul uji dari panel admin.");
    await a.locator('input[aria-label="Baris 1 (huruf besar) (Indonesia)"]').fill("Poster uji");
    await saveAndWait(a);
    assert(await pageHas(`${BASE}/`, "Judul uji dari panel admin."), "kalimat utama baru belum ada di judul beranda");
    assert(await pageHas(`${BASE}/`, "Poster uji"), "baris poster baru belum tampil di beranda");
  });

  const pid = seed.projects[1].id, pslug = seed.projects[1].slug;
  await test("proyek: peringatan kontras, ganti nama tampil, sembunyikan hilang dari beranda", async () => {
    await a.goto(`${BASE}/admin/projects/${pid}`);
    const ink = a.locator(".adm-color").nth(1).locator("input.adm-input");
    await ink.fill(seed.projects[1].theme.wall);
    await a.waitForSelector(".adm-contrast li.is-bad");
    await ink.fill(seed.projects[1].theme.ink);
    const name = a.getByLabel("Nama proyek");
    await name.fill("Nama Uji Proyek");
    await saveAndWait(a);
    assert(await pageHas(`${BASE}/`, "Nama Uji Proyek"), "nama baru tidak tampil");
    await a.goto(`${BASE}/admin/projects`);
    await a.getByLabel("Tayangkan Nama Uji Proyek").uncheck();
    await a.waitForSelector(".adm-toast:not(.is-bad)");
    assert(await pageHas(`${BASE}/`, `id="ruang-${pslug}"`, false), "proyek draf masih tampil");
    await a.getByLabel("Tayangkan Nama Uji Proyek").check();
    await a.waitForSelector(".adm-toast:not(.is-bad)");
    assert(await pageHas(`${BASE}/`, `id="ruang-${pslug}"`), "proyek tidak kembali tampil");
  });

  await test("studi kasus: tambah blok prosa → tampil di halaman", async () => {
    await a.goto(`${BASE}/admin/projects/${pid}/case`);
    await a.click("text=Tambah blok: Prosa");
    const blocks = a.locator(".adm-card").filter({ hasText: "Isi (blok)" }).locator(".adm-item").filter({ hasText: "Prosa ·" });
    const last = blocks.last();
    await last.locator('textarea[aria-label="Isi (Indonesia)"]').first().fill("Paragraf uji dari editor blok.");
    await saveAndWait(a);
    assert(await pageHas(`${BASE}/karya/${pslug}`, "Paragraf uji dari editor blok."), "blok baru tidak tampil");
  });

  await test("upload gambar dikompres ke WebP dan tampil", async () => {
    const png = path.join(ROOT, "tests/e2e/fixture.png");
    await a.goto(`${BASE}/admin/settings`);
    await a.locator(".adm-image input[type=file]").first().setInputFiles(png);
    await a.waitForFunction(() => [...document.querySelectorAll(".adm-image input.adm-input")].some((i) => i.value.startsWith("/media-local/")));
    const url = await a.locator(".adm-image input.adm-input").first().inputValue();
    const r = await fetch(`${BASE}${url}`);
    assert(r.ok && r.headers.get("content-type") === "image/webp", `gambar upload ${r.status}`);
    await saveAndWait(a);
    assert(await pageHas(`${BASE}/`, url), "foto baru tidak tampil di beranda");
  });

  await test("CV PDF diunggah dan tombol unduhnya tampil", async () => {
    await a.goto(`${BASE}/admin/settings`);
    const cv = a.locator(".adm-card").filter({ hasText: "File CV" });
    await cv.locator('input[type=file]').setInputFiles(path.join(ROOT, "tests/e2e/fixture.pdf"));
    await a.waitForFunction(() => [...document.querySelectorAll(".adm-card input.adm-input")].some((i) => i.value.endsWith(".pdf")));
    await saveAndWait(a);
    const html = await (await fetch(`${BASE}/`)).text();
    const m = /href="(\/media-local\/[0-9a-f-]+\.pdf)"/.exec(html);
    assert(m, "tombol CV tidak tampil di beranda");
    const r = await fetch(`${BASE}${m[1]}`);
    assert(r.ok && r.headers.get("content-type") === "application/pdf", `PDF ${r.status}`);
  });

  await test("data tidak valid ditolak dengan pesan jelas", async () => {
    await a.goto(`${BASE}/admin/settings`);
    await a.getByLabel("Nomor WhatsApp").fill("12");
    await a.getByRole("button", { name: "Simpan & tayangkan" }).click();
    await a.waitForSelector(".adm-toast.is-bad");
    assert((await a.textContent(".adm-toast.is-bad")).includes("whatsapp"), "pesan galat tidak menyebut kolomnya");
  });

  await test("statistik kunjungan: angka, kalender, tarik data, dan ringkasan", async () => {
    await a.goto(`${BASE}/admin/stats`);
    const kpi = async (label) => (await a.locator(".st-kpi", { hasText: label }).locator("b").textContent()).trim();
    assert((await kpi("Kunjungan halaman")) === "2", `kunjungan halaman: ${await kpi("Kunjungan halaman")}, harusnya 2`);
    assert((await kpi("Klik WhatsApp")) === "1", `klik WhatsApp: ${await kpi("Klik WhatsApp")}, harusnya 1`);
    assert(await a.locator(".st-rank", { hasText: "Langsung" }).count(), "sumber Langsung tidak tampil");
    await a.click(".st-picker-btn");
    await a.waitForSelector(".st-pop");
    assert((await a.locator(".st-days button:not([disabled])").count()) > 20, "kalender tidak menampilkan tanggal");
    await a.getByRole("button", { name: "7 hari terakhir" }).click();
    await a.waitForURL(/\/admin\/stats\?from=\d{4}-\d{2}-\d{2}&to=/);
    assert((await kpi("Kunjungan halaman")) === "2", "angka berubah setelah memilih 7 hari terakhir");
    const csv = await (await a.request.get(`${BASE}${await a.getAttribute('a[href*="kind=visits"]', "href")}`)).text();
    const rows = csv.trim().split(/\r?\n/);
    assert(rows[0].includes("waktu_wib") && rows.length === 4, `CSV kunjungan: ${rows.length} baris`);
    assert(!/\b\d{1,3}(\.\d{1,3}){3}\b/.test(csv), "CSV memuat alamat IP");
    const anon = await fetch(`${BASE}/admin/stats/export?kind=visits`, { redirect: "manual" });
    assert(anon.status !== 200, "CSV bisa diunduh tanpa login");
    await a.goto(`${BASE}/admin`);
    assert(await a.getByRole("heading", { name: "Kunjungan 7 hari terakhir" }).count(), "ringkasan kunjungan tidak ada di Ringkasan");
    assert(await a.getByRole("heading", { name: "Performa web" }).count(), "performa web tidak ada di Ringkasan");
  });

  await test("kode iklan: Meta Pixel, AdSense, dan ads.txt terpasang lalu bisa dicopot", async () => {
    await a.goto(`${BASE}/admin/ads`);
    await a.getByLabel("Pixel ID").fill("<script>fbq('init', '1234567890123456');</script>");
    assert((await a.getByLabel("Pixel ID").inputValue()) === "1234567890123456", "ID Pixel tidak diambil dari kode yang ditempel");
    await a.getByLabel("ID penayang").fill("pub-1234567890123456");
    await saveAndWait(a);
    assert(await pageHas(`${BASE}/`, "fbq('init','1234567890123456')"), "kode Meta Pixel tidak ada di beranda");
    assert(await pageHas(`${BASE}/en`, 'name="google-adsense-account" content="ca-pub-1234567890123456"'), "tag AdSense tidak ada di halaman English");
    assert((await (await fetch(`${BASE}/ads.txt`)).text()).includes("google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0"), "ads.txt salah");
    await a.getByLabel("Pixel ID").fill("");
    await a.getByLabel("ID penayang").fill("");
    await saveAndWait(a);
    assert(await pageHas(`${BASE}/`, "fbevents.js", false), "kode Pixel masih terpasang setelah dicopot");
    assert((await fetch(`${BASE}/ads.txt`)).status === 404, "ads.txt masih ada setelah AdSense dicopot");
  });

  await test("pindah halaman dengan perubahan belum disimpan meminta konfirmasi", async () => {
    await a.goto(`${BASE}/admin/sections/contact`);
    await a.locator('textarea[aria-label="Kalimat penutup (Indonesia)"]').fill("Belum disimpan");
    let asked = "";
    a.once("dialog", (d) => { asked = d.message(); void d.dismiss(); });
    await a.click('.adm-nav a[href="/admin/settings"]');
    await a.waitForTimeout(500);
    assert(asked.includes("belum disimpan"), "tidak ada konfirmasi");
    assert(a.url().endsWith("/admin/sections/contact"), "halaman tetap berpindah setelah Batal");
  });

  await test("admin dijaga CSP dengan nonce; situs publik tidak berubah", async () => {
    const r = await fetch(`${BASE}/admin/login`);
    const csp = r.headers.get("content-security-policy") ?? "";
    assert(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/.test(csp), `CSP admin salah: ${csp}`);
    assert(csp.includes("frame-ancestors 'none'") && csp.includes("connect-src 'self'"), "CSP admin kurang lengkap");
    const nonce = /'nonce-([^']+)'/.exec(csp)[1];
    const html = await r.text();
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    assert(scripts.length > 0 && scripts.every((s) => s.includes(`nonce="${nonce}"`)), "ada skrip admin tanpa nonce");
    const again = (await fetch(`${BASE}/admin/login`)).headers.get("content-security-policy");
    assert(again !== csp, "nonce tidak berganti per permintaan");
    assert(!(await fetch(`${BASE}/`)).headers.get("content-security-policy"), "situs publik ikut mendapat CSP admin");
  });

  await test("Keamanan & 2FA: mode lokal menjelaskan bahwa 2FA ada di situs yang tayang", async () => {
    await a.goto(`${BASE}/admin/keamanan`);
    assert((await a.textContent("h1")).includes("Keamanan"), "halaman Keamanan tidak tampil");
    assert((await a.textContent(".adm-main")).includes("Mode lokal"), "penjelasan mode lokal tidak tampil");
    assert(await a.locator('.adm-nav a[href="/admin/brankas"]').isVisible(), "menu Brankas tidak ada");
  });

  // Brankas: its own browser context, with clipboard access and a controllable clock (auto-lock).
  const vctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"], acceptDownloads: true });
  const b = await vctx.newPage();
  b.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`[${current}] ${m.text()}`); });
  b.on("pageerror", (e) => consoleErrors.push(`[${current}] ${e.message}`));
  let dialogs = 0;
  b.on("dialog", (d) => { dialogs++; void d.dismiss(); });
  const vaultFile = path.join(tmp, "vault.json");
  const MASTER = "kopi susu hangat di pagi hari";
  const MASTER2 = "teh tarik dingin di sore hari";
  let generated = "";
  let backupText = "";
  const unlock = async (pw) => {
    await b.getByLabel("Kata sandi utama", { exact: true }).fill(pw);
    await b.getByRole("button", { name: "Buka", exact: true }).click();
  };

  await test("Brankas: dibuat dengan kata sandi utama, isinya terkunci di file", async () => {
    await b.goto(`${BASE}/admin/login?next=/admin/brankas`);
    await b.fill('input[name="password"]', env.ADMIN_LOCAL_PASSWORD);
    await b.click('button[type="submit"]');
    await b.waitForURL(`${BASE}/admin/brankas`);
    const create = b.getByRole("button", { name: "Buat Brankas" });
    await b.getByLabel("Kata sandi utama", { exact: true }).fill("pendek");
    assert(await b.getByText("Terlalu pendek").isVisible(), "kata sandi pendek tidak diperingatkan");
    await b.getByLabel("Kata sandi utama", { exact: true }).fill(MASTER);
    await b.getByLabel("Ulangi").fill(MASTER);
    assert(await create.isDisabled(), "bisa dibuat tanpa mencentang pernyataan");
    await b.getByLabel("Saya mengerti kata sandi utama tidak bisa dipulihkan.").check();
    await create.click();
    await b.getByRole("button", { name: "+ Tambah" }).waitFor({ timeout: 15000 });
    const f = JSON.parse(readFileSync(vaultFile, "utf8"));
    assert(f.meta && f.meta.iterations >= 600000 && f.items.length === 0, "file brankas tidak sesuai");
  });

  await test("Brankas: tambah entri dengan password acak; file hanya berisi data acak", async () => {
    await b.getByRole("button", { name: "+ Tambah" }).click();
    await b.getByLabel("Judul").fill("Hosting klien uji");
    await b.getByLabel("Username atau email").fill("admin@klien-uji.test");
    await b.getByRole("button", { name: "Buat acak" }).click();
    generated = await b.locator("#vlt-pw").inputValue();
    assert(generated.length === 20, `password acak ${generated.length} karakter`);
    await b.getByLabel("Alamat situs (URL)").fill("panel.klien-uji.test");
    await b.getByLabel(/Catatan/).fill("PIN-9876-uji");
    await b.getByRole("button", { name: "Simpan", exact: true }).click();
    await b.locator(".vlt-item", { hasText: "Hosting klien uji" }).waitFor();
    const raw = readFileSync(vaultFile, "utf8");
    for (const s of ["Hosting klien uji", "klien-uji", "PIN-9876", generated]) assert(!raw.includes(s), `teks asli "${s}" ada di file brankas`);
  });

  await test("Brankas: salin password, lihat, cari, dan tautan hanya untuk alamat web", async () => {
    const row = b.locator(".vlt-item", { hasText: "Hosting klien uji" });
    await row.getByRole("button", { name: "Salin sandi" }).click();
    assert((await b.evaluate(() => navigator.clipboard.readText())) === generated, "password tidak tersalin");
    await row.getByRole("button", { name: "Lihat" }).click();
    assert((await row.locator(".vlt-pass").textContent()) === generated, "password tidak tampil");
    assert((await row.locator('a:has-text("Buka")').getAttribute("href")) === "https://panel.klien-uji.test/", "tautan situs salah");
    await b.getByRole("button", { name: "+ Tambah" }).click();
    await b.getByLabel("Judul").fill('<img src=x onerror="alert(1)">');
    await b.getByLabel("Alamat situs (URL)").fill("javascript:alert(document.cookie)");
    await b.getByRole("button", { name: "Simpan", exact: true }).click();
    const evil = b.locator(".vlt-item", { hasText: "<img src=x" });
    await evil.waitFor();
    assert((await evil.locator("a").count()) === 0, "alamat javascript: menjadi tautan");
    assert(dialogs === 0, "skrip dari isi entri berjalan");
    await b.getByLabel("Cari di Brankas").fill("klien uji");
    assert((await b.locator(".vlt-item").count()) === 1, "pencarian tidak menyaring");
    await b.getByLabel("Cari di Brankas").fill("");
  });

  await test("Brankas: terkunci dengan tombol, sandi salah ditolak, isi tidak diingat setelah muat ulang", async () => {
    await b.locator(".vlt-item", { hasText: "Hosting klien uji" }).getByRole("button", { name: "Salin sandi" }).click();
    await b.getByRole("button", { name: "Kunci", exact: true }).click();
    await b.getByRole("heading", { name: /Brankas terkunci/ }).waitFor();
    assert((await b.evaluate(() => navigator.clipboard.readText())) === "", "password masih di clipboard setelah dikunci");
    assert((await b.locator(".vlt-item").count()) === 0, "isi masih tampil setelah dikunci");
    await unlock("bukan kata sandinya sama sekali");
    await b.getByText("Kata sandi utama salah.").waitFor();
    await unlock(MASTER);
    await b.locator(".vlt-item", { hasText: "Hosting klien uji" }).waitFor();
    await b.reload();
    await b.getByRole("heading", { name: /Brankas terkunci/ }).waitFor();
  });

  await test("Brankas: terkunci otomatis setelah 5 menit tanpa aktivitas", async () => {
    await b.clock.install();
    await b.reload();
    await unlock(MASTER);
    await b.locator(".vlt-item").first().waitFor();
    await b.clock.fastForward("05:05");
    await b.getByRole("heading", { name: /Brankas terkunci/ }).waitFor({ timeout: 5000 });
    await unlock(MASTER);
    await b.locator(".vlt-item").first().waitFor();
  });

  await test("Brankas: ubah dan hapus entri", async () => {
    await b.locator(".vlt-item", { hasText: "<img src=x" }).getByRole("button", { name: "Ubah" }).click();
    await b.getByRole("button", { name: "Hapus", exact: true }).click();
    await b.getByRole("button", { name: "Yakin hapus?" }).click();
    await b.locator(".vlt-item", { hasText: "<img src=x" }).waitFor({ state: "detached" });
    await b.locator(".vlt-item", { hasText: "Hosting klien uji" }).getByRole("button", { name: "Ubah" }).click();
    await b.getByLabel("Judul").fill("Hosting klien uji (baru)");
    await b.getByRole("button", { name: "Simpan", exact: true }).click();
    await b.locator(".vlt-item", { hasText: "(baru)" }).waitFor();
    assert(JSON.parse(readFileSync(vaultFile, "utf8")).items.length === 1, "jumlah entri di file salah");
  });

  await test("Brankas: ganti kata sandi utama; yang lama tidak berlaku lagi", async () => {
    await b.getByRole("button", { name: "Ganti kata sandi utama" }).click();
    await b.getByLabel("Kata sandi utama saat ini").fill(MASTER);
    await b.getByLabel("Kata sandi utama baru").fill(MASTER2);
    await b.locator(".vlt-rekey").getByLabel("Ulangi").fill(MASTER2);
    await b.getByRole("button", { name: "Ganti", exact: true }).click();
    await b.getByText("Kata sandi utama diganti").waitFor({ timeout: 15000 });
    assert(JSON.parse(readFileSync(vaultFile, "utf8")).meta.version === 2, "versi brankas tidak naik");
    await b.getByRole("button", { name: "Kunci", exact: true }).click();
    await unlock(MASTER);
    await b.getByText("Kata sandi utama salah.").waitFor();
    await unlock(MASTER2);
    await b.locator(".vlt-item", { hasText: "(baru)" }).waitFor();
  });

  await test("Brankas: cadangan terkunci, hapus brankas, lalu pulihkan", async () => {
    const [dl] = await Promise.all([b.waitForEvent("download"), b.getByRole("button", { name: "Unduh cadangan" }).click()]);
    backupText = readFileSync(await dl.path(), "utf8");
    const back = JSON.parse(backupText);
    assert(back.format === "vl-brankas" && back.items.length === 1, "isi cadangan salah");
    assert(!backupText.includes("klien uji") && !backupText.includes(generated), "cadangan berisi teks asli");
    await b.getByRole("button", { name: "Kunci", exact: true }).click();
    await b.getByText("Lupa kata sandi utama?").click();
    const del = b.getByRole("button", { name: "Hapus Brankas dan mulai dari awal" });
    assert(await del.isDisabled(), "bisa dihapus tanpa mengetik HAPUS");
    await b.getByLabel("Ketik HAPUS untuk menghapus Brankas").fill("HAPUS");
    await del.click();
    await b.getByRole("button", { name: "Buat Brankas" }).waitFor();
    assert(JSON.parse(readFileSync(vaultFile, "utf8")).meta === null, "brankas tidak terhapus");
    await b.locator('input[type="file"]').setInputFiles({ name: "brankas.json", mimeType: "application/json", buffer: Buffer.from(backupText) });
    await b.getByLabel("Kata sandi utama saat cadangan dibuat").fill(MASTER);
    await b.getByRole("button", { name: "Pulihkan" }).click();
    await b.getByText("Kata sandi utama cadangan ini salah.").waitFor();
    await b.getByLabel("Kata sandi utama saat cadangan dibuat").fill(MASTER2);
    await b.getByRole("button", { name: "Pulihkan" }).click();
    await b.locator(".vlt-item", { hasText: "(baru)" }).waitFor({ timeout: 15000 });
  });

  await vctx.close();

  await a.context().close();

  await test("tidak ada error di konsol", async () => {
    // 404s are expected (404 tests); net::ERR_* are external files (e.g. Google Fonts in a preview) when offline.
    const real = consoleErrors.filter((e) => !/Failed to load resource: (the server responded with a status of 404|net::ERR_)|tailwind is not defined/.test(e));
    assert(real.length === 0, real.slice(0, 8).join("\n"));
  });
} finally {
  await browser.close();
  stopServer();
  rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} lolos`);
if (failed.length) {
  if (process.env.E2E_SERVER_LOG) console.log(serverLog.slice(-4000));
  process.exit(1);
}
