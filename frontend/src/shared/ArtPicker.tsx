import {Fragment,useState} from 'react'
import {App,Button,Checkbox,Modal,Segmented,Typography} from 'antd'
import {AppstoreOutlined,CheckCircleFilled,ExpandOutlined,LeftOutlined,RightOutlined} from '@ant-design/icons'
import {FormatFields} from './FormatFields'
import {capabilities,profiles,formatError,formats,frameDimensions,frameFor,kinds,names,printEstimate,ratioLabel,sizeLabel,type BookFormat,type Kind} from '../../../shared/bookFormat'
import {pinnedArt,setPin,pixels} from './artPreferences'
import {displayLayout,layoutChoices,styleChoices,styleFile} from './artChoices'
import './artPicker.css'

const assets=import.meta.glob<string>('./illustrations/*.webp',{eager:true,query:'?url',import:'default'})
const pictureFor=(file:string,variant='')=>assets['./illustrations/'+file+variant+'.webp']

type Option={key:number|string;name:string;hint:string;use?:string;featured?:boolean;picture?:string;layout?:string;purpose?:BookFormat;disabled?:boolean;gemini?:boolean}
type Common={preferences?:boolean;styles:string[]}
export function StyleSelect({styles,value,onChange,exclude,preferences}:Common & {
  value:number;onChange:(n:number)=>void;exclude?:string
}){
  const options=styleChoices(styles,exclude).map(item=>({...item,picture:pictureFor(item.file)}))
  return <Picker title={exclude?'新画风':'插画风格'} kind="style" value={value} options={options}
    preferences={preferences} apply={key=>onChange(Number(key))}/>
}
export function LayoutSelect({styles,style,value,onChange,preferences}:Common & {
  style:number;value:string;onChange:(layout:string)=>void
}){
  const file=styleFile(styles[style]??styles[0])
  const selected=displayLayout(value)
  const options=layoutChoices.map(item=>({...item,layout:item.key,
    picture:pictureFor(file,item.key==='float'?'-float':'')}))
  return <Picker title="图文排版" kind="layout" value={selected} options={options}
    preferences={preferences} apply={key=>onChange(key===selected?value:String(key))}/>
}

function PrintHint({format,size}:{format:BookFormat;size?:string}){
  if(!capabilities(format).print||formatError(format))return null
  const ppi=printEstimate(format,size)
  if(ppi&&ppi>=300)return null
  return <Typography.Text type="warning" style={{fontSize:13}}>
    {ppi?'预计铺满纸张约 '+ppi+' PPI，低于 300 PPI。':'原图像素由模型决定。'}建议先试画一张，核对印刷清晰度。
  </Typography.Text>
}
export function PurposeSelect({styles,style,layout,value,size,onChange,gemini}:Common & {
  style:number;value:BookFormat;size?:string;layout?:string;gemini?:boolean;onChange:(format:BookFormat)=>void
}){
  const [open,toggle]=useState(false)
  const [options,setOptions]=useState(formats)
  const file=styleFile(styles[style]??styles[0])
  const image=(f:BookFormat)=>pictureFor(file,f.width*(f.spread?2:1)<f.height?'-tall':layout==='float'?'-float':'')??pictureFor(file)
  const items=kinds.map(key=>({key,name:names[key],hint:profiles[key].hint,purpose:options[key],layout:layout&&displayLayout(layout),
    gemini,picture:image(options[key])}))
  function show(){
    const pin=pinnedArt().purpose
    setOptions({...formats,...(pin&&{[pin.kind]:pin}),[value.kind]:value})
    toggle(true)
  }
  return <div className="field purpose-choice">
    <div className="row"><strong>使用场景</strong></div>
    <Button className="purpose-button" aria-label={'使用场景，当前为'+names[value.kind]} onClick={show}>
      <span className="purpose-thumb"><img src={image(value)} alt="" style={{aspectRatio:value.width*(value.spread?2:1)/value.height}}/></span>
      <span className="purpose-line">
        <strong>{names[value.kind]}<span>{value.spread?'两页一图 · 单页':''}{ratioLabel(value)}</span></strong>
        <span>成品 {sizeLabel(value)} · {size===frameFor(value)?'画幅已匹配':size&&size!=='auto'?'插画 '+(gemini?size.replace('x','∶'):pixels(size)):'画幅由模型决定'}</span>
      </span>
      <AppstoreOutlined/>
    </Button>
    <div className="hint">{{
      screen:'横屏展现场景和人物关系。',
      post:'小屏突出表情和动作，简化背景。',
      video:'竖屏突出主体，避开右侧按钮和底部文案。',
      print:value.spread?'一幅画跨两页，主体避开书脊和裁边。':'为裁切和装订留出空间。',
      custom:'按成品比例安排主体，铺满时注意裁边。'
    }[value.kind]}</div>
    <PrintHint format={value} size={gemini?undefined:size}/>
    {open&&<Gallery title="使用场景" kind="purpose" options={items} value={value.kind}
      changeFormat={f=>setOptions({...options,[f.kind]:f})} preferences close={()=>toggle(false)}
      apply={key=>onChange(options[key as Kind])}/>}
  </div>
}
function PurposeDemo({item,original}:{item:Option;original:boolean}){
  const f=item.purpose!
  const [w,h]=original?frameDimensions(frameFor(f)):[f.width*(f.spread?2:1),f.height]
  const ratio=formatError(f)?1:w/h
  const overlay=item.layout==='float'||item.layout==='space'||item.layout==='bubble'
  return <span className={'purpose-stage purpose-'+profiles[f.kind].template+(original?' purpose-raw':'')+(original||overlay?' purpose-overlay':'')}>
    <span className={'purpose-frame'+(f.spread&&!original?' purpose-spread':'')} style={{width:'min(80cqw,'+79*ratio+'cqh)',aspectRatio:ratio}}>
      <span className="purpose-art"><img src={item.picture} alt=""/></span>
      {!original&&<span className={'purpose-caption caption-'+item.layout}>蝴蝶飞来啦。</span>}
      {!original&&capabilities(f).video&&<span aria-hidden="true" className="phone-controls"><i/><i/><i/></span>}
    </span>
  </span>
}
function Specs({item,original}:{item:Option;original:boolean}){
  const f=item.purpose!
  return <span className="purpose-specs">
    <span>{profiles[f.kind].scenario}</span>
    <span>{original?'生图 '+(item.gemini?'随画质':pixels(frameFor(f))+' px'):sizeLabel(f)}</span>
  </span>
}

