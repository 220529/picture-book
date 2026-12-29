import {pageProblem,storyUnits,suggestEnds} from '../../shared/pagination.ts'
import type {Book,Draft,DraftPage} from './api.ts'

export function blankPage():DraftPage{return {body:'',prompt:'',scene:'',from:null}}
export function startDraft(edit?:Book,sample?:Book):Draft{
  return {
    title:edit?.title??'',style:edit?.style??sample?.style??'水彩',story:edit?.story??'',
    characters:edit?.characters??'',frame:edit?.frame??sample?.frame??'landscape',
    pages:edit?.pages.map(page=>({
      from:page.num,body:page.body,prompt:page.prompt??'',scene:page.scene??''
    }))??[blankPage()]
  }
}

export function paginate(story:string,total:number):DraftPage[]{
  if(!story.trim())throw Error('请先输入故事原文。')
  if(!Number.isInteger(total)||total<1||total>48)throw Error('请输入 1 到 48 之间的整数页数。')
  const units=storyUnits(story)
  const issue=pageProblem({targetPages:total},false,units)
  if(issue)throw Error(issue)
  // 短句过多时先合并连续片段，限制分页评分矩阵的规模。
  const stride=Math.ceil(units.length/1200)
  const groups:string[]=[]
  for(let i=0;i<units.length;i+=stride)groups.push(units.slice(i,i+stride).join(''))
  let start=0
  return suggestEnds(groups,total).map((end,i)=>{
    const body=groups.slice(start,end).join('').trim()
    start=end
    if(body.length>1500)throw Error('第 '+(i+1)+' 页超过 1500 字，请增大页数或在原文中换行。')
    return {...blankPage(),body,prompt:body}
  })
}

export function coversStory(draft:Draft){
  const compact=(s:string)=>s.replace(/\s/g,'')
  return compact(draft.story)===compact(draft.pages.map(p=>p.body).join(''))
}

// 只调整相邻页的文字边界。保留作者已经单独写过的画面描述。
export function shiftBoundary(pages:DraftPage[],index:number,direction:'push'|'pull'){
  const left=pages[index],right=pages[index+1]
  if(!left||!right)throw Error('请选择相邻的两页。')
  const first=storyUnits(left.body)
  const second=storyUnits(right.body)
  if(direction==='push'){
    if(first.length<2)throw Error('本页只有一段，无法移出。')
    second.unshift(first.pop()!)
  }else{
    if(second.length<2)throw Error('下一页只有一段，无法移入。')
    first.push(second.shift()!)
  }
  function revise(page:DraftPage,units:string[]){
    const body=units.join('').trim()
    if(body.length>1500)throw Error('移动后正文超过每页 1500 字。')
    return {...page,body,prompt:page.prompt===page.body?body:page.prompt}
  }
  const result=pages.slice()
  result[index]=revise(left,first)
  result[index+1]=revise(right,second)
  return result
}

export const exampleStory=`小兔米米在草地上捡到一封信。
信封上画着一朵蓝色的小花。
她把信举到阳光下。
一只蓝蝴蝶从花丛里飞了出来。
“这是寄给谁的信呀？”
蝴蝶扇扇翅膀往前飞。
米米跟着它跑下小山坡。
坡脚有条亮晶晶的小溪。
小桥在昨天的大雨里冲走了。
米米找来一片宽宽的荷叶。
她把信放在围巾里包好。
荷叶小船轻轻驶离岸边。
一条小鱼帮她推了一把。
岸边的芦苇朝她弯下腰。
米米跳上岸拍了拍裙子。
蝴蝶停在一棵老橡树下。
树下开满信封上那样的蓝花。
花丛里传来一声小小的喷嚏。
一只刺猬正等着远方的来信。
米米把信递到他手上。
信里夹着几颗圆圆的种子。
他们一起把种子种进泥土。
春天来了，山坡开满蓝花。
这一次，米米也收到了一封信。`
