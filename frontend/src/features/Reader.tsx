import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type ButtonHTMLAttributes} from 'react'
import {Alert,App,Button,Carousel,Drawer,Modal,Popover,Segmented,Select,Spin,Tooltip} from 'antd'
import type {CarouselRef} from 'antd/es/carousel'
import {CloseOutlined,FullscreenExitOutlined,FullscreenOutlined} from '@ant-design/icons'
import {api,imageUrl,isOnline,reason,type Detail,type Page} from '../api'
import {bookmark,rememberPage} from '../shared/reading'
import {editionOptions} from '../shared/options'
import {fitReadingText,textSpots,type TextSpot} from '../../../shared/floatText'
import {positionsFor,savePositions,type Placement} from '../shared/positions'
import {useTypography} from '../shared/useTypography'
import {typefaces,faceOptions,readerSizes,standardText,type ReadingText,type Typeface} from '../../../shared/typography'
import {PositionFields} from '../shared/PositionFields'
import './reader.css'

type Mode='book'|'float'|'below'|'only'
type ReaderProps={id:string;storyId:string;close:()=>void}

// Slick 也会传入当前页码等内部属性，只把按钮所需的属性交给 DOM。
function Arrow({className,style,onClick,'aria-label':label}:ButtonHTMLAttributes<HTMLButtonElement>){
  return <Button type="text" aria-label={label} className={className} style={style} onClick={onClick}/>
}

function Slide({id,page,mode,young,placement,typography}:{typography:ReadingText;id:string;page:Page;mode:Mode;young:boolean;placement:Placement}){
  const area=useRef<HTMLDivElement>(null)
  const image=useRef<HTMLImageElement>(null)
  const [match,setMatch]=useState<TextSpot>()
  const [broken,fail]=useState(false)
  const [width,setWidth]=useState(0)
  const src=page.image&&imageUrl(id,page.image)
  const text=page.text.trim()
  // 以实际插画为基准。竖屏看横图时，长文优先利用图外的空白。
  useLayoutEffect(()=>{
    const img=image.current,box=area.current
    if(!img||!box)return
    function measure(){
      if(!img?.naturalWidth||!box?.clientWidth||!box.clientHeight)return
      const scale=Math.min(box.clientWidth/img.naturalWidth,box.clientHeight/img.naturalHeight)
      const w=img.naturalWidth*scale,h=img.naturalHeight*scale
      setWidth(w)
      box.style.setProperty('--image-width',w+'px')
      box.style.setProperty('--image-height',h+'px')
      const overlay=box.querySelector<HTMLElement>('.reader-float[data-edge]')
      if(overlay)fitReadingText(overlay,h,(box.clientHeight-h)/2)
      if(mode!=='float'||placement!=='auto')return
      const min=young?21:18
      const size=Math.max(16,Math.round(Math.max(min,Math.min(36,w*.045))*typography.scale))
      const choices=textSpots(img,w,h,text,size,0,typefaces[typography.face].family)
      const s=choices[0]
      setMatch(s&&{...s,x:s.x+(box.clientWidth-w)/2,y:s.y+(box.clientHeight-h)/2})
    }
    const observer=new ResizeObserver(measure)
    observer.observe(box)
    img.addEventListener('load',measure)
    measure()
    return ()=>{observer.disconnect();img.removeEventListener('load',measure)}
  },[mode,src,text,young,placement,typography])
  const floating=mode==='float'&&!!src&&!broken&&!!text
  const spot=placement==='auto'?match:undefined
  // 自动避让从可用变为无可用区域时，等 React 恢复原文和 data-edge 后再量一次。
  useLayoutEffect(()=>{
    const box=area.current
    const overlay=box?.querySelector<HTMLElement>('.reader-float[data-edge]')
    const h=box&&parseFloat(box.style.getPropertyValue('--image-height'))
    if(box&&overlay&&h)fitReadingText(overlay,h,(box.clientHeight-h)/2)
  },[spot])
  const quote=mode==='book'&&page.layout==='bubble'?text.match(/“([^”\n]{1,14})”/):null
  const layer=mode==='book'&&width>=300&&src&&!broken?(page.layout==='space'?text:quote?.[1]):undefined
  const caption=layer?(quote?(text.slice(0,quote.index).replace(/[：:]\s*$/,'。')+text.slice(quote.index!+quote[0].length)).trim():''):text
  // 图下正文和画内对白在大字号下也可能放不下。
  useLayoutEffect(()=>{
    const page=area.current?.parentElement
    if(!page||floating||mode==='only')return
    const blocks=page.querySelectorAll<HTMLElement>('.reader-caption,.reader-layer')
    const check=()=>blocks.forEach(el=>{el.dataset.scroll=String(el.scrollHeight>el.clientHeight+1)})
    const observer=new ResizeObserver(check)
    blocks.forEach(el=>observer.observe(el))
    check()
    return ()=>observer.disconnect()
  },[layer,caption,mode,floating,typography])
  return <div className="reader-page">
    <div className="reader-stage reader-art" ref={area}>
      {src&&!broken?<><div className="reader-backdrop" style={{backgroundImage:'url("'+src+'")'}}/>
        <img draggable={false} ref={image} src={src} alt={'第 '+page.num+' 页插画'} onError={()=>fail(true)}/>
        {floating&&<span className="reader-float"
          data-edge={spot?undefined:placement==='bottom'?'bottom':'top'}
          style={spot&&{left:spot.x,top:spot.y,color:spot.ink,font:spot.font,lineHeight:spot.leading+'px'}}>
          {spot?spot.lines.join('\n'):text.replace(/\n+/g,'\n')}
        </span>}
        {layer&&<span className={'reader-layer'+(quote?' bubble':'')} style={{width:width*.41,right:'calc(50% - '+width*.45+'px)'}}>{layer}</span>}
      </>:<span>{broken?'插画暂不可用':'第 '+page.num+' 页 · 等待插画'}</span>}
    </div>
    {mode!=='only'&&!floating&&caption&&<p className="reader-caption">{caption}</p>}
  </div>
}

