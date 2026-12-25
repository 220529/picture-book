import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {Library} from './library.mjs'
import {vault} from './vault.mjs'
import {plan, samplePrompt} from './story.mjs'
import {Notice,relay} from './provider.mjs'

const storage=fileURLToPath(new URL('../data/',import.meta.url))
const types={css:'text/css',html:'text/html',mjs:'text/javascript',png:'image/png',jpeg:'image/jpeg',webp:'image/webp'}
const friendly=e=>e instanceof Notice ? e.message : e.name==='AbortError' ? '已停止或超时，请先检查用量。' : '操作中断，请检查本地文件或网络。'

export function build({root=storage, keys=vault, connect}={}) {
  const library=new Library(root,keys)
  let running=null
  const busy=()=>{ if (running) throw new Notice('已有任务进行中，请稍后再试。') }

  function start(id,provider,page) {
    busy()
    const book=library.book(id)
    const pages=book.pages.filter(p=>page ? p.num===page : !p.image)
    if (!pages.length) throw new Notice('没有待画页面。')
    const controller=new AbortController()
    const job={id,controller,progress:{}}
    running=job
    async function draw(){
      for (const p of pages) {
        if(controller.signal.aborted)break
        job.progress={id,num:p.num,model:provider.model,started:Date.now(),bytes:0}
        try {
          let result
          await relay({...provider,prompt:p.prompt},true,event=>{
            if (event.event==='download') Object.assign(job.progress,{first:event.first,bytes:event.bytes})
            else result=event
          },controller,connect)
          library.write(id,p.num,result.src,provider.model)
        } catch(error) {
          library.fail(id,p.num,friendly(error))
          break
        }
      }
    }
    draw().catch(()=>console.error('写入绘本失败，请检查本机数据目录。')).finally(()=>{running=null})
  }

  const server=createServer(async (req,res)=>{
    const host='127.0.0.1:'+req.socket.localPort
    const path=req.url
    const json=(obj,status=200)=>res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(obj))
    const staticFile=async (file,ext)=>{
      const bytes=await readFile(file)
      res.writeHead(200,{'Content-Type':types[ext]}).end(bytes)
    }
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; img-src 'self' data:; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'")
    if(req.headers.host!==host || (req.headers['sec-fetch-site']==='cross-site' && req.headers['sec-fetch-mode']!=='navigate'))return json({error:'仅限本机'},403)
    try {
      if(req.method==='GET'){
        if(path==='/meadow.jpeg')return await staticFile(join(root,'meadow.jpeg'),'jpeg')
        if(path==='/api/home')return json({shelf:library.shelf(),providers:library.providers(),progress:running?.progress})
        if(path==='/api/progress')return json({progress:running?.progress})
        const book=path.match(/^\/api\/book\/([a-f0-9-]{36})$/)
        if(book)return json({book:library.book(book[1]),progress:running?.progress})
        const image=path.match(/^\/books\/([a-f0-9-]{36})\/(\d{3}-[a-f0-9-]{36}\.(png|jpeg|webp))$/)
        if(image)return await staticFile(join(library.folder,image[1],image[2]),image[3])
        const html=path.match(/^\/books\/([a-f0-9-]{36})\/index\.html$/)
        if(html){
          res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
          return await staticFile(join(library.folder,html[1],'index.html'),'html')
        }
        const name=path==='/'?'index.html':path.slice(1)
        if(['index.html','style.css','app.mjs','api.mjs'].includes(name))return await staticFile(new URL('../frontend/'+name,import.meta.url),name.split('.')[1])
        return json({error:'找不到内容'},404)
      }
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return json({error:'请使用本机页面'},403)
      let raw=''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        raw+=chunk
        if(raw.length>40000)throw new Notice('输入内容过长。')
      }
      const input=JSON.parse(raw)
      if(path==='/api/plan')return json(plan(input))
      if(path==='/api/configure'){busy();return json({id:library.configure(input)})}
      if(path==='/api/remove'){busy();library.remove(input.id);return json({ok:true})}
      if(path==='/api/models'||path==='/api/test'){
        const paid=path==='/api/test'
        const controller=new AbortController()
        if(paid)busy()
        const config=library.resolve(input)
        if(paid)running={controller,progress:{id:'test',started:Date.now()}}
        res.on('close',()=>controller.abort())
        try {
          let result
          await relay({...config,prompt:samplePrompt},paid,e=>{
            if(e.event==='done')result=e
            else if(paid)Object.assign(running.progress,{bytes:e.bytes,first:e.first})
          },controller,connect)
          return json(result)
        }finally{if(paid)running=null}
      }
      if(path==='/api/create'){
        busy()
        const book=plan(input)
        let config
        if(input.draw===true){
          if(input.count!==book.pages.length)throw new Notice('页数已变化，请重新预览。')
          config=library.provider(input.provider)
        }
        const id=library.create(book)
        if(config)start(id,config)
        return json({id})
      }
      if(path==='/api/draw'){
        busy()
        if(input.page!=null&&(!Number.isInteger(input.page)||input.page<1))throw new Notice('页码有误。')
        start(input.id,library.provider(input.provider),input.page)
        return json({ok:true})
      }
      if(path==='/api/stop'){
        if(running && running.progress.id===input.id)running.controller.abort()
        return json({ok:true})
      }
      return json({error:'接口不存在'},404)
    } catch(e){
      if(!res.destroyed)json({error:friendly(e)},e.code==='ENOENT'?404:400)
    }
  })
  server.on('close',()=>{if(!running)library.db.close()})
  return {server,library}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  process.umask(0o077)
  const {server}=build()
  server.listen(47821,'127.0.0.1',()=>console.log('小小绘本馆   http://127.0.0.1:47821/   按 Ctrl+C 退出'))
}
