import {useEffect,useLayoutEffect,useRef,useState,type ButtonHTMLAttributes} from 'react'
import {Alert,App,Button,Carousel,Modal,Segmented,Select,Spin} from 'antd'
import type {CarouselRef} from 'antd/es/carousel'
import {CloseOutlined,FullscreenExitOutlined,FullscreenOutlined} from '@ant-design/icons'
import {api,imageUrl,reason,type Detail,type Page} from '../api'
import {bookmark,rememberPage} from '../shared/reading'
import {editionOptions} from '../shared/options'
import {textSpots,type TextSpot} from '../../../shared/floatText'
import './reader.css'

type Mode='book'|'float'|'below'|'only'
type ReaderProps={id:string;storyId:string;close:()=>void}

// Slick 也会传入当前页码等内部属性，只把按钮所需的属性交给 DOM。
function Arrow({className,style,onClick,'aria-label':label}:ButtonHTMLAttributes<HTMLButtonElement>){
  return <button type="button" aria-label={label} className={className} style={style} onClick={onClick}/>
}

function Slide({id,page,mode,young,active}:{id:string;page:Page;mode:Mode;young:boolean;active:boolean}){
  const area=useRef<HTMLDivElement>(null)
  const image=useRef<HTMLImageElement>(null)
  const [spots,setSpots]=useState<TextSpot[]>([])
  const [index,setIndex]=useState(0)
  const [broken,fail]=useState(false)
  const [width,setWidth]=useState(0)
  const src=page.image&&imageUrl(id,page.image)
  const text=page.text.trim()
  // 用整张幻灯片的可用空间计算，长文改排到图下时不反复挤压插画、重新测量。
  useLayoutEffect(()=>{
    const img=image.current,box=area.current
    if(!img||!box)return
    function measure(){
      if(!img?.naturalWidth||!box?.clientWidth||!box.clientHeight)return
      const scale=Math.min(box.clientWidth/img.naturalWidth,box.clientHeight/img.naturalHeight)
      const w=img.naturalWidth*scale,h=img.naturalHeight*scale
      setWidth(w)
      if(mode!=='float')return
      const min=young?21:18,size=Math.max(min,Math.min(36,Math.round(w*.045)))
      let choices=textSpots(img,w,h,text,size)
      if(!choices.length&&size>min)choices=textSpots(img,w,h,text,Math.max(min,Math.round(size*.81)))
      setSpots(choices.map(s=>({...s,x:s.x+(box.clientWidth-w)/2,y:s.y+(box.clientHeight-h)/2})))
    }
    const observer=new ResizeObserver(measure)
    observer.observe(box)
    img.addEventListener('load',measure)
    measure()
    return ()=>{observer.disconnect();img.removeEventListener('load',measure)}
  },[mode,src,text,young])
  const spot=mode==='float'&&spots.length?spots[index%spots.length]:undefined
  const quote=mode==='book'&&page.layout==='bubble'?text.match(/“([^”\n]{1,14})”/):null
  const layer=mode==='book'&&width>=300&&src&&!broken?(page.layout==='space'?text:quote?.[1]):undefined
  const caption=layer?(quote?(text.slice(0,quote.index).replace(/[：:]\s*$/,'。')+text.slice(quote.index!+quote[0].length)).trim():''):text
  return <div className="reader-page" ref={area}>
    <div className="reader-stage">
      {src&&!broken?<><div className="reader-backdrop" style={{backgroundImage:'url("'+src+'")'}}/>
        <img draggable={false} ref={image} src={src} alt={'第 '+page.num+' 页插画'} onError={()=>fail(true)}/>
        {spot&&<button type="button" tabIndex={active&&spots.length>1?0:-1} className="reader-float"
          title={spots.length>1?'点一下文字，换个位置':undefined} onClick={()=>setIndex(i=>i+1)}
          style={{left:spot.x,top:spot.y,color:spot.ink,font:spot.font,lineHeight:spot.leading+'px'}}>{spot.lines.join('\n')}</button>}
        {layer&&<span className={'reader-layer'+(quote?' bubble':'')} style={{width:width*.41,right:'calc(50% - '+width*.45+'px)'}}>{layer}</span>}
      </>:<span>{broken?'插画暂不可用':'第 '+page.num+' 页 · 等待插画'}</span>}
    </div>
    {mode!=='only'&&!spot&&caption&&<p className="reader-caption">{caption}</p>}
  </div>
}

