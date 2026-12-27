// 仅使用设备已有字体。阅读、导出和自动避让都按相同的字体栈测量文字。
export const typefaces={
  song:{name:'宋体',family:'"Songti SC","STSong","Noto Serif CJK SC",serif'},
  sans:{name:'黑体',family:'"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif'},
  kai:{name:'楷体',family:'"Kaiti SC","STKaiti","KaiTi","Songti SC",serif'}
}
export type Typeface=keyof typeof typefaces
export const readerSizes=[
  {label:'紧凑',value:.86},{label:'标准',value:1},{label:'大字',value:1.2},{label:'特大',value:1.4}
]
export const faceOptions=Object.entries(typefaces).map(([value,{name}])=>({value:value as Typeface,label:name}))
export type ReadingText={face:Typeface;scale:number}
export const standardText:ReadingText={face:'song',scale:1}
export function readerTextKey(){
  return 'picture-book:reading-text:'+(window.matchMedia('(max-width:640px),(max-height:540px) and (pointer:coarse)').matches?'phone':'screen')
}
export function readTypography():ReadingText{
  try{
    const {face,scale}=JSON.parse(localStorage.getItem(readerTextKey())||'{}')
    if(Object.hasOwn(typefaces,face)&&readerSizes.some(v=>v.value===scale))return {face,scale}
  }catch{}
  return standardText
}
export function saveTypography(value:ReadingText){
  try{localStorage.setItem(readerTextKey(),JSON.stringify(value));return true}catch{return false}
}
export const outputSizes=[
  {label:'紧凑',value:.84},{label:'标准',value:1},{label:'大字',value:1.18}
]
export const groups=['phone','screen','output'] as const
export type TextGroup=typeof groups[number]
export function validTypography(scope:TextGroup,raw:unknown):raw is ReadingText{
  if(!raw||typeof raw!=='object')return false
  const {face,scale}=raw as ReadingText
  const sizes=scope==='output'?outputSizes:readerSizes
  return typeof face==='string'&&Object.hasOwn(typefaces,face)&&sizes.some(v=>v.value===scale)
}
