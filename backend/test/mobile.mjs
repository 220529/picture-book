import {exampleStory} from '../../frontend/online/story.ts'
import {chromium} from 'playwright-core'
import {randomUUID} from 'node:crypto'
import {crc32} from 'node:zlib'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {Database,migrate,environment} from '../dist/adapters/db.js'
import {LocalFiles} from '../dist/adapters/storage.js'
import {Identity} from '../dist/modules/identity.js'
import {start} from '../dist/api/app.js'
import {tick,mockImage} from '../dist/worker/runner.js'
import {readingImage} from '../dist/worker/images.js'

assert.equal(environment().stage,'test')
const db=new Database(),files=new LocalFiles(),stage=new LocalFiles('stage')
const login='mobile-test',password=randomUUID()
const nativeDialogs=[]
let app,browser,active,running=true,worker,workerError,drawn=0
const p95=numbers=>numbers.sort((a,b)=>a-b)[Math.ceil(numbers.length*0.95)-1]
const bytes=512*1024
function padded(image){
  const png=readingImage(image)
  const extra=Buffer.alloc(bytes-png.length)
  extra.writeUInt32BE(extra.length-12)
  extra.write('pbQa',4)
  extra.writeUInt32BE(crc32(extra.subarray(4,-4)),extra.length-4)
  return Buffer.concat([png.subarray(0,-12),extra,png.subarray(-12)])
}
const buttons=(page,label)=>page.locator('button').filter({hasText:new RegExp('^\\s*'+[...label].join('\\s*')+'\\s*$')})
const click=(page,label)=>buttons(page,label).click()
async function device(width){
  const context=await browser.newContext({isMobile:width<500,hasTouch:width<500,viewport:{width,height:844}})
  context.setDefaultTimeout(45000)
  const page=await context.newPage()
  page.on('dialog',d=>{
    if(d.type()==='beforeunload')return d.accept()
    nativeDialogs.push(d.type())
    return d.dismiss()
  })
  await page.goto(app.origin)
  await page.locator('input[name=login]').fill(login)
  await page.locator('input[name=password]').fill(password)
  await page.locator('button[type=submit]').click()
  await page.getByRole('heading',{name:'今天，读个故事吧'}).waitFor()
  return page
}
// 同一列表也用于制作页的分镜预览。核对实际卡片序号，不能只看分页上的数字。
async function checkPages(page,first,last){
  const grid=page.locator('.pages')
  const cards=grid.locator('.page-card')
  await grid.getByText('第 '+first+'–'+last+' 页',{exact:false}).first().waitFor()
  assert.equal(await page.locator('.ant-pagination').count(),1)
  assert.deepEqual(await cards.evaluateAll(nodes=>nodes.map(n=>Number(n.querySelector('strong').textContent.match(/第 (\d+)/)[1]))),
    Array.from({length:last-first+1},(_,i)=>first+i))
  const rows=await grid.evaluate(el=>{
    const ends=new Map()
    for(const card of el.querySelectorAll('.page-card')){
      const rect=card.getBoundingClientRect()
      ends.set(Math.round(rect.top),rect.right)
    }
    return [...ends.values()].map(x=>Math.round(el.getBoundingClientRect().right-x))
  })
  assert(rows.every(space=>Math.abs(space)<=1),'网格行尾有空位 '+rows)
}
async function waitImage(page,num){
  await page.waitForFunction(n=>{
    const img=document.querySelector('.reader-panel .slick-current img')
    return img?.alt==='第 '+n+' 页插画'&&img.complete&&img.naturalWidth>0
  },num)
}
try{
  await migrate(db)
  await db.tx(q=>new Identity().bootstrap(q,login,password))
  app=await start(db,files)
  browser=await chromium.launch({headless:true,chromiumSandbox:true,
    executablePath:process.env.PB_CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'})
  worker=(async()=>{
    while(running){
      if(!await tick(db,files,t=>{drawn++;return mockImage(t)},stage,padded))await sleep(100)
    }
  })().catch(e=>{workerError=e})
  const desktop=await device(1366)
  const nav=(p,title)=>p.locator('.ant-menu-item:visible').filter({hasText:title}).first().click()
  active=desktop
  await nav(desktop,'设置')
  await desktop.getByText('模型与每日额度',{exact:true}).click()
  for(const name of ['mock','writer']){
    const model=desktop.locator('.row').filter({hasText:'· '+name+' ·'}).last()
    await click(model,'启用')
    await click(desktop.locator('.ant-modal-confirm:visible'),'启用')
    await buttons(model,'停用').waitFor()
  }
  console.log('模型配置完成')
  const mobile=await device(390)
  active=mobile
  await nav(mobile,'制作绘本')
  await mobile.getByLabel('书名',{exact:true}).fill('山坡上的蓝花')
  await mobile.getByLabel('故事正文',{exact:true}).fill(exampleStory)
  await mobile.getByText('保留原文',{exact:true}).click()
  await mobile.getByText('指定页数',{exact:true}).click()
  await mobile.getByLabel('指定正文页数').fill('24')
  await mobile.context().setOffline(true)
  await click(mobile,'生成分镜')
  await mobile.getByText(/分镜未完成/).first().waitFor()
  await mobile.context().setOffline(false)
  let lost=false
  await mobile.route('**/api/works',async route=>{
    if(route.request().method()==='POST'&&!lost){
      const result=await route.fetch()
      assert.equal(result.status(),201)
      lost=true
      return route.abort()
    }
    await route.continue()
  })
  await click(mobile,'生成分镜')
  await mobile.getByText(/分镜未完成/).first().waitFor()
  await mobile.reload()
  await mobile.getByText('上次提交未收到回执，可原样重试').waitFor()
  await click(mobile,'生成分镜')
  await mobile.getByText(/分镜已保存 · 24 页/).waitFor()
  await checkPages(mobile,1,4)
  await mobile.locator('.pages .ant-pagination-next').click()
  await checkPages(mobile,5,8)
  assert(lost)
  await mobile.unroute('**/api/works')
  assert.equal((await db.tx(q=>q.one('SELECT count(*)::int AS n FROM works'))).n,1)
  assert.equal((await db.tx(q=>q.one("SELECT count(*)::int AS n FROM usage_ledger WHERE kind='text'"))).n,1)
  await nav(mobile,'我的书架')
  console.log('离线保存与回执重放完成')
  active=desktop
  await nav(desktop,'我的书架')
  await desktop.locator('.task-entry').filter({hasText:'山坡上的蓝花'}).locator('a[href^="#new/"]').first().click()
  await checkPages(desktop,1,8)
  await click(desktop,'原文与设置')
  await desktop.getByLabel('书名',{exact:true}).fill('跨设备续写')
  await desktop.getByText('草稿已同步').waitFor()
  await desktop.reload()
  await desktop.getByText('已载入账号草稿').waitFor()
  await click(desktop,'原文与设置')
  assert.equal(await desktop.getByLabel('书名',{exact:true}).inputValue(),'跨设备续写')
  await buttons(desktop,'试画本页').first().click()
  await click(desktop,'采用为本页插画')
  await desktop.getByText(/已采用 1 页试画/).waitFor()
  await click(desktop,'生成绘本')
  await desktop.getByRole('heading',{name:'跨设备续写',exact:true}).waitFor()
  await buttons(desktop,'开始阅读').waitFor()
  assert.equal(drawn,24)
  await desktop.setViewportSize({width:1679,height:961})
  await desktop.getByRole('button',{name:'收起侧栏'}).click()
  await checkPages(desktop,1,12)
  await desktop.locator('.pages .ant-pagination-next').click()
  await checkPages(desktop,13,24)
  await desktop.getByRole('button',{name:'展开侧栏'}).click()
  await checkPages(desktop,11,20)
  await desktop.locator('.pages .ant-pagination-next').click()
  await checkPages(desktop,21,24)
  await desktop.setViewportSize({width:1366,height:844})
  await checkPages(desktop,17,24)
  await click(desktop,'导出绘本')
  await desktop.getByText('离线包',{exact:true}).click()
  await click(desktop,'确认成品')
  await click(desktop,'生成图文包')
  const link=desktop.locator('a[href$="/download"]')
  await link.waitFor()
  const url=await link.getAttribute('href')
  await desktop.keyboard.press('Escape')
  await click(desktop,'开始阅读')
  await desktop.locator('.reader-panel:focus').waitFor()
  for(let i=2;i<=8;i++){
    await desktop.keyboard.press('ArrowRight')
    await desktop.locator('.reader-count').filter({hasText:i+' / 24'}).waitFor()
  }
  await desktop.getByRole('button',{name:'关闭阅读'}).click()
  active=mobile
  const cdp=await mobile.context().newCDPSession(mobile)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled',{cacheDisabled:true})
  await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:45,downloadThroughput:375000,uploadThroughput:375000})
  console.log('24 页完成，开始限速')
  const first=[]
  for(let sample=0;sample<10;sample++){
    const cold=Date.now()
    await mobile.reload()
    await mobile.locator('.book-card').filter({hasText:'跨设备续写'}).getByRole('button',{name:/接着读/}).click()
    await waitImage(mobile,8)
    first.push(Date.now()-cold)
    console.log('冷启动',sample+1,first.at(-1),'ms')
  }
  const alone=[],during=[]
  for(let i=9;i<=14;i++){
    const start=Date.now()
    await mobile.keyboard.press('ArrowRight')
    await waitImage(mobile,i)
    alone.push(Date.now()-start)
  }
  // 下载和阅读共用同一个限速的浏览器网络会话。
  const download=mobile.evaluate(async url=>{
    const res=await fetch(url)
    if(!res.ok)throw Error('下载失败')
    return (await res.arrayBuffer()).byteLength
  },url)
  for(let i=15;i<=21;i++){
    const start=Date.now()
    await mobile.keyboard.press('ArrowRight')
    await waitImage(mobile,i)
    during.push(Date.now()-start)
  }
  const archive=await download
  assert(archive>=bytes*24)
  console.log(JSON.stringify({browser:browser.version(),drawn,archive,first,firstP95:p95(first),alone,during,p95:p95(alone),downloadP95:p95(during)}))
  assert(p95(first)<=3000,'冷启动续读首图 P95 超过 3 秒')
  active=desktop
  await nav(desktop,'设置')
  await desktop.getByText(/我的设备和账号找回/).click()
  await click(desktop,'退出此设备')
  await buttons(desktop,'退出此设备').waitFor({state:'detached'})
  assert.equal(await mobile.evaluate(async()=>(await fetch('/api/me')).status),401)
  await mobile.reload()
  await mobile.getByText('登录绘本馆').waitFor()
  assert.deepEqual(nativeDialogs,[])
  assert(!workerError)
  console.log('手机视口弱网、跨设备续写、24 页生成、阅读进度、下载和撤权通过')
}catch(error){
  if(active&&!active.isClosed())console.log('测试页面',(await active.locator('body').innerText()).slice(0,550))
  throw error
}finally{
  running=false
  await worker
  await browser?.close()
  await app?.close()
  await db.close()
  await stage.disposeTest()
  await files.disposeTest()
}
