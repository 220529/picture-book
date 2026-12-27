import {useState} from 'react'
import {Alert,Button,Input,Modal,Space} from 'antd'
import {settingFields,settingLimit,visualSetting,type VisualSetting} from '../../../shared/visualSetting'
import {reason,type Book} from '../api'
import {Field} from '../shared/Controls'

// 仅在用户主动选用时填入。新书由文本模型根据故事决定背景。
const examples:Record<string,VisualSetting>={
  田园童话:{
    period:'中国小朋友熟悉的乡间田野，空气清新，景物自然亲切。',
    wardrobe:'动物保留自然体态，用眼神、耳朵、四肢表现情绪。人物穿日常朴素衣物，儿童穿舒适童装。',
    places:'淡绿植被、浅色泥土和灰色山石，乡间器物采用竹木和棉布材质。'
  },
  欧洲古典童话:{
    period:'近代工业化以前的欧洲童话王国，宫廷与市镇属于同一时代和地域。',
    wardrobe:'宫廷礼服用天鹅绒、白色褶领、刺绣长外套、及膝裤、长袜和搭扣鞋，贵族戴软帽或露出卷发。市民和儿童穿亚麻衬衫、系带马甲、布裙、围裙、软布帽和皮鞋。远处群众也穿同期装束，避开中式官帽官服与现代便装。',
    places:'石砌拱门、雕花高窗、烛台、橡木家具；街上是尖顶瓦房、石板路、木摊和马车。'
  },
  古代中国市井:{
    period:'宋代江南水乡的街市和庭院，沿用同一时期的生活风貌。',
    wardrobe:'居民穿交领布衫、褙子、长裙、布鞋，头戴幞头或束发。孩子穿短衫长裤，梳双髻。远处行人也用同期衣饰。',
    places:'白墙黛瓦、木构铺面、格窗、石拱桥、乌篷船、竹篮与油灯。'
  }
}
type Props={book:Pick<Book,'title'|'pages'|'setting'>;close:()=>void;saveSetting:(value:VisualSetting)=>Promise<void>;draft?:boolean}
export function SettingEditor({book,close,saveSetting,draft}:Props){
  const [initial]=useState(book.setting)
  const [value,set]=useState<VisualSetting>(initial??{period:'',wardrobe:'',places:''})
  const [busy,saving]=useState(false)
  const [error,fail]=useState('')
  const setting=visualSetting(value)
  async function save(){
    if(!setting||busy)return
    saving(true)
    try{
      await saveSetting(setting)
    }catch(e){fail(reason(e));saving(false)}
  }
  return <Modal open title="统一画面设定" onCancel={close} closable={!busy} keyboard={!busy} mask={{closable:false}}
    okText="应用到全书" cancelText="取消" onOk={save} confirmLoading={busy} cancelButtonProps={{disabled:busy}}
    okButtonProps={{disabled:!setting||JSON.stringify(setting)===JSON.stringify(initial)}} width={580}>
    <p>以下规则适用于《{book.title}》全部 {book.pages.length} 幅画。只在某几页出现的物件请写在对应页。保存会保留现有插画。</p>
    <Space wrap style={{margin:'14px 0'}}>
      <span className="hint">填入示例</span>
      {Object.entries(examples).map(([name,v])=><Button key={name} size="small" disabled={busy} onClick={()=>set(v)}>{name}</Button>)}
      {initial&&<Button type="link" size="small" disabled={busy} onClick={()=>set(initial)}>恢复原设定</Button>}
    </Space>
    {settingFields.map(({label,key,example})=><Field key={key} label={label}>
      <Input.TextArea aria-label={label} disabled={busy} value={value[key]} maxLength={settingLimit}
        placeholder={example} autoSize={{minRows:2,maxRows:5}} onChange={e=>set({...value,[key]:e.target.value})}/>
    </Field>)}
    <p className="hint">{draft?'建议选有配角的页面试画，核对人物、服装和道具后再生成全书。':'这里保留原角色表和各页构图。想换角色造型或重排场景，可用「更多 → 重新设计插画」。'}</p>
    {error&&<Alert type="error" showIcon title={error}/>}
  </Modal>
}
