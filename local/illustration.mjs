// 只看真正入画的内容。共读文字可能在讲回忆、画外音或下一幅才会揭晓的事。
export const anatomyGuide='按物种和设定逐个核对身体轮廓和支撑关系。成对的耳根分居左右，四足动物前肢接肩、后肢接胯，举起的前爪从落地前脚中扣除。被遮住的肢体有合理去向。侧卧时胸腹与髋部自然衔接。'

const mark='【画面核对】'
export function drawingNotes(visible,characters=visible){
  const notes=[]
  const animals=characters.replace(/蜗牛|牛奶|猫头鹰|猪笼草|马路|马上|木马|斑马线|马桶|羊毛/g,'')
  if(/猪|兔|龟|狐狸|狼|熊|猫|狗|犬|鹿|羊|马|牛|老虎|狮子|松鼠|四足/.test(animals)){
    notes.push('四足角色逐只核对，只有两前肢接肩、两后肢接胯，尾巴独立。遮挡处轮廓分开。')
    if(/抬|举|挥|招手|指向|前爪|前脚/.test(visible))notes.push('抬一只前爪时最多一只前爪着地，两后脚仍接后胯。')
  }
  const resting=/躺|侧卧|睡着|熟睡|枕着|撑起身/.test(visible)
  if(/猪/.test(animals))notes.push('每只小猪只有一对宽短、耳尖轻折的猪耳，以体型和面部细节区分。前后蹄都保留分趾蹄形。')
  if(/兔/.test(animals))notes.push('兔子的两只长耳分别长在头顶左右。'+(resting?'侧卧时可同向垂落，前后耳根错开。':''))
  if(/龟/.test(animals))notes.push('龟甲前后各伸出一对短腿，腹甲连续，迈步的腿只画一次。')
  if(resting)notes.push('从胸到髋是一个连续躯干，腹部只留一道外轮廓。脚自然落在原有承托面上，明暗交界柔和。')
  if(/护头|抱头|捂.{0,2}耳/.test(visible))notes.push('双手或双蹄护头时，头两侧各一只，左右前臂从各自肩膀连到脸旁。')
  if(/烟囱|烟道|炉膛|壁炉/.test(visible)){
    notes.push('烟道包在完整的墙体内，墙面实心连续。')
    if(/炉膛|壁炉|落灰|黑灰|烟灰/.test(visible))notes.push('从室内只看见拱口以内的炉膛，炉内物体受砖墙遮挡。')
    if(/落灰|黑灰|烟灰|灰.{0,4}落/.test(visible))notes.push('下落的灰从炉膛拱顶内侧开始显现，拱口上方只见完整墙面。')
  }
  if(/门闩/.test(visible))notes.push('闩紧时横闩跨过门缝，闩头伸入门框固定槽。')
  if(/窗/.test(visible)&&/扶|扒|探|趴|抓/.test(visible))notes.push('分清窗内与窗外，探头时下半身被窗台遮住，扶窗的前肢接回各自肩膀。')
  if(/终点线|冲线/.test(visible))notes.push('终点线横贯跑道，线端紧贴指定地标。按本页时刻画出选手和线的间距。')
  return notes.length?mark+'原文和用户明确指定的特殊造型优先。'+notes.join(''):''
}

export function withoutDrawingNotes(prompt){
  return prompt.split('\n').filter(line=>!line.trimStart().startsWith(mark)).join('\n')
}
