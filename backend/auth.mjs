import {lstatSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {Notice} from './errors.ts'
import {serviceKey,serviceModel,serviceAddress} from './models/connection.mjs'

// 直接编辑文件后，下一次读取即生效。格式错误时保留原文件，不用空列表覆盖。
export function readAuth(path){
  let data
  try{
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(!stat)return {imageDefault:null,textDefault:null,imageProviders:[],textProviders:[]}
    if(!stat.isFile())throw new Notice('auth.json 必须是项目内的普通文件。')
    data=JSON.parse(readFileSync(path,'utf8'))
  }catch(e){
    if(e instanceof Notice)throw e
    throw new Notice('无法读取 auth.json，请检查文件权限和 JSON 格式。')
  }
  if(!Array.isArray(data?.imageProviders)&&!Array.isArray(data?.textProviders))
    throw new Notice('auth.json 需要 imageProviders 和 textProviders 列表。')
  for(const kind of ['image','text']){
    const list=kind+'Providers',field=kind+'Default'
    if(data[list]===undefined)data[list]=[]
    if(!Array.isArray(data[list]))throw new Notice('auth.json 的 '+list+' 必须是数组。')
    const ids=new Set()
    for(const [i,row] of data[list].entries()){
      const id=row?.id
      if(typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,64}$/.test(id)||ids.has(id))
        throw new Notice('auth.json '+list+' 第 '+(i+1)+' 组的 id 无效或重复。')
      ids.add(id)
    }
    if(data[field]===undefined)data[field]=data[list][0]?.id??null
    if(data[field]!==null&&!ids.has(data[field]))throw new Notice('auth.json 的 '+field+' 需要填写对应列表已有的 id。')
  }
  return data
}

export function groups(auth,kind='image'){
  if(kind!=='text'&&kind!=='image')throw new Notice('请选择文本或图片分组。')
  return auth[kind+'Providers']
}

export function connection(auth,row){
  if(!row?.credential)return row
  const shared=auth.credentials&&Object.hasOwn(auth.credentials,row.credential)&&auth.credentials[row.credential]
  return {...row,base:shared?.base,key:shared?.key}
}
export function releaseConnection(auth,ref){
  if(!ref||!auth.credentials)return
  if(![...auth.textProviders,...auth.imageProviders].some(row=>row.credential===ref))delete auth.credentials[ref]
}

export function textProtocol(value='responses'){
  if(!['chat','responses'].includes(value))throw new Notice('请选择文本接口。')
  return value
}
export function textOptions(row){
  const effort=row.reasoningEffort??''
  const tier=row.serviceTier??''
  if(!['','none','low','medium','high','xhigh','max'].includes(effort)||!['','fast'].includes(tier))
    throw new Notice('请检查推理强度和快速模式。')
  return {reasoningEffort:effort,serviceTier:tier}
}
export function groupLimit(limit=20){
  if(!Number.isInteger(limit)||limit<1||limit>20)throw new Notice('分组并发上限应为 1 到 20 的整数。')
  return limit
}
// 单组有误仍允许编辑，绝不把未校验的地址（可能带密钥）回显到页面。
export function describeProvider(auth,kind,row,index){
  const {id,key,base}=connection(auth,row)
  const name=typeof row.name==='string'?row.name.trim():''
  const item={id,kind,name:name||'第 '+(index+1)+' 组',base:'',model:'',needsKey:true,
    current:id===auth[kind+'Default']?1:0,shared:!!row.credential}
  function inspect(fn){
    try{fn()}catch(e){
      if(!(e instanceof Notice))throw e
      item.issue??='auth.json '+kind+'Providers 第 '+(index+1)+' 组 · '+e.message
    }
  }
  inspect(()=>{
    item.base=serviceAddress(base)
    if(!name)item.name=new URL(item.base).hostname
  })
  inspect(()=>{item.model=serviceModel(row.model??(kind==='image'?'gpt-image-2':undefined))})
  if(kind==='image')inspect(()=>{item.limit=groupLimit(row.limit)})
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
