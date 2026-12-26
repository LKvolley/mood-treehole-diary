'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const App = require('../js/app.js');
const Sentiment = require('../js/sentiment.js');

function entry(overrides) {
  const base = {
    id: 'id-' + Math.random().toString(36).slice(2),
    date: '2026-12-20',
    content: '今天心情很平静，去上课，整理了笔记。',
    moodTag: '平静',
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    isSample: false
  };
  return Object.assign(base, overrides || {});
}

test('日期工具：解析、校验与中文格式', () => {
  assert.equal(App.toDateKey(App.parseDateKey('2026-12-26')), '2026-12-26');
  assert.equal(App.isValidDateKey('2026-02-29'), false);
  assert.equal(App.isValidDateKey('2024-02-29'), true);
  assert.equal(App.isValidDateKey('2026-13-01'), false);
  assert.equal(App.isValidDateKey('not-a-date'), false);
  assert.equal(App.formatChineseDate('2026-12-26'), '12月26日');
  assert.equal(App.formatChineseDate('2026-12-26', true), '2026年12月26日');
  assert.equal(App.formatChineseDate('2026-02-30'), '');
  assert.equal(App.formatLongDate('2026-12-26'), '2026年12月26日 · 周六');
});

test('normalizeEntries：字段清理、补全与去重', () => {
  const longText = '好'.repeat(2100);
  const entries = App.normalizeEntries([
    null,
    { content: '  没有日期会被丢弃  ' },
    { date: '2026-02-30', content: '非法日期' },
    { content: '  没有 id 但有日期  ', date: '2026-12-20' },
    { id: 'same', content: longText, date: '2026-12-21', moodTag: '不存在的标签' },
    { id: 'same', content: '重复 id', date: '2026-12-22', moodTag: '开心', isSample: true }
  ]);

  assert.equal(entries.length, 3);
  assert.equal(entries[0].content, '没有 id 但有日期');
  assert.ok(entries[0].id);
  assert.equal(entries[0].moodTag, null);
  assert.equal(entries[1].content.length, App.MAX_CONTENT);
  assert.equal(entries[1].moodTag, null);
  assert.equal(entries[2].moodTag, '开心');
  assert.equal(entries[2].isSample, true);
  assert.notEqual(entries[1].id, entries[2].id);
});

test('sortEntries：日期倒序，同日按创建时间倒序', () => {
  const sorted = App.sortEntries([
    entry({ id: 'old', date: '2026-12-20', createdAt: '2026-12-20T08:00:00.000Z' }),
    entry({ id: 'newest-day', date: '2026-12-22', createdAt: '2026-12-22T08:00:00.000Z' }),
    entry({ id: 'same-day-late', date: '2026-12-20', createdAt: '2026-12-20T18:00:00.000Z' })
  ]);
  assert.deepEqual(sorted.map((item) => item.id), ['newest-day', 'same-day-late', 'old']);
});

test('filterEntries：关键词、情绪、日期与排序', () => {
  const entries = [
    entry({ id: 'a', date: '2026-12-20', content: '今天超级开心，老师还表扬了我。', moodTag: '开心' }),
    entry({ id: 'b', date: '2026-12-21', content: '最近总是很焦虑，晚上睡不好。', moodTag: '焦虑' }),
    entry({ id: 'c', date: '2026-12-21', content: '去了一趟图书馆，借了几本书。', moodTag: '平静' }),
    entry({ id: 'd', date: '2026-12-22', content: '今天下午出门，晚上回宿舍。', moodTag: '平静' })
  ];

  assert.deepEqual(App.filterEntries(entries, { sentiment: 'positive' }).map((item) => item.id), ['a']);
  assert.deepEqual(App.filterEntries(entries, { search: '平静' }).map((item) => item.id), ['d', 'c']);
  assert.deepEqual(App.filterEntries(entries, { date: '2026-12-21' }).map((item) => item.id), ['b', 'c']);
  assert.deepEqual(App.filterEntries(entries, { date: '2026-12-21', search: '图书馆' }).map((item) => item.id), ['c']);
  assert.deepEqual(App.filterEntries(entries, { sentiment: 'neutral' }).map((item) => item.id), ['d', 'c']);
  assert.deepEqual(App.filterEntries(entries, { sentiment: 'all' }).map((item) => item.id), ['d', 'b', 'c', 'a']);
});

