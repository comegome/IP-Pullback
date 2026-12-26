import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, "config.json");
const LOG_DIR = path.join(__dirname, "logs");
const LOG_FILE = path.join(LOG_DIR, "history.log");

const GOOGLE_LOGIN_URL = "https://accounts.google.com/";
const GOOGLE_ACTIVITY_URL = "https://myactivity.google.com/activitycontrols";
const GOOGLE_REPORT_URL = "https://support.google.com/websearch/workflow/9308722";

const IS_LINUX = process.platform === "linux";

function loadConfig() {
  const raw = fs.readFileSync(CONFIG_PATH, "utf-8");
  return JSON.parse(raw);
}

function parseArgs(argv) {
  const args = {
    mode: "once",
    headed: false,
  };
  for (const a of argv) {
    if (a === "--login") {
      args.mode = "login";
      args.headed = true;
    } else if (a === "--daemon") {
      args.mode = "daemon";
    } else if (a === "--once") {
      args.mode = "once";
    } else if (a === "--headed") {
      args.headed = true;
    }
  }
  return args;
}

function randFloat(min, max) {
  return Math.random() * (max - min) + min;
}

function randInt(min, max) {
  return Math.floor(randFloat(min, max + 1));
}

function pickRandom(arr, count = 1) {
  const copy = [...arr];
  const out = [];
  while (out.length < count && copy.length > 0) {
    const idx = randInt(0, copy.length - 1);
    out.push(copy.splice(idx, 1)[0]);
  }
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nowTimeString(tz = "Asia/Singapore") {
  return new Date().toLocaleString("zh-CN", {
    timeZone: tz,
    hour12: false,
  });
}

function getTzHour(tz = "Asia/Singapore") {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const hourPart = parts.find((p) => p.type === "hour");
  return Number(hourPart?.value ?? 12);
}

function logLine(msg, tz = "Asia/Singapore") {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const line = `[${nowTimeString(tz)}] ${msg}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + "\n", "utf-8");
}

function jitterCoords(target) {
  const j = target.jitter ?? 0.015;
  return {
    latitude: Number((target.latitude + randFloat(-j, j)).toFixed(6)),
    longitude: Number((target.longitude + randFloat(-j, j)).toFixed(6)),
    accuracy: target.accuracy ?? 25,
  };
}

function detectLinuxBrowserExecutable() {
  const candidates = [
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function shouldUseHeadless(config, headedFlag) {
  if (headedFlag) return false;
  const mode = config.browser?.headlessMode || "auto";
  if (mode === "headless") return true;
  if (mode === "minimized") return false;
  // auto: Linux uses true headless (lightweight, no X11 needed);
  // macOS/Windows uses off-screen + CDP minimized real Chrome to avoid macOS Chrome headless crashes.
  return IS_LINUX;
}

async function launchIsolatedChrome(config, { headed = false, coords }) {
  const userDataDir = path.resolve(
    __dirname,
    config.browser?.userDataDir || "./chrome-profile"
  );
  fs.mkdirSync(userDataDir, { recursive: true });

  const useHeadless = shouldUseHeadless(config, headed);
  const minimize = !headed && !useHeadless;

  const args = [
    "--disable-blink-features=AutomationControlled",
    // 禁止 WebRTC 走非代理 UDP，避免真实出口 IP 泄漏
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--no-first-run",
    "--no-default-browser-check",
  ];

  // Ensure consistent cookie store between VNC --login and systemd headless --daemon on Linux
  if (IS_LINUX) {
    args.push("--password-store=basic");
    // Docker's default seccomp profile blocks Chrome's user-namespace sandbox
    // for non-root users. Allow an explicit opt-in from the container env.
    if ((process.getuid && process.getuid() === 0) || process.env.CHROME_NO_SANDBOX === "1") {
      args.push("--no-sandbox");
    }
  }

  if (useHeadless) {
    args.push(
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--disable-background-networking",
      "--js-flags=--max-old-space-size=256"
    );
  } else if (minimize) {
    args.push("--window-position=-2400,-2400");
  }

  const launchOptions = {
    headless: useHeadless,
    locale: config.browser?.locale || "en-SG",
    timezoneId: config.target?.timezone || "Asia/Singapore",
    geolocation: coords,
    permissions: ["geolocation"],
    viewport: { width: 1366, height: 860 },
    ignoreDefaultArgs: ["--enable-automation"],
    args,
  };

  // Optional proxy: leave proxy.server empty when running directly on the target VPS
  const proxyServer = config.proxy?.server?.trim();
  if (proxyServer) {
    launchOptions.proxy = { server: proxyServer };
  }

  // Resolve browser executable / channel cleanly across macOS and Debian/Linux
  const customExec = config.browser?.executablePath?.trim();
  if (customExec) {
    launchOptions.executablePath = customExec;
  } else if (IS_LINUX) {
    const linuxBin = detectLinuxBrowserExecutable();
    if (linuxBin) {
      launchOptions.executablePath = linuxBin;
    } else if (config.browser?.channel) {
      launchOptions.channel = config.browser.channel;
    }
  } else if (config.browser?.channel) {
    launchOptions.channel = config.browser.channel;
  }

  const context = await chromium.launchPersistentContext(
    userDataDir,
    launchOptions
  );

  // Lightweight mode on Linux/headless: block heavy media/fonts (and images on Search) to save RAM & bandwidth
  if (config.browser?.lightweight && useHeadless) {
    await context.route("**/*", (route) => {
      const req = route.request();
      const type = req.resourceType();
      const url = req.url();
      if (type === "media" || type === "font") {
        return route.abort();
      }
      if (type === "image" && !url.includes("google.com/maps")) {
        return route.abort();
      }
      return route.continue();
    });
  }

  return { context, useHeadless, minimize };
}

async function minimizeWindowViaCdp(context, page) {
  try {
    const cdp = await context.newCDPSession(page);
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    await cdp.send("Browser.setWindowBounds", {
      windowId,
      bounds: { windowState: "minimized" },
    });
  } catch {
    // Ignore if unsupported
  }
}

async function probeExitIps(page) {
  const probe = async (url) => {
    try {
      return await page.evaluate(async (targetUrl) => {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 6000);
        try {
          const r = await fetch(targetUrl, { signal: controller.signal });
          if (!r.ok) return null;
          const j = await r.json();
          return j.ip || null;
        } catch {
          return null;
        } finally {
          clearTimeout(t);
        }
      }, url);
    } catch {
      return null;
    }
  };

  const ipv4 = await probe("https://api4.ipify.org?format=json");
  const ipv6 = await probe("https://api6.ipify.org?format=json");
  return { ipv4, ipv6 };
}

async function isGoogleCaptcha(page) {
  const url = page.url();
  if (url.includes("/sorry/") || url.includes("google.com/sorry")) {
    return true;
  }
  return page
    .locator('iframe[src*="recaptcha"], #captcha-form')
    .first()
    .isVisible()
    .catch(() => false);
}

async function readGoogleFooterLocation(page) {
  try {
    const text = await page.evaluate(() => {
      const countryBar = document.querySelector("div.uU7dJb");
      if (countryBar && countryBar.innerText.trim()) {
        return `首页地区栏: ${countryBar.innerText.trim()}`;
      }
      const footer =
        document.querySelector("footer") ||
        document.querySelector("#fbar") ||
        document.querySelector('[role="contentinfo"]');
      if (!footer) return "";
      return footer.innerText.replace(/\s+/g, " ").trim().slice(0, 160);
    });
    return text || "(未读取到页脚位置)";
  } catch {
    return "(读取失败)";
  }
}

async function tryClickUpdateLocation(page, tz) {
  const locBtn = page
    .getByText(
      /Use precise location|Update location|使用精确(?:位置|地址)|使用確切(?:位置|地址)|更新位置/i
    )
    .first();

  if (await locBtn.isVisible().catch(() => false)) {
    const label = (await locBtn.innerText().catch(() => "")).trim();
    logLine(`点击 Google 页脚定位更新按钮: "${label || "location-update"}"`, tz);
    await locBtn.scrollIntoViewIfNeeded().catch(() => {});
    try {
      await locBtn.click({ timeout: 4000 });
    } catch {
      await locBtn.click({ force: true, timeout: 4000 }).catch(() => {});
    }
    await sleep(randInt(3000, 5000));
    const afterFooter = await readGoogleFooterLocation(page);
    logLine(`点击定位更新后页脚位置: ${afterFooter}`, tz);
    return true;
  }
  return false;
}

const usedSearchQueries = new Set();
const usedMapQueries = new Set();

function pickFresh(arr, count, usedSet) {
  let pool = arr.filter((item) => !usedSet.has(item));
  if (pool.length < count) {
    usedSet.clear();
    pool = [...arr];
  }
  const picked = pickRandom(pool, count);
  for (const item of picked) usedSet.add(item);
  return picked;
}

async function runLoginSetup(config) {
  const tz = config.target?.timezone || "Asia/Singapore";
  const coords = jitterCoords(config.target);
  const proxyLabel = config.proxy?.server?.trim() || "直连 (无代理)";
  logLine(
    `启动独立 Chrome（出口: ${proxyLabel}，定位: ${coords.latitude}, ${coords.longitude}）`,
    tz
  );
  const { context } = await launchIsolatedChrome(config, {
    headed: true,
    coords,
  });

  const page1 = context.pages()[0] || (await context.newPage());
  await page1.goto(GOOGLE_LOGIN_URL, { waitUntil: "domcontentloaded" }).catch(() => {});

  const page2 = await context.newPage();
  await page2.goto(GOOGLE_ACTIVITY_URL, { waitUntil: "domcontentloaded" }).catch(() => {});

  const page3 = await context.newPage();
  await page3.goto(GOOGLE_REPORT_URL, { waitUntil: "domcontentloaded" }).catch(() => {});

  await page1.bringToFront();

  logLine("=======================================================", tz);
  logLine("已在独立 Chrome 窗口中为你打开 3 个标签页：", tz);
  logLine("  1) Google 账号登录页 -> 请先登录你的 Google 账号", tz);
  logLine("  2) 活动记录设置页    -> 确认已开启「网络与应用活动记录」", tz);
  logLine("  3) 官方 IP 纠错表单  -> 手动提交一次 IP 归属地纠错", tz);
  logLine("完成后直接关闭这个 Chrome 窗口即可，登录状态会自动保存。", tz);
  logLine("=======================================================", tz);

  await new Promise((resolve) => {
    context.on("close", resolve);
  });
  logLine("独立 Chrome 窗口已关闭，登录配置已保存到 chrome-profile/。", tz);
}

async function runSession(config, { headed }) {
  const tz = config.target?.timezone || "Asia/Singapore";
  const country = config.target?.country || "Singapore";
  const coords = jitterCoords(config.target);
  const proxyLabel = config.proxy?.server?.trim() || "直连 (无代理)";
  const useHeadless = shouldUseHeadless(config, headed);
  const modeLabel = headed
    ? "前台可见"
    : useHeadless
      ? "Linux 轻量无头"
      : "后台最小化";

  logLine(
    `启动${modeLabel}会话 | 出口: ${proxyLabel} | ${country} 定位: ${coords.latitude}, ${coords.longitude}`,
    tz
  );

  let context;
  let minimize = false;
  try {
    const launched = await launchIsolatedChrome(config, { headed, coords });
    context = launched.context;
    minimize = launched.minimize;
  } catch (err) {
    logLine(
      `启动独立浏览器失败（请确认已安装 Chrome/Chromium 且无其他进程占用 chrome-profile）: ${err.message}`,
      tz
    );
    return;
  }

  try {
    context.on("close", () => logLine("ℹ️ 浏览器上下文已关闭 (context close)", tz));
    const page = context.pages()[0] || (await context.newPage());
    if (minimize) {
      await minimizeWindowViaCdp(context, page);
    }
    page.on("crash", () => logLine("⚠️ 浏览器标签页发生崩溃 (renderer crash)", tz));
    page.on("close", () => logLine("ℹ️ 浏览器标签页已关闭 (page close)", tz));
    const cdpSession = await context.newCDPSession(page);
    await cdpSession.send("Emulation.setGeolocationOverride", {
      latitude: coords.latitude,
      longitude: coords.longitude,
      accuracy: coords.accuracy,
    });

    await page.goto("https://www.google.com/", {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });

    const ips = await probeExitIps(page);
    logLine(
      `当前出口 IP -> IPv4: ${ips.ipv4 || "无/超时"} | IPv6: ${ips.ipv6 || "无/超时"}`,
      tz
    );

    const expectedIpv4 = config.proxy?.expectedIpv4?.trim();
    if (expectedIpv4 && ips.ipv4 !== expectedIpv4) {
      logLine(
        `⚠️ 出口 IPv4 (${ips.ipv4 || "未知"}) 与配置的目标 expectedIpv4 (${expectedIpv4}) 不一致！已中止本轮，防止刷错节点。`,
        tz
      );
      return;
    }

    await sleep(randInt(2000, 4000));

    if (await isGoogleCaptcha(page)) {
      logLine(
        "⚠️ 检测到 Google 人机验证（CAPTCHA）。已停止本轮任务，请手动验证后再继续。",
        tz
      );
      return;
    }

    const initialFooter = await readGoogleFooterLocation(page);
    logLine(`Google 首页页脚信息: ${initialFooter}`, tz);

    // 1. Perform 2-3 local searches (non-repeating shuffle bag)
    const queries = pickFresh(
      config.searchQueries,
      randInt(2, 3),
      usedSearchQueries
    );
    for (const q of queries) {
      logLine(`执行 Google 搜索: "${q}"`, tz);
      try {
        await page.keyboard.press("Escape").catch(() => {});
        const searchBox = page
          .locator('textarea[name="q"], input[name="q"]')
          .first();
        await searchBox.waitFor({ state: "visible", timeout: 8000 });
        await searchBox.click({ timeout: 5000 });
        await searchBox.fill("");
        await page.keyboard.type(q, { delay: randInt(60, 140) });
        await sleep(randInt(400, 900));
        await page.keyboard.press("Enter");
        await page.waitForLoadState("domcontentloaded", { timeout: 25000 });
      } catch {
        logLine(`搜索框被遮挡，改用直接导航搜索: "${q}"`, tz);
        await page.goto(
          `https://www.google.com/search?q=${encodeURIComponent(q)}`,
          { waitUntil: "domcontentloaded", timeout: 25000 }
        );
      }
      await sleep(randInt(3000, 6000));

      if (await isGoogleCaptcha(page)) {
        logLine(
          "⚠️ 搜索过程中触发 Google 人机验证（CAPTCHA）。已停止本轮，请手动处理。",
          tz
        );
        return;
      }

      await page.evaluate(() => window.scrollBy(0, 600)).catch(() => {});
      await sleep(randInt(1500, 3000));
      await page
        .evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        .catch(() => {});
      await sleep(randInt(1500, 2500));

      const footerText = await readGoogleFooterLocation(page);
      logLine(`搜索结果页脚位置: ${footerText}`, tz);
      await tryClickUpdateLocation(page, tz);

      await page
        .waitForLoadState("domcontentloaded", { timeout: 10000 })
        .catch(() => {});
      await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
      await sleep(randInt(4000, 8000));
    }

    // 2. Visit Google Maps & trigger "Your location"
    const [mapQuery] = pickFresh(config.mapQueries, 1, usedMapQueries);
    const mapUrl = `https://www.google.com/maps/search/${encodeURIComponent(mapQuery)}/@${coords.latitude},${coords.longitude},15z`;
    logLine(`打开 Google Maps 并查询地点: "${mapQuery}"`, tz);
    try {
      await page.goto(mapUrl, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
    } catch {
      await sleep(2000);
      await page.goto(mapUrl, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
    }
    await sleep(randInt(6000, 9000));

    if (await isGoogleCaptcha(page)) {
      logLine("⚠️ Google Maps 触发人机验证，已停止本轮。", tz);
      return;
    }

    const myLocSelectors = [
      'button[jsaction*="mylocation"]',
      'button[aria-label*="Your location"]',
      'button[aria-label*="Show Your Location"]',
      'button[aria-label*="我的位置"]',
      "#mylocation",
    ];
    let clickedMyLoc = false;
    for (const sel of myLocSelectors) {
      const btn = page.locator(sel).first();
      if (await btn.isVisible().catch(() => false)) {
        logLine("点击 Google Maps「我的位置」按钮触发精准定位上报", tz);
        await btn.click({ timeout: 5000 }).catch(() => {});
        clickedMyLoc = true;
        await sleep(randInt(5000, 8000));
        break;
      }
    }
    if (!clickedMyLoc) {
      logLine("ℹ️ 本次未找到 Maps「我的位置」按钮（已通过地图坐标直达完成停留）", tz);
      await sleep(randInt(4000, 6000));
    }

    logLine(`本轮 ${country} 定位养护完成。`, tz);
  } finally {
    await context.close().catch(() => {});
  }
}

