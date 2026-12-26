/**
 * Real-browser end-to-end check for 情绪树洞日记.
 *
 * This script talks to an already-running Edge/Chromium with remote debugging:
 *   msedge.exe --headless=new --remote-debugging-port=9333 \
 *     --user-data-dir=<qa profile> about:blank
 *
 * Run:
 *   node tests/browser-e2e.mjs
 *
 * It never needs a local web server: index.html is opened with file://.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WORKSPACE = path.resolve(ROOT, '..');
const QA = path.join(WORKSPACE, '_qa');
const SCREEN_DIR = path.join(ROOT, 'screenshots');
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const DOWNLOAD_DIR = path.join(QA, 'downloads', RUN_ID);
const PORT = Number(process.env.EDGE_DEBUG_PORT || 9333);
const PAGE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;

const checks = [];
const consoleErrors = [];
const pageExceptions = [];
const dialogs = [];
const requests = [];
const failedRequests = [];

function check(name, condition, detail) {
  const pass = Boolean(condition);
  checks.push({ name, pass, detail: detail === undefined ? null : detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' — ' + JSON.stringify(detail)));
  return pass;
}

function must(condition, message) {
  if (!condition) throw new Error(message);
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const listeners = new Map();
    const waiters = [];

    ws.addEventListener('open', function () {
      resolve({
        send: function (method, params) {
          const id = nextId++;
          return new Promise(function (res, rej) {
            pending.set(id, { res, rej, method });
            ws.send(JSON.stringify({ id, method, params: params || {} }));
          });
        },
        on: function (event, handler) {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event).add(handler);
          return function () { listeners.get(event).delete(handler); };
        },
        once: function (event, timeoutMs) {
          return new Promise(function (res, rej) {
            const waiter = {
              event,
              res: function (params) {
                clearTimeout(timer);
                res(params);
              }
            };
            const timer = setTimeout(function () {
              const index = waiters.indexOf(waiter);
              if (index >= 0) waiters.splice(index, 1);
              rej(new Error('Timed out waiting for ' + event));
            }, timeoutMs || 15000);
            waiters.push(waiter);
          });
        },
        close: function () { ws.close(); }
      });
    }, { once: true });

    ws.addEventListener('error', function (error) {
      reject(error instanceof Error ? error : new Error('WebSocket error'));
    }, { once: true });

    ws.addEventListener('message', function (event) {
      let message;
      try { message = JSON.parse(String(event.data)); } catch (error) { return; }
      if (message.id) {
        const waiter = pending.get(message.id);
        if (!waiter) return;
        pending.delete(message.id);
        if (message.error) waiter.rej(new Error(waiter.method + ': ' + message.error.message));
        else waiter.res(message.result);
        return;
      }
      for (let index = waiters.length - 1; index >= 0; index -= 1) {
        const waiter = waiters[index];
        if (waiter.event === message.method) {
          waiters.splice(index, 1);
          waiter.res(message.params);
        }
      }
      const handlers = listeners.get(message.method);
      if (handlers) handlers.forEach(function (handler) { handler(message.params); });
    });
  });
}

async function main() {
  await fs.mkdir(SCREEN_DIR, { recursive: true });
  await fs.mkdir(DOWNLOAD_DIR, { recursive: true });

  const targetResponse = await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method: 'PUT' });
  if (!targetResponse.ok) throw new Error('Cannot create Edge target: HTTP ' + targetResponse.status);
  const target = await targetResponse.json();
  const cdp = await connect(target.webSocketDebuggerUrl);

  cdp.on('Runtime.exceptionThrown', function (params) {
    pageExceptions.push(params.exceptionDetails && (params.exceptionDetails.exception && params.exceptionDetails.exception.description || params.exceptionDetails.text) || 'unknown exception');
  });
  cdp.on('Runtime.consoleAPICalled', function (params) {
    if (params.type === 'error') {
      consoleErrors.push((params.args || []).map(function (arg) { return arg.value !== undefined ? String(arg.value) : (arg.description || arg.type); }).join(' '));
    }
  });
  cdp.on('Network.requestWillBeSent', function (params) {
    requests.push(params.request && params.request.url);
  });
  cdp.on('Network.loadingFailed', function (params) {
    failedRequests.push({ errorText: params.errorText, blockedReason: params.blockedReason, type: params.type });
  });
  cdp.on('Page.javascriptDialogOpening', function (params) {
    dialogs.push(params.message);
    cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(function (error) {
      pageExceptions.push('dialog: ' + error.message);
    });
  });

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false
  });

  async function evaluate(expression) {
    const result = await cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    });
    if (result.exceptionDetails) {
      const description = result.exceptionDetails.exception && result.exceptionDetails.exception.description;
      throw new Error('Page evaluation failed: ' + (description || result.exceptionDetails.text));
    }
    return result.result ? result.result.value : undefined;
  }

  async function waitFor(expression, timeoutMs, label) {
    const deadline = Date.now() + (timeoutMs || 10000);
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        if (await evaluate(expression)) return true;
      } catch (error) {
        lastError = error;
      }
      await sleep(100);
    }
    throw new Error('Timed out waiting for ' + (label || expression) + (lastError ? ' (' + lastError.message + ')' : ''));
  }

  async function navigate(url) {
    const loaded = cdp.once('Page.loadEventFired');
    const result = await cdp.send('Page.navigate', { url });
    if (result.errorText) throw new Error('Navigation failed: ' + result.errorText);
    await loaded;
  }

  async function reload() {
    const loaded = cdp.once('Page.loadEventFired');
    await cdp.send('Page.reload', { ignoreCache: true });
    await loaded;
  }

  async function waitForApp() {
    await waitFor('document.readyState === "complete" && typeof MoodDiaryApp === "object" && Boolean(MoodDiaryApp.getState)', 10000, 'app boot');
    await waitFor('document.getElementById("entriesList") && document.getElementById("entriesList").children.length > 0', 10000, 'initial render');
    await evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(function () { return true; }) : true');
    await sleep(500);
  }

  const js = function (value) { return JSON.stringify(value); };

  async function click(selector) {
    return evaluate('(function () { var el = document.querySelector(' + js(selector) + '); if (!el) throw new Error("Missing element: " + ' + js(selector) + '); el.click(); return true; })()');
  }

  async function setValue(selector, value, eventName) {
    return evaluate('(function () { var el = document.querySelector(' + js(selector) + '); if (!el) throw new Error("Missing input: " + ' + js(selector) + '); el.value = ' + js(value) + '; el.dispatchEvent(new Event("input", { bubbles: true }));' + (eventName === 'change' ? ' el.dispatchEvent(new Event("change", { bubbles: true }));' : '') + ' return el.value; })()');
  }

  async function selectMood(label) {
    return evaluate('(function () { var state = MoodDiaryApp.getState(); if (state.selectedMoodTag === ' + js(label) + ') return true; var buttons = Array.prototype.slice.call(document.querySelectorAll("#moodOptions [data-mood]")); var button = buttons.filter(function (item) { return item.dataset.mood === ' + js(label) + '; })[0]; if (!button) throw new Error("Mood not found: " + ' + js(label) + '); button.click(); return MoodDiaryApp.getState().selectedMoodTag === ' + js(label) + '; })()');
  }

  async function scrollTop() {
    await evaluate('window.scrollTo({ top: 0, left: 0, behavior: "instant" }); true');
    await sleep(120);
  }

  async function scrollTo(selector, offset) {
    const found = await evaluate('(function () { var el = document.querySelector(' + js(selector) + '); if (!el) return false; var top = el.getBoundingClientRect().top + window.scrollY - ' + Number(offset || 88) + '; window.scrollTo({ top: Math.max(0, top), left: 0, behavior: "instant" }); return true; })()');
    if (!found) throw new Error('Cannot scroll to ' + selector);
    await sleep(220);
  }

  async function shot(name, options) {
    const opts = options || {};
    const params = { format: 'png', fromSurface: true };
    if (opts.fullPage) {
      const metrics = await cdp.send('Page.getLayoutMetrics');
      const size = metrics.cssContentSize || metrics.contentSize;
      params.clip = { x: 0, y: 0, width: size.width, height: size.height, scale: 1 };
      params.captureBeyondViewport = true;
    }
    const result = await cdp.send('Page.captureScreenshot', params);
    const file = path.join(SCREEN_DIR, name);
    await fs.writeFile(file, Buffer.from(result.data, 'base64'));
    console.log('SHOT ' + name + ' (' + (await fs.stat(file)).size + ' bytes)');
  }

  try {
    await navigate(PAGE_URL);
    await waitForApp();
    check('本地文件可直接打开（file://）', true, null);

    // Fresh, deterministic state: clear local origin and reload, which seeds 12 samples.
    await evaluate('localStorage.clear(); true');
    await reload();
    await waitForApp();

    const initial = await evaluate('(function () { var s = MoodDiaryApp.getState(); return { entries: s.entries.length, cards: document.querySelectorAll(".entry-card").length, stats: [document.getElementById("statEntries").textContent, document.getElementById("statDays").textContent, document.getElementById("statPositive").textContent], bannerVisible: !document.getElementById("demoBanner").hidden, month: document.getElementById("monthLabel").textContent, chartSvg: Boolean(document.querySelector("#chartWrap svg")), sampleCount: s.entries.filter(function (entry) { return entry.isSample; }).length }; })()');
    check('首次打开自动载入 12 条示例', initial.entries === 12 && initial.sampleCount === 12 && initial.cards === 12, initial);
    check('初始概览显示 12 篇 / 12 天 / 7 次正面', initial.stats[0] === '12' && initial.stats[1] === '12' && initial.stats[2] === '7', initial.stats);
    check('示例提示条显示', initial.bannerVisible === true);
    check('日历与月度图表有数据', initial.chartSvg === true, initial.month);

    const overflowDesktop = await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1');
    check('桌面无横向溢出', overflowDesktop === true);

    // Primary screenshots use the seeded samples, before any QA mutations.
    await scrollTop();
    await shot('01-home.png');
    try {
      await shot('00-fullpage.png', { fullPage: true });
    } catch (error) {
      console.log('WARN full-page screenshot failed: ' + error.message);
    }

    // Write-section screenshot with a live analysis preview.
    await setValue('#contentInput', '今天虽然有点累，但完成了复习计划，心里特别踏实。');
    await selectMood('平静');
    await sleep(320);
    await scrollTo('#write', 90);
    const livePreview = await evaluate('(function () { var el = document.getElementById("liveSentiment"); return { text: el.innerText, className: el.className }; })()');
    check('实时情绪预览出现', livePreview.text.indexOf('实时判断') >= 0 && livePreview.text.indexOf('正面') >= 0, livePreview);
    await shot('02-write.png');
    await evaluate('window.__qaConfirm = window.confirm; window.confirm = function () { return false; }; true');
    await click('#clearFormBtn');
    await sleep(100);
    const cancelledClear = await evaluate('document.getElementById("contentInput").value');
    check('取消清空时保留未保存正文', cancelledClear.indexOf('完成了复习计划') >= 0, cancelledClear);
    await evaluate('window.confirm = window.__qaConfirm; delete window.__qaConfirm; true');
    await click('#clearFormBtn');
    await sleep(100);
    check('确认清空后移除未保存正文', await evaluate('document.getElementById("contentInput").value === ""'));

    await scrollTo('#calendar', 90);
    await shot('03-calendar-chart.png');

    await scrollTo('#entries', 90);
    await shot('04-entries.png');

    await scrollTop();
    await click('#openDataBtn');
    await sleep(200);
    const modalOpen = await evaluate('(function () { return { hidden: document.getElementById("dataModal").hidden, status: document.getElementById("storageStatus").textContent, bodyLocked: document.body.classList.contains("modal-open") }; })()');
    check('数据与隐私弹窗打开', modalOpen.hidden === false && modalOpen.bodyLocked === true && modalOpen.status.indexOf('mood-treehole-entries-v1') >= 0, modalOpen);
    await shot('05-data-modal.png');
    await evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true');
    await sleep(150);
    check('Escape 关闭弹窗', await evaluate('document.getElementById("dataModal").hidden === true'));

    // Mobile layout check and screenshot. Reload after changing metrics so the
    // viewport meta tag is re-evaluated with the mobile layout viewport.
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
      screenWidth: 390,
      screenHeight: 844
    });
    await reload();
    await waitForApp();
    await scrollTop();
    await sleep(200);
    const mobileInfo = await evaluate('(function () { var vw = 390; var offenders = Array.prototype.slice.call(document.querySelectorAll("body *")).map(function (el) { var r = el.getBoundingClientRect(); var name = el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/).join(".") : ""); return { selector: name, left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }; }).filter(function (item) { return item.right > vw + 1 || item.left < -1; }).sort(function (a, b) { return b.right - a.right; }).slice(0, 8); return { width: window.innerWidth, visualWidth: window.visualViewport ? window.visualViewport.width : null, scrollWidth: document.documentElement.scrollWidth, headerHeight: document.getElementById("siteHeader").getBoundingClientRect().height, offenders: offenders }; })()');
    check('移动端视口为 390 且无横向溢出', mobileInfo.width >= 380 && mobileInfo.width <= 400 && mobileInfo.scrollWidth <= mobileInfo.width + 1, mobileInfo);
    await shot('06-mobile.png');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1100,
      deviceScaleFactor: 1,
      mobile: false
    });
    await reload();
    await waitForApp();

    // Functional tests start from an empty state. Keep SEED_KEY, remove entries.
    await evaluate('localStorage.removeItem("mood-treehole-entries-v1"); true');
    await reload();
    await waitForApp();
    const emptyState = await evaluate('(function () { var s = MoodDiaryApp.getState(); return { entries: s.entries.length, cards: document.querySelectorAll(".entry-card").length, empty: Boolean(document.querySelector(".empty-state")), bannerHidden: document.getElementById("demoBanner").hidden }; })()');
    check('清空示例后的空状态正常', emptyState.entries === 0 && emptyState.cards === 0 && emptyState.empty === true && emptyState.bannerHidden === true, emptyState);

    const today = await evaluate('MoodDiaryApp.todayKey()');
    const yesterday = await evaluate('(function () { var d = new Date(); d.setDate(d.getDate() - 1); return MoodDiaryApp.toDateKey(d); })()');
    check('取到本地日期', /^\d{4}-\d{2}-\d{2}$/.test(today) && /^\d{4}-\d{2}-\d{2}$/.test(yesterday), { today, yesterday });

    // Validation: empty content.
    await click('#submitBtn');
    await sleep(120);
    const emptyError = await evaluate('(function () { var el = document.getElementById("saveError"); return { hidden: el.hidden, text: el.textContent }; })()');
    check('空内容被拦截', emptyError.hidden === false && emptyError.text.indexOf('先写下') >= 0, emptyError);

    // Validation: future date.
    await setValue('#dateInput', '2099-01-01', 'change');
    await setValue('#contentInput', '这是一条未来日期的测试内容。');
    await click('#submitBtn');
    await sleep(120);
    const futureError = await evaluate('(function () { var el = document.getElementById("saveError"); return { hidden: el.hidden, text: el.textContent, count: MoodDiaryApp.getState().entries.length }; })()');
    check('未来日期被拦截', futureError.hidden === false && futureError.text.indexOf('不能晚于今天') >= 0 && futureError.count === 0, futureError);

    // Storage failure must not be reported as a successful persistent save.
    await setValue('#dateInput', today, 'change');
    await setValue('#contentInput', '存储失败测试：这条内容只应暂存于内存。');
    await evaluate('window.__qaSetItem = Storage.prototype.setItem; Storage.prototype.setItem = function (key, value) { if (key === "mood-treehole-entries-v1") throw new DOMException("QA quota", "QuotaExceededError"); return window.__qaSetItem.call(this, key, value); }; true');
    await click('#submitBtn');
    await waitFor('MoodDiaryApp.getState().entries.length === 1');
    await sleep(150);
    const failedSave = await evaluate('(function () { return { count: MoodDiaryApp.getState().entries.length, stored: JSON.parse(localStorage.getItem("mood-treehole-entries-v1") || "[]").length, notice: document.getElementById("toast").textContent }; })()');
    check('本地写入失败时明确警告且不伪装成功', failedSave.count === 1 && failedSave.stored === 0 && failedSave.notice.indexOf('未能持久保存') >= 0, failedSave);
    await evaluate('Storage.prototype.setItem = window.__qaSetItem; delete window.__qaSetItem; localStorage.removeItem("mood-treehole-entries-v1"); true');
    await reload();
    await waitForApp();

    // Save a negative entry.
    await setValue('#dateInput', today, 'change');
    await setValue('#contentInput', '今天有点累，课程设计还没做完，心情有点低落。');
    await selectMood('低落');
    await click('#submitBtn');
    await waitFor('MoodDiaryApp.getState().entries.length === 1');
    await sleep(150);
    const firstSave = await evaluate('(function () { var s = MoodDiaryApp.getState(); var stored = JSON.parse(localStorage.getItem("mood-treehole-entries-v1") || "[]"); return { count: s.entries.length, storedCount: Array.isArray(stored) ? stored.length : -1, cardCount: document.querySelectorAll(".entry-card").length, sentiment: document.querySelector(".entry-card .sentiment-badge") ? document.querySelector(".entry-card .sentiment-badge").textContent : "", content: s.entries[0] && s.entries[0].content, date: s.entries[0] && s.entries[0].date, mood: s.entries[0] && s.entries[0].moodTag }; })()');
    check('正常内容保存成功并自动判断为负面', firstSave.count === 1 && firstSave.storedCount === 1 && firstSave.cardCount === 1 && firstSave.sentiment.indexOf('负面') >= 0, firstSave);
    check('保存时保留日期与心情标签', firstSave.date === today && firstSave.mood === '低落', firstSave);
    const yearLabel = await evaluate('document.querySelector(".entry-card .entry-month").textContent');
    check('日记卡片显示完整年份', yearLabel.indexOf(today.slice(0, 4) + '年') === 0, yearLabel);

    // Make the entry age past the 60-second threshold so the "已编辑" chip is meaningful.
    const originalCreatedAt = await evaluate('(function () { var stored = JSON.parse(localStorage.getItem("mood-treehole-entries-v1")); stored[0].createdAt = new Date(Date.now() - 120000).toISOString(); localStorage.setItem("mood-treehole-entries-v1", JSON.stringify(stored)); return stored[0].createdAt; })()');

    // Persistence across a reload.
    await reload();
    await waitForApp();
    const persisted = await evaluate('(function () { return { count: MoodDiaryApp.getState().entries.length, text: document.querySelector(".entry-content") ? document.querySelector(".entry-content").textContent : "" }; })()');
    check('刷新后本地数据仍在', persisted.count === 1 && persisted.text.indexOf('课程设计') >= 0, persisted);

    // Edit entry: negative -> positive, date -> yesterday, mood -> 平静.
    await click('.entry-card [data-action="edit"]');
    await sleep(200);
    const editForm = await evaluate('(function () { return { title: document.getElementById("formTitle").textContent, value: document.getElementById("contentInput").value, date: document.getElementById("dateInput").value, editing: MoodDiaryApp.getState().editingId }; })()');
    check('编辑时回填原文', editForm.title.indexOf('修改这一篇') >= 0 && editForm.value.indexOf('课程设计') >= 0 && editForm.date === today && Boolean(editForm.editing), editForm);
    await setValue('#contentInput', '今天虽然有点累，但完成了复习计划，心里特别踏实。');
    await setValue('#dateInput', yesterday, 'change');
    await selectMood('平静');
    await click('#submitBtn');
    await waitFor('MoodDiaryApp.getState().entries.length === 1 && MoodDiaryApp.getState().entries[0].date === ' + js(yesterday));
    await sleep(120);
    const edited = await evaluate('(function () { var s = MoodDiaryApp.getState(); var entry = s.entries[0]; var card = document.querySelector(".entry-card"); return { count: s.entries.length, content: entry.content, date: entry.date, mood: entry.moodTag, sentiment: card ? card.querySelector(".sentiment-badge").textContent : "", editedBadge: Boolean(card && card.querySelector(".edited-chip")), formTitle: document.getElementById("formTitle").textContent, storage: JSON.parse(localStorage.getItem("mood-treehole-entries-v1") || "[]")[0] }; })()');
    check('编辑后内容、日期与标签更新', edited.count === 1 && edited.content.indexOf('复习计划') >= 0 && edited.date === yesterday && edited.mood === '平静' && edited.sentiment.indexOf('正面') >= 0, edited);
    check('编辑后出现已编辑标记', edited.editedBadge === true, edited.editedBadge);
    check('编辑保留原创建时间并更新修改时间', edited.storage.createdAt === originalCreatedAt && Date.parse(edited.storage.updatedAt) > Date.parse(originalCreatedAt), { createdAt: edited.storage.createdAt, originalCreatedAt: originalCreatedAt, updatedAt: edited.storage.updatedAt });
    check('编辑保存后表单已重置', edited.formTitle.indexOf('今天') >= 0, edited.formTitle);

    // Add a second, negative entry for today.
    await setValue('#dateInput', today, 'change');
    await setValue('#contentInput', '今天效率很低，心情有点烦躁。');
    await selectMood('焦虑');
    await click('#submitBtn');
    await waitFor('MoodDiaryApp.getState().entries.length === 2');
    await sleep(150);
    const twoEntries = await evaluate('(function () { var s = MoodDiaryApp.getState(); return { count: s.entries.length, stored: JSON.parse(localStorage.getItem("mood-treehole-entries-v1") || "[]").length, days: document.getElementById("statDays").textContent, cards: document.querySelectorAll(".entry-card").length, negativeCards: Array.prototype.slice.call(document.querySelectorAll(".entry-card .sentiment-badge")).filter(function (el) { return el.textContent.indexOf("负面") >= 0; }).length, positiveCards: Array.prototype.slice.call(document.querySelectorAll(".entry-card .sentiment-badge")).filter(function (el) { return el.textContent.indexOf("正面") >= 0; }).length }; })()');
    check('新增第二篇后为 2 篇 / 2 天', twoEntries.count === 2 && twoEntries.stored === 2 && twoEntries.days === '2' && twoEntries.cards === 2, twoEntries);
    check('两篇分别判为正面与负面', twoEntries.positiveCards === 1 && twoEntries.negativeCards === 1, twoEntries);
    check('日历出现 2 个有记录的日期', await evaluate('document.querySelectorAll("#calendarGrid .cal-day.has-entry").length === 2'));
    check('图表出现 2 个日期柱', await evaluate('document.querySelectorAll("#chartWrap rect, #chartWrap circle").length === 2'));

    // Search filter.
    await setValue('#searchInput', '复习');
    await sleep(120);
    const searchResult = await evaluate('(function () { return { count: document.getElementById("entryCount").textContent, cards: document.querySelectorAll(".entry-card").length, text: document.getElementById("entriesList").innerText }; })()');
    check('搜索“复习”只命中 1 篇', searchResult.cards === 1 && searchResult.count.indexOf('1 篇匹配') >= 0 && searchResult.text.indexOf('复习计划') >= 0, searchResult);

    // Sentiment filter.
    await setValue('#searchInput', '');
    await setValue('#sentimentFilter', 'positive', 'change');
    await sleep(120);
    check('正面筛选命中 1 篇', await evaluate('document.querySelectorAll(".entry-card").length === 1 && document.getElementById("entryCount").textContent.indexOf("1 篇匹配") >= 0'));
    await setValue('#sentimentFilter', 'negative', 'change');
    await sleep(120);
    check('负面筛选命中 1 篇', await evaluate('document.querySelectorAll(".entry-card").length === 1 && document.getElementById("entryCount").textContent.indexOf("1 篇匹配") >= 0'));
    await click('#clearFiltersBtn');
    await sleep(120);
    check('清除筛选恢复 2 篇', await evaluate('document.querySelectorAll(".entry-card").length === 2 && document.querySelectorAll("#activeFilters .filter-chip").length === 0'));

    // Calendar/date filter.
    await scrollTo('#calendar', 90);
    await click('.cal-day[data-date="' + today + '"]');
    await sleep(200);
    const dateFiltered = await evaluate('(function () { return { count: document.querySelectorAll(".entry-card").length, active: document.getElementById("activeFilters").innerText, selected: Boolean(document.querySelector("#calendarGrid .cal-day.is-selected")), filters: MoodDiaryApp.getState().filters }; })()');
    check('点击日历日期可筛选当天记录', dateFiltered.count === 1 && dateFiltered.active.indexOf('日期') >= 0 && dateFiltered.selected === true, dateFiltered);
    await click('#clearFiltersBtn');
    await sleep(120);

    // Month navigation.
    const monthLabelBefore = await evaluate('document.getElementById("monthLabel").textContent');
    await click('#prevMonthBtn');
    await sleep(120);
    const monthLabelPrev = await evaluate('document.getElementById("monthLabel").textContent');
    await click('#nextMonthBtn');
    await sleep(120);
    const monthLabelBack = await evaluate('document.getElementById("monthLabel").textContent');
    check('月份切换可前后翻动并回到当前月', monthLabelPrev !== monthLabelBefore && monthLabelBack === monthLabelBefore, { monthLabelBefore, monthLabelPrev, monthLabelBack });

    // Delete one entry.
    await scrollTo('#entries', 90);
    const deleted = await evaluate('(function () { var cards = Array.prototype.slice.call(document.querySelectorAll(".entry-card")); var card = cards.filter(function (item) { return item.innerText.indexOf("今天效率很低") >= 0; })[0]; if (!card) return { found: false }; card.querySelector("[data-action=delete]").click(); return { found: true }; })()');
    must(deleted.found, 'Delete target card not found');
    await waitFor('MoodDiaryApp.getState().entries.length === 1');
    await sleep(150);
    const afterDelete = await evaluate('(function () { var s = MoodDiaryApp.getState(); return { count: s.entries.length, stored: JSON.parse(localStorage.getItem("mood-treehole-entries-v1") || "[]").length, cards: document.querySelectorAll(".entry-card").length }; })()');
    check('删除记录后本地数据同步减少', afterDelete.count === 1 && afterDelete.stored === 1 && afterDelete.cards === 1, afterDelete);

    // Data modal, export, import.
    await scrollTop();
    await click('#openDataBtn');
    await sleep(200);
    const modalAfterDelete = await evaluate('document.getElementById("storageStatus").textContent');
    check('数据弹窗显示当前存储条数', modalAfterDelete.indexOf('共 1 篇日记') >= 0, modalAfterDelete);
    await evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true');
    await sleep(100);

    await cdp.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: DOWNLOAD_DIR
    });
    await click('#openDataBtn');
    await sleep(200);
    await click('#exportDataBtn');
    let exportedFile = null;
    const downloadDeadline = Date.now() + 8000;
    while (Date.now() < downloadDeadline) {
      const files = await fs.readdir(DOWNLOAD_DIR).catch(function () { return []; });
      const jsonFile = files.filter(function (name) { return name.endsWith('.json'); })[0];
      if (jsonFile) {
        exportedFile = path.join(DOWNLOAD_DIR, jsonFile);
        if ((await fs.stat(exportedFile)).size > 0) break;
      }
      await sleep(150);
    }
    if (exportedFile) {
      const exported = JSON.parse(await fs.readFile(exportedFile, 'utf8'));
      check('导出备份 JSON 成功且包含 1 篇日记', Array.isArray(exported.entries) && exported.entries.length === 1 && exported.app === '情绪树洞日记', { file: path.basename(exportedFile), entries: exported.entries && exported.entries.length });
    } else {
      check('导出备份 JSON 成功且包含 1 篇日记', false, 'download file not found');
    }

    const importPayload = {
      app: '情绪树洞日记',
      version: 1,
      exportedAt: new Date().toISOString(),
      entries: [{
        id: 'import-check-1',
        date: today,
        content: '导入测试：今天心情不错。',
        moodTag: '开心',
        isSample: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }, {
        id: 'invalid-import-check',
        date: 'invalid-date',
        content: '这条记录应被校验跳过。'
      }]
    };
    const importFile = path.join(QA, 'import-check.json');
    await fs.writeFile(importFile, JSON.stringify(importPayload, null, 2), 'utf8');
    const documentNode = await cdp.send('DOM.getDocument', { depth: -1 });
    const importNode = await cdp.send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: '#importDataInput' });
    await cdp.send('DOM.setFileInputFiles', { nodeId: importNode.nodeId, files: [importFile] });
    await waitFor('MoodDiaryApp.getState().entries.length === 1 && MoodDiaryApp.getState().entries[0].content.indexOf("导入测试") >= 0', 8000, 'import');
    await sleep(200);
    const imported = await evaluate('(function () { var s = MoodDiaryApp.getState(); return { count: s.entries.length, content: s.entries[0].content, stored: JSON.parse(localStorage.getItem("mood-treehole-entries-v1") || "[]").length, modalHidden: document.getElementById("dataModal").hidden }; })()');
    check('导入备份替换当前记录', imported.count === 1 && imported.stored === 1 && imported.content.indexOf('导入测试') >= 0 && imported.modalHidden === true, imported);
    const importNotice = await evaluate('document.getElementById("toast").textContent');
    check('部分无效导入明确报告跳过篇数', importNotice.indexOf('跳过 1 篇无效或重复记录') >= 0, importNotice);

    const emptyImportFile = path.join(QA, 'import-empty.json');
    await fs.writeFile(emptyImportFile, JSON.stringify({ app: '情绪树洞日记', version: 1, entries: [] }), 'utf8');
    const emptyDocumentNode = await cdp.send('DOM.getDocument', { depth: -1 });
    const emptyImportNode = await cdp.send('DOM.querySelector', { nodeId: emptyDocumentNode.root.nodeId, selector: '#importDataInput' });
    await cdp.send('DOM.setFileInputFiles', { nodeId: emptyImportNode.nodeId, files: [emptyImportFile] });
    await waitFor('MoodDiaryApp.getState().entries.length === 0', 8000, 'empty import');
    await sleep(200);
    const emptyImported = await evaluate('(function () { return { count: MoodDiaryApp.getState().entries.length, stored: localStorage.getItem("mood-treehole-entries-v1"), notice: document.getElementById("toast").textContent }; })()');
    check('合法空备份可恢复并明确提示清空', emptyImported.count === 0 && emptyImported.stored === '[]' && emptyImported.notice.indexOf('已导入 0 篇日记') >= 0 && emptyImported.notice.indexOf('当前记录已清空') >= 0, emptyImported);

    // Reload samples so the clear-all check still exercises a non-empty data set.
    await click('.empty-state [data-action="load-sample"]');
    await waitFor('document.querySelectorAll(".entry-card").length === 12');

    // Clear everything.
    await click('#openDataBtn');
    await sleep(200);
    await click('#clearAllBtn');
    await waitFor('MoodDiaryApp.getState().entries.length === 0');
    await sleep(200);
    const afterClearAll = await evaluate('(function () { return { count: MoodDiaryApp.getState().entries.length, empty: Boolean(document.querySelector(".empty-state")), stored: localStorage.getItem("mood-treehole-entries-v1"), modalHidden: document.getElementById("dataModal").hidden }; })()');
    check('清空全部记录进入空状态', afterClearAll.count === 0 && afterClearAll.empty === true && afterClearAll.stored === '[]' && afterClearAll.modalHidden === true, afterClearAll);

    // Restore samples from the empty state.
    await click('.empty-state [data-action="load-sample"]');
    await waitFor('MoodDiaryApp.getState().entries.length === 12');
    await sleep(250);
    const restored = await evaluate('(function () { var s = MoodDiaryApp.getState(); return { count: s.entries.length, samples: s.entries.filter(function (entry) { return entry.isSample; }).length, bannerVisible: !document.getElementById("demoBanner").hidden }; })()');
    check('空状态可重新载入 12 条示例', restored.count === 12 && restored.samples === 12 && restored.bannerVisible === true, restored);
    await click('#clearSampleBtn');
    await waitFor('MoodDiaryApp.getState().entries.length === 0');
    await sleep(200);
    const afterClearSamples = await evaluate('(function () { var s = MoodDiaryApp.getState(); return { count: s.entries.length, empty: Boolean(document.querySelector(".empty-state")), bannerHidden: document.getElementById("demoBanner").hidden }; })()');
    check('示例清空按钮可删除示例并进入空状态', afterClearSamples.count === 0 && afterClearSamples.empty === true && afterClearSamples.bannerHidden === true, afterClearSamples);
    check('测试期间所有确认弹窗均被接受', dialogs.length >= 4, dialogs.length);
    check('页面未产生运行时异常', pageExceptions.length === 0, pageExceptions);
    check('浏览器控制台无 error 输出', consoleErrors.length === 0, consoleErrors);
    check('页面没有访问网络（仅本地 file:// 资源）', requests.every(function (url) { return String(url).startsWith('file:') || String(url).startsWith('data:'); }), requests);
    check('页面没有资源加载失败', failedRequests.length === 0, failedRequests);
  } finally {
    cdp.close();
    await fetch('http://127.0.0.1:' + PORT + '/json/close/' + target.id).catch(function () {});
  }

  const failed = checks.filter(function (item) { return !item.pass; });
  await fs.mkdir(QA, { recursive: true });
  await fs.writeFile(path.join(QA, 'browser-report.json'), JSON.stringify({
    checkedAt: new Date().toISOString(),
    page: PAGE_URL,
    total: checks.length,
    failed: failed.length,
    checks,
    consoleErrors,
    pageExceptions,
    failedRequests,
    requests,
    dialogs
  }, null, 2), 'utf8');
  console.log('\nSUMMARY ' + (checks.length - failed.length) + '/' + checks.length + ' passed; failed=' + failed.length);
  if (failed.length) {
    console.log('FAILED:', failed.map(function (item) { return item.name; }).join('; '));
    process.exitCode = 1;
  }
}

main().catch(function (error) {
  console.error('FATAL', error && error.stack || error);
  process.exitCode = 1;
});
