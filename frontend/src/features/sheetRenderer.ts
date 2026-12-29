import {originalUrl,type Book} from '../api/index.ts'
import {wrapText,textSpots} from '../../../shared/floatText.ts'
import {capabilities,outputPixels,type BookFormat} from '../../../shared/bookFormat.ts'
import {typefaces,type Typeface} from '../../../shared/typography.ts'
import {bounds,font,type Sheet,type Typesetting} from './storyCards.ts'

function drawFront(c:CanvasRenderingContext2D,sheet:Sheet,w:number,h:number,available:number,face?:Typeface){
  if(!sheet.lines.length)return
  const size=sheet.font
  c.textAlign='center';c.textBaseline='middle'
  c.font=font(size,face);c.fillStyle='#314033'
  const start=.42*h-size*.75*(sheet.lines.length-1)
  sheet.lines.forEach((s,i)=>c.fillText(s,w/2,start+i*size*1.5,available))
  const y=start+(sheet.lines.length-.2)*size*1.5
  c.fillStyle='#bc9658'
  c.fillRect(w*.42,y,w*.16,Math.max(size*.025,1))
  if(sheet.subtitle){
    c.font=font(size*.56,face);c.fillStyle='#675f54'
    c.fillText(sheet.subtitle,w/2,y+size,available)
  }
}

