import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFile,writeFile,readdir,symlink} from 'node:fs/promises'
import {join} from 'node:path'
import {fixture,story,config,picture,reply,pixel} from './fixture.mjs'
import {shelfBooks} from '../frontend/src/features/shelfBooks.ts'

const newPrompts=['水彩花园里的小兔。','水彩蒲公英和蝴蝶。']
const sceneReply=()=>reply({output_text:JSON.stringify({pages:newPrompts.map((prompt,i)=>({num:i+1,prompt}))})})
async function setup(t,connect){
  const f=await fixture(t,connect)
  const {id:provider}=await f.api('configure',config)
  const {id:textProvider}=await f.api('configure',{...config,kind:'text',model:'writer'})
  const {id}=await f.api('create',{...story,draw:true,count:2,provider,reference:'data:image/png;base64,'+pixel})
  const first=await f.complete(id)
  return {f,id,provider,first,change:{id,textProvider,style:1}}
}

test('换画风保留文字与页序，单独存草稿，不带旧图或参考图，同名故事仍各自独立',async t=>{
  const calls=[]
  const {f,id,first,change}=await setup(t,async(url,key,body)=>{
    calls.push(url.pathname)
    if(url.pathname.endsWith('responses')){
      const request=JSON.parse(body)
      assert.match(request.input,/温柔水彩/)
      assert.match(request.input,/蒲公英/)
      return sceneReply()
    }
    return reply(picture)
  })
  const other=await f.api('create',story)
  const next=await f.api('books/restyle',change)
  assert.deepEqual(calls,['/v1/images/edits','/v1/images/edits','/v1/responses'])
  const detail=await f.api('book/'+next.id)
  assert.equal(detail.hasReference,false)
  assert.equal(detail.editions.length,2)
  assert.equal(detail.book.source,first.source)
  assert.match(detail.book.style,/温柔水彩/)
  assert.deepEqual(detail.book.pages.map(p=>p.prompt),newPrompts)
  assert(detail.book.pages.every((p,i)=>!p.image&&p.text===first.pages[i].text&&!('question' in p)))
  assert.deepEqual(await f.complete(id),first)
  const home=await f.api('home')
  const {cards,available}=shelfBooks(home,{filter:'全部',purpose:'全部用途',query:''})
  assert.deepEqual(cards.map(c=>c.book.id),[next.id,other.id,id])
  assert.deepEqual(available.map(b=>b.id),[next.id,other.id,id])
  assert.equal(cards[0].book.storyId,cards[2].book.storyId)
  assert.notEqual(cards[1].book.storyId,cards[2].book.storyId)
  const reader=async id=>(await f.send('/books/'+id+'/index.html')).text()
  assert(!(await reader(id)).includes('<select id="edition"'))
  await f.api('draw',next)
  await f.complete(next.id)
  const html=await reader(id)
  assert(html.includes('<select id="edition"'))
  assert(html.includes('value="'+next.id+'"'))
  assert(!html.includes(other.id))
  const offline=await readFile(join(f.root,'books',detail.folder,'index.html'),'utf8')
  assert(!offline.includes('<select id="edition"'))
  const edition={value:id,dataset:{story:id}}
  const saved=new Map()
  const localStorage={setItem:(key,value)=>saved.set(key,value)}
  let href=''
  const noop=()=>{}
  const document={body:{classList:{toggle:noop}},images:[],querySelector:key=>key==='#edition'?edition:{},
    querySelectorAll:key=>key==='section'?[0,1].map(()=>({classList:{toggle:noop},querySelector:noop})):[]}
  runInNewContext(html.split('<script>')[1].split('</script>')[0],{document,location:{hash:'#p2',replace:url=>{href=url}},window:{},scrollTo:noop,localStorage})
  assert.equal(saved.get('reading-edition:'+id),id)
  edition.value=next.id
  edition.onchange()
  assert.equal(href,'/books/'+next.id+'/index.html#p2')
})

test('详情页删除只处理确认的版本，重启后书库不保留记录，其他画风和同名书不受影响',async t=>{
  const {f,id,first,change}=await setup(t,async url=>url.pathname.endsWith('responses')?sceneReply():reply(picture))
  const {id:next}=await f.api('books/restyle',change)
  const {id:other}=await f.api('create',story)
  const remove=ids=>f.api('books/remove',{id,ids})
  await assert.rejects(remove([id,other]),/版本/)
  assert.deepEqual(await remove([id]),{count:1})
  await assert.rejects(f.api('book/'+id),/未找到/)
  await assert.rejects(f.api('draw',{id,page:1}),/未找到/)
  assert.notEqual((await f.send('/books/'+id+'/'+first.pages[0].image)).status,200)
  await f.restart()
  assert.equal((await f.api('book/'+next)).editions.length,1)
  assert.equal(f.library.hasReference(id),false)
  const {id:third}=await f.api('books/restyle',{...change,id:next,style:0})
  await f.api('books/remove',{id:next,ids:[next,third]})
  const home=await f.api('home')
  assert(!('trash' in home))
  assert.deepEqual(home.shelf.map(b=>b.id),[other])
  assert.equal((await f.send('/api/books/restore',{id})).status,404)
  assert.equal((await f.send('/api/books/empty-trash',{})).status,404)
})

