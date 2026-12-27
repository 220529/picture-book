// 只有应用主动构造的提示可以进入 HTTP 响应或绘本的错误字段。
export class Notice extends Error {}
// 只有服务明确报告输出被截断，整书分镜才可以用更高上限重试。
export class TextLengthLimit extends Notice {}
// 中转明确拒绝的请求可直接续画。结果不明的请求要按原任务编号确认。
export class ImageRejected extends Notice {}

export function friendly(error: unknown): string {
  if (error instanceof Notice) return error.message
  if (error instanceof Error && error.name === 'AbortError') return '已停止或超时。'
  return '操作中断，请检查本地文件或网络。'
}