export async function renderSheet(book:Book,sheet:Sheet,layout:Typesetting){
  const page=book.pages[sheet.index]
  const frame=bounds(layout.format)
  const {w:single,h}=frame
  let {left,right,top,bottom,available}=frame
  const {print,post}=capabilities(layout.format)
  const bleed=print?Math.ceil(layout.format.bleed!*300/25.4):0
  const w=sheet.spread?2*(single-bleed):single
  const a=document.createElement('canvas')
  a.width=w;a.height=h
  const c=a.getContext('2d')!
  c.fillStyle='#fffaf0'
  c.fillRect(0,0,w,h)
  if(sheet.front){
    drawFront(c,sheet,w,h,available,layout.face)
    return a
  }
  if(!page?.image)throw Error('插图未齐，请先完成绘制。')
  const img=new Image()
  img.src=originalUrl(book.id,page.image)
  try{await img.decode()}catch{throw Error('第 '+page.num+' 页插图无法读取，请检查后再下载。')}
  const {mode,layer,ruby}=sheet
  let {font:size,lines}=sheet
  let gap=size*(ruby?1.84:1.5)
  let height=gap*lines.length+(sheet.subtitle?size:0)
  const below=mode!=='float'&&lines.length>0
  const area=below?h-bottom-height-size*.5:h
  const iw=img.naturalWidth,ih=img.naturalHeight
  const scale=layout.fill?Math.max(w/iw,area/ih):Math.min((w-2*bleed)/iw,(area-2*bleed)/ih)
  a.dataset.source=iw+' × '+ih
  if(sheet.spread&&Math.min(iw/ih/(w/area),w/area/(iw/ih))<.65)a.dataset.mismatch='true'
  if(print)a.dataset.ppi=String(Math.round(300/scale))
  c.save()
  c.beginPath();c.rect(0,0,w,area);c.clip()
  const draw=(factor:number)=>c.drawImage(img,(w-iw*factor)/2,(area-ih*factor)/2,iw*factor,ih*factor)
  if(!layout.fill&&!print&&Math.abs(iw/ih-w/area)>.005){
    c.filter='blur('+Math.round(Math.min(w,h)*.035)+'px)';c.globalAlpha=.42
    draw(Math.max(w/iw,area/ih)*1.2)
    c.filter='none';c.globalAlpha=1
  }
  draw(scale)
  c.restore()
  if(mode==='only')return a
  c.textAlign='center';c.textBaseline='middle'
  c.lineJoin='round';c.strokeStyle='#fffdf1ed'
  if(print&&layout.folios&&!sheet.cover){
    const fs=Math.round(Math.min(single,h)*.023)
    c.font=font(fs);c.lineWidth=fs*.12;c.fillStyle='#27382e'
    for(let n=sheet.number;n<=sheet.number+Number(sheet.spread);n++){
      const x=n%2?w-right:left,y=h-bleed-(bottom-bleed)*.52
      c.strokeText(String(n),x,y);c.fillText(String(n),x,y)
    }
  }
  const side=layout.sides?.[page.num]??(page.num%2?'left':'right')
  const offset=sheet.spread&&side==='right'?w-single:0
  // 只有插画与当前单页安全区的交集能排浮字。转换比例时重新测字，不在模糊背景上写字。
  if(mode==='float'&&!layout.fill){
    const width=iw*scale,artHeight=ih*scale
    const x=(w-width)/2+width*.04,y=(h-artHeight)/2+artHeight*.04
    left=Math.ceil(Math.max(left,x-offset))
    right=Math.ceil(Math.max(right,offset+single-w+x))
    top=Math.ceil(Math.max(top,y))
    bottom=Math.ceil(Math.max(bottom,y))
    available=single-left-right
    const maxHeight=Math.min(h-top-bottom,artHeight*.46)
    const min=Math.max(9,Math.floor(size*.72))
    for(;size>=min;size--){
      c.font=font(size,layout.face)
      const measure=(t:string)=>ruby?Array.from(t).reduce((n,ch)=>n+(/\p{Script=Han}/u.test(ch)?size:c.measureText(ch).width),0):c.measureText(t).width
      lines=sheet.lines.flatMap(line=>measure(line)>available?wrapText(line,measure,available):[line])
      gap=size*(ruby?1.84:1.5)
      height=gap*lines.length+(sheet.subtitle?size:0)
      if(height<=maxHeight&&lines.every(line=>measure(line)<=available))break
    }
    if(size<min)throw Error((sheet.cover?'封面':'第 '+sheet.number+' 页')+'的画幅与成品比例相差较大，浮字空间不足。请换用相近的尺寸、图上文下或铺满画面。')
  }
  const middle=offset+left+available/2
  c.font=font(size,layout.face)
  c.fillStyle=post?(sheet.cover?'#a74f1d':'#4b321f'):'#172b27'
  const key=sheet.cover?0:page.num
  const position=sheet.extra!==undefined?'top':layout.positions.pages[key]??layout.positions.base
  const start=below?area+.5*size:position==='bottom'?h-bottom-height:top
  if(ruby){
    const {drawRuby,readings}=await import('./storyRuby.ts')
    const original=readings(page.text)
    const sounds=layout.annotations?.[key]?.trim().split(/\s+/)??original
    if(original.length!==sounds.length)throw Error('第 '+page.num+' 页的拼音数量和汉字不一致，请先校对。')
    a.dataset.sounds=sounds.join(' ')
    drawRuby(c,lines,size,gap,middle,start,sounds,mode==='float')
    return a
  }
  if(mode==='float'){
    if(position==='auto'&&!sheet.spread&&!sheet.subtitle&&!sheet.cover){
      const spot=textSpots(a,w,h,lines.join(''),size,bottom,typefaces[layout.face??'song'].family).find(s=>
        s.x>=left&&s.y>=top&&s.x+s.width<=w-right&&s.y+s.leading*s.lines.length<=h-bottom)
      if(spot){
        c.textAlign='left';c.fillStyle=spot.ink;c.font=spot.font
        spot.lines.forEach((s,j)=>c.fillText(s,spot.x,spot.y+(j+.5)*spot.leading))
        return a
      }
    }
    c.lineWidth=size*(sheet.cover?.115:.09)
    const block=post&&!sheet.cover&&lines.length>1
    if(block)c.textAlign='left'
    const x=block?left:middle
    lines.forEach((s,j)=>{
      const y=start+gap*(j+.5)
      c.strokeText(s,x,y,available);c.fillText(s,x,y,available)
    })
    if(sheet.subtitle){
      const y=start+height-size*.42
      c.fillStyle='#36533d';c.lineWidth=size*.06;c.font=font(size*.54,layout.face)
      c.strokeText(sheet.subtitle,middle,y,available);c.fillText(sheet.subtitle,middle,y,available)
    }
  }else{
    if(layer){
      const pad=size*.38
      const width=Math.max(...layer.map(s=>c.measureText(s).width))+pad*2
      const x=offset+single-right-width
      c.save()
      c.fillStyle='#fffbeeef'
      c.beginPath()
      c.roundRect(x,top,width,layer.length*gap+pad*2,mode==='bubble'?size:size*.45)
      c.fill()
      c.restore()
      layer.forEach((s,j)=>c.fillText(s,x+width/2,top+pad+(j+.5)*gap))
    }
    lines.forEach((s,j)=>c.fillText(s,middle,start+(j+.5)*gap,available))
  }
  return a
}

// 左右单页各保留内侧出血。两边的裁切线对应同一个原图坐标。
export function splitSpread(canvas:HTMLCanvasElement,f:BookFormat){
  const {width,height}=outputPixels(f)
  return [0,canvas.width-width].map(x=>{
    const page=document.createElement('canvas')
    page.width=width;page.height=height
    page.getContext('2d')!.drawImage(canvas,x,0,width,height,0,0,width,height)
    return page
  })
}

