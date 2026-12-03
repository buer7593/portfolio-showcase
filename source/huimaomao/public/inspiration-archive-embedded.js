'use strict';

const categories=[{"name":"商品精修与渲染","desc":"产品主图 · 场景合成 · 材质表现","domain":"ecommerce","ids":[1,2,3,4]},{"name":"服饰与鞋履","desc":"穿搭换装 · 平铺展示 · 鞋类主图","domain":"ecommerce","ids":[5,6,7]},{"name":"美妆与个护","desc":"口红 · 精华 · 面霜 · 面膜","domain":"ecommerce","ids":[8,9]},{"name":"食品与饮料","desc":"饮品包装 · 清凉氛围 · 食欲表达","domain":"ecommerce","ids":[10]},{"name":"珠宝与腕表","desc":"微距细节 · 贵重材质 · 精密工艺","domain":"ecommerce","ids":[11,12]},{"name":"数码与家居","desc":"3C 数码 · 家电 · 家具 · 家居饰品","domain":"ecommerce","ids":[13,14,15,16]},{"name":"生活与出行","desc":"宠物 · 母婴 · 运动户外 · 汽车用品","domain":"ecommerce","ids":[17,18,19,20]},{"name":"艺术海报","desc":"几何重构 · 角色水彩 · 海报排版","domain":"graphic","ids":[21,73]},{"name":"落地页","desc":"品牌展示 · 产品介绍 · 转化入口","domain":"ui","ids":[25,27,28,36,37,49]},{"name":"仪表盘","desc":"数据 · 趋势 · 日程与进度","domain":"ui","ids":[32,46,53,58,61,62,63]},{"name":"博客","desc":"文章 · 归档 · 阅读体验","domain":"ui","ids":[23,24,29,30,31,38,41]},{"name":"作品集","desc":"个人档案 · 案例 · 作品画廊","domain":"ui","ids":[22,33,34,35,43]},{"name":"SaaS 与定价","desc":"软件服务 · 订阅 · 套餐定价","domain":"ui","ids":[26,39,45]},{"name":"电商界面","desc":"商品与房源 · 价格 · 购物入口","domain":"ui","ids":[40,60]},{"name":"管理界面","desc":"用户 · 文件 · 邮件 · 设置","domain":"ui","ids":[42,48,51,54]},{"name":"认证","desc":"登录 · 注册 · 密码恢复","domain":"ui","ids":[44]},{"name":"文档","desc":"文档 · 导航 · 代码内容","domain":"ui","ids":[47]},{"name":"社交","desc":"信息流 · 内容互动","domain":"ui","ids":[50]},{"name":"通讯","desc":"会话 · 聊天 · 消息输入","domain":"ui","ids":[52]},{"name":"媒体","desc":"音乐播放 · 媒体控制","domain":"ui","ids":[55]},{"name":"生活服务","desc":"食谱 · 旅行预订","domain":"ui","ids":[56,57]},{"name":"教育","desc":"课程 · 学习内容","domain":"ui","ids":[59]},{"name":"角色服装设计","desc":"奇幻裙装 · 结构与层叠 · 面料与装饰","domain":"game","ids":[64,65,66,67,68]},{"name":"头像设计","desc":"极简机器人 · Q 版矢量头像","domain":"graphic","ids":[69,70]},{"name":"插画风格转换","desc":"原图转草稿平涂 → 平涂转日系半写实","domain":"graphic","workflow":"illustration","ids":[72,71]},{"name":"演示稿制作","desc":"页序策划 · 视觉样例 · HTML 与 PDF 导出","domain":"tools","ids":[74]}];
const domains=[{"key":"game","name":"游戏美术","ids":[64,65,66,67,68],"basis":"以游戏制作为目的，明确涉及角色、场景、道具、贴图、UI、特效、概念设计或引擎资产要求。","note":"已收录 5 条奇幻裙装提示词，服务于游戏角色服装设定与概念设计；每条配有 AI 生成参考图，非官方图。"},{"key":"graphic","name":"平面设计","ids":[21,73,69,70,72,71],"basis":"以视觉传达和画面表现为目的，包含艺术海报、头像设计与插画风格转换。","note":"艺术海报收录几何重构与白底水彩角色海报；头像设计收录两种机器人头像方案，插画风格转换分为原图转草稿平涂、平涂转日系半写实两步。"},{"key":"ui","name":"UI 模板","ids":[22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63],"basis":"可预览、可下载的 UI 页面模板与完整开源项目，按界面功能分组。","note":"StyleKit 目录 42 项全部收录：37 个官方独立模板源码包、5 个上游项目快照；41 张官方参考图、1 张官方页面离线渲染截图。子类按主类型统计，每个模板只出现一次；定价页归入 SaaS。"},{"key":"ecommerce","name":"电商","ids":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20],"basis":"以商品销售展示为目的，用于商品主图、详情页、广告、测款或消费场景展示。","note":"原编号 01–20 全部归入电商；“3D 渲染”“科技光效”“电竞外设”描述的是商品表现方式或商品类型，不能据此归入游戏美术。"},{"key":"tools","name":"创作工具","ids":[74],"basis":"支持创作流程的实用工具，包括演示稿策划、设计和交付。","note":"宇苹果是一套开源演示稿 Skill，适合已有材料的提案、分享和业务介绍。"}];

function readData(id) {
  try {
    return JSON.parse(document.getElementById(id).textContent);
  } catch (error) {
    throw new Error('资料数据无法解析（' + id + '）', {cause: error});
  }
}

function runArchiveStep(step) {
  try {
    step();
  } catch (error) {
    const message = '画廊装载失败，请刷新页面重试。' + (error.cause ? ' ' + error.message : '');
    const groups = document.getElementById('groups');
    const status = document.getElementById('archive-load-status');
    const featuredStatus = document.getElementById('featured-load-status');
    groups?.setAttribute('aria-busy', 'false');
    if (status) {
      status.textContent = message;
      status.setAttribute('role', 'alert');
      status.hidden = false;
      groups.prepend(status);
    }
    if (featuredStatus?.isConnected) featuredStatus.textContent = message;
    console.error('灵感存档装载失败', error);
  }
}

