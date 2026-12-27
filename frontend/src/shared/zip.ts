// JPEG、PNG 已经压缩。逐个计算 CRC，只保留 Blob，最后写入 ZIP 目录。
const encode=new TextEncoder()
const table=Uint32Array.from({length:256},(_,i)=>{
  for(let k=0;k<8;k++)i=i&1?(i>>>1)^0xedb88320:i>>>1
  return i
})

export class StoryZip {
  private parts:Blob[]=[]
  private index:Blob[]=[]
  private offset=0
  private date=new Date()

  async add(path:string,blob:Blob){
    if(!/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)?\.(?:[a-z]+|mp4)$/.test(path))throw Error('打包文件名无效。')
    const name=encode.encode(path)
    let crc=-1
    for(const b of new Uint8Array(await blob.arrayBuffer()))crc=(crc>>>8)^table[(crc^b)&255]
    const meta=new DataView(new ArrayBuffer(26))
    meta.setUint16(0,20,true)
    meta.setUint16(2,2048,true)
    const d=this.date
    meta.setUint16(6,(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1),true)
    meta.setUint16(8,((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate(),true)
    meta.setUint32(10,~crc,true)
    meta.setUint32(14,blob.size,true)
    meta.setUint32(18,blob.size,true)
    meta.setUint16(22,name.length,true)
    const local=new Blob([new Uint8Array([80,75,3,4]),meta,name,blob])
    const entry=new DataView(new ArrayBuffer(14))
    entry.setUint32(10,this.offset,true)
    this.index.push(new Blob([new Uint8Array([80,75,1,2,20,0]),meta,entry,name]))
    this.parts.push(local)
    this.offset+=local.size
  }

  finish(){
    const index=new Blob(this.index)
    if(this.offset+index.size>=2**32||this.parts.length>=65535)throw Error('素材较大，请减少导出内容。')
    const footer=new DataView(new ArrayBuffer(22))
    footer.setUint32(0,0x06054b50,true)
    footer.setUint16(8,this.parts.length,true)
    footer.setUint16(10,this.parts.length,true)
    footer.setUint32(12,index.size,true)
    footer.setUint32(16,this.offset,true)
    return new Blob([...this.parts,index,footer],{type:'application/zip'})
  }
}
