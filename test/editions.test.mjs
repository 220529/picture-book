import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFile,writeFile,readdir,symlink} from 'node:fs/promises'
import {join} from 'node:path'
import {fixture,story,config,picture,reply,pixel} from './fixture.mjs'
import {groupShelf} from '../frontend/src/shared/options.ts'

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

test('换画风保留文字、页序与共读问题，单独存草稿，不带旧图或参考图，同名故事仍各自独立',async t=>{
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
  assert(detail.book.pages.every((p,i)=>!p.image&&p.text===first.pages[i].text&&p.question===first.pages[i].question))
  assert.deepEqual(await f.complete(id),first)
  const groups=groupShelf((await f.api('home')).shelf)
  assert.equal(groups.length,2)
  assert.deepEqual(groups.find(g=>g.length===2).map(b=>b.id),[id,next.id])
  assert.equal(groups.find(g=>g.length===1)[0].id,other.id)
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

test('删除仅作用于确认的版本，重启后可恢复，整组删除和同名书相互独立',async t=>{
  const {f,id,first,change}=await setup(t,async url=>url.pathname.endsWith('responses')?sceneReply():reply(picture))
  const {id:next}=await f.api('books/restyle',change)
  const {id:other}=await f.api('create',story)
  const trash=ids=>f.api('books/trash',{id,ids})
  await assert.rejects(trash([id,other]),/版本/)
  await trash([id])
  await assert.rejects(f.api('book/'+id),/回收站/)
  await assert.rejects(f.api('draw',{id,page:1}),/回收站/)
  assert.notEqual((await f.send('/books/'+id+'/'+first.pages[0].image)).status,200)
  assert.equal((await f.api('book/'+next)).editions.length,1)
  await f.restart()
  assert.equal((await f.api('home')).trash[0].id,id)
  await f.api('books/restore',{id})
  assert.deepEqual(await f.complete(id),first)
  assert.equal((await f.api('book/'+next)).editions.length,2)
  await trash([id,next])
  const home=await f.api('home')
  assert.equal(home.trash.length,2)
  assert.deepEqual(home.shelf.map(b=>b.id),[other])
  await f.api('books/restore',{id:next})
  assert.equal((await f.api('book/'+next)).editions.length,1)
})

test('清空回收站只移除确认过的版本和应用文件，保留同故事在架版本和自行添加的文件',async t=>{
  const {f,id,first,change}=await setup(t,async url=>url.pathname.endsWith('responses')?sceneReply():reply(picture))
  const {id:next}=await f.api('books/restyle',change)
  const folder=f.library.directory(id)
  await writeFile(join(folder,'私人笔记.txt'),'保留')
  await f.api('books/trash',{id,ids:[id]})
  const {trash:versions}=await f.api('home')
  const empty=versions=>f.api('books/empty-trash',{versions})
  await assert.rejects(empty([]),/重新确认/)
  await assert.rejects(empty([{...versions[0],id:next}]),/重新确认/)
  await assert.rejects(empty([{...versions[0],removed:versions[0].removed+1}]),/重新确认/)
  await f.api('books/restore',{id})
  await assert.rejects(empty(versions),/重新确认/)
  assert.deepEqual(await f.complete(id),first)
  await f.api('books/trash',{id,ids:[id]})
  assert.deepEqual(await empty((await f.api('home')).trash),{count:1})
  await f.restart()
  assert.deepEqual((await f.api('home')).trash,[])
  assert.deepEqual(await readdir(folder),['私人笔记.txt'])
  assert.equal((await f.api('book/'+next)).editions.length,1)
  assert.equal(f.library.hasReference(id),false)
  await assert.rejects(f.api('books/restore',{id}),/回收站内容已变化/)
  await assert.rejects(f.api('book/'+id),/未找到/)
})

test('清空遇到异常目录会回滚，不能跟随链接删除其他文件',async t=>{
  const f=await fixture(t)
  for(let i=0;i<2;i++){
    const {id}=await f.api('create',story)
    await f.api('books/trash',{id,ids:[id]})
  }
  const {trash:versions}=await f.api('home')
  const [a,b]=versions.map(v=>f.library.directory(v.id))
  const before=await readFile(join(a,'book.json'),'utf8')
  const {rename}=await import('node:fs/promises')
  await rename(join(b,'index.html'),join(b,'copy.html'))
  await symlink(join(a,'story.txt'),join(b,'index.html'))
  await assert.rejects(f.api('books/empty-trash',{versions}),/异常文件/)
  assert.deepEqual((await f.api('home')).trash,versions)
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
  try{await assert.rejects(f.api('books/trash',{id,ids:[id]}),/进行中/)}finally{gate.resolve()}
  const done=await f.complete(id)
  assert.deepEqual(requests,first.pages.map(p=>p.prompt))
  assert.notEqual(done.pages[0].image,first.pages[0].image)
  assert.equal(done.pages[1].image,first.pages[1].image)
  const detail=await f.api('book/'+id)
  assert.equal(detail.reviews.length,1)
  await assert.rejects(f.api('draw',{...options,after:detail.task.id}),/核对/)
  assert.equal(requests.length,2)
})