// 与阅读器一样，图上文字由页面叠加，示意图本身不含字。
function Demo({item}:{item:Option}){
  const {picture,layout}=item
  const image=picture?<img src={picture} alt=""/>:<span className="no-demo">暂无示意图</span>
  if(!layout)return <span className="demo-paint">{image}</span>
  const bubble=layout==='bubble'
  return <span className={'demo-page demo-'+layout}>
    <span className="demo-art">{image}</span>
    {bubble&&<span className="demo-talk">蝴蝶飞来啦！</span>}
    <span className="demo-copy">小兔挥挥手。{!bubble&&<>“蝴蝶飞来啦！”</>}</span>
  </span>
}

type Props={
  title:string;kind:'style'|'layout'|'purpose';value:Option['key'];options:Option[]
  changeFormat?:(f:BookFormat)=>void;preferences?:boolean;apply:(value:Option['key'])=>void
}
function Picker(props:Props){
  const [open,toggle]=useState(false)
  const current=props.options.find(o=>o.key===props.value)??props.options[0]
  return <div className="field art-picker">
    <div className="row"><strong>{props.title}</strong></div>
    <Button className="art-current" aria-label={props.title+'，当前为'+current.name} onClick={()=>toggle(true)}>
      <Demo item={current}/>
      <span className="art-name">{current.name}<AppstoreOutlined/></span>
    </Button>
    {open&&<Gallery {...props} close={()=>toggle(false)}/>}
  </div>
}
// 弹层挂载后再定位，避免切换选项时列表跟着跳动。
function revealStyle(list:HTMLDivElement|null){
  if(!list)return
  const frame=requestAnimationFrame(()=>{
    const tile=list.querySelector('[aria-pressed=true]')?.closest<HTMLElement>('.art-tile')
    if(tile&&tile.offsetTop+tile.offsetHeight>list.clientHeight)list.scrollTop=tile.offsetTop-4
  })
  return ()=>cancelAnimationFrame(frame)
}
function Gallery({kind,title,options,value,apply,preferences,close,changeFormat}:Props & {close:()=>void}){
  const {message}=App.useApp()
  const [selected,select]=useState(value)
  const [initialPin]=useState(()=>{
    const pin=pinnedArt()[kind]
    return kind==='layout'&&typeof pin==='string'?displayLayout(pin):pin
  })
  const [pin,fix]=useState(initialPin)
  const [zoom,setZoom]=useState<number>()
  const large=zoom!==undefined?options[zoom]:undefined
  const chosen=options.find(o=>o.key===selected)??options[0]
  const pinned=options.find(o=>o.key===(typeof pin==='object'?pin.kind:pin))
  const invalid=chosen.purpose&&!!formatError(chosen.purpose)
  const fixed=chosen.purpose??chosen.key
  const matches=JSON.stringify(pin)===JSON.stringify(fixed)
  const style=kind==='style'
  const purpose=kind==='purpose'
  const [original,seeOriginal]=useState(false)
  const mode=purpose&&<Segmented aria-label="使用场景预览" value={original?'raw':'final'}
    onChange={key=>seeOriginal(key==='raw')} options={[{label:'成品示意',value:'final'},{label:'无字插画',value:'raw'}]}/>
  const demo=(item:Option)=>purpose?<PurposeDemo item={item} original={original}/>:<Demo item={item}/>
  const isSelected=chosen.key===selected
  function applySelection(){
    if(preferences&&JSON.stringify(pin)!==JSON.stringify(initialPin)&&!setPin(kind,pin))message.warning('浏览器无法保存偏好，已应用到本书。')
    apply(chosen.key)
    close()
  }
  function step(direction:number){
    setZoom(i=>((i??0)+direction+options.length)%options.length)
  }
  return <Modal open centered width={purpose?1060:940} title={large?large.name:'选择'+title}
    onCancel={()=>large?setZoom(undefined):close()} className={'art-modal'+(purpose?' format-modal':'')}
    footer={large?<div className="art-footer">
      <Button onClick={()=>setZoom(undefined)}>返回全部</Button>
      <Button type="primary" disabled={large.disabled} onClick={()=>{select(large.key);setZoom(undefined)}}>
        {large.disabled?'当前版本':'选中这款'}
      </Button>
    </div>:<div className="art-footer">
      {preferences&&<div className="art-default">
        <Checkbox disabled={!isSelected||invalid} checked={isSelected&&matches} onChange={e=>fix(e.target.checked?fixed:undefined)}>设为新书默认</Checkbox>
        <span>{pinned?'默认用'+pinned.name+(typeof pin==='object'?' '+sizeLabel(pin):''):'新书沿用上次选择'}</span>
      </div>}
      <div className="art-buttons">
        <Button onClick={close}>取消</Button>
        <Button type="primary" onClick={applySelection} disabled={chosen.disabled||!isSelected||invalid}>{isSelected?'应用'+chosen.name:'请选择使用场景'}</Button>
      </div>
    </div>}>
    {purpose&&<div className="row purpose-header">
      <span>选好场景后，系统会匹配画幅与构图。导出时仍可换尺寸。</span>{mode}
    </div>}
    {large?<div className={'gallery-large'+(purpose?' large-purpose':'')}>
      <div>{demo(large)}</div>
      {purpose&&<Specs item={large} original={original}/>}
      <div className="art-steps">
        <Button shape="circle" aria-label="上一款" icon={<LeftOutlined/>} onClick={()=>step(-1)}/>
        <span>{large.hint}</span>
        <Button shape="circle" aria-label="下一款" icon={<RightOutlined/>} onClick={()=>step(1)}/>
      </div>
    </div>:<>
      {!purpose&&<p className="hint">{style?'同一场景，方便比较画风。这里只展示样图，实际效果随绘图模型而变化。':'选择插画为文字留出的位置。阅读和导出时还可以换排版。'}</p>}
      <div ref={style?revealStyle:undefined} className={'gallery-grid gallery-'+kind}>
        {options.map((item,index)=><Fragment key={item.key}>
          {style&&(index===0||options[index-1].featured!==item.featured)&&
            <strong className="art-group">{item.featured?'推荐画风':'更多画风'}</strong>}
          <div className="art-tile">
            <Button className="art-option" aria-pressed={selected===item.key} disabled={!!item.disabled}
              onClick={()=>select(item.key)} aria-label={item.name}>
              {demo(item)}
              <span className="art-name">{item.name}{item.purpose&&<span className="purpose-ratio">{ratioLabel(item.purpose)}</span>}{item.disabled?' · 当前版本':''}
                {item.key===selected?<CheckCircleFilled/>:<span className="art-ring"/>}
              </span>
              {item.use&&<span className="art-use">{item.use}</span>}
              {purpose&&<Specs item={item} original={original}/>}
            </Button>
            <Button shape="circle" className="art-zoom" aria-label={'放大查看'+item.name} onClick={()=>setZoom(index)} icon={<ExpandOutlined/>}/>
          </div>
        </Fragment>)}
      </div>
      {chosen.purpose&&changeFormat&&<FormatFields value={chosen.purpose} onChange={f=>{
        if(matches)fix(f)
        changeFormat(f)
      }}/>}
      {chosen.purpose&&<PrintHint format={chosen.purpose} size={chosen.gemini?undefined:frameFor(chosen.purpose)}/>}
      <p className="art-tip" aria-live="polite"><strong>{chosen.name}</strong>　{chosen.hint}</p>
    </>}
  </Modal>
}