async function runDaemon(config, { headed }) {
  const tz = config.target?.timezone || "Asia/Singapore";
  const startH = config.schedule?.activeStartHour ?? 8;
  const endH = config.schedule?.activeEndHour ?? 23;
  const minM = config.schedule?.minIntervalMinutes ?? 45;
  const maxM = config.schedule?.maxIntervalMinutes ?? 90;
  logLine(
    `进入后台守护模式（${tz} ${startH}:00-${endH}:59 之间每 ${minM}-${maxM} 分钟随机执行，按 Ctrl+C 退出）。`,
    tz
  );
  while (true) {
    const hour = getTzHour(tz);

    if (hour >= startH && hour <= endH) {
      try {
        await runSession(config, { headed });
      } catch (err) {
        logLine(`本轮执行出现异常（守护进程将继续运行）: ${err.message}`, tz);
      }
    } else {
      logLine(
        `当前时间 ${hour} 点，不在活跃时段 (${startH}:00-${endH}:59)，跳过本轮。`,
        tz
      );
    }

    const waitMin = randInt(minM, maxM);
    logLine(`下一轮将在约 ${waitMin} 分钟后运行...`, tz);
    await sleep(waitMin * 60 * 1000);
  }
}

async function main() {
  const config = loadConfig();
  const args = parseArgs(process.argv.slice(2));

  if (args.mode === "login") {
    await runLoginSetup(config);
  } else if (args.mode === "daemon") {
    await runDaemon(config, { headed: args.headed });
  } else {
    await runSession(config, { headed: args.headed });
  }
}

main().catch((err) => {
  logLine(`运行异常: ${err.stack || err.message}`);
  process.exit(1);
});
