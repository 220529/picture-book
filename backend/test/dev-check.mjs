// 只改临时源码副本。在同一个浏览器标签里验证热更新、服务重启和登录状态。
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {cp,readFile,writeFile,mkdtemp,rm,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {Database,environment,migrate} from '../dist/adapters/db.js'
import {Identity} from '../dist/modules/identity.js'

assert.equal(environment().stage,'test')
const db=new Database(),password=randomUUID()
const root=await mkdtemp(join(tmpdir(),'picture-book-watch-'))
const source=name=>join(root,name)
const origin='http://localhost:5174'
let dev,browser,log=''
async function waitFor(message){
  for(let i=0;i<600;i++){
    if(log.includes(message)){log=log.slice(log.indexOf(message)+message.length);return}
    if(dev.exitCode!==null||dev.signalCode)break
    await sleep(100)
  }
  throw Error('未等到 '+message+'\n'+log.slice(-1000))
}
try{
  await migrate(db)
  await db.tx(q=>new Identity().bootstrap(q,'tester',password))
  for(const name of ['shared','frontend/src','frontend/online','frontend/public','backend/db','backend/src',
    'backend/scripts/watch.mjs','frontend/package.json','backend/package.json','frontend/tsconfig.json','backend/tsconfig.json']){
    await cp(resolve('..',name),source(name),{recursive:true,filter:path=>!/(^|\/)(node_modules|\..*|auth\.json)$/.test(path)})
  }
  for(const dir of ['backend','frontend','.']){
    await symlink(resolve('..',dir,'node_modules'),source(dir+'/node_modules'),'dir')
  }
  dev=spawn(process.execPath,['scripts/watch.mjs'],{cwd:source('backend'),stdio:['ignore','pipe','inherit']})
  dev.stdout.on('data',data=>{log+=data})
  await waitFor('开发服务已就绪')
  assert.equal((await fetch(origin+'/api/me',{headers:{origin:'http://localhost:5173'}})).status,403)
  assert.equal((await fetch(origin+'/api/me')).status,401)
  browser=await chromium.launch({headless:true,chromiumSandbox:true,
    executablePath:process.env.PB_CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'})
  const page=await browser.newPage()
  page.on('pageerror',error=>console.error(error.message))
  await page.goto(origin)
  await page.locator('[name=login]').fill('tester')
  await page.locator('[name=password]').fill(password)
  await page.locator('[type=submit]').click()
  await page.getByRole('heading',{name:'今天，读个故事吧'}).waitFor()
  const work=await page.evaluate(async()=>{
    const {csrf}=await (await fetch('/api/me')).json()
    const headers={'content-type':'application/json','x-book-request':'1','x-book-csrf':csrf}
    const result=await fetch('/api/works',{method:'POST',headers,
      body:JSON.stringify({title:'已保存的书',style:'水彩',pages:[{body:'河边',prompt:'小船'}]})})
    if(result.status!==201)throw Error('未能存稿')
    return (await result.json()).id
  })
  await page.getByRole('link',{name:'制作新绘本'}).first().click()
  const title=page.getByPlaceholder('输入书名，留空自动起名')
  await title.fill('正在写的故事')
  const before=await page.evaluate(()=>performance.timeOrigin)
  const component=source('frontend/src/features/CreateBook.tsx')
  const text=await readFile(component,'utf8')
  assert.ok(text.includes('输入书名，留空自动起名'))
  await writeFile(component,text.replace('输入书名，留空自动起名','给新故事起名'))
  const changed=page.getByPlaceholder('给新故事起名')
  assert.equal(await changed.inputValue(),'正在写的故事')
  const style=source('frontend/online/studio.css')
  await writeFile(style,await readFile(style,'utf8')+'\nbody{--test-update:done}\n')
  await page.waitForFunction(()=>getComputedStyle(document.body).getPropertyValue('--test-update').trim()==='done')
  console.log('localhost 登录、异源拒绝、组件与样式热更新通过')
  const worker=source('backend/src/worker/main.ts')
  const original=await readFile(worker,'utf8')
  await writeFile(worker,original+'\nconst broken:number="error"\n')
  await waitFor('TS2322')
  const session=()=>page.evaluate(async()=>(await fetch('/api/me')).status)
  assert.equal(await session(),200)
  await writeFile(worker,original.replace('绘本 Worker 已就绪','新 Worker 已就绪'))
  await waitFor('绘本服务')
  await waitFor('新 Worker 已就绪')
  await waitFor('开发服务已就绪')
  assert.equal(await session(),200)
  assert.equal(await page.evaluate(async id=>(await (await fetch('/api/works/'+id)).json()).title,work),'已保存的书')
  assert.equal(await changed.inputValue(),'正在写的故事')
  assert.equal(await page.evaluate(()=>performance.timeOrigin),before)
  console.log('编译错误保留服务，修正后 API 和 Worker 重启，登录、已保存作品和未提交书名均保留')
}finally{
  await browser?.close()
  if(dev&&dev.exitCode===null&&!dev.signalCode){
    const exit=once(dev,'exit')
    dev.kill('SIGTERM')
    await exit
  }
  await db.close()
  await rm(root,{recursive:true,force:true})
}
