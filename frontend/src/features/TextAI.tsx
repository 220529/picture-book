import {useEffect,useRef,useState} from 'react'
import {Alert,App,Button,Card,Checkbox,ConfigProvider,Dropdown,Input,message as antMessage,Popconfirm,Select,Space,Spin,Tooltip,Typography} from 'antd'
import {DeleteOutlined,HistoryOutlined,InfoCircleOutlined,PlusOutlined,SendOutlined,SettingOutlined} from '@ant-design/icons'
import {api,isOnline,reason,type ChatHistory,type ChatMessage,type ChatResult,type Home} from '../api'
import {TextControls} from '../shared/Controls'
import {age,saveAge,textChoice,rememberText,type TextChoice} from '../shared/catalog'
import {draft,importStory} from './draft'
import {StorySources} from '../shared/StorySources'
import {hasStoryText} from '../shared/storyText'
import {StoryReply} from './StoryReply'
import {writingHint} from '../../../shared/storyLength'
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
const titles=['三只小猪','龟兔赛跑','小红帽']
const ideas=[
  ['按主题推荐','请推荐三本真实出版的绘本，列出作者与适合共读的理由。书目不确定请说明。主题是'],
  ['写新故事','请写一篇有标题、有结尾的原创绘本故事，主题是'],
  ['改写故事','请帮我改写这段故事，保留人物和主要情节，让画面更生动。\n'],
  ['找灵感','请给我三个不同的原创绘本书名和一句话悬念。主题是'],
  ['写睡前故事','写一个安静温暖、有完整结尾的原创睡前故事，主角是'],
  ['设计角色','帮我构思一个令人难忘的绘本角色。它有一个小秘密，'],
  ['看看好不好画','找出最难画的一个瞬间，给出修改建议，先保留原文。\n']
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
  const [settings,setSettings]=useState(false)
  const [drawer,setDrawer]=useState(false)
  const [pending,setPending]=useState<{question:string;compressing:boolean}>()
  const busy=!!pending
  const [loading,setLoading]=useState(true)
  const feed=useRef<HTMLDivElement>(null)
  const editor=useRef<React.ComponentRef<typeof Input.TextArea>>(null)
  const active=history?.active
  const ref=active&&{day:history.day,id:active.id,revision:active.messages.length}
  const group=groups.find(g=>g.id===provider)
  const providerReady=!!group
  const canSearch=group?.protocol==='responses'&&sourceIndex===undefined
  const available=!!choice.textModel&&providerReady
  const showSettings=settings||(!available&&groups.length>0)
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
    setSettings(true)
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
  function fill(seed:string){
    setInput(seed)
    editor.current?.focus({cursor:'end'})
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
          storyMode:result.storyMode,sources:result.sources,searched:result.searched,sourceIndex:from}])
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
      <div><h1>找故事</h1><p>输入书名或故事名，AI 会按孩子的年龄来讲。</p></div>
      <Space wrap>
        {active&&<Space className="chat-session"><span className="hint">{history.day}</span>
          <Popconfirm title={isOnline()?'删除这段对话？':'删除这段本机对话？'} description="删除后无法恢复。未发送的文字、书稿和绘本都会保留。" okText="删除" cancelText="取消" okButtonProps={{danger:true}} onConfirm={remove}>
            <Button aria-label="删除本次对话" type="text" disabled={blocked} icon={<DeleteOutlined/>}/>
          </Popconfirm></Space>}
        <Button icon={<HistoryOutlined/>} disabled={blocked} onClick={()=>setDrawer(true)}>历史对话</Button>
        <Button type="primary" icon={<PlusOutlined/>} disabled={blocked} onClick={()=>start(available?provider:defaultGroup)}>新对话</Button>
      </Space>
    </div>
    <Card className="conversation">
      <div className="chat-toolbar">
        <ConfigProvider componentDisabled={blocked}>
          <div className="row">
            <Space size={4}>
              <strong>共读年龄</strong>
              <Tooltip title={writingHint(audience)+' 想听某个版本或指定字数，直接写在消息里。'}>
                <Button type="text" size="small" aria-label="共读年龄说明" icon={<InfoCircleOutlined/>}/>
              </Tooltip>
              <Select aria-label="共读年龄" value={audience} options={data.audiences.map((label,value)=>({label,value}))}
                onChange={v=>{saveAge(v);setAge(v)}}/>
            </Space>
            {!!groups.length&&<div className="chat-model">
              {available&&<span className="hint">{group?.name}{!isOnline()&&' · '+choice.textModel}</span>}
              {available&&<Button type="text" size="small" icon={<SettingOutlined/>} aria-expanded={showSettings}
                aria-label={showSettings?'收起设置':'模型设置'} onClick={()=>setSettings(!settings)}>
                <span className="model-caption">{showSettings?'收起设置':'模型设置'}</span>
              </Button>}
            </div>}
          </div>
          {showSettings&&<TextControls data={data} value={choice} onChange={changeChoice}/>}
        </ConfigProvider>
      </div>
      <div className="chat-feed" ref={feed} role="log" aria-label="对话记录">
        {loading?<Spin/>:!messages.length&&!busy?<div className="chat-intro">
          <img src="/logo.svg" alt=""/><h2>今天想听什么故事？</h2>
          <p className="hint">经典故事默认讲绘本版，也可以指定版本或时长。</p>
          <Space wrap>{titles.map(title=><Button key={title} disabled={!available||!!input.trim()&&!titles.includes(input)} onClick={()=>fill(title)}>《{title}》</Button>)}</Space>
          <div className="chat-ideas">
            {ideas.slice(0,3).map(([label,seed])=><Button type="link" key={label} disabled={!available} onClick={()=>fill(seed+input)}>{label}</Button>)}
            <Dropdown disabled={!available} trigger={['click']} menu={{items:ideas.slice(3).map(([label,seed])=>({key:label,label,onClick:()=>fill(seed+input)}))}}>
              <Button type="link">更多</Button>
            </Dropdown>
          </div>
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
          <Space role="status"><Spin size="small"/>{pending.compressing?'正在精简故事…':sourceIndex!==undefined?'正在改写故事…':'正在准备回复…'}</Space></>}
      </div>
      {error&&<Alert type="error" showIcon title={error}/>}
      {!groups.length?<Alert type="info" title={<span>可随时查看历史。<a href="#settings/text">配置文本模型</a> 后就能找故事。</span>}/>:
        !providerReady&&active?<Alert type="info" title="原来的文本服务暂不可用。切换服务后会开启新对话。"/>:
        <div className="composer">
          {sourceIndex!==undefined&&<div className="row"><span className="hint">正在改写《{messages[sourceIndex]?.title}》，原稿会保留</span>
            <Button size="small" type="text" disabled={blocked} onClick={()=>{
              selectStory(undefined)
              if(input===rewriteRequest)setInput('')
            }}>取消引用</Button></div>}
          <Input.TextArea ref={editor} aria-label="聊天内容" placeholder={busy?'等待回复…':sourceIndex!==undefined?'想怎么改？':'试试「三只小猪，讲 3 分钟」，也可以粘贴故事或继续提问。'}
            value={busy?'':input} disabled={blocked||!!unsaved.length} autoSize={{minRows:2,maxRows:7}} variant="borderless"
            onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}
            onChange={e=>setInput(e.target.value)}/>
          {tooLong&&<Alert showIcon type="error" title="全文已保留。每条消息最多 6000 字，请分段发送。"/>}
          <div className="row">{hasStoryText(input)&&sourceIndex===undefined&&!unsaved.length?
            <Tooltip title="带到制作页并选中保留原文，此步不调用文本模型"><Button type="link" disabled={blocked} onClick={()=>useStory('',input,true)}>用原文制作绘本</Button></Tooltip>:
            <span className="hint">{unsaved.length?'回复未保存':isOnline()?'对话仅本人可见':active?'已保存到本机':'对话历史保存在本机'}</span>}
            <Tooltip title="Ctrl / ⌘ + Enter"><Button type="primary" icon={<SendOutlined/>} onClick={()=>send()} loading={busy}
              disabled={loading||!available||!input.trim()||tooLong||!!unsaved.length}>发送</Button></Tooltip></div>
          {(canSearch||!isOnline())&&<div className="row chat-search-setting">
            <Checkbox checked={canSearch&&searchOriginal} disabled={blocked||!canSearch}
              onChange={event=>setSearchOriginal(event.target.checked)}>允许联网查找</Checkbox>
            <span className="hint">{sourceIndex!==undefined?'只改你选中的这一版':!canSearch?'当前服务不支持联网，AI 会根据已有知识回答':!searchOriginal?
              '已关闭联网，AI 会根据已有知识回答':'按需搜索网页，可能产生额外费用'}</span>
          </div>}
        </div>}
    </Card>
    {drawer&&<HistoryDrawer current={history} onSelect={open} onCurrentRemoved={forgetCurrent} onRemoved={removed} close={()=>setDrawer(false)}/>}
  </section>
}
