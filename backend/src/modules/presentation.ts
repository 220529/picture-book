import {z} from 'zod'
import {PNG} from 'pngjs'
import {id} from './common.js'
import {modelCode} from './models.js'

// 浏览器先缩到 240 像素。服务端校验尺寸与像素，重新编码去掉文件元数据。
export const portrait=z.string().max(393216).startsWith('data:image/png;base64,').transform((value,ctx)=>{
  try{
    const bytes=Buffer.from(value.slice(22),'base64')
    const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20)
    if(!w||!h||w>240||h>240||bytes[24]!==8||bytes[28]!==0)throw Error()
    const decoded=PNG.sync.read(bytes,{checkCRC:true})
    if(decoded.width!==w||decoded.height!==h)throw Error()
    return 'data:image/png;base64,'+PNG.sync.write(decoded).toString('base64')
  }catch{
    ctx.addIssue({code:'custom',message:'请更换角色参考图'})
    return z.NEVER
  }
})
const setting=z.strictObject({period:z.string().max(200),wardrobe:z.string().max(200),places:z.string().max(200)})
export const format=z.strictObject({kind:z.enum(['screen','post','video','print','custom']),width:z.number().positive().max(4096),
  height:z.number().positive().max(4096),bleed:z.number().min(0).max(10).optional(),spread:z.boolean().optional()})
export const presentation=z.strictObject({
  manuscript:z.boolean().optional(),reviewed:z.boolean().optional(),audience:z.number().int().min(0).max(3).optional(),
  style:z.number().int().min(0).max(99).optional(),layout:z.string().max(40).optional(),
  freedom:z.string().max(40).optional(),prefix:z.string().max(2000).optional(),
  adapt:z.boolean().optional(),targetPages:z.number().int().min(1).max(96).optional(),
  pageEnds:z.array(z.number().int().positive()).max(48).optional(),ends:z.array(z.number().int().positive()).max(48).optional(),
  setting:setting.optional(),format:format.optional(),size:z.enum(['auto','1536x1024','1536x864','1024x1024','1024x1536','1152x1536','1152x2048']).optional(),
  quality:z.enum(['auto','low','medium','high']).optional(),model:modelCode.optional(),writer:modelCode.optional(),
  series:id.optional(),reference:id.optional()
})
