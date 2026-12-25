import { Notice } from './errors.ts'

export const styles = [
  '可爱卡通，圆圆的脸，大大的眼睛，表情一看就懂。用圆润线条和明快色块，背景简单',
  '温柔水彩，颜色轻轻晕开，像阳光照进故事里。用透明水彩、细腻纸纹和温暖柔光',
  '儿童蜡笔画，像小朋友用彩色蜡笔画出来的。用粗线条、大色块，保留自然的手绘笔触',
  '毛绒玩具，像抱在怀里的小玩偶，毛茸茸、软乎乎的。用柔软的布料纹理和细小的刺绣表情',
  '立体动画，像动画片里的小伙伴，圆滚滚、活灵活现。用立体的造型、明亮的色彩和柔和的光影'
]
export const samples = [
  ['小羊和蝴蝶','清晨，一只戴金铃铛的奶白色小羊在山坡上闻野花。一只蓝蝴蝶轻轻落在它的鼻尖上。'],
  ['一起搭积木','幼儿园的地毯上，两个小朋友一起搭小桥，一个扶着桥墩，另一个小心地放上红色积木。'],
  ['小熊的雨伞','小熊撑着一把大黄伞，弯下腰邀请一只淋雨的小鸭子一起躲雨。水洼里映出它们的笑脸。'],
  ['海底捉迷藏','浅蓝色的海底，小海龟探头寻找朋友，一条橙色的小丑鱼从珊瑚后面露出尾巴。'],
  ['月亮晚安','一只穿着星星睡衣的小兔子趴在窗台上，向弯弯的月亮挥手。床边小夜灯亮着暖光。']
]
export const audiences=['跟随故事','低幼亲子 · 0–3 岁','学龄前 · 4–6 岁','小学低年级 · 7–9 岁','少年读者 · 10 岁以上','全龄读者']
const guides=[
  '根据题材和叙事语气选择表达方式，不预设读者年龄。',
  '为 0–3 岁亲子共读设计，聚焦一个动作，轮廓清楚，背景简洁。',
  '为 4–6 岁读者设计，通过表情和肢体动作传达情绪，画面易懂。',
  '为 7–9 岁读者设计，让环境中的细节帮助读者发现因果关系。',
  '为 10 岁以上读者设计，重视人物动机、空间关系和场景氛围。',
  '面向全龄读者，通过细节和留白表达情绪，避免刻意低幼化。'
]
export function readerGuide(audience=0){
  if(!Number.isInteger(audience)||!guides[audience])throw new Notice('请选择目标读者。')
  return guides[audience]
}
export function illustration(input){
  const {style=0,audience=0,prefix=''}=input
  if(!Number.isInteger(style)||!styles[style])throw new Notice('请选择插画风格。')
  if(typeof prefix!=='string'||prefix.length>300)throw new Notice('自定义插画开头最多 300 字。')
  return {style:styles[style],guide:readerGuide(audience),prefix:prefix.trim()}
}
function composition(text,index){
  if(/[“「『]|问道|回答/.test(text))return '用视线和神态表现本页对话，留出角色互动的空间。'
  if(/飞奔|追赶|跳|奔跑|冲向|跑过|飞过/.test(text))return '捕捉动作最鲜明的一刻，沿运动方向留出空间。'
  if(/眼泪|害怕|难过|微笑|脸红|悄悄/.test(text))return '用近景捕捉神情和细小动作，让情绪成为画面重点。'
  return index?'从当前情节选一个有表现力的瞬间，突出主体和环境的关系。':'用一个完整场景交代故事开端，突出最先出现的主体。'
}
export function imagePrompt({style,guide,prefix},scene){
  return [prefix,scene,guide,'横版无字绘本插画。'+style+'。不加文字、水印、分格或边框。'].filter(Boolean).join('\n')
}
export function testPrompt({prompt=samples[0][1],style=0,reference,audience,prefix}){
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>1500)throw new Notice('请填写 1 到 1500 个字符的试画内容。')
  return imagePrompt(illustration({style,audience,prefix}),'')+(reference?'参考上传图片中主体的外观。':'')+prompt.trim()
}

