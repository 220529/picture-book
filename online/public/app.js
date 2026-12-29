'use strict'
const el=id=>document.getElementById(id)
let actor,book,copyFrom,editing,busy=false,all=false
const show=(id,visible)=>{el(id).hidden=!visible}
const notify=message=>{el('notice').textContent=message}
function clearAccount(){
  el('copyDialog').close()
  el('copyForm').onsubmit=null
  el('targetBook').onchange=null
  el('targetBook').replaceChildren()
  el('targetPage').replaceChildren()
  el('copySummary').textContent=''
  all=false
  actor=book=copyFrom=editing=undefined
  el('auth').reset()
  el('draft').reset()
  for(const id of ['shelf','pages','hello','name','style','queueReport','taskProgress'])el(id).replaceChildren()
  for(const id of ['book','studio','exit','draft','download','queue','queueReport','task'])show(id,false)
  el('download').removeAttribute('href')
  show('welcome',true)
}
async function api(path,method='GET',data,extra={}){
  const headers={'x-book-request':'1',...extra}
  if(actor)headers['x-book-csrf']=actor.csrf
  if(data)headers['content-type']='application/json'
  const res=await fetch('/api/'+path,{method,headers,body:JSON.stringify(data)})
  const body=await res.json()
  if(!res.ok){
    if(res.status===401 && actor)clearAccount()
    throw Error(body.message||'暂时无法完成')
  }
  return body
}
const post=(path,body={})=>api(path,'POST',body)
function action(fn) {
  return async event=>{
    event.preventDefault()
    if(busy)return
    busy=true
    notify('')
    show('queueReport',false)
    document.querySelectorAll('button').forEach(b=>b.disabled=true)
    try{await fn()}catch(e){notify(e.message)}
    finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false)}
  }
}
async function load(){
  actor=await api('me')
  show('welcome',false)
  show('studio',true)
  show('exit',true)
  show('toggle',actor.managesModels)
  show('scope',actor.role==='admin')
  show('queue',actor.role==='admin')
  el('toggle').textContent=actor.enabled?'停用模拟绘图':'启用模拟绘图'
  el('hello').textContent='你好，'+actor.login
  await shelf()
}
async function shelf(){
  const items=await api(all?'admin/works':'works')
  el('scope').textContent=all?'只看我的':'查看本库全部'
  el('shelfTitle').textContent=all?'本库绘本':'我的绘本'
  el('shelf').replaceChildren()
  if(!items.length)el('shelf').textContent='还没有绘本，可以先用示例故事试一试。'
  for(const item of items) {
    const button=document.createElement('button')
    button.className='secondary'
    button.textContent=item.title+(item.sample?' · 样品':item.confirmed?' · 成品':' · 草稿')+(item.editable?'':' · 只读')
    button.onclick=action(()=>openBook(item.id))
    el('shelf').append(button)
  }
}
const waitingReasons={
  worker:'暂未收到近期后台状态',
  disk:'磁盘空间不足',
  unavailable:'暂时无法读取磁盘余量',
  storage:'存储读写中断，等待恢复',
  throttled:'绘图服务限流，等待重试',
  processing:'图片处理暂时中断，等待重试'
}
el('queue').onclick=action(async()=>{
  const state=await api('admin/queue')
  const occupied=state.queued+state.sending+state.exports
  const space=state.free_bytes===null?'未知':Math.floor(state.free_bytes/1024/1024)+' MiB'
  const checked=state.checked_at?new Date(state.checked_at).toLocaleTimeString():'暂无记录'
  const lines=[
    '本库任务 '+occupied+' / '+state.limit+'　排队 '+state.queued+' 页，处理中 '+state.sending+' 页，导出 '+state.exports+' 包',
    '最早任务已等待 '+state.waiting_seconds+' 秒　待核账 '+state.reviews+' 笔',
    '待上传 '+state.uploading+' 页，最长等待 '+state.upload_seconds+' 秒　重试中 '+state.retrying+' 页',
    '磁盘可用 '+space+'　派发至少需要 '+state.minimum_bytes/1024/1024+' MiB　上次检查 '+checked
  ]
  if(state.pause)lines.unshift(waitingReasons[state.pause])
  el('queueReport').textContent=lines.join('\n')
  show('queueReport',true)
})
el('scope').onclick=action(async()=>{
  all=!all
  show('book',false)
  show('draft',false)
  book=undefined
  await shelf()
})
el('auth').onsubmit=action(async()=>{
  const values=Object.fromEntries(new FormData(el('auth')))
  await post('login',values)
  el('auth').reset()
  await load()
})
el('exit').onclick=action(async()=>{await post('logout');clearAccount()})
el('toggle').onclick=action(async()=>{
  const {enabled}=await api('models/mock','PUT',{enabled:!actor.enabled})
  actor.enabled=enabled
  el('toggle').textContent=enabled?'停用模拟绘图':'启用模拟绘图'
  notify(enabled?'已启用本机模拟绘图。':'已暂停模拟绘图。')
})
function draft(from,edit){
  editing=edit
  copyFrom=from
  el('draft').reset()
  el('draftName').textContent=edit?'编辑当前稿':from?'沿用样品设置':'两页试作'
  if(edit){
    const input=el('draft').elements
    input.title.value=edit.title
    input.style.value=edit.style
    input.first.value=edit.pages[0].body
    input.one.value=edit.pages[0].prompt
    input.second.value=edit.pages[1].body
    input.two.value=edit.pages[1].prompt
  }
  el('draft').elements.style.readOnly=!!from
  if(from)el('draft').elements.style.value=from.style
  show('book',false)
  show('draft',true)
}
el('create').onclick=action(()=>draft())
el('apply').onclick=action(()=>draft(book))
el('edit').onclick=action(()=>draft(undefined,book))
el('back').onclick=action(()=>{show('draft',false);show('book',!!book)})
el('draft').onsubmit=action(async()=>{
  const d=Object.fromEntries(new FormData(el('draft')))
  const content={title:d.title,pages:[{body:d.first,prompt:d.one},{body:d.second,prompt:d.two}]}
  const result=editing?
    await api('works/'+editing.id+'/draft','PUT',{...content,style:d.style,revision:editing.revision}):copyFrom?
    await post('works/'+copyFrom.id+'/apply-settings',{...content,revision:copyFrom.revision}):
    await post('works',{...content,style:d.style})
  await refresh(result.id)
})
function showTask(job){
  show('task',!!job)
  if(!job)return
  const count=state=>job.pages.filter(page=>page.state===state).length
  const queued=count('queued')
  const delayed=job.pages.find(page=>page.waiting)
  const details=['已完成 '+count('done')+' 页，排队 '+queued+' 页，处理中 '+count('sending')+' 页']
  if(delayed)details.push('第 '+delayed.num+' 页'+waitingReasons[delayed.waiting])
  if(job.state==='review')details.push('绘制结果待管理员核账')
  el('taskProgress').textContent=details.join('。')
  show('stopTask',queued>0)
}
el('refreshTask').onclick=action(()=>refresh())
el('stopTask').onclick=action(async()=>{
  await post('jobs/'+book.job.id+'/cancel')
  await refresh()
})
async function openBook(id) {
  book=await api('works/'+id)
  show('draft',false)
  show('book',true)
  el('name').textContent=book.title
  el('style').textContent=book.style+' · '+book.pages.length+' 页 · 模拟图'+(book.editable?'':' · 只读预览')
  show('controls',book.editable)
  showTask(book.job)
  el('pages').replaceChildren()
  for(const p of book.pages) {
    const figure=document.createElement('figure')
    const caption=document.createElement('figcaption')
    caption.textContent=p.num+'　'+p.body
    if(p.reading_id){
      const image=document.createElement('img')
      image.alt='第 '+p.num+' 页模拟图'
      image.src='/api/works/'+book.id+'/images/'+p.reading_id
      figure.append(image)
      const redraw=document.createElement('button')
      redraw.className='secondary'
      redraw.textContent='重画第 '+p.num+' 页'
      redraw.onclick=action(()=>generate({page:p.num,previous:p.reading_id}))
      if(book.editable){
        const copy=document.createElement('button')
        copy.className='secondary'
        copy.textContent='复制插画'
        copy.onclick=action(()=>chooseDestination(p))
        const buttons=document.createElement('div')
        buttons.className='bar'
        if(!book.job)buttons.append(redraw)
        buttons.append(copy)
        caption.append(buttons)
      }
    }
    figure.append(caption)
    el('pages').append(figure)
  }
  const complete=book.pages.every(p=>p.reading_id)
  show('edit',!book.job&&book.pages.length===2)
  show('draw',!book.job&&!complete)
  show('confirm',!book.job&&complete&&!book.confirmed)
  show('sample',book.confirmed)
  el('sample').textContent=book.sample?'撤下样品':'设为样品'
  show('apply',book.sample)
  show('pack',book.confirmed)
  show('download',false)
}
async function refresh(id=book.id){await shelf();await openBook(id)}
async function chooseDestination(page){
  const targets=(await api('works')).filter(item=>item.id!==book.id&&item.empty_pages.length)
  if(!targets.length){
    notify('请先保存另一本有空白页的绘本，再回来复制插画。')
    return
  }
  const books=el('targetBook'),pages=el('targetPage')
  const scope=page.original_bytes?'原图和阅读图':'阅读图'
  const size=((page.reading_bytes+(page.original_bytes||0))/1024).toFixed(1)
  el('copySummary').textContent='将《'+book.title+'》第 '+page.num+' 页的'+scope+'独立保存到另一本书，共 '+size+' KiB。目标页保留自己的正文和画面描述。'
  books.replaceChildren(...targets.map(item=>new Option(item.title,item.id)))
  books.onchange=()=>{
    const target=targets[books.selectedIndex]
    pages.replaceChildren(...target.empty_pages.map(num=>new Option('第 '+num+' 页',String(num))))
  }
  books.onchange()
  el('copyForm').onsubmit=action(async()=>{
    const target=targets[books.selectedIndex]
    el('copyDialog').close()
    const job=await post('works/'+target.id+'/copies',{operation:crypto.randomUUID(),revision:target.revision,
      page:Number(pages.value),source:book.id,reading:page.reading_id})
    notify('正在复制插画…')
    await wait('jobs/'+job.id,target.id)
    await refresh(target.id)
    notify('插画已复制到《'+target.title+'》第 '+pages.value+' 页。')
  })
  el('copyDialog').showModal()
}
el('cancelCopy').onclick=()=>el('copyDialog').close()
async function wait(path,workId){
  for(let i=0;i<60;i++){
    const data=await api(path)
    if(data.state==='done')return
    if(['cancelled','review'].includes(data.state)){
      if(workId)await refresh(workId)
      throw Error(data.state==='review'?'绘制结果待管理员核账。':'任务已取消。')
    }
    const reason=data.waiting||data.pages?.find(page=>page.waiting)?.waiting
    if(reason&&(reason!=='worker'||i>0)){
      if(workId)break
      throw Error(waitingReasons[reason]+'。稍后再点「生成图文包」查看结果。')
    }
    const current=data.pages?.find(page=>page.progress)
    if(current)notify('第 '+current.num+' 页'+(current.progress==='processing'?'正在制作阅读图…':'正在保存图片…'))
    await new Promise(resolve=>setTimeout(resolve,500))
  }
  if(!workId)throw Error('任务仍在后台，稍后再点「生成图文包」查看结果。')
  await refresh(workId)
  throw Error(book.job?'任务仍在后台，可刷新进度。':'任务状态已更新，请查看绘本。')
}
const work=()=> 'works/'+book.id
async function generate(redraw){
  const job=await post(work()+'/draws',{revision:book.revision,operation:crypto.randomUUID(),model:'mock',redraw})
  notify('正在生成示意图…')
  await wait('jobs/'+job.id,book.id)
  await refresh()
  notify('示意图已生成，可以确认成品。')
}
el('draw').onclick=action(()=>generate())
el('confirm').onclick=action(async()=>{
  await post(work()+'/confirm',{revision:book.revision,assets:book.pages.map(p=>p.reading_id)})
  await refresh()
})
el('sample').onclick=action(async()=>{
  await api(work()+'/sample','PUT',{revision:book.revision,sample:!book.sample})
  await refresh()
})
el('pack').onclick=action(async()=>{
  const pack=await post('exports',{work:book.id,revision:book.revision})
  await wait('exports/'+pack.id)
  el('download').href='/api/exports/'+pack.id+'/download'
  show('download',true)
})
el('delete').onclick=action(async()=>{
  if(!confirm('永久删除《'+book.title+'》及其专属图片、导出包和受控备份？删除后无法恢复。'))return
  const result=await api(work(),'DELETE',{}, {'if-match':String(book.revision)})
  show('book',false)
  book=undefined
  await shelf()
  notify('已停止访问，正在清理文件和受控备份。')
  for(let i=0;i<20;i++){
    if(!(await api('cleanups/'+result.cleanup)).pending){notify('已删除。');break}
    await new Promise(resolve=>setTimeout(resolve,500))
  }
})
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
load().catch(()=>clearAccount())
