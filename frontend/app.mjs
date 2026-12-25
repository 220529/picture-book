import {api} from './api.mjs'

const $=id=>document.getElementById(id)
const view=$('view')
const icons={
  shelf:'M3 4h5v16H3z M9 4h4v16H9z M14 6l4-1 4 14-4 1z M4 8h3',
  new:'M5 3h10l4 4v14H5z M14 3v6h5 M9 14h6 M12 11v6',
  settings:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10 M7 4h4v4H7z M13 10h4v4h-4z M7 16h4v4H7z',
  collapse:'M3 4h18v16H3z M9 4v16 M16 9l-3 3 3 3',
  expand:'M3 4h18v16H3z M9 4v16 M14 9l3 3-3 3',
  plus:'M5 12h14 M12 5v14',
  arrow:'M4 12h15 M13 6l6 6-6 6',
  book:'M2 5Q7 3 12 6Q17 3 22 5V20Q17 18 12 21Q7 18 2 20Z M12 6v15'
}
const icon=id=>'<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[id]+'"/></svg>'
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const menus={shelf:'我的书架',new:'制作绘本',settings:'生图设置'}
$('nav').innerHTML=Object.entries(menus).map(([id,label])=>`<a href="#${id}" title="${label}" aria-label="${label}">${icon(id)}<span>${label}</span></a>`).join('')
function fold(mini){
  document.body.classList.toggle('compact',mini)
  const label=mini?'展开侧栏':'收起侧栏'
  $('fold').innerHTML=icon(mini?'expand':'collapse')+'<span>'+label+'</span>'
  $('fold').title=label
  $('fold').setAttribute('aria-label',label)
  $('fold').setAttribute('aria-expanded',String(!mini))
}
fold(localStorage.getItem('fold')==='1')
$('fold').onclick=()=>{
  const mini=!document.body.classList.contains('compact')
  localStorage.setItem('fold',mini?'1':'0')
  fold(mini)
}
let shown, poll, revision=0
let draft={title:'',story:'',cast:'',length:55,style:0}
function notify(s) {
  $('notice').textContent=s
  $('notice').hidden=false
  clearTimeout(shown)
  shown=setTimeout(()=>$('notice').hidden=true,4500)
}
function action(btn,fn){
  btn.onclick=async e=>{
    e.preventDefault()
    if(btn.disabled)return
    btn.disabled=true
    try{await fn()}catch(err){notify(err.message)}
    finally {btn.disabled=false}
  }
}
const choices=rows=>rows.map(r=>`<option value="${r.id}">${esc(r.name)} · ${esc(r.model)}</option>`).join('')
const selectProvider=providers=>providers.length ? `<label>生图服务<select id="provider">${choices(providers)}</select></label>`:
  '<p class="tip">还没有生图服务。可以先保存分镜，或去 <a href="#settings">生图设置</a> 添加中转。</p>'
