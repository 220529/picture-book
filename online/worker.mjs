import {mkdir} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import sharp from 'sharp'
import {connect} from './database.mjs'
import {storage} from './objects.mjs'
import {tick} from './runner.mjs'
import {createImageClient,settings} from '../backend/provider.mjs'

process.umask(0o077)
const directory=process.env.BOOK_SPOOL
if(!directory||!isAbsolute(directory)) throw Error('请指定独立的持久盘暂存目录')
await mkdir(directory,{recursive:true,mode:0o700})
const config=settings({base:process.env.BOOK_IMAGE_BASE,key:process.env.BOOK_IMAGE_KEY,model:process.env.BOOK_IMAGE_MODEL})
const client=createImageClient()
sharp.cache(false)
sharp.concurrency(1)
const objects=await storage(process.env)
const db=await connect(process.env.BOOK_WORKER_URL,2)
const runtime={
  directory,db,objects,model:config.model,
  async draw(prompt){
    const result=await client.generate({...config,prompt,size:'1536x1024'},new AbortController(),()=>{})
    return result.data
  },
  async convert(data) {
    const img=sharp(data,{limitInputPixels:16000000,failOn:'error'})
    const info=await img.metadata()
    if(!['jpeg','png','webp'].includes(info.format)||info.pages>1) throw Error('无法处理该图片')
    const bytes=await img.rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer()
    if(bytes.length>4000000) throw Error('阅读图过大')
    return bytes
  }
}
let stop=false
for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>{stop=true})
try {
  while(!stop) {
    try {if(!await tick(runtime)) await wait(1500)}
    catch {console.error('后台处理失败，请核对待处理任务与存储状态');await wait(5000)}
  }
} finally {await db.close()}
