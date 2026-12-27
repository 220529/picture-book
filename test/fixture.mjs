import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {mkdtemp,rm} from 'node:fs/promises'
import {renameSync} from 'node:fs'
import {basename,join} from 'node:path'
import {tmpdir} from 'node:os'
import {Readable,duplexPair} from 'node:stream'
import {request} from 'node:http'
import {build} from '../backend/server.mjs'

import {storyUnits} from '../backend/story.mjs'

// 模拟已审核的分镜，每段一页。队列、导出与恢复测试无需真实模型。
export function reviewed(source){
  let end=0
  const pages=source.split('\n\n').map((paragraph,i)=>{
    end+=storyUnits(paragraph).length
    return {end,prompt:'测试分镜 '+(i+1)}
  })
  return {story:source,outline:{pages}}
}
const story={title:'花园',...reviewed('小兔坐在树下，问：“蝴蝶！你要去哪儿？”\n\n蝴蝶停在一朵蒲公英上。“我在等你。”')}
const config={name:'画室',base:'https://studio.invalid',key:'fake-fixture-only',model:'gpt-image-2'}
const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const picture={data:[{b64_json:pixel}],quality:'medium'}
const reply=(body,statusCode=200)=>Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{statusCode})

// 受限环境禁止监听端口时，用一对内存流连接同一套 HTTP 客户端和服务端。
async function localRequest(server,url,options){
  const req=request(url,{...options,createConnection(){
    const [client,peer]=duplexPair()
    peer.localPort=Number(new URL(url).port)
    server.emit('connection',peer)
    return client
  }})
  const response=once(req,'response')
  req.end(options.body)
  const [res]=await response
  return new Response(Readable.toWeb(res),{status:res.statusCode,headers:res.headers})
}

async function fixture(t,connect,beforeOpen){
  const root=await mkdtemp(join(tmpdir(),'picture-book-test-'))
  const file=join(root,'auth.json')
  let server,origin,library
  const trashed=[]
  function sendToTrash(folder){
    const target=join(root,basename(folder))
    renameSync(folder,target)
    trashed.push(target)
  }
  async function close(){
    if(server)await new Promise(r=>server.close(r))
  }
  async function restart(){
    await close()
    const app=build({root,connect,sendToTrash})
    library=app.library
    server=app.server.listen(0,'127.0.0.1')
    try{await once(server,'listening')}
    catch(e){
      if(e.code!=='EPERM')throw e
      t.diagnostic('本机端口受限，使用进程内 HTTP 测试')
    }
    origin='http://127.0.0.1:'+(server.address()?.port??47821)
  }
  t.after(async()=>{await close();await rm(root,{recursive:true,force:true})})
  await beforeOpen?.(root)
  await restart()
  const send=(url,body,source=origin)=>{
    const options=body?{method:'POST',headers:{'Content-Type':'application/json',origin:source},body:JSON.stringify(body)}:{}
    return server.listening?fetch(origin+url,options):localRequest(server,origin+url,options)
  }
  const api=async(path,body)=>{
    const res=await send('/api/'+path,body)
    const json=await res.json()
    if(!res.ok)throw Error(json.error)
    return json
  }
  async function complete(id){
    for(let n=0;n<80;n++){
      const state=await api('book/'+id)
      if(!state.progress)return state.book
      await delay(10)
    }
    throw Error('任务未结束')
  }
  return {api,send,restart,root,trashed,complete,file,get library(){return library},get db(){return library.db}}
}

export {fixture,story,config,pixel,picture,reply}
