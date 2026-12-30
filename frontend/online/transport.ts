import type {Ask} from './feedback'
import {syncPreferences} from '../src/shared/accountPreferences'
import {syncPositions} from '../src/shared/positions'
import {receipt} from './operations'
import {connectLibrary,type Drawing,type Page} from '../src/api'
import {syncReading} from '../src/shared/reading'
import {request,imageUrl,type Actor} from './api'
import {detail,home,manuscript,type Row,type Work} from './library'
import {creation,portrait,settings,type Create,type Redesign,type Test} from './creation'

let actor:Actor
let creator:ReturnType<typeof creation>
export function updateActor(user:Actor,ask:Ask){
  actor=user
  creator=creation(user,ask)
}
type Input=Partial<Drawing>&{
  id:string;ids?:string[];revision:number;scope:string;value?:unknown;setting?:unknown
  title:string;story:string;message:string;conversation?:{id:string;revision:number};sourceIndex?:number;instruction:string;textModel:string
  num:number;page:number;text:string;prompt:string;before?:Page;choice:Drawing;ticket:string
  reference?:string;adopted:boolean;anchor?:string
}

export function startLibrary(user:Actor,initial:Row[],ask:Ask){
  updateActor(user,ask)
  let rows=initial,state=home(actor,rows),first=true
  // 仅在首次打开书架时预取最近一天读过的最后一页，节流模式跳过。
  const connection=(navigator as Navigator&{connection?:{saveData:boolean}}).connection
  if((!location.hash||location.hash==='#shelf')&&!connection?.saveData){
    const recent=rows.filter(r=>r.design.resume&&!r.design.options.manuscript)
      .sort((a,b)=>Date.parse(b.design.lastRead!)-Date.parse(a.design.lastRead!))[0]
    if(recent){
      const image=new Image()
      image.fetchPriority='low'
      image.src=imageUrl(recent.id,recent.design.resume!)
    }
  }
  const books=new Map<string,Work>()
  const positions=new Map<string,number>()
  const writes=new Map<string,Promise<void>>()
  const call=<T,>(path:string,method='GET',body?:unknown)=>request<T>(path,actor,method,body)
  const path=(id:string)=>{
    if(!/^[0-9a-f-]{36}$/.test(id))throw Error('绘本编号无效。')
    return 'works/'+id
  }
  let queue=Promise.resolve()
  function enqueue(write:()=>Promise<unknown>){
    queue=queue.then(async()=>{await write()}).catch(()=>{window.dispatchEvent(new Event('preference-error'))})
  }
  syncPreferences({values:user.preferences,put:(key,value)=>enqueue(()=>call('sync/defaults','PUT',{[key]:value}))})
  syncPositions({
    get:id=>books.get(id)?.formats.positions,
    put(id,positions){
      const book=current(id)
      book.formats.positions=positions
      enqueue(()=>call(path(id)+'/formats','PUT',{positions,revision:book.revision}))
    }
  })
  async function load(id:string){
    const book=await call<Work>(path(id))
    if(!book.editable)throw Error('仅作者可在这里编辑绘本。')
    books.set(id,book)
    if(!writes.has(id))positions.set(id,book.position??1)
    return book
  }
  function current(id:string){
    const book=books.get(id)
    if(!book)throw Error('请重新打开绘本。')
    return book
  }
  syncReading({
    get:id=>positions.get(id)??rows.find(r=>r.id===id)?.design.position??1,
    put(id,page){
      const revision=books.get(id)?.revision??rows.find(r=>r.id===id)?.revision
      if(!revision||positions.get(id)===page)return
      positions.set(id,page)
      const next=(writes.get(id)??Promise.resolve()).then(async()=>{
        if(positions.get(id)===page)await call(path(id)+'/progress','PUT',{page,revision})
      }).catch(()=>{if(positions.get(id)===page)positions.delete(id)})
      writes.set(id,next)
      void next.then(()=>{if(writes.get(id)===next)writes.delete(id)})
    }
  })
  async function transport(route:string,body:unknown={}){
    const b=body as Input
    const {id,revision}=b
    if(route==='home'||route==='progress'){
      if(!first){
        rows=await call<Row[]>('works')
        for(const r of rows)if(!writes.has(r.id))positions.set(r.id,r.design.position??1)
      }
      first=false
      state=home(actor,rows)
      return state
    }
    if(route.startsWith('sync/drafts/'))return call(route,b.value?'PUT':'GET',b.value)
    if(route==='export-scheme'){
      const book=current(id)
      if(!b.value)return book.formats.scheme
      await call(path(id)+'/formats','PUT',{scheme:b.value,revision:book.revision})
      book.formats.scheme=b.value
      return
    }
    if(route.startsWith('book/'))return detail(await load(route.slice(5)),actor,state)
    if(route==='preferences')return call('preferences/'+b.scope,b.value?'PUT':'GET',b.value)
    if(route==='catalog'||route==='models')return {models:actor.models.filter(m=>m.code===id).map(m=>m.code)}
    if(route==='books/info')return call(path(id)+'/info')
    if(route==='books/remove'||route==='books/remove-batch'||route==='manuscripts/remove'){
      return call('works/remove','POST',(b.ids??[id]).map(key=>({id:key,revision:revision??rows.find(r=>r.id===key)?.revision})))
    }
    if(route==='chats'||route.startsWith('chats/'))return call(route==='chats'?'chats/list':route,'POST',b)
    if(route==='chat'){
      const thread=b.conversation?undefined:await receipt(actor.library+':'+actor.id,['chat',b.message,b.textModel])
      const conversation=b.conversation?{id:b.conversation.id,revision:b.conversation.revision}:{id:thread!.operation,revision:0}
      const {answer}=await creator.write(b.textModel,'chat',b.message,'',undefined,conversation,b.sourceIndex)
      thread?.done()
      return {text:answer,history:await call('chats/list','POST',{id:conversation.id})}
    }
    if(route==='write')return {text:(await creator.write(b.textModel,'story',b.title)).answer}
    if(route==='condense')return {story:(await creator.write(b.textModel,'story','精简故事，保留完整情节。'+b.title,b.story)).answer}
    if(route==='rewrite'){
      const {pages}=await creator.write(b.textModel,'plan',b.instruction||'重写画面描述',b.text,[b.text])
      return {prompt:pages[0].prompt}
    }
    if(route==='test')return creator.test(body as Test)
    if(route==='manuscripts/start')return creator.plan(body as Parameters<typeof creator.plan>[0])
    if(route==='manuscripts/open')return manuscript(await load(id),actor,state)
    if(route==='manuscripts/reference'){
      await call(path(id)+'/reference','PUT',{revision,portrait:await portrait(b.reference)})
      return load(id)
    }
    if(route==='manuscripts/confirm-story'){
      await call(path(id)+'/options','PUT',{revision,patch:{reviewed:true}})
      const fresh=await load(id)
      return {revision:fresh.revision,plan:manuscript(fresh,actor,state).plan}
    }
    if(route==='manuscripts/trial-image')return {src:imageUrl(id,b.ticket)}
    if(route==='manuscripts/trial'){
      const book=current(id)
      if(revision!==book.revision)throw Error('请重新打开书稿。')
      await creator.trial(book,b.num,b.choice)
      const fresh=await load(id)
      const ticket=fresh.pages[b.num-1].trial_id
      if(!ticket)throw Error('请刷新书稿，查看最新试画。')
      return {ticket,src:imageUrl(id,ticket),trials:manuscript(fresh,actor,state).trials}
    }
    if(route==='manuscripts/adopt'){
      const p=current(id).pages.find(p=>p.trial_id===b.ticket||p.reading_id===b.ticket)
      if(!p)throw Error('请刷新书稿，重新选择试画。')
      await call(path(id)+(b.adopted?'/adopt':'/unadopt'),'POST',{revision,reading:b.ticket,
        ...b.adopted?{page:p.num,model:b.choice.model,anchor:!!b.anchor}:{}})
      const fresh=await load(id)
      return {revision:fresh.revision,trials:manuscript(fresh,actor,state).trials}
    }
    if(route==='create')return creator.publish(body as Create)
    if(route==='books/start-design')return creator.redesign(current(id),body as Redesign)
    if(route==='draw')return creator.draw(current(id),b)
    if(route==='stop'){
      const job=current(id).job
      if(job)await call('jobs/'+job.id+'/cancel','POST',{})
      return
    }
    if(route==='keep')throw Error('请先联系管理员核账。')
    if(['edit','drawing','books/setting','manuscripts/setting','manuscripts/edit'].includes(route)){
      const w=current(id)
      const version=revision??w.revision
      if(route.endsWith('edit')){
        const old=w.pages[(b.num??b.page)-1]
        if(b.before&&(b.before.text!==old.body||b.before.prompt!==old.prompt))throw Error('本页已修改，请重新打开。')
        await call(path(id)+'/page','PUT',{revision:version,page:b.num??b.page,body:b.text,prompt:b.prompt})
      }else await call(path(id)+'/options','PUT',{revision:version,patch:route==='drawing'?settings(b):{setting:b.setting}})
      const fresh=await load(id)
      return {revision:fresh.revision,plan:manuscript(fresh,actor,state).plan}
    }
    throw Error('当前服务不支持这项操作。')
  }
  connectLibrary({request:transport,image:(id,file,original)=>original?'/api/'+path(id)+'/originals/'+file:file.startsWith('cover/')?
    '/api/'+path(id)+'/covers/'+file.slice(6):imageUrl(id,file)})
}
