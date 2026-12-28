import {Notice} from './errors.ts'
import {sceneLines} from '../shared/scene.ts'

export const perspective=[
  '同地点连续动作保持机位、视轴、道路走向和地标相对位置，视角变化须有剧情理由。不要镜像翻转，也不要为了丰富画面移动石头、门窗或树木。',
  '脚尖和身体顺着脚下这段路的去向，弯道沿弧线转向，不抄近路直指远处目标。向前拍用背面或侧背，回望来路时重新判断近远和左右。角色边走边回头只转头，除非正文确实折返。不要为展示正脸调转身体。',
  '从机位判断能看到多远。远处目标可见时靠近地平线，轮廓小、对比低。沿途可以时隐时现。远处角色已抵达，镜头仍在远方时，目标和角色都要小。同一机位下固定地标大小不变。',
  '物件按当页时刻出现和变化。出现前只正面描述原有表面，如平整连续的泥土。横跨通路的标记连接道路两侧，与行进方向垂直。斜俯视交代横线端点和人物站位，弯道路段可在平直的起点之后转弯。',
  '同一动作的前后两拍像架着相机连拍。固定镜头高度、取景范围和视轴。用画面坐标写清近处两侧边缘从哪里入画、中景在哪里转折、远景被什么遮住。原地的人物保留站位，只改变动作。'
].join('\n')

// 让文本模型在同一次分镜中先定路程，再按机位裁出当前可见的部分。
const journeyGuide=[
  '先按时间线推演位置。比较各角色的速度、领先距离、中途停留和相遇时刻，想清故事需要多长的路。若有人停下睡了一觉，另一人走了很久才追上，画面要容得下这段时间。反复出现的休息处用同一组地标，不能与目的地混为一处。用 states 表现时间经过的可见线索，如树影逐渐移动，连续几秒保持光照一致，不能擅自改变时段。',
  '有行程才填 routes，否则用 []。每条用 pages 列出同一路段出现的分镜，含休息、回望和换机位。scale 长途用 long，短程用 short。shape 弯道用 winding，直道用 straight，其他可省略。优先尊重正文和用户指定的地形。路形未指定的长途自然小径优先顺地形蜿蜒，分几段绕过遮挡，再从远处露出。百米直道保持直路，笔直长路用透视表现距离。path 只写共用路面、坡势与弯向特征，方向以去程为准，最多 180 字。人物、目标、临时道具和局部地标不写入 path。不同路段可分开写，每幅只属一条主路。',
  '有目的地的行程逐个 views 填 sight，表示从机位看目的地的视野。回拍来路用 back，前路被挡住或出画用 hidden，仅远处可辨用 far，近处可见用 near，机位就在目的地用 here。无方向性目标则省略。space 只写眼前路段和能看见的地标，具体写清路在哪里转出视野、被什么遮住，远景能看见哪一小部分。回望或被挡时，本页画面描述中不要点名画外目标。正文明确要能指认或发现目标时，给出合理的视线通道。',
  '复核相邻镜头。让孩子仅凭图就能看懂为什么还要走很久、为什么此刻才看见对方。若长途开场一眼就能走到终点，调整纵深和遮挡。先后发生的关键动作分清时刻，抵达或触碰前保留可见间距。只输出分镜结果。'
].join('\n')