test('跨故事批量删除只移动选中版本的离线文件与历次配图，错误或过期选择整批回滚',async t=>{
  const {f,id,first,change}=await setup(t,async url=>url.pathname.endsWith('responses')?sceneReply():reply(picture))
  const {id:next}=await f.api('books/restyle',change)
  const {id:other}=await f.api('create',story)
  const {id:sameName}=await f.api('create',story)
  const folder=f.library.directory(id),name=f.library.folderName(id)
  await f.api('draw',{id,page:1})
  const latest=await f.complete(id)
  await writeFile(join(folder,'私人笔记.txt'),'保留')
  const batch=ids=>f.api('books/remove-batch',{ids})
  for(const invalid of [undefined,[],id,[null],[other,other],[id,'unknown']])
    await assert.rejects(batch(invalid),/重新选择|书架内容/)
  assert.deepEqual(f.trashed,[])
  assert.deepEqual(await batch([id,other]),{count:2})
  await assert.rejects(batch([next,sameName,id]),/书架内容/)
  await f.restart()
  assert.deepEqual(new Set((await f.api('home')).shelf.map(b=>b.id)),new Set([next,sameName]))
  assert.equal(f.trashed.length,1)
  assert.equal((await readdir(f.trashed[0])).length,2)
  assert.deepEqual(await readdir(folder),['私人笔记.txt'])
  const files=await readdir(join(f.trashed[0],name))
  for(const file of ['book.json','index.html','story.txt',first.pages[0].image,...latest.pages.map(p=>p.image)])assert(files.includes(file))
  for(const table of ['pages','book_references','book_folders','draw_jobs','book_drawing','pending_exports'])
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM '+table+' WHERE book=?').get(id).n,0)
})

test('系统废纸篓拒绝接收时整批文件和书库记录都恢复',async t=>{
  const f=await fixture(t)
  const ids=[(await f.api('create',story)).id,(await f.api('create',story)).id]
  f.library.sendToTrash=()=>{throw Error('denied')}
  await assert.rejects(f.api('books/remove-batch',{ids}))
  assert.equal((await f.api('home')).shelf.length,2)
  assert.equal((await readdir(join(f.root,'books'))).length,2)
  for(const id of ids)assert.equal(await readFile(join(f.library.directory(id),'story.txt'),'utf8'),story.story)
})

test('批量删除时新启动的换画风任务会阻止整批删除',async t=>{
  const started=Promise.withResolvers(),gate=Promise.withResolvers()
  const {f,id,change}=await setup(t,async url=>{
    if(!url.pathname.endsWith('responses'))return reply(picture)
    started.resolve()
    await gate.promise
    return sceneReply()
  })
  const other=await f.api('create',story)
  const pending=f.api('books/restyle',change)
  try{
    await started.promise
    await assert.rejects(f.api('books/remove-batch',{ids:[other.id,id]}),/换画风/)
    assert.deepEqual(f.trashed,[])
  }finally{gate.resolve();await pending}
})

test('删除时遇到异常目录会回滚，不能跟随链接删除其他文件',async t=>{
  const f=await fixture(t)
  const ids=[(await f.api('create',story)).id,(await f.api('create',story)).id]
  const [a,b]=ids.map(id=>f.library.directory(id))
  const before=await readFile(join(a,'book.json'),'utf8')
  const {rename}=await import('node:fs/promises')
  await rename(join(b,'index.html'),join(b,'copy.html'))
  await symlink(join(a,'story.txt'),join(b,'index.html'))
  await assert.rejects(f.api('books/remove-batch',{ids}),/异常文件/)
  assert.equal((await f.api('home')).shelf.length,2)
  assert.equal(await readFile(join(a,'book.json'),'utf8'),before)
  assert.equal(await readFile(join(a,'story.txt'),'utf8'),story.story)
})

test('换画风的页序出错时不保存残稿，原书不变，不自动重试',async t=>{
  let calls=0
  const {f,id,first,change}=await setup(t,async url=>{
    if(url.pathname.endsWith('responses')){calls++;return reply({output_text:'{"pages":[]}'})}
    return reply(picture)
  })
  await assert.rejects(f.api('books/restyle',{...change,style:0}),/不同的画风/)
  await assert.rejects(f.api('books/restyle',change),/顺序/)
  assert.equal(calls,1)
  assert.deepEqual(await f.complete(id),first)
  assert.equal((await f.api('home')).shelf.length,1)
})

test('整本重画校验页数、任务和未决页，禁止删除在绘版，失败保留原图',async t=>{
  const gate=Promise.withResolvers(),requests=[]
  const {f,id,first}=await setup(t,async(url,k,body)=>{
    if(url.pathname.endsWith('edits'))return reply(picture)
    requests.push(JSON.parse(body).prompt)
    await gate.promise
    return requests.length===2?reply({},502):reply(picture)
  })
  const after=(await f.api('book/'+id)).task.id
  const options={id,redrawAll:true,after,count:2,automatic:false,concurrency:1}
  await assert.rejects(f.api('draw',{...options,count:1}),/页数/)
  await assert.rejects(f.api('draw',{...options,after:0}),/更新/)
  await f.api('draw',options)
  try{
    const other=await f.api('create',story)
    await assert.rejects(f.api('books/remove',{id,ids:[id]}),/进行中/)
    await assert.rejects(f.api('books/remove-batch',{ids:[other.id,id]}),/进行中/)
    assert.deepEqual(f.trashed,[])
  }finally{gate.resolve()}
  const done=await f.complete(id)
  assert.deepEqual(requests,first.pages.map(p=>p.prompt))
  assert.notEqual(done.pages[0].image,first.pages[0].image)
  assert.equal(done.pages[1].image,first.pages[1].image)
  const detail=await f.api('book/'+id)
  assert.equal(detail.reviews.length,1)
  await assert.rejects(f.api('draw',{...options,after:detail.task.id}),/核对/)
  assert.equal(requests.length,2)
})
