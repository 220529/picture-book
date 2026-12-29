import {createRequire} from 'node:module'
import {randomUUID,createHash} from 'node:crypto'
import {open} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {Readable} from 'node:stream'
import {z} from 'zod'
import {id} from '../modules/common.js'
import {FileStore,InvalidFile,LocalFiles,archiveLimit,imageLimit} from './storage.js'

type Role='api'|'worker'|'backup'
type Part={number:number;etag:string}
type Client={
  initMultipartUpload(name:string):Promise<{uploadId:string}>
  uploadPart(name:string,upload:string,num:number,bytes:Buffer,start:number,end:number):Promise<{etag:string}>
  completeMultipartUpload(name:string,upload:string,parts:Part[]):Promise<unknown>
  listUploads(input:{prefix:string}):Promise<{uploads:{name:string;uploadId:string}[];isTruncated:boolean}>
  abortMultipartUpload(name:string,upload:string):Promise<unknown>
  getStream(name:string):Promise<{stream:Readable}>
  delete(name:string):Promise<unknown>
  head(name:string):Promise<unknown>
}
const OSS=createRequire(import.meta.url)('ali-oss') as new (options:Record<string,unknown>)=>Client
const partSize=4*1024*1024
const credentials=z.object({accessKeyId:z.string().min(1),accessKeySecret:z.string().min(1),
  stsToken:z.string().min(1),expiration:z.string().refine(v=>Date.parse(v)>Date.now()+30000)})
const prefixPattern=/^[a-z0-9][a-z0-9_-]{2,63}$/
const code=(e:unknown)=>(e as {code?:string})?.code
function missing(e:unknown){return code(e)==='NoSuchKey'||code(e)==='NotFound'}

export function objectStore(role:Role):FileStore{
  if(process.env.PB_STAGE==='test'||!process.env.PB_STORE||process.env.PB_STORE==='local')return new LocalFiles()
  if(process.env.PB_STORE!=='oss')throw Error('未知存储配置')
  const bucket=process.env.PB_OSS_BUCKET??'',prefix=process.env.PB_OSS_PREFIX??''
  const file=process.env['PB_OSS_'+role.toUpperCase()+'_STS_FILE']??''
  if(!isAbsolute(file)||!prefixPattern.test(prefix)||!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))
    throw Error('私有存储配置不完整')
  const refresh=async()=>{
    const source=await open(file,'r')
    try{
      const info=await source.stat()
      if(!info.isFile()||info.size>65536||(info.mode&0o077)||info.uid!==process.getuid?.())
        throw Error('临时凭证文件权限不符合要求')
      const {expiration,...identity}=credentials.parse(JSON.parse(await source.readFile('utf8')))
      return identity
    }finally{await source.close()}
  }
  const client=async()=>new OSS({bucket,region:'oss-cn-beijing',secure:true,internal:true,authorizationV4:true,
    ...await refresh(),refreshSTSToken:refresh,refreshSTSTokenInterval:30000,retryMax:0,timeout:30000})
  return new PrivateObjects(prefix,role,client)
}

export class PrivateObjects extends FileStore{
  override readonly deletionCheckSeconds=90
  private readonly spool=new LocalFiles('transfer')
  constructor(private prefix:string,private role:Role,private client:()=>Promise<Client>){
    super()
    if(!prefixPattern.test(prefix))throw Error('存储前缀非法')
  }
  private name(key:string){return this.prefix+'/'+id.parse(key)}
  private writable(){if(this.role!=='worker')throw Error('存储角色只读')}
  private async call<T>(op:(sdk:Client)=>Promise<T>):Promise<T>{
    for(let n=0;;n++){
      try{return await op(await this.client())}
      catch(e){
        if(n===0&&['SecurityTokenExpired','InvalidSecurityToken.Expired'].includes(code(e)??''))continue
        if(missing(e))throw Object.assign(Error('对象不存在'),{code:'ENOENT'})
        throw Error('私有存储暂不可用')
      }
    }
  }
  availableBytes(){return this.spool.availableBytes()}

  // 校验后才向调用者交出文件描述符，避免在流末尾才发现摘要错误。
  async getStream(key:string,expected?:string,limit=archiveLimit){
    const name=this.name(key),temp=randomUUID()
    if(!Number.isSafeInteger(limit)||limit<=0||limit>archiveLimit)throw new InvalidFile('大小限制异常')
    const {stream}=await this.call(c=>c.getStream(name))
    try{
      const result=await this.spool.putStream(temp,stream,limit)
      if(expected&&expected!==result.checksum)throw new InvalidFile('资源校验失败')
      return await this.spool.getStream(temp,undefined,limit)
    }finally{
      stream.destroy()
      await this.spool.delete(temp)
    }
  }

  private async abortParts(name:string){
    const list=await this.call(c=>c.listUploads({prefix:name}))
    for(const item of list.uploads){
      if(item.name===name)await this.call(c=>c.abortMultipartUpload(name,item.uploadId))
    }
    if(list.isTruncated)throw Error('仍有未清分片')
  }

  async putStream(key:string,source:Readable,limit=imageLimit,signal?:AbortSignal){
    let name='',upload=''
    try{
      this.writable()
      name=this.name(key)
      if(!Number.isSafeInteger(limit)||limit<=0||limit>archiveLimit)throw Error('大小限制异常')
      signal?.throwIfAborted()
      await this.abortParts(name)
      upload=(await this.call(c=>c.initMultipartUpload(name))).uploadId
      const digest=createHash('sha256'),parts:Part[]=[]
      let bytes=0,offset=0
      const chunk=Buffer.allocUnsafe(Math.min(partSize,limit))
      const send=async()=>{
        signal?.throwIfAborted()
        const number=parts.length+1
        const {etag}=await this.call(c=>c.uploadPart(name,upload,number,chunk,0,offset))
        if(!etag)throw Error('缺少分片回执')
        parts.push({number,etag})
        offset=0
      }
      for await(const raw of source){
        const input=Buffer.isBuffer(raw)?raw:Buffer.from(raw)
        bytes+=input.length
        if(bytes>limit)throw Error('资源超过大小限制')
        digest.update(input)
        for(let start=0;start<input.length;){
          const n=input.copy(chunk,offset,start)
          offset+=n
          start+=n
          if(offset===chunk.length)await send()
        }
      }
      if(!bytes)throw Error('不能保存空资源')
      if(offset)await send()
      signal?.throwIfAborted()
      await this.call(c=>c.completeMultipartUpload(name,upload,parts))
      upload=''
      const checksum=digest.digest('hex')
      const verified=await this.getStream(key,checksum,bytes)
      verified.destroy()
      return {bytes,checksum}
    }finally{
      source.destroy()
      if(upload)await this.call(c=>c.abortMultipartUpload(name,upload))
    }
  }

  async delete(key:string){
    this.writable()
    const name=this.name(key)
    await this.abortParts(name)
    await this.call(c=>c.delete(name)).catch(e=>{if(code(e)!=='ENOENT')throw e})
    try{await this.call(c=>c.head(name))}
    catch(e){if(code(e)==='ENOENT')return;throw e}
    throw Error('仍有迟到对象，等待清理')
  }
}
