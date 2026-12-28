import {api,reason,type Detail,type Entry,type Home,type ManuscriptTask,type DesignTask} from '../api/index.ts'
import {sceneChoice} from '../shared/scenePreference.ts'
import {shelfPurpose} from '../shared/artPreferences.ts'
import {drawIssue,shelfStatus} from '../shared/options.ts'
import {retryScope} from '../../../shared/retry.ts'

export const designing=(task:DesignTask)=>!task.result&&!task.error

export function taskLabel(t:ManuscriptTask){
  if(t.state==='queued')return '等待分镜'
  if(t.state==='failed')return '分镜失败'
  if(t.state==='ready'){
    if(t.storyIssues)return '故事有 '+t.storyIssues+' 处待检查'
    return '分镜完成 · '+(t.format?.spread?t.pages+' 幅跨页 · '+t.pages*2+' 页正文':t.pages+' 页')
  }
  return t.retrying?'分镜较长，正在自动重试':'分镜中'
}

// 主动保存、换画风和重新设计都可能产生未开画的草稿。可从最近列表找回，不能加入批量重试。
const undrawn=(book:Entry)=>!book.taskState&&!book.ready&&!book.reviewCount&&!book.exportPending&&!book.errors

export function taskBooks({shelf,jobs,designs}:Pick<Home,'shelf'|'jobs'|'designs'>){
  const sources=new Set(designs?.filter(designing).map(t=>t.source))
  const active=new Set(jobs.map(j=>j.id))
  const issues:Entry[]=[],recent:Entry[]=[]
  for(const book of shelf){
    if(active.has(book.id))continue
    if(!undrawn(book)&&!shelfStatus(book).read)issues.push(book)
    else if(!sources.has(book.id))recent.push(book)
  }
  const time=(book:Entry)=>book.lastDrawn??Date.parse(book.created)
  return {issues,recent:recent.sort((a,b)=>time(b)-time(a)).slice(0,5)}
}

export function retryPlan({book,reviews,task}:Detail){
  const scope=retryScope(book.pages,reviews)
  const missing=scope.retryPages.length-scope.replace.length
  const failed=reviews.length>0||book.pages.some(p=>!!p.error)
  const draft=!task&&!failed&&missing===book.pages.length
  const label=failed?'一键重试':(draft?'开始绘制':'继续绘制')+' · '+missing+' 幅'
  return {...scope,missing,failed,draft,label}
}

type Retry={label:string;count:number;replace:number[];input:{id:string;after:number;useReference:boolean;useScenes?:string;retryPages:number[];retryReviews?:{num:number;job:number}[]}}

// 待核对的重画页可能已有图，不能直接从缺图数里减去待核对数。
export async function prepareRetries(books:Entry[],data:Home,request=api){
  const items:Retry[]=[],skipped:string[]=[]
  for(const book of books){
    const label='《'+book.title+'》· '+shelfPurpose(book.size,book.format).label+' · '+book.style.split('，')[0]
    if(undrawn(book)||book.exportPending||book.taskState==='running'||book.ready===book.total&&!book.errors&&!book.reviewCount){
      skipped.push(label+' · '+shelfStatus(book).state)
      continue
    }
    try{
      const detail=await request<Detail>('book/'+book.id)
      const {task,progress,drawing,exportPending,hasReference}=detail
      if(progress||task?.finished===null||exportPending)throw Error('请先查看最新绘制状态。')
      const {retryPages,retryReviews,replace}=retryPlan(detail)
      const count=retryPages.length
      if(!count)throw Error('已配齐插画。')
      if(!drawing)throw Error('请先选择绘图设置。')
      const group=data.imageProviders.find(p=>p.id===drawing.provider)
      const issue=drawIssue(group,drawing,data.drawLimits.max)
      if(issue)throw Error(issue)
      items.push({label,count,replace,input:{id:book.id,after:task?.id??0,useReference:hasReference,useScenes:sceneChoice(group,drawing.model),retryPages,retryReviews}})
    }catch(e){skipped.push(label+' · '+reason(e))}
  }
  return {items,skipped}
}

export async function submitRetries(items:Retry[],request=api){
  const failed:string[]=[]
  for(const {label,input} of items){
    // 只等待入队。并发、已配图和历史待核对页仍由续画接口统一处理。
    try{await request('draw',input)}catch(e){failed.push(label+' · '+reason(e))}
  }
  return {submitted:items.length-failed.length,failed}
}

// 仅提示本窗口实际观察到的任务结束。初次加载、重复轮询和删除任务不打扰用户。
export function taskResults(before:Home|undefined,now:Home){
  if(!before)return []
  const results:{id:string;title:string;status:string;href:string;warning:boolean}[]=[]
  for(const task of now.manuscripts){
    if(task.state!=='ready'&&task.state!=='failed')continue
    const old=before.manuscripts.find(row=>row.id===task.id)
    if(!old||!['queued','running'].includes(old.state))continue
    results.push({id:task.id,title:task.title,href:'#new/'+task.id,warning:task.state==='failed'||!!task.storyIssues,
      status:taskLabel(task)})
  }
  const seen=new Set(before.designs?.filter(task=>!designing(task)).map(task=>task.id))
  for(const task of now.designs??[]){
    if(designing(task)||seen.has(task.id))continue
    const id=task.result??task.source
    const book=now.shelf.find(b=>b.id===id)
    if(!book)continue
    const job=now.jobs.find(j=>j.id===id)
    const state=shelfStatus(book,job)
    const warning=!!task.error||!!task.draw&&!job&&!state.read
    const status=task.error?'新版设计未完成':job?'新版已开始绘制':state.read?'新版绘本已完成':
      warning?'新版已保存 · '+state.state:'新版草稿已保存'
    results.push({id,title:book.title,status,href:'#book/'+id,warning})
  }
  for(const job of before.jobs){
    if(now.jobs.some(row=>row.id===job.id))continue
    const book=now.shelf.find(b=>b.id===job.id)
    if(!book)continue
    const status=shelfStatus(book)
    results.push({id:book.id,title:book.title,status:status.read?'绘本已完成':status.state,href:'#book/'+book.id,warning:!status.read})
  }
  return results
}
