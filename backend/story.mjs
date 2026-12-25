import { Notice } from './provider.mjs'

export const styles = ['柔和的水彩与彩铅，细腻纸纹，温暖晨光','手工剪纸，色纸叠层，明亮柔软的投影','油画棒与蜡笔，松弛的笔触，鲜明的暖色']
export const samplePrompt = '清晨，金绿色的山坡上，一只奶白卷毛小羊闻着淡黄色的野花，咖啡色耳朵，金色铃铛，鼻尖前有一只蓝色蝴蝶。远处有山和红瓦村庄。温暖水彩儿童绘本，横版，无字。'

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

export function plan(input) {
  const source=String(input.story??'').replace(/\r\n?/g,'\n').trim()
  if (!source || source.length>6000) throw new Notice('请填写 1 到 6000 个字符的故事。')
  const title=String(input.title||'').trim().slice(0,60) || source.split(/[。\n，！？]/)[0].slice(0,16) || '我的绘本'
  const cast=String(input.cast||'').trim().slice(0,500)
  const style=styles[input.style] || styles[0]
  if (typeof style!=='string') throw new Notice('请选择画风。')
  const segments=split(source,[35,55,85].includes(input.length)?input.length:55)
  if (segments.length>48) throw new Notice('超过 48 页，请分成上下两册或增加每页字数。')
  const pages=segments.map((text,i)=>{
    const prompt=[
      '为四五岁孩子创作一幅横版、无字的故事书插画。'+style+'。统一自然比例，角色神态生动，场景有前中后景。',
      '从本页文字中选一个最有表现力的瞬间。只画真实发生的事，台词中想象、谎报或还没出现的东西不要画出来。画面温和，不表现流血和伤口。不要文字、标记、分格和边框。',
      cast && '全书造型设定（只画本页需要的角色）\n'+cast,
      i>0 && '前情仅用于理解上下文，勿与本页拼图\n'+segments[i-1].trim().slice(-100),
      '本页故事原文\n'+text.trim()
    ].filter(Boolean).join('\n')
    return {num:i+1,text,prompt}
  })
  return {source,title,style,cast,pages}
}

const esc = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export function renderBook(book) {
  const body=book.pages.map(({num,text,image}) =>
    '<section id="p'+num+'">'+(image?'<img alt="第 '+num+' 页插画" src="'+esc(image)+'">':'<aside>第 '+num+' 页 · 等待插画</aside>')+
    '<p>'+esc(text.trim()).replace(/“[^”]+”/g,s=>'<b>'+s+'</b>')+'</p></section>').join('\n')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' file:">
<title>${esc(book.title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f2ede2;color:#303d36;font:600 20px/1.65 'Songti SC',serif}
main{max-width:1160px;background:#fffdf6;margin:auto;text-align:center;min-height:100svh;padding:0 min(4vw,38px) 15px}
header,footer{display:flex;justify-content:space-between;align-items:center;height:64px;gap:12px}
header{font-size:clamp(18px,2.4vw,25px);letter-spacing:.05em}header span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
header a{font:15px system-ui;color:#365f50;text-decoration:none;white-space:nowrap}header button{white-space:nowrap}
footer{justify-content:center;gap:26px} button{background:#285c4b;border:0;border-radius:25px;color:white;cursor:pointer;padding:10px 19px;font:500 16px system-ui}
button:disabled{opacity:.35}section{display:none}section.open{display:block}img,aside{display:block;width:100%;height:min(56svh,56vw,max(210px,calc(100svh - 315px)));object-fit:contain;border-radius:14px}
img{cursor:pointer}aside{display:grid;place-items:center;background:#edeadf;color:#7d8071}
p{font-size:clamp(22px,2.45vw,32px);line-height:1.64;letter-spacing:.035em;margin:18px auto 12px;max-width:34em;white-space:pre-line;text-align:left;text-wrap:pretty;overflow-wrap:anywhere}
b{color:#b04c29}small{font:16px system-ui}
@media(orientation:landscape) and (max-height:600px){section.open{display:grid;grid-template-columns:54% 44%;gap:2%;align-items:center}img,aside{height:68svh}p{font-size:19px}header,footer{height:52px}}
</style><main><header><a id="shelf" hidden href="/#shelf">‹ 书架</a><span>${esc(book.title)}</span><button id="full">全屏</button></header>${body}
<footer><button id="prev">上一页</button><small></small><button id="next">下一页</button></footer></main>
<script>
const pages=[...document.querySelectorAll('section')],prev=document.querySelector('#prev'),next=document.querySelector('#next'),full=document.querySelector('#full')
document.querySelector('#shelf').hidden=location.protocol==='file:'
let i=Number(location.hash.slice(2))-1
function go(n){
 i=Number.isInteger(n)&&n>=0&&n<pages.length?n:0
 pages.forEach((s,j)=>s.classList.toggle('open',i===j))
 document.querySelector('small').textContent=(i+1)+' / '+pages.length
 prev.disabled=i===0
 next.textContent=i===pages.length-1?'从头读':'下一页'
 scrollTo(0,0)
}
prev.onclick=()=>go(Math.max(0,i-1));next.onclick=()=>go(i+1)
for(const img of document.images) img.onclick=next.onclick
document.onkeydown=e=>{if(e.key==='ArrowRight')next.click();if(e.key==='ArrowLeft')prev.click()}
full.hidden=!document.fullscreenEnabled
full.onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
document.onfullscreenchange=()=>full.textContent=document.fullscreenElement?'退出全屏':'全屏'
go(i)
</script></html>`
}
