import {type VisualSetting,withSetting,withoutSetting,settingLine} from '../../../shared/visualSetting'
import type {BookFormat} from '../../../shared/bookFormat'
import {useState} from 'react'
import {Alert,Button,ConfigProvider,Input,Modal} from 'antd'
import {api,reason,type Home,type Page} from '../api'
import {UsageInfo} from '../shared/UsageInfo'
import {Field,TextControls,layouts} from '../shared/Controls'
import {textChoice,rememberText,type TextChoice} from '../shared/catalog'

type Props={setting?:VisualSetting;data:Home;page:Page;instruction?:string;cast:string;pages:Page[];style:string;size?:string;format?:BookFormat;prefix?:string;audience?:number;layout?:string;choice?:TextChoice;close:()=>void;save:(page:Page)=>Promise<void>}
export function PageEditor({data,setting,page,instruction:initial='',cast,pages,style,size,format,prefix,audience,layout,choice,close,save}:Props){
  const [current,set]=useState({...page,prompt:setting?withoutSetting(page.prompt):page.prompt})
  const [target,select]=useState(()=>choice??textChoice(data,'plan'))
  const [instruction,change]=useState(initial)
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  const group=data.textProviders.find(g=>g.id===target.textProvider&&!g.issue&&!g.needsKey)
  const [advanced,expand]=useState(!group)
  const pending=!!instruction.trim()
  const valid=!!current.text.trim()&&!!current.prompt.trim()
  const canRewrite=!!group&&!!target.textModel.trim()&&valid
  function adjacent(num:number){
    const row=pages.find(p=>p.num===num)
    return row&&{text:row.text,prompt:row.prompt}
  }
  const previous=adjacent(page.num-1)
  const next=adjacent(page.num+1)
  async function run(preview=false){
    const rewrite=preview||pending
    if(busy||!valid||rewrite&&!canRewrite)return
    setBusy(true)
    fail('')
    try{
      let edited=current
      if(rewrite){
        rememberText('plan',target)
        const {prompt}=await api<{prompt:string}>('rewrite',{...target,setting,text:current.text,prompt:current.prompt,cast,instruction,style,size,format,prefix,audience,layout,previous,next})
        edited={...current,prompt:setting?withoutSetting(prompt):prompt}
        set(edited)
        change('')
        if(preview){expand(true);return}
      }
      await save({...edited,prompt:withSetting(edited.prompt,setting)})
      close()
    }catch(e){fail(reason(e))}finally{setBusy(false)}
  }
  return <Modal open width={690} title={'第 '+page.num+' 页 · '+(choice?'调整画面':'修改书页')} mask={{closable:false}}
    onCancel={close} closable={!busy} cancelButtonProps={{disabled:busy}} onOk={()=>run()} confirmLoading={busy}
    okButtonProps={{disabled:busy||!valid||pending&&!canRewrite}} okText={pending?'AI 调整并保存':'保存修改'} cancelText="取消">
    {choice?<p className="story-text">{page.text.trim()}</p>:<>
      <Field label="本页原文"><Input.TextArea disabled={busy} aria-label="本页原文" autoSize={{minRows:2,maxRows:6}} value={current.text}
        onChange={e=>set({...current,text:e.target.value})}/></Field>
    </>}
    {group&&<Field label="想怎么调整画面？" action={<UsageInfo>将本页和相邻页的文字、提示词及修改要求交给「{group.name}」的 {target.textModel}，只调整本页插画提示词。</UsageInfo>}>
      <Input.TextArea disabled={busy} aria-label="画面修改要求" autoSize={{minRows:2,maxRows:5}} maxLength={500}
        placeholder="例如，让小兔的表情更惊讶一些。" value={instruction} onChange={e=>change(e.target.value)}/>
    </Field>}
    <p className="hint">保存不会生成插画。{page.image?'现有插画会保留，重画本页时生效。':'绘制本页时生效。'}</p>
    <details className="model-details" open={advanced} onToggle={e=>expand(e.currentTarget.open)}>
      <summary>插画提示词{group&&!choice?'与文本设置':''}</summary>
      {setting&&<p className="hint">{settingLine(setting)}</p>}
      {group&&!choice&&<ConfigProvider componentDisabled={busy}><TextControls data={data} value={target} onChange={select}/></ConfigProvider>}
      <Field label={setting?'本页生图提示词（自动附上全书设定）':'最终生图提示词'}>
        <Input.TextArea aria-label="最终生图提示词" autoSize={{minRows:5,maxRows:12}} maxLength={6000} disabled={busy}
          value={current.prompt} onChange={e=>set({...current,prompt:e.target.value})}/>
      </Field>
      <p className="hint">{style.split('，')[0]} · {layouts[page.layout]}</p>
      {group&&<Button disabled={busy||!canRewrite} onClick={()=>run(true)}>AI 重写提示词</Button>}
      {withSetting(current.prompt,setting)!==page.prompt&&<Button type="link" disabled={busy} onClick={()=>set({...current,prompt:setting?withoutSetting(page.prompt):page.prompt})}>恢复原提示词</Button>}
    </details>
    {error&&<Alert type="error" title={error}/>}
  </Modal>
}
