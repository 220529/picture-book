import {connect,migrate} from './database.mjs'
const db=await connect(process.env.BOOK_MIGRATION_URL,1)
try { await migrate(db); console.log('绘本库结构已就绪') }
finally { await db.close() }
