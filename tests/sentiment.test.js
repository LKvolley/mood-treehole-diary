'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Sentiment = require('../js/sentiment.js');
const SampleData = require('../js/sample-data.js');

test('词典没有重复项，初始化结构完整', () => {
  const stats = Sentiment.getStats();
  assert.deepEqual(stats.duplicates, []);
  assert.deepEqual(stats.prefixDuplicates, []);
  assert.ok(stats.positiveWords > 100);
  assert.ok(stats.negativeWords > 100);
  assert.ok(stats.neutralWords > 50);
  assert.ok(stats.emojiCount > 30);
  assert.equal(Sentiment.version, stats.version);
});

test('基础三分类与空文本', () => {
  assert.equal(Sentiment.analyze('').sentiment, 'neutral');
  assert.equal(Sentiment.analyze('今天去上课，中午吃了饭，晚上整理笔记。').sentiment, 'neutral');
  assert.equal(Sentiment.analyze('今天被老师表扬了，超级开心。').sentiment, 'positive');
  assert.equal(Sentiment.analyze('最近总是很焦虑，晚上也睡不好。').sentiment, 'negative');
  assert.equal(Sentiment.analyze('今天没什么特别的感觉。').score, 0);
});

test('否定翻转与双重否定', () => {
  assert.equal(Sentiment.analyze('我不开心').sentiment, 'negative');
  assert.equal(Sentiment.analyze('今天不是很开心').sentiment, 'negative');
  assert.equal(Sentiment.analyze('没有不开心').sentiment, 'positive');
  assert.equal(Sentiment.analyze('不是特别开心').sentiment, 'negative');
  assert.equal(Sentiment.analyze('今天不累').sentiment, 'positive');
});

test('程度词、转折词与透明词', () => {
  const plain = Sentiment.analyze('今天开心');
  const strong = Sentiment.analyze('今天非常开心');
  assert.ok(strong.score > plain.score);
  assert.equal(Sentiment.analyze('我觉得很开心').sentiment, 'positive');
  assert.equal(Sentiment.analyze('虽然有点累，但是和朋友吃饭很开心').sentiment, 'positive');

  const contrast = Sentiment.analyze('但是开心');
  assert.equal(contrast.hits.find((hit) => hit.word === '开心').contrast, 1.5);
  const notContrast = Sentiment.analyze('非但开心');
  assert.equal(notContrast.hits.find((hit) => hit.word === '开心').contrast, 1);
  assert.equal(notContrast.sentiment, 'positive');
});

test('表情符号参与判断', () => {
  assert.equal(Sentiment.analyze('今天收到一束花😊').sentiment, 'positive');
  assert.equal(Sentiment.analyze('今天真的😭').sentiment, 'negative');
});

test('危机信号短语不误伤日常表达', () => {
  assert.equal(Sentiment.hasCrisisSignal('我不想活了'), true);
  assert.equal(Sentiment.hasCrisisSignal('活着没有意思'), true);
  assert.equal(Sentiment.hasCrisisSignal('我想死你了'), false);
  assert.equal(Sentiment.hasCrisisSignal('今天心情有点低落'), false);
  assert.equal(Sentiment.analyze('我不想活了').crisis, true);
});

test('归一化分数范围与方向', () => {
  assert.equal(Sentiment.normalizeScore(0), 0);
  assert.ok(Sentiment.normalizeScore(3) > 0.7);
  assert.ok(Sentiment.normalizeScore(-3) < -0.7);
  assert.ok(Sentiment.analyze('今天超级开心，太棒了，非常幸福').normalized > 0.7);
});

test('示例数据可生成且覆盖三种情绪', () => {
  const entries = SampleData.createSampleEntries(new Date(2026, 11, 26, 12, 0, 0));
  assert.equal(entries.length, 12);
  assert.equal(SampleData.MOOD_TAGS.length, 8);
  const counts = { positive: 0, neutral: 0, negative: 0 };
  for (const entry of entries) {
    counts[Sentiment.analyze(entry.content).sentiment] += 1;
    assert.match(entry.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(entry.content.length > 20);
  }
  assert.deepEqual(counts, { positive: 7, neutral: 1, negative: 4 });
});
