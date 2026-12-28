export function wrapText(text:string,measure:(s:string)=>number,width:number){
  const result:string[]=[]
  const segmenter=new Intl.Segmenter('zh',{granularity:'grapheme'})
  for(const p of text.trim().split(/\r?\n+/)){
    const line:string[]=[]
    for(const {segment} of segmenter.segment(p)){
      if(line.length&&measure(line.join('')+segment)>width){
        // 尽量在完整对白、句末或逗号处断行，避免把下句的开头挤进上一行。
        const punctuation=/[，。、！？；：”’）》】…]/
        let cut=line.length
        if(!punctuation.test(segment)){
          for(let i=line.length-1;i>=Math.ceil(line.length*.58)-1;i--){
            if(/[，。！？；…”’]/.test(line[i]!)&&!punctuation.test(line[i+1]??'')){
              cut=i+1
              break
            }
          }
        }
        if(cut===line.length&&line.length>1&&(punctuation.test(segment)||/[“‘（《【]/.test(line.at(-1)!))){
          do{cut--}while(cut>1&&punctuation.test(line[cut]!))
        }
        result.push(line.splice(0,cut).join(''))
      }
      line.push(segment)
    }
    if(line.length)result.push(line.join(''))
  }
  return result
}

export type TextSpot={x:number;y:number;width:number;lines:string[];ink:string;font:string;leading:number}

// 先利用图外的空白。仍放不下时让插画腾出独立的正文区，保持读者选择的字号。
export function fitReadingText(overlay:HTMLElement,height:number,margin:number){
  const data=overlay.dataset
  delete data.fit
  delete data.scroll
  data.margin='false'
  if(margin>height*.4+24&&overlay.scrollHeight>height*.4+1)data.margin='true'
  const clipped=()=>overlay.scrollHeight>overlay.clientHeight+1
  if(!overlay.clientHeight||!clipped())return
  data.fit='compact'
  if(!clipped())return
  data.margin='false'
  data.fit='caption'
  overlay.parentElement!.style.setProperty('--caption-height',overlay.clientHeight+'px')
  if(clipped())data.scroll='true'
}

// 阅读器也会把这些函数嵌进离线 HTML。函数仅依赖浏览器和这里的其他函数。
export function textSpots(image:HTMLImageElement|HTMLCanvasElement,w:number,h:number,text:string,size:number,bottom=0,family='"Songti SC","STSong","PingFang SC",serif'):TextSpot[]{
  if(!text.trim()||text.length>150||w<8*size||h-bottom<3*size)return []
  const cols=96,rows=Math.round(cols*h/w)
  if(rows<8||rows>320)return []
  const sample=document.createElement('canvas')
  sample.width=cols
  sample.height=rows
  const ctx=sample.getContext('2d')
  if(!ctx)return []
  let pixels:Uint8ClampedArray
  try{
    ctx.drawImage(image,0,0,cols,rows)
    pixels=ctx.getImageData(0,0,cols,rows).data
  }catch{return []} // 部分浏览器不允许离线网页读取像素，交给调用方选择备用位置。
  const font='600 '+size+'px '+family
  ctx.font=font
  const measure=(s:string)=>ctx.measureText(s).width
  const leading=Math.round(size*1.52)
  const candidates:(TextSpot&{cost:number})[]=[]
  const light=new Float32Array(cols*rows)
  for(let i=0;i<light.length;i++){
    const p=i*4
    light[i]=pixels[p+3]!<245?-1:pixels[p]!*.213+pixels[p+1]!*.715+pixels[p+2]!*.072
  }
  // 同时尝试宽横行和窄短行。按字形区域检查对比度、纹理和边缘，优先留出画面中央。
  const mobile=bottom>0&&h/w>1.6
  // 竖屏发布时右端与底部留出互动按钮和文案的空间。
  const inset=Math.round(w*.055),top=Math.round(h*(mobile ? .1 : .055))
  const right=mobile?Math.round(w*.17):inset
  const widths=new Set<number>()
  for(const part of [.89,.75,.65,.55,.48,.41,.32]){
    const lines=wrapText(text,measure,w*part)
    if(!lines.length||lines.length>5)continue
    const breaks=lines.slice(0,-1).filter(s=>!/[，。！？”、…：]$/.test(s)).length
    const width=Math.ceil(Math.max(...lines.map(measure)))
    const height=lines.length*leading
    const dx=w-inset-right-width,dy=h-2*top-bottom-height
    if(dx<0||dy<0||height>h*.46||width*height>w*h*.29||widths.has(width))continue
    widths.add(width)
    for(let iy=0;iy<=10;iy++)for(let ix=0;ix<=8;ix++){
      const x=Math.round(inset+dx*ix/8),y=Math.round(top+dy*iy/10)
      if(!bottom&&y+height>h-58&&x+width>w-58)continue // 避开放大按钮
      const x0=Math.max(1,Math.floor(x*cols/w)),x1=Math.ceil((x+width)*cols/w)
      const y0=Math.max(1,Math.floor(y*rows/h)),y1=Math.ceil((y+height)*rows/h)
      let sum=0,squares=0,edges=0,hues=0,dark=0,bright=0
      for(let r=y0;r<y1;r++)for(let c=x0;c<x1;c++){
        const k=r*cols+c,l=light[k]!
        sum+=l
        squares+=l*l
        edges+=Math.abs(l-light[k-1]!)+Math.abs(l-light[k-cols]!)
        for(const ch of [0,2]){
          const p=k*4+ch
          hues+=Math.abs(pixels[p]!-pixels[p-4]!)+Math.abs(pixels[p]!-pixels[p-4*cols]!)
        }
        if(l<119)dark++
        if(l>111||l<0)bright++
      }
      const n=(x1-x0)*(y1-y0),avg=sum/n
      const deviation=Math.sqrt(Math.max(0,squares/n-avg*avg))
      const bad=(avg>116?dark:bright)/n
      if(bad>.025||deviation>31||edges/n>30)continue
      const center=(1-Math.abs((2*x+width)/w-1))*(1-Math.abs((2*y+height)/h-1))
      const cost=(edges+hues*.35)/n+deviation*.35+bad*480+center*15+lines.length*4+breaks*6-Math.abs(avg-128)*.035
      candidates.push({x,y,width,lines,ink:avg>116?(avg>162?'#122d28':'#071b20'):'#fffaf0',font,leading,cost})
    }
  }
  const spots:TextSpot[]=[]
  for(const s of candidates.sort((a,b)=>a.cost-b.cost)){
    if(spots.some(p=>Math.abs(p.x-s.x)<w*.26&&Math.abs(p.y-s.y)<h*.23))continue
    spots.push(s)
    if(spots.length===4)break
  }
  return spots
}
