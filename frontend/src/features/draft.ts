import type {Preview,Drawing,Manuscript,Edit} from '../api'

import {artPreferences,newSize} from '../shared/artPreferences.ts'

export type PromptPlan={input:Manuscript;size?:string;from:string;book:Preview;edits?:Edit[]}
export type Draft={text:Manuscript;choice?:Drawing;plan?:PromptPlan;submission?:string}

// 保留上次成功的分镜。修改原文或美术要求时先隐藏，恢复相同设置即可继续。
export function currentPreview(plan:PromptPlan|undefined,text:Manuscript,size?:string){
  if(!plan||size!==plan.size)return
  const input=plan.input
  if(input.story!==text.story||input.audience!==text.audience||input.style!==text.style||
    input.layout!==text.layout||input.freedom!==text.freedom||
    (input.prefix??'')!==(text.prefix??'')||(input.cast??'')!==(text.cast??''))return
  const {book,edits}=plan
  return {...book,title:text.title.trim()||book.title,pages:book.pages.map(page=>{
    const edit=edits?.find(e=>e.num===page.num)
    return edit?{...page,prompt:edit.prompt}:page
  })}
}
const key='picture-book:family:manuscript'
const empty=():Manuscript=>({title:'',story:'',style:0,...artPreferences()})
function restore():Draft{
  try{
    const data=JSON.parse(sessionStorage.getItem(key)||'null')
    if(typeof data?.text?.title==='string'&&typeof data.text.story==='string'&&Number.isInteger(data.text.style)){
      const {text,choice,plan,submission}=data
      const valid=plan?.input&&Array.isArray(plan.book?.pages)&&plan.book.pages.length&&Array.isArray(plan.book.outline?.pages)
      return {text,choice,submission,plan:valid?plan:undefined}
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
  draft.submission=undefined
  draft.plan=undefined
  try{sessionStorage.removeItem(key)}catch{}
}
export function importStory(title:string,story:string,audience?:number){
  const changed=draft.text.story!==story
  draft.text={...draft.text,...artPreferences(),title,story,...(audience!==undefined&&{audience})}
  if(draft.choice)draft.choice={...draft.choice,size:newSize(draft.choice.size)}
  delete draft.submission
  if(changed){
    delete draft.text.cast
    delete draft.text.prefix
  }
  draft.plan=undefined
  rememberDraft()
}
