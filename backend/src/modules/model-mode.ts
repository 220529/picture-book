// 本机超级管理员默认采用自用流程。其它环境保留模型授权与每日次数检查。
export function localModelSelfUse(superuser:boolean,stage=process.env.PB_STAGE,
  controls=process.env.PB_DEV_MODEL_CONTROLS){
  return stage==='development'&&superuser&&controls!=='on'
}