// 在闭合的句子间分组，切出的每段仍是输入原文的连续子串。
export function split(text, target = 55) {
  const sentences = []
  let start=0, depth=0
  const end = i => { if (i > start) sentences.push(text.slice(start,i)); start=i }
  for (let i=0; i<text.length; i++) {
    const c=text[i]
    if ('“‘「『'.includes(c)) depth++
    if ('”’」』'.includes(c)) depth=Math.max(depth-1,0)
    if (depth) continue
    const stop=/[。！？!?…]/.test(c) || (c==='.' && /\s/.test(text[i+1]||' ')) ||
      ('”’」』'.includes(c) && /[。！？!?…]/.test(text[i-1]))
    if (stop && !/[。！？!?…]/.test(text[i+1])) {
      while (/\s/.test(text[i+1]||'X')) i++
      end(i+1)
    } else if (c==='\n') {
      while (i+1<text.length && /\s/.test(text[i+1])) i++
      end(i+1)
    } else if (i-start>=target*1.45 && /[，；,; ]/.test(c)) end(i+1)
  }
  end(text.length)
  const pages=[]
  let chunk=''
  for (const s of sentences) {
    if (chunk.trim() && s.trim() && (chunk.endsWith('\n') && chunk.trim().length>=target*.45 || /\n\s*\n/.test(chunk) ||
        chunk.length+s.length>target*1.25 && chunk.length>=target*.42)) {
      pages.push(chunk)
      chunk=''
    }
    chunk+=s
  }
  if (chunk.trim() || !pages.length) pages.push(chunk)
  else pages[pages.length-1]+=chunk
  return pages
}

// 只摘取原文里的短描述，避免把对白和后续情节当成固定设定。
function visualClues(text){
  const clues=new Set()
  for(const part of text.replace(/“[^”]*”|「[^」]*」/g,'').split(/[，。！？；：\n]/)){
    const s=part.trim()
    if(!s||s.length>40||/[“”「」]|换上|脱下|摘下|不再/.test(s))continue
    if(/穿着|戴着|头戴|身穿|背着|毛色|长着|有一双|(?:红|黄|蓝|绿|白|黑|紫|棕|粉)色.{0,8}(?:衣|裙|裤|帽|鞋|毛|屋|房子|门|屋顶)/.test(s))clues.add(s)
    if(clues.size===4)break
  }
  return [...clues].join('。')
}
export function plan(input) {
  const source=String(input.story??'').replace(/\r\n?/g,'\n').trim()
  if (!source || source.length>6000) throw new Notice('请填写 1 到 6000 个字符的故事。')
  const title=String(input.title||'').trim().slice(0,60) || source.split(/[。\n，！？]/)[0].slice(0,16) || '我的绘本'
  const manual=String(input.cast||'').trim().slice(0,500)
  const cast=manual||visualClues(source)
  const art=illustration(input)
  const {style}=art
  const target=[35,55,85].includes(input.length)?input.length:Math.max(55,Math.ceil(source.length/40))
  const segments=split(source,target)
  if (segments.length>48) throw new Notice('超过 48 页，请减少空行或分成上下两册。')
  let earlier=''
  const pages=segments.map((text,i)=>{
    const clues=manual||visualClues(earlier)
    earlier+=text
    const prompt=[
      imagePrompt(art,art.prefix?'':composition(text,i)),
      '只画本页真实发生的事，不画对白中的猜想或尚未出现的情节。画面温和，不表现流血和伤口。',
      clues && '外观参考（只画本页出现的角色和场景，以本页描述为准）\n'+clues,
      i>0 && '前情仅用于理解上下文，勿与本页拼图\n'+segments[i-1].trim().slice(-100),
      '本页故事原文\n'+text.trim()
    ].filter(Boolean).join('\n')
    return {num:i+1,text,prompt}
  })
  return {source,title,style,cast,pages}
}

