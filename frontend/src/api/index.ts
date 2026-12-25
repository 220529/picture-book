export type Service={id:string; name:string; base:string; model:string; limit:number; current:number; kind:'text'|'image'; shared?:boolean; protocol?:string; reasoningEffort?:string; serviceTier?:string; issue?:string; needsKey:boolean}
export type Drawing={provider:string; model:string; concurrency:number}
export type Art={audience?:number;prefix?:string}
export type Manuscript=Art & {title:string; story:string; style:number}
export type ChatMessage={role:'user'|'assistant';content:string;title?:string}
export type Chat={id:string;provider:string;model:string;updated:number;messages:ChatMessage[]}
export type ChatHistory={days:string[];day:string;sessions:{id:string;title:string;updated:number}[];active?:Chat}
export type ChatResult={text:string;title?:string;history?:ChatHistory;unsaved?:boolean}
export type Page={num:number; text:string; prompt:string; image?:string; error?:string; model?:string}
export type Book={id:string; title:string; style:string; cast:string; pages:Page[]; outline?:{title:string;cast:string;pages:{end:number;prompt:string}[]}}
type TaskState='running'|'completed'|'stopped'|'failed'|'interrupted'
type Task=Drawing & {
  id:number; state:TaskState; created:number; finished:number|null
  pages:{num:number; state:'queued'|'sending'|'saved'|'failed'|'unknown'; started:number|null; finished:number|null}[]
}
type Review={num:number; job:number; started:number; provider:string; model:string; error:string}
export type Entry=Pick<Book,'id'|'title'|'style'> & {
  total:number; ready:number; cover?:string; provider?:string; model?:string; created:string
  taskState:TaskState|null; reviewCount:number; exportPending:number; errors:number
}
export type Transfer={started:number; bytes?:number}
export type Job={id:string; providerId:string; model:string; active:(Transfer&{num:number})[]; paused:boolean; waiting:number; concurrency:number}
export type Progress={jobs:Job[]; tests:(Transfer&{providerId:string})[]}
export type Home=Progress & {
  shelf:Entry[]; imageProviders:Service[]; textProviders:Service[]; configError?:string; styles:string[]; samples:[string,string][]
  drawLimits:{max:number; default:number; total:number}; audiences:string[]
}
export type Detail={book:Book; folder:string; progress?:Job; drawing?:Drawing; task?:Task; reviews:Review[]; exportPending:boolean}
export type Trial={src:string; total:number; bytes:number}
export type ServiceInput={id?:string; base?:string; key?:string; name?:string; model?:string; limit?:number}
export async function api<T=void>(path:string,body?:unknown):Promise<T>{
  const res=await fetch('/api/'+path,body===undefined?{}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'
  })
  if(res.status===404)throw Error('找不到绘本或服务接口，请检查本机服务是否已更新。')
  const result=await res.json().catch(()=>{
    if(res.status===502)throw Error('网页请求收到 HTTP 502，未取得本机接口的响应。请检查绘本服务和代理。')
    throw Error('本机接口返回了无法识别的内容（HTTP '+res.status+'），请检查服务是否已启动。')
  })
  if(!res.ok)throw Error(result.error||'操作失败，请重试。')
  return result
}
export const imageUrl=(id:string,file:string)=>'/books/'+id+'/'+file
export const reason=(e:unknown)=>e instanceof Error?e.message:'操作未完成，请稍后重试。'
export function transferText(p:Transfer){
  return (p.bytes?'已下载 '+(p.bytes/1e6).toFixed(2)+' MB':'等待图片')+' · '+Math.max(0,Math.floor((Date.now()-p.started)/1000))+' 秒'
}
