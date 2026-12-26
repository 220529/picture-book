import {imageUrl,type Book} from '../api/index.ts'
import {StoryZip} from '../shared/zip.ts'

import {wrapText,textSpots} from '../../../shared/floatText.ts'
export {wrapText}

export type Format=1440|1920
export type Sheet={index:number;cover:boolean;lines:string[];font:number}
const font=(size:number)=>'600 '+size+'px "Songti SC","STSong","PingFang SC",serif'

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

export function sheets(book:Book,cover:number){
  const c=document.createElement('canvas').getContext('2d')!
  const cards:Sheet[]=[]
  function make(index:number,text:string,isTitle:boolean){
    const size=isTitle&&Array.from(text).length<20?80:56
    c.font=font(size)
    const lines=wrapText(isTitle?text.replace(/\s+/g,' '):text,s=>c.measureText(s).width,916)
    for(const group of isTitle?[lines]:splitLines(lines)){
      cards.push({index,cover:isTitle,lines:group,font:size})
    }
  }
  make(cover,book.title,true)
  book.pages.forEach((p,i)=>make(i,p.text,false))
  return cards
}

export type Typesetting={floating:boolean;fill:boolean;positions:Record<number,number>}
export async function renderSheet(book:Book,cards:Sheet[],i:number,h:Format,layout?:Typesetting){
  const sheet=cards[i]
  const page=book.pages[sheet.index]
  if(!page?.image)throw Error('插图未齐，请先完成绘制。')
  const img=new Image()
  img.src=imageUrl(book.id,page.image)
  try{await img.decode()}catch{throw Error('第 '+page.num+' 页插图无法读取，请检查后再下载。')}
  const a=document.createElement('canvas')
  a.width=1080;a.height=h
  const c=a.getContext('2d')!
  const margin=h===1920?278:110
  const gap=sheet.font*1.53
  const textHeight=gap*sheet.lines.length
  const bottom=h-margin
  const y=Math.min(bottom-textHeight-76,h*.715)
  const iw=img.naturalWidth,ih=img.naturalHeight
  function paint(area:number){
    c.fillStyle='#fff9eb'
    c.fillRect(0,0,1080,h)
    // 仅在全图浮字的满版预览里居中裁切。原图和图上文下排版始终保留完整画面。
    c.save()
    c.beginPath();c.rect(0,0,1080,area);c.clip()
    const draw=(scale:number)=>c.drawImage(img,(1080-iw*scale)/2,(area-ih*scale)/2,iw*scale,ih*scale)
    if(area===h&&layout?.fill){
      draw(Math.max(1080/iw,area/ih))
    }else{
      c.filter='blur(40px)';c.globalAlpha=.42
      draw(Math.max(1080/iw,area/ih)*1.2)
      c.filter='none';c.globalAlpha=1
      draw(Math.min(1080/iw,area/ih))
    }
    c.restore()
  }
  const credit=sheet.cover?'亲子共读    ·    AI 辅助创作':i+' / '+(cards.length-1)+'     ·     AI 辅助创作'
  if(layout?.floating??book.layout==='float'){
    paint(h)
    const content=sheet.lines.join('')
    let spots=textSpots(a,1080,h,content,sheet.font,margin+36)
    if(!spots.length)spots=textSpots(a,1080,h,content,sheet.cover?52:46,margin+36)
    a.dataset.positions=String(spots.length)
    if(spots.length){
      const spot=spots[(layout?.positions[i]??0)%spots.length]
      c.fillStyle=spot.ink
      c.textBaseline='middle'
      c.font=spot.font
      spot.lines.forEach((s,j)=>c.fillText(s,spot.x,spot.y+(j+.5)*spot.leading))
      const [r,g,b]=c.getImageData(540,bottom+30,1,1).data
      const bright=r*.213+g*.715+b*.072>126
      c.fillStyle=bright?'#18352f':'#fffdf5'
      c.shadowColor=bright?'#fffdf5':'#162a24'
      c.shadowBlur=4
      c.textAlign='center'
      c.font='500 30px "PingFang SC",sans-serif'
      c.fillText(credit,540,bottom+30)
      return a
    }
  }
  paint(y)
  c.fillStyle='#e7aa64';c.fillRect(0,y,1080,6)
  c.textAlign='center';c.textBaseline='middle'
  c.fillStyle='#203f35';c.font=font(sheet.font)
  const start=(y+bottom-textHeight+gap)/2
  sheet.lines.forEach((s,j)=>c.fillText(s,540,start+j*gap,950))
  c.fillStyle='#48635a';c.font='500 30px "PingFang SC",sans-serif'
  c.fillText(credit,540,bottom+30)
  return a
}

export function download(blob:Blob,title:string){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download=title.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}

const jpeg=(a:HTMLCanvasElement)=>new Promise<Blob>((resolve,reject)=>{
  a.toBlob(blob=>blob?resolve(blob):reject(Error('生成图片失败。')),'image/jpeg',.95)
})

export async function exportStory(book:Book,cards:Sheet[],height:Format,post:string,originals:boolean,onStep:(n:number)=>void,layout?:Typesetting){
  const zip=new StoryZip()
  const num=(i:number)=>String(i).padStart(3,'0')
  for(let i=0;i<cards.length;i++){
    const a=await renderSheet(book,cards,i,height,layout)
    await zip.add('images/'+num(i)+(i?'':'-cover')+'.jpg',await jpeg(a))
    a.width=0
    onStep(i+1)
  }
  await zip.add('post.txt',new Blob([post]))
  if(originals){
    for(const p of book.pages){
      const ext=p.image?.match(/\.(png|jpeg|webp)$/)?.[1]
      if(!p.image||!ext)throw Error('第 '+p.num+' 页缺少可用插图。')
      const res=await fetch(imageUrl(book.id,p.image))
      if(!res.ok)throw Error('读取第 '+p.num+' 页原图失败。')
      await zip.add('art/'+num(p.num)+'.'+ext,await res.blob())
      onStep(cards.length+p.num)
    }
    await zip.add('story.txt',new Blob([book.title+'\r\n\r\n'+book.pages.map(p=>p.text).join('')]))
  }
  return zip.finish()
}
