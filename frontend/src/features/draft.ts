import {isOnline,type Preview,type Drawing,type Manuscript,type Edit} from '../api/index.ts'
import {sameComposition} from '../../../shared/bookFormat.ts'

import {artPreferences,newFormat} from '../shared/artPreferences.ts'

export type PromptPlan={input:Manuscript;size?:string;format?:Drawing['format'];from:string;book:Preview;edits?:Edit[]}
export type Draft={text:Manuscript;original?:string;choice?:Drawing;plan?:PromptPlan;submission?:string}

// 保留上次成功的分镜。修改原文或美术要求时先隐藏，恢复相同设置即可继续。
export function currentPreview(plan:PromptPlan|undefined,text:Manuscript,size?:string,format?:Drawing['format']){
  if(!plan||size!==plan.size||!sameComposition(format,plan.format))return
  const input=plan.input
  if(!!input.adapt!==!!text.adapt||input.story!==text.story||input.audience!==text.audience||input.style!==text.style||
    input.layout!==text.layout||input.freedom!==text.freedom||input.targetPages!==text.targetPages||
    JSON.stringify(input.pageEnds)!==JSON.stringify(text.pageEnds)||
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
      return {text,choice,submission,original:typeof data.original==='string'?data.original:undefined,plan:valid?plan:undefined}
    }
  }catch{/* 浏览器禁用了存储时，仍能在本页制作。 */}
  return {text:empty()}
}
export const draft=restore()
export function rememberDraft(){
  try{sessionStorage.setItem(key,JSON.stringify(draft))}catch{/* 退回当前页面内存。 */}
}
export function clearDraft(){
  delete draft.original
  draft.text=empty()
  draft.choice=undefined
  draft.submission=undefined
  draft.plan=undefined
  try{sessionStorage.removeItem(key)}catch{}
}
export function importStory(title:string,story:string,audience?:number,keepOriginal=false){
  const changed=draft.text.story!==story
  draft.text={...draft.text,...artPreferences(),title,story,...(audience!==undefined&&{audience})}
  if(keepOriginal)draft.text.adapt=false
  else if(changed)delete draft.text.adapt
  if(draft.choice)draft.choice={...draft.choice,...newFormat()}
  delete draft.submission
  if(changed){
    delete draft.original
    delete draft.text.pageEnds
    delete draft.text.targetPages
    delete draft.text.cast
    delete draft.text.prefix
  }
  draft.plan=undefined
  if(isOnline())try{
    const sync='picture-book:sync:new'
    sessionStorage.setItem(sync,JSON.stringify({...JSON.parse(sessionStorage.getItem(sync)??'{}'),dirty:true}))
  }catch{}
  rememberDraft()
}
