import {storyUnits,pageProblem,suggestEnds} from '../../shared/pagination'
import {styles,audiences,defaultAudience} from '../../shared/bookChoices'
import type {Drawing,Manuscript} from '../src/api'
import type {TextChoice} from '../src/shared/catalog'
import {request,RequestError,type Actor,type Frame,type Job,type Receipt} from './api'
import type {Options,Work} from './library'

type Result={answer:string;pages:{body:string;prompt:string;scene:string}[]}
type Thread={id:string;revision:number}
type Start={id:string;revision:number;choice:Drawing;target:TextChoice;text:Manuscript;reference?:string;rewrite:boolean}
type Draw=Partial<Drawing>&{page?:number;previousImage?:string;redrawAll?:boolean;useReference?:boolean;trial?:number}
export type Create=Drawing&{id:string;title:string;count:number;draw:boolean;adopted:string[];manuscript:Thread}
export type Redesign=TextChoice&{style?:number;design?:string;render?:Drawing}
export type Test=Drawing&{prompt:string;cast?:string;prefix?:string;style?:number;reference?:string}

export function frame(size?:string):Frame{
  const [w,h]=(size||'').split('x').map(Number)
  return w===h?'square':w<h?'portrait':'landscape'
}
export function settings({model,quality,size,format}:Partial<Drawing>){
  return {model:model||undefined,quality,size,format}
}
export async function portrait(src?:string|null){
  if(!src)return null
  if(!/^data:image\/(png|jpeg|webp);base64,/.test(src)&&!/^\/api\/works\/[a-f0-9-]+\/images\/[a-f0-9-]+$/.test(src))throw Error('请重新选择参考图。')
  const img=new Image()
  img.src=src
  await img.decode()
  const canvas=document.createElement('canvas')
  const k=Math.min(1,240/Math.max(img.width,img.height))
  canvas.width=Math.max(1,Math.round(img.width*k))
  canvas.height=Math.max(1,Math.round(img.height*k))
  canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height)
  return canvas.toDataURL('image/png')
}
function confirmFee(actor:Actor,kind:'text'|'image',code?:string,count=1){
  const model=actor.models.find(m=>m.kind===kind&&m.code===code)
  if(!model)throw Error('请选择已授权的'+(kind==='text'?'文字':'绘图')+'模型。')
  const content=kind==='text'?'本次文字和相关上下文':'画面描述、设定和所选参考图'
  if(model.remote&&!confirm('将把'+content+'发送给 '+model.code+'，预计 '+model.fen*count+' 分。继续吗？'))throw Error('已取消请求。')
  return model.fen
}

