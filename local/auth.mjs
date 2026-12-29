import {lstatSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {Notice} from './errors.ts'
import {minPlanTokens,maxPlanTokens} from '../shared/planLimits.ts'
import {serviceKey,serviceModel,serviceAddress} from './models/connection.mjs'

// 直接编辑文件后，下一次读取即生效。格式错误时保留原文件，不用空列表覆盖。
export function readAuth(path){
  let data
  try{
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(!stat)return {text:{default:null,providers:[]},image:{default:null,providers:[]}}
    if(!stat.isFile())throw new Notice('auth.json 必须是项目内的普通文件。')
    data=JSON.parse(readFileSync(path,'utf8'))
  }catch(e){
    if(e instanceof Notice)throw e
    throw new Notice('无法读取 auth.json，请检查文件权限和 JSON 格式。')
  }
  if(!data?.text&&!data?.image)throw new Notice('auth.json 需要 text.providers 或 image.providers。请按 auth.example.json 设置。')
  for(const kind of ['image','text']){
    const group=data[kind]??={default:null,providers:[]}
    if(!Array.isArray(group.providers))throw new Notice('auth.json 的 '+kind+'.providers 必须是数组。')
    const ids=new Set()
    for(const [i,row] of group.providers.entries()){
      const id=row?.id
      if(typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,64}$/.test(id)||ids.has(id))
        throw new Notice('auth.json '+kind+' 第 '+(i+1)+' 组的 id 无效或重复。')
      ids.add(id)
    }
    if(group.default===undefined)group.default=group.providers[0]?.id??null
    if(group.default!==null&&!ids.has(group.default))throw new Notice('auth.json 的 '+kind+'.default 需要填写已有分组 ID。')
  }
  return data
}

export function groups(auth,kind='image'){
  if(kind!=='text'&&kind!=='image')throw new Notice('请选择文本或图片分组。')
  return auth[kind].providers
}

export function connection(auth,row){
  if(!row?.credential)return row
  const shared=auth.credentials&&Object.hasOwn(auth.credentials,row.credential)&&auth.credentials[row.credential]
  return {...row,base:shared?.base,key:shared?.key}
}
export function releaseConnection(auth,ref){
  if(!ref||!auth.credentials)return
  if(![...auth.text.providers,...auth.image.providers].some(row=>row.credential===ref))delete auth.credentials[ref]
}

export function textProtocol(value='responses'){
  if(!['chat','responses','deepseek'].includes(value))throw new Notice('请选择文本接口。')
  return value
}
export function textOptions(row){
  const effort=row.reasoningEffort??''
  const tier=row.serviceTier??''
  if(typeof effort!=='string'||(effort&&!/^[a-z][a-z0-9_-]{0,23}$/.test(effort))||!['','fast','priority'].includes(tier))
    throw new Notice('请检查推理强度和快速模式。')
  const tokens=row.planTokens
  if(tokens!=null&&(!Number.isSafeInteger(tokens)||tokens<minPlanTokens||tokens>maxPlanTokens))
    throw new Notice('分镜输出上限应为 '+minPlanTokens+' 到 '+maxPlanTokens+' 的整数。')
  return {reasoningEffort:effort,serviceTier:tier,planTokens:tokens??undefined}
}
export function imageProtocol(value='images'){
  if(!['images','gemini'].includes(value))throw new Notice('请选择图片接口。')
  return value
}
export function groupLimit(limit=20){
  if(!Number.isInteger(limit)||limit<1||limit>20)throw new Notice('分组并发上限应为 1 到 20 的整数。')
  return limit
}
// 浏览器只记分组、接口和地址对应的标识。密钥不参与计算，也无需保存地址。
export function sceneScope({id,base,protocol='images'}){
  return createHash('sha256').update(JSON.stringify([id,base,imageProtocol(protocol)])).digest('hex')
}
// 单组有误仍允许编辑，绝不把未校验的地址（可能带密钥）回显到页面。
export function describeProvider(auth,kind,row,index){
  const {id,key,base}=connection(auth,row)
  const name=typeof row.name==='string'?row.name.trim():''
  const item={id,kind,name:name||'第 '+(index+1)+' 组',base:'',model:'',needsKey:true,
    current:id===auth[kind].default?1:0,shared:!!row.credential}
  function inspect(fn){
    try{fn()}catch(e){
      if(!(e instanceof Notice))throw e
      item.issue??='auth.json '+kind+'.providers 第 '+(index+1)+' 组 · '+e.message
    }
  }
  inspect(()=>{
    item.base=serviceAddress(base)
    if(!name)item.name=new URL(item.base).hostname
  })
  inspect(()=>{item.model=serviceModel(row.model)})
  item.discover=row.discover===true
  if(kind==='image')inspect(()=>{
    item.limit=groupLimit(row.limit)
    item.protocol=imageProtocol(row.protocol)
    if(item.base)item.sceneScope=sceneScope(item)
  })
  else inspect(()=>{
    item.protocol=textProtocol(row.protocol)
    Object.assign(item,textOptions(row))
  })
  if(key!==''&&key!=null)inspect(()=>{serviceKey(key);item.needsKey=false})
  return item
}

export function writeAuth(path,data){
  const tmp=path+'.'+randomUUID()+'.tmp'
  try{
    writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600,flush:true})
    renameSync(tmp,path)
  }catch(e){
    if(e.code!=='EEXIST')try{unlinkSync(tmp)}catch{}
    throw new Notice('保存 auth.json 失败，请检查项目目录的写入权限。')
  }
}
