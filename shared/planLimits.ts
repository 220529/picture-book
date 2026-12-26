// 只用于分镜和整书改写。指定固定上限时不再自动加量。
export const retryLimits=[8192,16384,32768,65536]
export const minPlanTokens=1024
export const maxPlanTokens=65536

export function planBudget(effort?:string,fixed?:number){
  const initial=fixed||(effort==='xhigh'?32768:16384)
  return {initial,retry:fixed?undefined:Math.min(initial*2,maxPlanTokens)}
}
