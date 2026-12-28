import type {Drawing,Edition,Entry,Home,Job,Service} from '../api'

export function editionOptions(versions:Edition[]){
  return versions.map((v,i)=>{
    const duplicate=versions.some(other=>other.id!==v.id&&other.style===v.style)
    const name=v.style.split('，')[0]+(duplicate?' · '+(i+1):'')
    return {value:v.id,label:name+(v.ready!==v.total?'（'+v.ready+'/'+v.total+' 幅）':'')}
  })
}
export function groupShelf(books:Entry[]){
  const groups=new Map<string,Entry[]>()
  for(const book of books){
    const key=book.storyId||book.id
    const editions=groups.get(key)
    if(editions)editions.unshift(book)
    else groups.set(key,[book])
  }
  return [...groups.values()]
}

export function drawingStatus({paused,active,batch}:Job){
  if(paused)return '等待已发请求'
  if(batch?.resting)return '即将自动续画第 '+(batch.current+1)+' 批'
  const status=active.length?'绘制中':'排队中'
  return batch?'第 '+batch.current+'/'+batch.total+' 批'+status:status
}

export function shelfStatus(book:Entry,job?:Job):{state:string;label:string;color:string;read?:boolean}{
  if(job)return {label:'查看进度',color:'processing',state:drawingStatus(job)}
  const done=book.ready===book.total
  const warning=(state:string)=>({state,label:'查看详情',color:'warning'})
  if(book.reviewCount)return warning(book.reviewCount+' 页待核对')
  if(book.exportPending)return warning('离线文件待更新')
  if(book.taskState==='running')return warning('待恢复')
  if(book.taskState==='interrupted')return warning(done?'重画中断':'绘制中断')
  if(done&&book.errors)return warning('重画未完成')
  if(done)return {state:'已完成',label:'开始阅读',color:'success',read:true}
  const state=book.taskState==='stopped'?'已停止':book.taskState==='failed'?'绘制暂停':book.ready?'待续画':'草稿'
  return {state,label:book.ready||book.taskState?'继续配图':'查看草稿',color:'default'}
}

export function initialDrawing(data:Home,saved?:Drawing):Drawing{
  if(saved)return saved
  const group=data.imageProviders.find(p=>p.current)??data.imageProviders[0]
  return {provider:group?.id||'',model:group?.model||'',concurrency:data.drawLimits.max,automatic:true,size:'1536x1024',quality:'auto'}
}
export function drawIssue(group:Service|undefined,drawing:Drawing,max:number){
  if(!group)return '请选择服务分组。'
  if(group.issue)return group.issue
  if(group.needsKey)return '请到「设置」补充这组服务的 Key。'
  if(!drawing.model.trim())return '请选择生图模型。'
  if(!Number.isInteger(drawing.concurrency)||drawing.concurrency<1||drawing.concurrency>max)return '请填写允许的同时绘制页数。'
}
export function baseAddress(value:string){
  let u:URL
  try{u=new URL(value.trim())}catch{return ''}
  if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)return ''
  return u.origin+(u.pathname.replace(/\/+$/,'')||'/v1').replace(/\/images\/generations$/,'')
}
