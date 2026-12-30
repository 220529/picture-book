// 在接口边界将线上授权的书目、任务和书稿转成主线组件使用的数据。
import {styles,samples,audiences,ageHints,defaultAudience} from '../../shared/bookChoices'
import {formatFromSize} from '../../shared/bookFormat'
import {reviewStory,isStoryIssue} from '../../shared/storyReview'
import {storyUnits} from '../../shared/pagination'
import type {VisualSetting} from '../../shared/visualSetting'
import type {Detail,Drawing,Entry,Home,Job,Manuscript,ManuscriptTask,Service} from '../src/api'
import type {Stored,PageTrial} from '../src/features/manuscript'
import type {Actor,Book,Summary,Profile} from './api'

export type Options=Partial<Omit<Manuscript,'title'|'story'|'cast'>> & Pick<Drawing,'quality'|'size'|'format'> & {
  manuscript?:boolean;reviewed?:boolean;model?:string;writer?:string;setting?:VisualSetting;series?:string;ends?:number[];reference?:string
}
export type Work=Book & {created_at:string;formats:{positions?:import('../../shared/placement').Positions;scheme?:unknown};options:Options;portrait?:string|null}
export type Row=Summary & {created_at:string;updated_at:string
  design:{style:string;frame:Book['frame'];position:number|null;lastRead?:string;resume?:string;model:string|null;options:Options}
  progress?:{id:string;created:string;model:string;paused:boolean;pages:{state:string;num:number}[]}}
