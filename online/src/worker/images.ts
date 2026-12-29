import { Readable } from 'node:stream'
import { PNG } from 'pngjs'
import { hash } from '../adapters/db.js'
import { imageLimit,InvalidFile,type FileStore,type StoredFile } from '../adapters/storage.js'
import type { Ticket } from './runner.js'

const sizes={
  landscape:{width:960,height:640},portrait:{width:640,height:960},square:{width:800,height:800}
}
export function mockImage(input:Ticket) {
  const {width,height}=sizes[input.frame??'landscape']
  const image=new PNG({width,height})
  const color=Buffer.from(hash((input.reference??input.id)+input.prompt),'hex')
  for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
    const i=(y*width+x)*4
    const hill=y>height*.67+50*Math.sin(x/134+input.num)
    const sun=(x-width*.7)**2+(y-height*.265)**2<74**2
    image.data[i]=sun?255:hill?70:125+color[0]!%75
    image.data[i+1]=sun?220:hill?115+color[1]!%65:187
    image.data[i+2]=sun?110:hill?80:202+color[2]!%45
    image.data[i+3]=255
  }
  return PNG.sync.write(image)
}

export type ImageFile=StoredFile & {id:string}
export type PageImages={reading:ImageFile;original?:ImageFile}
export class StorageFailure extends Error {
  constructor(cause:unknown) {
    super(cause instanceof Error?cause.message:'图片读写失败',{cause})
  }
}

export function describe(id:string,data:Buffer):ImageFile {
  return {id,bytes:data.length,checksum:hash(data)}
}

export function decode(bytes:Buffer,original:boolean,frame:Ticket['frame']='landscape') {
  const size=sizes[frame]
  const width=original?size.width:size.width/2,height=original?size.height:size.height/2
  if(bytes.length<24||bytes.length>imageLimit||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)return
  try {
    const image=PNG.sync.read(bytes,{checkCRC:true})
    if(image.width===width&&image.height===height)return image
  } catch { return }
}

// 模拟绘图输出不透明 PNG，每四个相邻像素合成一个阅读图像素。
export function readingImage(original:PNG) {
  const width=original.width/2,height=original.height/2
  const output=new PNG({width,height})
  const stride=original.width*4
  const data=original.data
  for(let y=0;y<height;y++) {
    for(let x=0;x<width;x++) {
      const start=y*2*stride+x*8
      for(let channel=0;channel<4;channel++) {
        const offset=start+channel
        const sum=data[offset]!+data[offset+4]!+data[offset+stride]!+data[offset+stride+4]!
        output.data[(y*width+x)*4+channel]=Math.round(sum/4)
      }
    }
  }
  return PNG.sync.write(output)
}

export async function existing(store:FileStore,key:string,expected?:StoredFile) {
  try {
    const bytes=await store.get(key)
    if(!expected||(bytes.length===expected.bytes&&hash(bytes)===expected.checksum))return bytes
  } catch(error) {
    if(error instanceof InvalidFile||(error as NodeJS.ErrnoException).code==='ENOENT')return
    throw new StorageFailure(error)
  }
}

export async function writeImage(store:FileStore,file:ImageFile,data:Buffer,signal:AbortSignal) {
  try {
    const result=await store.putStream(file.id,Readable.from([data]),imageLimit,signal)
    if(result.bytes!==file.bytes||result.checksum!==file.checksum)throw Error('上传校验失败')
  } catch(error) {
    throw new StorageFailure(error)
  }
}
