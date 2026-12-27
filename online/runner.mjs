import {readFile,writeFile,rename,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {claim,renew,staged,finish,leaseMs} from './jobs.ts'
import {claimExport} from './exports.ts'
import {digest} from './security.mjs'
import {StoryZip} from '../frontend/src/shared/zip.ts'
import {renderBook} from '../backend/reader.mjs'

async function store(objects,key,bytes) {
  await objects.put(key,bytes)
  const hash=digest(bytes)
  if(digest(await objects.get(key))!==hash) throw Error('文件校验失败')
  return hash
}
async function pack({db,objects},delivery) {
  const {id,title,pages,lease}=delivery
  const zip=new StoryZip(),files=[]
  let size=0, state='failed'
  try {
    for(const {num,body,asset_id} of pages) {
      const image='pages/'+num+'.webp'
      const bytes=await objects.get('reading/'+asset_id+'.webp')
      size+=bytes.length
      if(size>64000000) throw Error('离线包超过限制')
      await zip.add(image,new Blob([bytes]))
      files.push({num,text:body,image,layout:'below'})
    }
    const html=renderBook({id,title,pages:files,layout:'below',audience:4})
    await zip.add('index.html',new Blob([html]))
    await store(objects,'exports/'+id+'.zip',Buffer.from(await zip.finish().arrayBuffer()))
    state='done'
  } finally {
    await db.tx(q=>q.exec('UPDATE exports SET state=$1 WHERE id=$2 AND lease_id=$3',state,id,lease))
  }
}

export async function tick(runtime) {
  const {db,model,objects,directory,draw,convert}=runtime
  const task=await db.tx(q=>claim(q,model))
  if(!task) {
    const delivery=await db.tx(claimExport)
    if(!delivery) return false
    await pack(runtime,delivery)
    return true
  }
  const file=join(directory,task.attempt_id)
  const heartbeat=setInterval(()=>db.tx(q=>renew(q,task)).catch(()=>{}),leaseMs/3)
  try {
    let original
    if(task.state==='queued') {
      try {
        const data=await draw(task.prompt)
        const tmp=file+'.'+task.lease_id
        await writeFile(tmp,data,{flag:'wx',mode:0o600,flush:true})
        await rename(tmp,file)
        original=data
      } catch {
        await db.tx(q=>finish(q,task))
        return true
      }
    } else {
      try {original=await readFile(file)}
      catch(err) {
        if(err.code!=='ENOENT') throw err
        await db.tx(q=>finish(q,task))
        return true
      }
    }
    if(!await db.tx(q=>staged(q,task))) return true
    let reading
    try {reading=await convert(original)}
    catch {await db.tx(q=>finish(q,task));return true}
    // 存储暂时不可用时保留已落盘的文件，租约到期再补传，不重画。
    const hashes={
      original:await store(objects,'original/'+task.attempt_id,original),
      reading:await store(objects,'reading/'+task.attempt_id+'.webp',reading)
    }
    if(await db.tx(q=>finish(q,task,hashes))) await rm(file,{force:true})
    return true
  } finally {clearInterval(heartbeat)}
}