const dimensions={portrait:'1024x1536',landscape:'1536x1024',square:'1024x1024'}
function service(p:Profile):Service{
  return {id:p.code,reasoningEffort:p.options?.effort,name:p.remote?p.label??p.code:p.kind==='text'?'模拟写作':p.code==='mock'?'模拟绘图':'模拟草图',
    sceneScope:p.kind==='image'?p.code:undefined,model:p.code,base:'',current:+p.preferred,kind:p.kind,limit:1,needsKey:false}
}
function job(row:Row):Job|undefined{
  const task=row.progress
  if(!task)return
  const started=Date.parse(task.created)
  return {id:row.id,started,providerId:task.model,model:task.model,paused:task.paused,concurrency:1,
    total:task.pages.length,done:task.pages.filter(p=>p.state==='done').length,
    active:task.pages.filter(p=>p.state==='sending').map(p=>({num:p.num,started})),
    waiting:task.pages.filter(p=>p.state==='queued').length}
}
export function home(actor:Actor,rows:Row[]):Home{
  const shelf:Entry[]=[],manuscripts:ManuscriptTask[]=[],jobs:Job[]=[]
  for(const r of rows){
    const {options:o,frame,style,model}=r.design
    const provider=o.model??model??undefined
    const size=o.size??dimensions[frame??'landscape']
    const common={title:r.title,id:r.id,format:o.format??formatFromSize(size),size,model:provider,provider,audience:o.audience??defaultAudience}
    const done=r.page_count-(r.empty_pages?.length??0)
    if(o.manuscript){
      manuscripts.push({...common,created:Date.parse(r.created_at),revision:r.revision,pages:r.page_count,state:'ready',adopted:done})
      continue
    }
    const progress=job(r)
    if(progress)jobs.push(progress)
    shelf.push({...common,storyId:o.series??r.id,style,total:r.page_count,ready:done,created:r.created_at,
      taskState:progress?'running':r.task==='review'?'failed':done===r.page_count?'completed':null,
      cover:r.cover?'cover/'+r.cover:undefined,reviewCount:r.task==='review'?1:0,errors:0,exportPending:0,layout:o.layout??'float'})
  }
  const providers=actor.models.slice().sort((a,b)=>Number(b.preferred)-Number(a.preferred)).map(service)
  return {shelf,manuscripts,jobs,styles,samples,audiences,ageHints,defaultAudience,tests:[],
    drawLimits:{max:1,total:1,default:'auto'},textProviders:providers.filter(p=>p.kind==='text'),imageProviders:providers.filter(p=>p.kind==='image')}
}
export function drawing(w:Work,actor:Actor):Drawing{
  const model=w.options.model??w.image_model??(actor.models.find(m=>m.kind==='image'&&m.preferred)??actor.models.find(m=>m.kind==='image'))?.code??''
  const size=w.options.size??dimensions[w.frame]
  return {model,provider:model,concurrency:1,automatic:true,size,quality:w.options.quality??'auto',format:w.options.format??formatFromSize(size)}
}
export function detail(w:Work,actor:Actor,state:Home):Detail{
  const o=w.options,d=drawing(w,actor)
  const layout=o.layout??'float'
  const parts=storyUnits(w.story??'')
  const pages=w.pages.map((p,i)=>({num:p.num,layout,text:p.body,prompt:p.prompt??'',image:p.reading_id??undefined,
    original:o.ends?parts.slice(o.ends[i-1]??0,o.ends[i]).join(''):undefined}))
  const book={id:w.id,title:w.title,style:w.style,layout,created:w.created_at,cast:w.characters??'',setting:o.setting,
    audience:o.audience??defaultAudience,format:d.format,original:w.story||undefined,pages}
  const progress=w.job?.state==='active'?state.jobs.find(j=>j.id===w.id)??{
    id:w.id,model:w.job.model,providerId:w.job.model,total:w.job.pages.length,concurrency:1,
    done:w.job.pages.filter(p=>p.state==='done').length,waiting:w.job.pages.filter(p=>p.state==='queued').length,paused:false,active:[]
  }:undefined
  const versions=state.shelf.filter(r=>r.storyId===(o.series??w.id))
  const editions=versions.some(r=>r.id===w.id)?versions:[{id:w.id,style:w.style,total:pages.length,ready:pages.filter(p=>p.image).length}]
  const started=progress?.started??Date.parse(w.created_at)
  return {book,editions,folder:'',hasReference:!!(o.reference||w.portrait),progress,drawing:d.model?d:undefined,
    imageDetails:w.pages.flatMap(p=>p.reading_id?[{num:p.num,reading:true as const,model:p.drawn_by,
      sent:p.drawn_at,bytes:p.reading_bytes,originalBytes:p.original_bytes}]:[]),exportPending:false,
    task:w.job?{...d,id:w.revision,state:w.job.state==='review'?'failed':'running',created:started,finished:progress?null:started,
      pages:w.job.pages.map(p=>({num:p.num,state:p.state==='done'?'saved':p.state==='sending'?'sending':p.state==='queued'?'queued':'unknown',
        started:null,finished:null}))}:undefined,
    reviews:w.job?.pages.filter(p=>p.state==='review').map(p=>({num:p.num,model:w.job!.model,provider:w.job!.model,job:w.revision,
      started,error:'请先在设置中核账'}))??[]}
}
export function manuscript(w:Work,actor:Actor,state:Home):Stored{
  const {book}=detail(w,actor,state),o=w.options,choice=drawing(w,actor)
  const text:Manuscript={title:w.title,story:w.story??'',style:o.style??Math.max(0,styles.indexOf(w.style)),cast:w.characters??'',
    audience:book.audience,layout:book.layout,freedom:o.freedom??'balanced',prefix:o.prefix,adapt:o.adapt,
    targetPages:o.targetPages,pageEnds:o.pageEnds}
  const writer=o.writer??state.textProviders[0]?.id??''
  const trials:PageTrial[]=w.pages.flatMap(p=>{
    const ticket=p.reading_id??p.trial_id
    const model=(p.reading_id?w.image_model:p.trial_model)??choice.model
    return ticket?[{ticket,num:p.num,adopted:p.reading_id?1:0,model,provider:model,size:choice.size,quality:choice.quality}]:[]
  })
  const task:ManuscriptTask={id:w.id,revision:w.revision,title:w.title,pages:book.pages.length,created:Date.parse(w.created_at),
    state:'ready',provider:choice.provider,model:choice.model,adopted:trials.filter(t=>t.adopted).length}
  return {task,text,choice,trials,target:{textProvider:writer,textModel:writer,effort:''},
    reference:o.reference?'/api/works/'+w.id+'/images/'+o.reference:w.portrait??undefined,
    plan:{input:text,from:writer,size:choice.size,format:choice.format,book:{...book,original:o.adapt?book.original:undefined,
      storyNotes:o.reviewed?[]:reviewStory(book.pages,book.cast,{pages:[]}).filter(isStoryIssue),
      outline:{title:w.title,cast:book.cast,setting:o.setting,pages:book.pages.map((p,i)=>({
        end:o.ends?.[i]??p.num,prompt:p.prompt,event:w.pages[i].scene??undefined,reading:p.text}))}}}}
}
