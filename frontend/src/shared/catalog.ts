import {preference,changePreference} from './accountPreferences'
import {useEffect,useState} from 'react'
import {api,type Service,type Home,type Drawing} from '../api'
import {formatFromSize,formats} from '../../../shared/bookFormat'
import {newFormat,rememberSize} from './artPreferences'
import {initialDrawing} from './options'

export type Catalog={models:string[];levels?:Record<string,string[]>;time?:number}
export type TextChoice={textProvider:string;textModel:string;effort:string}
type Scope='chat'|'plan'|'write'
const prefix='picture-book:family:'
function read<T>(name:string):T|undefined{
  try{return preference(name,()=>JSON.parse(localStorage.getItem(prefix+name)||'null'))??undefined}catch{return undefined}
}
function save(name:string,value:unknown){
  if(!name.startsWith('catalog|')&&changePreference(name,value))return
  try{localStorage.setItem(prefix+name,JSON.stringify(value))}catch{/* 浏览器禁用存储时本次仍可操作 */}
}
export function age(data:Home){
  const value=read<number>('age')
  return value!==undefined&&data.audiences[value]?value:data.defaultAudience
}
export function saveAge(value:number){save('age',value)}
export function newDrawing(data:Home,saved?:Drawing){
  const last=saved??read<Drawing>('image')
  const drawing=last&&data.imageProviders.some(s=>s.id===last.provider&&!s.needsKey&&!s.issue)?last:initialDrawing(data)
  const option=saved?{size:saved.size??drawing.size,format:saved.format??formatFromSize(saved.size)??formats.screen}:newFormat()
  return {...drawing,...option}
}
export function rememberDrawing(value:Drawing){
  const {provider,model,size,quality,automatic,concurrency}=value
  if(size)rememberSize(size,value.format)
  if(provider&&model.trim())save('image',{provider,model,size,quality,automatic,concurrency})
}
export function textChoice(data:Home,scope:Scope,id?:string):TextChoice{
  const groups=data.textProviders.filter(s=>!s.issue&&!s.needsKey)
  const last=read<TextChoice>(scope)
  const selected=id??last?.textProvider
  const group=groups.find(g=>g.id===selected)??(!id?groups[0]:undefined)
  return group&&last?.textProvider===group.id?last:{
    textProvider:group?.id??id??'',textModel:group?.model??'',effort:group?.reasoningEffort??''}
}
export function rememberText(scope:Scope,value:TextChoice){
  if(value.textModel.trim())save(scope,value)
}
const nameFor=(s:Service)=>['catalog',s.kind,s.id,s.base,s.protocol].join('|')
const attempted=new Map<string,number>()
const requests=new Map<string,Promise<Catalog>>()
function refresh(s:Service){
  const key=nameFor(s)
  const pending=requests.get(key)
  if(pending)return pending
  const request=api<Catalog>('catalog',{kind:s.kind,id:s.id}).then(({models,levels})=>{
    const next={models,levels,time:Date.now()}
    save(key,next)
    window.dispatchEvent(new CustomEvent('book-catalog',{detail:{key,next}}))
    return next
  }).finally(()=>requests.delete(key))
  requests.set(key,request)
  return request
}
export function discover(data:Home){
  for(const s of [...data.textProviders,...data.imageProviders]){
    if(!s.discover||s.issue||s.needsKey)continue
    const key=nameFor(s)
    const time=Math.max(read<Catalog>(key)?.time??0,attempted.get(key)??0)
    if(Date.now()-time>3600000){
      attempted.set(key,Date.now())
      void refresh(s).catch(()=>{})
    }
  }
}
export function useCatalog(service?:Service){
  const key=service?nameFor(service):''
  const [entry,set]=useState<{key:string;next:Catalog}>()
  useEffect(()=>{
    function reload(event:Event){
      const detail=(event as CustomEvent).detail
      if(detail.key===key)set(detail)
    }
    window.addEventListener('book-catalog',reload)
    return ()=>window.removeEventListener('book-catalog',reload)
  },[key])
  return {catalog:entry?.key===key?entry.next:read<Catalog>(key),refresh:()=>service?refresh(service):Promise.reject(Error('请选择分组。'))}
}
