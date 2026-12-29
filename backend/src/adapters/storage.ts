import { createWriteStream } from 'node:fs'
import { mkdir,open,readFile,readdir,rename,rm,statfs,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash,randomUUID } from 'node:crypto'
import { Readable,Transform } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import {statePath} from './runtime.js'
import { environment } from './db.js'
import { id } from '../modules/common.js'

export const imageLimit=16*1024*1024
export const archiveLimit=48*imageLimit+1024*1024
export type StoredFile={checksum:string;bytes:number}
export class InvalidFile extends Error {}

export abstract class FileStore {
  readonly deletionCheckSeconds:number=0
  async put(key:string,bytes:Buffer) {
    return (await this.putStream(key,Readable.from([bytes]),imageLimit)).checksum
  }
  async get(key:string,expected?:string) {
    return buffer(await this.getStream(key,expected,imageLimit))
  }
  abstract putStream(key:string,source:Readable,limit:number,signal?:AbortSignal):Promise<StoredFile>
  abstract getStream(key:string,expected?:string,limit?:number):Promise<Readable>
  abstract delete(key:string):Promise<void>
  abstract availableBytes():Promise<number>
}

// 本机开发存储。调用方先通过数据库验证资源归属，再传入服务端生成的编号。
export class LocalFiles extends FileStore {
  private readonly directory:string
  constructor(target:'main'|'drill'|'stage'|'transfer'='main') {
    super()
    const {stage}=environment()
    if(target==='drill'&&stage!=='test')throw Error('恢复演练仅限临时测试目录')
    const suffix=target==='main'?'':'-'+target
    this.directory=stage==='test' ? join('.runtime','test-'+id.parse(process.env.PB_TEST_RUN)+suffix) : statePath((stage==='isolated'?'objects':'dev')+suffix)
  }
  async availableBytes() {
    await mkdir(this.directory,{recursive:true,mode:0o700})
    const disk=await statfs(this.directory)
    return disk.bavail*disk.bsize
  }
  // 只有同一次恢复可以接管中断后留下的文件。提交数据库之后再移除标记。
  async beginRestore(generation:string,assets:Set<string>) {
    await mkdir(this.directory,{recursive:true,mode:0o700})
    const marker=join(this.directory,'.restoring')
    const entries=await readdir(this.directory)
    if(entries.length) {
      if(!entries.includes('.restoring'))throw Error('恢复目标文件目录须为空')
      const previous=JSON.parse(await readFile(marker,'utf8'))
      if(previous.generation!==generation)throw Error('恢复点已变化，请使用空目录')
      // 中断后如果又有作品被删除，只回收本次恢复曾计划写入的专属文件。
      for(const key of previous.assets)if(!assets.has(key))await this.delete(key)
    } else {
      const plan=JSON.stringify({generation,assets:[...assets]})
      await writeFile(marker,plan,{flag:'wx',mode:0o600,flush:true})
    }
    return ()=>rm(marker,{force:true})
  }
  private file(key:string) { return join(this.directory,id.parse(key)) }
  async putStream(key:string,source:Readable,limit=imageLimit,signal?:AbortSignal) {
    const file=this.file(key),parts=file+'.parts',temp=join(parts,randomUUID())
    let created=false
    const digest=createHash('sha256')
    let bytes=0
    const measure=new Transform({transform(chunk:Buffer,_,done) {
      bytes+=chunk.length
      if(bytes>limit)return done(Error('资源超过大小限制'))
      digest.update(chunk)
      done(null,chunk)
    }})
    try {
      if(!Number.isSafeInteger(limit)||limit<=0||limit>archiveLimit)throw Error('无效的资源大小限制')
      signal?.throwIfAborted()
      await mkdir(parts,{recursive:true,mode:0o700})
      created=true
      await pipeline(source,measure,createWriteStream(temp,{flags:'wx',mode:0o600,flush:true}),{signal})
      if(bytes===0)throw Error('不能保存空资源')
      signal?.throwIfAborted()
      await rename(temp,file)
    } finally {
      source.destroy()
      // 每个编号只允许一名 Worker 写入。重试时一并清除上次进程退出留下的片段。
      if(signal?.aborted)await rm(temp,{force:true})
      else if(created)await rm(parts,{force:true,recursive:true})
    }
    return {checksum:digest.digest('hex'),bytes}
  }
  async getStream(key:string,expected?:string,limit=archiveLimit) {
    if(!Number.isSafeInteger(limit)||limit<1||limit>archiveLimit)throw new InvalidFile('无效的资源大小限制')
    const file=await open(this.file(key),'r')
    try {
      const {size}=await file.stat()
      if(!size||size>limit)throw new InvalidFile('资源大小异常')
      // 核验和发送共用同一文件描述符，避免路径被替换后读到另一份内容。
      if(expected) {
        const digest=createHash('sha256')
        const chunk=Buffer.allocUnsafe(64*1024)
        let position=0
        while(position<size) {
          const {bytesRead}=await file.read(chunk,0,Math.min(chunk.length,size-position),position)
          if(!bytesRead)throw Error('资源读取不完整')
          digest.update(chunk.subarray(0,bytesRead))
          position+=bytesRead
        }
        if(digest.digest('hex')!==expected)throw new InvalidFile('资源校验失败')
      }
      return file.createReadStream({start:0,end:size-1})
    } catch(error) {
      await file.close()
      throw error
    }
  }
  async delete(key:string) {
    const file=this.file(key)
    await rm(file+'.parts',{force:true,recursive:true})
    await rm(file,{force:true})
  }
  async disposeTest() {
    if(environment().stage!=='test'||!this.directory.startsWith('.runtime/test-'))throw Error('只能清理临时目录')
    await rm(this.directory,{recursive:true,force:true})
  }
}
