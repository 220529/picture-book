import {useEffect,useRef,useState} from 'react'
import {Alert,App,Button,Card,Checkbox,ConfigProvider,Input,message as antMessage,Popconfirm,Select,Space,Spin,Tooltip,Typography} from 'antd'
import {DeleteOutlined,HistoryOutlined,InfoCircleOutlined,PlusOutlined,SendOutlined} from '@ant-design/icons'
import {api,reason,type ChatHistory,type ChatMessage,type ChatResult,type Home} from '../api'
import {Field,TextControls} from '../shared/Controls'
import {age,saveAge,textChoice,rememberText,type TextChoice} from '../shared/catalog'
import {draft,importStory} from './draft'
import {StorySources} from '../shared/StorySources'
import {StoryReply} from './StoryReply'
import {HistoryDrawer} from './HistoryDrawer'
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

const rewriteRequest='保留人物和主线，补足人物出场、场景转换和关键因果。对照开头讲清事情最后的结果，已有完整结局就保留，让第一次听故事的孩子不看图也能听懂。'
const ideas=[
  ['故事灵感','请给我三个不同的原创绘本书名和一句话悬念。主题是'],
  ['睡前故事','写一个安静温暖、有完整结尾的原创睡前故事，主角是'],
  ['推荐绘本','请推荐三本真实出版的绘本，列出作者与适合共读的理由。书目不确定请说明。主题是'],
  ['看看好不好画','找出最难画的一个瞬间，给出修改建议，先保留原文。'],
  ['构思一个角色','帮我构思一个令人难忘的绘本角色。它有一个小秘密，'],
  ['讲经典故事','请按当前共读年龄讲完一个完整故事，保留起因、关键转折和结局，省略独立续篇与重复细节。故事名是'],
  ['写原创故事','请写一篇有标题、有结尾的原创绘本故事，主题是'],
  ['一起改稿','请帮我改写这段故事，保留人物和主要情节，让画面更生动。\n'],
]
export function TextAI({data}:{data:Home}){
  const {modal,message}=App.useApp()
  // 删除反馈跟随对话页卸载，避免带到制作页或挡住任务提醒。
  const [feedback,feedbackHolder]=antMessage.useMessage({maxCount:1,duration:2,pauseOnHover:false})
  function removed(content:string){
    const close=feedback.success({content,onClick:()=>close()})
  }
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
  const [searchOriginal,setSearchOriginal]=useState(true)
  const [input,setInput]=useState('')
  const [error,setError]=useState('')
  const [drawer,setDrawer]=useState(false)
  const [pending,setPending]=useState<{question:string;compressing:boolean}>()
  const busy=!!pending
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
  function forgetCurrent(){
    setHistory(undefined)
    remember(undefined,'')
    if(!providerReady)setProvider(defaultGroup)
    if(!unsaved.length)setError('')
    if(sourceIndex!==undefined&&input===rewriteRequest)setInput('')
    selectStory(undefined)
  }
  async function remove(){
    if(!ref||blocked)return
    setLoading(true)
    try{
      await api('chats/remove',ref)
      forgetCurrent()
      removed('对话已删除')
    }catch(e){message.error(reason(e))}finally{setLoading(false)}
  }
  const tooLong=input.trim().length>6000
  async function send(compression?:{index:number;request:string}){
    const question=compression?.request??input.trim()
    const from=compression?.index??sourceIndex
    if(!question||question.length>6000||!available||blocked||unsaved.length)return
    setPending({question,compressing:!!compression})
    setError('')
    try{
      const result=await api<ChatResult>('chat',{...choice,audience,message:question,conversation:ref,sourceIndex:from,
        search:searchOriginal&&from===undefined})
      // 压缩直接引用所选原稿，保留用户正在编辑的输入和引用。
      if(result.history){
        if(compression)setHistory(result.history)
        else show(result.history)
      }else{
        if(!compression){setInput('');selectStory(undefined)}
        setUnsaved([{role:'user',content:question},{role:'assistant',content:result.text,title:result.title,
          sources:result.sources,searched:result.searched,sourceIndex:from}])
        setError('已收到回复，但本机未保存。请先复制需要的内容，再重新打开历史对话。')
      }
    }catch(e){setError(reason(e))}finally{setPending(undefined)}
  }
  async function useStory(title:string,body:string,keepOriginal=false){
    const changed=(draft.text.story||draft.text.title)&&(draft.text.story!==body||draft.text.title!==title)
    if(changed&&!await modal.confirm({title:'替换制作页的草稿？',content:(title?'将书名和正文替换为《'+title+'》':'将输入内容直接作为正文，书名留空')+'，保留画风和服务设置。',okText:'替换草稿',cancelText:'取消'}))return
    importStory(title,body,audience,keepOriginal)
    location.hash='new'
  }
  return <section className="writing-room">
    {feedbackHolder}
    <div className="row heading">
      <div><h1>和 AI 写故事</h1><p>说说你的想法，或贴一段故事一起改写。</p></div>
      <Space wrap>
        {active&&<Space className="chat-session"><span className="hint">{history.day}</span>
          <Popconfirm title="删除这段本机对话？" description="删除后无法恢复。未发送的文字、书稿和绘本都会保留。" okText="删除" cancelText="取消" okButtonProps={{danger:true}} onConfirm={remove}>
            <Button aria-label="删除本次对话" type="text" disabled={blocked} icon={<DeleteOutlined/>}/>
          </Popconfirm></Space>}
        <Button icon={<HistoryOutlined/>} disabled={blocked} onClick={()=>setDrawer(true)}>历史对话</Button>
        <Button type="primary" icon={<PlusOutlined/>} disabled={blocked} onClick={()=>start(available?provider:defaultGroup)}>新对话</Button>
      </Space>
    </div>
    <Card className="conversation">
      <div className="chat-toolbar">
        <ConfigProvider componentDisabled={blocked}>
          <TextControls data={data} value={choice} onChange={changeChoice}/>
          <Field label={<>共读年龄 <Tooltip title="AI 会参考年龄安排语言和篇幅，并按故事需要保留完整情节。">
            <Button type="text" size="small" aria-label="共读年龄说明" icon={<InfoCircleOutlined/>}/>
          </Tooltip></>}><Select aria-label="共读年龄" value={audience} options={data.audiences.map((label,value)=>({label,value}))}
            onChange={v=>{saveAge(v);setAge(v)}}/></Field>
        </ConfigProvider>
      </div>
      <div className="chat-feed" ref={feed} role="log" aria-label="对话记录">
        {loading?<Spin/>:!messages.length&&!busy?<div className="chat-intro">
          <img src="/logo.svg" alt=""/><h2>今天想写点什么？</h2>
          <p className="hint">输入故事名，或选一个话题，补上孩子的兴趣再发送。</p>
          <Space wrap>{ideas.map(([label,seed])=><Button key={label} disabled={!available} onClick={()=>{
            setInput(old=>seed+old);editor.current?.focus({cursor:'end'})
          }}>{label}</Button>)}</Space>
        </div>:messages.map((m,i)=>{
          if(m.role==='assistant'&&m.title)return <StoryReply key={i} story={m} messages={messages} index={i}
            age={data.audiences[audience]} audience={audience} blocked={blocked} canWrite={!blocked&&available&&!unsaved.length}
            make={useStory} compress={(index,request)=>send({index,request})} rewrite={()=>{
              selectStory(i)
              setInput(old=>old.trim()?old:rewriteRequest)
              editor.current?.focus({cursor:'all'})
            }}/>
          return <article key={i} className={'chat-turn '+m.role}>
            <div className="row"><strong>{m.role==='user'?'我':'故事助手'}</strong>
              <Typography.Text copyable={{text:m.content,tooltips:['复制','已复制']}}/></div>
            <p>{m.content}</p>
            <StorySources sources={m.sources} searched={m.searched}/>
          </article>
        })}
        {pending&&<><article className="chat-turn user"><strong>我</strong><p>{pending.question}</p></article>
          <Space role="status"><Spin size="small"/>{pending.compressing?'正在压缩原文…':'正在构思…'}</Space></>}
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
            <Button type="link" disabled={blocked} title="带到制作页并选中保留原文，此步不调用文本模型" onClick={()=>useStory('',input,true)}>用原文制作绘本</Button>:
            <span className="hint">{unsaved.length?'回复未保存':active?'已保存到本机':'对话历史保存在本机'}</span>}
            <Button type="primary" icon={<SendOutlined/>} title="Ctrl / ⌘ + Enter" onClick={()=>send()} loading={busy}
              disabled={loading||!available||!input.trim()||tooLong||!!unsaved.length}>发送</Button></div>
          <div className="row chat-search-setting">
            <Checkbox checked={searchOriginal} disabled={blocked||sourceIndex!==undefined}
              onChange={event=>setSearchOriginal(event.target.checked)}>允许联网搜索</Checkbox>
            <span className="hint">{sourceIndex!==undefined?'改写时使用已选原稿':!searchOriginal?'已关闭网页搜索':groups.find(item=>item.id===provider)?.protocol!=='responses'?
              '当前接口协议不支持网页搜索，将按模型已有知识回复':'按内容智能判断是否搜索，搜索可能增加接口用量'}</span>
          </div>
        </div>}
    </Card>
    {drawer&&<HistoryDrawer current={history} onSelect={open} onCurrentRemoved={forgetCurrent} onRemoved={removed} close={()=>setDrawer(false)}/>}
  </section>
}
