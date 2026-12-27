import {api,reason,type Detail,type Entry,type Home} from '../api/index.ts'
import {shelfPurpose} from '../shared/artPreferences.ts'
import {drawIssue,shelfStatus} from '../shared/options.ts'

export function taskBooks({shelf,jobs}:Pick<Home,'shelf'|'jobs'>){
  const active=new Set(jobs.map(j=>j.id))
  const issues:Entry[]=[],recent:Entry[]=[]
  for(const book of shelf){
    if(active.has(book.id))continue
    // 单页任务完成不代表整本画完。没开始画的普通草稿仍留在书架。
    if(!book.taskState&&!book.ready&&!book.reviewCount&&!book.exportPending&&!book.errors)continue
    if(!shelfStatus(book).read)issues.push(book)
    else if(recent.length<5)recent.push(book)
  }
  return {issues,recent}
}

export function missingPages({book,reviews}:Detail){
  const missing=new Set(book.pages.filter(p=>!p.image).map(p=>p.num))
  const retryReviews=reviews.filter(r=>missing.has(r.num)).map(({num,job})=>({num,job}))
  return {count:missing.size,retryReviews:retryReviews.length?retryReviews:undefined}
}

type Retry={label:string;count:number;input:{id:string;after:number;useReference:boolean;retryReviews?:{num:number;job:number}[]}}

// 待核对的重画页可能已有图，不能直接从缺图数里减去待核对数。
export async function prepareRetries(books:Entry[],data:Home,request=api){
  const items:Retry[]=[],skipped:string[]=[]
  for(const book of books){
    const label='《'+book.title+'》· '+shelfPurpose(book.size,book.format).label+' · '+book.style.split('，')[0]
    if(book.exportPending||book.taskState==='running'||book.ready===book.total){
      skipped.push(label+' · '+shelfStatus(book).state)
      continue
    }
    try{
      const detail=await request<Detail>('book/'+book.id)
      const {task,progress,drawing,exportPending,hasReference}=detail
      if(progress||task?.finished===null||exportPending)throw Error('请先查看最新绘制状态。')
      const {count,retryReviews}=missingPages(detail)
      if(!count)throw Error('已配齐插画。')
      if(!drawing)throw Error('请先选择绘图设置。')
      const group=data.imageProviders.find(p=>p.id===drawing.provider)
      const issue=drawIssue(group,drawing,data.drawLimits.max)
      if(issue)throw Error(issue)
      items.push({label,count,input:{id:book.id,after:task?.id??0,useReference:hasReference,retryReviews}})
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
      status:task.state==='failed'?'分镜未完成':task.storyIssues?'故事待检查':task.pages+' 页分镜已完成'})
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
