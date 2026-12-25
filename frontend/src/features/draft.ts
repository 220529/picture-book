import type {Book,Drawing,Manuscript} from '../api'

type Draft={text:Manuscript;choice?:Drawing;outline?:Book['outline']}
const key='picture-book:draft'
const empty=():Manuscript=>({title:'',story:'',style:0})
function restore():Draft{
  try{
    const data=JSON.parse(sessionStorage.getItem(key)||'null')
    if(typeof data?.text?.title==='string'&&typeof data.text.story==='string'&&Number.isInteger(data.text.style)){
      return {text:data.text,choice:data.choice,outline:Array.isArray(data.outline?.pages)?data.outline:undefined}
    }
  }catch{/* 浏览器禁用了存储时，仍能在本页制作。 */}
  return {text:empty()}
}
export const draft=restore()
export function rememberDraft(){
  try{sessionStorage.setItem(key,JSON.stringify(draft))}catch{/* 退回当前页面内存。 */}
}
export function clearDraft(){
  draft.text=empty()
  draft.choice=undefined
  draft.outline=undefined
  try{sessionStorage.removeItem(key)}catch{}
}
export function importStory(title:string,story:string){
  draft.text={...draft.text,title,story}
  draft.outline=undefined
  rememberDraft()
}
