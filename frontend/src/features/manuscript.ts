import {api,isOnline,type Drawing,type Home,type Manuscript,type ManuscriptTask} from '../api/index.ts'
import {sceneChoice} from '../shared/scenePreference.ts'
import {drawIssue} from '../shared/options.ts'
import {currentPreview,type Draft,type PromptPlan} from './draft.ts'
import {storyNeedsReview} from '../../../shared/storyReview.ts'
import type {TextChoice} from '../shared/catalog'

export type PageTrial={ticket:string;num:number;adopted:number;model:string;provider:string;size?:string;quality?:string}
export type Stored=Draft & {trials?:PageTrial[];task:ManuscriptTask;reference?:string;error?:string;target:TextChoice}
export const cacheKey=(id:string)=>'picture-book:edit:'+id

// 从书架、任务抽屉或制作页打开同一份书稿，都要保留当前标签页尚未提交的修改。
export function localChanges(task:ManuscriptTask):Draft|undefined{
  try{
    const cached=JSON.parse(sessionStorage.getItem(cacheKey(task.id))||'null')
    const pending=isOnline()&&JSON.parse(sessionStorage.getItem('picture-book:sync:'+task.id)??'{}').dirty
    if((cached?.revision===task.revision||pending)&&cached?.text&&cached.choice)return {text:cached.text,choice:cached.choice,original:cached.original}
  }catch{}
}

export async function openManuscript(id:string){
  const saved=await api<Stored>('manuscripts/open',{id})
  return {...saved,...localChanges(saved.task)}
}

type Creation={
  text:Manuscript;drawing:Drawing;plan:PromptPlan;draw:boolean;reference?:string
  scratchToken?:string;adopted:PageTrial[];manuscript?:{id:string;revision:number}
}
export async function createBook(data:Home,{text,drawing,plan,draw,reference,adopted,manuscript,scratchToken}:Creation){
  const preview=currentPreview(plan,text,drawing.size,drawing.format)
  if(!preview)throw Error('书稿或画幅有改动，请先打开书稿检查分镜。')
  if(storyNeedsReview(preview))throw Error('请打开书稿，先检查故事的开头、衔接和结尾。')
  const group=data.imageProviders.find(p=>p.id===drawing.provider)
  if(draw){
    const issue=drawIssue(group,drawing,data.drawLimits.max)
    if(issue)throw Error(issue+' 请打开书稿检查图片设置。')
  }
  const useScenes=draw&&adopted.length<preview.pages.length?sceneChoice(group,drawing.model):undefined
  const selection=group&&drawing.model.trim()&&drawing.concurrency?drawing:undefined
  const {id}=await api<{id:string}>('create',{...text,size:drawing.size,format:drawing.format,...selection,count:preview.pages.length,
    draw,reference,useScenes,scratchToken,adopted:adopted.map(t=>t.ticket),manuscript,edits:plan.edits,outline:preview.outline})
  if(manuscript)try{sessionStorage.removeItem(cacheKey(manuscript.id))}catch{}
  return {id,selection}
}

export async function generateFromTask(data:Home,task:ManuscriptTask){
  const {id,revision}=task
  const saved=await openManuscript(id)
  if(task.state!=='ready'||saved.task.state!=='ready'||revision!==saved.task.revision||
    !saved.plan||!saved.choice||saved.plan.book.pages.length!==task.pages)
    throw Error('书稿状态已变化，请刷新后检查分镜。')
  const adopted=saved.trials?.filter(t=>t.adopted)??[]
  return createBook(data,{text:saved.text,drawing:saved.choice,plan:saved.plan,draw:true,reference:saved.reference,
    adopted,manuscript:{id,revision}})
}
