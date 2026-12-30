import {preference,changePreference} from './accountPreferences.ts'
import {capabilities,formatFromSize,formats,frameFor,frames,names,ratioLabel,sizeLabel,validFormat,type BookFormat} from '../../../shared/bookFormat.ts'
import {freedoms,layouts} from './artChoices.ts'

export {layouts}
export type ArtChoice={style:number;layout:string;freedom:string}
export const pixels=(size?:string)=>size&&size!=='auto'?size.replace('x',' × '):'模型默认'
export function shelfPurpose(size?:string,format?:BookFormat){
  const f=format
  if(!f){
    const frame=formatFromSize(size)
    const label=frame?ratioLabel(frame):'默认画幅'
    return {name:label,label,title:'生图画幅 · '+pixels(size)}
  }
  const name=names[f.kind]
  const detail=capabilities(f).editable?sizeLabel(f):(ratioLabel(f).split(' ')[1]??sizeLabel(f))
  return {kind:f.kind,name,label:name+(f.spread?'跨页':'')+' · '+detail,title:[name,ratioLabel(f),sizeLabel(f),size&&'生图 '+pixels(size)].filter(Boolean).join(' · ')}
}

export type Pins=Partial<Pick<ArtChoice,'style'|'layout'>> & {purpose?:BookFormat}
const prefix='picture-book:family:'
function read(key:string):Partial<ArtChoice>&Pins&{size?:string}{
  try{return preference(key,()=>JSON.parse(localStorage.getItem(prefix+key)||'null'))??{}}catch{return {}}
}
function save(key:string,value:Partial<ArtChoice>&Pins&{size?:string}){
  if(changePreference(key,value))return true
  try{localStorage.setItem(prefix+key,JSON.stringify(value));return true}catch{return false}
}
export function pinnedArt():Pins{
  const {style,layout,purpose}=read('fixed-art')
  const format=validFormat(purpose)
  return {...(format&&{purpose:format}),...(typeof style==='number'&&{style}),...(layout&&Object.hasOwn(layouts,layout)&&{layout})}
}
export function setPin(kind:keyof Pins,value:number|string|BookFormat|undefined){
  return save('fixed-art',{...pinnedArt(),[kind]:value})
}
export function newFormat(){
  const pinned=pinnedArt().purpose
  const last=read('last-purpose')
  const format=pinned??validFormat(last.purpose)??formats.screen
  const size=!pinned&&last.size&&(frames.includes(last.size)||last.size==='auto')?last.size:frameFor(format)
  return {size,format}
}
export function rememberSize(size:string,format?:BookFormat){
  save('last-purpose',{size,purpose:format})
}
export function artPreferences():Partial<ArtChoice>{
  const {style,layout,freedom}={...read('art'),...pinnedArt()}
  return {...(typeof style==='number'&&Number.isInteger(style)&&style>=0&&{style}),...(layout&&Object.hasOwn(layouts,layout)&&{layout}),
    ...(freedom&&freedoms.some(option=>option.value===freedom)&&{freedom})}
}
export function rememberArt(changes:Partial<ArtChoice>){
  save('art',{...read('art'),...changes})
}