export const stageGuide=[
  '先按正文核对每个物件何时出现、何时离开视野，想清地点之间的路径与前后距离，再列视角 views 和局部状态 states。pages 数组只填可见的分镜序号 num，从 1 起，与原文 end 无关。序号逐个列出。',
  journeyGuide,
  '仅在需要时给 pages 加 motion。可见起跑线且准备出发填 ready，已越过起跑线且线仍可见填 start，沿路前进填 forward。其余省略。scene 写明谁在前进，身体顺着脚下路段朝哪一侧，视线朝哪里。休息者睡姿、身体朝向、脚与附近物件的间隙保持到醒来。经过休息者时，行进者只抬头看对方。',
  '比赛先定位起点、转弯和终点。终点标记已画好且看得见时，用 states 把它和地标一起固定到每个可见镜头，哪怕远处只有一小笔。若标在树下，固定树干数和线端紧挨树根的关系。近景交代胜负时填 finish，例如 {"before":["乙"],"after":["甲"]}，只列本页看得见的选手，按脚和身体是否已越过终点线分组，空组用 []。不列裁判。远眺、途中和非比赛页填 null。还差几步、正在靠近、到树下都不能推断已越线。明确越线时画完成的瞬间，先越线再庆祝。',
  '相邻的 ready 和 start 共用一条 view。默认从起点正后方略高处沿去程拍摄，路从画面下方向中景延伸。space 明确两侧路沿、路边参照物和第一处转弯在画面中的位置，直道写消失点。起跑线两端接哪一侧路沿、靠近哪个参照物写在共用的 states 中。scene 不重写路形，不移动裁判，不切成侧拍。',
  '每幅画恰好属于一个视角。同一机位共用一条 view，space 写固定机位、前中远景、地标相对路的哪一侧。换位置或转向后另列视角。不要把整条路线、人物或会变化的物件写进 space。系统会逐页加入 path。',
  'states 每条 detail 写一种可见状态，用 pages 列出它成立且入画的所有页。环境或道具省略 role。角色持续的姿势、表情或持物要单独列一条，role 填 cast 中的名字，detail 写画得出来的特征。正文说“还、仍、一直”时尤其要核对，直到明确改变才结束。换镜头不改变角色状态。没有要保持的状态用 []。',
  '重复出现的门窗、家具、容器、炉具和地标各自沿用同一描述，写明材质、形状、把手或支撑、空间连接和可见部分。损坏后碎片也要认得出原物。镜头隔着墙时遵守遮挡。递进式叩门场景在紧闭的窗后逐次增加已进屋且正在回应的角色。转入偷袭时让窗户空下来，保留悬念。',
  '例如熟睡时写“双眼闭合，眼睑是两条弯弧，身体放松”。梦中动一下、发出声音仍可熟睡。醒来的画面另写新表情。只按正文选定的瞬间描述，不把猜测或后页的动作提前。scene 专注当页动作，不改动固定布局或持续状态。不要在早先画面用否定句提及未来道具。',
  perspective
].join('\n')
export const stageSchema='"routes":[{"pages":[1],"scale":"long","shape":"winding","path":"跨机位共用的路形"}],"views":[{"pages":[1],"sight":"far","space":"本机位能看见的空间关系"}],"states":[{"pages":[1],"role":null,"detail":"只在这些画面能看到的状态"}]'

const scales={long:'长途，画出有层次的纵深。',short:'短程，保持紧凑的空间尺度。'}
const shapes={winding:'顺着地形蜿蜒，只画当前可见的弧段。',straight:'保持直路，路沿按透视收窄。'}
const sights={
  back:'回望来路。画面沿来路展开，去程前方在镜头外。',
  hidden:'前路只画到遮挡处或画框边缘，更远处留在视野之外。',
  far:'远望。近中远景逐层缩小，远处保留地标的特征轮廓。已出现且需要辨认的标记用小而清楚的色差表现。',
  near:'前方已近。保留最后一段路面，能辨认目标的形状。',
  here:'机位在目的地。以近景交代地标的局部纹理与人物位置。'
}

const movement={
  ready:'参赛者并排等在起跑线的起点一侧，所有落脚点与线之间露出一小段路面，脚尖朝向线另一侧的出发路段。',
  start:'参赛者已跨过横线，背向起跑线，身体、脚尖和迈步方向都顺着前方第一段路。',
  forward:'行进者的躯干与脚尖顺着路面，沿脚下路段前进，回望时只转头。'
}

