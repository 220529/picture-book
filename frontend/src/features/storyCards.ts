import type {Book} from '../api/index.ts'

import {wrapText} from '../../../shared/floatText.ts'
export {wrapText}

import {formatError,capabilities,outputPixels,type BookFormat} from '../../../shared/bookFormat.ts'
import {typefaces,type Typeface} from '../../../shared/typography.ts'
import type {Positions} from '../../../shared/placement.ts'

export type Layout='book'|'float'|'below'|'only'
export type Extra={text:string;index:number}
export type Typesetting={
  face?:Typeface;splitText?:boolean;titlePage?:boolean;folios?:boolean;ruby?:boolean;annotations?:Record<number,string>
  sides?:Record<number,'left'|'right'>;subtitle?:string;extras?:Extra[]
  format:BookFormat;mode:Layout;fill:boolean;positions:Positions;scale:number;title:string;cover:number
}
export type Sheet={
  front:boolean;spread:boolean;number:number;ruby:boolean;subtitle?:string;extra?:number
  index:number;cover:boolean;mode:string;lines:string[];font:number;layer?:string[]
}
export const font=(size:number,face:Typeface='song')=>'600 '+size+'px '+typefaces[face].family

// 以实际字宽分页。长段落复用同一幅图，始终保留完整正文。
export function splitLines(lines:string[],max=5){
  const groups:string[][]=[]
  const stop=/[。？！…!?][”’」』]?$/
  for(let start=0;start<lines.length;){
    let end=Math.min(lines.length,start+max)
    if(end<lines.length){
      const before=end
      while(end>start+2&&!stop.test(lines[end-1]))end--
      if(!stop.test(lines[end-1]))end=before
      if(lines.length-end===1&&end-start>2)end--
    }
    groups.push(lines.slice(start,end))
    start=end
  }
  return groups
}

// 文字区域须避开裁切、装订边或竖屏交互区。所有坐标使用成品像素。
export function bounds(f:BookFormat){
  const {width:w,height:h}=outputPixels(f)
  const {print,post,video}=capabilities(f)
  const inset=print?Math.ceil((8+f.bleed!)*300/25.4):0
  const left=Math.max(inset,Math.round(w*(post?.095:.055)))
  const top=Math.max(inset,Math.round(h*(video?.1:post?.085:.055)))
  const bottom=video?Math.round(h*.165):top
  const right=video?Math.round(w*.17):left
  return {w,h,left,top,right,bottom,available:w-left-right}
}

export function sheets(book:Book,layout:Typesetting){
  const f=layout.format
  const issue=formatError(f)
  if(issue)throw Error(issue)
  const {w,h,available,top,bottom}=bounds(f)
  const c=document.createElement('canvas').getContext('2d')!
  const cards:Sheet[]=[]
  const {post,print,split,video}=capabilities(f)
  const mobile=split&&(layout.splitText??video)
  const base=Math.min(w,h)*(post?.044:print?.047:.052)
  let number=1
  function make(index:number,text:string,role:'cover'|'front'|'body'|'extra',extra?:number){
    const page=book.pages[index]
    const cover=role==='cover',front=role==='front',body=role==='body'
    const spread=body&&!!f.spread
    const title=cover||front
    const style=layout.mode==='book'?(page.layout||book.layout):layout.mode
    const ruby=body&&!!layout.ruby&&style!=='only'
    const mode=!body?'float':ruby&&style!=='float'?'below':style
    const common={index,cover,front,extra,mode,spread,ruby}
    if(mode==='only'||front&&layout.mode==='only'){
      cards.push({...common,lines:[],font:0,number:number++})
      if(spread)number++
      return
    }
    const quote=mode==='bubble'?text.match(/“([^”\n]{1,14})”/):undefined
    const layer=mode==='space'?text:quote?.[1]
    const caption=quote?(text.slice(0,quote.index).replace(/[：:]\s*$/,'。')+text.slice(quote.index!+quote[0].length)).trim():layer?'':text
    const size=Math.round(base*(title?(post?2.0:1.48):layout.scale))
    const subtitle=title?layout.subtitle?.trim():undefined
    // 正文按单页可用宽度排版。跨页时文字只占一侧，避免压到装订线。
    for(let px=size;px>=Math.max(9,Math.floor(base*.56));px--){
      c.font=font(px,layout.face)
      const width=(s:string)=>ruby?Array.from(s).reduce((sum,ch)=>sum+(/\p{Script=Han}/u.test(ch)?px:c.measureText(ch).width),0):c.measureText(s).width
      const leading=px*(ruby?1.84:1.5)
      const lines=wrapText(caption,width,available)
      const area=layer?wrapText(layer,width,available*.43):undefined
      const textHeight=Math.min(h*(post?.40:.45),h-top-bottom-h*.22)
      if(area&&area.length*leading>h*.42)continue
      const limit=Math.min(5,Math.floor(textHeight/leading))
      if(limit<1)continue
      const groups=mobile&&body&&!area&&!ruby&&px<=Math.round(size*.88)?splitLines(lines,limit):[lines]
      if(mobile&&body&&!area&&!ruby&&groups.some(group=>group.length>limit))continue
      if(groups.some(group=>group.length*leading+(subtitle?px:0)>textHeight))continue
      for(const group of groups){
        cards.push({...common,lines:group,font:px,layer:area,subtitle,number:cover?0:number++})
        if(spread)number++
      }
      return
    }
    throw Error(title?'封面标题太长，请缩短标题。':(body?'第 '+page.num+' 页':'附加页')+'在当前尺寸下放不下完整正文，请更换尺寸或精简文字。')
  }
  const title=layout.title.trim().replace(/\s+/g,' ')
  if(layout.mode!=='only')make(layout.cover,title,'cover')
  if(print&&(f.spread||layout.titlePage&&layout.mode!=='only'))make(layout.cover,title,'front')
  book.pages.forEach((p,i)=>make(i,p.text,'body'))
  if(layout.mode!=='only')layout.extras?.forEach(({text,index},i)=>{
    if(text.trim())make(index,text.trim(),'extra',i)
  })
  return cards
}

export function pageTotal(cards:Sheet[]){
  return cards.reduce((n,s)=>n+(s.cover?0:s.spread?2:1),0)
}

export function sheetLabel(s:Sheet){
  if(s.cover)return '封面'
  if(s.front)return s.lines.length?'扉页':'空白页'
  if(s.extra!==undefined)return '附页 '+(s.extra+1)
  return '第 '+s.number+(s.spread?'–'+(s.number+1):'')+' 页'
}