function initializeArchive() {
const archiveSidebar= (() => {
  const nav = document.getElementById('nav');
  const header = nav.closest('.topbar');
  const subnav = document.getElementById('subnav');
  const filters = [...nav.querySelectorAll('[data-filter]')];
  const anchors = [...document.querySelectorAll('#subnav a, .supplement-link')];

  function updateOffset() {
    const top = parseFloat(getComputedStyle(header).top) || 0;
    document.documentElement.style.setProperty('--anchor-offset', (header.offsetHeight + top + 14) + 'px');
  }
  new ResizeObserver(updateOffset).observe(header);

  function select(domain, anchor) {
    subnav.hidden = !domains.some(group => group.key === domain);
    for (const group of domains) {
      document.getElementById('nav-' + group.key).hidden = group.key !== domain;
    }
    for (const button of filters) {
      button.setAttribute('aria-pressed', String(button.dataset.filter === domain));
    }
    for (const link of anchors) {
      if (link.getAttribute('href') === anchor) {
        link.setAttribute('aria-current', 'location');
        if (subnav.contains(link)) link.scrollIntoView({block:'nearest', inline:'nearest', container:'nearest'});
      } else {
        link.removeAttribute('aria-current');
      }
    }
    updateOffset();
  }

  function connect(navigateTo) {
    function follow(event) {
      const item = event.target.closest('[data-filter], a[href^="#"]');
      if (!item || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const domain = item.dataset.filter;
      const hash = domain === 'all' ? '#library' : domain ? '#domain-' + domain : item.getAttribute('href');
      navigateTo(hash);
    }
    nav.addEventListener('click', follow);
    subnav.addEventListener('click', follow);
    document.querySelector('.supplement-link').addEventListener('click', follow);
  }
  return {subnav, select, connect};
})();

const prompts=[
{id:1,title:'白底图精修提示词',source:2,text:'产品置于纯白无影背景，主体居中，边缘干净利落，完整保留原始结构、比例与细节。采用大面积柔光箱照明，高光过渡柔和，阴影极淡且自然落地。金属件提亮但不过曝，玻璃通透不发灰，塑料哑光不油腻。彻底清除指纹、灰尘、划痕、毛絮与瑕疵，让产品呈现全新状态。色温控制在五千六百开尔文，亮度均匀，对比适中，锐度清晰。输出电商白底主图，适合淘宝京东拼多多亚马逊等平台，画面无杂物，无多余投影，无抠图痕迹，满足平台规范并提升点击率。'},
{id:2,title:'主图场景融合提示词',source:2,text:'把产品放进真实生活场景，保持产品位置、透视和细节不变。重新设定环境光，让产品高光、阴影、色温与环境完全一致。桌面反射、地面倒影、背景虚化自然衔接，去掉生硬抠图边，消除视觉接缝。融合元素不抢主体，暖调家居氛围，光线从左上方进入，阴影柔和，产品质感突出。适合详情页首图与信息流广告，画面真实，无违和，无重影，无悬浮感。整体色调统一，空间层次分明，消费者一眼能感知产品使用场景，从而增强购买欲望。'},
{id:3,title:'产品光效增强提示词',source:2,text:'保留产品原始细节和背景完整，围绕内部机械元件加入橙蓝双色动态光效。橙色代表能量，蓝色代表科技，光带沿结构流动，粒子悬浮，线条拉丝。高饱和，强光晕，暗部深邃，亮部不溢。镜头光斑轻微，背景压暗，主体锐利。适合3C数码、电竟外设、智能硬件主图，呈现酷炫未来感，视觉冲击强。光效不遮挡产品关键结构，不改变原有颜色，不产生噪点，让画面具有强烈科技氛围，提升点击率与转化率。'},
{id:4,title:'3D渲染材质提示词',source:2,text:'产品放在纯白影棚，3D渲染精准还原颜色与材质。玻璃表现通透折射，塑料表现细腻哑光，金属表现拉丝与高光，皮革表现纹理与柔韧。清除指纹、灰尘与瑕疵，产品崭新。光影立体，主光柔和，辅光均匀，轮廓光勾边。提升整体质感和高级感，突出精致细节。符合电商主图标准，适合美妆、珠宝、家电、数码。渲染无噪点，无穿模，无过曝，材质反射准确，颜色不偏，画面干净高级，能够直接用于详情页与广告投放。'},
{id:5,title:'模特换装提示词',source:1,text:'保持模特面部、姿势、体型不变，将服装自然替换为目标款式。布料贴合身体，褶皱随动作变化，领口袖口下摆准确。光源与肤色协调，阴影落在正确位置。保留原背景或替换为简洁影棚。服装颜色不偏，材质清晰，纹理可见。适合服装电商测款、详情页展示、广告图制作。真实自然，无穿模，无违和，无僵硬感。模特气质与服装风格匹配，画面时尚干净，能够快速呈现上身效果，降低退货率并提高转化。'},
{id:6,title:'服装平铺图提示词',source:1,text:'服装平铺于干净背景，版型对称，领口、袖口、下摆、拉链、纽扣细节完整。布料自然垂坠，褶皱少量且真实。柔光照明，颜色准确，纹理清晰，无阴影干扰。背景可选浅灰、米白或品牌色。适合淘宝主图、详情页规格图、跨境电商列表。画面整洁，质感高级，不皱乱，不偏色，不露线头。服装比例真实，不拉伸，不压缩，让消费者清楚看到版型与面料，提升购买信心。'},
{id:7,title:'鞋类白底图提示词',source:1,text:'单只鞋或成对鞋置于纯白背景，角度四分之三侧面，展示鞋头、鞋侧、鞋底、鞋跟。保留皮革纹理、网布孔洞、橡胶纹路。柔光箱照明，高光柔和，阴影淡。清除灰尘、胶水痕、线头与瑕疵。鞋型饱满，立体感强。适合运动鞋、皮鞋、女鞋、童鞋电商主图。清晰锐利，颜色准确，符合平台白底规范。鞋带系法自然，鞋舌不歪，鞋底纹路清晰，整体呈现崭新状态，让消费者快速判断款式与品质。'},
{id:8,title:'美妆口红提示词',source:1,text:'口红置于高级化妆台，膏体切面锐利，外壳金属反光。背景虚化，点缀花瓣、水珠、丝绸。光从侧逆方向来，膏体滋润，颜色饱满。色号准确，不偏色。高光细腻，阴影柔和。适合口红详情页、小红书配图、直播封面。氛围精致，女性向，轻奢，画面干净，主体突出，无杂乱元素。膏体不融化，不裂纹，外壳无指纹，色号与实物一致，让消费者产生强烈试色欲望。'},
{id:9,title:'护肤品提示词',source:3,text:'护肤品瓶身立于水面或石台，水波轻漾，倒影清晰。瓶身玻璃通透，液体色泽真实，泵头塑料哑光。光感清透，冷调或自然调。背景有植物、水汽、光斑。强调补水、修护、纯净。适合精华、面霜、面膜电商图。画面高级，成分感强，不油腻，不假亮，细节锐利，氛围安静。瓶身标签清晰，液体不浑浊，水珠自然，整体传递安全有效与温和护肤的品牌印象。'},
{id:10,title:'食品饮料提示词',source:3,text:'饮料罐或瓶置于冰块、水花、水果之间，水珠凝结，气泡上升。液体颜色真实，包装标签清晰。逆光打透液体，高光闪亮。背景虚化，色彩鲜艳。适合夏季饮品、汽水、果汁、啤酒电商主图。画面冰凉，解渴，动感，水花冻结瞬间，食欲感强，无违和，无过期感。冰块通透，水果新鲜，液体不溢出，标签不遮挡，让消费者立刻产生购买与饮用冲动。'},
{id:11,title:'珠宝首饰提示词',source:3,text:'珠宝放在黑色丝绒或镜面，钻石火彩强烈，金属爪镶清晰。微距镜头，景深极浅，焦点在宝石。灯光多角度，反射细腻，无过曝。背景暗调，光斑柔和。适合钻戒、项链、耳环电商详情页。画面奢华，纯净，高贵，细节锐利，质感真实，无杂质，无划痕。宝石颜色准确，金属无氧化，镶嵌牢固，整体呈现高级珠宝的珍贵感，提升客单价与品牌调性。'},
{id:12,title:'手表提示词',source:3,text:'手表置于岩石、金属或皮革表面，表盘指针清晰，表带纹理可见。玻璃表镜反光自然，金属拉丝细腻。侧光勾勒轮廓，阴影沉稳。适合男士表、女士表、智能手表主图。画面硬朗，精密，高级，时间感强，背景不抢主体，颜色准确，无指纹。表盘刻度清晰，指针位置合理，表带扣合自然，整体呈现精密工艺与可靠品质，吸引注重细节的消费者。'},
{id:13,title:'3C数码提示词',source:4,text:'手机、耳机、键盘、鼠标置于科技感桌面，暗色背景，蓝紫光效。产品边缘发光，屏幕显示纯净画面。金属边框高光，塑料哑光。粒子悬浮，线条流动。适合数码配件电商主图。画面酷炫，未来感，专业，细节清晰，光效不遮主体，无噪点，无杂乱。屏幕内容不侵权，接口清晰，按键完整，整体呈现高性能与科技美学，吸引年轻数码爱好者点击。'},
{id:14,title:'家电提示词',source:4,text:'家电置于现代厨房或客厅，环境整洁，光线明亮。产品材质准确，不锈钢反光，玻璃通透，塑料细腻。阴影自然落地，比例真实。适合冰箱、洗衣机、空气炸锅、吸尘器电商图。画面温馨，实用，高级，空间感强，无多余杂物，色彩协调。家电与家居风格统一，操作面板清晰，容量与尺寸可感知，让消费者快速理解功能与使用场景。'},
{id:15,title:'家具提示词',source:4,text:'家具放在北欧或侘寂空间，木纹清晰，布艺柔软，金属脚纤细。自然光从窗户进入，阴影柔和。构图稳定，透视准确。适合沙发、桌椅、柜子电商主图与详情页。画面舒适，有生活感，材质真实，不变形，不悬浮，不拥挤。家具比例与空间协调，坐垫饱满，抽屉顺滑，整体呈现高品质居家氛围，激发消费者布置灵感与购买意愿。'},
{id:16,title:'家居饰品提示词',source:4,text:'花瓶、摆件、香薰置于木质台面，背景留白，光影斑驳。陶瓷温润，玻璃通透，金属复古。适合家居饰品电商图。画面安静，治愈，高级，色调统一，细节丰富，氛围自然，无杂乱，无廉价感。饰品与光影互动自然，材质纹理清晰，颜色柔和，整体传递生活美学与品味，让消费者愿意为家居氛围买单。'},
{id:17,title:'宠物用品提示词',source:5,text:'宠物窝、玩具、食盆置于温馨家庭角落，宠物毛发柔软，眼神明亮。产品材质安全，颜色柔和。自然光，浅景深。适合宠物电商主图。画面有爱，干净，可信，无毛发杂乱，无污渍，突出产品与宠物互动。宠物表情自然，动作舒适，产品尺寸与宠物匹配，整体传递安全与陪伴感，让宠物主人放心购买。'},
{id:18,title:'母婴用品提示词',source:5,text:'婴儿奶瓶、玩具、推车置于柔和婴儿房，色调奶油，光线柔和。材质安全，细节圆润。适合母婴电商图。画面温暖，安心，纯净，无尖锐，无杂乱。突出呵护感，色彩柔和不刺眼。产品无小零件脱落风险，材质标识清晰，整体传递专业与安心，让新手父母产生信任并快速下单。'},
{id:19,title:'运动户外提示词',source:5,text:'运动装备置于山野、跑道、健身房，动态光线，汗水与水珠。产品材质耐磨，颜色鲜明。适合运动鞋服、水壶、背包电商图。画面有力量，速度感，阳光，健康，背景虚化，主体突出，无违和。运动轨迹与光影结合，产品功能清晰，整体呈现活力与挑战精神，吸引热爱运动的消费者。'},
{id:20,title:'汽车用品提示词',source:5,text:'汽车用品置于车内或车库，金属与皮革质感，光线硬朗。适合脚垫、香薰、记录仪、坐垫电商图。画面专业，干净，科技感，细节清晰，阴影自然，不反光过度，无杂乱。产品与车型匹配，安装位置合理，材质耐用，整体传递品质与安全，让车主愿意为爱车升级。'},
{id:21,title:'抽象几何双分区海报提示词',source:6,context:'这个提示词的审美可真好啊！\n图片教程看图七八，提示词参考：',text:'为上传的图片独立制作一张高级极简海报，不做拼接。上下两部分严格 1:1，各占画面 50%。\n上半部分：保留原图主体身份、结构、姿态、真实质感、自然光影与色彩氛围，仅轻微高级调色，具艺术杂志与展览图像质感；可延展背景适配画幅，不拉伸扭曲改变主体，没有任何文字。\n下半部分：将原图中的主体、轮廓、姿态、空间走势、环境、色彩、光影和视觉重心彻底拆解并重构为现代抽象几何艺术，保留原照的构图记忆与情绪联系，但不残留任何写实摄影区域，不是滤镜或几何覆盖照片。采用包豪斯、瑞士实验平面设计、复古独立艺术杂志与 Risograph 孔版印刷气质。核心几何组合整体缩小约 70%，以约 30% 常规尺度形成精致集中的视觉中心，可依原照重心自由偏移；主体内部保持丰富的大中小层级结构，主体外部保留大面积暖白、米白或象牙白纸面留白。严格禁止矩形、正方形、方块拼贴、棋盘格、矩形网格及由线条围合出的直角框架。仅使用圆形、半圆、圆环、圆弧、扇形、椭圆、三角形、楔形、锥形、弯月形、不规则曲面、开放轮廓、缺口、细直线、虚线、曲线、节点、圆点、轨迹与负空间；所有形体、方向和细节必须源自原照，不添加无关图案。颜色从原照提取，以同色系明度变化建立层次，避免廉价渐变、霓虹色和杂乱高饱和配色。文字加入与照片内容相关、具有真实含义的 1-4 词英文艺术标题，标题由 2 种颜色组成，使用 Edensor 式纤细修长、高对比度衬线字体，自由非对称排版，可横向、纵向或错位、斜体，四周以少量英文辅助文字，不出现乱码、伪英文、水印或商业 Logo。以少量细线、开放圆弧、点阵和结构节点连接主体与留白。纸面具有细腻温暖纤维、轻微 Risograph 颗粒、丝网印刷套印偏差与自然不规则边缘，文字线条保持清晰。'}
];
const samples=readData('sample-assets');
const yuAppleTrial=readData('yu-apple-trial-data');
const yuApplePagesByKey=new Map(yuAppleTrial.pages.map(page=>[page.key,page]));
const illustrationOriginal=readData('illustration-workflow-source');
const illustrationWorkflow=[
  {key:'illustration-original',number:'01',title:'原图',sample:illustrationOriginal},
  {key:'72',number:'02',title:'草稿平涂',sample:samples[72]},
  {key:'71',number:'03',title:'日系半写实成图',sample:samples[71]}
];
const illustrationPreviewByKey=new Map(illustrationWorkflow.map(step=>[step.key,step]));

function previewSample(key) {
  if (key === 'yu-apple-trial') return yuAppleTrial.preview;
  return yuApplePagesByKey.get(key) || illustrationPreviewByKey.get(key)?.sample || samples[Number(key)];
}
const assetFallbackKey = 'hmm_inspiration_asset_fallback_v1';
const assetFallbackTtl = 10 * 60 * 1000;
let preferAssetFallback = false;
try {
  const cached = JSON.parse(sessionStorage.getItem(assetFallbackKey));
  preferAssetFallback = cached?.expiresAt > Date.now();
} catch {}

function assetFallbackUrl(src) {
  if (typeof src !== 'string' || !src.startsWith('/api/inspiration-asset?')) return src;
  return src.includes('fallback=1') ? src : src + '&fallback=1';
}
function resolvedAssetUrl(src) {
  return preferAssetFallback ? assetFallbackUrl(src) : src;
}
function bindAssetImage(image, rawSrc) {
  if (!image) return;
  image.referrerPolicy = 'no-referrer';
  image.dataset.assetSrc = rawSrc || '';
  if (!image.dataset.assetErrorBound) {
    image.dataset.assetErrorBound = '1';
    image.addEventListener('error', () => {
      const baseSrc = image.dataset.assetSrc;
      const fallbackSrc = assetFallbackUrl(baseSrc);
      if (fallbackSrc === baseSrc || image.getAttribute('src') !== baseSrc) return;
      preferAssetFallback = true;
      try {
        sessionStorage.setItem(assetFallbackKey, JSON.stringify({expiresAt: Date.now() + assetFallbackTtl}));
      } catch {}
      image.src = fallbackSrc;
      for (const pending of document.querySelectorAll('img[data-asset-src]')) {
        if (pending.complete && pending.naturalWidth > 0) continue;
        const nextSrc = assetFallbackUrl(pending.dataset.assetSrc);
        if (nextSrc !== pending.getAttribute('src')) pending.src = nextSrc;
      }
    });
  }
  image.src = resolvedAssetUrl(rawSrc || '');
}
const lazyAssetObserver = typeof IntersectionObserver === 'function'
  ? new IntersectionObserver(entries => {
      for (const {target: image, isIntersecting, intersectionRatio} of entries) {
        if (!isIntersecting || intersectionRatio < 0.01 || image.closest('[hidden]')) continue;
        const src = image.dataset.lazyAssetSrc;
        if (!src) continue;
        lazyAssetObserver.unobserve(image);
        delete image.dataset.lazyAssetSrc;
        bindAssetImage(image, src);
      }
    }, {rootMargin: '320px 0px', threshold: 0.01})
  : null;

function refreshLazyAssetImages() {
  if (!lazyAssetObserver) return;
  lazyAssetObserver.takeRecords();
  lazyAssetObserver.disconnect();
  for (const image of groups.querySelectorAll('img[data-lazy-asset-src]')) {
    lazyAssetObserver.observe(image);
  }
}

function assetDownloadUrl(src) {
  if (typeof src !== 'string' || !src.startsWith('/api/inspiration-asset?')) return src;
  let next = assetFallbackUrl(src);
  if (!next.includes('download=1')) next += '&download=1';
  return next;
}
const uiTemplates=readData('ui-template-data');
const gameCostumes=readData('game-costume-data');
const sourcedPrompts=readData('sourced-prompt-data');
const libraryEntries=[...prompts,...uiTemplates,...gameCostumes,...sourcedPrompts];
const byId=new Map(libraryEntries.map(p=>[p.id,p]));
const escapeHtml=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const copyIcon='<svg aria-hidden="true" viewBox="0 0 20 20"><rect x="6" y="6" width="10" height="11"/><path d="M12 6V3H3v11h3"/></svg>';


function renderGameCostumeCard(p,d){
 const sample=samples[p.id];
 return `<article id="prompt-${p.id}" class="card" data-id="${p.id}" data-domain="game"><span id="prompt-xiaoheihe-skirt-${p.originalNumber}" aria-hidden="true"></span><div class="card-top"><span class="prompt-id">裙${p.originalNumber}</span><h4>${escapeHtml(p.title)}</h4><span class="domain-tag">游戏美术</span></div><div class="prompt-label">角色服装设计 / 完整正文</div><figure class="sample generated-reference"><button class="sample-open" type="button" data-preview="${p.id}" aria-label="放大${escapeHtml(p.title)}参考图"><img alt="${escapeHtml(p.title)}：AI 生成参考图，非官方图" decoding="async" width="${sample.width}" height="${sample.height}"></button><figcaption><span>AI 生成参考图 · 非官方图</span><span>点击放大 ↗</span></figcaption></figure><details class="prompt-detail"><summary>展开完整提示词</summary><p class="text">${escapeHtml(p.text).replace(/\n/g,'<br>')}</p></details><details class="demo-subject"><summary>图片来源与说明</summary><p>${escapeHtml(sample.subject)}</p></details><footer class="card-foot"><a class="source" href="${escapeHtml(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">小黑盒原帖 ↗</a><button class="copy" data-copy="${p.id}" aria-label="复制${escapeHtml(p.title)}">${copyIcon}<span>复制全文</span></button></footer></article>`;
}

function renderIllustrationWorkflow(){
  return `<div class="style-workflow" role="group" aria-labelledby="style-workflow-title">
    <h4 id="style-workflow-title">同稿三步对比</h4>
    <div class="style-workflow-grid">${illustrationWorkflow.map(({key,number,title,sample})=>`
      <figure class="sample">
        <button class="sample-open" type="button" data-preview="${key}" aria-label="放大${title}">
          <img alt="${title}：河岸坐姿、粉色折伞与花枝" decoding="async" width="${sample.width}" height="${sample.height}">
        </button>
        <figcaption><strong><span class="section-num">${number}</span>${title}</strong></figcaption>
      </figure>`).join('')}</div>
  </div>`;
}
function renderYuAppleTrial(){
  const preview=yuAppleTrial.preview;
  return `<section class="demo-subject tool-trial" id="yu-apple-trial" aria-labelledby="yu-apple-trial-title">
    <h5 id="yu-apple-trial-title">${escapeHtml(yuAppleTrial.title)}</h5>
    <p>${escapeHtml(yuAppleTrial.description)}</p>
    <figure class="sample generated-reference">
      <button class="sample-open" type="button" data-preview="yu-apple-trial" aria-label="放大本次生成的六页演示稿预览"><img alt="近邻工具图书馆，本次生成的六页演示稿总览" decoding="async" width="${preview.width}" height="${preview.height}"></button>
      <figcaption><span>本次渲染 · 六页总览</span><span>点击放大 ↗</span></figcaption>
    </figure>
    <div class="trial-downloads">${yuAppleTrial.files.map(({src,name,label})=>`<a class="copy" href="${src}" download="${escapeHtml(name)}">${escapeHtml(label)}</a>`).join('')}</div>
    <h6 id="yu-apple-pages-title">单页参考图</h6>
    <div class="trial-page-grid" aria-labelledby="yu-apple-pages-title">${yuAppleTrial.pages.map(({key,page,src,name,width,height})=>`
      <figure class="sample generated-reference">
        <button class="sample-open" type="button" data-preview="${key}" aria-label="放大 ${page}"><img alt="近邻工具图书馆 ${page}" decoding="async" width="${width}" height="${height}"></button>
        <figcaption><strong>${page}</strong><a class="copy" href="${escapeHtml(assetDownloadUrl(src))}" download="${escapeHtml(name)}" aria-label="下载 ${page} WebP">下载 WebP</a></figcaption>
      </figure>`).join('')}</div>
  </section>`;
}
function renderSourcedPromptCard(p,d){
  const sample=samples[p.id], title=escapeHtml(p.title);
  const isTool=p.kind==='sourced-tool';
  return `<article id="prompt-${p.id}" class="card" data-id="${p.id}" data-domain="${d.key}">
    <div class="card-top"><span class="prompt-id">${p.id}</span><h4>${title}</h4><span class="domain-tag ${isTool?'':'graphic'}">${d.name}</span></div>
    ${illustrationPreviewByKey.has(String(p.id))?'':`<figure class="sample generated-reference">
      <button class="sample-open" type="button" data-preview="${p.id}" aria-label="放大${title}参考图"><img alt="${title} · ${escapeHtml(sample.provenance)}" decoding="async" width="${sample.width}" height="${sample.height}"></button>
      <figcaption><span>${escapeHtml(sample.provenance)}</span><span>点击放大 ↗</span></figcaption>
    </figure>`}
    ${p.id===74?renderYuAppleTrial():''}
    <div class="prompt-label">${isTool?'工具说明 / 调用示例':'提示词 / 整理版正文'}</div>
    <details class="prompt-detail"><summary>${isTool?'展开工具说明与调用示例':'展开完整提示词'}</summary><p class="text">${escapeHtml(p.text).replace(/\n/g,'<br>')}</p></details>
    <details class="demo-subject"><summary>示例制作与来源</summary><p>${escapeHtml(sample.subject)}</p></details>
    <footer class="card-foot"><a class="source" href="${escapeHtml(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">小黑盒 · ${escapeHtml(p.credit)} ↗</a>${isTool?`<a class="source" href="${escapeHtml(p.projectUrl)}" target="_blank" rel="noopener noreferrer">GitHub 源码 ↗</a>`:''}<button class="copy" type="button" data-copy="${p.id}" aria-label="复制${title}">${copyIcon}<span>复制全文</span></button></footer>
  </article>`;
}
function renderTemplateCard(p,d){
 const sample=samples[p.id],tags=[p.typeLabel,...p.additionalTypeLabels];
 return `<article id="prompt-${p.id}" class="card template-card" data-id="${p.id}" data-template="${p.slug}" data-domain="ui"><div class="card-top"><span class="prompt-id">T${String(p.templateIndex).padStart(2,'0')}</span><h4>${escapeHtml(p.title)}</h4><span class="domain-tag">UI 模板</span></div><figure class="sample"><button class="sample-open" data-preview="${p.id}" aria-label="查看${escapeHtml(p.title)}参考图"><img alt="${escapeHtml(p.title)}，${escapeHtml(sample.provenance)}" decoding="async" width="${sample.width}" height="${sample.height}"></button><figcaption><span>${escapeHtml(sample.provenance)}</span><span>点击放大 ↗</span></figcaption></figure><div class="template-tags">${tags.map(t=>`<span>${escapeHtml(t)}</span>`).join('')}<span>${p.external?'完整项目':'页面模板'}</span></div><p class="text">${escapeHtml(p.text)}</p><details class="demo-subject"><summary>来源与收录资料</summary><p>${escapeHtml(p.packageKind)}，${p.packageHref.startsWith("stylekit-packages/")?"":"本地"}源码包 ${(p.packageBytes/1024).toFixed(0)} KB。源码与许可证一同保留；未逐项安装构建。参考图来自对应模板，不使用 AI 替代图。</p><p><a href="${escapeHtml(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">查看源码来源 ↗</a> · <a href="${escapeHtml(p.referenceSourceUrl)}" target="_blank" rel="noopener noreferrer">查看参考图来源 ↗</a></p></details><footer class="card-foot"><a class="source template-online" href="${escapeHtml(p.previewUrl)}" target="_blank" rel="noopener noreferrer">在线预览 ↗</a><a class="copy" href="${escapeHtml(p.packageHref)}" download>${p.packageHref.startsWith("stylekit-packages/")?"下载源码 ZIP":"下载本地源码 ZIP"}</a></footer></article>`;
}



function renderFeatured(){
  const poolIds = [65, 36, 73, 8, 74, 64, 66];
  const pool = poolIds.map(id => byId.get(id)).filter(Boolean);
  const host = document.getElementById('featured');
  if (!pool.length || !host) throw new Error('缺少精选作品或展板');
  host.innerHTML =
    `<div class="featured-status">
      <span class="featured-tag" id="featured-tag">FEATURED // #65</span>
      <span id="featured-sub">// 74 ITEMS · 零裁切原比</span>
    </div>
    <button type="button" class="feature-open" id="featured-open" data-preview="${pool[0].id}" aria-haspopup="dialog" aria-label="放大参考图">
      <img id="featured-img" alt="" decoding="async">
    </button>
    <div class="featured-progress" aria-hidden="true">
      <span class="featured-progress-fill" id="featured-progress-fill"></span>
    </div>
    <div class="featured-caption">
      <a class="featured-caption-copy feature" id="featured-link" href="#prompt-${pool[0].id}">
        <strong id="featured-title"></strong>
        <span id="featured-source"></span>
      </a>
      <div class="featured-nav">
        <span class="featured-step-label" id="featured-step">01 / ${String(pool.length).padStart(2,'0')}</span>
        <button type="button" id="featured-prev" class="icon-button" aria-label="上一张精选">‹</button>
        <button type="button" id="featured-next" class="icon-button" aria-label="下一张精选">›</button>
      </div>
    </div>`;

  const openBtn = document.getElementById('featured-open');
  const imgEl = document.getElementById('featured-img');
  imgEl.fetchPriority = 'high';
  const tagEl = document.getElementById('featured-tag');
  const subEl = document.getElementById('featured-sub');
  const linkEl = document.getElementById('featured-link');
  const titleEl = document.getElementById('featured-title');
  const srcEl = document.getElementById('featured-source');
  const stepEl = document.getElementById('featured-step');
  const progEl = document.getElementById('featured-progress-fill');
  const root = document.documentElement;
  const motionPref = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  let idx = 0, hovered = false, timer = 0;

  function isReduced() {
    return root.hasAttribute('data-reduce') || (motionPref && motionPref.matches);
  }
  function restartProgress() {
    progEl.classList.remove('is-running');
    void progEl.offsetWidth;
    if (!isReduced()) progEl.classList.add('is-running');
  }
  function show(nextIdx, animate) {
    idx = (nextIdx + pool.length) % pool.length;
    const item = pool[idx];
    const sample = samples[item.id] || (item.id === 74 && yuAppleTrial.preview);
    if (!sample) return;
    openBtn.dataset.preview = String(item.id === 74 ? 'yu-apple-trial' : item.id);
    openBtn.setAttribute('aria-label', '放大' + item.title + '参考图');
    bindAssetImage(imgEl, sample.thumbSrc || sample.src);
    imgEl.alt = item.title;
    tagEl.textContent = 'FEATURED // #' + String(item.id).padStart(2, '0');
    subEl.textContent = (sample.width || 1254) + '×' + (sample.height || 1254) + ' · 74 项精选';
    titleEl.textContent = item.title;
    srcEl.textContent = sample.provenance || item.packageKind || '全量离线参考图';
    linkEl.setAttribute('href', '#prompt-' + item.id);
    stepEl.textContent = String(idx + 1).padStart(2, '0') + ' / ' + String(pool.length).padStart(2, '0');
    if (animate && !isReduced()) {
      openBtn.classList.remove('is-entering');
      linkEl.classList.remove('is-entering');
      void openBtn.offsetWidth;
      openBtn.classList.add('is-entering');
      linkEl.classList.add('is-entering');
    }
    restartProgress();
  }
  function schedule() {
    clearInterval(timer);
    if (isReduced()) return;
    timer = setInterval(() => {
      if (hovered || document.querySelector('dialog[open]') || document.hidden) return;
      show(idx + 1, true);
    }, 4500);
  }
  show(0, false);
  schedule();
  document.getElementById('featured-prev').addEventListener('click', () => { show(idx - 1, true); schedule(); });
  document.getElementById('featured-next').addEventListener('click', () => { show(idx + 1, true); schedule(); });
  host.addEventListener('mouseenter', () => { hovered = true; });
  host.addEventListener('mouseleave', () => { hovered = false; });
  host.addEventListener('focusin', () => { hovered = true; });
  host.addEventListener('focusout', () => { hovered = false; });
}


renderFeatured();

// Grid / List dual view switch (Portfolio Gallery compatibility)
const viewBtns = [...document.querySelectorAll('[data-view-mode]')];
function setArchiveView(mode) {
  document.body.dataset.view = mode === 'list' ? 'list' : 'grid';
  for (const btn of viewBtns) {
    btn.setAttribute('aria-pressed', String(btn.dataset.viewMode === document.body.dataset.view));
  }
  refreshLazyAssetImages();
}
for (const btn of viewBtns) {
  btn.addEventListener('click', () => setArchiveView(btn.dataset.viewMode));
}
const groups = document.getElementById('groups');
const groupStatus = document.getElementById('archive-load-status');

function renderCard(id, d) {
  const p = byId.get(id);
  if(p.kind==='ui-template')return renderTemplateCard(p,d);
  if (p.kind==='game-costume')return renderGameCostumeCard(p,d);
  if (p.kind==='sourced-prompt'||p.kind==='sourced-tool')return renderSourcedPromptCard(p,d);
  return `<article id="prompt-${id}" class="card" data-id="${id}" data-domain="${d.key}"><div class="card-top"><span class="prompt-id">${id.toString().padStart(2,'0')}</span><h4>${p.title}</h4><span class="domain-tag ${d.key==='graphic'?'graphic':''}">${d.name}</span></div>${d.key==='graphic'?'<p class="graphic-reason">平面设计 · 艺术海报：以摄影与抽象几何重构、字体编排和印刷质感为主要创作目标。</p>':''}${p.context?`<details class="context"><summary>原图附带说明（保留）</summary><p>${escapeHtml(p.context)}</p><p>原图未单列标题，此条标题由整理新增。原说明提到的“图七八”未包含在本次附件中。</p></details>`:''}<figure class="sample"><button class="sample-open" data-preview="${id}" aria-label="查看${escapeHtml(p.title)}的实际生成示例"><img alt="${escapeHtml(p.title)}，AI实际生成示例" decoding="async" width="${samples[id].width}" height="${samples[id].height}"></button><figcaption><span>AI 实际生图示例 · ${String(id).padStart(2,'0')}</span><span>点击查看大图 ↗</span></figcaption></figure><details class="demo-subject"><summary>本图演示主体与补充条件</summary><p>${escapeHtml(samples[id].subject)}</p></details><div class="prompt-label">原提示词 / 完整正文</div><details class="prompt-detail"><summary>展开完整提示词</summary><p class="text">${escapeHtml(p.text)}</p></details><footer class="card-foot"><span class="source">来源图片 ${p.source} ${id===21?'· 补充收录':'· 原编号 '+id}</span><button class="copy" data-copy="${id}" aria-label="复制${escapeHtml(p.title)}">${copyIcon}<span>复制全文</span></button></footer></article>`;
}

function groupShell(c, i) {
  return `<section id="category-${i}" class="group am-panel ${c.domain==='graphic'?'art':''}" aria-labelledby="heading-${i}">${c.domain==='game'?'<span id="xiaoheihe-fantasy-skirts" aria-hidden="true"></span>':''}<header class="section-head"><div class="section-title"><span class="section-num" aria-hidden="true">${String(i+1).padStart(2,'0')}</span><h3 id="heading-${i}">${c.name}</h3><span class="section-desc">${c.desc}</span></div><span class="section-total">${c.ids.length.toString().padStart(2,'0')}${c.domain==='ui'?' 个模板':c.domain==='tools'?' 项工具':' 条提示词'}</span></header><div class="cards"></div></section>`;
}

groupStatus.insertAdjacentHTML('beforebegin', domains.map(d => `<section id="domain-${d.key}" class="domain-block" data-domain="${d.key}" aria-labelledby="domain-heading-${d.key}"><header class="domain-header"><h2 id="domain-heading-${d.key}">${d.name}<span class="domain-result">${d.ids.length}${d.key==='ui'?' 个模板':d.key==='tools'?' 项工具':' 条提示词'}</span></h2><p>${d.note}</p></header>${d.ids.length===0?'<div class="domain-empty"><strong>暂无明确归属的游戏美术提示词</strong>当前内容以商品展示为主。待提供明确服务于游戏制作的提示词后，再收录到此分类。</div>':''}${
  categories.map((c, i) => c.domain === d.key ? groupShell(c, i) : '').join('')
}</section>`).join(''));
for (const control of document.querySelectorAll('.copy, .download')) control.classList.add('snap');

const search=document.getElementById('search');
const clear=document.getElementById('clear');
const supplementalSection=document.getElementById('supplemental-image-edit');
const resultHeading=document.getElementById('library-title');
const librarySection=document.getElementById('library');
const {subnav}=archiveSidebar;
const count=document.getElementById('count');
let selectedDomain='all',selectedAnchor='';
const categoryViews=categories.map((category,i)=>{
  const domain=domains.find(group=>group.key===category.domain);
  const section=document.getElementById('category-'+i);
  const grid=section.querySelector(':scope > .cards');
  const link=subnav.querySelector(`a[href="#category-${i}"]`);
  return {category,domain,section,grid,link,cards:category.ids.map(id=>{
    const entry=byId.get(id);
    return {id:'prompt-'+id, entry, element:null, visible:true, title:entry.title, domain:domain.key, label:category.name,
      hay:[entry.id,entry.title,entry.text,entry.context,entry.credit,id===74?yuAppleTrial.title:'',category.name,category.desc,domain.name].join(' ').toLocaleLowerCase()};
  })};
});
const searchTerms = value => value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
const supplementalView = {
  id: supplementalSection.querySelector('article').id,
  title: supplementalSection.querySelector('h4').textContent,
  domain: 'supplemental',
  label: '图像编辑补充',
  hay: supplementalSection.textContent.toLocaleLowerCase()
};
// Empty group shells keep source order and make category routes available immediately.
const pendingGroups = new Set([...categoryViews].sort(
  (a, b) => domains.indexOf(a.domain) - domains.indexOf(b.domain)
));
const routeGroups = new Map();
for (const view of categoryViews) {
  routeGroups.set(view.section.id, view);
  for (const card of view.cards) {
    routeGroups.set(card.id, view);
    if (card.entry.kind === 'game-costume') {
      routeGroups.set('prompt-xiaoheihe-skirt-' + card.entry.originalNumber, view);
    }
    if (card.entry.id === 74) {
      for (const id of ['yu-apple-trial', 'yu-apple-trial-title', 'yu-apple-pages-title']) routeGroups.set(id, view);
    }
  }
  if (view.category.workflow === 'illustration') routeGroups.set('style-workflow-title', view);
}

function mountGroup(view) {
  if (!pendingGroups.delete(view)) return;
  const {category, domain, grid, cards} = view;
  if (category.workflow === 'illustration') grid.insertAdjacentHTML('beforebegin', renderIllustrationWorkflow());
  grid.innerHTML = cards.map(({entry}) => renderCard(entry.id, domain)).join('');
  cards.forEach((card, index) => {
    const element = card.element = grid.children[index];
    element.hidden = !card.visible;
    const figure = element.querySelector(':scope > figure.sample');
    if (!figure || card.entry.id === 74) return;
    const details = document.createElement('div');
    details.className = 'card-details';
    while (figure.nextSibling) details.append(figure.nextSibling);
    element.append(details);
    element.setAttribute('data-inline-media', '');
  });
  for (const image of view.section.querySelectorAll('.sample-open img')) {
    const sample = previewSample(image.parentElement.dataset.preview);
    const src = sample.thumbSrc || sample.src;
    if (lazyAssetObserver) {
      image.dataset.lazyAssetSrc = src;
      lazyAssetObserver.observe(image);
    } else {
      bindAssetImage(image, src);
    }
  }
  for (const control of view.section.querySelectorAll('.copy, .download')) control.classList.add('snap');
}

function mountBatch() {
  const pending = [...pendingGroups];
  // Prefer visible results when a search or category change arrives during loading.
  const next = pending.filter(view => !view.section.hidden);
  if (!next.length) next.push(...pending);
  const frameStart = performance.now();
  mountGroup(next[0]);
  if (next[1] && performance.now() - frameStart < 8) mountGroup(next[1]);
  if (pendingGroups.size) {
    if (document.hidden) setTimeout(() => runArchiveStep(mountBatch), 16);
    else requestAnimationFrame(() => runArchiveStep(mountBatch));
  } else {
    groupStatus.hidden = true;
    groups.setAttribute('aria-busy', 'false');
  }
}

function filter(){
  const terms=searchTerms(search.value);
  const domainCounts=Object.fromEntries(domains.map(domain=>[domain.key,0]));
  let matches=0;
  for(const {category,section,grid,link,cards} of categoryViews){
    let n=0;
    const inScope=selectedDomain==='all'||selectedDomain===category.domain;
    for (const card of cards) {
      const visible = card.visible = inScope && terms.every(term => card.hay.includes(term));
      if (card.element) card.element.hidden = !visible;
      if(visible)n++;
    }
    section.hidden=n===0;
    grid.dataset.cardCount=String(n);
    section.querySelector('.section-total').textContent=n+countUnit(category.domain);
    link.querySelector('.count').textContent=inScope?n:cards.length;
    matches+=n;
    domainCounts[category.domain]+=n;
  }
  for(const domain of domains){
    const section=document.getElementById('domain-'+domain.key);
    const n=domainCounts[domain.key];
    section.hidden=n===0;
    section.querySelector('.domain-result').textContent=n+countUnit(domain.key);
  }
  const supplementalMatches=(selectedDomain==='all'||selectedDomain==='supplemental')&&terms.every(term=>supplementalView.hay.includes(term));
  supplementalSection.hidden=!supplementalMatches;
  archiveSidebar.select(selectedDomain,selectedAnchor);
  resultHeading.textContent=domains.find(domain=>domain.key===selectedDomain)?.name||(selectedDomain==='supplemental'?'图像编辑补充':'全部资料');
  count.textContent=`显示 ${matches} / ${libraryEntries.length} 项`+(supplementalMatches?'，另有 1 条文字补充':'');
  document.getElementById('empty').hidden=matches>0||supplementalMatches;
  document.getElementById('search-count').value = count.textContent;
  clear.hidden=!search.value;
  refreshLazyAssetImages();
}
function shareRoute(hash,{resetSearch=false,move=false,focus=false}={}){
  let key='';
  try{key=decodeURIComponent(hash.slice(1));}catch{}
  const view = routeGroups.get(key);
  if (view) mountGroup(view);
  const target=key?document.getElementById(key):null;
  const domainSection=target?.closest('.domain-block');
  const category=target?.closest('.group[id^="category-"]');
  const supplementary=target?.closest('#supplemental-image-edit');
  selectedDomain=domainSection?.dataset.domain||(supplementary?'supplemental':'all');
  selectedAnchor=category?'#'+category.id:supplementary?'#supplemental-image-edit':'';
  if(resetSearch)search.value='';
  filter();
  if(move&&target&&!target.closest('[hidden]')){
    requestAnimationFrame(()=>{
      if(focus){
        const heading=target===librarySection?resultHeading:target.querySelector('h2,h3,h4')||target;
        if(!heading.hasAttribute('tabindex'))heading.setAttribute('tabindex','-1');
        heading.focus({preventScroll:true});
      }
      target.scrollIntoView({block:'start'});
    });
  }
}
function navigate(hash, focus=false){
  if(location.hash!==hash)history.pushState(null,'',hash);
  shareRoute(hash,{resetSearch:true,move:true,focus});
}
for(const anchor of document.querySelectorAll('.feature,.brand')){
  anchor.addEventListener('click',event=>{
    if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    navigate(anchor.getAttribute('href'));
  });
}
function countUnit(key){return key==='ui'?' 个模板':key==='tools'?' 项工具':' 条提示词'}
window.addEventListener('hashchange',()=>shareRoute(location.hash,{resetSearch:true,move:true}));
archiveSidebar.connect(navigate);
shareRoute(location.hash,{move:Boolean(location.hash)});
mountBatch();
archiveControls([...categoryViews.flatMap(group => group.cards), supplementalView], navigate);
dismissOnBackdrop(document.getElementById('palette'));
search.addEventListener('input',filter);
function showSearchResults(event) {
  event.preventDefault();
  librarySection.scrollIntoView({block:'start'});
  resultHeading.focus({preventScroll:true});
}
document.getElementById('archive-search').addEventListener('submit', showSearchResults);
search.addEventListener('keydown',event=>{
  if(event.isComposing) return;
  if(event.key==='Enter'){
    showSearchResults(event);
  }else if(event.key==='Escape'&&search.value){
    event.preventDefault();
    search.value='';
    filter();
  }
});
clear.addEventListener('click',()=>{
  search.value='';
  filter();
  search.focus();
});
document.getElementById('browse-library').addEventListener('click',event=>{
  if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  navigate('#library');
});
document.getElementById('reset').addEventListener('click',()=>{
  navigate('#library');
  resultHeading.focus({preventScroll:true});
});
document.addEventListener('keydown',event=>{
  const active=document.activeElement;
  if(event.key==='/'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&
      !active?.matches('input,textarea,[contenteditable]')&&!document.querySelector('dialog[open]')){
    event.preventDefault();
    search.focus();
  }
});

let toastTimer;function toast(message){const el=document.getElementById('toast');el.textContent=message;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,2400)}
const manualDialog=document.getElementById('manual');
let returnFocus=null;
function manualCopy(text,button){returnFocus=button;const field=document.getElementById('manual-text');field.value=text;manualDialog.showModal();field.focus();field.select()}
document.getElementById('close-manual').addEventListener('click',()=>manualDialog.close());
manualDialog.addEventListener('close',()=>returnFocus?.focus());
async function copyText(text){if(navigator.clipboard&&window.isSecureContext){try{await navigator.clipboard.writeText(text);return true}catch{}}const t=document.createElement('textarea');t.value=text;t.style.cssText='position:fixed;left:-9999px;top:0';document.body.appendChild(t);t.select();let ok=false;try{ok=document.execCommand('copy')}catch{}t.remove();return ok;}
document.getElementById('groups').addEventListener('click',async e=>{const button=e.target.closest('[data-copy]');if(!button)return;const p=byId.get(Number(button.dataset.copy));if(await copyText(p.text)){toast('已复制「'+p.title+'」');const label=button.querySelector('span');label.textContent='已复制 ✓';button.dataset.copied='true';setTimeout(()=>{label.textContent='复制全文';delete button.dataset.copied},1800)}else{manualCopy(p.text,button)}});
document.addEventListener('click',event=>{
  const link=event.target.closest?.('a[download]');
  if(!link||event.defaultPrevented)return;
  try{
    const href=link.getAttribute('href');
    if(!href)throw Error('缺少文件地址');
    if(href.startsWith('data:')){
      const comma=href.indexOf(',');
      const mime=href.slice(5,comma).replace(/;base64$/,'');
      const bytes=Uint8Array.from(atob(href.slice(comma+1)),char=>char.charCodeAt(0));
      const url=URL.createObjectURL(new Blob([bytes],{type:mime}));
      link.href=url;
      setTimeout(()=>{
        if(link.getAttribute('href')===url)link.setAttribute('href',href);
        URL.revokeObjectURL(url);
      },60000);
    }
    toast('已发起下载'+(link.download?'：'+link.download:''));
  }catch{
    event.preventDefault();
    toast('下载未发起，请重试');
  }
});




    function archiveControls(entries, navigateTo) {
      const root = document.documentElement;
      const command = document.getElementById('command');
      const palette = document.getElementById('palette');
      const input = document.getElementById('palette-input');
      const results = document.getElementById('palette-results');
      const status = document.getElementById('palette-count');
      const template = document.getElementById('result-template');
      let paletteOrigin;
      let destination;

      function renderResults() {
        const terms = searchTerms(input.value);
        const matches = entries.filter(entry => terms.every(term => entry.hay.includes(term)));
        status.textContent = '命中 ' + matches.length + ' / ' + entries.length;
        results.replaceChildren();
        for (const entry of matches) {
          const button = template.content.firstElementChild.cloneNode(true);
          button.dataset.target = entry.id;
          button.querySelector('.result-title').textContent = entry.title;
          const label = button.querySelector('.category-label');
          label.dataset.domain = entry.domain;
          label.textContent = entry.label;
          results.append(button);
        }
        if (!matches.length) {
          const empty = document.createElement('p');
          empty.textContent = '没有找到匹配的资料。';
          results.append(empty);
        }
      }

      function openPalette(origin) {
        paletteOrigin = origin;
        destination = '';
        input.value = '';
        renderResults();
        palette.showModal();
        input.focus();
      }
      command.addEventListener('click', () => openPalette(command));
      palette.querySelector('[data-close]').addEventListener('click', () => palette.close());
      input.addEventListener('input', renderResults);
      results.addEventListener('click', event => {
        const result = event.target.closest('[data-target]');
        if (!result) return;
        destination = '#' + result.dataset.target;
        palette.close();
      });
      palette.addEventListener('close', () => {
        if (destination) navigateTo(destination, true);
        else if (paletteOrigin?.isConnected && paletteOrigin !== document.body) paletteOrigin.focus({preventScroll:true});
        else command.focus({preventScroll:true});
      });
      palette.addEventListener('keydown', event => {
        if (event.isComposing) return;
        const buttons = [...results.querySelectorAll('button')];
        if (!buttons.length) return;
        const index = buttons.indexOf(document.activeElement);
        if (event.key === 'Enter' && document.activeElement === input) {
          event.preventDefault();
          buttons[0].click();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const next = event.key === 'ArrowDown' ? (index + 1) % buttons.length
            : (index <= 0 ? buttons.length - 1 : index - 1);
          buttons[next].focus();
        }
      });
      document.addEventListener('keydown', event => {
        if (event.isComposing || event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey)) return;
        if (document.querySelector('dialog[open]:not(#palette)')) return;
        event.preventDefault();
        if (event.repeat) return;
        if (palette.open) palette.close();
        else openPalette(document.activeElement);
      });

      const preference = matchMedia('(prefers-reduced-motion: reduce)');
      const reduce = document.getElementById('reduce');
      const chaos = document.querySelector('[data-chaos-switch]');
      let manuallyReduced = false;

      function updateMotion() {
        const limited = manuallyReduced || preference.matches;
        root.toggleAttribute('data-reduce', limited);
        if (limited) root.removeAttribute('data-chaos');
        reduce.setAttribute('aria-pressed', String(limited));
        reduce.disabled = preference.matches;
        reduce.title = preference.matches ? '已遵循系统减少动效设置' : '';
        if (chaos) { chaos.setAttribute('aria-pressed', String(root.hasAttribute('data-chaos'))); chaos.disabled = limited; }
      }
      reduce.addEventListener('click', () => {
        manuallyReduced = !manuallyReduced;
        updateMotion();
      });
      if (chaos) chaos.addEventListener('click', () => { root.toggleAttribute('data-chaos'); updateMotion(); });
      preference.addEventListener('change', updateMotion);
      updateMotion();
    }

    function dismissOnBackdrop(dialog) {
      function outside(event) {
        if (event.target !== dialog) return false;
        const rect = dialog.getBoundingClientRect();
        return event.clientX < rect.left || event.clientX >= rect.right ||
          event.clientY < rect.top || event.clientY >= rect.bottom;
      }
      let startedOutside = false;
      dialog.addEventListener('pointerdown', event => { startedOutside = outside(event); });
      dialog.addEventListener('click', event => {
        if (startedOutside && outside(event)) dialog.close();
        startedOutside = false;
      });
    }


