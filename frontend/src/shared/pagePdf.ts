import {capabilities,outputPixels,type BookFormat} from '../../../shared/bookFormat.ts'

// 将预览用的逐页 JPEG 原样嵌入 PDF。毫米直接换算为点，避免从取整的像素反算裁切尺寸。
export function pagePdf(format:BookFormat,images:Blob[]){
  if(!images.length)throw Error('没有可导出的页面。')
  const px=outputPixels(format)
  const paper=capabilities(format).print
  const unit=paper?72/25.4:72/96
  const inset=paper?format.bleed!*unit:0
  const width=format.width*unit+2*inset,height=format.height*unit+2*inset
  const page=[0,0,width,height].join(' ')
  const trim=[inset,inset,width-inset,height-inset].join(' ')
  const boxes=paper?' /BleedBox ['+page+'] /TrimBox ['+trim+']':''
  const parts:Blob[]=[]
  const offsets:number[]=[]
  let bytes=0
  function append(data:Blob|string){
    const part=typeof data==='string'?new Blob([data]):data
    parts.push(part)
    bytes+=part.size
  }
  function object(body:string,stream?:Blob){
    offsets.push(bytes)
    append(offsets.length+' 0 obj\n<< '+body+(stream?' /Length '+stream.size:'')+' >>\n')
    if(stream){
      append('stream\n')
      append(stream)
      append('\nendstream\n')
    }
    append('endobj\n')
  }
  append('%PDF-1.4\n%âãÏÓ\n')
  object('/Type /Catalog /Pages 2 0 R')
  object('/Type /Pages /Count '+images.length+' /Kids ['+images.map((_,i)=>(3+3*i)+' 0 R').join(' ')+']')
  images.forEach((image,i)=>{
    const id=3+3*i
    object('/Type /Page /Parent 2 0 R /MediaBox ['+page+']'+boxes+
      ' /Resources << /XObject << /Art '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R')
    object('/Type /XObject /Subtype /Image /Width '+px.width+' /Height '+px.height+
      ' /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode',image)
    object('',new Blob(['q\n'+width+' 0 0 '+height+' 0 0 cm\n/Art Do\nQ']))
  })
  const count=offsets.length+1
  const index=bytes
  append('xref\n0 '+count+'\n0000000000 65535 f \n')
  for(const offset of offsets)append(String(offset).padStart(10,'0')+' 00000 n \n')
  append('trailer\n<< /Size '+count+' /Root 1 0 R >>\nstartxref\n'+index+'\n%%EOF\n')
  return new Blob(parts,{type:'application/pdf'})
}
