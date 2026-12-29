import { PNG } from 'pngjs'
import { imageLimit } from './storage.js'

export const sizes={
  landscape:{width:960,height:640},portrait:{width:640,height:960},square:{width:800,height:800},
  '1536x1024':{width:1536,height:1024},'1536x864':{width:1536,height:864},
  '1024x1024':{width:1024,height:1024},'1024x1536':{width:1024,height:1536},
  '1152x1536':{width:1152,height:1536},'1152x2048':{width:1152,height:2048}
}
// 复制和调整绘图设置后，同一本书里的各页可能使用不同尺寸。
export function decodeReading(bytes:Buffer){
  if(bytes.length<24)return
  const frame=(Object.keys(sizes) as (keyof typeof sizes)[]).find(key=>
    sizes[key].width===bytes.readUInt32BE(16)*2&&sizes[key].height===bytes.readUInt32BE(20)*2)
  return frame?decode(bytes,false,frame):undefined
}
// 在 Worker 与恢复流程生成，书架无需逐本下载整张阅读图。
export function thumbnail(image:PNG){
  const width=Math.floor(image.width/4),height=Math.floor(image.height/4)
  const small=new PNG({width,height})
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const start=((y*4+2)*image.width+x*4+2)*4
    image.data.copy(small.data,(y*width+x)*4,start,start+4)
  }
  return PNG.sync.write(small)
}
export function decode(bytes:Buffer,original:boolean,frame:keyof typeof sizes='landscape') {
  const size=sizes[frame]
  const width=original?size.width:size.width/2,height=original?size.height:size.height/2
  if(bytes.length<24||bytes.length>imageLimit||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)return
  try {
    const image=PNG.sync.read(bytes,{checkCRC:true})
    if(image.width===width&&image.height===height)return image
  } catch { return }
}
