import {useEffect,useRef,useState} from 'react'
import {Alert,Button,Checkbox,Input,Modal,Select,Space} from 'antd'
import {PictureOutlined} from '@ant-design/icons'
import {api,reason,type Drawing,type Home,type Manuscript,type Trial} from '../api'
import {Field,layouts} from '../shared/Controls'
import {drawIssue} from '../shared/options'
import {textSpots,type TextSpot} from '../../../shared/floatText'
import {Picture} from '../shared/Picture'
import {purposeFor,pixels} from '../shared/artPreferences'
import {UsageInfo} from '../shared/UsageInfo'
import {TrialStatus} from '../shared/TrialStatus'

// 只缩小试画生成的参考副本，保留原始宽高比。手选的文件在读取前限制大小。
export async function shrinkTrial(src:string){
  const image=new Image()
  image.src=src
  await image.decode()
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight))
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale))
  canvas.height=Math.max(1,Math.round(image.naturalHeight*scale))
  const context=canvas.getContext('2d')
  if(!context)throw Error('无法缩小试画，请选择 4 MB 以内的图片。')
  context.fillStyle='#fff'
  context.fillRect(0,0,canvas.width,canvas.height)
  context.drawImage(image,0,0,canvas.width,canvas.height)
  const output=canvas.toDataURL('image/jpeg',.88)
  if(!output.startsWith('data:image/jpeg;base64,')||output.length>5592408)throw Error('请另选一张 4 MB 以内的参考图。')
  return output
}

// 本页试画直接叠加已确认的原文，不合并进原图或角色参考图。
export function PageTrialImage({src,text}:{src:string;text?:string}){
  const image=useRef<HTMLImageElement>(null)
  const [spots,update]=useState<TextSpot[]>()
  const [index,move]=useState(0)
  const [hidden,hide]=useState(false)
  useEffect(()=>{
    const img=image.current
    if(!img||!text)return
    function measure(){
      if(!img?.naturalWidth||!text)return
      update(textSpots(img,img.clientWidth,img.clientHeight,text,Math.max(17,Math.round(img.clientWidth*.045))))
    }
    img.addEventListener('load',measure)
    const observer=new ResizeObserver(measure)
    observer.observe(img)
    measure()
    return ()=>{observer.disconnect();img.removeEventListener('load',measure)}
  },[src,text])
  const spot=spots?.length?spots[index%spots.length]:undefined
  return <>
    {text&&<div className="row">
      <span className="hint">{hidden?'无字原图':spots&&!spot?'留白不足，文字移到图下':'全图浮字预览'}</span>
      <Space size="small">
        {!hidden&&spots&&spots.length>1&&<Button size="small" onClick={()=>move(index+1)}>换个位置</Button>}
        <Button size="small" onClick={()=>hide(!hidden)}>{hidden?'预览排版':'看原图'}</Button>
      </Space>
    </div>}
    <div style={{position:'relative',width:'fit-content',maxWidth:'100%',margin:'10px auto'}}>
      <img ref={image} style={{maxWidth:'100%',maxHeight:'60dvh',display:'block'}} src={src} alt="本页试画"/>
      {!hidden&&spot&&<span style={{position:'absolute',left:spot.x,top:spot.y,color:spot.ink,
        font:spot.font,lineHeight:spot.leading+'px',whiteSpace:'pre'}}>{spot.lines.join('\n')}</span>}
    </div>
    {!hidden&&spots&&!spot&&<p>{text}</p>}
  </>
}

type Props={
  data:Home;text:Manuscript;drawing:Drawing;reference?:string;saving:boolean
  close:()=>void;useReference:(src:string)=>Promise<void>
}
export function SceneTrial({data,text,drawing,reference,saving,close,useReference}:Props){
  const first=text.story.trim().split(/\n+/)[0].slice(0,1500)
  const [scene,setScene]=useState(first?-2:0)
  const [prompt,setPrompt]=useState(first||data.samples[0][1])
  const [withRef,setWithRef]=useState(!!reference)
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  const [result,setResult]=useState<Trial>()
  const group=data.imageProviders.find(g=>g.id===drawing.provider)
  const ratio=purposeFor(drawing.size)?.ratio
  const issue=drawIssue(group,drawing,data.drawLimits.max)
  const locked=busy||saving
  const image=withRef?reference:undefined
  async function run(){
    if(locked||!group||issue||!prompt.trim())return
    setBusy(true)
    fail('')
    try{
      const {style,cast,audience,layout,freedom,prefix}=text
      const {model,size,quality}=drawing
      setResult(await api<Trial>('test',{id:group.id,model,size,quality,style,cast,audience,layout,freedom,prefix,
        reference:image,prompt:prompt.trim()}))
    }catch(e){fail(reason(e))}finally{setBusy(false)}
  }
  return <Modal open width={620} title="先试画一张" onCancel={close} closable={!locked} keyboard={!locked} mask={{closable:false}}
    footer={<Space wrap>
      <Button onClick={close} disabled={locked}>返回书稿</Button>
      {result&&<Button type="primary" loading={saving} disabled={busy} onClick={()=>useReference(result.src)}>用作角色参考图</Button>}
    </Space>}>
    <p>{data.styles[text.style].split('，')[0]} · {layouts[text.layout??'auto']} · {data.audiences[text.audience??data.defaultAudience]} · {ratio&&ratio+' · '}{group?.protocol==='gemini'?'尺寸随画质':pixels(drawing.size)}</p>
    <p className="hint">{group?.name} · {drawing.model} · {drawing.quality==='auto'?'默认画质':drawing.quality}</p>
    <p className="hint">沿用书稿的画风、角色和构图要求。直接试画无字插图，正式分镜时再由文本 AI 写每页提示词。</p>
    <Field label="试画场景">
      <Select aria-label="试画场景" disabled={locked} value={scene} onChange={n=>{
        setScene(n);setPrompt(n===-2?first:data.samples[n]?.[1]??'')
      }} options={[...(first?[{label:'故事开头',value:-2}]:[]),...data.samples.map(([label],value)=>({label,value})),{label:'自己写',value:-1}]}/>
    </Field>
    <Field label="画面描述" hint="这里的修改不会影响故事原文。试画结束前请留在本页。">
      <Input.TextArea aria-label="试画描述" disabled={locked} maxLength={1500} autoSize={{minRows:3,maxRows:6}}
        value={prompt} onChange={e=>{setScene(-1);setPrompt(e.target.value)}}/>
    </Field>
    <Space wrap>
      {reference&&<Checkbox disabled={locked} checked={withRef} onChange={e=>setWithRef(e.target.checked)}>带上当前参考图</Checkbox>}
      <Button type="primary" disabled={!!issue||saving||!prompt.trim()} onClick={run} loading={busy} icon={<PictureOutlined/>}>
        {busy?'试画中…':result?'重新试画':'试画一张'}
      </Button>
      <UsageInfo>将场景、画面要求{image?'和参考图':''}发给「{group?.name}」的 {drawing.model}，试画一张无字插画。</UsageInfo>
    </Space>
    {busy&&<TrialStatus provider={drawing.provider}/>}
    {(issue||error)&&<Alert type="warning" title={issue||error} showIcon/>}
    {result&&<>
      <p className="hint">上次试画 · {result.total} 秒。用作参考后，正式绘图仍会单独绘制每一页。</p>
      <Picture src={result.src} alt="试画结果"/>
    </>}
  </Modal>
}
