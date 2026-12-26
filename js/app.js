(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./sentiment.js'), require('./sample-data.js'));
  } else {
    root.MoodDiaryApp = factory(root.MoodSentiment, root.MoodSampleData);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Sentiment, SampleData) {
  'use strict';

  if (!Sentiment || !SampleData) {
    throw new Error('情绪树洞：缺少情绪引擎或示例数据脚本。');
  }

  const STORAGE_KEY = 'mood-treehole-entries-v1';
  const SEED_KEY = 'mood-treehole-seeded-v1';
  const DEMO_BANNER_KEY = 'mood-treehole-demo-banner-dismissed-v1';
  const MAX_CONTENT = 2000;
  const NEUTRAL_BAND = 0.4;
  const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const SENTIMENT_META = {
    positive: { label: '正面', emoji: '☀️', className: 'positive', sign: '+' },
    neutral: { label: '中性', emoji: '🍃', className: 'neutral', sign: '·' },
    negative: { label: '负面', emoji: '🌧️', className: 'negative', sign: '−' }
  };
  const MOOD_TAGS = SampleData.MOOD_TAGS;

  const state = {
    entries: [],
    calendarYear: new Date().getFullYear(),
    calendarMonth: new Date().getMonth(),
    filters: { search: '', sentiment: 'all', date: null },
    editingId: null,
    selectedMoodTag: null,
    bannerDismissed: false,
    liveTimer: null
  };

  let els = {};
  let storageAvailable = true;
  let toastTimer = null;
  let lastFocusedElement = null;

  /* ------------------------------------------------------------------ *
   * 纯逻辑工具：日期、校验、排序、筛选、统计
   * ------------------------------------------------------------------ */

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function round2(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
  }

  function toDateKey(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function todayKey() {
    return toDateKey(new Date());
  }

  function parseDateKey(key) {
    if (typeof key !== 'string') return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  }

  function isValidDateKey(key) {
    return Boolean(parseDateKey(key));
  }

  function formatMonthLabel(year, month) {
    return year + '年' + (month + 1) + '月';
  }

  function formatChineseDate(key, withYear) {
    const date = parseDateKey(key);
    if (!date) return '';
    const base = date.getMonth() + 1 + '月' + date.getDate() + '日';
    return withYear ? date.getFullYear() + '年' + base : base;
  }

  function formatLongDate(key) {
    const date = parseDateKey(key);
    if (!date) return '';
    return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日 · ' + WEEKDAYS[date.getDay()];
  }

  function formatDateTime(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function formatSigned(value, digits) {
    const number = Number(value) || 0;
    const fixed = number.toFixed(digits == null ? 2 : digits);
    return number > 0 ? '+' + fixed : fixed.replace('-', '−');
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      switch (character) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        default: return '&#39;';
      }
    });
  }

  function uniqueEntryId() {
    return 'entry-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function normalizeMoodTag(value) {
    if (typeof value !== 'string') return null;
    const found = MOOD_TAGS.find(function (tag) { return tag.label === value; });
    return found ? found.label : null;
  }

  function toIsoOrFallback(value, fallback) {
    if (typeof value === 'string') {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
    }
    return fallback;
  }

  function normalizeEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const content = typeof raw.content === 'string' ? raw.content.trim() : '';
    if (!content) return null;
    if (!isValidDateKey(raw.date)) return null;

    const fallbackNow = new Date().toISOString();
    const createdAt = toIsoOrFallback(raw.createdAt, fallbackNow);
    const updatedAt = toIsoOrFallback(raw.updatedAt, createdAt);
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : uniqueEntryId();

    return {
      id: id,
      date: raw.date,
      content: content.slice(0, MAX_CONTENT),
      moodTag: normalizeMoodTag(raw.moodTag),
      isSample: raw.isSample === true,
      createdAt: createdAt,
      updatedAt: updatedAt
    };
  }

  function normalizeEntries(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const output = [];
    list.forEach(function (item) {
      const entry = normalizeEntry(item);
      if (!entry) return;
      if (seen.has(entry.id)) entry.id = uniqueEntryId();
      seen.add(entry.id);
      output.push(entry);
    });
    return output;
  }

  function sortEntries(entries) {
    return entries.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }

  function cleanFilters(filters) {
    const source = filters || {};
    return {
      search: typeof source.search === 'string' ? source.search.trim() : '',
      sentiment: ['all', 'positive', 'neutral', 'negative'].indexOf(source.sentiment) !== -1 ? source.sentiment : 'all',
      date: isValidDateKey(source.date) ? source.date : null
    };
  }

  function filterEntries(entries, filters) {
    const clean = cleanFilters(filters);
    const query = clean.search.toLowerCase();
    return sortEntries(entries.filter(function (entry) {
      if (clean.date && entry.date !== clean.date) return false;
      const analysis = Sentiment.analyze(entry.content);
      if (clean.sentiment !== 'all' && analysis.sentiment !== clean.sentiment) return false;
      if (!query) return true;
      const haystack = [
        entry.content,
        entry.moodTag || '',
        analysis.label,
        analysis.keywords.join(' ')
      ].join(' ').toLowerCase();
      return haystack.indexOf(query) !== -1;
    }));
  }

  function classifyDailyScore(score) {
    if (score >= NEUTRAL_BAND) return 'positive';
    if (score <= -NEUTRAL_BAND) return 'negative';
    return 'neutral';
  }

  function buildDayMap(entries) {
    const map = new Map();
    entries.forEach(function (entry) {
      const analysis = Sentiment.analyze(entry.content);
      let day = map.get(entry.date);
      if (!day) {
        day = {
          date: entry.date,
          count: 0,
          scoreSum: 0,
          normalizedSum: 0,
          moodTags: [],
          items: []
        };
        map.set(entry.date, day);
      }
      day.count += 1;
      day.scoreSum += analysis.score;
      day.normalizedSum += analysis.normalized;
      if (entry.moodTag) day.moodTags.push(entry.moodTag);
      day.items.push({ entry: entry, analysis: analysis });
    });
    map.forEach(function (day) {
      day.averageScore = round2(day.scoreSum / day.count);
      day.averageNormalized = round2(day.normalizedSum / day.count);
      day.sentiment = classifyDailyScore(day.averageScore);
      day.label = SENTIMENT_META[day.sentiment].label;
    });
    return map;
  }

  function getMonthPrefix(year, month) {
    return year + '-' + pad2(month + 1) + '-';
  }

  function getMonthEntries(entries, year, month) {
    const prefix = getMonthPrefix(year, month);
    return entries.filter(function (entry) { return entry.date.indexOf(prefix) === 0; });
  }

  function buildCalendarCells(year, month, dayMap, selectedDate) {
    const first = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const startOffset = (first.getDay() + 6) % 7;
    const today = todayKey();
    const cells = [];

    for (let index = 0; index < startOffset; index += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = toDateKey(new Date(year, month, day));
      const info = dayMap.get(date) || null;
      cells.push({
        day: day,
        date: date,
        info: info,
        isToday: date === today,
        isFuture: date > today,
        isSelected: Boolean(selectedDate && selectedDate === date)
      });
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }

  function getStats(entries) {
    const uniqueDays = new Set(entries.map(function (entry) { return entry.date; }));
    let positive = 0;
    entries.forEach(function (entry) {
      if (Sentiment.analyze(entry.content).sentiment === 'positive') positive += 1;
    });
    return {
      total: entries.length,
      days: uniqueDays.size,
      positive: positive
    };
  }

  function alignCalendarToLatest(entries) {
    const sorted = sortEntries(entries);
    if (sorted.length) {
      const latest = parseDateKey(sorted[0].date);
      if (latest) {
        state.calendarYear = latest.getFullYear();
        state.calendarMonth = latest.getMonth();
        return;
      }
    }
    const now = new Date();
    state.calendarYear = now.getFullYear();
    state.calendarMonth = now.getMonth();
  }

  /* ------------------------------------------------------------------ *
   * 存储与初始化
   * ------------------------------------------------------------------ */

  function probeStorage() {
    try {
      const key = '__mood_treehole_probe__';
      window.localStorage.setItem(key, '1');
      window.localStorage.removeItem(key);
      return true;
    } catch (error) {
      return false;
    }
  }

  function readFlag(key) {
    try {
      return window.localStorage.getItem(key) === '1';
    } catch (error) {
      return false;
    }
  }

  function writeFlag(key, value) {
    if (!storageAvailable) return;
    try {
      if (value) window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
    } catch (error) {
      // 存储不可用时在界面上统一提示，不阻断阅读。
    }
  }

  function readEntriesFromStorage() {
    if (!storageAvailable) return { exists: false, entries: [], error: false };
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw === null) return { exists: false, entries: [], error: false };
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.entries) ? parsed.entries : null);
      if (!list) throw new Error('日记存储格式不正确');
      return { exists: true, entries: normalizeEntries(list), error: false };
    } catch (error) {
      return { exists: true, entries: [], error: true };
    }
  }

  function persistEntries() {
    if (!storageAvailable) return false;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.entries));
      return true;
    } catch (error) {
      storageAvailable = false;
      updateStorageStatus();
      return false;
    }
  }

  function showPersistenceResult(persisted, successMessage) {
    if (persisted) {
      showToast(successMessage);
      return;
    }
    showToast(successMessage + '；但未能持久保存，刷新后更改会丢失，请立即导出备份。', {
      error: true,
      duration: 6500
    });
  }

  function createSampleEntries() {
    return normalizeEntries(SampleData.createSampleEntries(new Date()));
  }

  function init() {
    cacheElements();
    storageAvailable = probeStorage();
    state.bannerDismissed = readFlag(DEMO_BANNER_KEY);

    const loaded = readEntriesFromStorage();
    if (loaded.exists) {
      state.entries = loaded.entries;
      if (loaded.error) showToast('读取本地日记失败，已从空白状态开始。请检查浏览器存储权限。', { error: true });
    } else if (!readFlag(SEED_KEY)) {
      state.entries = createSampleEntries();
      writeFlag(SEED_KEY, '1');
      persistEntries();
    }

    if (els.dateInput) els.dateInput.max = todayKey();
    alignCalendarToLatest(state.entries);
    bindEvents();
    resetForm();
    renderAll();
  }

  /* ------------------------------------------------------------------ *
   * DOM 缓存与事件
   * ------------------------------------------------------------------ */

  function cacheElements() {
    els = {
      form: document.getElementById('entryForm'),
      formTitle: document.getElementById('formTitle'),
      formSubtitle: document.getElementById('formSubtitle'),
      formDateBadge: document.getElementById('formDateBadge'),
      dateInput: document.getElementById('dateInput'),
      moodOptions: document.getElementById('moodOptions'),
      contentInput: document.getElementById('contentInput'),
      liveSentiment: document.getElementById('liveSentiment'),
      charCount: document.getElementById('charCount'),
      clearFormBtn: document.getElementById('clearFormBtn'),
      cancelEditBtn: document.getElementById('cancelEditBtn'),
      submitBtn: document.getElementById('submitBtn'),
      submitLabel: document.getElementById('submitLabel'),
      saveError: document.getElementById('saveError'),
      demoBanner: document.getElementById('demoBanner'),
      clearSampleBtn: document.getElementById('clearSampleBtn'),
      dismissBannerBtn: document.getElementById('dismissBannerBtn'),
      statEntries: document.getElementById('statEntries'),
      statDays: document.getElementById('statDays'),
      statPositive: document.getElementById('statPositive'),
      monthLabel: document.getElementById('monthLabel'),
      prevMonthBtn: document.getElementById('prevMonthBtn'),
      nextMonthBtn: document.getElementById('nextMonthBtn'),
      todayMonthBtn: document.getElementById('todayMonthBtn'),
      calendarGrid: document.getElementById('calendarGrid'),
      calendarFootnote: document.getElementById('calendarFootnote'),
      chartWrap: document.getElementById('chartWrap'),
      chartSummary: document.getElementById('chartSummary'),
      entriesList: document.getElementById('entriesList'),
      entryCount: document.getElementById('entryCount'),
      searchInput: document.getElementById('searchInput'),
      sentimentFilter: document.getElementById('sentimentFilter'),
      clearFiltersBtn: document.getElementById('clearFiltersBtn'),
      activeFilters: document.getElementById('activeFilters'),
      jumpWriteBtn: document.getElementById('jumpWriteBtn'),
      openDataBtn: document.getElementById('openDataBtn'),
      privacyDetailBtn: document.getElementById('privacyDetailBtn'),
      dataModal: document.getElementById('dataModal'),
      modalPanel: document.getElementById('modalPanel'),
      closeDataBtn: document.getElementById('closeDataBtn'),
      exportDataBtn: document.getElementById('exportDataBtn'),
      importDataInput: document.getElementById('importDataInput'),
      reloadSampleBtn: document.getElementById('reloadSampleBtn'),
      clearAllBtn: document.getElementById('clearAllBtn'),
      storageStatus: document.getElementById('storageStatus'),
      toast: document.getElementById('toast')
    };
  }

  function bindEvents() {
    els.form.addEventListener('submit', handleSave);
    els.dateInput.addEventListener('change', updateFormDateBadge);
    els.contentInput.addEventListener('input', handleContentInput);
    els.moodOptions.addEventListener('click', handleMoodClick);
    els.clearFormBtn.addEventListener('click', function () {
      const hasUnsavedContent = Boolean(els.contentInput.value.trim() || state.selectedMoodTag);
      if (hasUnsavedContent && !window.confirm('清空当前未保存的内容吗？此操作无法撤销。')) return;
      resetForm();
      els.contentInput.focus();
    });
    els.cancelEditBtn.addEventListener('click', function () {
      resetForm();
      showToast('已取消修改');
    });

    els.searchInput.addEventListener('input', function () {
      state.filters.search = els.searchInput.value;
      renderEntries();
      renderCalendar();
    });
    els.sentimentFilter.addEventListener('change', function () {
      state.filters.sentiment = els.sentimentFilter.value;
      renderEntries();
    });
    els.clearFiltersBtn.addEventListener('click', clearFilters);
    els.activeFilters.addEventListener('click', handleActiveFilterClick);
    els.entriesList.addEventListener('click', handleEntriesClick);
    els.jumpWriteBtn.addEventListener('click', function () {
      scrollToWriteAndFocus();
    });

    els.prevMonthBtn.addEventListener('click', function () {
      shiftMonth(-1);
    });
    els.nextMonthBtn.addEventListener('click', function () {
      shiftMonth(1);
    });
    els.todayMonthBtn.addEventListener('click', function () {
      const now = new Date();
      state.calendarYear = now.getFullYear();
      state.calendarMonth = now.getMonth();
      renderCalendar();
      renderChart();
    });
    els.calendarGrid.addEventListener('click', handleCalendarClick);

    els.clearSampleBtn.addEventListener('click', clearSampleEntries);
    els.dismissBannerBtn.addEventListener('click', function () {
      state.bannerDismissed = true;
      writeFlag(DEMO_BANNER_KEY, '1');
      renderDemoBanner();
    });

    els.openDataBtn.addEventListener('click', openDataModal);
    els.privacyDetailBtn.addEventListener('click', openDataModal);
    els.closeDataBtn.addEventListener('click', closeDataModal);
    els.dataModal.addEventListener('click', function (event) {
      if (event.target.closest('[data-close-modal]')) closeDataModal();
    });
    els.exportDataBtn.addEventListener('click', exportBackup);
    els.importDataInput.addEventListener('change', handleImportFile);
    els.reloadSampleBtn.addEventListener('click', function () {
      loadSampleEntries({ fromModal: true });
    });
    els.clearAllBtn.addEventListener('click', clearAllEntries);

    document.addEventListener('keydown', handleGlobalKeydown);
  }

  /* ------------------------------------------------------------------ *
   * 页面渲染
   * ------------------------------------------------------------------ */

  function renderAll() {
    renderHeroStats();
    renderDemoBanner();
    renderMoodOptions();
    renderCalendar();
    renderChart();
    renderEntries();
  }

  function renderHeroStats() {
    const stats = getStats(state.entries);
    if (els.statEntries) els.statEntries.textContent = String(stats.total);
    if (els.statDays) els.statDays.textContent = String(stats.days);
    if (els.statPositive) els.statPositive.textContent = String(stats.positive);
  }

  function renderDemoBanner() {
    const sampleCount = state.entries.filter(function (entry) { return entry.isSample; }).length;
    const shouldShow = sampleCount > 0 && !state.bannerDismissed;
    els.demoBanner.hidden = !shouldShow;
    if (shouldShow) {
      const text = els.demoBanner.querySelector('[data-sample-count]');
      if (text) text.textContent = String(sampleCount);
    }
  }

  function renderMoodOptions() {
    els.moodOptions.innerHTML = MOOD_TAGS.map(function (tag) {
      const selected = state.selectedMoodTag === tag.label;
      return '<button type="button" class="mood-chip' + (selected ? ' is-selected' : '') + '" data-mood="' +
        escapeHtml(tag.label) + '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
        '<span class="mood-emoji" aria-hidden="true">' + tag.emoji + '</span>' +
        '<span>' + escapeHtml(tag.label) + '</span>' +
        '</button>';
    }).join('');
  }

  function renderCalendar() {
    const monthEntries = getMonthEntries(state.entries, state.calendarYear, state.calendarMonth);
    const dayMap = buildDayMap(monthEntries);
    const cells = buildCalendarCells(state.calendarYear, state.calendarMonth, dayMap, state.filters.date);

    els.monthLabel.textContent = formatMonthLabel(state.calendarYear, state.calendarMonth);
    els.calendarGrid.innerHTML = cells.map(function (cell) {
      if (!cell) return '<div class="cal-day is-blank" aria-hidden="true"></div>';
      const info = cell.info;
      const classes = ['cal-day'];
      if (info) classes.push('has-entry', info.sentiment);
      if (cell.isToday) classes.push('is-today');
      if (cell.isFuture) classes.push('is-future');
      if (cell.isSelected) classes.push('is-selected');

      let label = (state.calendarMonth + 1) + '月' + cell.day + '日，';
      if (info) {
        label += info.count + ' 篇日记，平均情绪' + info.label + '。点击查看当日回响。';
      } else if (cell.isFuture) {
        label += '未来日期，暂无记录。';
      } else {
        label += '暂无记录。点击补写这一天。';
      }

      return '<button type="button" class="' + classes.join(' ') + '" data-date="' + escapeHtml(cell.date) + '"' +
        (cell.isFuture ? ' disabled' : '') + ' aria-label="' + escapeHtml(label) + '">' +
        '<span class="cal-day-num">' + cell.day + '</span>' +
        (info
          ? '<span class="cal-day-meta"><span class="cal-dot ' + info.sentiment + '"></span><span>' + info.count + ' 篇</span></span>'
          : '<span class="cal-day-meta cal-day-empty" aria-hidden="true">·</span>') +
        '</button>';
    }).join('');

    const recordedDays = dayMap.size;
    els.calendarFootnote.textContent = monthEntries.length
      ? '本月已记录 ' + monthEntries.length + ' 篇日记，分布在 ' + recordedDays + ' 天里。'
      : '这个月还空着，点一个日期，写下第一篇吧。';
  }

  function renderChart() {
    const monthEntries = getMonthEntries(state.entries, state.calendarYear, state.calendarMonth);
    const dayMap = buildDayMap(monthEntries);
    const daysInMonth = new Date(state.calendarYear, state.calendarMonth + 1, 0).getDate();

    if (!monthEntries.length) {
      els.chartSummary.textContent = '尚无记录';
      els.chartWrap.innerHTML = '<div class="chart-empty"><span class="chart-empty-mark" aria-hidden="true">∿</span>' +
        '<p>这个月还没有日记。<br>写下第一篇后，这里会长出你的情绪温度。</p></div>';
      return;
    }

    const averages = monthEntries.map(function (entry) {
      return Sentiment.analyze(entry.content).normalized;
    });
    const monthAverage = averages.reduce(function (sum, value) { return sum + value; }, 0) / averages.length;
    els.chartSummary.textContent = dayMap.size + ' 天有记录 · 均值 ' + formatSigned(monthAverage);

    const width = 600;
    const height = 248;
    const pad = { top: 20, right: 14, bottom: 34, left: 40 };
    const plotWidth = width - pad.left - pad.right;
    const plotHeight = height - pad.top - pad.bottom;
    const centerY = pad.top + plotHeight / 2;
    const slot = plotWidth / daysInMonth;
    const barWidth = Math.max(4, Math.min(15, slot * 0.56));
    const scaleY = function (value) {
      return centerY - Math.max(-1, Math.min(1, value)) * (plotHeight / 2);
    };

    const labelDays = [1, 5, 10, 15, 20, 25, daysInMonth]
      .filter(function (day, index, list) { return list.indexOf(day) === index && day <= daysInMonth; });

    const svgParts = [];
    svgParts.push('<svg class="mood-chart" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' +
      escapeHtml(formatMonthLabel(state.calendarYear, state.calendarMonth) + '每日情绪平均分柱状图') + '">');

    [1, 0, -1].forEach(function (value) {
      const y = scaleY(value);
      svgParts.push('<line class="' + (value === 0 ? 'chart-zero-line' : 'chart-grid-line') + '" x1="' + pad.left +
        '" x2="' + (width - pad.right) + '" y1="' + y + '" y2="' + y + '"></line>');
      svgParts.push('<text class="chart-axis-text" x="' + (pad.left - 9) + '" y="' + (y + 3.5) +
        '" text-anchor="end">' + (value > 0 ? '+1' : value < 0 ? '−1' : '0') + '</text>');
    });

    for (let day = 1; day <= daysInMonth; day += 1) {
      const dateKey = toDateKey(new Date(state.calendarYear, state.calendarMonth, day));
      const info = dayMap.get(dateKey);
      if (!info) continue;
      const value = Math.max(-1, Math.min(1, info.averageNormalized));
      const centerX = pad.left + (day - 0.5) * slot;
      const tooltip = formatChineseDate(dateKey) + '：平均情绪 ' + formatSigned(value) + '，' + info.count + ' 篇日记';

      if (Math.abs(value) < 0.02) {
        svgParts.push('<circle class="bar-neutral" cx="' + centerX + '" cy="' + centerY + '" r="3.2">' +
          '<title>' + escapeHtml(tooltip) + '</title></circle>');
      } else {
        const y = scaleY(value);
        const top = Math.min(y, centerY);
        const barHeight = Math.max(2, Math.abs(centerY - y));
        svgParts.push('<rect class="' + (value > 0 ? 'bar-pos' : 'bar-neg') + '" x="' + (centerX - barWidth / 2) +
          '" y="' + top.toFixed(2) + '" width="' + barWidth.toFixed(2) + '" height="' + barHeight.toFixed(2) +
          '" rx="' + Math.min(4, barWidth / 2) + '"><title>' + escapeHtml(tooltip) + '</title></rect>');
      }
    }

    labelDays.forEach(function (day) {
      const x = pad.left + (day - 0.5) * slot;
      svgParts.push('<text class="chart-axis-text" x="' + x.toFixed(2) + '" y="' + (height - 12) +
        '" text-anchor="middle">' + day + '日</text>');
    });

    svgParts.push('</svg>');
    els.chartWrap.innerHTML = svgParts.join('');
  }

  function getBestHits(analysis, limit) {
    const best = new Map();
    (analysis.hits || []).forEach(function (hit) {
      const previous = best.get(hit.word);
      if (!previous || Math.abs(hit.contribution) > Math.abs(previous.contribution)) best.set(hit.word, hit);
    });
    return Array.from(best.values())
      .sort(function (a, b) { return Math.abs(b.contribution) - Math.abs(a.contribution); })
      .slice(0, limit == null ? 4 : limit);
  }

  function renderKeywordChips(analysis, limit, emptyText) {
    const hits = getBestHits(analysis, limit);
    if (!hits.length) {
      return '<span class="kw-none">' + escapeHtml(emptyText || '暂未识别到明显情绪词') + '</span>';
    }
    return hits.map(function (hit) {
      const className = hit.contribution > 0 ? 'kw-pos' : hit.contribution < 0 ? 'kw-neg' : 'kw-neutral';
      const title = '贡献 ' + formatSigned(hit.contribution) + (hit.negated ? '，前有否定词，方向已翻转' : '');
      return '<span class="kw-chip ' + className + '" title="' + escapeHtml(title) + '">' +
        '<span aria-hidden="true">' + (hit.contribution > 0 ? '↑' : hit.contribution < 0 ? '↓' : '·') + '</span>' +
        escapeHtml(hit.word) +
        (hit.negated ? '<em>否定</em>' : '') +
        '</span>';
    }).join('');
  }

  function renderLivePreview() {
    const text = els.contentInput.value.trim();
    if (!text) {
      els.liveSentiment.innerHTML = '<span class="live-empty">写几句，情绪小助手会在这里出现</span>';
      els.liveSentiment.className = 'live-sentiment';
      return;
    }
    const analysis = Sentiment.analyze(text);
    const meta = SENTIMENT_META[analysis.sentiment];
    els.liveSentiment.className = 'live-sentiment is-' + meta.className;
    els.liveSentiment.innerHTML = '<span class="live-label">实时判断</span>' +
      '<span class="sentiment-badge ' + meta.className + '">' + meta.label + '</span>' +
      renderKeywordChips(analysis, 3, '还没识别到明显情绪词');
  }

  function handleContentInput() {
    updateCharCount();
    clearTimeout(state.liveTimer);
    state.liveTimer = setTimeout(renderLivePreview, 160);
  }

  function updateCharCount() {
    els.charCount.textContent = els.contentInput.value.length + ' / ' + MAX_CONTENT;
    els.charCount.classList.toggle('is-near-limit', els.contentInput.value.length > MAX_CONTENT - 160);
  }

  function updateFormDateBadge() {
    const value = els.dateInput.value;
    const today = todayKey();
    let label = '补记';
    if (value === today) label = '今天';
    else if (value > today) label = '未来';
    els.formDateBadge.textContent = label;
    els.formDateBadge.classList.toggle('is-today', value === today);
  }

  function renderActiveFilters() {
    const filters = state.filters;
    const chips = [];
    if (filters.date) chips.push({ key: 'date', label: '日期：' + formatChineseDate(filters.date) });
    if (filters.sentiment !== 'all') chips.push({ key: 'sentiment', label: '情绪：' + SENTIMENT_META[filters.sentiment].label });
    if (filters.search) chips.push({ key: 'search', label: '搜索：' + filters.search });

    els.clearFiltersBtn.hidden = chips.length === 0;
    els.activeFilters.hidden = chips.length === 0;
    if (!chips.length) {
      els.activeFilters.innerHTML = '';
      return;
    }
    els.activeFilters.innerHTML = '<span class="active-label">当前筛选</span>' + chips.map(function (chip) {
      return '<button type="button" class="filter-chip" data-filter="' + chip.key + '">' +
        escapeHtml(chip.label) + '<span aria-hidden="true">×</span></button>';
    }).join('');
  }

  function renderEntries() {
    const filtered = filterEntries(state.entries, state.filters);
    const hasFilters = Boolean(state.filters.search || state.filters.date || state.filters.sentiment !== 'all');
    els.entryCount.textContent = hasFilters
      ? filtered.length + ' 篇匹配 / 共 ' + state.entries.length + ' 篇'
      : '共 ' + state.entries.length + ' 篇';
    renderActiveFilters();

    if (!state.entries.length) {
      els.entriesList.innerHTML = '<div class="empty-state">' +
        '<div class="empty-mark" aria-hidden="true">🌱</div>' +
        '<h3>树洞里还很安静</h3>' +
        '<p>写下第一段话，让它替你接住此刻。也可以载入 12 条示例，先看看它长什么样。</p>' +
        '<div class="empty-actions">' +
        '<button type="button" class="btn btn-primary btn-small" data-action="focus-write">写下第一篇</button>' +
        '<button type="button" class="btn btn-quiet btn-small" data-action="load-sample">载入示例</button>' +
        '</div></div>';
      return;
    }

    if (!filtered.length) {
      els.entriesList.innerHTML = '<div class="empty-state empty-state-filter">' +
        '<div class="empty-mark" aria-hidden="true">🍂</div>' +
        '<h3>没有找到符合条件的日记</h3>' +
        '<p>换一个关键词，或者清除筛选看看全部记录。</p>' +
        '<div class="empty-actions"><button type="button" class="btn btn-quiet btn-small" data-action="clear-filters">清除筛选</button></div>' +
        '</div>';
      return;
    }

    els.entriesList.innerHTML = filtered.map(renderEntryCard).join('');
  }

  function renderEntryCard(entry) {
    const analysis = Sentiment.analyze(entry.content);
    const meta = SENTIMENT_META[analysis.sentiment];
    const date = parseDateKey(entry.date);
    const day = date ? date.getDate() : '';
    const month = date ? date.getMonth() + 1 : '';
    const weekday = date ? WEEKDAYS[date.getDay()] : '';
    const mood = MOOD_TAGS.find(function (tag) { return tag.label === entry.moodTag; });
    const edited = new Date(entry.updatedAt).getTime() - new Date(entry.createdAt).getTime() > 60000;
    const hits = (analysis.hits || []).slice().sort(function (a, b) {
      return Math.abs(b.contribution) - Math.abs(a.contribution);
    }).slice(0, 6);

    const hitItems = hits.map(function (hit) {
      const reasons = [];
      if (hit.negated) reasons.push('否定翻转');
      if (Math.abs(hit.degree - 1) > 0.01) reasons.push('程度 ×' + hit.degree.toFixed(2));
      if (hit.contrast > 1) reasons.push('转折 ×' + hit.contrast.toFixed(1));
      const reasonText = reasons.length ? reasons.join('、') : '基础词';
      return '<li><span class="hit-word">' + escapeHtml(hit.word) + '</span>' +
        '<span class="hit-reason">' + escapeHtml(reasonText) + '</span>' +
        '<span class="hit-score ' + (hit.contribution >= 0 ? 'hit-pos' : 'hit-neg') + '">' +
        formatSigned(hit.contribution) + '</span></li>';
    }).join('');

    const moodChip = mood
      ? '<span class="mood-note"><span aria-hidden="true">' + mood.emoji + '</span>' + escapeHtml(mood.label) + '</span>'
      : '';
    const sampleChip = entry.isSample ? '<span class="sample-chip">示例</span>' : '';
    const editedChip = edited ? '<span class="edited-chip">已编辑</span>' : '';
    const crisisNotice = analysis.crisis
      ? '<div class="crisis-support"><strong>先抱抱你。</strong>这句话里有一些需要被认真接住的信号。如果此刻很难熬，请先联系身边信任的人、学校心理中心或专业心理援助热线；紧急情况请拨打 120 或 110。你不需要一个人扛着。</div>'
      : '';

    return '<article class="entry-card" data-id="' + escapeHtml(entry.id) + '">' +
      '<div class="entry-date-col">' +
      '<span class="entry-day">' + day + '</span>' +
      '<span class="entry-month">' + (date ? date.getFullYear() + '年' + month + '月' : '') + '</span>' +
      '<span class="entry-weekday">' + weekday + '</span>' +
      '<span class="entry-dot ' + analysis.sentiment + '" title="情绪：' + escapeHtml(meta.label) + '"></span>' +
      '</div>' +
      '<div class="entry-main">' +
      '<div class="entry-top">' +
      '<div class="entry-tags">' +
      '<span class="sentiment-badge ' + meta.className + '"><span class="badge-dot"></span>' + meta.label + '</span>' +
      moodChip + sampleChip + editedChip +
      '</div>' +
      '<time class="entry-time" datetime="' + escapeHtml(entry.createdAt) + '">' + formatDateTime(entry.createdAt) + '</time>' +
      '</div>' +
      '<p class="entry-content">' + escapeHtml(entry.content) + '</p>' +
      '<div class="entry-keywords" aria-label="情绪线索">' + renderKeywordChips(analysis, 4) + '</div>' +
      '<details class="entry-analysis">' +
      '<summary>情绪判断依据<span class="summary-arrow" aria-hidden="true">⌄</span></summary>' +
      '<div class="analysis-body">' +
      '<p class="analysis-summary">' + escapeHtml(analysis.summary) + '</p>' +
      '<p class="analysis-explain">' + escapeHtml(analysis.explanation) + '</p>' +
      (hitItems ? '<ul class="hit-list">' + hitItems + '</ul>' : '') +
      '<p class="analysis-version">情绪引擎 v' + escapeHtml(analysis.version) + ' · 综合得分 ' + formatSigned(analysis.score) + '</p>' +
      '</div></details>' +
      crisisNotice +
      '<div class="entry-actions">' +
      '<button type="button" class="entry-action" data-action="edit" data-id="' + escapeHtml(entry.id) + '">编辑</button>' +
      '<button type="button" class="entry-action danger" data-action="delete" data-id="' + escapeHtml(entry.id) + '">删除</button>' +
      '</div>' +
      '</div></article>';
  }

  /* ------------------------------------------------------------------ *
   * 表单操作
   * ------------------------------------------------------------------ */

  function resetForm() {
    state.editingId = null;
    state.selectedMoodTag = null;
    if (els.dateInput) els.dateInput.value = todayKey();
    if (els.contentInput) els.contentInput.value = '';
    if (els.saveError) {
      els.saveError.hidden = true;
      els.saveError.textContent = '';
    }
    if (els.formTitle) els.formTitle.textContent = '今天，想说点什么？';
    if (els.formSubtitle) els.formSubtitle.textContent = '不用组织语言，真实就够了。';
    if (els.submitLabel) els.submitLabel.textContent = '收进树洞';
    if (els.clearFormBtn) els.clearFormBtn.hidden = false;
    if (els.cancelEditBtn) els.cancelEditBtn.hidden = true;
    renderMoodOptions();
    updateCharCount();
    renderLivePreview();
    updateFormDateBadge();
  }

  function startEditEntry(entryId) {
    const entry = state.entries.find(function (item) { return item.id === entryId; });
    if (!entry) {
      showToast('找不到这篇日记。', { error: true });
      return;
    }
    state.editingId = entry.id;
    state.selectedMoodTag = entry.moodTag;
    els.dateInput.value = entry.date;
    els.contentInput.value = entry.content;
    els.formTitle.textContent = '修改这一篇';
    els.formSubtitle.textContent = '修改后情绪会重新分析；原创建时间保留，并记录修改时间。';
    els.submitLabel.textContent = '保存修改';
    els.clearFormBtn.hidden = true;
    els.cancelEditBtn.hidden = false;
    els.saveError.hidden = true;
    renderMoodOptions();
    updateCharCount();
    renderLivePreview();
    updateFormDateBadge();
    scrollToWriteAndFocus();
  }

  function scrollToWriteAndFocus() {
    const section = document.getElementById('write');
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(function () {
      if (els.contentInput) els.contentInput.focus({ preventScroll: true });
    }, 380);
  }

  function handleMoodClick(event) {
    const button = event.target.closest('button[data-mood]');
    if (!button) return;
    const mood = button.dataset.mood;
    state.selectedMoodTag = state.selectedMoodTag === mood ? null : mood;
    renderMoodOptions();
  }

  function showFormError(message) {
    els.saveError.textContent = message;
    els.saveError.hidden = false;
  }

  function handleSave(event) {
    event.preventDefault();
    const content = els.contentInput.value.trim();
    const date = els.dateInput.value;
    els.saveError.hidden = true;

    if (!isValidDateKey(date)) {
      showFormError('请选择一个有效的日记日期。');
      els.dateInput.focus();
      return;
    }
    if (date > todayKey()) {
      showFormError('日记日期不能晚于今天。');
      els.dateInput.focus();
      return;
    }
    if (!content) {
      showFormError('先写下一点什么吧，哪怕只有一句话。');
      els.contentInput.focus();
      return;
    }
    if (content.length > MAX_CONTENT) {
      showFormError('日记内容超过 ' + MAX_CONTENT + ' 字，请精简一下。');
      return;
    }

    const nowIso = new Date().toISOString();
    let message = '已收进树洞';
    if (state.editingId) {
      const index = state.entries.findIndex(function (entry) { return entry.id === state.editingId; });
      if (index === -1) {
        showFormError('找不到要修改的日记，请取消后重试。');
        return;
      }
      const existing = state.entries[index];
      state.entries[index] = {
        id: existing.id,
        date: date,
        content: content,
        moodTag: state.selectedMoodTag,
        isSample: existing.isSample,
        createdAt: existing.createdAt,
        updatedAt: nowIso
      };
      message = '修改已保存';
    } else {
      state.entries.push({
        id: uniqueEntryId(),
        date: date,
        content: content,
        moodTag: state.selectedMoodTag,
        isSample: false,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    state.entries = sortEntries(normalizeEntries(state.entries));
    const persisted = persistEntries();

    const targetDate = parseDateKey(date);
    if (targetDate) {
      state.calendarYear = targetDate.getFullYear();
      state.calendarMonth = targetDate.getMonth();
    }
    state.filters = { search: '', sentiment: 'all', date: null };
    syncFilterControls();
    resetForm();
    renderAll();
    showPersistenceResult(persisted, message);
    const entriesSection = document.getElementById('entries');
    if (entriesSection) entriesSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function syncFilterControls() {
    if (els.searchInput) els.searchInput.value = state.filters.search;
    if (els.sentimentFilter) els.sentimentFilter.value = state.filters.sentiment;
  }

  function clearFilters() {
    state.filters = { search: '', sentiment: 'all', date: null };
    syncFilterControls();
    renderEntries();
    renderCalendar();
  }

  function handleActiveFilterClick(event) {
    const button = event.target.closest('button[data-filter]');
    if (!button) return;
    const key = button.dataset.filter;
    if (key === 'search') state.filters.search = '';
    if (key === 'date') state.filters.date = null;
    if (key === 'sentiment') state.filters.sentiment = 'all';
    syncFilterControls();
    renderEntries();
    renderCalendar();
  }

  /* ------------------------------------------------------------------ *
   * 列表、日历、月度操作
   * ------------------------------------------------------------------ */

  function handleEntriesClick(event) {
    const actionButton = event.target.closest('button[data-action]');
    if (!actionButton) return;
    const action = actionButton.dataset.action;
    const entryId = actionButton.dataset.id;

    if (action === 'edit' && entryId) {
      startEditEntry(entryId);
      return;
    }
    if (action === 'delete' && entryId) {
      deleteEntry(entryId);
      return;
    }
    if (action === 'focus-write') {
      scrollToWriteAndFocus();
      return;
    }
    if (action === 'load-sample') {
      loadSampleEntries();
      return;
    }
    if (action === 'clear-filters') {
      clearFilters();
    }
  }

  function deleteEntry(entryId) {
    const entry = state.entries.find(function (item) { return item.id === entryId; });
    if (!entry) return;
    const ok = window.confirm('确定删除 ' + formatLongDate(entry.date) + ' 的这篇日记吗？删除后无法恢复。');
    if (!ok) return;
    state.entries = state.entries.filter(function (item) { return item.id !== entryId; });
    if (state.editingId === entryId) resetForm();
    state.entries = sortEntries(normalizeEntries(state.entries));
    const persisted = persistEntries();
    renderAll();
    showPersistenceResult(persisted, '这篇日记已删除');
  }

  function handleCalendarClick(event) {
    const button = event.target.closest('button[data-date]');
    if (!button || button.disabled) return;
    const date = button.dataset.date;
    if (!isValidDateKey(date)) return;
    const dayMap = buildDayMap(getMonthEntries(state.entries, state.calendarYear, state.calendarMonth));
    const info = dayMap.get(date);

    if (info) {
      state.filters = { search: '', sentiment: 'all', date: date };
      syncFilterControls();
      renderEntries();
      renderCalendar();
      const entriesSection = document.getElementById('entries');
      if (entriesSection) entriesSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (state.editingId) resetForm();
    els.dateInput.value = date;
    updateFormDateBadge();
    showToast('已把日期设为 ' + formatChineseDate(date) + '，写下这一天吧');
    scrollToWriteAndFocus();
  }

  function shiftMonth(delta) {
    const next = new Date(state.calendarYear, state.calendarMonth + delta, 1);
    state.calendarYear = next.getFullYear();
    state.calendarMonth = next.getMonth();
    renderCalendar();
    renderChart();
  }

  function showToast(message, options) {
    const opts = options || {};
    els.toast.textContent = message;
    els.toast.classList.toggle('is-error', Boolean(opts.error));
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove('is-visible');
    }, opts.duration || 3000);
  }

  /* ------------------------------------------------------------------ *
   * 示例数据、数据备份与模态框
   * ------------------------------------------------------------------ */

  function clearSampleEntries() {
    const sampleCount = state.entries.filter(function (entry) { return entry.isSample; }).length;
    if (!sampleCount) return;
    const ok = window.confirm('将删除 ' + sampleCount + ' 条示例日记，你自己写的记录会保留。之后可以开始写自己的日记。');
    if (!ok) return;

    state.entries = state.entries.filter(function (entry) { return !entry.isSample; });
    if (state.editingId && !state.entries.some(function (entry) { return entry.id === state.editingId; })) resetForm();
    if (state.filters.date && !state.entries.some(function (entry) { return entry.date === state.filters.date; })) {
      state.filters.date = null;
      renderCalendar();
    }
    state.bannerDismissed = true;
    writeFlag(DEMO_BANNER_KEY, '1');
    state.entries = sortEntries(normalizeEntries(state.entries));
    const persisted = persistEntries();
    alignCalendarToLatest(state.entries);
    renderAll();
    showPersistenceResult(persisted, '示例已清空，树洞现在属于你');
    if (!state.entries.length) scrollToWriteAndFocus();
  }

  function loadSampleEntries(options) {
    const opts = options || {};
    const existingSamples = state.entries.some(function (entry) { return entry.isSample; });
    const hasOtherEntries = state.entries.some(function (entry) { return !entry.isSample; });
    if (existingSamples || (hasOtherEntries && state.entries.length)) {
      const message = existingSamples
        ? '将重新载入 12 条示例日记，并替换现有的示例记录；你自己写的记录会保留。是否继续？'
        : '将把 12 条示例日记加入当前记录，与你写的日记一起显示。是否继续？';
      if (!window.confirm(message)) return;
    }

    const samples = createSampleEntries();
    const ownEntries = state.entries.filter(function (entry) { return !entry.isSample; });
    if (state.editingId && !ownEntries.some(function (entry) { return entry.id === state.editingId; })) resetForm();
    state.entries = normalizeEntries(ownEntries.concat(samples));
    state.entries = sortEntries(state.entries);
    state.filters = { search: '', sentiment: 'all', date: null };
    state.bannerDismissed = false;
    writeFlag(DEMO_BANNER_KEY, '');
    const persisted = persistEntries();
    syncFilterControls();
    alignCalendarToLatest(state.entries);
    renderAll();
    closeDataModal();
    showPersistenceResult(persisted, '已载入 12 条示例日记');
    if (opts.fromModal) {
      const entriesSection = document.getElementById('entries');
      if (entriesSection) entriesSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function exportBackup() {
    const payload = {
      app: '情绪树洞日记',
      version: 1,
      exportedAt: new Date().toISOString(),
      entries: state.entries
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = '情绪树洞日记-备份-' + todayKey() + '.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    showToast('备份已导出，请妥善保存这个文件');
  }

  function handleImportFile(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function () {
      let entries = null;
      let skippedCount = 0;
      try {
        const parsed = JSON.parse(String(reader.result));
        const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.entries) ? parsed.entries : null);
        if (!list) throw new Error('缺少 entries 数组');
        entries = normalizeEntries(list);
        if (list.length > 0 && !entries.length) throw new Error('没有有效日记');
        skippedCount = list.length - entries.length;
      } catch (error) {
        showToast('导入失败：文件不是有效的树洞备份。', { error: true });
        input.value = '';
        return;
      }

      const emptyBackupNotice = entries.length ? '' : '该备份不含日记，导入后当前记录将清空。';
      const ok = window.confirm('导入将替换当前全部 ' + state.entries.length + ' 篇日记。' + emptyBackupNotice + '是否继续？');
      if (!ok) {
        input.value = '';
        return;
      }
      state.entries = sortEntries(entries);
      state.filters = { search: '', sentiment: 'all', date: null };
      state.editingId = null;
      alignCalendarToLatest(state.entries);
      const persisted = persistEntries();
      syncFilterControls();
      resetForm();
      renderAll();
      closeDataModal();
      input.value = '';
      const skippedNotice = skippedCount ? '，跳过 ' + skippedCount + ' 篇无效或重复记录' : '';
      const emptyNotice = entries.length ? '' : '，当前记录已清空';
      showPersistenceResult(persisted, '已导入 ' + entries.length + ' 篇日记' + emptyNotice + skippedNotice);
      const entriesSection = document.getElementById('entries');
      if (entriesSection) entriesSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    reader.onerror = function () {
      showToast('导入失败：无法读取文件。', { error: true });
      input.value = '';
    };
    reader.readAsText(file, 'utf-8');
  }

  function clearAllEntries() {
    if (!state.entries.length) {
      showToast('没有可清空的记录');
      return;
    }
    const ok = window.confirm('将清空全部 ' + state.entries.length + ' 篇日记，且无法恢复。建议先导出备份。是否继续？');
    if (!ok) return;
    state.entries = [];
    state.filters = { search: '', sentiment: 'all', date: null };
    state.editingId = null;
    alignCalendarToLatest([]);
    const persisted = persistEntries();
    syncFilterControls();
    resetForm();
    renderAll();
    closeDataModal();
    showPersistenceResult(persisted, '全部日记已清空');
  }

  function updateStorageStatus() {
    if (!els.storageStatus) return;
    if (!storageAvailable) {
      els.storageStatus.textContent = '当前浏览器的本地存储不可用。关闭或刷新页面后，本次记录会丢失，请及时导出备份。';
      return;
    }
    els.storageStatus.textContent = '当前数据保存在浏览器 localStorage 中，键名为 ' + STORAGE_KEY + '，共 ' + state.entries.length + ' 篇日记。清除浏览器数据会同时删除它们。';
  }

  function openDataModal() {
    lastFocusedElement = document.activeElement;
    els.dataModal.hidden = false;
    document.body.classList.add('modal-open');
    updateStorageStatus();
    const focusable = els.closeDataBtn || els.modalPanel;
    if (focusable && focusable.focus) focusable.focus();
  }

  function closeDataModal() {
    if (els.dataModal.hidden) return;
    els.dataModal.hidden = true;
    document.body.classList.remove('modal-open');
    if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
      lastFocusedElement.focus();
    }
  }

  function handleGlobalKeydown(event) {
    if (els.dataModal.hidden) return;
    if (event.key === 'Escape') {
      closeDataModal();
      return;
    }
    if (event.key !== 'Tab') return;

    const focusable = Array.from(els.modalPanel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
      .filter(function (element) { return !element.disabled && element.offsetParent !== null; });
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const api = {
    STORAGE_KEY: STORAGE_KEY,
    SEED_KEY: SEED_KEY,
    DEMO_BANNER_KEY: DEMO_BANNER_KEY,
    MAX_CONTENT: MAX_CONTENT,
    toDateKey: toDateKey,
    todayKey: todayKey,
    parseDateKey: parseDateKey,
    isValidDateKey: isValidDateKey,
    formatMonthLabel: formatMonthLabel,
    formatChineseDate: formatChineseDate,
    formatLongDate: formatLongDate,
    formatDateTime: formatDateTime,
    formatSigned: formatSigned,
    escapeHtml: escapeHtml,
    normalizeMoodTag: normalizeMoodTag,
    normalizeEntries: normalizeEntries,
    sortEntries: sortEntries,
    cleanFilters: cleanFilters,
    filterEntries: filterEntries,
    classifyDailyScore: classifyDailyScore,
    buildDayMap: buildDayMap,
    buildCalendarCells: buildCalendarCells,
    getMonthEntries: getMonthEntries,
    getStats: getStats,
    getBestHits: getBestHits,
    getState: function () { return state; }
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }

  return api;
});
