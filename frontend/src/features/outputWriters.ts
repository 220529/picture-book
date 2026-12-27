import {capabilities,type BookFormat} from '../../../shared/bookFormat.ts'
import {pagePdf} from '../shared/pagePdf.ts'
import type {Sheet,Typesetting} from './storyCards.ts'
import type {Book} from '../api/index.ts'

// 逐张把同一份排版成品交给不同输出模块。跨页的画布只在 frame 回调里有效，单页 JPEG 可以保留。
export type OutputWriter={
  page?:(sheet:Sheet,jpeg:Blob,index:number)=>Promise<void>
  frame?:(sheet:Sheet,canvas:HTMLCanvasElement,index:number)=>Promise<void>
  finish?:()=>Promise<void>
  dispose?:()=>Promise<void>
}
export type OutputContext={
  format:BookFormat;book:Book;layout:Typesetting
  add:(path:string,blob:Blob)=>Promise<void>
  post:string;seconds:number;signal:AbortSignal;onStep:(n:number)=>void
  videoFailed:()=>void
}
export type WriterFactory=(context:OutputContext)=>OutputWriter|undefined

export const pdfWriter:WriterFactory=({format,add})=>{
  const {video,print}=capabilities(format)
  if(video)return
  const images:Blob[]=[]
  return {
    async page(sheet,jpeg){
      if(print&&sheet.cover)await add('cover-preview.pdf',pagePdf(format,[jpeg]))
      else images.push(jpeg)
    },
    async finish(){
      if(images.length)await add(print?'interior.pdf':'book.pdf',pagePdf(format,images))
    }
  }
}

const videoWriter:WriterFactory=({format,seconds,videoFailed,signal,onStep,add})=>{
  if(!capabilities(format).video||!seconds)return
  let encoder:Awaited<ReturnType<typeof import('./storyVideo.ts').createVideo>>|undefined
  let failed=false
  async function fallback(){
    signal.throwIfAborted()
    failed=true
    videoFailed()
    await encoder?.cancel()
    encoder=undefined
  }
  return {
    async frame(_sheet,canvas,index){
      if(failed)return
      try{
        encoder??=await (await import('./storyVideo.ts')).createVideo(format)
        await encoder.add(canvas,seconds,part=>onStep(index+part),signal)
      }catch{await fallback()}
    },
    async finish(){
      if(!encoder)return
      let mp4:Blob
      try{mp4=await encoder.finish()}catch{await fallback();return}
      encoder=undefined
      await add('story.mp4',mp4)
    },
    async dispose(){await encoder?.cancel()}
  }
}

const textWriter:WriterFactory=({book,layout,post,format,add})=>({
  async finish(){
    if(post)await add('post.txt',new Blob([post]))
    const extras=layout.mode==='only'?[]:layout.extras?.filter(e=>e.text.trim()).map(e=>e.text.trim())??[]
    const blocks=[book.title,...(layout.mode!=='only'&&layout.subtitle?[layout.subtitle]:[]),
      ...book.pages.map(p=>(format.spread?'跨页插画 '+p.num:'第 '+p.num+' 页')+'\r\n'+p.text.trim()),...extras]
    await add('story.txt',new Blob([blocks.join('\r\n\r\n')]))
  }
})

export const defaultWriters:readonly WriterFactory[]=[pdfWriter,videoWriter,textWriter]
