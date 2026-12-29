// 临时体验只连接本次创建的测试库。沿用正式登录流程，浏览器使用独立配置。
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {Database,migrate,environment} from '../dist/adapters/db.js'
import {LocalFiles} from '../dist/adapters/storage.js'
import {Identity} from '../dist/modules/identity.js'
import {start} from '../dist/api/app.js'
import {tick,mockImage} from '../dist/worker/runner.js'
import {illustrate} from './preview-art.mjs'
import {exampleStory,paginate} from '../../frontend/online/story.ts'

if(environment().stage!=='test'||!process.env.PB_TEST_RUN)throw Error('只允许在独立演示库中启动')
const db=new Database(),files=new LocalFiles(),stage=new LocalFiles('stage')
const login='reader',password=randomUUID(),admin={login:'preview-owner',password:randomUUID()}
const checking=process.env.PB_PREVIEW_CHECK==='1'
let app,browser,running=true
const stop=()=>{running=false}
process.once('SIGINT',stop)
process.once('SIGTERM',stop)
try{
  await migrate(db)
  await db.tx(q=>new Identity().bootstrap(q,admin.login,admin.password))
  app=await start(db,files)
  browser=await chromium.launch({headless:checking,chromiumSandbox:true,
    executablePath:process.env.PB_CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--start-maximized']})
  browser.on('disconnected',stop)
  const page=await browser.newPage({viewport:null})
  page.on('close',stop)
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>console.warn(e.message))
  await page.setContent(`<style>body{margin:0}</style>
    <main style="color:#32554c;background:#fff9ed;display:grid;place-items:center;height:100vh;font:22px system-ui">
      <div>正在打开小小绘本馆…<p style="font-size:15px">正在准备《山坡上的蓝花》</p></div></main>`)
  const headers={'x-book-request':'1',origin:app.origin}
  async function call(path,input,method=input?'POST':'GET'){
    const res=await fetch(app.origin+'/api/'+path,{method,headers:{...headers,...input?{'content-type':'application/json'}:{}},
      body:JSON.stringify(input)})
    if(!res.ok)throw Error('演示数据准备未完成 HTTP '+res.status)
    if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0]
    return res.json()
  }
  await call('login',admin)
  headers['x-book-csrf']=(await call('me')).csrf
  for(const model of ['mock','writer'])await call('models/'+model,{enabled:true,preferred:true},'PUT')
  // 演示用普通创作者，保留跨夜续读能力，不调整真实会话有效期。
  const {code}=await call('invites',{dailyImages:100})
  await call('logout',{})
  await call('activate',{code,login,password})
  const reader=await call('me')
  headers['x-book-csrf']=reader.csrf
  await call('logout',{})
  await call('login',admin)
  headers['x-book-csrf']=(await call('me')).csrf
  await call('budgets/'+reader.id,{images:100,text:100,fen:0,models:['writer','mock']},'PUT')
  await call('logout',{})
  await call('login',{login,password})
  headers['x-book-csrf']=(await call('me')).csrf
  const title='山坡上的蓝花'
  const story='小松鼠收集了一袋秋天的声音。\n它把树叶的沙沙声送给了小鹿。\n又把雨点的滴答声送给了小兔。\n袋子空了，森林里却响起了音乐。'
  await call('works',{title:'秋天的口袋',style:'彩铅',story,pages:paginate(story,4)})
  const book=await call('works',{title,style:'水彩',characters:'小兔米米，白色绒毛，红围巾。',
    story:exampleStory,options:{size:'1536x1024'},pages:paginate(exampleStory,24)})
  const path='works/'+book.id
  await call(path+'/draws',{model:'mock',revision:1,operation:randomUUID()})
  const step=()=>tick(db,files,mockImage,stage)
  const drawPage=async ticket=>Buffer.from(await page.evaluate(illustrate,ticket.num),'base64')
  for(let i=0;i<24&&running;i++)await tick(db,files,drawPage,stage)
  const ready=await call(path)
  if(!ready.pages.every(p=>p.reading_id))throw Error('样书尚未完成')
  await call(path+'/confirm',{revision:ready.revision,assets:ready.pages.map(p=>p.reading_id)})
  await call('logout',{})
  // 只在本次预览窗口代填随机凭据，登录、退出和再次登录都走正常接口。
  await page.exposeBinding('fillPreviewLogin',async({frame})=>{
    if(frame!==page.mainFrame()||new URL(frame.url()).origin!==app.origin)return
    await frame.locator('input[name=login]').fill(login)
    await frame.locator('input[autocomplete=current-password]').fill(password)
  })
  await page.goto(app.origin)
  async function signIn(){
    await page.getByRole('heading',{name:'登录绘本馆'}).waitFor()
    await page.waitForFunction(()=>document.querySelector('input[name=password]')?.value.length>0)
    if(checking){
      await page.locator('button[type=submit]').click()
      await page.getByRole('heading',{name:'今天，读个故事吧'}).waitFor()
    }
  }
  await signIn()
  if(checking){
    const profile=page.getByRole('button',{name:'我的账号，'+login})
    await profile.click()
    const drawer=page.locator('.profile-drawer')
    await drawer.getByText(/当前设备/).waitFor()
    await drawer.getByRole('button',{name:'退出登录'}).click()
    await signIn()
    const card=page.locator('.book-card').filter({hasText:title})
    await card.getByRole('button',{name:/开始阅读/}).click()
    await page.waitForFunction(()=>document.querySelector('.reader-panel img[alt="第 1 页插画"]')?.naturalWidth>0)
    await page.locator('.reader-panel:focus').waitFor()
    await page.keyboard.press('ArrowRight')
    await page.locator('.reader-count').filter({hasText:'2 / 24'}).waitFor().catch(async e=>{
      console.warn(await page.locator('.reader-count').allTextContents())
      throw e
    })
    await page.getByRole('button',{name:'关闭阅读'}).click()
    await page.getByRole('link',{name:/制作新绘本/}).first().click()
    await page.getByRole('button',{name:'填入小故事'}).click()
    if(await page.getByLabel('书名',{exact:true}).inputValue()!=='小兔的月亮')throw Error('示例未填入')
    stop()
  }else await page.bringToFront()
  console.log('体验账号已填好，点登录进入书架。关闭体验窗口后，临时书库会清空。')
  while(running)if(!await step())await sleep(350)
}finally{
  await browser?.close()
  await app?.close()
  await db.close()
  await files.disposeTest()
  await stage.disposeTest()
}
