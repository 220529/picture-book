import {useEffect,useRef,useState} from 'react'
import {Alert,App,Button,Card,ConfigProvider,Drawer,Empty,Input,Popconfirm,Select,Space,Spin,Typography} from 'antd'
import {BookOutlined,DeleteOutlined,HistoryOutlined,PlusOutlined,SendOutlined} from '@ant-design/icons'
import {api,reason,type ChatHistory,type ChatMessage,type ChatResult,type Home} from '../api'
import {Field,TextControls} from '../shared/Controls'
import {age,saveAge,textChoice,rememberText,type TextChoice} from '../shared/catalog'
import {draft,importStory} from './draft'
import './chat.css'

const pointer='picture-book:family:last-chat'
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
        result.sessions.map(item=><Button type="text" className="history-entry" aria-current={item.id===current?.active?.id}
          key={item.id} onClick={()=>onSelect(result.day,item.id)}>
          <strong>{item.title}</strong><span>{new Date(item.updated).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</span>
        </Button>):<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="这一天还没有对话"/>}
      <p className="hint">按对话开始日期保存在这台电脑上。续聊会接着原来的记录。</p>
    </div>
  </Drawer>
}

const rewriteRequest='保留人物和主线，补足人物出场、场景转换和关键因果。对照开头讲清事情最后的结果，已有完整结局就保留，让第一次听故事的孩子不看图也能听懂。'
const ideas=[
  ['故事灵感','请给我三个不同的原创绘本书名和一句话悬念。主题是'],
  ['睡前故事','写一个安静温暖、有完整结尾的原创睡前故事，主角是'],
  ['推荐绘本','请推荐三本真实出版的绘本，列出作者与适合共读的理由。书目不确定请说明。主题是'],
  ['看看好不好画','找出最难画的一个瞬间，给出修改建议，先保留原文。'],
  ['构思一个角色','帮我构思一个令人难忘的绘本角色。它有一个小秘密，'],
  ['讲经典故事','请尽量贴近原版，完整讲述这个故事，保留原有细节、情节顺序和结局。故事名是'],
  ['写原创故事','请写一篇有标题、有结尾的原创绘本故事，主题是'],
  ['一起改稿','请帮我改写这段故事，保留人物和主要情节，让画面更生动。\n'],
]
export function TextAI({data}:{data:Home}){
  const {modal,message}=App.useApp()
  const groups=data.textProviders.filter(g=>g.model&&!g.issue&&!g.needsKey)
  const [choice,setChoice]=useState(()=>textChoice(data,'chat'))
  const [audience,setAge]=useState(()=>age(data))
  const provider=choice.textProvider
  const defaultGroup=textChoice(data,'chat').textProvider
  function setProvider(id:string){
    setChoice(old=>old.textProvider===id?old:textChoice(data,'chat',id))
  }
  const [history,setHistory]=useState<ChatHistory>()
  const [unsaved,setUnsaved]=useState<ChatMessage[]>([])
  const [sourceIndex,selectStory]=useState<number>()
  const [input,setInput]=useState('')
  const [error,setError]=useState('')
  const [drawer,setDrawer]=useState(false)
  const [busy,setBusy]=useState(false)
  const [loading,setLoading]=useState(true)
  const feed=useRef<HTMLDivElement>(null)
  const editor=useRef<React.ComponentRef<typeof Input.TextArea>>(null)
  const active=history?.active
  const ref=active&&{day:history.day,id:active.id,revision:active.messages.length}
  const providerReady=groups.some(g=>g.id===provider)
  const available=!!choice.textModel&&providerReady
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
    selectStory(undefined)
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
  async function changeChoice(next:TextChoice){
    if(provider!==next.textProvider&&(active||unsaved.length)){
      if(!await canLeave())return
      show(undefined,next.textProvider)
    }
    setChoice(next)
    rememberText('chat',next)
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
  const tooLong=input.trim().length>6000
  async function send(){
    const question=input.trim()
    if(!question||tooLong||!available||blocked||unsaved.length)return
    setBusy(true)
    setError('')
    try{
      const result=await api<ChatResult>('chat',{...choice,audience,message:question,conversation:ref,sourceIndex})
      if(result.history)show(result.history)
      else{
        setInput('')
        selectStory(undefined)
        setUnsaved([{role:'user',content:question},{role:'assistant',content:result.text,title:result.title}])
        setError('已收到回复，但本机未保存。请先复制需要的内容，再重新打开历史对话。')
      }
    }catch(e){setError(reason(e))}finally{setBusy(false)}
  }
  async function useStory(title:string,body:string){
    const changed=(draft.text.story||draft.text.title)&&(draft.text.story!==body||draft.text.title!==title)
    if(changed&&!await modal.confirm({title:'替换制作页的草稿？',content:(title?'将书名和正文替换为《'+title+'》':'将输入内容直接作为正文，书名留空')+'，保留画风和服务设置。',okText:'替换草稿',cancelText:'取消'}))return
    importStory(title,body,audience)
    location.hash='new'
  }
  return <section className="writing-room">
    <div className="row heading">
      <div><h1>和 AI 写故事</h1><p>说说你的想法，或贴一段故事一起改写。</p></div>
      <Space wrap>
        {active&&<Space className="chat-session"><span className="hint">{history.day}</span>
          <Popconfirm title="删除这段本机对话？" description="已制作的绘本会保留。" okText="删除" cancelText="取消" okButtonProps={{danger:true}} onConfirm={remove}>
            <Button aria-label="删除本次对话" type="text" disabled={blocked||!!unsaved.length||!!input.trim()} icon={<DeleteOutlined/>}/>
          </Popconfirm></Space>}
        <Button icon={<HistoryOutlined/>} disabled={blocked} onClick={()=>setDrawer(true)}>历史对话</Button>
        <Button type="primary" icon={<PlusOutlined/>} disabled={blocked} onClick={()=>start(available?provider:defaultGroup)}>新对话</Button>
      </Space>
    </div>
    <Card className="conversation">
      <div className="chat-toolbar">
        <ConfigProvider componentDisabled={blocked}>
          <TextControls data={data} value={choice} onChange={changeChoice}/>
          <Field label="共读年龄"><Select aria-label="共读年龄" value={audience} options={data.audiences.map((label,value)=>({label,value}))}
            onChange={v=>{saveAge(v);setAge(v)}}/></Field>
        </ConfigProvider>
      </div>
      <div className="chat-feed" ref={feed} role="log" aria-label="对话记录">
        {loading?<Spin/>:!messages.length&&!busy?<div className="chat-intro">
          <img src="/logo.svg" alt=""/><h2>今天想写点什么？</h2>
          <p className="hint">先选一个话题，补上孩子的兴趣再发送。书名推荐未联网核实。</p>
          <Space wrap>{ideas.map(([label,seed])=><Button key={label} disabled={!available} onClick={()=>{
            setInput(old=>seed+old);editor.current?.focus({cursor:'end'})
          }}>{label}</Button>)}</Space>
        </div>:messages.map((m,i)=>{
          const story=m.role==='assistant'&&m.title
          return <article key={i} className={'chat-turn '+m.role+(story?' manuscript-reply':'')}>
            <div className="row"><strong>{m.role==='user'?'我':'故事助手'}</strong>
              <Typography.Text copyable={{text:story?story+'\n\n'+m.content:m.content,tooltips:['复制','已复制']}}/></div>
            {story&&<h2>{story}</h2>}
            <p>{m.content}</p>
            {story&&<Space wrap><Button type="primary" icon={<BookOutlined/>}
              disabled={blocked} onClick={()=>useStory(story,m.content)}>用这个故事制作绘本</Button>
              {m.content.length>6000&&<p className="hint">正文超过 6000 字，可在制作页按章节分册。</p>}
              <Button disabled={blocked||!available||!!unsaved.length} onClick={()=>{
                selectStory(i)
                setInput(old=>old.trim()?old:rewriteRequest)
                editor.current?.focus({cursor:'all'})
              }}>改写这版</Button>
            </Space>}
          </article>
        })}
        {busy&&<><article className="chat-turn user"><strong>我</strong><p>{input.trim()}</p></article>
          <Space role="status"><Spin size="small"/>正在构思…</Space></>}
      </div>
      {error&&<Alert type="error" showIcon title={error}/>}
      {!groups.length?<Alert type="info" title={<span>可随时查看历史。<a href="#settings/text">配置文本模型</a> 后开始写作。</span>}/>:
        !providerReady&&active?<Alert type="info" title="原分组暂不可用。选择其他分组会开始新对话。"/>:
        <div className="composer">
          {sourceIndex!==undefined&&<div className="row"><span className="hint">改写第 {Math.floor(sourceIndex/2)+1} 轮《{messages[sourceIndex]?.title}》 · 原稿保留</span>
            <Button size="small" type="text" disabled={blocked} onClick={()=>{
              selectStory(undefined)
              if(input===rewriteRequest)setInput('')
            }}>取消引用</Button></div>}
          <Input.TextArea ref={editor} aria-label="聊天内容" placeholder={busy?'等待回复…':'说说你的想法，或者贴一段想改写的故事'}
            value={busy?'':input} disabled={blocked||!!unsaved.length} autoSize={{minRows:2,maxRows:7}} variant="borderless"
            onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}
            onChange={e=>setInput(e.target.value)}/>
          {tooLong&&<p className="error">全文已保留。每条消息最多 6000 字，请分段发送。</p>}
          <div className="row">{input.trim()&&sourceIndex===undefined&&!unsaved.length?
            <Button type="link" disabled={blocked} title="直接带到制作页，不发送给文本模型" onClick={()=>useStory('',input)}>用原文制作绘本</Button>:
            <span className="hint">{unsaved.length?'回复未保存':active?'已保存到本机':'对话历史保存在本机'}</span>}
            <Button type="primary" icon={<SendOutlined/>} title="Ctrl / ⌘ + Enter" onClick={send} loading={busy}
              disabled={loading||!available||!input.trim()||tooLong||!!unsaved.length}>发送</Button></div>
        </div>}
    </Card>
    {drawer&&<History current={history} onSelect={open} close={()=>setDrawer(false)}/>}
  </section>
}
