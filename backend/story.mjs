import {validFormat,capabilities,frameDimensions,frames} from '../shared/bookFormat.ts'
import { Notice } from './errors.ts'

export const styles = [
  '可爱卡通，圆圆的脸，大大的眼睛，表情一看就懂。用圆润线条和明快色块，背景简单',
  '温柔水彩，颜色轻轻晕开，像阳光照进故事里。用透明水彩、细腻纸纹和温暖柔光',
  '儿童蜡笔画，像小朋友用彩色蜡笔画出来的。用粗线条、大色块，保留自然的手绘笔触',
  '毛绒玩具，像抱在怀里的小玩偶，毛茸茸、软乎乎的。用柔软的布料纹理和细小的刺绣表情',
  '立体动画，像动画片里的小伙伴，圆滚滚、活灵活现。用立体的造型、明亮的色彩和柔和的光影',
  '剪纸拼贴，层层叠放的彩纸、柔软的手撕边缘、清晰的轮廓和细微投影',
  '彩色铅笔，淡米色纸张、细密的排线和柔和的叠色',
  '轻彩水墨，淡墨勾线、透明设色和疏朗留白',
  '手工黏土，用柔软黏土搭出圆润的小场景，保留手捏的纹理',
  '平涂童书，简洁的几何轮廓、有限色盘和明快的色彩对比',
  '温暖水粉，不透明的柔和色块、可见的湿画笔触和丰富层次',
  '毛线编织，蓬松的针织纹理、清晰的绒线和微缩布景'
]
export const samples = [
  ['小羊和蝴蝶','清晨，一只戴金铃铛的奶白色小羊在山坡上闻野花。一只蓝蝴蝶轻轻落在它的鼻尖上。'],
  ['一起搭积木','幼儿园的地毯上，两个小朋友一起搭小桥，一个扶着桥墩，另一个小心地放上红色积木。'],
  ['小熊的雨伞','小熊撑着一把大黄伞，弯下腰邀请一只淋雨的小鸭子一起躲雨。水洼里映出它们的笑脸。'],
  ['海底捉迷藏','浅蓝色的海底，小海龟探头寻找朋友，一条橙色的小丑鱼从珊瑚后面露出尾巴。'],
  ['月亮晚安','一只穿着星星睡衣的小兔子趴在窗台上，向弯弯的月亮挥手。床边小夜灯亮着暖光。']
]
export const audiences=['0–2 岁','3 岁','4–5 岁','6 岁']
export const defaultAudience=2
export const ageHints=[
  '用熟悉的事物、声音和短句，让孩子能指认、跟读',
  '用动作和简单对话讲清发生了什么，让孩子猜一猜、接一句',
  '让孩子听懂前因后果，翻页后能找到回应',
  '用细节引导孩子发现线索，理解角色为什么这样做'
]
const storyLengthHints=['通常较短，适合一次短共读','通常简短，适合一次共读','通常适中，适合一次共读','可以展开更多情节，适合较长共读']
const guides=[
  '适合 0–2 岁亲子共读，突出一个熟悉的物体或动作，轮廓清楚，背景简洁。',
  '适合 3 岁亲子共读，用动作与重复的短句表现生活中的小发现。',
  '适合 4–5 岁亲子共读，用清楚的表情和肢体动作表现情绪，画出前后动作的联系。',
  '适合 6 岁亲子共读，关注因果与人物动机，加入孩子能发现的环境细节。'
]
export function readerGuide(audience=defaultAudience){
  if(!Number.isInteger(audience)||!guides[audience])throw new Notice('请选择目标读者。')
  return guides[audience]
}
export function writingGuide(age=defaultAudience){
  return [
    '讲经典故事时选择一个常见版本，默认忠于原版主线，保留关键转折和结局。按目标年龄写成适合一次共读的精简版，不附带独立续篇、重复对话和次要枝节。用户明确指定完整版或版本时遵循要求。用户给出原文且未要求改写时逐字保留。',
    '把目标年龄作为篇幅和语言的参考，'+storyLengthHints[age]+'。按故事本身自然安排，不必凑字数。先讲清主线，再酌情精简重复描写和不影响因果的枝节。',
    '用户粘贴原文、要求保留全文、指定版本或明确要求完整版时，按原文和要求处理，不预设总字数和页数。',
    '把读者当作第一次听这个故事的孩子。只听正文、不看图也能听懂。先理清主角起初的处境、愿望和阻碍，按因果顺序理出每个重要转折、主角的选择和最终结果，再写完整成稿。',
    '重要角色第一次出场，交代怎样遇见、为什么参与。换地点或跳到另一天时点明去向和缘由。让关键物件有来处，约定、变化和例外前后相符。留下悬念后，下一段先回应线索，再推进新动作。',
    '给结局留足篇幅。高潮之后交代主角的选择、冲突的结果和最终处境。动作和表情可以呼应前文，不能代替故事本身的结局。原作的开放式或悲伤结局也要保留。',
    '按共读年龄安排原创和经典故事的篇幅、句子和画面重点。'+readerGuide(age)+ageHints[age]+'。用户粘贴的原文按上一条要求保留。用短句和中文双引号，明确谁在说话。',
    ['围绕熟悉的小事，反复说一句孩子能跟读的短句。','让孩子猜一猜下一声或下一个动作，再用重复中的小变化回应。','让主角有一个具体愿望，试一试，遇到意外，再自己想办法。','让主角的选择带来结果，前文的小细节可以在结尾派上用场。'][age],
    '交稿前从头朗读检查每次转折，再对照开头和结尾，孩子能回答“起初想做什么？后来遇到什么？最后怎么样了？”吗？补回自己漏讲的情节，尊重原作和用户指定的结局。只交付最终一版，不输出检查过程。'
  ].join('\n')
}
// 版式决定文字放哪里，用途决定画面重心。即使文字另排，构图也要适合最终屏幕。
function purposeGuide(format,size){
  if(!format)return ''
  const w=format.width*(format.spread?2:1),h=format.height
  const guide={
    screen:'屏幕阅读，横向展开场景，利用前中远景交代人物间距、视线与环境关系，多人同框时保持轮廓分离。',
    post:'手机图文，竖向组织近景和中景，每幅突出一个视觉焦点，表情和手势放大到小屏可辨，简化背景细节。',
    video:'竖屏短视频，用一个清楚的动作定格，主体醒目。脸、手和关键道具避开右侧约六分之一和底部约五分之一的平台操作区，边缘只延展背景。',
    print:'纸质印刷，背景延伸至画面边缘，关键人物与道具远离裁边和装订侧。',
    custom:'自定义'+(w>h?'横版，利用横向空间表现角色与环境的关系。':w<h?'竖版，纵向分层，放大主要动作。':'方形，围绕视觉中心平衡四周空间。')
  }[format.kind]
  const [iw,ih]=frames.includes(size)?frameDimensions(size):[w,h]
  const scale=(w/h)/(iw/ih)
  const crop=Math.abs(scale-1)<.01?'':'考虑居中裁切，把关键内容放在画面中央约'+Math.round(Math.min(scale,1/scale)*100)+'%的'+(scale<1?'宽度':'高度')+'内。'
  return '【用途构图】'+guide+crop+(format.spread?'对开跨页插画，左右贯通同一场景，无分栏和接缝。画面正中是书脊，左右各留出约 5% 宽的过渡背景，人物脸部和关键道具避开中线。':'')
}
export function illustration(input){
  const {style=0,audience=defaultAudience,prefix='',layout='auto',freedom='balanced',size='auto'}=input
  if(!Number.isInteger(style)||!styles[style])throw new Notice('请选择插画风格。')
  if(typeof prefix!=='string'||prefix.length>300)throw new Notice('全书插画要求最多 300 字。')
  if(!['auto','below','float','space','bubble'].includes(layout))throw new Notice('请选择版式。')
  const intent={faithful:'忠于原文，不增加道具或情节。',balanced:'适度补充色彩、环境和神态。',creative:'自由设计视觉伏笔和趣味细节，保留原文事实。'}
  if(!Object.hasOwn(intent,freedom))throw new Notice('请选择创作程度。')
  const frame=size==='1152x1536'?'3∶4 图文竖版':size==='1152x2048'?'9∶16 全屏竖版':size==='1024x1536'?'竖版':size==='1024x1024'?'方形':size==='auto'?'':'横版'
  const format=validFormat(input.format)
  if(input.format!==undefined&&!format)throw new Notice('请检查绘本用途和成品尺寸。')
  const template=format?capabilities(format).template:undefined
  const purpose=purposeGuide(format,size)
  const guide=[readerGuide(audience),purpose].filter(Boolean).join('\n')
  return {style:styles[style],guide,purpose,prefix:prefix.trim(),layout,frame,template,intent:intent[freedom]}
}
export function layoutFor(layout,text){
  const quotes=[...text.matchAll(/“([^”\n]{1,14})”/g)]
  const talk=quotes.length===1&&text.split('“').length===2
  if(layout==='side')return 'below'
  if(layout==='auto')return talk?'bubble':'below'
  if(layout==='bubble'&&!talk||layout==='space'&&text.trim().length>32)return 'below'
  return layout
}
export function arrangement(layout,{frame='',template}={}){
  const post=template==='post'||(!template&&frame.includes('3∶4'))
  const video=template==='video'||(!template&&frame.includes('9∶16'))
  const portrait=post?'主角和动作集中在画面中下部，正文区域色调浅暖。':video?'主体在画面中段，底部留出平台操作区。':''
  return ({bubble:'说话者靠左，身体和视线服从剧情与行进方向，右上方留一块干净的浅色区域供后期加对白，不画气泡。',
    space:'主体靠左，右侧留出约一半浅色干净背景，供后期添加文字。',
    float:'画面铺满整页。'+portrait+'全书构图统一在画面上方约'+(post?'四成':video?'三成':'三分之一')+'自然留白，用开阔的天空、墙面或浅色背景容纳正文，长对白适当增加留白，明暗均匀。人物的头脸、手和关键道具避开上方留白区。不要画文字、色块框、气泡或白边。',
    auto:'短对白可在右上角留白，主体放在左侧。'})[layout]||''
}
// 仅供独立试画。正式分镜和按页试画直接采用已确认的 AI 提示词。
export function testPrompt(input){
  const {prompt=samples[0][1],reference,cast=''}=input
  if(typeof cast!=='string'||cast.length>1200)throw new Notice('角色设定最多 1200 字。')
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>1500)throw new Notice('请填写 1 到 1500 个字符的试画内容。')
  const art=illustration(input)
  const {style,guide,prefix,intent,frame,layout}=art
  return ['画面背景不明确时优先采用国内儿童熟悉的生活环境和动植物形象。保留正文、参考图和用户指定的特殊文化背景与角色特征。',prefix,cast.trim()&&'只采用本场景登场角色的外观设定。'+cast.trim(),intent,arrangement(layoutFor(layout,prompt),art),guide,frame+'无字绘本插画。'+style+'。'+
    (reference?'参考上传图片中角色的外观，按新场景安排姿势、视线和背景。':'')+prompt.trim()].filter(Boolean).join('\n')
}

export {storyUnits} from '../shared/pagination.ts'
export {renderBook} from './reader.mjs'
