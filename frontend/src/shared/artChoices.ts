// 展示顺序独立于服务端画风编号，书稿、偏好和换画风都沿用原编号。
const styleNotes:Record<string,{file:string;use:string;featured?:boolean}>={
  可爱卡通:{file:'cartoon',use:'动物故事、寓言',featured:true},
  温柔水彩:{file:'watercolor',use:'睡前故事、亲情',featured:true},
  立体动画:{file:'animation',use:'冒险、奇幻故事',featured:true},
  轻彩水墨:{file:'ink',use:'古诗、民间传说',featured:true},
  儿童蜡笔画:{file:'crayon',use:'幼儿园趣事、涂鸦'},
  毛绒玩具:{file:'plush',use:'玩偶、安抚故事'},
  剪纸拼贴:{file:'papercut',use:'节日、民俗故事'},
  彩色铅笔:{file:'pencil',use:'校园、成长日记'},
  手工黏土:{file:'clay',use:'手工、想象游戏'},
  平涂童书:{file:'flat',use:'颜色、形状认知'},
  温暖水粉:{file:'gouache',use:'自然、四季故事'},
  毛线编织:{file:'knit',use:'冬日、家庭故事'}
}
export function styleChoices(styles:string[],exclude?:string){
  return styles.map((style,key)=>{
    const [name,...notes]=style.split('，')
    return {key,name,hint:notes.join('，'),...styleNotes[name],disabled:style===exclude}
  }).sort((a,b)=>Number(!!b.featured)-Number(!!a.featured))
}
export function styleFile(style:string){
  return styleNotes[style.split('，')[0]]?.file
}

export const layoutChoices=[
  {key:'float',name:'全图浮字',use:'看大图，边看边讲',hint:'画面上方为正文留出空间。阅读时可以调整全书或单页的文字位置。'},
  {key:'below',name:'图上文下',use:'文字多，图文分开',hint:'文字始终排在图下。插画可以用满整个画面，适合长段落或多人场景。'},
  {key:'space',name:'画内留白',use:'短句、儿歌',hint:'画面右侧给短句留白。每页正文超过 32 字时，整段排到图下。'},
  {key:'bubble',name:'对白气泡',use:'角色对话',hint:'只有一段中文双引号内的对白且不超过 14 字时，对白放进气泡，旁白排在图下。其他页全文排在图下。'}
]
// 原“智能排版”和“对白气泡”按页使用同一规则。只合并展示，保留旧书稿的值。
export const displayLayout=(value:string)=>value==='auto'?'bubble':value
export const layouts:Record<string,string>=Object.fromEntries(layoutChoices.map(({key,name})=>[key,name]))
layouts.auto=layouts.bubble

export const freedoms=[
  {value:'faithful',label:'紧扣原文',hint:'只画原文里的情节和道具。'},
  {value:'balanced',label:'适度发挥',hint:'补充环境、色彩和角色神态。'},
  {value:'creative',label:'增添巧思',hint:'在画里藏些呼应情节的小线索。'}
]
