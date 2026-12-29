import {chromium} from 'playwright-core'
import {unzipSync} from 'fflate'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {tmpdir} from 'node:os'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {Database,migrate,environment} from '../dist/adapters/db.js'
import {LocalFiles} from '../dist/adapters/storage.js'
import {Identity} from '../dist/modules/identity.js'
import {start} from '../dist/api/app.js'
import {tick,mockImage} from '../dist/worker/runner.js'

assert.equal(environment().stage,'test')
const db=new Database(),files=new LocalFiles(),login='reader',password=randomUUID()
const temp=await mkdtemp(join(tmpdir(),'pb-browser-'))
let app,browser,active,running=true,worker,failNext=false
const errors=[]
try{
  await migrate(db)
  await db.tx(q=>new Identity().bootstrap(q,login,password))
  app=await start(db,files)
  worker=(async()=>{
    while(running){
      if(!await tick(db,files,t=>{
        if(failNext){failNext=false;throw Error('模拟回执中断')}
        return mockImage(t)
      }))await sleep(80)
    }
  })().catch(e=>{errors.push(e.message)})
  browser=await chromium.launch({headless:true,chromiumSandbox:true,
    executablePath:process.env.PB_CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'})
  console.log('Chrome',browser.version())
  for(const [width,height] of [[1366,900],[390,844]]){
    const context=await browser.newContext({viewport:{width,height},hasTouch:true,isMobile:width<500})
    context.setDefaultTimeout(15000)
    const page=await context.newPage()
    active=page
    page.on('response',res=>{if(res.status()>=400&&res.url()!==app.origin+'/api/studio')console.log('HTTP',res.status(),new URL(res.url()).pathname.split('/')[2])})
    page.on('dialog',d=>d.accept())
    page.on('pageerror',e=>errors.push(e.message))
    const button=(name,p=page)=>p.locator('button').filter({hasText:new RegExp('^\\s*'+[...name].join('\\s*')+'\\s*$')})
    const click=(name,p)=>button(name,p).first().click()
    const nav=name=>page.locator('.ant-menu-item:visible').filter({hasText:name}).first().click()
    const heading=title=>page.getByRole('heading',{name:title,exact:true}).first().waitFor()
    async function manage(name,p=page){
      await p.getByRole('button',{name:'管理绘本'}).click()
      await p.getByRole('menuitem',{name,exact:true}).click()
    }
    const wait=text=>page.getByText(text,{exact:true}).first().waitFor()
    async function checkWidth(){
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'页面横向溢出 '+width)
    }
    const profile=page.getByRole('button',{name:'我的账号，'+login})
    const account=page.locator('.profile-drawer')
    async function signIn(){
      await heading('登录绘本馆')
      assert.equal(await page.locator('.preview-tip').count(),0)
      await page.locator('input[name=login]').fill(login)
      await page.locator('input[name=password]').fill(password)
      await page.locator('button[type=submit]').click()
      await heading('今天，读个故事吧')
    }
    const title='小舟'+width
    const bookName=page.getByPlaceholder('给故事起个名字')
    await page.goto(app.origin)
    await signIn()
    if(width>500){
      await nav('设置')
      await wait('模型与每日额度')
      await page.getByText('模型与每日额度',{exact:true}).click()
      for(const code of ['mock','writer']){
        const model=page.locator('.row').filter({hasText:'· '+code+' ·'}).last()
        await click('启用',model)
        await button('停用',model).waitFor()
      }
    }
    await nav('找故事')
    const chat=page.getByLabel('聊天内容')
    await page.locator('.chat-intro').waitFor()
    // 页面中任务和账号始终可用，对话区让出空间给输入框，不需要滚动整页才能发送。
    const compact=width<500
    await page.setViewportSize(compact?{width:320,height:640}:{width:1342,height:701})
    await page.waitForFunction(()=>document.querySelector('.composer')?.getBoundingClientRect().bottom<=innerHeight)
    await checkWidth()
    if(compact){
      const navHeight=await page.locator('.mobile').evaluate(el=>el.getBoundingClientRect().height)
      assert(navHeight<80,'窄屏导航换行')
    }else{
      const box=await page.locator('.conversation').boundingBox()
      assert(box.width>=1130&&box.y<100,'桌面对话区留白过大')
      await page.getByRole('button',{name:'收起侧栏'}).click()
    }
    await chat.fill('小鹿去划船')
    await profile.click()
    await account.getByText('已登录 · 管理员').waitFor()
    await account.getByText(/当前设备/).first().waitFor()
    await page.keyboard.press('Escape')
    await account.waitFor({state:'hidden'})
    if(!compact)await page.getByRole('button',{name:'展开侧栏'}).click()
    await page.setViewportSize({width,height})
    assert.equal(await chat.inputValue(),'小鹿去划船')
    await click('发送')
    await button('用这个故事制作绘本').first().waitFor()
    await page.reload()
    await button('用这个故事制作绘本').first().waitFor()
    await chat.fill('小鹿遇见谁')
    await click('发送')
    await page.getByText(/接着上一段/).first().waitFor()
    await click('改写这版')
    await chat.fill('保留开头和结尾')
    await click('发送')
    await button('用这个故事制作绘本').nth(1).waitFor()
    await page.reload()
    await button('用这个故事制作绘本').nth(1).waitFor()
    await checkWidth()
    await click('用这个故事制作绘本')
    assert.match(await page.getByLabel('故事正文',{exact:true}).inputValue(),/萤火虫/)
    await click('填入小故事')
    await click('填入示例')
    await page.getByLabel('书名',{exact:true}).fill(title)
    await page.getByText('指定页数',{exact:true}).click()
    await page.getByLabel('指定正文页数').fill('2')
    await click('生成分镜')
    await page.getByText(/分镜已保存 · 2 页/).waitFor()
    await page.locator('#preview .page-card').nth(1).waitFor()
    assert.equal(await page.locator('.pages .ant-pagination').count(),0)
    await checkWidth()
    if(compact){
      await profile.click()
      await click('退出登录',account)
    }else{
      await nav('设置')
      await click('退出登录')
    }
    await signIn()
    await page.getByRole('button',{name:'创作任务'}).click()
    await page.locator('.task-drawer .task-entry').filter({hasText:title}).first().waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.task-drawer').waitFor({state:'hidden'})
    await page.locator('.task-entry').filter({hasText:title}).locator('a[href^="#new/"]').first().click()
    await click('试画本页')
    await click('采用为本页插画')
    await page.getByText(/已采用 1 页试画/).waitFor()
    await click('生成绘本')
    await heading(title)
    await button('开始阅读').waitFor()
    console.log(width,'对话、分镜、重登、试画和续画完成')
    await checkWidth()
    assert.equal(await page.locator('.pages .ant-pagination').count(),0)
    const info=page.getByRole('button',{name:'查看生成信息'}).first()
    await info.tap()
    await wait('阅读图尺寸')
    await wait('原图大小')
    await heading(title)
    await page.getByRole('heading',{name:title,exact:true}).first().click()
    const old=await page.locator('.page-card img').first().getAttribute('src')
    await click('重画本页')
    await page.waitForFunction(prev=>{const img=document.querySelector('.page-card img');return img?.naturalWidth&&img.getAttribute('src')!==prev},old)
    await click('开始阅读')
    await page.locator('.reader-panel:focus').waitFor()
    await page.keyboard.press('ArrowRight')
    await wait('2 / 2')
    const client=await context.newCDPSession(page)
    await sleep(350)
    const rect=await page.locator('.reader-panel .slick-list').boundingBox()
    for(const [type,dx] of [['touchStart',.2],['touchMove',.33],['touchMove',.58],['touchMove',.8],['touchEnd',0]]){
      const touchPoints=type==='touchEnd'?[]:[{x:rect.x+rect.width*dx,y:rect.y+rect.height*.6}]
      await client.send('Input.dispatchTouchEvent',{type,touchPoints})
    }
    await wait('1 / 2')
    const reader=page.locator('.reader-panel')
    for(const mode of ['图上文下','只看插图','全图浮字']){
      await reader.getByText(mode,{exact:true}).click()
      await reader.locator('.reading-modes .ant-segmented-item-selected').filter({hasText:mode}).waitFor()
    }
    await click('文字',reader)
    const pref='/api/preferences/'+(width<500?'phone':'screen')
    const saved=page.waitForResponse(res=>res.url().endsWith(pref)&&res.request().method()==='PUT'
      &&res.status()===200&&res.request().postDataJSON().face==='kai')
    await reader.getByText('大字',{exact:true}).click()
    await reader.getByText('楷体',{exact:true}).click()
    await saved
    const restored=await page.evaluate(path=>fetch(path,{headers:{'x-book-request':'1'}}).then(r=>r.json()),pref)
    assert.deepEqual(restored.value,{face:'kai',scale:1.2})
    await click(width<500?'完成':'文字',reader)
    await page.getByRole('button',{name:'关闭阅读'}).click()
    await click('导出绘本')
    await page.getByText('另附未裁切的无字原图',{exact:true}).click()
    const formattedDownload=page.waitForEvent('download')
    await click('下载 ZIP')
    const formatted=unzipSync(await readFile(await (await formattedDownload).path()))
    assert(formatted['specs.txt']&&formatted['images/001.jpg'])
    assert.equal(formatted['art/001.png'].length>1000,true)
    assert.equal(Buffer.from(formatted['art/001.png']).readUInt32BE(16),1536)
    const tab=label=>page.getByText(label,{exact:true}).click()
    await tab('离线包')
    await click('确认成品')
    await click('生成图文包')
    await tab('排版导出')
    assert(await page.getByRole('checkbox',{name:'另附未裁切的无字原图'}).isChecked())
    await tab('离线包')
    const download=page.waitForEvent('download')
    await page.getByText('下载 ZIP',{exact:true}).click()
    const bytes=await readFile(await (await download).path())
    const zip=unzipSync(bytes)
    const root=join(temp,String(width))
    await mkdir(join(root,'pages'),{recursive:true})
    for(const file of ['index.html','pages/1.png','pages/2.png'])await writeFile(join(root,file),zip[file])
    const offline=await context.newPage()
    await context.setOffline(true)
    try{
      await offline.goto(pathToFileURL(join(root,'index.html')).href)
      await offline.locator('article').last().scrollIntoViewIfNeeded()
      await offline.waitForFunction(()=>[...document.images].filter(i=>i.naturalWidth).length===2)
      assert.equal(await offline.title(),title)
    }finally{await context.setOffline(false);await offline.close()}
    await page.keyboard.press('Escape')
    await manage('样品设置')
    await click('设为样品')
    await click('用这套设置')
    await heading('沿用样品设置')
    await click('返回')
    await click('撤下样品')
    await button('设为样品').waitFor()
    await page.keyboard.press('Escape')
    await manage('编辑分镜')
    const other=await context.newPage()
    other.on('dialog',d=>d.accept())
    await other.goto(page.url())
    await manage('编辑分镜',other)
    await other.getByPlaceholder('给故事起个名字').fill(title+'新版')
    await click('保存绘本',other)
    await other.getByRole('heading',{name:title+'新版',exact:true}).waitFor()
    await other.close()
    await bookName.fill(title+'副本')
    await click('保存绘本')
    await button('另存文字为新稿').waitFor()
    assert.equal(await bookName.inputValue(),title+'副本')
    await click('另存文字为新稿')
    await heading(title+'副本')
    await nav('我的书架')
    await page.locator('.shelf-heading a').filter({hasText:title+'新版'}).click()
    await manage('复制插画')
    await page.getByLabel('目标书页').click()
    await page.locator('.ant-select-item-option').filter({hasText:title+'副本 · 1'}).click()
    await click('复制到缺图页')
    await heading(title+'副本')
    await page.getByText(/1 \/ 2 页已配图/).first().waitFor()
    failNext=true
    await click('画这一页')
    await page.getByText(/页的请求结果不明/).first().waitFor()
    await nav('设置')
    await page.getByText('后台任务与本库作品',{exact:true}).click()
    await checkWidth()
    await click('释放预留')
    await button('释放预留').waitFor({state:'detached'})
    assert.equal((await db.tx(q=>q.one("SELECT count(*)::int AS n FROM usage_ledger WHERE state='review'"))).n,0)
    console.log(width+'×'+height,'新建、续改、冲突另存、试画、重画、键盘、触摸、排版与离线包、样品、复制及核账通过')
    await context.close()
  }
  assert.deepEqual(errors,[])
}catch(error){
  if(active&&!active.isClosed())console.log('测试页面', (await active.locator('body').innerText()).slice(-750))
  throw error
}finally{
  running=false
  await worker
  await browser?.close()
  await app?.close()
  await db.close()
  await files.disposeTest()
  await new LocalFiles('stage').disposeTest()
  await rm(temp,{recursive:true,force:true})
}