const imageViewer = document.getElementById('image-viewer');
let previewOrigin = null;
let previewExpansion;
document.querySelector('main').addEventListener('click',e=>{
  const button=e.target.closest('[data-preview]');
  if(!button)return;
  const key=button.dataset.preview, id=Number(key);
  const step=illustrationPreviewByKey.get(key), prompt=byId.get(id);
  const isTrial=key==='yu-apple-trial';
  const trialPage=yuApplePagesByKey.get(key);
  const sample = previewSample(key);
  if(!sample)return;
  const title=isTrial?yuAppleTrial.title:trialPage?'近邻工具图书馆':step?.title||prompt.title;
  const number=isTrial?'74':trialPage?.page||step?.number||String(id).padStart(2,'0');
  previewOrigin=button;
  document.getElementById('viewer-title').textContent=number+' · '+title;
  const image=document.getElementById('viewer-image');
  bindAssetImage(image, sample.src);image.alt=title+'参考图';
  const download=document.getElementById('download-image');
  download.href=assetDownloadUrl(sample.src);download.download=sample.name||(number+'_'+title+'.png');
  document.getElementById('viewer-meta').textContent=(sample.provenance||'AI 实际生成示例')+' · '+(sample.format||'PNG')+' · '+(sample.width||1254)+' × '+(sample.height||1254);
  const start = button.getBoundingClientRect();
  imageViewer.showModal();
  if (!document.documentElement.hasAttribute('data-reduce')) {
    const end = imageViewer.getBoundingClientRect();
    const x = start.x + start.width / 2 - end.x - end.width / 2;
    const y = start.y + start.height / 2 - end.y - end.height / 2;
    const scale = Math.min(.98, Math.max(.65, start.width / end.width));
    previewExpansion = imageViewer.animate(
      [{transform: 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')'}, {transform:'none'}],
      {duration:170, easing:'cubic-bezier(.2,.8,.25,1)'}
    );
  }
});
document.getElementById('close-viewer').addEventListener('click', () => imageViewer.close());
dismissOnBackdrop(imageViewer);
imageViewer.addEventListener('close', () => {
  previewExpansion?.cancel();
  previewOrigin?.focus({preventScroll:true});
});

const supplementalPromptText={"image-edit":"请作为图像编辑助手，根据图一中的反馈，修改图二的完整原图，并按区域逐块输出修改后的图块，供我自行与原图拼合。\n\n具体要求：\n1. 对照图一的反馈，在图二中定位需要修改的区域，逐块完成修改，不要一次性输出整张修改图。\n2. 每个图块应与原图对应区域的尺寸一致，保持原图的比例与位置关系，不要缩放，确保可以准确拼合。\n3. 每个图块四周预留虚化过渡边缘，方便与原图自然融合；虚化不要影响需要修改的主体内容。\n4. 每次输出一个修改图块，并注明其对应的原图区域，逐块交付。\n\n若反馈中的修改要求或区域无法明确对应，请先确认不明确的部分，不要自行猜测。"};
document.querySelectorAll('[data-copy-supplemental]').forEach(button=>button.addEventListener('click',async()=>{const key=button.dataset.copySupplemental;const text=supplementalPromptText[key];if(await copyText(text)){toast('已复制补充提示词');button.textContent='已复制 ✓';button.dataset.copied='true';setTimeout(()=>{button.textContent='复制全文';delete button.dataset.copied},1800)}else{manualCopy(text,button)}}));
}

runArchiveStep(initializeArchive);
