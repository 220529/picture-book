import {pinyin} from 'pinyin-pro'

// 整页标音后再断行，保留词组上下文。标点和外文占版面，不占拼音位置。
const han=/^\p{Script=Han}$/u
export function readings(text:string){
  const sounds=pinyin(text,{type:'array',toneType:'symbol'})
  return Array.from(text).flatMap((ch,i)=>han.test(ch)?[sounds[i]&&sounds[i]!==ch?sounds[i]:'·']:[])
}

export function drawRuby(c:CanvasRenderingContext2D,lines:string[],size:number,leading:number,
  middle:number,start:number,sounds:string[],outline:boolean){
  let index=0
  const unit=(ch:string)=>han.test(ch)?size:c.measureText(ch).width
  const body=c.font
  c.save()
  c.textAlign='center'
  function glyph(ch:string,x:number,y:number,max:number,stroke:number){
    if(outline){c.lineWidth=stroke;c.strokeText(ch,x,y,max)}
    c.fillText(ch,x,y,max)
  }
  lines.forEach((line,i)=>{
    const chars=Array.from(line)
    const widths=chars.map(unit)
    let left=middle-widths.reduce((sum,v)=>sum+v,0)/2
    const top=start+i*leading
    chars.forEach((ch,j)=>{
      const width=widths[j],x=left+width/2
      if(han.test(ch)){
        const sound=sounds[index++]
        if(sound&&sound!=='·'){
          c.font='500 '+Math.round(size*.39)+'px Arial, sans-serif'
          glyph(sound,x,top+.30*size,.98*size,.045*size)
          c.font=body
        }
      }
      glyph(ch,x,top+1.12*size,Math.max(width,1),.08*size)
      left+=width
    })
  })
  c.restore()
}
