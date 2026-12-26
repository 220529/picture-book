import {useState} from 'react'
import {App,Button,Drawer,Progress,Space,Tag} from 'antd'
import {LoadingOutlined,UnorderedListOutlined} from '@ant-design/icons'
import {api,reason,type Home,type ManuscriptTask} from '../api'
import {generateFromTask,localChanges} from './manuscript'
import {UsageInfo} from '../shared/UsageInfo'
import {trialStatus} from '../shared/TrialStatus'
import {shelfStatus} from '../shared/options'

export const inProgress=(t:ManuscriptTask)=>t.state==='queued'||t.state==='running'
export function taskLabel(t:ManuscriptTask){
  if(t.state==='queued')return '等待写提示词'
  if(t.state==='failed')return '需处理'
  if(t.retrying)return '达到长度限制 · 正以 '+t.retrying+' Token 重试一次'
  if(t.state==='ready')return t.pages+' 页分镜待确认'
  return '正在写提示词 · '+Math.max(0,Math.floor((Date.now()-(t.started??t.created))/1000))+' 秒'
}
type Props={data:Home;refresh:()=>void}
export function ManuscriptRows({data,refresh,close}:{close?:()=>void}&Props){
  const {modal,message}=App.useApp()
  const [sending,setSending]=useState<string[]>([])
  async function generate(task:ManuscriptTask){
    if(sending.includes(task.id))return
    setSending(items=>[...items,task.id])
    try{
      const {id}=await generateFromTask(data,task)
      if(location.hash==='#new/'+task.id)location.hash='book/'+id
      message.success(task.adopted===task.pages?'绘本已保存到书架。':'已提交绘制，可在创作任务中查看进度。')
    }catch(e){message.error(reason(e))}finally{
      refresh()
      setSending(items=>items.filter(id=>id!==task.id))
    }
  }
  async function remove(t:ManuscriptTask){
    if(!await modal.confirm({title:'丢弃《'+t.title+'》的书稿？',content:'将删除这份书稿、参考图和分镜，无法恢复。已成书的绘本不受影响。',okText:'丢弃书稿',cancelText:'取消',okButtonProps:{danger:true}}))return
    try{
      await api('manuscripts/remove',{id:t.id,revision:t.revision})
      if(location.hash==='#new/'+t.id)location.hash='new'
      refresh()
    }catch(e){message.error(reason(e))}
  }
  return <div>{data.manuscripts.map(t=>{
    const busy=sending.includes(t.id)
    const ready=t.state==='ready'
    const drawing=ready?localChanges(t)?.choice:undefined
    const provider=data.imageProviders.find(p=>p.id===(drawing?.provider??t.provider))
    const remaining=t.pages-(t.adopted??0)
    const current=location.hash==='#new/'+t.id
    const check=()=>{
      close?.()
      if(current)document.getElementById(ready?'preview':'story-planning')?.scrollIntoView({block:ready?'start':'center'})
    }
    return <div className="row task-entry" key={t.id}>
      <div><h3>{t.title}</h3><div className="hint">
        <Tag color={inProgress(t)?'processing':ready?'success':'warning'}>{taskLabel(t)}</Tag>
        {new Date(t.created).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}
      </div></div>
      <Space wrap size={6} className="task-actions">
        {!inProgress(t)&&<Button disabled={busy} type="text" size="small" onClick={()=>remove(t)}>丢弃</Button>}
        <Button disabled={busy} size="small" href={'#new/'+t.id} onClick={check}>
          {ready?'检查提示词':inProgress(t)?'查看进度':'继续制作'}
        </Button>
        {ready&&provider&&<>
          <Button type="primary" size="small" loading={busy} onClick={()=>generate(t)}>
            {remaining?'生成绘本':'保存绘本'}
          </Button>
          {remaining>0&&<UsageInfo>使用「{provider.name}」的 {drawing?.model??t.model} 绘制 {remaining} 页。
            {!!t.adopted&&'复用已采用的 '+t.adopted+' 页。'}沿用书稿的提示词、画幅、画质和角色参考设置。
          </UsageInfo>}
        </>}
      </Space>
    </div>
  })}</div>
}
export function Tasks({data,refresh}:Props){
  const [open,show]=useState(false)
  const {jobs,shelf,manuscripts,tests=[]}=data
  const count=(state:ManuscriptTask['state'])=>manuscripts.filter(t=>t.state===state).length
  const inactive=shelf.filter(b=>!jobs.some(job=>job.id===b.id)&&b.taskState)
  const issues=inactive.filter(b=>b.reviewCount||b.exportPending||b.errors||b.taskState==='interrupted'||b.taskState==='failed')
  const needsAction=count('failed')+issues.length
  const info=[count('running')&&'写提示词 '+count('running'),count('queued')&&'排队 '+count('queued'),
    tests.length&&'试画中 '+tests.length,jobs.length&&'绘制中 '+jobs.length,count('ready')&&'待确认 '+count('ready'),needsAction&&'需处理 '+needsAction].filter(Boolean)
  const close=()=>show(false)
  const recent=inactive.filter(b=>!issues.includes(b)).slice(0,5)
  return <>
    <Button className="task-link" aria-label="创作任务" onClick={()=>{show(true);refresh()}}
      icon={jobs.length||tests.length||manuscripts.some(inProgress)?<LoadingOutlined/>:<UnorderedListOutlined/>}>
      {info.length?info.join(' · '):'创作任务'}
    </Button>
    <Drawer open={open} title="创作任务" onClose={close} size={440} extra={<Button type="primary" href="#new" onClick={close}>另做一本</Button>}>
      {!!manuscripts.length&&<><h2>书稿</h2><ManuscriptRows data={data} refresh={refresh} close={close}/></>}
      {!!tests.length&&<h2 className="task-title">试画中</h2>}
      {tests.map(test=><div className="task-entry" key={test.providerId}>
        <h3>{test.model}</h3><p className="hint">{trialStatus(test)}</p>
      </div>)}
      {!!jobs.length&&<h2 className="task-title">绘制中</h2>}
      {jobs.map(j=>{
        const book=shelf.find(b=>b.id===j.id)
        return <div className="task-entry" key={j.id}><div className="row">
          <h3>{book?.title||'绘本'}</h3><Button href={'#book/'+j.id} size="small" onClick={close}>查看绘本</Button></div>
          <p className="hint">{book?.style.split('，')[0]} · {j.paused?'等待已发请求':j.active.length?'绘制中':'排队中'} · 本次完成 {j.done} / {j.total} 页</p>
          <Progress size="small" percent={Math.floor(100*j.done/j.total)} showInfo={false}/>
        </div>
      })}
      {[issues,recent].map((items,i)=>items.length>0&&<div key={i}>
        <h2 className="task-title">{i?'最近的绘本':'需要处理的绘本'}</h2>
        {items.map(b=><div key={b.id} className="row task-entry">
        <div><h3>{b.title}</h3><p className="hint">{b.style.split('，')[0]} · {shelfStatus(b).state}</p></div>
        <Button size="small" href={'#book/'+b.id} onClick={close}>查看绘本</Button>
        </div>)}
      </div>)}
      {!recent.length&&!info.length&&<p className="hint">还没有任务。提交故事后，可以在这里看进度。</p>}
    </Drawer>
  </>
}
