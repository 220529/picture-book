import {formats,kinds,capabilities,type BookFormat} from './formatProfiles.ts'
export * from './formatProfiles.ts'

// 同一画幅也可能有不同构图要求，例如手机图文的上部留白和短视频的操作区。
export function sameComposition(a?:BookFormat,b?:BookFormat){
  return a?.kind===b?.kind&&!!a?.spread===!!b?.spread&&(!a||!b||a.width*b.height===b.width*a.height)
}

export const frames=['1536x1024','1536x864','1024x1024','1024x1536','1152x1536','1152x2048']
export const frameDimensions=(size:string):[number,number]=>{
  const [width,height]=size.split('x')
  return [Number(width),Number(height)]
}
export function frameFor({width,height,spread}:BookFormat){
  if(spread)width*=2
  const distance=(frame:string)=>{
    const [w,h]=frameDimensions(frame)
    return Math.abs(Math.log(width*h/(height*w)))
  }
  return frames.reduce((best,s)=>distance(s)<distance(best)?s:best)
}
export function formatError(value:BookFormat){
  if(!value||!kinds.includes(value.kind))return '请选择绘本用途。'
  const {kind,width:w,height:h,bleed}=value
  const {print,editable}=capabilities(value)
  if(value.spread!==undefined&&(!editable||typeof value.spread!=='boolean'))return '请检查跨页设置。'
  if(print){
    if(![w,h].every(v=>typeof v==='number'&&v>=60&&v<=320&&Number.isInteger(v*10)))return '成品宽高应为 60–320 毫米，最多一位小数。'
    if(typeof bleed!=='number'||bleed<0||bleed>10||!Number.isInteger(bleed*10))return '每边出血应为 0–10 毫米，最多一位小数。'
  }else if(editable){
    if(![w,h].every(v=>v>=320&&v<=4096&&Number.isInteger(v)))return '请填写 320–4096 之间的整数像素。'
  }else if(w!==formats[kind].width||h!==formats[kind].height)return '预设尺寸不一致，请改用自定义。'
  if(Math.max(w,h)>3*Math.min(w,h))return '长边最多为短边的 3 倍。'
  return ''
}
export function validFormat(raw:unknown):BookFormat|undefined{
  const value=raw as BookFormat
  if(formatError(value))return
  const {kind,width,height,bleed}=value
  return {kind,width,height,...(capabilities(value).print&&{bleed}),...(value.spread&&{spread:true})}
}
export function formatFromSize(size?:string):BookFormat|undefined{
  if(!size||size==='auto')return
  const fixed=Object.values(formats).find(f=>!capabilities(f).editable&&frameFor(f)===size)
  if(fixed)return fixed
  const [width,height]=frameDimensions(size)
  return validFormat({kind:'custom',width,height})
}
export function sizeLabel(f:BookFormat){
  return f.width+' × '+f.height+(capabilities(f).print?' mm':' px')
}
export function ratioLabel({width:w,height:h}:BookFormat){
  const pair=([[3,2],[2,3],[16,9],[9,16],[3,4],[4,3],[1,1]] as const).find(([x,y])=>w*y===h*x)
  return (w>h?'横版':w<h?'竖版':'方形')+(pair?' '+pair.join('∶'):'')
}
// 只有明确请求插画像素时才估算。铺满含出血的纸张时，短缺最多的一边决定有效分辨率。
export function printEstimate(f:BookFormat,size?:string){
  if(formatError(f)||!capabilities(f).print||!size||!frames.includes(size))return
  const [w,h]=frameDimensions(size)
  const extra=2*f.bleed!
  return Math.round(25.4*Math.min(w/(f.width*(f.spread?2:1)+extra),h/(f.height+extra)))
}
export function outputPixels(f:BookFormat){
  if(!capabilities(f).print)return {width:f.width,height:f.height}
  const px=(mm:number)=>Math.round((mm+2*f.bleed!)*300/25.4)
  return {width:px(f.width),height:px(f.height)}
}
