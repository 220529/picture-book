import {Popover,Button} from 'antd'
import {InfoCircleOutlined} from '@ant-design/icons'
import type {ReactNode} from 'react'

export function UsageInfo({children}:{children:ReactNode}){
  return <Popover trigger={['hover','focus','click']} title="本次生成" content={
    <div style={{width:'min(280px, 70vw)',overflowWrap:'anywhere'}}>{children}
      <p className="hint">调用模型可能产生费用，按所选服务的规则计费。</p>
    </div>}>
    <Button type="text" size="small" aria-label="查看生成和费用说明" icon={<InfoCircleOutlined/>}/>
  </Popover>
}