export default function Reader({id,storyId,close}:ReaderProps){
  const [version,choose]=useState(id)
  const [detail,set]=useState<Detail>()
  const [error,fail]=useState('')
  const [mode,layout]=useState<Mode>('float')
  const [initial,start]=useState(0)
  const [current,move]=useState(0)
  const [full,expand]=useState(false)
  const panel=useRef<HTMLDivElement>(null)
  const carousel=useRef<CarouselRef>(null)
  const {message}=App.useApp()
  function record(index:number){
    move(index)
    rememberPage(storyId,version,index+1)
  }
  useEffect(()=>{
    let stale=false
    fail('')
    api<Detail>('book/'+version).then(result=>{
      if(stale)return
      const {book}=result
      let index=current
      if(!detail){
        index=Math.max(0,bookmark(version,book.pages.length)-1)
        layout(book.layout==='float'||book.layout==='below'?book.layout:'book')
      }
      if(!Number.isInteger(index)||index<0||index>=book.pages.length)index=0
      start(index)
      record(index)
      set(result)
    }).catch(e=>{if(!stale)fail(reason(e))})
    return ()=>{stale=true}
  },[version])
  useEffect(()=>{
    const sync=()=>expand(document.fullscreenElement===panel.current)
    function turn(event:KeyboardEvent){
      if(event.altKey||event.ctrlKey||event.metaKey||(event.target as HTMLElement)?.closest('input,.ant-select,.ant-segmented'))return
      if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
        event.preventDefault()
        event.stopPropagation()
        if(event.key==='ArrowRight')carousel.current?.next()
        else carousel.current?.prev()
      }
    }
    document.addEventListener('fullscreenchange',sync)
    document.addEventListener('keydown',turn,true)
    return ()=>{
      document.removeEventListener('fullscreenchange',sync)
      document.removeEventListener('keydown',turn,true)
    }
  },[])
  async function fullscreen(){
    if(!document.fullscreenEnabled){expand(!full);return}
    try{
      if(full)await document.exitFullscreen()
      else await panel.current?.requestFullscreen()
    }catch{message.warning('浏览器无法切换全屏。')}
  }
  const book=detail?.book
  const versions=detail?.editions.filter(v=>v.id===book?.id||v.total===v.ready)??[]
  const modes=[{value:'float',label:'全图浮字'},{value:'below',label:'图上文下'},{value:'only',label:'只看插图'}]
  if(book&&!['float','below'].includes(book.layout))modes.unshift({value:'book',label:'随书排版'})
  return <Modal open centered width="96vw" className={'reader-modal'+(full?' is-full':'')} footer={null} closable={false}
    afterOpenChange={open=>{if(open)panel.current?.focus()}} onCancel={close} aria-label="阅读绘本" mask={{closable:false}}>
    <div className="reader-panel" ref={panel} tabIndex={-1}>
      <div className="reader-bar">
        <h2>{book?.title||'阅读绘本'}</h2>
        <span className="reader-count" aria-live="polite">{book&&current+1+' / '+book.pages.length}</span>
        {versions.length>1&&<Select aria-label="切换画风" value={version} onChange={choose}
          getPopupContainer={()=>panel.current!} options={editionOptions(versions)}/>}
        <Segmented aria-label="阅读排版" value={mode} options={modes} onChange={v=>layout(v as Mode)}/>
        <Button type="text" aria-label={full?'退出全屏':'全屏'} title={full?'退出全屏':'全屏'} onClick={fullscreen}
          icon={full?<FullscreenExitOutlined/>:<FullscreenOutlined/>}/>
        <Button type="text" aria-label="关闭阅读" title="关闭阅读" icon={<CloseOutlined/>} onClick={close}/>
      </div>
      {error?<Alert type="error" title={error}/>:book?.id!==version?<Spin/>:
        <Carousel key={version} ref={carousel} arrows dots={false} autoplay={false} effect="fade" speed={260}
          initialSlide={initial} afterChange={record} infinite={book.pages.length>1} accessibility={false}
          prevArrow={<Arrow aria-label="上一页"/>} nextArrow={<Arrow aria-label="下一页"/>}>
          {book.pages.map((p,i)=><div key={p.num}>
            {Math.abs(current-i)<=1||Math.abs(current-i)===book.pages.length-1?
              <Slide id={version} page={p} mode={mode} active={i===current} young={book.audience<2}/>:null}
          </div>)}
        </Carousel>}
    </div>
  </Modal>
}
