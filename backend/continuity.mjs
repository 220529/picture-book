import {Notice} from './errors.ts'
import {sceneLines} from '../shared/scene.ts'

export const perspective=[
  '同地点连续动作保持机位、视轴、道路走向和地标相对位置，视角变化须有剧情理由。不要镜像翻转，也不要为了丰富画面移动石头、门窗或树木。',
  '把距离画出来。路途遥远时用纵深、逐渐收窄的道路、遮挡和多层中景。远处目标贴近地平线，轮廓小、对比低，细节不可辨；接近途中逐渐变大，到达后才出现近景纹理。同一机位下目标大小不变。',
  '新画、搭建、打开、拿走的物件，先后状态按当页时刻表现。出现前只正面描述原有表面，如平整连续的泥土。横跨通路的标记要连接道路两侧，与行进方向垂直，交代画面中的两个端点和人物站位。需要清楚展示横线时用斜俯视，让道路从近处伸向远方，横线从画面左至右。'
].join('\n')

export const stageGuide=[
  '先按正文核对每个物件何时出现、何时离开视野，想清地点之间的路径与前后距离，再列视角 views 和局部状态 states。pages 数组只填可见的分镜序号 num，从 1 起，与原文 end 无关。序号逐个列出。',
  '每幅画恰好属于一个视角。重复出现的场地与机位共用一条 view，在 space 写明固定机位、前中远景、地标相对路的哪一侧和目标所占画幅。同场连续动作优先沿用同一视角。移动到别处后，按新视角中实际可见的地标另列。不要把整条路线、人物或会变化的物件写进 space。',
  'states 每条 detail 只写一种当时可见的局部状态，用 pages 指定绘制范围，出现前和离开视野后均不列入。变化前的样子可另列一条。多种状态可以重叠，无变化用 []。scene 专注当页角色动作，避免复述或改动固定布局和状态。不要在早先画面用否定句提及未来道具。',
  perspective
].join('\n')
export const stageSchema='"views":[{"pages":[1],"space":"同一机位下固定的空间关系"}],"states":[{"pages":[1],"detail":"只在这些画面能看到的状态"}]'

// 仅展开当前页的视角和状态。图片服务看不到其他页面的道具、位置和事件。
export function pageStages({views,states,pages},required=false){
  if(!required&&views===undefined&&states===undefined)return []
  const fail=()=>{throw new Notice('场景布局与分镜页码不一致，已保留原稿。请重新生成提示词。')}
  if(!Array.isArray(views)||!Array.isArray(states)||views.length>pages.length)fail()
  const slots=pages.map(()=>({details:[]}))
  function apply(row,key,limit,add){
    const value=row?.[key]
    const numbers=row?.pages
    if(typeof value!=='string'||!value.trim()||value.length>limit||!Array.isArray(numbers)||
        !numbers.length||numbers.length>slots.length||new Set(numbers).size!==numbers.length)fail()
    const line=value.trim().replace(/\s+/gu,' ')
    for(const n of numbers){
      if(!Number.isInteger(n)||!slots[n-1])fail()
      add(slots[n-1],line)
    }
  }
  for(const view of views)apply(view,'space',400,(slot,line)=>{
    if(slot.space)fail()
    slot.space=line
  })
  for(const state of states)apply(state,'detail',240,(slot,line)=>{
    if(slot.details.length>=12)fail()
    slot.details.push(line)
  })
  return slots.map(({space,details})=>{
    if(!space)fail()
    return sceneLines(space,details)
  })
}
