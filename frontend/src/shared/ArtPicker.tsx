import {useState} from 'react'
import {App,Button,Checkbox,Modal,Segmented} from 'antd'
import {AppstoreOutlined,CheckCircleFilled,ExpandOutlined,LeftOutlined,RightOutlined} from '@ant-design/icons'
import {layouts,pinnedArt,setPin,purposes,purposeFor,pixels} from './artPreferences'
import './artPicker.css'

const assets=import.meta.glob<string>('./illustrations/*.webp',{eager:true,query:'?url',import:'default'})
const files:Record<string,string>={
  可爱卡通:'cartoon',温柔水彩:'watercolor',儿童蜡笔画:'crayon',毛绒玩具:'plush',立体动画:'animation',剪纸拼贴:'papercut',
  彩色铅笔:'pencil',轻彩水墨:'ink',手工黏土:'clay',平涂童书:'flat',温暖水粉:'gouache',毛线编织:'knit'
}
const layoutHints:Record<string,string>={
  auto:'按页选择。短对白用气泡，旁白排在图下，长句整段放在图下。',
  below:'上面看图，下面读完整的故事。适合有旁白的长句。',
  float:'整页看画，文字直接落在留白处，没有底色。轻点文字可以换位置，空间不足时移到图下。',
  space:'短句放在画内右侧，插画会预留空间。超过 32 字移到图下。',
  bubble:'一段用中文双引号标出的短对白可放进气泡。超过 14 字或有多段对白时改到图下。'
}

type Option={key:number|string;name:string;hint:string;picture?:string;layout?:string;purpose?:typeof purposes[number];disabled?:boolean;gemini?:boolean}
function styleOption(style:string,key:number):Option{
  const [name,...notes]=style.split('，')
  return {key,name,hint:notes.join('，'),picture:assets['./illustrations/'+files[name]+'.webp']}
}
type Common={preferences?:boolean;styles:string[]}
export function StyleSelect({styles,value,onChange,exclude,preferences}:Common & {
  value:number;onChange:(n:number)=>void;exclude?:string
}){
  const options=styles.map((s,i)=>({...styleOption(s,i),disabled:s===exclude}))
  return <Picker title={exclude?'新画风':'插画风格'} kind="style" value={value} options={options}
    preferences={preferences} apply={key=>onChange(Number(key))}/>
}
export function LayoutSelect({styles,style,value,onChange,preferences}:Common & {
  style:number;value:string;onChange:(layout:string)=>void
}){
  const {name:art,picture}=styleOption(styles[style]??styles[0],style)
  const options=Object.entries(layouts).map(([key,name])=>({key,name,
    picture:key==='float'?assets['./illustrations/'+files[art]+'-float.webp']:picture,layout:key,hint:layoutHints[key]}))
  return <Picker title="图文排版" kind="layout" value={value} options={options}
    preferences={preferences} apply={key=>onChange(String(key))}/>
}

export function PurposeSelect({styles,style,value,onChange,gemini}:Common & {
  style:number;value?:string;gemini?:boolean;onChange:(size:string)=>void
}){
  const [open,toggle]=useState(false)
  const {name,picture}=styleOption(styles[style]??styles[0],style)
  const options=purposes.map(p=>({key:p.size,name:p.name,hint:p.hint,purpose:p,
    gemini,picture:p.view==='tall'?assets['./illustrations/'+files[name]+'-tall.webp']:picture}))
  const current=purposeFor(value)
  return <div className="field purpose-choice">
    <div className="row"><strong>绘本用途</strong></div>
    <Button className="purpose-button" aria-label={'绘本用途，当前为'+(current?.name??pixels(value))} onClick={()=>toggle(true)}>
      <span className="purpose-thumb">
        <img src={options.find(o=>o.key===value)?.picture??picture} alt="" style={{aspectRatio:value==='auto'?'3 / 2':value?.replace('x',' / ')}}/>
      </span>
      <span className="purpose-line">
        <strong>{current?.name??'自选画幅'}{current&&<span>{current.ratio}</span>}</strong>
        <span>{gemini&&current?'试画与配图 · 尺寸随画质':'试画与配图 · '+pixels(value)}</span>
      </span>
      <AppstoreOutlined/>
    </Button>
    {open&&<Gallery title="绘本用途" kind="purpose" options={options} value={value??'auto'}
      preferences close={()=>toggle(false)} apply={key=>onChange(String(key))}/>}
  </div>
}
function PurposeDemo({item,original}:{item:Option;original:boolean}){
  const purpose=item.purpose!
  return <span className={'purpose-stage purpose-'+purpose.view+(original?' purpose-raw':'')}>
    <span className="purpose-frame">
      <span className="purpose-art"><img src={item.picture} alt=""/></span>
      {!original&&<span className="purpose-caption">{purpose.view==='tall'?'蝴蝶飞来啦。':'小兔挥挥手，蝴蝶飞来啦。'}</span>}
    </span>
  </span>
}
function Specs({item}:{item:Option}){
  return <span className="purpose-specs">
    <span>{item.gemini?'插画尺寸随画质':'插画 '+pixels(item.purpose?.size)}</span>
    <span>{item.purpose?.output}</span>
  </span>
}

