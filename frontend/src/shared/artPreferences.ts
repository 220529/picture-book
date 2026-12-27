export const layouts:Record<string,string>={float:'全图浮字',below:'图上文下',auto:'智能排版',space:'画内留白',bubble:'对白气泡'}
export type ArtChoice={style:number;layout:string;freedom:string}
export const purposes=[
  {name:'家庭共读',size:'1536x1024',ratio:'横版 3∶2',view:'family',output:'电脑或平板阅读',hint:'横向空间充足，适合多人同框和有环境细节的场景。阅读时按所选排版显示。'},
  {name:'手机图文',size:'1024x1024',ratio:'方形 1∶1',view:'square',output:'图文 1080 × 1440',hint:'适合图下另排较长的故事。建议导出 3∶4 图文，想铺满手机可选竖屏故事。'},
  {name:'竖屏故事',size:'1152x2048',ratio:'全屏 9∶16',view:'tall',output:'全屏 1080 × 1920',hint:'适合抖音全屏图文，建议搭配全图浮字。模型不支持时，可在画幅中改选竖版 2∶3，导出时预览裁切。'}
] as const
export const purposeFor=(size?:string)=>purposes.find(p=>p.size===size)
export const pixels=(size?:string)=>size&&size!=='auto'?size.replace('x',' × '):'模型默认'
export function shelfPurpose(size?:string){
  const preset=purposeFor(size)
  // 自选画幅也按横、方、竖归入制作页的三种用途，提示仍显示实际画幅。
  const [width,height]=(size??'').split('x').map(Number)
  const view=width&&height?(width>height?'family':width===height?'square':'tall'):undefined
  const purpose=preset??purposes.find(p=>p.view===view)
  return {name:purpose?.name??'默认画幅',title:'绘本用途 · '+(preset?.ratio??pixels(size))}
}
export type Pins=Partial<Pick<ArtChoice,'style'|'layout'>> & {purpose?:string}
const prefix='picture-book:family:'
function read(key:string):Partial<ArtChoice>&Pins{
  try{return JSON.parse(localStorage.getItem(prefix+key)||'null')??{}}catch{return {}}
}
function save(key:string,value:Partial<ArtChoice>&Pins){
  try{localStorage.setItem(prefix+key,JSON.stringify(value));return true}catch{return false}
}
export function pinnedArt():Pins{
  const {style,layout,purpose}=read('fixed-art')
  return {...(purposeFor(purpose)&&{purpose}),...(typeof style==='number'&&{style}),...(layout&&Object.hasOwn(layouts,layout)&&{layout})}
}
export function setPin(kind:keyof Pins,value:number|string|undefined){
  return save('fixed-art',{...pinnedArt(),[kind]:value})
}
export function newSize(last?:string){
  return pinnedArt().purpose??readSize()??last??purposes[0].size
}
function readSize(){
  try{
    const size=localStorage.getItem(prefix+'last-size')
    return size&&(purposeFor(size)||['1536x864','1024x1536','auto'].includes(size))?size:undefined
  }catch{return undefined}
}
export function rememberSize(size:string){
  try{localStorage.setItem(prefix+'last-size',size)}catch{}
}
export function artPreferences():Partial<ArtChoice>{
  const {style,layout,freedom}={...read('art'),...pinnedArt()}
  return {...(typeof style==='number'&&Number.isInteger(style)&&style>=0&&{style}),...(layout&&Object.hasOwn(layouts,layout)&&{layout}),
    ...(freedom&&['faithful','balanced','creative'].includes(freedom)&&{freedom})}
}
export function rememberArt(changes:Partial<ArtChoice>){
  save('art',{...read('art'),...changes})
}
