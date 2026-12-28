import {test} from 'node:test'
import assert from 'node:assert/strict'
import {stat,writeFile,rename,symlink} from 'node:fs/promises'
import {join} from 'node:path'
import {fixture,config,picture,reply,story} from './fixture.mjs'
import {shelfBooks,bookTime,bookSize} from '../frontend/src/features/shelfBooks.ts'

const view={query:'',filter:'全部',purpose:'全部用途'}
const entry=(id,storyId=id,style='可爱卡通')=>({id,storyId,style,title:'花园',ready:2,total:2})
const ids=books=>books.map(book=>book.id)
test('同名、同故事绘本各自显示，筛选和批量选择使用相同的书目和顺序',()=>{
  const data={shelf:[entry('c'),entry('b','a','温柔水彩'),entry('a')],jobs:[]}
  const all=shelfBooks(data,view)
  assert.deepEqual(ids(all.cards.map(c=>c.book)),['c','b','a'])
  assert.deepEqual(ids(all.available),['c','b','a'])
  const water=shelfBooks(data,{...view,query:'水彩'})
  assert.deepEqual(ids(water.cards.map(c=>c.book)),['b'])
  assert.deepEqual(ids(water.available),['b'])
  const remaining=shelfBooks({...data,shelf:data.shelf.filter(b=>b.id!=='b')},view)
  assert.deepEqual(ids(remaining.available),['c','a'])
})
test('全选跳过绘制中和设计任务占用的绘本，其他同名书仍可选',()=>{
  const data={shelf:[entry('b','a'),entry('a'),entry('c'),{...entry('d'),taskState:'running'}],
    jobs:[{id:'a',active:[]}],designs:[{source:'c'}]}
  const list=shelfBooks(data,view)
  assert.equal(list.cards.length,4)
  assert.deepEqual(ids(list.available),['b'])
  assert.deepEqual(ids(shelfBooks(data,{...view,filter:'制作中'}).available),[])
  assert.deepEqual(ids(shelfBooks({...data,designs:[{source:'c',result:'e'}]},view).available),['b','c'])
})
test('另做一本的设计任务不改动当前书的完成状态和阅读入口',()=>{
  const design={id:'design-1',source:'a',started:1,draw:true,retrying:false,result:null,error:null}
  const data={shelf:[entry('a')],jobs:[],designs:[design]}
  const {cards,available}=shelfBooks(data,{...view,filter:'可阅读'})
  assert.equal(cards[0].status.state,'已完成')
  assert.equal(cards[0].status.read,true)
  assert.equal(cards[0].blocked,'设计中')
  assert.deepEqual(available,[])
})
test('书架按本地时间精确到秒，大小保留一位小数，缺失时不冒充零',()=>{
  assert.match(bookTime(new Date(2026,11,28,0,3,9).toISOString()),/00:03:09$/)
  assert.equal(bookTime('invalid'),'暂无记录')
  assert.equal(bookSize(1234567),'1.2m')
  assert.equal(bookSize(234),'<0.1m')
  assert.equal(bookSize(null),'暂不可用')
})
test('绘本信息只统计当前离线文件和所用图片，重画更新完成时间，按并集统计耗时',async t=>{
  const f=await fixture(t,async()=>reply(picture))
  const {id:provider}=await f.api('configure',config)
  const {id}=await f.api('create',{...story,draw:true,count:2,provider})
  const original=await f.complete(id)
  await f.api('draw',{id,page:1})
  const current=await f.complete(id)
  assert.notEqual(original.pages[0].image,current.pages[0].image)
  const times=f.db.prepare('UPDATE draw_pages SET started=?,finished=? WHERE job=? AND num=?')
  const jobs=f.db.prepare('SELECT id FROM draw_jobs WHERE book=? ORDER BY id').all(id)
  times.run(1000,6000,jobs[0].id,1)
  times.run(2000,11000,jobs[0].id,2)
  times.run(30000,33000,jobs[1].id,1)
  const dir=f.library.directory(id)
  await writeFile(join(dir,'notes.txt'),'other')
  let bytes=0
  for(const file of ['index.html','book.json','story.txt',...current.pages.map(p=>p.image)])bytes+=(await stat(join(dir,file))).size
  const info=()=>f.api('books/info',{id})
  assert.deepEqual(await info(),{started:1000,finished:33000,active:false,redrawn:1,duration:13000,bytes})
  const image=join(dir,current.pages[1].image)
  await rename(image,image+'.bak')
  assert.equal((await info()).bytes,null)
  await symlink(image+'.bak',image)
  assert.equal((await info()).bytes,null)
  await assert.rejects(f.api('books/info',{id:'missing'}),/未找到/)
})
test('草稿、排队和正在绘制的绘本不显示完成时间，缺少开始时间时不计算耗时',async t=>{
  const f=await fixture(t)
  const {id}=await f.api('create',story)
  const info=()=>f.api('books/info',{id})
  const draft=await info()
  assert.equal(draft.started,null)
  assert.equal(draft.finished,null)
  assert.equal(draft.duration,null)
  const job=f.library.tasks.begin(id,{provider:'demo',model:'demo',concurrency:1},[{num:1}])
  assert.equal((await info()).started,null)
  f.library.tasks.dispatch(job,1)
  const active=await info()
  assert.equal(active.active,true)
  assert(active.duration>=0)
  assert.equal(active.finished,null)
  f.library.tasks.fail(job,1,'测试拒绝',true)
  f.library.tasks.finish(job)
  assert.equal((await info()).active,false)
  assert.equal((await info()).finished,null)
  f.db.prepare('UPDATE draw_pages SET started=NULL WHERE job=?').run(job)
  assert.equal((await info()).duration,null)
})
