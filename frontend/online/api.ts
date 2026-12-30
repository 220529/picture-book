export type Profile={code:string;label?:string;options?:{effort?:string;quality?:string};preferred:boolean;version:string;remote:boolean;fen:number;kind:'text'|'image';enabled:boolean}
export type Actor={
  mode:'readonly'|'paused'|'active';models:Profile[];session:string;library:string;preferences:Record<string,unknown>;
  id:string;login:string;role:'admin'|'creator';managesModels:boolean;enabled:boolean;csrf:string;localSelfUse?:boolean
}
export function modelLabel(actor:Actor,code:string,version?:string){
  const name=actor.models.find(m=>m.code===code)?.label
  if(name)return name
  if(code.startsWith('relay-'))return version??'已停用的中转模型'
  return version?code+' / '+version:code
}
export type Frame='landscape'|'portrait'|'square'
export type DraftPage={body:string;prompt:string;scene:string;from:number|null}
export type Draft={title:string;story:string;style:string;characters:string;frame:Frame;pages:DraftPage[]}
export type Page={
  num:number;body:string;prompt:string|null;scene:string|null;reading_id:string|null
  drawn_by:string|null;drawn_at:string|null
  trial_id:string|null;trial_model:string|null;reading_bytes:number|null;original_bytes:number|null
}
export type Summary={
  id:string;title:string;editable:boolean;confirmed:boolean;sample:boolean;revision:number
  page_count:number;cover:string|null;empty_pages:number[]|null;task:'active'|'review'|null
}
export const reasons={
  worker:'暂未收到后台状态',disk:'磁盘空间不足',unavailable:'暂时无法获取磁盘余量',
  storage:'存储中断，正在等待恢复',throttled:'绘图服务限流，等待重试',processing:'图片处理等待重试'
}
type Delay=keyof typeof reasons
export type Job={
  id:string;state:'active'|'done'|'review'|'cancelled';trial:boolean;model:string
  pages:{num:number;state:'sending'|'queued'|'done'|'review'|'cancelled';waiting:Delay|null;progress:string|null}[]
}
export type Book=Pick<Summary,'id'|'title'|'editable'|'confirmed'|'sample'|'revision'>&{
  image_model?:string|null;story?:string|null;characters?:string;style:string;frame:Frame;pages:Page[];job?:Job;position?:number
}
export type Usage={day:string;budget:number;rows:{
  kind:'image'|'text';quota:number;reserved:number;settled:number;released:number;review:number;charged:number;held:number;budgeted:number;unknown:number;tokens:number|null
}[]}
export type Bill={attempt_id:string;usage_day:string;kind:string;model:string;model_version:string;estimate_fen:number;actual_fen:number|null;total_tokens:number|null;state:string}
export type Queue={
  queued:number;sending:number;exports:number;retrying:number;limit:number;reviews:number
  uploading:number;waiting_seconds:number;upload_seconds:number;free_bytes:number|null
  minimum_bytes:number;pause:Delay|null;checked_at:string|null
}
export type Delivery={id:string;state:'queued'|'done'|'cancelled';waiting:Delay|null}
export type Receipt={id:string}
export type Run=(task:()=>Promise<void>)=>void
export class RequestError extends Error {
  status:number
  constructor(status:number,message:string){super(message);this.status=status}
}

export async function request<T>(path:string,actor?:Actor,method='GET',data?:unknown,headers?:Record<string,string>):Promise<T>{
  const fields:Record<string,string>={'x-book-request':'1',...headers}
  if(actor)fields['x-book-csrf']=actor.csrf
  if(data!==undefined)fields['content-type']='application/json'
  const res=await fetch('/api/'+path,{method,headers:fields,body:JSON.stringify(data)})
  if(actor&&res.status===401)window.dispatchEvent(new Event('session-ended'))
  const body=await res.json()
  if(!res.ok)throw new RequestError(res.status,body.message||'暂时无法完成')
  return body
}

export const imageUrl=(work:string,id:string)=>'/api/works/'+work+'/images/'+id
export const frames:Record<Frame,string>={landscape:'横版 3∶2',portrait:'竖版 2∶3',square:'方形 1∶1'}
