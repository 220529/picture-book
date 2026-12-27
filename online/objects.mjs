// API 与 Worker 分别使用只读和读写身份，凭证由进程环境注入。
export async function storage(env) {
  const {BOOK_OSS_BUCKET:bucket,BOOK_OSS_ID:accessKeyId,BOOK_OSS_SECRET:accessKeySecret,BOOK_OSS_TOKEN:stsToken}=env
  if(!bucket || !accessKeyId || !accessKeySecret) throw Error('缺少私有 OSS 配置')
  const {default:OSS}=await import('ali-oss')
  const client=new OSS({region:'oss-cn-beijing',internal:true,secure:true,bucket,accessKeyId,accessKeySecret,stsToken})
  return {
    async put(key,data) {await client.put('books/'+key,data)},
    async get(key) {return (await client.get('books/'+key)).content},
    async stream(key) {return (await client.getStream('books/'+key)).stream}
  }
}
