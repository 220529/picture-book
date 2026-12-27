import {Checkbox,Space} from 'antd'
import {sceneSources} from '../../../shared/scene'
import {UsageInfo} from './UsageInfo'
import type {Page} from '../api'

type Props={pages:Page[];checked:boolean;change:(checked:boolean)=>void;spread?:boolean;disabled?:boolean}
export function SceneReference({pages,checked,change,spread,disabled}:Props){
  const sources=sceneSources(pages)
  if(!sources.size)return null
  const [page,first]=sources.entries().next().value!
  const label=(n:number)=>spread?(2*n-1)+'–'+2*n:n
  return <Space size={0}>
    <Checkbox disabled={disabled} checked={checked} onChange={e=>change(e.target.checked)}>同场景参考首图</Checkbox>
    <UsageInfo>
      正式绘制时，同一视角的后续页会把该场景第一幅插画发给图片服务，帮助固定地标和远近关系。
      例如第 {label(page)} 页参考第 {label(first)} 页。不同场景仍能并行绘制。
      <p>需要服务支持参考图。已有首图会直接使用。若首图缺失或超过 4 MB，按普通方式绘制。每次只发一张参考图，同场景首图优先于角色参考图。</p>
      仅本次打开期间有效。
    </UsageInfo>
  </Space>
}
