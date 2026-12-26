(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MoodSampleData = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MOOD_TAGS = [
    { id: 'calm', label: '平静', emoji: '🍃' },
    { id: 'happy', label: '开心', emoji: '☀️' },
    { id: 'energy', label: '有能量', emoji: '🌱' },
    { id: 'tired', label: '有点累', emoji: '☁️' },
    { id: 'low', label: '低落', emoji: '🌧️' },
    { id: 'anxious', label: '焦虑', emoji: '🌀' },
    { id: 'grateful', label: '感恩', emoji: '🫶' },
    { id: 'expectant', label: '期待', emoji: '✨' }
  ];

  const SAMPLE_BLUEPRINTS = [
    {
      id: 'sample-01',
      daysAgo: 0,
      time: '21:20',
      moodTag: '平静',
      content: '今天把拖了很久的文献综述写完了。中途好几次想放弃，但看到文档一点点成形，心里也跟着安静下来。'
    },
    {
      id: 'sample-02',
      daysAgo: 1,
      time: '18:40',
      moodTag: '开心',
      content: '下午和朋友去操场走了几圈，风很舒服，聊了很多最近的事。把心里的话说出来，真的会好受一些。'
    },
    {
      id: 'sample-03',
      daysAgo: 2,
      time: '22:05',
      moodTag: '有点累',
      content: '今天课很多，晚上还要赶实验报告，有点累，也有点烦躁。给自己泡了杯热茶，希望今晚能早点睡。'
    },
    {
      id: 'sample-04',
      daysAgo: 3,
      time: '16:10',
      moodTag: '开心',
      content: '被老师表扬了，说我这次的方案很有想法。虽然只是小小的一句肯定，但我一整天都挺开心的。'
    },
    {
      id: 'sample-05',
      daysAgo: 4,
      time: '23:15',
      moodTag: '焦虑',
      content: '最近总是很焦虑，担心期末复习不完，晚上也睡不好。明明知道焦虑没用，可还是停不下来。'
    },
    {
      id: 'sample-06',
      daysAgo: 5,
      time: '21:00',
      moodTag: '平静',
      content: '今天上午上了两节课，中午在食堂吃了面，下午在图书馆待了一会儿，晚上回宿舍整理笔记。'
    },
    {
      id: 'sample-07',
      daysAgo: 6,
      time: '20:30',
      moodTag: '低落',
      content: '和室友闹了点别扭，心里很委屈，也不太想说话。后来想想，可能我们都太累了。'
    },
    {
      id: 'sample-08',
      daysAgo: 7,
      time: '19:45',
      moodTag: '开心',
      content: '今天去图书馆复习高数，做对了好几道之前一直错的题，突然觉得没有那么难了。给自己点个赞！'
    },
    {
      id: 'sample-09',
      daysAgo: 8,
      time: '17:20',
      moodTag: '平静',
      content: '下雨了，原本的跑步计划泡汤了，有点烦。不过窝在宿舍看了部电影，也还不错。'
    },
    {
      id: 'sample-10',
      daysAgo: 9,
      time: '20:10',
      moodTag: '期待',
      content: '第一次参加社团活动，认识了几位新朋友。虽然有点紧张，但大家都很热情，聊得很开心，感觉自己慢慢融入了。'
    },
    {
      id: 'sample-11',
      daysAgo: 10,
      time: '22:30',
      moodTag: '低落',
      content: '晚上给家里打了个电话，听到妈妈的声音，突然很想家，鼻子有点酸，有点难过。'
    },
    {
      id: 'sample-12',
      daysAgo: 11,
      time: '21:45',
      moodTag: '有能量',
      content: '今天效率很高，把本周的任务都完成了。虽然晚上要熬夜赶一点东西，但整体还算顺利。'
    }
  ];

  function pad2(number) {
    return String(number).padStart(2, '0');
  }

  function toDateKey(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function createSampleEntries(baseDate) {
    const base = baseDate instanceof Date && !Number.isNaN(baseDate.getTime()) ? baseDate : new Date();
    return SAMPLE_BLUEPRINTS.map(function (blueprint) {
      const parts = blueprint.time.split(':').map(Number);
      const when = new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate() - blueprint.daysAgo,
        parts[0],
        parts[1],
        0,
        0
      );
      const iso = when.toISOString();
      return {
        id: blueprint.id,
        date: toDateKey(when),
        content: blueprint.content,
        moodTag: blueprint.moodTag,
        isSample: true,
        createdAt: iso,
        updatedAt: iso
      };
    });
  }

  return {
    MOOD_TAGS: MOOD_TAGS,
    createSampleEntries: createSampleEntries
  };
});