const esc = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export function renderBook(book) {
  const enlargeButton='<button class="enlarge" title="看大图" aria-label="放大查看本页插画"><svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6"/></svg></button>'
  const body=book.pages.map(({num,text,image}) =>
    '<section id="p'+num+'">'+(image?'<figure><img alt="第 '+num+' 页插画" src="'+esc(image)+'">'+enlargeButton+'</figure>':'<aside>第 '+num+' 页 · 等待插画</aside>')+
    '<p>'+esc(text.trim()).replace(/“[^”]+”/g,s=>'<b>'+s+'</b>')+'</p></section>').join('\n')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' file:">
<title>${esc(book.title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#fffdf6;color:#303d36;font:600 20px/1.55 'Songti SC',serif}
main{display:grid;grid-template-rows:auto minmax(0,1fr) auto;height:100dvh;text-align:center}
header,footer{display:flex;align-items:center;justify-content:center;position:relative;gap:16px;padding:6px 2vw}
header{height:54px;font-size:clamp(18px,2.4vw,25px);letter-spacing:.04em}
header span{max-width:calc(100% - 360px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
header a{position:absolute;left:2vw;font:16px system-ui;color:#365f50;text-decoration:none}
nav{position:absolute;right:2vw;display:flex;gap:6px}
button{background:#285c4b;border:0;border-radius:25px;color:white;cursor:pointer;padding:10px 19px;font:500 16px system-ui}
nav button{background:#e9efe6;color:#245343;font-size:14px;padding:10px 14px}
button:disabled{opacity:.35;cursor:default}
section{display:none}section.open{display:grid;grid-template-rows:minmax(min(36dvh,55vw),1fr) auto;align-content:safe center;min-width:0;overflow:auto}
figure,aside{position:relative;margin:0;align-self:stretch}
.enlarge{position:absolute;right:10px;bottom:10px;width:44px;height:44px;display:grid;place-items:center;padding:0;background:#17362cd9}
@media(hover:hover) and (pointer:fine){
  .enlarge{opacity:0;pointer-events:none;transition:opacity .15s}
  figure:hover .enlarge,.enlarge:focus-visible{opacity:1;pointer-events:auto}
}
img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;object-position:center;cursor:pointer}
aside{display:grid;place-items:center;background:#f1eddf;color:#7d8071}
p{font-size:clamp(21px,2.25vw,32px);letter-spacing:.025em;margin:12px auto 6px;width:min(94vw,42em);white-space:pre-line;text-align:center;text-wrap:balance;overflow-wrap:anywhere}
b{color:#b04c29}small{font:16px system-ui;min-width:4em}
@media(orientation:portrait){section.open{grid-template-rows:62.5vw auto}}
@media(max-width:640px){header span{display:none}button{padding:10px 14px}footer{gap:10px}p{margin:18px auto}}
@media(orientation:landscape) and (max-height:560px){
  section.open{grid-template-columns:56% 44%;grid-template-rows:100%;align-items:center}
  p{width:90%;font-size:19px;margin:0 auto;max-height:100%;overflow:auto}
}
.large footer,.large p,.large .enlarge,body:not(.large) #zoom{display:none}
.large header{display:flex;position:fixed;inset:0 0 auto;z-index:1;pointer-events:none}
.large header a,.large header span{display:none}.large nav{pointer-events:auto}
.large main{display:block;background:#101713}
.large section.open{display:block}.large figure{height:100dvh}
</style><main><header><a id="shelf" hidden href="/#shelf">‹ 书架</a><span>${esc(book.title)}</span><nav><button id="zoom">看大图</button><button id="full">全屏</button></nav></header>${body}
<footer><button id="prev">上一页</button><small></small><button id="next">下一页</button></footer></main>
<script>
const pages=[...document.querySelectorAll('section')],prev=document.querySelector('#prev'),next=document.querySelector('#next'),full=document.querySelector('#full')
const zoom=document.querySelector('#zoom')
function enlarge(on){
 document.body.classList.toggle('large',on)
 zoom.textContent=on?'返回图文':'看大图'
 if(!on)placeButton()
 scrollTo(0,0)
}
zoom.onclick=()=>enlarge(!document.body.classList.contains('large'))
for(const button of document.querySelectorAll('.enlarge'))button.onclick=()=>enlarge(true)
document.querySelector('#shelf').hidden=location.protocol==='file:'
const bookmark='reading:'+location.pathname
let i=Number(location.hash.slice(2))-1
if(!location.hash)try{i=Number(localStorage.getItem(bookmark))-1}catch{}
function go(n){
 i=Number.isInteger(n)&&n>=0&&n<pages.length?n:0
 pages.forEach((s,j)=>s.classList.toggle('open',i===j))
 zoom.hidden=!pages[i].querySelector('img')
 if(zoom.hidden)enlarge(false)
 document.querySelector('small').textContent=(i+1)+' / '+pages.length
 prev.disabled=i===0
 next.textContent=i===pages.length-1?'从头读':'下一页'
 try{localStorage.setItem(bookmark,String(i+1))}catch{}
 placeButton()
 scrollTo(0,0)
}
prev.onclick=()=>go(Math.max(0,i-1));next.onclick=()=>go(i+1)
let touch
document.ontouchstart=e=>{
 touch=e.touches.length===1?e.touches[0]:null
}
document.ontouchend=e=>{
 if(!touch||e.touches.length||!e.changedTouches.length)return
 const dx=e.changedTouches[0].clientX-touch.clientX,dy=e.changedTouches[0].clientY-touch.clientY
 touch=null
 if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*2)(dx<0?next:prev).click()
}
// object-fit 会留下空白，让按钮跟着实际画面的右下角移动。
function placeButton(){
 const img=pages[i].querySelector('img')
 if(!img)return
 const w=img.clientWidth,h=img.clientHeight
 if(!w||!h||!img.naturalWidth||!img.naturalHeight)return
 const scale=Math.min(w/img.naturalWidth,h/img.naturalHeight)
 const button=img.nextElementSibling
 button.style.right=10+(w-img.naturalWidth*scale)/2+'px'
 button.style.bottom=10+(h-img.naturalHeight*scale)/2+'px'
}
window.onresize=placeButton
for(const img of document.images){
 img.onclick=next.onclick
 img.onload=placeButton
}
document.onkeydown=e=>{
 if(e.key==='ArrowRight')next.click()
 if(e.key==='ArrowLeft')prev.click()
 if(e.key==='Escape')enlarge(false)
}
full.hidden=!document.fullscreenEnabled
full.onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
document.onfullscreenchange=()=>full.textContent=document.fullscreenElement?'退出全屏':'全屏'
go(i)
</script></html>`
}
