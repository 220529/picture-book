export async function api(path,body) {
  const response=await fetch('/api/'+path,body===undefined ? {} : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'
  })
  const result=await response.json()
  if(!response.ok)throw new Error(result.error || '操作失败。')
  return result
}