test('cleanFilters：裁剪搜索词并过滤非法筛选值', () => {
  assert.deepEqual(App.cleanFilters({ search: '  开心  ', sentiment: 'negative', date: '2026-12-20' }), {
    search: '开心',
    sentiment: 'negative',
    date: '2026-12-20'
  });
  assert.deepEqual(App.cleanFilters({ search: 123, sentiment: 'surprised', date: '2026-13-01' }), {
    search: '',
    sentiment: 'all',
    date: null
  });
  assert.deepEqual(App.cleanFilters(null), { search: '', sentiment: 'all', date: null });
});

test('classifyDailyScore 与 buildDayMap：按日聚合平均分', () => {
  assert.equal(App.classifyDailyScore(0.4), 'positive');
  assert.equal(App.classifyDailyScore(0.39), 'neutral');
  assert.equal(App.classifyDailyScore(-0.39), 'neutral');
  assert.equal(App.classifyDailyScore(-0.4), 'negative');

  const first = entry({ id: 'm1', content: '今天超级开心，太棒了。', moodTag: '开心' });
  const second = entry({
    id: 'm2',
    content: '有点焦虑，但后来和朋友聊天好多了。',
    moodTag: '焦虑',
    createdAt: '2026-12-20T12:00:00.000Z'
  });
  const map = App.buildDayMap([first, second]);
  const day = map.get(first.date);
  assert.equal(day.count, 2);
  assert.equal(day.items.length, 2);
  assert.equal(day.sentiment, App.classifyDailyScore(day.averageScore));
  assert.equal(day.averageScore, Math.round(((Sentiment.analyze(first.content).score + Sentiment.analyze(second.content).score) / 2) * 100) / 100);
  assert.equal(day.averageNormalized, Math.round(((Sentiment.analyze(first.content).normalized + Sentiment.analyze(second.content).normalized) / 2) * 100) / 100);
  assert.equal(day.label, Sentiment.labels[day.sentiment]);
  assert.ok(day.moodTags.includes('开心'));
  assert.ok(day.moodTags.includes('焦虑'));
});

test('getMonthEntries 与 buildCalendarCells：月份边界、周一开头与未来日期', () => {
  const entries = [
    entry({ date: '2026-11-30' }),
    entry({ date: '2026-12-01' }),
    entry({ date: '2026-12-31' }),
    entry({ date: '2027-01-01' })
  ];
  assert.deepEqual(App.getMonthEntries(entries, 2026, 11).map((item) => item.date), ['2026-12-01', '2026-12-31']);

  const map = App.buildDayMap([entry({ date: '2020-02-14', content: '今天超级开心' })]);
  const cells = App.buildCalendarCells(2020, 1, map, '2020-02-14');
  assert.equal(cells.length % 7, 0);
  assert.equal(cells.length, 35);
  assert.equal(cells.slice(0, 5).every((cell) => cell === null), true);
  const dayCells = cells.filter(Boolean);
  assert.equal(dayCells.length, 29);
  assert.equal(dayCells[0].date, '2020-02-01');
  assert.equal(dayCells[28].date, '2020-02-29');
  assert.equal(dayCells[13].isSelected, true);
  assert.equal(dayCells[13].info.count, 1);
  assert.equal(dayCells[13].isFuture, false);
});

test('getStats 与 getBestHits', () => {
  const entries = [
    entry({ date: '2026-12-20', content: '今天非常开心，太棒了。' }),
    entry({ date: '2026-12-20', content: '晚上整理笔记，把书放回书架。', createdAt: '2026-12-20T15:00:00.000Z' }),
    entry({ date: '2026-12-21', content: '最近总是很焦虑，晚上睡不好。' })
  ];
  assert.deepEqual(App.getStats(entries), { total: 3, days: 2, positive: 1 });

  const analysis = Sentiment.analyze('今天非常开心，但也很焦虑，真的有点难过。');
  const hits = App.getBestHits(analysis, 3);
  assert.ok(hits.length <= 3);
  assert.equal(new Set(hits.map((hit) => hit.word)).size, hits.length);
  for (let index = 1; index < hits.length; index += 1) {
    assert.ok(Math.abs(hits[index - 1].contribution) >= Math.abs(hits[index].contribution));
  }
});

test('展示格式工具：符号、HTML 转义与时间', () => {
  assert.equal(App.formatSigned(1.234), '+1.23');
  assert.equal(App.formatSigned(-1.234), '−1.23');
  assert.equal(App.formatSigned(0), '0.00');
  assert.equal(App.escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(App.formatDateTime('not-a-date'), '');
  assert.match(App.formatDateTime('2026-12-20T10:05:00.000Z'), /^\d{2}:\d{2}$/);
});