// 只补明确点名、仍在睡的旁白。问句、对白、猜测和本页已经醒来的情节由分镜处理。
// 角色表的“大眼睛”是造型特征，不能代替正在睡觉时的表情。
export function sleepingRoles(text,roles){
  const narration=text.replace(/“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"/gu,' ')
  if(/[醒睁“”「」『』‘’"]|张开.{0,3}眼|眼.{0,3}张开/u.test(narration))return []
  const sleepers=new Set()
  for(const sentence of narration.split(/(?<=[。！？!?\n])/u)){
    const line=sentence.trim()
    const match=/^(.+?)(?:还在|仍在|仍然在|依然在|仍然|依然)(?:呼呼|香甜地)?睡(?:着|觉|大觉|得正香)?(?:呢|呀|啊)?[。！!]?$/u.exec(line)
    if(match&&roles.includes(match[1]))sleepers.add(match[1])
  }
  return [...sleepers]
}

const crossed=names=>names.join('、')+'全身和所有脚都在终点线另一侧，最后一只脚与线之间也露出一段路面。'

// 分镜漏填 finish 时，只认可明确点名、已经完成且本页可见的越线动作。
export function crossingState(text,{roles,finish,scene},stage){
  if(!/终点线|冲线/.test((stage??'')+scene))return ''
  const narration=text.replace(/“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"/gu,' ')
  const sentences=narration.split(/[。！!\n]/u)
  const names=roles.filter(name=>sentences.some(sentence=>{
    const line=sentence.trim()
    return line.startsWith(name)&&/^(?:终于|已经|第一个|率先)?(?:爬|跑|跳|跨|冲|迈|越)过了终点线$/u.test(line.slice(name.length))
  }))
  if(names.some(name=>finish?.before.includes(name)))throw new Notice('越线分镜与本页正文矛盾，请重新分镜。')
  const missing=[...new Set(names.filter(name=>!finish?.after.includes(name)))]
  return missing.length?crossed(missing):''
}

// 把同一处起点当作独立的固定布局。即使上一幅也在这里，画线前的路面不适合当起跑参考。
function alignStart(slots,pages){
  for(let i=1;i<pages.length;i++){
    if(pages[i-1]?.motion!=='ready'||pages[i]?.motion!=='start')continue
    const ready=slots[i-1],start=slots[i]
    if(!ready.space||!start.space||ready.lookingBack||ready.path!==start.path||ready.sight!==start.sight)continue
    const layout=ready.space+' 固定起点全景，略俯视。画面下部只有一道起跑线，线的两端分别止于近处左右路沿，横跨整条路，与脚下路段垂直。两侧路沿从线端向中景连续收窄。'
    ready.space=start.space=layout
  }
}

// 仅展开当前页的视角和状态。图片服务看不到其他页面的道具、位置和事件。
export function pageStages({views,states,routes,pages},required=false){
  if(!required&&views===undefined&&states===undefined&&routes===undefined&&!pages.some(p=>p?.finish!=null))return []
  const fail=()=>{throw new Notice('场景布局与分镜页码不一致，已保留原稿。请重新分镜。')}
  if(!Array.isArray(views)||!Array.isArray(states)||views.length>pages.length)fail()
  if(routes!==undefined&&(!Array.isArray(routes)||routes.length>pages.length))fail()
  const slots=pages.map(()=>({details:[]}))
  function cue(choices,key){
    if(key==null)return ''
    if(typeof key!=='string'||!Object.hasOwn(choices,key))fail()
    return choices[key]
  }
  function apply(row,key,limit,add){
    const value=row?.[key]
    const numbers=row?.pages
    if(typeof value!=='string'||!value.trim()||value.length>limit||!Array.isArray(numbers)||
        !numbers.length||numbers.length>slots.length||new Set(numbers).size!==numbers.length)fail()
    const line=value.trim().replace(/\s+/gu,' ')
    for(const n of numbers){
      if(!Number.isInteger(n)||!slots[n-1])fail()
      add(slots[n-1],line,pages[n-1])
    }
  }
  for(const route of routes??[])apply(route,'path',180,(slot,line)=>{
    if(slot.path)fail()
    slot.path=cue(scales,route.scale)+cue(shapes,route.shape)+line
    slot.longBend=route.scale==='long'&&route.shape==='winding'
  })
  for(const view of views)apply(view,'space',400,(slot,line)=>{
    if(slot.space)fail()
    slot.space=line
    slot.lookingBack=view.sight==='back'
    slot.distant=['far','hidden','back'].includes(view.sight)
    slot.sight=cue(sights,view.sight)
    if(slot.longBend&&view.sight==='far'){
      slot.sight+='近处的路转入遮挡后消失，远处一小截沿近段走势接续，通到可见地标脚下。中间隔着几层景物，能看出是同一条路，不凭空分岔。'
    }
  })
  for(const state of states)apply(state,'detail',240,(slot,line,page)=>{
    const role=state.role
    if(role!=null){
      if(typeof role!=='string'||!role.trim())fail()
      // 状态的有效期可以跨越空镜头，但不能凭状态把角色带进画面。
      if(!Array.isArray(page.roles)||!page.roles.includes(role))return
    }
    if(slot.details.length>=12)fail()
    slot.details.push(role?role+'：'+line:line)
  })
  alignStart(slots,pages)
  return slots.map(({space,details,path,sight,lookingBack,distant},i)=>{
    if(!space)fail()
    const action=cue(movement,pages[i]?.motion)
    if(action)details.push(action+(lookingBack?'镜头朝向来路，顺路赶来的角色面向镜头。':'沿去程向前拍时画背面或侧背。侧拍时保持横向行进，回头只转头颈。'))
    const {finish,roles,motion}=pages[i]??{}
    if(finish!=null){
      const {before,after}=finish
      if(!Array.isArray(before)||!Array.isArray(after)||!Array.isArray(roles)||
        motion==='ready'||motion==='start'||distant||!before.length&&!after.length)fail()
      const runners=[...before,...after]
      if(new Set(runners).size!==runners.length||runners.some(name=>typeof name!=='string'||!name.trim()||!roles.includes(name)))fail()
      details.push('终点线横跨道路，固定线端位置，线两侧留足画面。'+
        (before.length?before.join('、')+'全身仍在来路一侧，最前端与线之间留出清晰路面。':'')+
        (after.length?crossed(after):''))
    }
    return sceneLines(space,details,path,sight)
  })
}
