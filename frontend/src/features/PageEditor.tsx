import {useState} from 'react'
import {Alert,Button,Input,Modal} from 'antd'
import {api,reason,type Home,type Page} from '../api'
import {UsageInfo} from '../shared/UsageInfo'
import {Field,TextControls,layouts} from '../shared/Controls'
import {textChoice,rememberText,type TextChoice} from '../shared/catalog'

type Props={data:Home;page:Page;cast:string;pages:Page[];style:string;size?:string;prefix?:string;audience?:number;layout?:string;choice?:TextChoice;close:()=>void;save:(page:Page)=>Promise<void>}
export function PageEditor({data,page,cast,pages,style,size,prefix,audience,layout,choice,close,save}:Props){
  const [current,set]=useState(page)
  const [target,select]=useState(()=>choice??textChoice(data,'plan'))
  const [instruction,change]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  const group=data.textProviders.find(g=>g.id===target.textProvider)
  function adjacent(num:number){
    const row=pages.find(p=>p.num===num)
    return row&&{text:row.text,prompt:row.prompt}
  }
  const previous=adjacent(page.num-1)
  const next=adjacent(page.num+1)
  async function run(rewrite:boolean){
    if(busy)return
    setBusy(true)
    fail('')
    try{
      if(rewrite){
        rememberText('plan',target)
        const {prompt}=await api<{prompt:string}>('rewrite',{...target,text:current.text,prompt:current.prompt,cast,instruction,style,size,prefix,audience,layout,previous,next})
        set({...current,prompt})
      }else{
        await save(current)
        close()
      }
    }catch(e){fail(reason(e))}finally{setBusy(false)}
  }
  return <Modal open width={690} title={'第 '+page.num+' 页 · '+(choice?'插画提示词':'修改书页')} mask={{closable:false}}
    onCancel={close} closable={!busy} cancelButtonProps={{disabled:busy}} onOk={()=>run(false)}
    okButtonProps={{disabled:busy||!current.prompt.trim()||!current.text.trim()}} okText="保存修改" cancelText="取消">
    {choice?<p className="story-text">{page.text.trim()}</p>:<>
      <Field label="本页原文"><Input.TextArea disabled={busy} aria-label="本页原文" autoSize={{minRows:2,maxRows:6}} value={current.text}
        onChange={e=>set({...current,text:e.target.value})}/></Field>
      <Field label="共读问题（留空可隐藏）"><Input disabled={busy} maxLength={100} value={current.question} onChange={e=>set({...current,question:e.target.value})}/></Field>
    </>}
    <Field label="最终生图提示词" hint="保存不会发起生图，已有插图将保留。">
      <Input.TextArea aria-label="最终生图提示词" autoSize={{minRows:5,maxRows:12}} maxLength={6000} disabled={busy} value={current.prompt} onChange={e=>set({...current,prompt:e.target.value})}/>
    </Field>
    {group&&<>
      {!choice&&<TextControls data={data} value={target} onChange={select}/>}
      <p className="hint">{style.split('，')[0]} · {layouts[page.layout]}{(previous||next)&&' · 重写时参考相邻页，保持人物和道具连贯。'}</p>
      <div className="rewrite"><Input disabled={busy} placeholder="例如，用近景表现小兔的惊讶（选填）" value={instruction} maxLength={500} onChange={e=>change(e.target.value)}/>
        <Button loading={busy} disabled={!target.textModel||!current.prompt.trim()} onClick={()=>run(true)}>AI 重写本页</Button>
        <UsageInfo>将本页和相邻页的文字、提示词及修改要求交给「{group.name}」的 {target.textModel}，保存后才会生效。</UsageInfo></div>
    </>}
    {current.prompt!==page.prompt&&<Button type="link" disabled={busy} onClick={()=>set({...current,prompt:page.prompt})}>恢复原提示词</Button>}
    {error&&<Alert type="error" title={error}/>}
  </Modal>
}