const imageURL=(id,name)=>'/books/'+id+'/'+name
const size=bytes=>(bytes/1e6).toFixed(2)+' MB'
function progressText(p){
  const seconds=Math.max(0,Math.floor((Date.now()-p.started)/1000))
  return (p.num?'第 '+p.num+' 页 · ':'')+(p.bytes?'下载中 '+size(p.bytes):'等待图片')+' · '+seconds+' 秒'
}
function shelf({shelf,progress}){
  view.innerHTML=`<section class="banner">
    <div><h1>今天，读个故事吧</h1>
    <p>把你写下的故事，变成一本可以一起翻读的绘本。</p>
    <a class="primary" href="#new">${icon('plus')}制作新绘本</a></div>
  </section>
  <div class="line section"><h2>我的绘本 <small>${shelf.length} 本</small></h2></div>
  <section class="grid">${shelf.map(b=>`<article class="card">
    <a class="cover" href="#book/${b.id}">${b.cover?`<img src="${imageURL(b.id,b.cover)}" alt="${esc(b.title)}">`:icon('book')}</a>
    <div class="meta"><h3><a href="#book/${b.id}">${esc(b.title)}</a></h3>
    <p>${new Date(b.created).toLocaleDateString('zh-CN')} · ${b.total} 页</p>
    <div class="line"><span class="badge">${progress?.id===b.id?'正在绘制':b.ready===b.total?'已完成':b.ready?'已画 '+b.ready+' 页':'分镜草稿'}</span>
    ${b.ready===b.total?`<a class="link" href="/books/${b.id}/index.html">开始阅读 ${icon('arrow')}</a>`:`<a class="link" href="#book/${b.id}">查看分镜 ${icon('arrow')}</a>`}</div></div></article>`).join('')}
    <a class="addcard" href="#new">${icon('plus')}新建绘本</a>
  </section>`
}
function make({providers}){
  view.innerHTML=`<div class="heading"><h1>制作绘本</h1><p>保留原文。空一行可以指定换页，双引号内的对话会尽量放在一起。</p></div>
  <div class="columns"><section class="panel">
  <div class="line"><h2>故事原文</h2><button class="link" id="demo">填入小故事</button></div>
  <label>书名<input id="title" maxlength="60" placeholder="留空时取故事开头" value="${esc(draft.title)}"></label>
  <label>正文<textarea id="story" maxlength="6000" placeholder="从前，在山脚下有一座小屋……">${esc(draft.story)}</textarea></label>
  <div class="line"><span id="count"></span><button id="plan" class="light">预览分页</button></div>
  </section><section class="panel"><h2>画面与阅读</h2>
  <label>插画风格<select id="style"><option value="0">水彩与彩铅</option><option value="1">彩色剪纸</option><option value="2">油画棒与蜡笔</option></select></label>
  <label>每页字数<select id="length"><option value="35">短句 · 约 35 字</option><option value="55">亲子共读 · 约 55 字</option><option value="85">长篇 · 约 85 字</option></select></label>
  <label>角色和场景设定（可选）<textarea id="cast" maxlength="500" placeholder="例如，小兔穿蓝色背带裤，戴黄色草帽。">${esc(draft.cast)}</textarea></label>
  ${selectProvider(providers)}
  <div class="actions"><button class="light" id="save">存为草稿</button><button class="primary" id="draw" ${providers.length?'':'disabled'}>生成绘本</button></div>
  <p class="tip">按页请求插画，可能产生费用。只发送各页原文、少量前情和造型设定。</p>
  </section></div><div id="preview"></div>`
  $('style').value=draft.style
  $('length').value=draft.length
  const update=()=>{
    draft={title:$('title').value,story:$('story').value,cast:$('cast').value,style:+$('style').value,length:+$('length').value}
    $('count').textContent=draft.story.length+' / 6000 字符'
    $('preview').replaceChildren()
  }
  for(const key of Object.keys(draft))$(key).oninput=update
  update()
  $('demo').onclick=()=>{
    if(draft.story && !confirm('替换当前未保存的故事？'))return
    $('title').value='小兔的月亮'
    $('story').value='天快黑了，一只小兔提着空篮子，沿着山路回家。它发现月亮也在跟着自己走。\n\n小兔停下来，仰头问：“你也要去我家吃晚饭吗？”月亮弯弯的，像在笑。'
    $('cast').value='圆脸白兔，天蓝色背带裤，手提藤条编的小篮子。山路旁有一棵大橡树。'
    update()
  }
  async function preview(){
    const b=await api('plan',draft)
    $('preview').innerHTML=`<h2 class="section">分页预览 · ${b.pages.length} 页</h2>`+b.pages.map(p=>`<p class="excerpt"><strong>第 ${p.num} 页</strong>${esc(p.text)}</p>`).join('')
    return b.pages.length
  }
  action($('plan'),async()=>{await preview();$('preview').scrollIntoView({behavior:'smooth'})})
  for (const name of ['draw','save'])action($(name),async()=>{
    const draw=name==='draw'
    const savedDraft=JSON.stringify(draft)
    const count=await preview()
    if (savedDraft!==JSON.stringify(draft))throw Error('原文有更新，请重新预览。')
    if(draw&&!confirm('将向 '+$('provider').selectedOptions[0].text+' 发送故事分镜，逐页生成 '+count+' 张插图，可能按张计费。继续吗？'))return
    const {id}=await api('create',{...draft,provider:$('provider')?.value,count,draw})
    draft={title:'',story:'',cast:'',length:55,style:0}
    location.hash='book/'+id
  })
}
async function detail({providers},id,token){
  const {book,progress}=await api('book/'+id)
  if(token!==revision)return
  const active=progress?.id===id
  const ready=book.pages.filter(p=>p.image).length
  const left=book.pages.length-ready
  const selected=$('provider')?.value
  const disabled=progress||!providers.length?'disabled':''
  view.innerHTML=`<div class="line heading"><div><h1>${esc(book.title)}</h1><p>插图 ${ready} / ${book.pages.length} 页 · ${esc(book.style.split('，')[0])}</p></div>
    <a class="primary" href="/books/${id}/index.html">${icon('book')}${left?'预览绘本':'开始阅读'}</a></div>
    <div class="panel tools">${selectProvider(providers)}
    ${active?`<span>${progressText(progress)}</span><button class="light" id="stop">停止等待</button>`:left?`<button class="primary" id="continue" ${disabled}>绘制剩余 ${left} 页</button>`:''}
    </div>
    <div class="pages">${book.pages.map(p=>`<article class="panel sheet">
    <div class="cover">${p.image?`<img src="${imageURL(id,p.image)}" alt="第 ${p.num} 页插画">`:active&&progress.num===p.num?'正在画…':'待配图'}</div>
    <div><div class="line"><strong>第 ${p.num} 页</strong><button class="link" data-page="${p.num}" ${disabled}>${p.image?'重画本页':'画这一页'}</button></div>
    <p class="excerpt">${esc(p.text.trim())}</p>
    ${p.error?`<p class="error">${esc(p.error)} 请先检查中转用量，再决定是否重试。</p>`:''}
    <details><summary>插画提示词</summary><p>${esc(p.prompt)}</p></details></div></article>`).join('')}</div>
    <p class="tip">离线绘本保存在 data/books/${id}/index.html，复制整本文件夹即可带走图片。</p>`
  if(selected&&$('provider')&&providers.some(p=>p.id===selected))$('provider').value=selected
  if($('stop'))action($('stop'),async()=>{await api('stop',{id});route()})
  for(const btn of document.querySelectorAll('[data-page],#continue'))action(btn,async()=>{
    const page=Number(btn.dataset.page)||undefined
    if(!confirm('将使用 '+$('provider').selectedOptions[0].text+' 绘制'+(page?'第 '+page+' 页':'剩余 '+left+' 页')+'，可能产生费用。继续吗？'))return
    await api('draw',{id,page,provider:$('provider').value})
    route()
  })
  if(progress)poll=setTimeout(()=>route(true),3000)
}
const preset=['gpt-image-1','gpt-image-1.5','gpt-image-2','gpt-image-2.5-flare','gpt-image-2.5-sunburst','gpt-image-2.6-flare','gpt-image-2.6-sunburst']
function setup({providers}){
  let editing,remote=[]
  view.innerHTML=`<div class="heading"><h1>生图设置</h1><p>保存多组中转服务，在制作绘本时随时切换。</p></div>
    <div class="columns settings"><section class="panel">
    <div class="line"><h2>中转服务</h2><button class="link" id="add">＋ 新增一组</button></div>
    <label>已保存的配置<select id="group">${providers.map(p=>`<option value="${p.id}">${esc(p.name)}${p.current?' · 默认':''}</option>`).join('')}<option value="">新配置</option></select></label>
    <label>名称<input id="name" maxlength="36" placeholder="例如，绘本专用"></label>
    <label>中转地址<input id="base" type="url" autocomplete="off" placeholder="https://example.com/v1"></label>
    <label>API Key<input id="key" type="password" autocomplete="off"></label>
    <div class="line"><label for="model">生图模型</label><button class="link" id="models">获取模型</button></div>
    <select id="model"></select><input id="alias" hidden placeholder="手填模型 ID" aria-label="自定义模型">
    <p id="hint" class="tip"></p>
    <div class="actions"><button id="remove" class="link danger">移除</button><button id="keep" class="primary">保存并设为默认</button></div>
    </section><section class="panel"><div class="line"><h2>试画一张</h2><button class="light" id="test">测试生图</button></div>
    <p class="tip">仅向所选中转发送固定的小羊提示词，可能产生费用。模型在列表中出现时仍需试画确认。</p>
    <div id="preview" class="placeholder">试画结果会出现在这里</div>
    <p id="result" role="status"></p><p class="tip">Key 存入本机 macOS 钥匙串。更换中转地址时请重新填写。只使用你信任的服务。</p>
    </section></div>`
  const clear=()=>{$('result').textContent='';$('preview').textContent='试画结果会出现在这里'}
  function modelChoices(model){
    const list=Array.from(new Set([...remote,...preset,model])).filter(Boolean)
    $('model').innerHTML=list.map(m=>`<option value="${esc(m)}">${esc(m)}${remote.length?(remote.includes(m)?' · 中转':' · 预设'):''}</option>`).join('')+'<option value="">手填模型 ID…</option>'
    $('model').value=model
    $('alias').hidden=!!model
    $('hint').textContent=remote.length?'中转列出 '+remote.length+' 个图片候选。':'可选择 7 个内置候选，也可以手填。'
  }
  function reset(id){
    editing=providers.find(p=>p.id===id)
    $('group').value=editing?.id||''
    $('name').value=editing?.name||''
    $('base').value=editing?.base||''
    $('key').value=$('alias').value=''
    $('key').placeholder=editing?'已保存，留空则沿用':'填写中转 Key'
    $('remove').hidden=!editing
    remote=[]
    modelChoices(editing?.model||'gpt-image-2')
    clear()
  }
  reset(providers[0]?.id)
  $('add').onclick=()=>reset()
  $('group').onchange=()=>reset($('group').value)
  $('model').onchange=()=>{$('alias').hidden=!!$('model').value;clear()}
  $('alias').oninput=clear
  $('base').oninput=()=>{
    $('key').value=''
    $('key').placeholder='地址已更改，请填写 Key'
    $('key').oninput()
  }
  $('key').oninput=()=>{remote=[];modelChoices($('model').value);clear()}
  const config=()=>({id:editing?.id,name:$('name').value.trim(),base:$('base').value.trim(),key:$('key').value.trim(),model:$('model').value||$('alias').value.trim()})
  action($('keep'),async()=>{
    await api('configure',config())
    notify('已保存为默认中转，Key 保存在本机钥匙串。')
    route()
  })
  action($('remove'),async()=>{
    if(confirm('移除这组中转及对应的钥匙串记录？已生成的绘本会保留。')){
      await api('remove',{id:editing.id});route()
    }
  })
  action($('models'),async()=>{
    const input={...config(),model:'gpt-image-2'}
    const node=$('model')
    try {
      const result=await api('models',input)
      if(node!==$('model')||input.base!==config().base||input.key!==config().key||input.id!==config().id)return
      remote=result.models
      modelChoices(node.value)
      if(!remote.length)$('hint').textContent='没有识别出图片模型，可用预设或手填。'
    }catch(e){
      if(node!==$('model'))return
      remote=[]
      modelChoices(node.value)
      $('hint').textContent=e.message+' 可用内置候选或手填。'
    }
  })
  action($('test'),async()=>{
    const input=config()
    const url=URL.parse(input.base)
    if(url?.protocol!=='https:'||url.username||url.password||url.search||url.hash||!input.model)throw Error('请填写 HTTPS 中转地址并选择模型。')
    if(!confirm('使用 '+url.host+' 的 '+input.model+' 测试一张，可能产生费用。继续吗？'))return
    const panel=$('preview'),info=$('result')
    const fields=view.querySelectorAll('input,select,button')
    fields.forEach(f=>f.disabled=true)
    clear()
    info.textContent='等待中转返回图片…'
    const timer=setInterval(async()=>{
      const {progress}=await api('progress').catch(()=>({}))
      if(progress?.id==='test'&&info.isConnected)info.textContent=progressText(progress)
    },2000)
    try {
      const result=await api('test',input)
      const image=new Image()
      image.src=result.src
      image.alt='小羊试画'
      await image.decode()
      panel.replaceChildren(image)
      info.textContent='试画成功 · '+image.naturalWidth+' × '+image.naturalHeight+' · 首字节 '+result.first+' 秒 · 共 '+result.total+' 秒 · '+size(result.bytes)
    }catch(e){info.textContent=e.message+' 未自动重试，请核对用量。'}
    finally {clearInterval(timer);fields.forEach(f=>f.disabled=false)}
  })
}
async function route(preserve=false) {
  const token=++revision
  clearTimeout(poll)
  const [name='shelf',id]=location.hash.slice(1).split('/')
  const section=name==='book'?'shelf':Object.hasOwn(menus,name)?name:'shelf'
  $('location').textContent=name==='book'?'我的书架  /  绘本详情':menus[section]
  for (const a of $('nav').children)a.classList.toggle('selected',a.hash==='#'+section)
  if(!preserve)scrollTo(0,0)
  try {
    const data=await api('home')
    if(token!==revision)return
    if(name==='book'&&/^[a-f0-9-]{36}$/.test(id))return await detail(data,id,token)
    if(section==='new')make(data)
    else if(section==='settings')setup(data)
    else {shelf(data);if(data.progress)poll=setTimeout(()=>route(true),4000)}
  } catch(error){notify(error.message);if(!preserve)view.textContent='暂时无法打开，请检查本机服务。'}
}
window.addEventListener('hashchange',()=>route())
route()
