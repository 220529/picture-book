import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {initialDrawing,baseAddress,drawIssue,shelfStatus} from '../frontend/src/shared/options.ts'
import {api} from '../frontend/src/api/index.ts'
import {renderBook} from '../backend/story.mjs'
import {prepareBook} from '../backend/planning.mjs'
import {reviewed} from './fixture.mjs'

test('全书已有图也能看见重画中断和待核对提示，保留原图后可直接阅读',()=>{
  const entry={ready:2,total:2,reviewCount:0,errors:0,taskState:'interrupted'}
  assert.equal(shelfStatus(entry).state,'重画中断')
  assert.equal(shelfStatus({...entry,reviewCount:1}).state,'1 页待核对')
  assert.equal(shelfStatus({...entry,taskState:'failed',errors:1}).state,'重画未完成')
  assert.equal(shelfStatus({...entry,taskState:'failed',errors:0}).read,true)
  assert.equal(shelfStatus({...entry,exportPending:1}).label,'查看详情')
})

test('网页代理返回 502 HTML 时保留状态码，不展示响应原文，不自动重试',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>new Response('<html>fixture-only</html>',{status:502}))
  await assert.rejects(api('plan-ai',{story:'小花开了。'}),e=>{
    assert.match(e.message,/网页请求.*502.*代理/)
    assert(!e.message.includes('fixture-only'))
    return true
  })
  assert.equal(fetch.mock.callCount(),1)
})

test('导出的网页脚本可离线翻页，最后一页能从头读',()=>{
  const book=prepareBook(reviewed('第一朵花开了。\n\n小兔说：“你好！”'))
  book.pages[0].image='first.png'
  const html=renderBook(book)
  assert.equal(book.pages.length,2)
  assert.match(html,/grid-template-rows:auto minmax\(0,1fr\)/)
  assert.doesNotMatch(html,/reader-tools:hover|translateY\(-100%\)|is-open/)
  assert.match(html,/<b>“你好！”<\/b>/)
  const classes={toggle(key,on){this[key]=on},contains(key){return !!this[key]}}
  const stages=[0,1].map(i=>({classList:{toggle(key,on){this[key]=on}},querySelector:()=>i===0?image:null}))
  const buttons=Object.fromEntries(['#placement','#relocate','#shelf','#prev','#next','#zoom','#full','small'].map(key=>[key,{click(){if(!this.disabled)this.onclick()}}]))
  const enlarge={}
  const image={clientWidth:1200,clientHeight:500,naturalWidth:1024,naturalHeight:640,nextElementSibling:{style:{}}}
  const document={body:{classList:classes},images:[image],querySelectorAll:key=>key==='section'?stages:[enlarge],querySelector:key=>buttons[key],fullscreenEnabled:false}
  const script=html.split('<script>')[1].split('</script>')[0]
  const window={}
  runInNewContext(script,{document,location:{protocol:'file:',hash:''},scrollTo(){},window})
  assert.deepEqual(image.nextElementSibling.style,{right:'210px',bottom:'10px'})
  image.clientWidth=640
  window.onresize()
  assert.deepEqual(image.nextElementSibling.style,{right:'10px',bottom:'60px'})
  assert.equal(buttons['#shelf'].hidden,true)
  assert.equal(buttons['#prev'].disabled,true)
  assert.equal(buttons.small.textContent,'1 / 2')
  assert.equal(html.match(/class="enlarge"/g).length,1)
  enlarge.onclick()
  assert.equal(classes.large,true)
  document.onkeydown({key:'Escape'})
  assert.equal(classes.large,false)
  enlarge.onclick()
  document.onkeydown({key:'ArrowRight'})
  assert.equal(buttons['#zoom'].hidden,true)
  assert.equal(classes.large,false)
  assert.equal(buttons.small.textContent,'2 / 2')
  assert.equal(stages[0].classList.open,false)
  assert.equal(stages[1].classList.open,true)
  assert.equal(buttons['#next'].title,'从头读')
  document.onkeydown({key:'ArrowLeft'})
  assert.equal(buttons.small.textContent,'1 / 2')
  assert.equal(document.images[0].onclick,undefined)
  buttons['#next'].click()
  buttons['#next'].click()
  assert.equal(buttons.small.textContent,'1 / 2')
  const localStorage={getItem:key=>key==='reading:/book'?'2':null,setItem(key,value){this[key]=value}}
  runInNewContext(script,{document,location:{protocol:'http:',pathname:'/book',hash:''},scrollTo(){},window,localStorage})
  assert.equal(buttons.small.textContent,'2 / 2')
  const swipe=(x,y)=>{
    document.ontouchstart({touches:[{clientX:100,clientY:100}]})
    document.ontouchend({touches:[],changedTouches:[{clientX:x,clientY:y}]})
  }
  swipe(200,106)
  assert.equal(localStorage['reading:/book'],'1')
  swipe(20,300)
  assert.equal(localStorage['reading:/book'],'1')
  swipe(20,101)
  assert.equal(localStorage['reading:/book'],'2')
})
test('新书预选默认服务，旧书保留各自模型和并发数，地址写法等价',()=>{
  const data={imageProviders:[{id:'a',model:'gpt-image-1'},{id:'b',current:1,model:'gpt-image-2'}],drawLimits:{max:20,default:'auto'}}
  assert.deepEqual(initialDrawing(data),{provider:'b',model:'gpt-image-2',concurrency:20,automatic:true,size:'1536x1024',quality:'auto'})
  const saved={provider:'a',model:'gpt-image-2',concurrency:7}
  assert.deepEqual(initialDrawing(data,saved,19),saved)
  assert.equal(drawIssue(undefined,saved,20),'请选择服务分组。')
  assert.equal(baseAddress('https://studio.invalid/v1/images/generations/'),baseAddress('https://studio.invalid'))
  assert.equal(baseAddress(''), '')
  assert.equal(baseAddress('https://studio.invalid/?key=test'),'')
})

