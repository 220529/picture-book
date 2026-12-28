import type {Entry,Home} from '../api'
import {shelfStatus} from '../shared/options.ts'
import {layouts,shelfPurpose} from '../shared/artPreferences.ts'
import {designing} from './bookTasks.ts'

export function labels(book:Entry){
  const layout=book.layout==='side'?'图上文下':layouts[book.layout??'']
  return [
    {name:book.style.split('，')[0],title:'插画风格 · '+book.style},
    {name:layout,title:'图文排版 · '+layout}
  ].filter(item=>item.name)
}

const timestamp=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
export function bookTime(value:string|number){
  const date=new Date(value)
  return Number.isFinite(date.getTime())?timestamp.format(date):'暂无记录'
}

export function bookSize(bytes:number|null){
  if(bytes===null)return '暂不可用'
  return bytes>0&&bytes<50000?'<0.1m':(bytes/1e6).toFixed(1)+'m'
}

type View={filter:string;purpose:string;query:string}

// 浏览和批量选择共用同一份绘本列表，书名、画风和故事来源都不影响卡片身份。
export function shelfBooks({shelf,jobs,designs}:Pick<Home,'shelf'|'jobs'|'designs'>,{filter,purpose,query}:View){
  const keyword=query.trim().toLowerCase()
  const active=new Map(jobs.map(job=>[job.id,job]))
  const sources=new Set(designs?.filter(designing).map(task=>task.source))
  const cards=shelf.map(book=>{
    const job=active.get(book.id)
    const blocked=job||book.taskState==='running'?'绘制尚未结束':sources.has(book.id)?'设计中':''
    return {book,job,blocked,status:shelfStatus(book,job)}
  }).filter(({book,status})=>(purpose==='全部用途'||purpose===shelfPurpose(book.size,book.format).name)&&
    (filter==='全部'||(filter==='可阅读'?status.read:!status.read))&&
    (!keyword||[book.title,shelfPurpose(book.size,book.format).title,...labels(book).map(t=>t.name)].some(value=>value.toLowerCase().includes(keyword))))
  return {cards,available:cards.filter(card=>!card.blocked).map(card=>card.book)}
}
