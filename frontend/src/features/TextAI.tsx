import {useEffect,useRef,useState} from 'react'
import {Alert,App,Button,Card,Drawer,Empty,Input,Popconfirm,Select,Space,Spin,Typography} from 'antd'
import {BookOutlined,DeleteOutlined,HistoryOutlined,PlusOutlined,SendOutlined} from '@ant-design/icons'
import {api,reason,type ChatHistory,type ChatMessage,type ChatResult,type Home} from '../api'
import {draft,importStory} from './draft'
import './chat.css'

const pointer='picture-book:last-chat'
function selection(){
  try{
    const saved=JSON.parse(sessionStorage.getItem(pointer)||'{}')
    return {day:saved.day,id:saved.id}
  }catch{return {}}
}
function remember(day?:string,id?:string){
  try{sessionStorage.setItem(pointer,JSON.stringify({day,id}))}catch{}
}

function History({current,onSelect,close}:{current?:ChatHistory;onSelect:(day:string,id:string)=>void;close:()=>void}){
  const [day,setDay]=useState(current?.day)
  const [days,setDays]=useState(current?.days??[])
  const [result,setResult]=useState<ChatHistory>()
  const [error,setError]=useState('')
  useEffect(()=>{
    let stale=false
    setError('')
    setResult(undefined)
    api<ChatHistory>('chats',{day,id:''}).then(value=>{
      if(!stale){setResult(value);setDays(value.days)}
    }).catch(async e=>{
      if(stale)return
      setError(reason(e))
      const index=await api<{days:string[]}>('chats',{indexOnly:true}).catch(()=>undefined)
      if(!stale&&index)setDays(index.days)
    })
    return ()=>{stale=true}
  },[day])
  return <Drawer open title="历史对话" onClose={close} size={360}>
    <div className="history-list">
      {!!days.length&&<Select aria-label="对话日期" value={day??result?.day} onChange={setDay}
        options={days.map(value=>({value,label:value}))}/>}
      {error?<Alert type="error" title={error}/>:!result?<Spin/>:result.sessions.length?
        result.sessions.map(item=><button type="button" className="history-entry" aria-current={item.id===current?.active?.id}
          key={item.id} onClick={()=>onSelect(result.day,item.id)}>
          <strong>{item.title}</strong><span>{new Date(item.updated).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</span>
        </button>):<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="这一天还没有对话"/>}
      <p className="hint">按对话开始日期保存在这台电脑上。续聊会接着原来的记录。</p>
    </div>
  </Drawer>
}

const ideas=[
  ['构思一个角色','帮我构思一个令人难忘的绘本角色。它有一个小秘密，'],
  ['写一篇故事','请写一篇有标题、有结尾的原创绘本故事，主题是'],
  ['一起改稿','请帮我改写这段故事，保留人物和主要情节，让画面更生动。\n'],
]
export function TextAI({data}:{data:Home}){
  const {modal,message}=App.useApp()
  const groups=data.textProviders.filter(g=>g.model&&!g.issue&&!g.needsKey)
  const defaultGroup=(groups.find(g=>g.current)??groups[0])?.id
  const [provider,setProvider]=useState(defaultGroup)
  const [history,setHistory]=useState<ChatHistory>()
  const [unsaved,setUnsaved]=useState<ChatMessage[]>([])
  const [input,setInput]=useState('')
  const [error,setError]=useState('')
  const [drawer,setDrawer]=useState(false)
  const [busy,setBusy]=useState(false)
  const [loading,setLoading]=useState(true)
  const feed=useRef<HTMLDivElement>(null)
  const editor=useRef<React.ComponentRef<typeof Input.TextArea>>(null)
  const active=history?.active
  const ref=active&&{day:history.day,id:active.id,revision:active.messages.length}
  const available=groups.some(g=>g.id===provider)
  const messages=[...(active?.messages??[]),...unsaved]
  const blocked=busy||loading
  useEffect(()=>{
    let stale=false
    api<ChatHistory>('chats',selection()).then(value=>{
      if(stale)return
      setHistory(value)
      if(value.active)setProvider(value.active.provider)
    }).catch(e=>{if(!stale)setError(reason(e))}).finally(()=>{if(!stale)setLoading(false)})
    return ()=>{stale=true}
  },[])
  useEffect(()=>{
    if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
  },[active,unsaved,busy])
  async function canLeave(){
    if(!input.trim()&&!unsaved.length)return true
    return await modal.confirm({title:'离开当前对话？',content:unsaved.length?'未保存的回复将丢失，请先复制。':'还没发送的内容将被清空。',okText:'离开',cancelText:'继续编辑'})
  }
  function show(value?:ChatHistory,next=defaultGroup){
    setHistory(value)
    setProvider(value?.active?.provider??next)
    setError('')
    setInput('')
    setUnsaved([])
    setDrawer(false)
    remember(value?.day,value?.active?.id??'')
  }
  async function open(day:string,id:string){
    if(blocked||!await canLeave())return
    setLoading(true)
    try{show(await api<ChatHistory>('chats',{day,id}))}
    catch(e){message.error(reason(e))}finally{setLoading(false)}
  }
  async function start(next=defaultGroup){
    if(blocked||!await canLeave())return
    show(undefined,next)
    editor.current?.focus()
  }
  async function remove(){
    if(!ref||blocked)return
    setLoading(true)
    try{
      await api('chats/remove',ref)
      show()
      message.success('对话已删除')
    }catch(e){message.error(reason(e))}finally{setLoading(false)}
  }
  async function send(){
    const question=input.trim()
    if(!question||!available||blocked||unsaved.length)return
    setBusy(true)
    setError('')
    try{
      const result=await api<ChatResult>('chat',{textProvider:provider,message:question,conversation:ref})
      if(result.history)show(result.history)
      else{
        setInput('')
        setUnsaved([{role:'user',content:question},{role:'assistant',content:result.text,title:result.title}])
        setError('已收到回复，但本机未保存。请先复制需要的内容，再重新打开历史对话。')
      }
    }catch(e){setError(reason(e))}finally{setBusy(false)}
  }
  async function useStory(title:string,body:string){
    const changed=(draft.text.story||draft.text.title)&&(draft.text.story!==body||draft.text.title!==title)
    if(changed&&!await modal.confirm({title:'替换制作页的草稿？',content:'将书名和正文替换为《'+title+'》，保留画风和服务设置。',okText:'替换草稿',cancelText:'取消'}))return
    if(draft.text.story!==body||draft.text.title!==title)importStory(title,body)
    location.hash='new'
  }
  return <section className="writing-room">
    <div className="row heading">
      <div><h1>文本 AI</h1><p>从一个念头开始，写成可以翻阅的故事。</p></div>
      <Space wrap>
        <Button icon={<HistoryOutlined/>} disabled={blocked} onClick={()=>setDrawer(true)}>历史对话</Button>
        <Button icon={<PlusOutlined/>} disabled={blocked} onClick={()=>start(available?provider:defaultGroup)}>新对话</Button>
      </Space>
    </div>
    <Card className="conversation">
      <div className="row chat-toolbar">
        <Select aria-label="文本模型" disabled={blocked||!groups.length} value={available?provider:undefined}
          placeholder={active?'原分组不可用':'选择文本模型'} options={groups.map(g=>({value:g.id,label:g.name+' · '+g.model}))}
          onChange={next=>active||unsaved.length?start(next):setProvider(next)}/>
        {active&&<Space><span className="hint">{history.day}</span>
          <Popconfirm title="删除这段本机对话？" description="已制作的绘本会保留。" okText="删除" cancelText="取消" okButtonProps={{danger:true}} onConfirm={remove}>
            <Button aria-label="删除本次对话" type="text" disabled={blocked||!!unsaved.length||!!input.trim()} icon={<DeleteOutlined/>}/>
          </Popconfirm></Space>}
      </div>
      <div className="chat-feed" ref={feed} role="log" aria-label="对话记录">
        {loading?<Spin/>:!messages.length&&!busy?<div className="chat-intro">
          <img src="/logo.svg" alt=""/><h2>今天想写点什么？</h2>
          <p className="hint">可以先聊角色和情节，写成故事后再去配图。</p>
          <Space wrap>{ideas.map(([label,seed])=><Button key={label} disabled={!available} onClick={()=>{
            setInput(old=>(seed+old).slice(0,6000));editor.current?.focus({cursor:'end'})
          }}>{label}</Button>)}</Space>
        </div>:messages.map((m,i)=>{
          const story=m.role==='assistant'&&m.title
          return <article key={i} className={'chat-turn '+m.role+(story?' manuscript-reply':'')}>
            <div className="row"><strong>{m.role==='user'?'我':'故事助手'}</strong>
              <Typography.Text copyable={{text:story?story+'\n\n'+m.content:m.content,tooltips:['复制','已复制']}}/></div>
            {story&&<h2>{story}</h2>}
            <p>{m.content}</p>
            {story&&(m.content.length<=6000?<Button type="primary" icon={<BookOutlined/>}
              disabled={blocked} onClick={()=>useStory(story,m.content)}>用这个故事制作绘本</Button>:
              <p className="hint">正文超过 6000 字，可以请助手缩写或分册。</p>)}
          </article>
        })}
        {busy&&<><article className="chat-turn user"><strong>我</strong><p>{input.trim()}</p></article>
          <Space role="status"><Spin size="small"/>正在构思…</Space></>}
      </div>
      {error&&<Alert type="error" showIcon title={error}/>}
      {!groups.length?<Alert type="info" title={<span>可随时查看历史。<a href="#settings">配置文本模型</a> 后开始写作。</span>}/>:
        !available&&active?<Alert type="info" title="原分组暂不可用。选择其他分组会开始新对话。"/>:
        <div className="composer">
          <Input.TextArea ref={editor} aria-label="聊天内容" placeholder={busy?'等待回复…':'说说你的想法，或者贴一段想改写的故事'}
            value={busy?'':input} disabled={blocked||!!unsaved.length} maxLength={6000} autoSize={{minRows:2,maxRows:7}} variant="borderless"
            onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}
            onChange={e=>setInput(e.target.value)}/>
          <div className="row"><span className="hint">{unsaved.length?'回复未保存':active?'已保存到本机':'对话历史保存在本机'}</span>
            <Button type="primary" icon={<SendOutlined/>} title="Ctrl / ⌘ + Enter" onClick={send} loading={busy}
              disabled={loading||!available||!input.trim()||!!unsaved.length}>发送</Button></div>
        </div>}
    </Card>
    {drawer&&<History current={history} onSelect={open} close={()=>setDrawer(false)}/>}
  </section>
}