test('离线阅读无法读取像素时仍全图浮字，换位或手动切换排版不丢正文',()=>{
  const text='他指着树林说：“快看！”\n\n小兔赶紧回过头。'
  const html=renderBook({title:'小兔',layout:'float',pages:[{num:1,text,image:'1.png'}]})
  const classes=()=>({toggle(key,on){this[key]=on},contains(key){return !!this[key]},remove(key){this[key]=false}})
  const overlay={dataset:{},removeAttribute(){}}
  const image={clientWidth:1200,clientHeight:720,naturalWidth:1024,naturalHeight:640,
    parentElement:{style:{setProperty(key,value){this[key]=value}}},nextElementSibling:{style:{}}}
  const stage={classList:classes(),querySelector:s=>({'img':image,'.full':{textContent:text},'.reader-float':overlay})[s]}
  const mode={value:'float'},placement={value:'top'},relocate={},zoom={}
  const document={body:{classList:classes()},images:[image],querySelectorAll:s=>s==='section'?[stage]:[],
    createElement:()=>({getContext:()=>null}),querySelector:s=>s==='#mode'?mode:s==='#placement'?placement:s==='#relocate'?relocate:s==='#zoom'?zoom:{}}
  runInNewContext(html.split('<script>')[1].split('</script>')[0],{document,location:{protocol:'file:',hash:''},scrollTo(){},window:{}})
  assert.equal(stage.classList.floated,true)
  assert.equal(overlay.hidden,false)
  assert.equal(overlay.textContent,text.replace('\n\n','\n'))
  assert.equal(overlay.dataset.edge,'top')
  assert.equal(overlay.onclick,undefined)
  overlay.scrollHeight=190
  image.clientWidth=375
  mode.onchange()
  assert.equal(overlay.dataset.margin,'true')
  image.clientWidth=1200
  mode.onchange()
  assert.equal(overlay.dataset.margin,'false')
  overlay.parentElement=image.parentElement
  overlay.clientHeight=130
  mode.onchange()
  assert.equal(overlay.dataset.fit,'caption')
  assert.equal(overlay.dataset.scroll,'true')
  zoom.onclick()
  assert.equal(overlay.hidden,true)
  zoom.onclick()
  assert.equal(overlay.hidden,false)
  assert.equal(overlay.textContent,text.replace('\n\n','\n'))
  overlay.scrollHeight=120
  relocate.value='bottom'
  relocate.onchange()
  assert.equal(overlay.dataset.edge,'bottom')
  assert.equal(overlay.dataset.fit,undefined)
  assert.equal(overlay.dataset.scroll,undefined)
  relocate.value=''
  relocate.onchange()
  placement.value='auto'
  placement.onchange()
  assert.equal(overlay.dataset.edge,'top')
  mode.value='below'
  mode.onchange()
  assert.equal(overlay.hidden,true)
  assert.equal(stage.classList.floated,false)
  assert.equal(stage.querySelector('.full').textContent,text)
  mode.value='only'
  mode.onchange()
  assert.equal(stage.classList.only,true)
  mode.value='float'
  mode.onchange()
  assert.equal(stage.classList.floated,true)
  image.naturalWidth=1152
  image.naturalHeight=2048
  mode.onchange()
  assert.equal(image.parentElement.style['--image-width'],'405px')
  assert.equal(image.parentElement.style['--image-height'],'720px')
  image.naturalWidth=0
  image.onerror()
  assert.equal(stage.classList.floated,false)
})
