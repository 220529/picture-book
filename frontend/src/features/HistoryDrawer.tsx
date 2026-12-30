import {useEffect,useState} from 'react'
import {Alert,App,Button,Drawer,Empty,Select,Spin,Tooltip} from 'antd'
import {DeleteOutlined} from '@ant-design/icons'
import {api,reason,type ChatHistory,type ChatSession} from '../api'

type Props={
  current?:ChatHistory
  onSelect:(day:string,id:string)=>void
  onCurrentRemoved:()=>void
  onRemoved:(content:string)=>void
  close:()=>void
}
type ClearPreview={days:string[];count:number;revision:string}
const time=(updated:number)=>new Date(updated).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})

export function HistoryDrawer({current,onSelect,onCurrentRemoved,onRemoved,close}:Props){
  const {message,modal}=App.useApp()
  const [query,load]=useState<{day?:string}>({day:current?.active&&current.day})
  const [days,setDays]=useState<string[]>([])
  const [result,setResult]=useState<ChatHistory>()
  const [error,setError]=useState('')
  const [pending,setPending]=useState(false)
  useEffect(()=>{
    let stale=false
    setError('')
    setResult(undefined)
    api<ChatHistory>('chats',{...query,id:''}).then(value=>{
      if(stale)return
      setDays(value.days)
      if(query.day&&value.days.length&&!value.days.includes(query.day))load({})
      else setResult(value)
    }).catch(async e=>{
      if(stale)return
      setError(reason(e))
      const index=await api<{days:string[]}>('chats',{indexOnly:true}).catch(()=>undefined)
      if(!stale&&index)setDays(index.days)
    })
    return ()=>{stale=true}
  },[query])

  async function remove(target:ChatSession|'day'|'all'){
    if(pending||!result)return
    const {day}=result
    setPending(true)
    const key='history-removal'
    const confirmRemoval=(title:string,okText:string)=>modal.confirm({
      title,content:'删除后无法恢复。未发送的文字、书稿和绘本都会保留。',
      okText,cancelText:'取消',focusable:{autoFocusButton:'cancel'},okButtonProps:{danger:true}
    })
    try{
      if(typeof target==='object'){
        if(!await confirmRemoval('删除 '+time(target.updated)+' 的对话「'+target.title+'」？','删除对话'))return
        await api('chats/remove',{day,id:target.id,revision:target.revision})
        if(day===current?.day&&target.id===current.active?.id)onCurrentRemoved()
        onRemoved('对话已删除')
        load(result.sessions.length>1?{day}:{})
      }else{
        const selection=target==='day'?{scope:target,day}:{scope:target}
        const preview=await api<ClearPreview>('chats/clear-preview',selection)
        const range=target==='day'?'清空 '+day+' 的 '+preview.count+' 段对话？':
          '清空全部历史对话？共 '+preview.days.length+' 天、'+preview.count+' 段'
        if(!await confirmRemoval(range,target==='day'?'清空当天':'清空全部'))return
        const {removed,remaining}=await api<{removed:string[];remaining:number}>('chats/clear',{...selection,revision:preview.revision})
        if(current?.active&&removed.includes(current.day))onCurrentRemoved()
        if(remaining)message.warning({key,content:'已清空 '+removed.length+' 天，还有 '+remaining+' 天未清空，请检查本机目录权限。'})
        else onRemoved('已清空 '+preview.count+' 段对话')
        load({})
      }
    }catch(e){
      message.error({key,content:reason(e)})
      load({day})
    }finally{setPending(false)}
  }

  return <Drawer open title="历史对话" onClose={()=>{if(!pending)close()}} size={400}
    footer={days.length>0&&<Button block danger icon={<DeleteOutlined/>} disabled={pending||!result}
      onClick={()=>remove('all')}>清空全部对话</Button>}>
    <div className="history-list">
      {!!days.length&&<div className="history-date">
        <Select aria-label="对话日期" value={query.day??result?.day} disabled={pending} onChange={day=>load({day})}
          options={days.map(value=>({value,label:value}))}/>
        <Button type="text" danger disabled={pending||!result?.sessions.length} onClick={()=>remove('day')}>清空当天</Button>
      </div>}
      {error?<Alert type="error" title={error}/>:!result?<Spin/>:result.sessions.length?
        result.sessions.map(item=><div className="history-row" key={item.id}>
          <Button type="text" className="history-entry" aria-current={item.id===current?.active?.id}
            disabled={pending} onClick={()=>onSelect(result.day,item.id)}>
            <strong>{item.title}</strong><span>{time(item.updated)}</span>
          </Button>
          <Tooltip title="删除对话"><Button type="text" danger aria-label={'删除对话 '+item.title}
            icon={<DeleteOutlined/>} disabled={pending} onClick={()=>remove(item)}/></Tooltip>
        </div>):<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无历史对话"/>}
      {!!days.length&&<p className="hint">按对话开始日期保存在本机。跨天续聊仍归在开始那天。</p>}
    </div>
  </Drawer>
}
