/*
 * 情绪树洞日记 · 本地情绪分析引擎
 * ------------------------------------------------------------
 * 纯前端、零依赖、无需联网。采用「情绪词典 + 否定词 + 程度副词 + 转折词 + 表情」的
 * 规则方法，输出 positive / neutral / negative 三分类及解释，供界面展示。
 *
 * 这不是心理诊断，也不替代专业帮助。它只是把中文日记里常见的情绪线索变得可见。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MoodSentiment = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.0.0';
  const LABEL = { positive: '正面', neutral: '中性', negative: '负面' };
  const NEUTRAL_BAND = 0.4;

  /* ============================================================
   * 1. 词典
   *    格式：词:权重，空格分隔。最长匹配优先，重复词由测试保证不出现。
   * ============================================================ */

  const POSITIVE_SPEC = `
开心:1.0 快乐:1.0 高兴:0.95 幸福:1.1 愉快:1.0 喜悦:1.0 欣喜:0.9 兴奋:0.9 激动:0.7
好开心:1.0 好快乐:1.0 好幸福:1.1 开心极了:1.1 开心到飞起:1.2 开心到爆:1.1 超开心:1.1
超级开心:1.1 快乐极了:1.1 高兴极了:1.1 幸福极了:1.1 幸福感:1.0 快乐感:0.9 喜悦感:0.9
兴奋感:0.9 激动感:0.8 好耶:0.8 耶:0.4 开心心:0.8 开森:0.9 快落:0.8 美滋滋:0.8 乐呵呵:0.8
喜滋滋:0.8 乐开花:0.9 心花怒放:1.1 欢呼雀跃:1.1 手舞足蹈:0.9 喜出望外:1.0
满足:0.8 满意:0.7 满足感:0.8 充实:0.7 踏实:0.8 安心:0.7 放心:0.6 自在:0.7 轻松:0.7
放松:0.8 舒服:0.9 舒适:0.8 舒畅:0.9 惬意:0.8 悠闲:0.7 解压:0.7 治愈:1.0 平静:0.4 平和:0.5
安稳:0.6 安稳感:0.7 释然:0.7 如释重负:0.9 松了一口气:0.8 松一口气:0.8 放下:0.4 放下了:0.6
想开了:0.7 释怀:0.7 心静:0.5 心安:0.7 心安理得:0.6 惬意感:0.8 松弛感:0.7 有安全感:0.7
安全感:0.6 稳定:0.3 稳住了:0.6 恢复:0.4 恢复了:0.5 好转:0.7 好起来:0.7 好多了:1.0
温暖:0.8 暖心:0.9 感动:0.9 感谢:0.6 感恩:0.7 幸运:0.7 好运:0.7 小确幸:0.9 惊喜:0.9 美好:0.8
温柔:0.7 可爱:0.7 有趣:0.7 好玩:0.6 好笑:0.5 好吃:0.8 好喝:0.7 好看:0.6 好听:0.5 精彩:0.8
热闹:0.4 安静:0.4 甜蜜:0.8 暖暖:0.8 暖:0.25 暖和:0.5 暖洋洋:0.6 甜:0.3 甜蜜蜜:0.9 幸福满满:1.1
被爱:0.7 被喜欢:0.7 被夸:0.7 被表扬:0.8 被认可:0.7 被理解:0.6 被关心:0.7 被惦记:0.7 被照顾:0.6
被需要:0.5 被肯定:0.7 被支持:0.6 被治愈:0.8 被温暖:0.7 陪伴:0.5 在一起:0.6 见面:0.4 约会:0.5
拥抱:0.6 抱抱:0.5 摸摸头:0.4 鼓励:0.6 表扬:0.5 夸奖:0.5 夸:0.4 夸赞:0.6 点赞:0.5 温暖感:0.8
亲密:0.5 贴心:0.7 用心:0.4 真诚:0.6 善良:0.6 体贴:0.6 默契:0.6 志同道合:0.7 聊得来:0.6 被接纳:0.7
包容:0.5 理解:0.3 关心:0.5 照顾:0.4 支持:0.4 安慰:0.5
爱:0.4 喜欢:0.8 热爱:0.9 喜爱:0.7 疼爱:0.7 爱护:0.5 爱心:0.5 恋爱:0.5 爱慕:0.6 爱意:0.5
爱不释手:0.7 爱笑:0.4 亲爱:0.5 慈爱:0.6 恩爱:0.7 敬爱:0.6 喜极而泣:1.0 破涕为笑:0.8
顺利:0.8 成功:0.9 合格:0.5 及格:0.5 考上:0.8 考上了:0.9 考过了:0.7 录取:0.8 中奖:0.8 进步:0.8
进步了:0.8 有进步:0.8 成长:0.5 收获:0.7 值得:0.4 有意义:0.6 有动力:0.8 有希望:0.8 希望:0.5
期待:0.6 盼望:0.6 完成:0.4 做完:0.6 写完:0.6 搞定:0.7 搞定啦:0.8 赶完:0.6 学会:0.6 学会了:0.7
做对:0.5 答对:0.5 做对了:0.6 答对了:0.6 懂了:0.5 搞懂了:0.7 听懂了:0.5 看懂了:0.5 有收获:0.6
效率高:0.6 稳了:0.6 稳过:0.7 必过:0.7 有成就感:0.9 成就感:0.8 自豪:0.8 自信:0.7 好消息:0.8
幸运儿:0.7 运气好:0.7 运气不错:0.7 顺心:0.6 事事顺利:0.9 一切顺利:0.9 大功告成:0.9 完美:0.8
圆满:0.8 满分:0.8 满分通过:0.9 优秀:0.8 厉害:0.6 棒:0.7 赞:0.6 太棒了:0.9 好棒:0.8 超级棒:0.9
很棒:0.8 了不起:0.7 不简单:0.4 不差:0.5 不赖:0.7 还不赖:0.7 很好:0.8 非常好:0.9 太好了:0.9
苦尽甘来:0.8 苦中作乐:0.6 吃苦耐劳:0.6 苦口婆心:0.5 苦读:0.3 苦练:0.4 痛快:0.5 难能可贵:0.8
不亦乐乎:0.7 不慌不忙:0.5 不卑不亢:0.4 不算差:0.5 不算太差:0.6
真好:0.8 蛮好:0.6 还不错:0.8 还行:0.25 还好:0.3 不错:0.8 挺好:0.7 考好了:0.7 考得不错:0.8
拿到offer:0.8 offer:0.5 通过了:0.6 通过考试:0.7 通过面试:0.8 通过审核:0.7 面试通过:0.8
考试通过:0.7 被录取:0.8 获奖:0.7 得奖:0.7 奖学金:0.5 奖励:0.5 保研:0.8 上岸:0.9 考研上岸:1.0
拿了第一:0.8 第一名:0.7 赢了:0.6 赢麻了:0.8 难不倒:0.5 难不住:0.5 错不了:0.4 顺利通过:0.8
放假:0.8 回家:0.5 睡得好:0.6 睡得好香:0.7 睡到自然醒:0.7 早睡:0.4 好梦:0.5 晴天:0.2 阳光:0.3
天气好:0.6 安全:0.3 健康:0.3 干净:0.3 方便:0.2 自由:0.5 清静:0.4 有活力:0.6 精神好:0.5
有精神:0.5 睡饱了:0.5 吃饱了:0.4 喝到奶茶:0.4 吃到美食:0.5 散步:0.3 运动:0.2 晒太阳:0.4
完成计划:0.6 按计划:0.3 有规律:0.3 早起了:0.4 没熬夜:0.4 不拖延:0.5 复习完了:0.7 背完了:0.7
错题少了:0.5 有进步感:0.6 做完了:0.6 写完了:0.6 交完了:0.5 按时交了:0.5 通过了考试:0.7
考完了:0.5 考完试:0.5 快放假了:0.6 周末:0.2 晴天了:0.3 有盼头:0.7 有期待:0.7 心情好:0.8
状态好:0.7 状态不错:0.7 心情不错:0.8 心情很好:0.9 心情超好:1.0 心情变好:0.8
有意思:0.6 没压力:0.5 轻松感:0.7 踏实感:0.7 幸福感爆棚:1.2 开心得不得了:1.1
笑:0.3 笑容:0.6 笑脸:0.5 笑意:0.5 欢笑:0.7 笑声:0.4 笑眯眯:0.7 笑嘻嘻:0.7 笑呵呵:0.7
哈哈大笑:0.8 捧腹大笑:0.9 眉开眼笑:0.9 笑逐颜开:0.9 谈笑风生:0.6 笑出声:0.7 笑一笑:0.5
笑死:0.8 笑死了:0.9 笑死我了:0.9 笑坏了:0.8 傻笑:0.6 搞笑:0.6 好笑死了:0.8
喜笑颜开:0.9 笑容满面:0.9 欢声笑语:0.8 其乐融融:0.8 乐在其中:0.6 津津有味:0.5 心满意足:0.8
happy:0.9 glad:0.7 joy:0.9 joyful:0.9 good:0.6 great:0.9 nice:0.7 wonderful:0.9 awesome:0.9
excellent:0.9 amazing:0.9 fantastic:1.0 love:0.9 loved:0.9 like:0.5 liked:0.5 thanks:0.5 thank:0.5
thankful:0.7 grateful:0.8 excited:0.8 relaxed:0.7 proud:0.8 hopeful:0.7 hope:0.6 success:0.8
successful:0.9 win:0.7 won:0.7 lucky:0.7 fun:0.7 funny:0.6 better:0.6 best:0.8 peaceful:0.6
calm:0.4 smile:0.4 laughed:0.7 laugh:0.6 pass:0.6 passed:0.7
`;

  const NEGATIVE_SPEC = `
难过:1.0 伤心:1.0 悲伤:1.1 痛苦:1.2 哭了:0.9 想哭:1.0 流泪:0.8 眼泪:0.6 哭泣:1.0 大哭:1.1
哭了很久:1.2 痛哭:1.2 抽泣:0.9 哽咽:0.8 心酸:0.9 心痛:1.0 心碎:1.2 心累:0.9 心寒:0.9 心慌:0.8
心虚:0.4 心塞:0.7 心堵:0.7 委屈:0.9 失落:0.9 沮丧:0.9 低落:0.8 郁闷:0.9 阴郁:0.8 压抑:0.9
沉重:0.6 失望:0.9 绝望:1.4 无助:1.0 无奈:0.7 无力:0.7 无望:1.2 孤单:0.8 孤独:0.9 寂寞:0.8
空虚:0.8 迷茫:0.6 麻木:0.7 崩溃:1.3 破防:0.6 绷不住:0.8 撑不住:0.9 扛不住:0.9 受不了:0.9
喘不过气:1.1 窒息:1.0 难过极了:1.1 好难过:1.0 伤心极了:1.1 好伤心:1.0 好委屈:0.9 好失落:0.9
失魂落魄:0.9 垂头丧气:0.7 愁眉苦脸:0.9 闷闷不乐:0.9 郁郁寡欢:0.9 心情不好:0.8 心情差:0.7
心情低落:0.8 心情沉重:0.8 情绪低落:0.8 心情糟:0.8 心情很差:0.9 难受:0.9 好难受:1.0 不舒服:0.8
不适:0.6 苦闷:0.8 苦涩:0.7 苦楚:0.9 苦命:0.8 苦难:0.8 困苦:0.9 凄苦:0.9 受苦:0.7 吃苦:0.4 苦:0.4
辛苦:0.4 艰苦:0.6 苦衷:0.4 苦笑:0.4 哭笑不得:0.4
焦虑:0.9 焦虑不安:1.0 焦虑感:0.8 紧张:0.7 紧张感:0.6 害怕:0.9 恐惧:1.0 惊恐:1.0 惊吓:0.8
吓人:0.7 吓到:0.7 吓了一跳:0.7 吓死:0.9 吓坏:0.8 吓坏了:0.8 担心:0.7 担忧:0.7 忧虑:0.8
发愁:0.7 愁:0.5 操心:0.5 揪心:0.7 忐忑:0.6 七上八下:0.5 忐忑不安:0.9 不安:0.7 慌张:0.7 慌:0.5
惊慌:0.8 坐立不安:0.8 提心吊胆:0.8 胆战心惊:1.0 害怕极了:1.0 好害怕:1.0 好担心:0.8 压力:0.7
压力大:1.0 压力很大:1.0 压力好大:1.0 压力山大:1.1 有压力:0.8 压得喘不过气:1.2 紧绷:0.6 紧绷感:0.6
怕:0.5 可怕:0.8 恐怕:0.4 生怕:0.4 只怕:0.4 怕生:0.4 怕麻烦:0.5 怕事:0.4 惧怕:0.8 畏惧:0.7
生气:0.9 气愤:1.0 愤怒:1.1 火大:0.9 气死:1.0 气死了:1.0 气炸:1.0 气坏了:0.9 气人:0.6 暴怒:1.2
讨厌:0.8 厌恶:0.9 反感:0.8 恶心:1.0 烦:0.6 烦躁:0.9 心烦:0.8 心烦意乱:0.9 不耐烦:0.6
烦死了:0.9 烦人:0.7 烦恼:0.7 烦心事:0.7 憋屈:0.9 窝火:0.9 不服:0.4 不甘心:0.6 不公平:0.7
被冤枉:0.9 冤枉:0.7 嫌弃:0.7 鄙视:0.8 嫉妒:0.6 吃醋:0.3 恼火:0.9 恼怒:0.9 可恨:0.8 恨:0.6
怨恨:0.9 痛恨:1.0 恼羞成怒:1.0 火冒三丈:1.0 大发雷霆:1.0 吵架:0.9 争吵:0.8 冲突:0.6 争执:0.6
冷战:0.6 闹矛盾:0.8 闹别扭:0.6 翻脸:0.7 顶嘴:0.4 骂人:0.7 被骂:0.9 挨骂:0.9 被批评:0.8
批评:0.5 被指责:0.8 指责:0.6 抱怨:0.5 埋怨:0.6 责怪:0.6 被拒绝:0.9 被冷落:0.8 被忽视:0.7
被无视:0.8 被误解:0.7 误解:0.5 误会:0.5 被排挤:0.9 被孤立:0.9 排挤:0.8 孤立:0.5 没人理:0.8
没人陪:0.8 没人理解:0.8 不被理解:0.8 不被重视:0.8 无语:0.5 离谱:0.5 受够了:0.8 太吵:0.7 好吵:0.7
吵:0.4 吵闹:0.6 吵醒:0.6 被吵醒:0.7 吵死了:0.8 太挤:0.6 很挤:0.6 拥挤:0.5 挤死了:0.7
堵车:0.5 堵心:0.7 排队:0.3 太热:0.7 好热:0.7 热死:0.8 炎热:0.5 闷热:0.6 太冷:0.7 好冷:0.7
冷死:0.8 寒冷:0.5 冷:0.25 冷清:0.5 冷淡:0.6 冷漠:0.6 冷落:0.6 冷冰冰:0.5 心冷:0.8 冷场:0.4
下雨:0.2 阴天:0.2 潮湿:0.3 湿透了:0.5 脏:0.5 脏乱:0.6 脏兮兮:0.5 脏话:0.5 弄脏:0.5
乱:0.35 混乱:0.6 慌乱:0.6 忙乱:0.5 错乱:0.5 紊乱:0.4 乱糟糟:0.7 乱七八糟:0.7 胡思乱想:0.5
乱花钱:0.4 乱世:0.5 乱套:0.6 乱成一团:0.8 太忙:0.7 好忙:0.7 很忙:0.7 忙死:0.8 忙死了:0.9
忙坏了:0.8 忙不过来:0.8 忙得不可开交:0.8 忙碌:0.2 太贵:0.7 好贵:0.7 贵死:0.8 很贵:0.7 昂贵:0.3
没钱:0.7 穷死了:0.8 穷困:0.8 贫穷:0.7 破财:0.7 亏了:0.5 太亏:0.7 好亏:0.7 被坑:0.8 坑人:0.7
骗:0.6 被骗:0.9 骗子:0.7 欺骗:0.8 诈骗:0.8 骗人:0.7
失败:0.9 搞砸:1.0 搞砸了:1.1 考砸:1.0 考砸了:1.1 挂科:1.3 挂科了:1.3 补考:0.7 重修:0.9
没考好:0.9 没通过:0.8 没选上:0.8 落选:0.8 不及格:1.0 没及格:1.0 没做好:0.7 做错:0.5 做错了:0.6
答错:0.5 答错了:0.6 弄错:0.5 错:0.4 错怪:0.5 错误:0.5 错过:0.6 错失:0.6 错过机会:0.7 后悔:0.7
内疚:0.8 自责:0.9 羞愧:0.8 愧疚:0.8 遗憾:0.6 可惜:0.5 懊恼:0.8 悔恨:0.9 丢脸:0.7 丢人:0.7
出丑:0.7 社死:0.8 尴尬:0.5 难堪:0.7 狼狈:0.6 出糗:0.6 自卑:0.9 不自信:0.7 自我怀疑:0.8
怀疑自己:0.8 否定自己:0.9 看不起自己:0.9 觉得自己很差:0.9 觉得自己很失败:1.0 一无是处:1.0
一无所有:0.8 没用:0.7 废物:0.8 废柴:0.6 垃圾:0.7 笨蛋:0.4 笨:0.5 笨死了:0.8 太笨:0.7 笨拙:0.4
笨手笨脚:0.5 傻眼:0.5 傻掉:0.6 懒:0.3 懒惰:0.5 懒散:0.5 偷懒:0.4 懒得:0.3 好懒:0.5 懒癌:0.5
拖延:0.6 拖延症:0.6 浪费时间:0.7 效率低:0.6 学不进去:0.9 看不进去:0.9 听不懂:0.8 没听懂:0.8
看不懂:0.8 学不会:0.8 没学会:0.8 搞不懂:0.6 没搞懂:0.6 背不完:0.8 复习不完:0.9 做不完:0.8
写不完:0.8 没完成:0.8 没写完:0.8 没做完:0.8 来不及:0.7 赶不上:0.6 迟到:0.5 迟到了:0.6 被扣分:0.7
扣分:0.5 忘带:0.6 忘了带:0.6 忘交:0.6 没交:0.6 迷路:0.6 丢东西:0.8 丢了东西:0.9 摔跤:0.7
摔倒:0.7 摔坏:0.7 受伤:0.8 病了:0.6 生病:0.8 感冒:0.6 发烧:0.8 头疼:0.7 头痛:0.7 肚子疼:0.7
胃疼:0.7 疼痛:0.7 酸痛:0.5 好疼:0.7 很疼:0.7 太疼:0.7 疼死:0.8 疼死了:0.9 痛死:0.8 痛死了:0.9
伤口:0.5 伤胃:0.4 伤身:0.5 伤神:0.4 伤感情:0.6 伤自尊:0.7 伤不起:0.6 疲惫:0.9 疲劳:0.8 疲倦:0.8
累:0.8 好累:0.9 很累:0.9 太累:0.9 累死:0.9 累死了:1.0 累坏:0.8 累坏了:0.9 筋疲力尽:1.0
精疲力尽:1.0 身心俱疲:1.1 困:0.6 很困:0.7 好困:0.7 困死:0.8 困倦:0.7 困意:0.5 失眠:0.9
睡不着:0.8 没睡好:0.7 做噩梦:0.8 噩梦:0.8 熬夜:0.6 没精神:0.7 没动力:0.8 提不起劲:0.8 不想动:0.5
什么都不想做:0.8 想放弃:0.8 放弃了:0.7 摆烂:0.6 开摆:0.6 咸鱼:0.4 丧:0.6 丧气:0.7 内耗:0.8
精神内耗:1.0 心气没了:0.8 饿了:0.35 好饿:0.5 饿死:0.6 饿肚子:0.5 吃不下:0.7 没胃口:0.7
想吐:0.7 头晕:0.6 晕车:0.4 晕倒:0.8 晕死:0.8 无聊:0.6 没意思:0.6 没有意思:0.7 没什么意思:0.7
没劲:0.5 无趣:0.5 没趣:0.5 不怎么样:0.5 不好:0.4 不太好:0.5 不够好:0.5 不太好受:0.8 不好受:0.8
不好过:0.7 不太好过:0.8 不行:0.6 行不通:0.7 不太行:0.5 一塌糊涂:0.9
倒霉:0.8 倒霉透顶:1.0 水逆:0.6 不顺:0.7 不顺利:0.8 糟糕:0.9 糟透了:1.0 一团糟:1.0 完蛋:0.9
完蛋了:1.0 坏了:0.6 坏掉了:0.8 裂开:0.7 心态崩了:1.0 心态爆炸:1.0 麻了:0.7 寄了:0.7 难:0.45
难吃:0.8 难喝:0.7 难看:0.6 难听:0.6 难闻:0.6 难办:0.5 难搞:0.6 难熬:0.8 难缠:0.5 难为:0.5
难为情:0.7 为难:0.5 困难:0.6 艰难:0.7 难题:0.4 难处:0.4 受难:0.9 灾难:0.8 遇难:0.9 空难:0.9
危难:0.7 患难:0.5 差:0.45 很差:0.8 太差:0.8 好差:0.8 差劲:0.8 质量差:0.7 成绩差:0.7 差距:0.4
差评:0.6 差池:0.5 落差:0.5 哭:0.8 哭不出来:0.8 欲哭无泪:0.9 哭穷:0.4 哭诉:0.5
哭喊:0.5 哭声:0.3 哭丧:0.6 可笑:0.4 嘲笑:0.8 取笑:0.7 讥笑:0.7 耻笑:0.7 冷笑:0.5 笑里藏刀:0.8
爱莫能助:0.4 爱哭:0.4 爱管闲事:0.4 丑八怪:0.6 不以为然:0.4 不屑一顾:0.6 不合时宜:0.4 不闻不问:0.5
想死:1.5 不想活:2.0 活着没意思:2.0 活着没有意思:2.0 自杀:3.0 轻生:3.0 结束生命:3.0 活不下去:2.0
伤害自己:2.0 自残:2.0 死亡:0.8 去世:0.8 离世:0.9 死心:0.7 死板:0.4 死气沉沉:0.7 死撑:0.5
死掉:0.9 要死了:0.5 急死了:0.9 饿死了:0.7 哭死了:0.8
sad:0.8 unhappy:0.9 depressed:1.0 anxious:0.8 stressed:0.8 angry:0.9 annoyed:0.6 tired:0.7
exhausted:1.0 awful:1.0 terrible:1.0 bad:0.6 worse:0.7 worst:1.0 hate:0.9 hated:0.9 cry:0.8
cried:0.9 crying:0.9 pain:0.7 painful:0.8 lonely:0.8 fail:0.8 failed:0.9 failure:0.9 sorry:0.3
worried:0.7 worry:0.6 afraid:0.8 scared:0.8 fear:0.8 boring:0.4 bored:0.5 sick:0.6 hurt:0.7
hurts:0.7 broken:0.7 disappointed:0.9 disappointment:0.9 hopeless:1.2 helpless:0.8 guilty:0.7
shame:0.7 regret:0.6 ugly:0.6 stupid:0.6 dumb:0.5 annoying:0.7 frustrated:0.8 frustrating:0.8
miserable:1.1 suffering:0.9 suicidal:3.0 suicide:3.0
`;

  /* 中性短语：用于屏蔽会误命中的子串，或避免把非情绪名词/动词当成情绪词。 */
  const NEUTRAL_SPEC = `
不但 非但 但愿 但凡 爱好 爱情 爱人 爱国 爱吃 爱睡 爱玩 爱看 爱听 爱说 爱面子
笑话 冷笑话 玩笑 见笑 说笑 嬉笑 笑场 笑点 笑柄
哪怕 差点 差点儿 差点没 差点儿没 差不多 出差 时差 差别 差价 差事 差遣 差使 差役 差速 误差
偏差 差异 相差 差额 公差 温差 反差 难得 难怪 难道 难度 难免 难说 难保 难兄难弟 难分难舍
冷静 冷门 冷饮 冷水 冷空气 冷幽默 冷藏 冷冻 冷风 冷知识 冷面 冷色 冷色系 冷却
甜品 甜点 甜食 甜菜 甜筒 甜面酱 甜言蜜语 暖气 暖宝宝 暖场 暖色 暖风 暖色调
苦瓜 苦咖啡 苦味 苦心 积累 累计 累加 累累 累及 乱码 错别字 交错 错综 错综复杂 认错 改错
错题 差错 错落 错愕 错觉 错位 错开 丑小鸭 不好说 不妨 不免
不管 不论 不仅 不只 不止 不光 不单 不独 不特 不少 不久 不时 不断 不同 不然 要不 不如 不料
不意 不期 不虞 不得不 不能不 不愧 不愧为 不自觉 不自觉地 不知不觉 不约而同 不经意 不经意间
不觉 不觉间 不知 不知道 不消 不失为 不得了 不紧不慢 不折不扣 不以为意 不顾 不等 不至于 不尽然 不无
`;

  const DEGREE_SPEC = `
极其:2.0 极为:1.9 极度:1.9 无比:1.8 超级:1.8 非常:1.8 特别:1.6 十分:1.7 太:1.7 过于:1.6
太过:1.7 最:1.8 最为:1.8 更:1.25 更加:1.3 更为:1.3 越来越:1.2 愈发:1.3 越发:1.3 相当:1.4
格外:1.6 分外:1.5 异常:1.6 彻底:1.25 完全:1.25 简直:1.5 真是:1.3 真:1.3 很:1.4 蛮:1.2 挺:1.2
好:1.15 颇:1.3 颇为:1.3 较为:0.8 比较:0.8 较:0.8 稍微:0.5 稍稍:0.5 略微:0.5 略:0.5 略略:0.5
有点:0.6 有点儿:0.6 有些:0.6 有一点:0.6 有一点儿:0.6 有点点:0.5 一点点:0.5 尤为:1.5 尤其:1.5
着实:1.4 实在:1.2 多么:1.6 何等:1.5 甚是:1.5 甚为:1.5 甚:1.5 不由得:1.2 不禁:1.2 忍不住:1.2
不由自主:1.1
`;

  const STOP_SPEC = `
也 都 就 才 便 又 还 还是 然后 所以 因为 如果 虽然 尽管 即使 只要 只有 无论 不管 而且 并且
而 只是 后来 于是 接着 终于 果然 居然 竟然 其实 当然 也许 可能 应该 大概 或许 必须 一定 总是
经常 偶尔 一直 今天 昨天 现在 刚才 当时 最近 以后 以前 同时 与此同时 不过 可是 但是
`;

  const TRANSPARENT_SPEC = `
觉得 感到 感觉 认为 以为 希望 想 会 能 可以 敢 要 自己 相信 让 使 令 他 她 它 他们 她们 我们
你们 我 你 大家 这 那 这个 那个 这些 那些 这样 那样 一天
`;

  const EMOJI_SPEC = {
    '😊': 0.9, '😄': 1.0, '😁': 0.9, '😆': 0.9, '😃': 0.9, '🙂': 0.6, '😀': 0.8, '🥰': 1.0,
    '😍': 0.9, '🤩': 0.9, '😘': 0.8, '🥳': 0.9, '😎': 0.5, '🤗': 0.8, '😌': 0.4, '😇': 0.6,
    '🌻': 0.4, '🍀': 0.5, '🎉': 0.8, '🎁': 0.5, '✨': 0.5, '🌈': 0.5, '☀': 0.4, '☀️': 0.4,
    '❤': 0.7, '❤️': 0.7, '💕': 0.7, '👍': 0.6, '👏': 0.5, '💪': 0.4, '😂': 0.7, '🤣': 0.8,
    '😢': -0.9, '😭': -1.0, '😔': -0.8, '😞': -0.9, '😟': -0.7, '😣': -0.8, '😖': -0.8,
    '😫': -0.8, '😩': -0.8, '😤': -0.7, '😡': -1.0, '🤬': -1.0, '😰': -0.7, '😥': -0.7,
    '😓': -0.6, '😪': -0.6, '🥱': -0.3, '😵': -0.7, '🤯': -0.6, '😬': -0.5, '🙁': -0.6,
    '😕': -0.5, '😒': -0.6, '🙄': -0.4, '😑': -0.3, '💔': -1.2, '🌧': -0.4, '🌧️': -0.4,
    '😨': -0.8, '😱': -0.9, '😖': -0.8, '🥲': -0.4, '😭': -1.0
  };

  /* ============================================================
   * 2. 解析词典
   * ============================================================ */

  function parseWordSpec(spec) {
    const out = [];
    const tokens = String(spec).trim().split(/\s+/);
    for (const token of tokens) {
      if (!token) continue;
      const idx = token.lastIndexOf(':');
      if (idx <= 0) throw new Error('无效的词典项: ' + token);
      const word = token.slice(0, idx).toLowerCase();
      const value = Number(token.slice(idx + 1));
      if (!word || !Number.isFinite(value)) throw new Error('无效的词典项: ' + token);
      out.push({ word, value });
    }
    return out;
  }

  function parseList(spec) {
    return String(spec).trim().split(/\s+/).filter(Boolean);
  }

  const LEXICON = new Map();
  const duplicates = [];

  function addLexiconWord(word, weight, polarity) {
    const key = word.toLowerCase();
    if (LEXICON.has(key)) {
      // 重复词不会让应用崩溃，但测试会要求 duplicates 为空。
      duplicates.push({ word: key, previous: LEXICON.get(key), next: { weight, polarity } });
      return;
    }
    LEXICON.set(key, { word: key, weight, polarity });
  }

  for (const item of parseWordSpec(POSITIVE_SPEC)) addLexiconWord(item.word, item.value, 1);
  for (const item of parseWordSpec(NEGATIVE_SPEC)) addLexiconWord(item.word, item.value, -1);
  for (const word of parseList(NEUTRAL_SPEC)) addLexiconWord(word, 0, 0);

  const LEXICON_ENTRIES = Array.from(LEXICON.values())
    .sort((a, b) => b.word.length - a.word.length || a.word.localeCompare(b.word));

  const BY_FIRST = new Map();
  for (const entry of LEXICON_ENTRIES) {
    const first = entry.word[0];
    if (!BY_FIRST.has(first)) BY_FIRST.set(first, []);
    BY_FIRST.get(first).push(entry);
  }

  const EMOJI_ENTRIES = Object.keys(EMOJI_SPEC)
    .map((emoji) => ({ emoji, weight: EMOJI_SPEC[emoji], polarity: EMOJI_SPEC[emoji] >= 0 ? 1 : -1 }))
    .sort((a, b) => b.emoji.length - a.emoji.length);
  const EMOJI_BY_FIRST = new Map();
  for (const entry of EMOJI_ENTRIES) {
    const first = entry.emoji[0];
    if (!EMOJI_BY_FIRST.has(first)) EMOJI_BY_FIRST.set(first, []);
    EMOJI_BY_FIRST.get(first).push(entry);
  }

  /* ---------- 前缀修饰词（反向匹配） ---------- */

  const prefixTokens = [];
  const prefixDuplicates = [];

  function addPrefixTokens(spec, type) {
    const items = type === 'deg'
      ? parseWordSpec(spec)
      : parseList(spec).map((word) => ({ word: word.toLowerCase(), value: 1 }));
    for (const item of items) {
      if (prefixTokens.some((t) => t.word === item.word)) {
        prefixDuplicates.push({ word: item.word, type });
        continue;
      }
      prefixTokens.push({ word: item.word, type, value: item.value });
    }
  }

  addPrefixTokens(`
不 没 没有 没能 未能 未曾 未 无法 无从 毫无 不再 不够 不太 不很 不大 不怎么 不那么 没那么 没有那么
没有很 没有太 没有特别 没有非常 没有这么 没有这样 不是 不是很 不是太 不是特别 不是非常 不是那么
不是这么 并不是 并非 未必 不见得 不一定 不算 不算太 不算很 绝不 决不 从不 从未 从来不 从来没
别 勿 莫 毫不 难以 难于 不能 不会 不要 不敢 不想 不愿 不可以 不可能 不肯 不许 不该 不必 不用
无须 无需 还未 尚未 并未 还没 还没有 几乎不 远不 当然不 未尝 不曾 没什么
`, 'neg');

  addPrefixTokens(DEGREE_SPEC, 'deg');
  addPrefixTokens(STOP_SPEC, 'stop');
  addPrefixTokens(TRANSPARENT_SPEC, 'transparent');

  // 同一后缀字符上的词，按长度从长到短匹配；确保"不是很"先于"很"。
  const PREFIX_BY_END = new Map();
  for (const token of prefixTokens) {
    const last = token.word[token.word.length - 1];
    if (!PREFIX_BY_END.has(last)) PREFIX_BY_END.set(last, []);
    PREFIX_BY_END.get(last).push(token);
  }
  for (const list of PREFIX_BY_END.values()) {
    list.sort((a, b) => b.word.length - a.word.length);
  }

  /* ============================================================
   * 3. 文本解析
   * ============================================================ */

  const SENTENCE_END = new Set(['。', '！', '？', '!', '?', '\n', '；', ';']);
  const PUNCT_BREAK = new Set(['，', '。', '！', '？', '；', '：', ',', '.', '!', '?', ';', ':', '、', '\n', '\r', '\t']);

  function normalizeText(text) {
    return typeof text === 'string' ? text.replace(/\r\n?/g, '\n').replace(/\u3000/g, ' ') : '';
  }

  function isAsciiWord(word) {
    return /^[a-z]+$/.test(word);
  }

  function asciiBoundaryOk(text, index, word) {
    const before = index > 0 ? text[index - 1] : '';
    const after = index + word.length < text.length ? text[index + word.length] : '';
    return !/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after);
  }

  function matchEmoji(text, index) {
    const candidates = EMOJI_BY_FIRST.get(text[index]);
    if (!candidates) return null;
    for (const entry of candidates) {
      if (text.startsWith(entry.emoji, index)) return entry;
    }
    return null;
  }

  function matchContrast(text, index) {
    const rest = text.slice(index);
    const tokens = ['但是', '可是', '然而', '不过', '但', '却'];
    for (const token of tokens) {
      if (!rest.startsWith(token)) continue;
      // 保护"不但 / 非但 / 但愿 / 但凡"，以及"冷却 / 忘却"之类的"却"。
      if (token === '但') {
        const prev = text[index - 1] || '';
        const next = text[index + 1] || '';
        if (prev === '不' || next === '愿' || next === '凡') continue;
      }
      if (token === '却') {
        const prev = text[index - 1] || '';
        if ('冷忘退推了失抛'.includes(prev)) continue;
      }
      return token;
    }
    return null;
  }

  function parsePrefixModifiers(prefix) {
    let end = prefix.length;
    let negCount = 0;
    let degree = 1;
    const modifiers = [];
    let guard = 0;

    while (end > 0 && guard < 200) {
      guard += 1;
      while (end > 0 && /\s/.test(prefix[end - 1])) end -= 1;
      if (end === 0) break;

      const candidates = PREFIX_BY_END.get(prefix[end - 1]);
      let matched = null;
      if (candidates) {
        for (const token of candidates) {
          const start = end - token.word.length;
          if (start >= 0 && prefix.slice(start, end) === token.word) {
            matched = token;
            break;
          }
        }
      }
      if (!matched) break;
      if (matched.type === 'stop') break;

      end -= matched.word.length;
      if (matched.type === 'neg') {
        negCount += 1;
        modifiers.push({ type: 'neg', word: matched.word });
      } else if (matched.type === 'deg') {
        degree *= matched.value;
        modifiers.push({ type: 'deg', word: matched.word, value: matched.value });
      } else if (matched.type === 'transparent') {
        modifiers.push({ type: 'transparent', word: matched.word });
      }
    }

    return {
      negated: negCount % 2 === 1,
      negCount,
      degree: Math.min(2.5, Math.max(0.25, degree)),
      modifiers
    };
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function analyze(text) {
    const source = normalizeText(text);
    const lower = source.toLowerCase();
    const hits = [];
    let contrastBoost = 1;
    let lastTokenEnd = 0;
    let i = 0;

    while (i < lower.length) {
      const ch = source[i];

      if (PUNCT_BREAK.has(ch)) {
        if (SENTENCE_END.has(ch)) contrastBoost = 1;
        lastTokenEnd = i + ch.length;
        i += ch.length;
        continue;
      }

      const contrast = matchContrast(lower, i);
      if (contrast) {
        contrastBoost = 1.5;
        lastTokenEnd = i + contrast.length;
        i += contrast.length;
        continue;
      }

      const emoji = matchEmoji(source, i);
      if (emoji) {
        const prefixText = lower.slice(lastTokenEnd, i);
        const prefix = parsePrefixModifiers(prefixText);
        const negated = prefix.negated;
        const contribution = emoji.weight * (negated ? -1 : 1) * (negated ? 0.85 : 1) * prefix.degree * contrastBoost;
        hits.push({
          word: emoji.emoji,
          weight: emoji.weight,
          polarity: emoji.polarity,
          negated,
          negCount: prefix.negCount,
          degree: prefix.degree,
          contrast: contrastBoost,
          modifiers: prefix.modifiers,
          contribution,
          position: i
        });
        lastTokenEnd = i + emoji.emoji.length;
        i += emoji.emoji.length;
        continue;
      }

      const candidates = BY_FIRST.get(lower[i]);
      let matched = null;
      if (candidates) {
        for (const entry of candidates) {
          if (!lower.startsWith(entry.word, i)) continue;
          if (isAsciiWord(entry.word) && !asciiBoundaryOk(lower, i, entry.word)) continue;
          matched = entry;
          break;
        }
      }

      if (matched) {
        if (matched.polarity !== 0) {
          const prefixText = lower.slice(lastTokenEnd, i);
          const prefix = parsePrefixModifiers(prefixText);
          const negated = prefix.negated;
          const contribution = matched.polarity * matched.weight
            * prefix.degree
            * (negated ? -1 : 1)
            * (negated ? 0.85 : 1)
            * contrastBoost;
          hits.push({
            word: matched.word,
            weight: matched.weight,
            polarity: matched.polarity,
            negated,
            negCount: prefix.negCount,
            degree: prefix.degree,
            contrast: contrastBoost,
            modifiers: prefix.modifiers,
            contribution,
            position: i
          });
        }
        lastTokenEnd = i + matched.word.length;
        i += matched.word.length;
        continue;
      }

      // 未命中词汇：按码点前进。不更新 lastTokenEnd，这样目标词前的修饰语仍在窗口中。
      const codePoint = source.codePointAt(i);
      i += codePoint > 0xFFFF ? 2 : 1;
    }

    const score = round2(hits.reduce((sum, hit) => sum + hit.contribution, 0));
    let sentiment = 'neutral';
    if (score >= NEUTRAL_BAND) sentiment = 'positive';
    else if (score <= -NEUTRAL_BAND) sentiment = 'negative';

    const uniqueKeywords = [];
    const seen = new Set();
    const sortedHits = hits.slice().sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
    for (const hit of sortedHits) {
      if (seen.has(hit.word)) continue;
      seen.add(hit.word);
      uniqueKeywords.push(hit.word);
      if (uniqueKeywords.length >= 8) break;
    }

    const positiveHits = hits.filter((hit) => hit.contribution > 0);
    const negativeHits = hits.filter((hit) => hit.contribution < 0);
    const negatedHits = hits.filter((hit) => hit.negated);
    const degreeHits = hits.filter((hit) => Math.abs(hit.degree - 1) > 0.01);
    const contrastHits = hits.filter((hit) => hit.contrast > 1);

    let summary;
    if (!hits.length) {
      summary = '没有识别到明显的情绪词，先按中性记录。';
    } else {
      const pieces = [];
      if (positiveHits.length) pieces.push('正向线索 ' + positiveHits.length + ' 个');
      if (negativeHits.length) pieces.push('负向线索 ' + negativeHits.length + ' 个');
      summary = '识别到' + pieces.join('、') + '，综合判断为' + LABEL[sentiment] + '。';
    }

    const explanationParts = [];
    if (hits.length) explanationParts.push('共命中 ' + hits.length + ' 个情绪词或表情');
    if (negatedHits.length) {
      const words = Array.from(new Set(negatedHits.map((hit) => hit.word))).slice(0, 4);
      explanationParts.push('「' + words.join('、') + '」前有否定词，情绪方向已反转');
    }
    if (degreeHits.length) {
      const words = Array.from(new Set(degreeHits.flatMap((hit) => hit.modifiers.filter((m) => m.type === 'deg').map((m) => m.word)))).slice(0, 4);
      if (words.length) explanationParts.push('程度词「' + words.join('、') + '」调整了强度');
    }
    if (contrastHits.length) explanationParts.push('转折词之后的内容权重提高');
    const explanation = explanationParts.length
      ? explanationParts.join('；') + '；综合得分 ' + (score >= 0 ? '+' : '') + score.toFixed(2) + '，判为' + LABEL[sentiment] + '。'
      : '暂时没有命中情绪词，综合得分 0.00，判为中性。';

    const crisis = hasCrisisSignal(source);

    return {
      version: VERSION,
      sentiment,
      label: LABEL[sentiment],
      score,
      normalized: round2(Math.tanh(score / 3)),
      keywords: uniqueKeywords,
      hits,
      summary,
      explanation,
      crisis,
      charCount: source.length
    };
  }

  function hasCrisisSignal(text) {
    const source = normalizeText(text);
    const pattern = /(?:自杀|轻生|不想活|活不下去|结束生命|伤害自己|自残|活着没(?:有)?意思|想死(?!你|他|她|它|您|我)|suicide|suicidal|kill\s*myself)/i;
    return pattern.test(source);
  }

  function normalizeScore(score) {
    return Math.tanh(Number(score) / 3);
  }

  function getStats() {
    const pos = LEXICON_ENTRIES.filter((e) => e.polarity > 0).length;
    const neg = LEXICON_ENTRIES.filter((e) => e.polarity < 0).length;
    const neutral = LEXICON_ENTRIES.filter((e) => e.polarity === 0).length;
    return {
      version: VERSION,
      positiveWords: pos,
      negativeWords: neg,
      neutralWords: neutral,
      emojiCount: EMOJI_ENTRIES.length,
      prefixTokenCount: prefixTokens.length,
      duplicates,
      prefixDuplicates
    };
  }

  return {
    version: VERSION,
    labels: LABEL,
    analyze,
    hasCrisisSignal,
    normalizeScore,
    getStats,
    // 供测试检查
    _internals: { LEXICON_ENTRIES, prefixTokens, PREFIX_BY_END, BY_FIRST }
  };
});
