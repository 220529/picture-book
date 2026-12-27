import {useEffect,useRef,useState} from 'react'
import {Button,InputNumber,Modal,Segmented,Space,Tooltip,Typography} from 'antd'
import {BookOutlined,CompressOutlined,FullscreenOutlined,MinusOutlined,PlusOutlined} from '@ant-design/icons'
import type {ChatMessage} from '../api'
import {StorySources} from '../shared/StorySources'
import {compressionRequest,shorterTarget,wordCount} from '../shared/storyText'

function StoryBody({story}:{story:ChatMessage}){
  // 保留复制和导入所需的全部换行，只收紧连续空行的显示高度。
  return <>
    <p className="story-body">{story.content.split(/(\n(?:[ \t]*\n)+)/).map((part,i)=>
      i%2?<span className="story-gap" key={i}>{part}</span>:part)}</p>
    <StorySources sources={story.sources} searched={story.searched}/>
  </>
}

function Count({story,source}:{story:ChatMessage;source?:ChatMessage}){
  const words=wordCount(story.content)
  const delta=source?words-wordCount(source.content):0
  const difference=delta>0?'多 '+delta+' 字':delta<0?'少 '+(-delta)+' 字':'字数相同'
  return <Tooltip title={'按文字和数字计数。含标点、空格和换行共 '+story.content.length+' 个字符。'}>
    <span className="story-length">{words} 字{source&&(' · '+(delta?'比原文':'与原文')+difference)}</span>
  </Tooltip>
}

function Copy({story}:{story:ChatMessage}){
  return <Typography.Text copyable={{text:story.title+'\n\n'+story.content,tooltips:['复制书名和正文','已复制']}}/>
}

type Props={
  story:ChatMessage; index:number; messages:ChatMessage[]; audience:number; age:string
  blocked:boolean; canWrite:boolean
  make:(title:string,body:string)=>void; rewrite:()=>void; compress:(index:number,request:string)=>void
}

function CompressStory({story,audience,age,close,submit}:Pick<Props,'story'|'audience'|'age'>&{close:()=>void;submit:(request:string)=>void}){
  const words=wordCount(story.content)
  const suggested=shorterTarget(words,audience)
  const [target,setTarget]=useState<number|null>(suggested)
  const valid=target!==null&&Number.isInteger(target)&&target>0&&target<words
  return <Modal open centered title="压缩原文" width={460} onCancel={close} cancelText="取消" okText="生成精简版"
    okButtonProps={{disabled:!valid}} onOk={()=>{if(valid)submit(compressionRequest(target,age))}}>
    <p>《{story.title}》 · {words} 字 · {age}共读</p>
    <Space wrap className="compression-options">
      <label htmlFor="compression-target">目标字数</label>
      <InputNumber id="compression-target" aria-label="目标字数" min={1} max={words-1} precision={0} value={target}
        status={valid?undefined:'error'} onChange={setTarget} changeOnBlur={false} suffix="字"/>
      <Button size="small" type="link" onClick={()=>setTarget(suggested)}>按年龄推荐</Button>
      <Button size="small" type="link" onClick={()=>setTarget(Math.floor(words/2))}>减半</Button>
    </Space>
    {!valid&&<p role="alert" className="error">请填写小于原文字数的正整数。</p>}
    <p className="hint">将这版原文交给当前文本模型，精简重复描写，保留主线和结局。字数为参考，原文和来源会保留。</p>
  </Modal>
}

export function StoryReply({story,index,messages,audience,age,blocked,canWrite,make,rewrite,compress}:Props){
  const [reading,read]=useState(false)
  const [original,compare]=useState(false)
  const [shortening,shorten]=useState<number>()
  const [font,size]=useState(20)
  const entered=useRef(false)
  const source=story.sourceIndex===undefined?undefined:messages[story.sourceIndex]
  const selected=original&&source?story.sourceIndex!:index
  const current=messages[selected]
  const copyToBook=(item:ChatMessage)=><Button type="primary" icon={<BookOutlined/>} disabled={blocked}
    onClick={()=>make(item.title!,item.content)}>用这个故事制作绘本</Button>
  const shrink=(i:number)=><Button disabled={!canWrite||wordCount(messages[i].content)<2} icon={<CompressOutlined/>}
    onClick={()=>shorten(i)}>压缩原文</Button>
  function open(){
    compare(false)
    read(true)
    if(document.fullscreenEnabled&&!document.fullscreenElement){
      entered.current=true
      document.documentElement.requestFullscreen().catch(()=>{entered.current=false})
    }
  }
  useEffect(()=>{
    if(!reading)return
    function sync(){
      if(entered.current&&!document.fullscreenElement)read(false)
    }
    document.addEventListener('fullscreenchange',sync)
    return ()=>{
      document.removeEventListener('fullscreenchange',sync)
      if(entered.current&&document.fullscreenElement===document.documentElement)void document.exitFullscreen().catch(()=>{})
      entered.current=false
    }
  },[reading])
  return <article className="chat-turn assistant manuscript-reply">
    <div className="row story-meta">
      <Count story={story} source={source}/>
      <Space><Button size="small" type="text" onClick={open} icon={<FullscreenOutlined/>}>全屏阅读</Button><Copy story={story}/></Space>
    </div>
    <h2>{story.title}</h2>
    <StoryBody story={story}/>
    <Space wrap>
      {copyToBook(story)}
      {shrink(index)}
      <Button disabled={!canWrite} onClick={rewrite}>改写这版</Button>
    </Space>
    {story.content.length>6000&&<div className="hint">正文超过 6000 个字符，可压缩或分册制作。</div>}
    {reading&&<Modal open width="100vw" className="story-reader" onCancel={()=>read(false)}
      title={<div className="row">
        <Space wrap><span>{current.title}</span><Count story={current} source={original?undefined:source}/><Copy story={current}/></Space>
        <Space>
          {source&&<Segmented size="small" aria-label="对照原文" value={original?'原文':'新版'} options={['原文','新版']} onChange={v=>compare(v==='原文')}/>}
          <Button type="text" size="small" aria-label="缩小字号" disabled={font<=16} onClick={()=>size(font-2)} icon={<MinusOutlined/>}/>
          <span className="story-length">{font}px</span>
          <Button type="text" size="small" aria-label="放大字号" disabled={font>=30} onClick={()=>size(font+2)} icon={<PlusOutlined/>}/>
        </Space>
      </div>}
      footer={<Space wrap>{shrink(selected)}{copyToBook(current)}</Space>}>
      <div key={selected} className="story-sheet" style={{fontSize:font}} tabIndex={0}>
        <div><StoryBody story={current}/></div>
      </div>
    </Modal>}
    {shortening!==undefined&&<CompressStory story={messages[shortening]} audience={audience} age={age}
      close={()=>shorten(undefined)} submit={request=>{
        shorten(undefined)
        read(false)
        compress(shortening,request)
      }}/>}
  </article>
}
