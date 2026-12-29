import {isOnline,originalUrl,type Book} from '../api/index.ts'
import {StoryZip} from '../shared/zip.ts'
import {capabilities,names,sizeLabel} from '../../../shared/bookFormat.ts'
import {pageTotal,sheetLabel,type Sheet,type Typesetting} from './storyCards.ts'
import {renderSheet,splitSpread} from './sheetRenderer.ts'
import {defaultWriters,type WriterFactory,type OutputContext} from './outputWriters.ts'

export function download(blob:Blob,title:string){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download=title.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}

const jpeg=(a:HTMLCanvasElement)=>new Promise<Blob>((resolve,reject)=>{
  a.toBlob(blob=>blob?resolve(blob):reject(Error('生成图片失败。')),'image/jpeg',.96)
})

type ExportOptions={writers?:readonly WriterFactory[];post:string;originals:boolean;seconds:number;signal:AbortSignal;onStep:(n:number)=>void}
export async function exportStory(book:Book,cards:Sheet[],layout:Typesetting,options:ExportOptions){
  const {post,originals,seconds,signal,onStep}=options
  const zip=new StoryZip()
  const f=layout.format
  const {print}=capabilities(f)
  const num=(i:number)=>String(i).padStart(3,'0')
  const report=[
    '《'+book.title+'》 · '+names[f.kind]+' · '+sizeLabel(f),book.style.split('，')[0]+' · '+(layout.fill?'居中裁切':'保留整图'),
    '插画 '+book.pages.length+' 幅 · '+(print?'内页':'封面以外')+' '+pageTotal(cards)+' 页'+(f.spread?' · 正文两页一图':''),
    cards.some(s=>s.ruby)?'正文已注音。印前请复核多音字、专名和轻声。':'',
    print?'每边出血 '+f.bleed+' mm。PDF 为 RGB 单页图片，按 300 PPI 排版。低于 300 PPI 的原图请交厂前核对清晰度。':'',
    print?'内页未拼版。请按厂方模板制作含封底、书脊的整封，确认装订、页数及颜色要求。':'',
    '图片编号 / 原书页码 / 原图像素 / 成品像素'+(print?' / 原图有效 PPI':'')
  ].filter(Boolean)
  let low=0
  let videoFailed=false
  const context:OutputContext={book,layout,format:f,add:zip.add.bind(zip),post,seconds,signal,onStep,
    videoFailed:()=>{videoFailed=true}}
  const writers=(options.writers??defaultWriters).flatMap(create=>create(context)??[])
  try{
    for(const [i,sheet] of cards.entries()){
      signal.throwIfAborted()
      const a=await renderSheet(book,sheet,layout)
      const page=book.pages[sheet.index]
      const file=sheet.cover?'000-cover':num(i+(cards[0].cover?0:1))
      const ppi=Number(a.dataset.ppi)
      if(sheet.spread)await zip.add('spreads/'+num(page.num)+'.jpg',await jpeg(a))
      const pages=sheet.spread?splitSpread(a,f):[a]
      for(const [j,canvas] of pages.entries()){
        signal.throwIfAborted()
        const key=sheet.cover?file:num(sheet.number+j)
        const data=await jpeg(canvas)
        const label=sheet.front?sheetLabel(sheet):'插画 '+page.num+(sheet.spread?(j?' 右页':' 左页'):'')
        report.push([key,label,a.dataset.source,canvas.width+' × '+canvas.height,
          ppi?ppi+(ppi<300?'（请核对）':''):''].filter(Boolean).join(' / '))
        await zip.add('images/'+key+'.jpg',data)
        for(const writer of writers)await writer.page?.(sheet,data,j)
        if(canvas!==a)canvas.width=0
      }
      if(ppi&&ppi<300)low++
      for(const writer of writers)await writer.frame?.(sheet,a,i)
      a.width=0
      onStep(i+1)
    }
    for(const writer of writers){
      signal.throwIfAborted()
      await writer.finish?.()
    }
  }finally{
    await Promise.all(writers.map(writer=>writer.dispose?.()))
  }
  signal.throwIfAborted()
  await zip.add('specs.txt',new Blob([report.join('\r\n')]))
  if(originals){
    for(const [i,p] of book.pages.entries()){
      signal.throwIfAborted()
      const ext=isOnline()?'png':p.image?.match(/\.(png|jpeg|webp)$/)?.[1]
      if(!p.image||!ext)throw Error('第 '+p.num+' 页缺少可用插图。')
      const res=await fetch(originalUrl(book.id,p.image),{signal})
      if(!res.ok)throw Error('读取第 '+p.num+' 页原图失败。')
      await zip.add('art/'+num(p.num)+'.'+ext,await res.blob())
      onStep(cards.length+i+1)
    }
  }
  return {file:zip.finish(),low,videoFailed}
}