export default function Reader({id,storyId,close}:ReaderProps){
  const [version,choose]=useState(id)
  const [detail,set]=useState<Detail>()
  const [error,fail]=useState('')
  const [mode,layout]=useState<Mode>('float')
  const [device]=useState<'phone'|'screen'>(()=>window.matchMedia('(max-width:640px),(max-height:540px) and (pointer:coarse)').matches?'phone':'screen')
  const [typography,setTypography]=useTypography(device)
  const [positions,adjust]=useState(()=>positionsFor(id))
  const [positionOpen,showPosition]=useState(false)
  // 首张大图先占用网络，显示后再加载相邻页。
  const [ready,loaded]=useState('')
  const [initial,start]=useState(0)
  const [current,move]=useState(0)
  const [full,expand]=useState(false)
  const panel=useRef<HTMLDivElement>(null)
  const carousel=useRef<CarouselRef>(null)
  const {message}=App.useApp()
  function record(index:number){
    showPosition(false)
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
      adjust(positionsFor(version))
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
  const settings=<div className="position-menu">
    <div className="row"><strong>阅读字号</strong><Button size="small" type="link" onClick={()=>setTypography(standardText)}>恢复默认</Button></div>
    <Segmented block aria-label="阅读字号" value={typography.scale} options={readerSizes}
      onChange={scale=>setTypography({...typography,scale})}/>
    <div>字体</div>
    <Segmented<Typeface> block aria-label="阅读字体" value={typography.face}
      options={faceOptions.map(o=>({...o,label:<span style={{fontFamily:typefaces[o.value].family}}>{o.label}</span>}))}
      onChange={face=>setTypography({...typography,face})}/>
    <p className="hint">保存为{device==='phone'?'手机':'大屏'}阅读偏好。缺少字体时使用系统替代字体。</p>
    {mode==='float'&&<><strong>浮字位置</strong>
    <PositionFields value={positions} page={current+1} onChange={value=>{
      adjust(value)
      showPosition(false)
      panel.current?.focus()
      if(!savePositions(version,value))message.warning('浏览器未能保存，将仅用于本次阅读。')
    }}/>
    <p className="hint">导出浮字时沿用位置，可在导出时调整。</p></>}
  </div>
  return <Modal open centered width="96vw" className={'reader-modal'+(full?' is-full':'')} footer={null} closable={false}
    afterOpenChange={open=>{if(open)panel.current?.focus()}} onCancel={close} aria-label="阅读绘本" mask={{closable:false}}>
    <div className="reader-panel" ref={panel} onLoadCapture={e=>{
      if(isOnline()&&e.target instanceof HTMLImageElement)loaded(version)
    }}
      style={{'--reading-font':typefaces[typography.face].family,'--reading-scale':typography.scale} as CSSProperties} tabIndex={-1}>
        <div className="reader-bar" role="group" aria-label="阅读工具">
          <Tooltip title={book?.title} getPopupContainer={()=>panel.current!}><h2>{book?.title||'阅读绘本'}</h2></Tooltip>
          <span className="reader-count" aria-live="polite">{book&&(book.format?.spread?(current*2+1)+'–'+(current*2+2)+' / '+book.pages.length*2:current+1+' / '+book.pages.length)}</span>
          {versions.length>1&&<Select aria-label="切换画风" value={version} onChange={choose}
            getPopupContainer={()=>panel.current!} options={editionOptions(versions)}/>}
          <Segmented aria-label="阅读排版" className="reading-modes" value={mode} options={modes} onChange={v=>{showPosition(false);layout(v as Mode)}}/>
          {mode!=='only'&&(device==='phone'?
            <Button onClick={()=>showPosition(true)}>文字</Button>:
            <Popover title="字号、字体和浮字位置" trigger="click" placement="bottomRight" open={positionOpen} content={settings}
              onOpenChange={showPosition} getPopupContainer={()=>panel.current!}>
              <Button>文字</Button>
            </Popover>)}
          <Tooltip title={full?'退出全屏':'全屏'} getPopupContainer={()=>panel.current!}><Button className="reader-full" type="text" aria-label={full?'退出全屏':'全屏'} onClick={fullscreen}
            icon={full?<FullscreenExitOutlined/>:<FullscreenOutlined/>}><span className="reader-action-label">{full?'退出全屏':'全屏'}</span></Button></Tooltip>
          <Tooltip title="关闭阅读" getPopupContainer={()=>panel.current!}><Button className="reader-close" aria-label="关闭阅读" icon={<CloseOutlined/>} onClick={close}><span className="reader-action-label">关闭</span></Button></Tooltip>
        </div>
      {device==='phone'&&<Drawer placement="bottom" open={positionOpen} onClose={()=>showPosition(false)}
        getContainer={()=>panel.current!} rootStyle={{position:'absolute'}} size="min(460px,67dvh)"
        title="文字设置" styles={{body:{padding:'12px 16px'},header:{padding:'8px 16px'},mask:{background:'rgba(0,0,0,.12)'}}}
        extra={<Button type="link" onClick={()=>showPosition(false)}>完成</Button>}>
        {settings}
      </Drawer>}
      {error?<Alert type="error" title={error}/>:book?.id!==version?<Spin/>:
        <Carousel key={version} ref={carousel} arrows dots={false} autoplay={false} effect="fade" speed={260}
          initialSlide={initial} afterChange={record} infinite={book.pages.length>1} accessibility={false}
          prevArrow={<Arrow aria-label="上一页"/>} nextArrow={<Arrow aria-label="下一页"/>}>
          {book.pages.map((p,i)=><div key={p.num}>
            {i===current||((!isOnline()||ready===version||!book.pages[current]?.image)&&(Math.abs(current-i)===1||Math.abs(current-i)===book.pages.length-1))?
              <Slide typography={typography} id={version} page={p} mode={mode} placement={positions.pages[p.num]??positions.base} young={book.audience<2}/>:null}
          </div>)}
        </Carousel>}
    </div>
  </Modal>
}
