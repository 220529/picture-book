import {readFileSync} from 'node:fs'
import {positionsFor,savePositions,validPositions} from '../shared/placement.ts'
import {typefaces,faceOptions,readerSizes,standardText,readerTextKey,readTypography,saveTypography} from '../shared/typography.ts'
import {fitReadingText,wrapText,textSpots} from '../shared/floatText.ts'

const readerOverlay=readFileSync(new URL('../shared/readerOverlay.css',import.meta.url),'utf8')

const esc = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export function renderBook(book,editions=[],storyId='') {
  // 从本机阅读器只切换到已画完的版本。单独导出的 HTML 不依赖其他目录。
  const choices=editions.filter(row=>row.id===book.id||row.total===row.ready)
  const picker=choices.length>1?'<select id="edition" data-story="'+esc(storyId)+'" aria-label="切换画风">'+choices.map((row,index)=>{
    const style=row.style.split('，')[0]
    const label=choices.some(other=>other.id!==row.id&&other.style===row.style)?style+' · '+(index+1):style
    return '<option value="'+esc(row.id)+'"'+(row.id===book.id?' selected':'')+'>'+esc(label)+'</option>'
  }).join('')+'</select>':''
  const enlargeButton='<button class="enlarge" title="看大图" aria-label="放大查看本页插画"><svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6"/></svg></button>'
  const mode='<select id="mode" aria-label="阅读排版">'+
    (['float','below'].includes(book.layout)?'':'<option value="book">随书排版</option>')+
    '<option value="float">全图浮字</option><option value="below"'+(book.layout==='below'?' selected':'')+'>图上文下</option>'+
    '<option value="only">只看插图</option></select>'
  const fonts='<select id="face" aria-label="阅读字体">'+faceOptions.map(o=>'<option value="'+o.value+'">'+o.label+'</option>').join('')+'</select>'+
    '<select id="scale" aria-label="阅读字号">'+readerSizes.map(o=>'<option value="'+o.value+'">'+o.label+'</option>').join('')+'</select>'
  const body=book.pages.map(({num,text,image,layout})=>{
    const style=image?layout:'below'
    const quote=style==='bubble'?text.match(/“([^”\n]{1,14})”/):null
    const overlay=style==='space'?text.trim():quote?.[1]
    const caption=style==='space'?'':quote?(text.slice(0,quote.index).replace(/[：:]\s*$/,'。')+text.slice(quote.index+quote[0].length)).trim():text.trim()
    const markup=s=>esc(s).replace(/“[^”]+”/g,s=>'<b>'+s+'</b>')
    const figure=image?'<figure class="reader-art"><img alt="第 '+num+' 页插画" src="'+esc(image)+'">'+enlargeButton+
      (overlay?'<span class="layer" hidden>'+esc(overlay)+'</span>':'')+
      '<span class="reader-float" hidden></span></figure>':'<aside>第 '+num+' 页 · 等待插画</aside>'
    return '<section class="'+(quote?'bubble':'')+'" id="p'+num+'">'+figure+
      '<div class="copy"><p class="full">'+markup(text.trim())+'</p>'+
      (overlay&&caption?'<p class="short">'+markup(caption)+'</p>':'')+'</div></section>'
  }).join('\n')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' file:">
<title>${esc(book.title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#fffdf6;color:#303d36;font:600 20px/1.55 'Songti SC',serif}
main{display:grid;grid-template-rows:auto minmax(0,1fr);height:100dvh;text-align:center}
header{display:flex;align-items:center;justify-content:center;position:relative;gap:16px;padding:6px 2vw;background:#fffdf6}
footer{position:fixed;inset:50% 10px auto;display:flex;justify-content:space-between;pointer-events:none}
footer button{pointer-events:auto;background:#142221aa;width:42px;height:42px;padding:0;font:30px/1 system-ui}
footer button:hover:not(:disabled){background:#236552}
header{height:54px;font-size:clamp(18px,2.4vw,25px);letter-spacing:.04em}
header span{max-width:calc(100% - 360px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
header a{position:absolute;left:2vw;font:16px system-ui;color:#365f50;text-decoration:none}
nav{position:absolute;right:2vw;display:flex;gap:6px}
button{background:#285c4b;border:0;border-radius:25px;color:white;cursor:pointer;padding:10px 19px;font:500 16px system-ui}
nav select{border:1px solid #d7e4db;border-radius:20px;padding:0 8px;background:#fffdf6;color:#245343;max-width:30vw;font:14px system-ui}
header:has(select) span{max-width:calc(100% - 480px)}
header:has(#edition) span{max-width:calc(100% - 790px)}
#edition{max-width:min(150px,26vw)}
@media(max-width:480px){header{gap:3px}small{font-size:12px}header:has(#edition) small{display:none}nav select{padding:0 3px;font-size:13px}nav{gap:3px}nav button{padding-inline:9px}header a{font-size:14px}}
@media(max-width:720px){header:has(select) span,.large #edition{display:none}header{justify-content:flex-start}header a{position:static}}
nav button{background:#e9efe6;color:#245343;font-size:14px;padding:10px 14px}
button:disabled{opacity:.35;cursor:default}
section{display:none}section.open{animation:turn .24s ease;display:grid;grid-template-rows:minmax(min(36dvh,55vw),1fr) auto;align-content:safe center;min-width:0;overflow:auto}
@keyframes turn{from{opacity:0}to{opacity:1}}
@media(prefers-reduced-motion:reduce){section.open{animation:none}}
figure,aside{position:relative;margin:0;align-self:stretch}
.enlarge{position:absolute;right:10px;bottom:10px;width:44px;height:44px;display:grid;place-items:center;padding:0;background:#17362cd9}
@media(hover:hover) and (pointer:fine){
  .enlarge{opacity:0;pointer-events:none;transition:opacity .15s}
  figure:hover .enlarge,.enlarge:focus-visible{opacity:1;pointer-events:auto}
}
img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;object-position:center}
aside{display:grid;place-items:center;background:#f1eddf;color:#7d8071}
p{font-size:clamp(21px,2.25vw,32px);letter-spacing:.025em;margin:12px auto 6px;width:min(94vw,42em);white-space:pre-line;text-align:center;text-wrap:balance;overflow-wrap:anywhere}
b{color:#b04c29}small{font:16px system-ui;min-width:4em}
.copy{min-width:0;position:relative}
.copy p{max-width:95%;font-size:clamp(${book.audience<2?25:21}px,2.35vw,34px)}
.layer{position:absolute;right:5%;top:7%;width:42%;background:#fffbeeeb;border-radius:16px;color:#402c22;padding:10px 14px;pointer-events:none;overflow-wrap:anywhere;white-space:pre-wrap;text-align:left}
.bubble .layer{border-radius:26px;text-align:center}
.bubble .layer:after{content:"";background:#fffbeeeb;position:absolute;left:9%;bottom:-12px;width:24px;height:12px;clip-path:polygon(15% 0,100% 0,0 100%)}
.large .copy,.large .layer,.short,.placed .full{display:none}
.placed .short{display:block}
figure{overflow:hidden;isolation:isolate}
.immersive figure:before{content:"";position:absolute;inset:-28px;background:var(--art) center/cover;filter:blur(24px);opacity:.55}
.reader-float{position:absolute;background:none;border:0;color:inherit;padding:0;border-radius:0;text-align:left;white-space:pre;cursor:default}
.large #placement,.large #relocate,.large #scale,.large #face{display:none}
.copy p,.layer{font-family:var(--reading-font,"Songti SC",serif)}
.copy p{font-size:calc(clamp(${book.audience<2?25:21}px,2.35vw,34px) * var(--reading-scale,1))}
@media(max-width:1180px){header.reader-bar{height:auto;flex-wrap:wrap;justify-content:flex-start}header.reader-bar span{display:none}header.reader-bar nav{position:static;flex:1;flex-wrap:wrap;justify-content:flex-end}header.reader-bar a{position:static}}
@media(max-width:900px){
 header.reader-bar{height:auto;flex-wrap:wrap;gap:6px}
 header.reader-bar nav{position:static;flex-wrap:wrap;justify-content:flex-end;flex:1}
 header.reader-bar a{position:static}header.reader-bar span{display:none}
 nav select,nav button{min-height:31px;padding:3px 5px;font-size:13px}
}
.floated .full,.only .copy,.large .reader-float,.large #mode,.large .immersive figure:before{display:none}
.enlarge{z-index:1}
@media(orientation:portrait){section.open{grid-template-rows:minmax(44vw,1fr) auto}}
@media(max-width:640px){header span{display:none}button{padding:10px 14px}footer button{width:34px;height:34px}p{margin:18px auto}}
@media(orientation:landscape) and (max-height:560px){
  header{height:42px}nav button{padding-block:7px}
  .copy p{font-size:calc(18px * var(--reading-scale,1))}
  p{width:90%;font-size:19px;margin:0 auto;max-height:100%;overflow:auto}
}
.large footer,.large p,.large .enlarge,body:not(.large) #zoom{display:none}
.large header{display:flex;background:transparent}
.large header a,.large header span,.large small{display:none}.large nav{pointer-events:auto}
.large main{background:#101713}
.large section.open{display:block}.large figure{height:100%}
.reader-tools{min-width:0}
header.reader-bar{justify-content:flex-start;height:auto;gap:8px}
header.reader-bar a,header.reader-bar nav{position:static}
header.reader-bar nav{margin-left:auto;flex-wrap:wrap;justify-content:flex-end}
header.reader-bar span{flex-shrink:1;min-width:0}
${readerOverlay}
</style><main><div class="reader-tools"><header class="reader-bar"><a id="shelf" hidden href="/#shelf">‹ 书架</a><span>${esc(book.title)}</span><small aria-live="polite"></small><nav>${picker}${mode}${fonts}<select id="placement" aria-label="全书浮字位置"><option value="top">全书靠上</option><option value="bottom">全书靠下</option><option value="auto">自动避让</option></select><select id="relocate" aria-label="本页浮字位置"><option value="">本页随全书</option><option value="top">本页靠上</option><option value="bottom">本页靠下</option><option value="auto">本页自动</option></select><button id="zoom">看大图</button><button id="full">全屏</button></nav></header></div>${body}
<footer><button id="prev" aria-label="上一页">‹</button><button id="next" aria-label="下一页">›</button></footer></main>
<script>
${wrapText.toString()}
${textSpots.toString()}
${fitReadingText.toString()}
const typefaces=${JSON.stringify(typefaces)},readerSizes=${JSON.stringify(readerSizes)},standardText=${JSON.stringify(standardText)}
${readerTextKey.toString()}
${readTypography.toString()}
${saveTypography.toString()}
const typography=readTypography()
const face=document.querySelector('#face'),scaleMenu=document.querySelector('#scale')
function applyTypography(){
 document.body.style?.setProperty('--reading-font',typefaces[typography.face].family)
 document.body.style?.setProperty('--reading-scale',String(typography.scale))
}
if(face&&scaleMenu){
 face.value=typography.face
 scaleMenu.value=String(typography.scale)
 face.onchange=scaleMenu.onchange=()=>{
  typography.face=face.value
  typography.scale=Number(scaleMenu.value)
  saveTypography(typography)
  applyTypography()
  placeButton()
 }
 applyTypography()
}
const mode=document.querySelector('#mode')
${validPositions.toString()}
${positionsFor.toString()}
${savePositions.toString()}
const positionId=${JSON.stringify(book.id||'').replaceAll('<','\\u003c')}
const positions=positionsFor(positionId)
const placement=document.querySelector('#placement'),relocate=document.querySelector('#relocate')
if(mode)mode.onchange=placeButton
placement.value=positions.base
placement.onchange=()=>{
 positions.base=placement.value
 savePositions(positionId,positions)
 placeButton()
}
relocate.onchange=()=>{
 if(relocate.value)positions.pages[i+1]=relocate.value
 else delete positions.pages[i+1]
 savePositions(positionId,positions)
 placeButton()
}
const pages=[...document.querySelectorAll('section')],prev=document.querySelector('#prev'),next=document.querySelector('#next'),full=document.querySelector('#full')
const zoom=document.querySelector('#zoom')
function enlarge(on){
 document.body.classList.toggle('large',on)
 zoom.textContent=on?'返回图文':'看大图'
 placeButton()
 scrollTo(0,0)
}
zoom.onclick=()=>enlarge(!document.body.classList.contains('large'))
for(const button of document.querySelectorAll('.enlarge'))button.onclick=()=>enlarge(true)
document.querySelector('#shelf').hidden=location.protocol==='file:'
const edition=document.querySelector('#edition')
if(edition){
 try{localStorage.setItem('reading-edition:'+edition.dataset.story,edition.value)}catch{}
 edition.onchange=()=>location.replace('/books/'+edition.value+'/index.html#p'+(i+1))
}
const bookmark='reading:'+location.pathname
let i=Number(location.hash.slice(2))-1
if(!location.hash)try{i=Number(localStorage.getItem(bookmark))-1}catch{}
function go(n){
 i=Number.isInteger(n)&&n>=0&&n<pages.length?n:0
 pages.forEach((s,j)=>s.classList.toggle('open',i===j))
 zoom.hidden=!pages[i].querySelector('img')
 if(zoom.hidden)enlarge(false)
 document.querySelector('small').textContent=${book.format?.spread?"(2*i+1)+'–'+(2*i+2)+' / '+(pages.length*2)":"(i+1)+' / '+pages.length"}
 prev.disabled=i===0
 next.ariaLabel=next.title=i===pages.length-1?'从头读':'下一页'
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
 const page=pages[i],img=page.querySelector('img')
 if(face&&scaleMenu)face.hidden=scaleMenu.hidden=mode?.value==='only'
 placement.hidden=relocate.hidden=mode?.value!=='float'||!img
 if(!img)return
 const large=document.body.classList.contains('large')
 const choice=mode?.value
 const floating=choice==='float'&&!large
 const button=img.nextElementSibling
 const layer=page.querySelector('.layer')
 const overlay=mode&&page.querySelector('.reader-float')
 if(overlay){
   overlay.hidden=true
   if(layer)layer.hidden=true
   page.classList.toggle('only',choice==='only')
   page.classList.toggle('immersive',floating||choice==='only')
   page.classList.toggle('placed',false)
   page.classList.toggle('floated',floating)
   if(floating||choice==='only')img.parentElement.style.setProperty('--art','url('+JSON.stringify(img.src)+')')
 }
 function align(){
   const w=img.clientWidth,h=img.clientHeight
   const scale=Math.min(w/img.naturalWidth,h/img.naturalHeight)
   const width=img.naturalWidth*scale,height=img.naturalHeight*scale
   const left=(w-width)/2,top=(h-height)/2
   button.style.right=10+left+'px'
   button.style.bottom=10+top+'px'
   return {left,top,width,height}
 }
 if(!img.clientWidth||!img.clientHeight||!img.naturalWidth||!img.naturalHeight){
   page.classList.toggle('floated',false)
   return
 }
 const {left,top,width,height}=align()
 if(large)return
 if(floating&&overlay){
   const text=page.querySelector('.full').textContent
   const minimum=${book.audience<2?21:18}
   const size=Math.max(16,Math.round(Math.max(minimum,Math.min(36,width*.045))*typography.scale))
   relocate.value=positions.pages[i+1]||''
   const position=relocate.value||positions.base
   img.parentElement.style.setProperty('--image-width',width+'px')
   img.parentElement.style.setProperty('--image-height',height+'px')
   const spots=position==='auto'?textSpots(img,width,height,text,size,0,typefaces[typography.face].family):[]
   overlay.hidden=false
   overlay.removeAttribute('style')
   if(!spots.length){
     overlay.dataset.edge=position==='bottom'?'bottom':'top'
     overlay.textContent=text.replace(/\\n+/g,'\\n')
     fitReadingText(overlay,height,top)
   }else{
     delete overlay.dataset.edge
     const s=spots[0]
     Object.assign(overlay.style,{left:left+s.x+'px',top:top+s.y+'px',color:s.ink,font:s.font,lineHeight:s.leading+'px'})
     overlay.textContent=s.lines.join('\\n')
   }
   return
 }
 if(!overlay||choice!=='book'||!layer)return
 layer.style.width=width*.43+'px'
 layer.style.right=left+width*.05+'px'
 layer.style.top=top+height*.07+'px'
 layer.style.fontSize=Math.max(16,Math.max(17,Math.min(31,width*.038))*typography.scale)+'px'
 layer.hidden=false
 layer.hidden=width<285||layer.offsetHeight>height*.68
 page.classList.toggle('placed',!layer.hidden)
 align()
}
if(window.ResizeObserver){const observer=new ResizeObserver(placeButton);for(const img of document.images)observer.observe(img.parentElement)}
window.onresize=placeButton
for(const img of document.images)img.onload=img.onerror=placeButton
document.onkeydown=e=>{
 if(e.target===placement||e.target===mode&&mode||edition&&e.target===edition)return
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
