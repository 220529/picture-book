import {useState} from 'react'
import {Alert,Button,Input,Modal,Segmented} from 'antd'
import {api,reason,type Manuscript} from '../api'
import type {TextChoice} from '../shared/catalog'
import {pageDensity,wordCount} from '../../../shared/readingDensity'
import {storyUnits,suggestEnds} from '../../../shared/pagination'

type Props={
  text:Manuscript;images:number;target:TextChoice
  close:()=>void;apply:(story:string)=>void
}
// 只生成候选稿，采用前不改动原文、分页和书稿。
export function CondenseStory({text,images,target,close,apply}:Props){
  const [busy,setBusy]=useState(false)
  const [result,setResult]=useState('')
  const [error,fail]=useState('')
  const [original,compare]=useState(false)
  const words=wordCount(text.story)
  const units=storyUnits(result.trim())
  const ends=suggestEnds(units,images,text.audience)
  const stats=pageDensity(ends.map((n,i)=>units.slice(ends[i-1]??0,n).join('')),text.audience)
  const valid=!!ends.length&&result.trim().length<=6000&&stats.words>0&&stats.words<words
  async function run(){
    if(busy)return
    fail('')
    setBusy(true)
    try{
      const next=await api<{story:string}>('condense',{...target,title:text.title,story:text.story,images,audience:text.audience})
      setResult(next.story)
      compare(false)
    }catch(e){fail(reason(e))}finally{setBusy(false)}
  }
  return <Modal open title="按页数精简正文" onCancel={close} closable={!busy} keyboard={!busy} mask={{closable:false}}
    width={640} footer={<>
      <Button disabled={busy} onClick={close}>保留原文</Button>
      {result?<Button type="primary" disabled={!valid||busy} onClick={()=>apply(result.trim())}>采用精简版</Button>:
        <Button type="primary" loading={busy} onClick={run}>生成精简版</Button>}
    </>}>
    <p>原文 {words} 字 · {images} 幅插画 · {target.textModel}</p>
    <p className="hint">按共读年龄和故事节奏精简重复描写，保留关键对白、转折和结局。只调用一次文本服务，确认前原文和分镜保留。</p>
    {error&&<Alert type="error" showIcon title={error}/>}
    {result&&<>
      <Segmented aria-label="精简前后对照" style={{margin:'10px 0'}} value={original?'原文':'精简版'} options={['精简版','原文']} onChange={v=>compare(v==='原文')}/>
      <Input.TextArea aria-label="对照故事" readOnly={original} value={original?text.story:result} autoSize={{minRows:6,maxRows:12}}
        onChange={e=>setResult(e.target.value||' ')}/>
      <p className="hint">精简版 {wordCount(result)} 字。{!valid?'请保留足够的分镜片段，正文应比原文短。':
        '本地试排最多一幅 '+stats.max+' 字。'+(stats.over?'仍有 '+stats.over+' 幅偏密，可以继续编辑。':'')}</p>
      <Alert type="info" showIcon title="采用后需要重新分镜。提交前可以恢复原文。"/>
    </>}
  </Modal>
}