// 与阅读器一样，图上文字由页面叠加，示意图本身不含字。
function Demo({item}:{item:Option}){
  const {picture,layout}=item
  const image=picture?<img src={picture} alt=""/>:<span className="no-demo">暂无示意图</span>
  if(!layout)return <span className="demo-paint">{image}</span>
  const bubble=layout==='auto'||layout==='bubble'
  return <span className={'demo-page demo-'+layout}>
    <span className="demo-art">{image}</span>
    {bubble&&<span className="demo-talk">一起玩吧！</span>}
    {layout!=='bubble'&&<span className="demo-copy">
      {layout==='float'?'蝴蝶飞来啦。':layout==='auto'?'小兔挥了挥手。':'小兔挥挥手，蝴蝶飞来啦。'}
    </span>}
  </span>
}

type Props={
  title:string;kind:'style'|'layout'|'purpose';value:Option['key'];options:Option[]
  preferences?:boolean;apply:(value:Option['key'])=>void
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
function Gallery({kind,title,options,value,apply,preferences,close}:Props & {close:()=>void}){
  const {message}=App.useApp()
  const [selected,select]=useState(value)
  const [pin,fix]=useState(()=>pinnedArt()[kind])
  const [zoom,setZoom]=useState<number>()
  const large=zoom!==undefined?options[zoom]:undefined
  const chosen=options.find(o=>o.key===selected)??options[0]
  const pinned=options.find(o=>o.key===pin)
  const style=kind==='style'
  const purpose=kind==='purpose'
  const [original,seeOriginal]=useState(false)
  const mode=purpose&&<Segmented aria-label="用途预览" value={original?'raw':'final'}
    onChange={key=>seeOriginal(key==='raw')} options={[{label:'成品示意',value:'final'},{label:'试画原图',value:'raw'}]}/>
  const demo=(item:Option)=>purpose?<PurposeDemo item={item} original={original}/>:<Demo item={item}/>
  const isSelected=chosen.key===selected
  function confirm(){
    if(preferences&&pin!==pinnedArt()[kind]&&!setPin(kind,pin))message.warning('浏览器无法保存偏好，已应用到本书。')
    apply(chosen.key)
    close()
  }
  function step(direction:number){
    setZoom(i=>((i??0)+direction+options.length)%options.length)
  }
  return <Modal open centered width={style||purpose?940:830} title={large?large.name:'选择'+title}
    onCancel={()=>large?setZoom(undefined):close()} className="art-modal"
    footer={large?<div className="art-footer">
      <Button onClick={()=>setZoom(undefined)}>返回全部</Button>
      <Button type="primary" disabled={large.disabled} onClick={()=>{select(large.key);setZoom(undefined)}}>
        {large.disabled?'当前版本':'选中这款'}
      </Button>
    </div>:<div className="art-footer">
      {preferences&&<div className="art-default">
        <Checkbox disabled={!isSelected} checked={isSelected&&pin===chosen.key} onChange={e=>fix(e.target.checked?chosen.key:undefined)}>设为新书默认</Checkbox>
        <span>{pinned?'默认用'+pinned.name:'新书沿用上次选择'}</span>
      </div>}
      <div className="art-buttons">
        <Button onClick={close}>取消</Button>
        <Button type="primary" onClick={confirm} disabled={chosen.disabled||!isSelected}>{isSelected?'应用'+chosen.name:'请选择用途'}</Button>
      </div>
    </div>}>
    {purpose&&<div className="row purpose-header">
      <span>用途决定试画和配图的比例。排版单独选择，导出可换比例。</span>{mode}
    </div>}
    {large?<div className={'gallery-large'+(purpose?' large-purpose':'')}>
      <div>{demo(large)}</div>
      {purpose&&<Specs item={large}/>}
      <div className="art-steps">
        <Button shape="circle" aria-label="上一款" icon={<LeftOutlined/>} onClick={()=>step(-1)}/>
        <span>{large.hint}</span>
        <Button shape="circle" aria-label="下一款" icon={<RightOutlined/>} onClick={()=>step(1)}/>
      </div>
    </div>:<>
      {!purpose&&<p className="hint">{style?'用同一幅「小兔和蝴蝶」比较画风。这里是本地示意图，实际效果可用所选模型试画。':'原图始终无字。阅读时可以隐藏文字，导出手机图文可选全图浮字或图上文下。'}</p>}
      <div className={'gallery-grid gallery-'+kind}>
        {options.map((item,index)=><div key={item.key} className="art-tile">
          <button type="button" className="art-option" aria-pressed={selected===item.key} disabled={!!item.disabled}
            onClick={()=>select(item.key)} aria-label={item.name}>
            {demo(item)}
            <span className="art-name">{item.name}{item.purpose&&<span className="purpose-ratio">{item.purpose.ratio}</span>}{item.disabled?' · 当前版本':''}
              {item.key===selected?<CheckCircleFilled/>:<span className="art-ring"/>}
            </span>
            {purpose&&<Specs item={item}/>}
          </button>
          <button type="button" className="art-zoom" aria-label={'放大查看'+item.name} onClick={()=>setZoom(index)}>
            <ExpandOutlined/>
          </button>
        </div>)}
      </div>
      <p className="art-tip" aria-live="polite">{isSelected?<><strong>{chosen.name}</strong>　{chosen.hint}</>:'当前使用自选画幅。选中并应用用途后将更换画幅。'}</p>
    </>}
  </Modal>
}
