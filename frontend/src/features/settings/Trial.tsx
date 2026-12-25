import {useEffect,useState} from 'react'
import {Alert,App,Button,ConfigProvider,Input,Select,Upload} from 'antd'
import {PictureOutlined,UploadOutlined} from '@ant-design/icons'
import {api,reason,transferText,type Art,type Home,type Trial,type Progress,type ServiceInput} from '../../api'
import {ArtOptions,Field,StyleSelect,ModelSelect} from '../../shared/Controls'
import {Picture} from '../../shared/Picture'

function readReference(file:File){
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>4*1024*1024)throw Error('请选择 4 MB 以内的 PNG、JPEG 或 WebP 图片。')
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result))
    reader.onerror=()=>reject(Error('无法读取图片。'))
    reader.readAsDataURL(file)
  })
}
export function TrialPanel({data,source,initial,onBusy}:{data:Home;source:()=>ServiceInput;initial?:string;onBusy?:(busy:boolean)=>void}){
  const [model,setModel]=useState(initial)
  const [mode,setMode]=useState('text')
  const [scene,setScene]=useState(0)
  const [prompt,setPrompt]=useState(data.samples[0][1])
  const [style,setStyle]=useState(0)
  const [art,setArt]=useState<Art>({})
  const {modal}=App.useApp()
  const [reference,setReference]=useState<File>()
  const [result,setResult]=useState<Trial>()
  const [busy,setBusy]=useState<string>()
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const upload=mode==='image'
  useEffect(()=>{
    if(busy===undefined)return
    let stale=false
    const timer=setInterval(async()=>{
      const state=await api<Progress>('progress').catch(()=>undefined)
      const test=state?.tests.find(t=>t.providerId===busy)
      if(test&&!stale)setStatus(transferText(test))
    },2000)
    return ()=>{stale=true;clearInterval(timer)}
  },[busy])
  async function run(){
    if(busy!==undefined)return
    try{
      const input=source()
      const picked=model??input.model
      if(!picked?.trim()||!prompt.trim())throw Error('请选择模型并填写画面描述。')
      if(upload&&!reference)throw Error('请选择参考图。')
      const target=input.base?new URL(input.base).host:input.name
      if(upload&&!await modal.confirm({title:'发送参考图？',content:'将参考图和画面描述发送给「'+target+'」，用 '+picked+' 试画一张。',okText:'上传并试画',cancelText:'取消'}))return
      setError('')
      setResult(undefined)
      setBusy(input.id||'')
      onBusy?.(true)
      setStatus('等待图片…')
      const image=upload&&reference?await readReference(reference):undefined
      const output=await api<Trial>('test',{...input,model:picked.trim(),style,...art,prompt,reference:image})
      setResult(output)
      setStatus(`试画成功 · ${picked} · ${output.total} 秒 · ${(output.bytes/1e6).toFixed(2)} MB`)
    }catch(e){setStatus('');setError(reason(e))}
    finally{setBusy(undefined);onBusy?.(false)}
  }
  return <div className="trial">
    <ConfigProvider componentDisabled={busy!==undefined}>
    {initial&&<ModelSelect source={source} value={model||''} onChange={setModel}/>}
    <div className="pair">
      <Field label="生成方式"><Select aria-label="生成方式" value={mode} onChange={setMode} options={[
        {value:'text',label:'文字生图'},{value:'image',label:'参考图生图'}]}/></Field>
      <StyleSelect styles={data.styles} value={style} onChange={setStyle}/>
    </div>
    <ArtOptions data={data} value={art} onChange={change=>setArt({...art,...change})}/>
    {upload&&<Field label="参考图" hint="最多 4 MB，确认后才发送给中转。需支持图片编辑接口，请勿上传隐私图片。">
      <Upload accept="image/png,image/jpeg,image/webp" maxCount={1} beforeUpload={file=>{setReference(file);return false}}
        onRemove={()=>setReference(undefined)}><Button icon={<UploadOutlined/>}>选择参考图</Button></Upload>
    </Field>}
    <Field label="试画场景"><Select aria-label="试画场景" value={scene} onChange={n=>{setScene(n);setPrompt(data.samples[n]?.[1]||'')}}
      options={[...data.samples.map(([label],value)=>({label,value})),{label:'自己写',value:-1}]}/></Field>
    <Field label="画面描述"><Input.TextArea aria-label="画面描述" rows={3} maxLength={1500} value={prompt} onChange={e=>{setScene(-1);setPrompt(e.target.value)}}/></Field>
    </ConfigProvider>
    <Button type="primary" icon={<PictureOutlined/>} loading={busy!==undefined} onClick={run}>试画一张</Button>
    {status&&<p role="status">{status}</p>}
    {error&&<Alert type="error" title={error}/>}
    {result&&<Picture src={result.src} alt="试画插图"/>}
  </div>
}