export function creation(actor:Actor){
  // 同一操作的网络重试共用回执。已收到明确结果后允许主动再画。
  const pending=new Map<string,string>()
  async function submit<T=Receipt>(path:string,body:object,save=false,method='POST'){
    const key=JSON.stringify([path,body])
    const operation=pending.get(key)??crypto.randomUUID()
    pending.set(key,operation)
    try{
      const value=await request<T>(path,actor,method,save?body:{...body,operation},save?{'x-book-operation':operation}:undefined)
      pending.delete(key)
      return value
    }catch(error){
      if(error instanceof RequestError&&error.status<500)pending.delete(key)
      throw error
    }
  }
  const plans=new Map<string,string>()
  async function write(model:string,task:'story'|'chat'|'plan'|'rewrite',instruction:string,story='',segments?:string[],conversation?:Thread,sourceIndex?:number){
    if(segments?.some(p=>p.trim().length>1500))throw Error('单页文字过长，请增加页数。')
    const body={task,model,confirmFen:confirmFee(actor,'text',model),instruction,story,
      count:segments?.length??1,segments,conversation,sourceIndex}
    return submit<Result>('writing',body)
  }
  // 分镜与存稿分两次请求。原样重试时复用同一对操作号，避免重复请求模型。
  async function storyboard(model:string,task:'plan'|'rewrite',instruction:string,story:string,segments:string[],key:string){
    if(segments.some(p=>p.trim().length>(task==='rewrite'?1497:1500)))throw Error('单页文字过长，请增加页数。')
    const body={task,model,confirmFen:confirmFee(actor,'text',model),instruction,story,count:segments.length,segments}
    const fingerprint=JSON.stringify([key,body])
    const operation=plans.get(fingerprint)??crypto.randomUUID()
    plans.set(fingerprint,operation)
    try{
      const result=await request<Result>('writing',actor,'POST',{...body,operation})
      return {...result,planOperation:operation,done:()=>plans.delete(fingerprint)}
    }catch(error){
      if(error instanceof RequestError&&error.status<500)plans.delete(fingerprint)
      throw error
    }
  }
  async function plan({id,revision,choice,target,text,reference,rewrite}:Start){
    const story=text.story.replace(/\r\n?/g,'\n').trim()
    const units=storyUnits(story),spread=!!choice.format?.spread
    const issue=pageProblem(text,spread,units)
    if(issue||!units.length)throw Error(issue||'请先填写故事。')
    const count=text.targetPages?text.targetPages/(spread?2:1):Math.min(48,units.length,Math.max(2,Math.ceil(story.length/75)))
    if(count>48)throw Error('每本最多 48 幅插画，请调整分页。')
    const ends=text.pageEnds??suggestEnds(units,count,text.audience)
    const segments=ends.map((n,i)=>units.slice(ends[i-1]??0,n).join('').trim())
    const {style,audience,layout,freedom,prefix,adapt,targetPages,pageEnds}=text
    const title=text.title.trim()||story.slice(0,16).split(/[，。！？\n]/)[0]||'我的绘本'
    const writer=target.textModel
    const hint=[title,styles[style],audiences[audience??defaultAudience],text.cast,prefix,layout,freedom].filter(Boolean).join('，')
    const ref=await portrait(reference)
    const result=await storyboard(writer,adapt&&!rewrite?'rewrite':'plan',hint,story,segments,id+':'+revision)
    const options:Options={manuscript:true,writer,style,audience,layout,freedom,prefix,adapt,targetPages,pageEnds,ends,...settings(choice)}
    const body={planOperation:result.planOperation,title,style:styles[style],frame:frame(choice.size),story,characters:text.cast,options,
      portrait:ref,revision:revision||undefined,
      pages:result.pages.map(({body,prompt,scene},i)=>({body:adapt&&!rewrite?body:segments[i],prompt,scene,from:null}))}
    const receipt=await submit(revision?'works/'+id+'/draft':'works',body,true,revision?'PUT':'POST')
    result.done()
    return receipt
  }
  function draw(w:Work,b:Draw){
    const {trial,page,model,previousImage}=b
    const previous=page?w.pages[page-1]?.reading_id:undefined
    const count=page||trial?1:b.redrawAll?w.pages.length:w.pages.filter(p=>!p.reading_id).length
    return submit('works/'+w.id+'/draws',{revision:w.revision,model,confirmFen:confirmFee(actor,'image',model,count),
      trial,redrawAll:b.redrawAll||undefined,redraw:previous?{page,previous}:undefined,single:!previous?page:undefined,
      character:previousImage??(b.useReference===false?undefined:w.options.reference),scenes:!previousImage,
      portrait:b.useReference!==false&&!!w.portrait})
  }
  async function trial(w:Work,num:number,choice:Drawing){
    const {id}=await draw(w,{...choice,trial:num})
    for(let i=0;i<180;i++){
      await new Promise(resolve=>setTimeout(resolve,i<10?500:1500))
      const job=await request<Job>('jobs/'+id,actor)
      if(job.state==='done')return
      if(job.state!=='active')throw Error(job.state==='review'?'试画回执待核对，请在设置中查看。':'试画已停止。')
    }
    throw Error('试画仍在进行，请稍后重新打开书稿。')
  }
  async function test(b:Test){
    const {id}=await submit('works',{title:'单张试画',style:styles[b.style??0],characters:b.cast,frame:frame(b.size),
      options:{manuscript:true,prefix:b.prefix,...settings(b)},portrait:await portrait(b.reference),pages:[{body:b.prompt.slice(0,1500),prompt:b.prompt}]},true)
    const path='works/'+id
    try{
      await trial(await request<Work>(path,actor),1,b)
      const w=await request<Work>(path,actor)
      const data=await fetch('/api/'+path+'/images/'+w.pages[0].trial_id)
      if(!data.ok)throw Error('暂时无法读取试画。')
      const blob=await data.blob()
      const src=await new Promise<string>((resolve,reject)=>{
        const file=new FileReader()
        file.onload=()=>resolve(String(file.result))
        file.onerror=()=>reject(file.error)
        file.readAsDataURL(blob)
      })
      return {src,bytes:blob.size,total:1}
    }finally{
      const w=await request<Work>(path,actor)
      if(!w.job)await request(path,actor,'DELETE',{}, {'if-match':String(w.revision)})
    }
  }
  function publish(b:Create){
    const {id,revision}=b.manuscript
    const count=b.draw?b.count-b.adopted.length:0
    return submit('works/'+id+'/publish',{revision,title:b.title,draw:b.draw,adopted:b.adopted,model:b.model||undefined,
      confirmFen:count?confirmFee(actor,'image',b.model,count):undefined})
  }
  async function redesign(w:Work,b:Redesign){
    const style=b.style===undefined?w.style:styles[b.style]
    const segments=w.pages.map(p=>p.body)
    const reply=await storyboard(b.textModel,'plan',[style,b.design,w.characters].filter(Boolean).join('，'),segments.join('\n'),segments,w.id+':redesign')
    const {id}=await submit('works',{planOperation:reply.planOperation,title:w.title,story:w.story,style,frame:w.frame,characters:w.characters,
      options:{...w.options,reference:undefined,series:w.options.series??w.id,style:b.style,writer:b.textModel},
      pages:reply.pages.map(({prompt,scene},i)=>({prompt,scene,body:segments[i]}))},true)
    reply.done()
    if(b.render)await draw(await request<Work>('works/'+id,actor),b.render)
    return {id}
  }
  return {plan,draw,trial,publish,write,test,redesign}
}
