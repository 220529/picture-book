import type {StoryMode} from '../../../shared/storyMode.ts'
import type {VisualSetting} from '../../../shared/visualSetting.ts'
import type {BookFormat} from '../../../shared/bookFormat.ts'
import type {StoryNote} from '../../../shared/storyReview.ts'
import type {Pagination} from '../../../shared/pagination.ts'

export type Service={discover?:boolean; id:string; name:string; base:string; model:string; limit:number; current:number; kind:'text'|'image'; shared?:boolean; protocol?:string; sceneScope?:string; reasoningEffort?:string; serviceTier?:string; planTokens?:number; issue?:string; needsKey:boolean}
export type Drawing={format?:BookFormat;provider:string; model:string; concurrency:number; automatic?:boolean; size?:string; quality?:string}
export type Art={audience?:number;prefix?:string;layout?:string;freedom?:string}
export type Manuscript=Art & Pagination & {title:string; story:string; style:number; cast?:string; adapt?:boolean}
export type StorySource={url:string;title:string}
export type ChatMessage={role:'user'|'assistant';content:string;title?:string;storyMode?:StoryMode;sources?:StorySource[];searched?:boolean;sourceIndex?:number}
export type Chat={id:string;provider:string;model:string;updated:number;messages:ChatMessage[]}
export type ChatSession={id:string;title:string;updated:number;revision:number}
export type ChatHistory={days:string[];day:string;sessions:ChatSession[];active?:Chat}
export type ChatResult={text:string;title?:string;storyMode?:StoryMode;sources?:StorySource[];searched?:boolean;history?:ChatHistory;unsaved?:boolean}
export type Edit={num:number;text:string;prompt:string}
export type Page={num:number;original?:string;layout:string; text:string; prompt:string; image?:string; error?:string; model?:string}
export type Book={setting?:VisualSetting;original?:string;format?:BookFormat;id:string;audience:number;created:string;layout:string;title:string;style:string;cast:string;pages:Page[]}
export type Preview=Pick<Book,'title'|'style'|'cast'|'pages'|'setting'>&{
  original?:string
  storyNotes?:StoryNote[]
  outline:{title:string;cast:string;setting?:VisualSetting;pages:{end:number;prompt:string;event?:string;reading?:string}[]}
}
type TaskState='running'|'completed'|'stopped'|'failed'|'interrupted'
type Task=Drawing & {
  id:number; state:TaskState; created:number; finished:number|null
  pages:{num:number; state:'queued'|'sending'|'saved'|'failed'|'unknown'; started:number|null; finished:number|null}[]
}
type Review={num:number; job:number; started:number; provider:string; model:string; error:string}
export type Edition=Pick<Book,'id'|'style'> & {total:number; ready:number}
export type EditionInfo={
  started:number|null; finished:number|null; duration:number|null; active:boolean; redrawn:number; bytes:number|null
}
export type Entry=Edition & {
  format?:BookFormat
  storyId:string; title:string; cover?:string; size?:string; layout?:string; audience?:number; provider?:string; model?:string; created:string
  taskState:TaskState|null; reviewCount:number; exportPending:number; errors:number; lastDrawn?:number|null
}
export type Transfer={started:number; bytes?:number}
export type Job={id:string;started?:number;total:number;done:number;failed?:number; providerId:string; model:string; active:(Transfer&{num:number})[]; paused:boolean; waiting:number; concurrency:number;
  batch?:{current:number;total:number;resting:boolean}}
export type Progress={jobs:Job[]; tests:(Transfer&{providerId:string;model:string})[]}
export type ManuscriptTask={audience?:number|null;format?:BookFormat;size?:string;id:string;revision:number;provider?:string;model?:string;storyIssues?:number;adopted?:number;retrying?:number;title:string;state:'queued'|'running'|'ready'|'failed';created:number;started?:number;pages:number}
export type DesignTask={id:string;source:string;started:number;draw:boolean;retrying:boolean;result:string|null;error:string|null}
export type Home=Progress & {
  designs?:DesignTask[]
  manuscripts:ManuscriptTask[]
  shelf:Entry[]; imageProviders:Service[]; textProviders:Service[]; configError?:string; styles:string[]; samples:[string,string][]
  drawLimits:{max:number; default:string; total:number}; audiences:string[]; ageHints:string[]; defaultAudience:number
}
export type ImageInfo=
  | {num:number;model:string;origin:string;quality?:string;size?:string;bytes?:number;started:number;finished:number;versions:number;provider:string}
  | {num:number;reading:true;model:string|null;sent:string|null;size?:string;bytes:number|null;originalBytes:number|null}
export type Detail={book:Book;editions:Edition[];hasReference:boolean;imageDetails:ImageInfo[]; folder:string; progress?:Job; drawing?:Drawing; task?:Task; reviews:Review[]; exportPending:boolean}
export type TextTrial={
  actual:{model:string;effort:string;tier:string}
  examples:{text:string;prompt:string}[]
}
export type Trial={src:string; total:number; bytes:number}
export type ServiceInput={protocol?:string;id?:string; base?:string; key?:string; name?:string; model?:string; limit?:number}
export type LibraryTransport={
  request:(path:string,body?:unknown)=>Promise<unknown>
  image:(id:string,file:string,original?:boolean)=>string
}
let client:LibraryTransport|undefined
export function connectLibrary(next:LibraryTransport){client=next}
export const isOnline=()=>!!client
export async function api<T=void>(path:string,body?:unknown):Promise<T>{
  if(client)return await client.request(path,body) as T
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
export const imageUrl=(id:string,file:string)=>client?client.image(id,file):'/books/'+id+'/'+file
export const originalUrl=(id:string,file:string)=>client?client.image(id,file,true):imageUrl(id,file)
export const reason=(e:unknown)=>e instanceof Error?e.message:'操作未完成，请稍后重试。'
