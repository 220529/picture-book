-- 两个只读视图供本机查阅。视图按调用者权限访问底表，不授予额外权限。
CREATE VIEW book_overview WITH (security_invoker=true) AS
SELECT w.id AS "作品编号",w.title AS "书名",b.style AS "画风",
  CASE WHEN w.sample THEN '样品' WHEN w.confirmed THEN '已确认'
       WHEN b.options->>'manuscript'='true' THEN '书稿' ELSE '绘本草稿' END AS "阶段",
  w.revision AS "修订号",p.total AS "总页数",p.ready AS "已配图页数",
  p.total-p.ready AS "缺图页数",v.total AS "历史版本数",b.reading_page AS "阅读页码",
  w.updated_at AS "更新时间"
FROM works w JOIN picture_books b ON b.work_id=w.id
CROSS JOIN LATERAL (
  SELECT count(*) AS total,count(reading_id) AS ready FROM pages WHERE work_id=w.id
) p
CROSS JOIN LATERAL (SELECT count(*) AS total FROM book_versions WHERE work_id=w.id) v;

-- 每一行对应一个字段。按外键列的实际顺序配对，保留一个字段指向多个目标的情况。
CREATE VIEW data_dictionary WITH (security_invoker=true) AS
WITH links AS (
  SELECT k.conrelid,cols.src,string_agg(DISTINCT parent.relname||'.'||dest.attname,
    '、' ORDER BY parent.relname||'.'||dest.attname) AS targets
  FROM pg_constraint k
  JOIN pg_class parent ON parent.oid=k.confrelid
  CROSS JOIN LATERAL unnest(k.conkey,k.confkey) AS cols(src,dst)
  JOIN pg_attribute dest ON dest.attrelid=k.confrelid AND dest.attnum=cols.dst
  WHERE k.contype='f' AND k.connamespace='public'::regnamespace
  GROUP BY k.conrelid,cols.src
)
SELECT c.relname AS "表名",obj_description(c.oid,'pg_class') AS "表说明",
  CASE c.relkind WHEN 'v' THEN '视图' ELSE '表' END AS "对象类型",
  a.attnum AS "序号",a.attname AS "字段名",col_description(c.oid,a.attnum) AS "字段说明",
  format_type(a.atttypid,a.atttypmod) AS "类型",
  CASE WHEN a.attnum=ANY(pk.conkey) THEN '是' ELSE '否' END AS "主键",
  links.targets AS "外键指向",
  CASE WHEN c.relkind='v' THEN NULL WHEN a.attnotnull THEN '否' ELSE '是' END AS "允许为空",
  CASE WHEN a.attidentity<>'' THEN '自增编号' WHEN a.attgenerated<>'' THEN '自动计算 '||pg_get_expr(d.adbin,d.adrelid)
       ELSE pg_get_expr(d.adbin,d.adrelid) END AS "默认值或生成规则"
FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
LEFT JOIN pg_constraint pk ON pk.conrelid=c.oid AND pk.contype='p'
LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
LEFT JOIN links ON links.conrelid=c.oid AND links.src=a.attnum
WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','v')
  AND a.attnum>0 AND NOT a.attisdropped AND has_table_privilege(c.oid,'SELECT')
ORDER BY c.relname,a.attnum;

COMMENT ON TABLE migrations IS '已执行的数据库迁移，每个脚本一行';
COMMENT ON COLUMN migrations.name IS '迁移脚本文件名，前三位表示执行顺序';
COMMENT ON COLUMN migrations.digest IS '脚本内容的 SHA-256 摘要，启动时校验已执行脚本是否变更';

COMMENT ON TABLE accounts IS '登录账号，可加入多个书库';
COMMENT ON COLUMN accounts.id IS '账号编号，在各个书库中保持一致';
COMMENT ON COLUMN accounts.login IS '登录名，去除首尾空格并转成小写后唯一';
COMMENT ON COLUMN accounts.password_hash IS '带盐的口令校验值，空值表示尚未设置口令，请勿分享';
COMMENT ON COLUMN accounts.manages_models IS '是否有权管理模型目录，与书库管理员角色分开授予';

COMMENT ON TABLE libraries IS '书库及全体成员共享的每日额度';
COMMENT ON COLUMN libraries.id IS '书库编号，划分作品和成员的访问范围';
COMMENT ON COLUMN libraries.daily_images IS '全库每日可用绘图次数';
COMMENT ON COLUMN libraries.daily_text IS '全库每日可用文字请求次数';
COMMENT ON COLUMN libraries.daily_fen IS '全库每日预算上限，单位为分，仅约束开启预留的模型';

COMMENT ON TABLE memberships IS '账号在指定书库的角色、额度和个人偏好';
COMMENT ON COLUMN memberships.library_id IS '所属书库编号，与账号编号共同标识一条成员记录';
COMMENT ON COLUMN memberships.user_id IS '成员账号编号';
COMMENT ON COLUMN memberships.role IS '本库角色，admin 为管理员，creator 为创作者';
COMMENT ON COLUMN memberships.daily_images IS '成员每日可用绘图次数，同时受书库额度限制';
COMMENT ON COLUMN memberships.disabled IS '是否停用该成员在当前书库的访问权限';
COMMENT ON COLUMN memberships.daily_text IS '成员每日可用文字请求次数';
COMMENT ON COLUMN memberships.daily_fen IS '成员每日预算上限，单位为分';
COMMENT ON COLUMN memberships.models IS '允许使用的模型代码列表，模型还需在目录中启用';
COMMENT ON COLUMN memberships.typography IS '手机阅读、大屏阅读和导出各自的字体与字号';
COMMENT ON COLUMN memberships.creation IS '个人创作偏好，含默认画风、画幅、模型与同场景参考';
COMMENT ON COLUMN memberships.scratch IS '尚未建书的新稿内容与同步令牌，清空后保留令牌以防旧稿重传';

COMMENT ON TABLE invitations IS '书库邀请，激活后消费';
COMMENT ON COLUMN invitations.digest IS '邀请码的摘要，用于核对和防止重复激活';
COMMENT ON COLUMN invitations.library_id IS '邀请加入的书库编号';
COMMENT ON COLUMN invitations.user_id IS '已预留的账号编号，空值表示在激活时创建账号';
COMMENT ON COLUMN invitations.daily_images IS '新成员激活后获得的每日绘图次数';
COMMENT ON COLUMN invitations.expires_at IS '邀请失效时间';
COMMENT ON COLUMN invitations.id IS '管理邀请时使用的公开编号，可用于撤销邀请';

COMMENT ON TABLE account_recovery IS '账号当前有效的找回凭据';
COMMENT ON COLUMN account_recovery.user_id IS '需找回的账号编号，每个账号最多保留一条';
COMMENT ON COLUMN account_recovery.digest IS '一次性找回码的摘要，请勿分享';
COMMENT ON COLUMN account_recovery.created_at IS '找回码签发时间';

COMMENT ON TABLE sessions IS '账号在某个书库的登录会话';
COMMENT ON COLUMN sessions.id IS '会话记录编号，供查看和退出指定设备使用';
COMMENT ON COLUMN sessions.digest IS '登录令牌的摘要，请勿分享';
COMMENT ON COLUMN sessions.library_id IS '本次登录选定的书库编号';
COMMENT ON COLUMN sessions.user_id IS '本次登录的账号编号';
COMMENT ON COLUMN sessions.issued_at IS '会话签发时间，用于计算最长有效期';
COMMENT ON COLUMN sessions.active_at IS '最近一次记录的会话活动时间，用于判定空闲超时';

COMMENT ON TABLE throttles IS '登录、激活等操作的限流计数';
COMMENT ON COLUMN throttles.key IS '限流对象的摘要，同一对象共用一个计数窗口';
COMMENT ON COLUMN throttles.attempts IS '当前窗口内已记录的尝试次数';
COMMENT ON COLUMN throttles.expires_at IS '当前计数窗口结束时间';

COMMENT ON TABLE audit_events IS '关键操作的审计日志';
COMMENT ON COLUMN audit_events.id IS '数据库自增的日志序号';
COMMENT ON COLUMN audit_events.library_id IS '操作发生的书库编号';
COMMENT ON COLUMN audit_events.actor_id IS '执行操作的账号编号';
COMMENT ON COLUMN audit_events.action IS '操作代码，例如确认成品、删除作品或变更权限';
COMMENT ON COLUMN audit_events.target_id IS '操作对象编号，具体含义由操作代码决定，可为空';
COMMENT ON COLUMN audit_events.occurred_at IS '操作发生时间';

COMMENT ON TABLE model_settings IS '模拟绘图开关与模型配置写入锁，全库一行';
COMMENT ON COLUMN model_settings.id IS '固定为真，保证全表只有一条设置记录';
COMMENT ON COLUMN model_settings.enabled IS '模拟绘图模型 mock 是否启用';

COMMENT ON TABLE model_catalog IS '服务端登记的文字与绘图模型';
COMMENT ON COLUMN model_catalog.code IS '模型代码，对应服务端配置';
COMMENT ON COLUMN model_catalog.kind IS '模型用途，text 为文字，image 为绘图';
COMMENT ON COLUMN model_catalog.enabled IS '是否开放给已获授权的成员';
COMMENT ON COLUMN model_catalog.preferred IS '是否为该用途的首选模型，同一用途最多一个';

COMMENT ON TABLE works IS '作品主表，书稿和成书共用同一作品编号';
COMMENT ON COLUMN works.id IS '作品编号，关联绘本设置、书页、资产和任务';
COMMENT ON COLUMN works.library_id IS '作品所属书库编号';
COMMENT ON COLUMN works.owner_id IS '作品作者账号编号，必须是该书库成员';
COMMENT ON COLUMN works.kind IS '作品类型，book 表示绘本';
COMMENT ON COLUMN works.title IS '作品名称，允许不同作品重名';
COMMENT ON COLUMN works.revision IS '当前修订号，提交修改时核对以防覆盖其他设备的编辑';
COMMENT ON COLUMN works.confirmed IS '作者是否已确认当前版本为成品';
COMMENT ON COLUMN works.sample IS '是否为可复用设置的样品，只有确认的成品可设为样品';
COMMENT ON COLUMN works.updated_at IS '最近一次记录的作品更新时间，用于书架排序';
COMMENT ON COLUMN works.created_at IS '作品创建时间';

COMMENT ON TABLE picture_books IS '绘本的原稿、创作设置、阅读进度及导出方案';
COMMENT ON COLUMN picture_books.work_id IS '所属作品编号，一件绘本作品对应一条设置记录';
COMMENT ON COLUMN picture_books.kind IS '固定为 book，确保关联的是绘本作品';
COMMENT ON COLUMN picture_books.style IS '发送给绘图服务的画风描述';
COMMENT ON COLUMN picture_books.story IS '独立保存的故事原文，可能与逐页共读稿不同';
COMMENT ON COLUMN picture_books.characters IS '主要角色的外观与一致性要求';
COMMENT ON COLUMN picture_books.frame IS '基础画幅，landscape 横版、portrait 竖版、square 方形';
COMMENT ON COLUMN picture_books.reading_page IS '作者最近阅读的正文页码，从 1 开始';
COMMENT ON COLUMN picture_books.image_model IS '绘本已采用或最近绘制插画的模型代码';
COMMENT ON COLUMN picture_books.options IS '分镜、画幅与绘图设置，含书稿标记、分页断点和角色参考图编号';
COMMENT ON COLUMN picture_books.portrait IS '作者上传并缩小的角色参考图，保存为 PNG 数据地址';
COMMENT ON COLUMN picture_books.read_at IS '最近一次保存阅读进度的时间';
COMMENT ON COLUMN picture_books.scratch IS '本书稿尚未提交的编辑内容、修订号与同步令牌';
COMMENT ON COLUMN picture_books.formats IS '本书的浮字位置和导出方案，含封面、附页及发布文案';

COMMENT ON TABLE pages IS '当前版本的正文、画面描述及已采用插画';
COMMENT ON COLUMN pages.work_id IS '所属绘本编号，与页码组成主键';
COMMENT ON COLUMN pages.num IS '正文页码，范围为 1 至 48';
COMMENT ON COLUMN pages.body IS '读者看到的本页正文';
COMMENT ON COLUMN pages.prompt IS '本页画面描述，绘制时还会合并画风、角色和场景';
COMMENT ON COLUMN pages.reading_id IS '当前采用的阅读图编号，空值表示该页尚未配图';
COMMENT ON COLUMN pages.purpose IS '固定为 reading，限制本页只能引用阅读图';
COMMENT ON COLUMN pages.scene IS '场景布局与机位信息，同场景自动参考时用于匹配';

COMMENT ON TABLE assets IS '作品文件索引，大图和导出包保存在文件存储中';
COMMENT ON COLUMN assets.id IS '文件编号，与存储对象使用相同的键';
COMMENT ON COLUMN assets.work_id IS '文件所属作品编号';
COMMENT ON COLUMN assets.purpose IS '文件用途，original 原图、reading 阅读图、export 导出包';
COMMENT ON COLUMN assets.checksum IS '文件内容的 SHA-256 摘要';
COMMENT ON COLUMN assets.bytes IS '文件大小，单位为字节';
COMMENT ON COLUMN assets.original_id IS '阅读图对应的原图编号，可为空';
COMMENT ON COLUMN assets.original_purpose IS '固定生成 original，约束原图引用的文件类型';
COMMENT ON COLUMN assets.thumbnail IS '阅读图的 PNG 缩略图，供书架封面快速加载';

COMMENT ON TABLE page_trials IS '每页最后一次尚未采用的试画，仅作者可见';
COMMENT ON COLUMN page_trials.work_id IS '试画所属绘本编号';
COMMENT ON COLUMN page_trials.num IS '试画对应的正文页码';
COMMENT ON COLUMN page_trials.reading_id IS '试画的阅读图编号，采用后转入当前页';
COMMENT ON COLUMN page_trials.purpose IS '固定生成 reading，限定试画所用的文件类型';
COMMENT ON COLUMN page_trials.model IS '试画使用的模型代码';
COMMENT ON COLUMN page_trials.model_version IS '试画使用的模型版本，采用时需重新核对';

COMMENT ON TABLE book_versions IS '每本书最近五个可恢复的分镜和插画版本';
COMMENT ON COLUMN book_versions.id IS '历史版本编号，回退时用于指定目标版本';
COMMENT ON COLUMN book_versions.work_id IS '版本所属作品编号';
COMMENT ON COLUMN book_versions.created_at IS '留存该版本的时间';
COMMENT ON COLUMN book_versions.reason IS '留档原因，例如修改分镜前、替换插画前或回退前';
COMMENT ON COLUMN book_versions.job_id IS '触发留档的绘图任务编号，同一批重画只留一版，手工编辑时为空';
COMMENT ON COLUMN book_versions.snapshot IS '当时的原文、设置、逐页分镜与阅读图编号，不重复存放插图文件';

COMMENT ON TABLE save_receipts IS '存稿与成书操作的回执，供网络重试时复用';
COMMENT ON COLUMN save_receipts.library_id IS '发起操作的书库编号';
COMMENT ON COLUMN save_receipts.actor_id IS '发起操作的账号编号';
COMMENT ON COLUMN save_receipts.operation_id IS '客户端生成的操作号，同一操作重试时保持不变';
COMMENT ON COLUMN save_receipts.fingerprint IS '请求参数摘要，用于拒绝同一操作号提交不同内容';
COMMENT ON COLUMN save_receipts.work_id IS '保存成功的作品编号，删书后清空以阻止迟到请求重新建书';
COMMENT ON COLUMN save_receipts.revision IS '保存成功时返回的修订号，删书后清空';

COMMENT ON TABLE jobs IS '整书绘制、单页重画、试画或跨书复制任务';
COMMENT ON COLUMN jobs.id IS '任务编号，一个任务可以包含多个页任务';
COMMENT ON COLUMN jobs.library_id IS '任务所属书库编号';
COMMENT ON COLUMN jobs.actor_id IS '发起任务的作者账号编号';
COMMENT ON COLUMN jobs.work_id IS '目标作品编号';
COMMENT ON COLUMN jobs.operation_id IS '客户端操作号，同一作者在本库重试时复用任务';
COMMENT ON COLUMN jobs.fingerprint IS '操作参数摘要，用于识别重复提交与参数冲突';
COMMENT ON COLUMN jobs.revision IS '提交任务时的作品修订号';
COMMENT ON COLUMN jobs.model IS '绘图模型代码，copy 表示从另一作品复制插画';
COMMENT ON COLUMN jobs.state IS '任务状态，active 进行中、review 待核账、done 完成、cancelled 已取消';
COMMENT ON COLUMN jobs.created_at IS '提交任务的时间';
COMMENT ON COLUMN jobs.ready_at IS '下一轮调度排序时间，用于不同作品间轮流派发';
COMMENT ON COLUMN jobs.stop_requested IS '作者是否已要求停止后续派发';
COMMENT ON COLUMN jobs.trial IS '是否仅生成一张供作者选择的试画';
COMMENT ON COLUMN jobs.model_version IS '入队时锁定的绘图模型版本';
COMMENT ON COLUMN jobs.character_id IS '手动指定的参考阅读图编号';
COMMENT ON COLUMN jobs.use_portrait IS '是否允许使用本书上传的角色参考图';
COMMENT ON COLUMN jobs.use_scenes IS '是否自动引用同场景已绘制的插画';
COMMENT ON COLUMN jobs.finished_at IS '任务离开进行中状态的时间';
COMMENT ON COLUMN jobs.complete_redraw IS '是否整本重画，包括已有插画的页面';

COMMENT ON TABLE job_items IS '每个绘图或复制任务中需要处理的单页';
COMMENT ON COLUMN job_items.id IS '页任务编号，成功后同时作为阅读图的文件编号';
COMMENT ON COLUMN job_items.library_id IS '页任务所属书库编号';
COMMENT ON COLUMN job_items.actor_id IS '发起页任务的作者账号编号';
COMMENT ON COLUMN job_items.job_id IS '所属任务编号，与页码一起唯一';
COMMENT ON COLUMN job_items.num IS '目标正文页码，从 1 开始';
COMMENT ON COLUMN job_items.state IS '页任务状态，queued 排队、sending 处理中、done 完成、cancelled 取消、review 待核账';
COMMENT ON COLUMN job_items.lease IS '当前工作进程领取该页的随机凭据，用于拒绝过期结果';
COMMENT ON COLUMN job_items.lease_until IS '当前领取凭据失效时间，超时后可检查并接续处理';
COMMENT ON COLUMN job_items.stage_id IS '模型输出暂存文件的随机编号';
COMMENT ON COLUMN job_items.upload_checksum IS '待上传文件的内容摘要，用于中断后校验';
COMMENT ON COLUMN job_items.upload_bytes IS '待上传文件大小，单位为字节';
COMMENT ON COLUMN job_items.original_id IS '为该页预分配的原图文件编号';
COMMENT ON COLUMN job_items.original_ready IS '原图是否已完成上传和校验';
COMMENT ON COLUMN job_items.reading_checksum IS '转换后的阅读图内容摘要';
COMMENT ON COLUMN job_items.reading_bytes IS '转换后的阅读图大小，单位为字节';
COMMENT ON COLUMN job_items.copy_from IS '跨书复制时的来源阅读图编号，任务结束后清空';
COMMENT ON COLUMN job_items.upload_wait_at IS '模型结果已暂存并开始等待上传的时间';
COMMENT ON COLUMN job_items.failures IS '处理失败次数，用于计算重试间隔';
COMMENT ON COLUMN job_items.failure_kind IS '最近的失败类别，storage 存储、processing 转换处理、throttled 限流';

COMMENT ON TABLE usage_ledger IS '模型请求用量与费用账本，每次尝试一条';
COMMENT ON COLUMN usage_ledger.attempt_id IS '模型请求尝试编号，重试计费和核账均按此编号区分';
COMMENT ON COLUMN usage_ledger.library_id IS '扣减额度的书库编号';
COMMENT ON COLUMN usage_ledger.actor_id IS '使用额度的账号编号';
COMMENT ON COLUMN usage_ledger.item_id IS '关联的绘图页任务编号，文字请求或任务已删除时可为空';
COMMENT ON COLUMN usage_ledger.usage_day IS '按北京时间计算的额度归属日期';
COMMENT ON COLUMN usage_ledger.state IS '结算状态，reserved 已预留、settled 已结算、review 待核账、released 已释放';
COMMENT ON COLUMN usage_ledger.kind IS '请求类型，image 为绘图，text 为文字';
COMMENT ON COLUMN usage_ledger.model IS '此次请求使用的模型代码';
COMMENT ON COLUMN usage_ledger.model_version IS '此次请求使用的模型版本';
COMMENT ON COLUMN usage_ledger.estimate_fen IS '派发时记录的预留金额，单位为分';
COMMENT ON COLUMN usage_ledger.actual_fen IS '已确认费用，单位为分，待核实时可为空';
COMMENT ON COLUMN usage_ledger.sent_at IS '服务端登记的模型请求派发时间';
COMMENT ON COLUMN usage_ledger.operation_id IS '文字请求的客户端操作号，重复请求可据此查回结果';
COMMENT ON COLUMN usage_ledger.fingerprint IS '文字请求的参数摘要，防止同一操作号被用于不同请求';

COMMENT ON TABLE drawing_records IS '绘图派发参数，按请求尝试留存，随作品删除';
COMMENT ON COLUMN drawing_records.attempt_id IS '对应账本中的一次绘图尝试';
COMMENT ON COLUMN drawing_records.work_id IS '此次绘图所属作品编号';
COMMENT ON COLUMN drawing_records.reading_id IS '本次请求预定的阅读图编号，失败或清理后可能没有对应文件';
COMMENT ON COLUMN drawing_records.num IS '请求发出时的正文页码';
COMMENT ON COLUMN drawing_records.created_at IS '绘图参数记录时间';
COMMENT ON COLUMN drawing_records.params IS '实际组合的提示词、尺寸、质量、模型版本及参考图标识和摘要';

COMMENT ON TABLE private_messages IS '作者私有的文字请求与模型回复';
COMMENT ON COLUMN private_messages.attempt_id IS '对应文字请求的账本尝试编号';
COMMENT ON COLUMN private_messages.library_id IS '对话或分镜所在书库编号';
COMMENT ON COLUMN private_messages.actor_id IS '文字内容所属作者账号编号';
COMMENT ON COLUMN private_messages.work_id IS '关联的作品编号，独立对话或未归档的分镜可为空';
COMMENT ON COLUMN private_messages.created_at IS '保存回复的时间';
COMMENT ON COLUMN private_messages.question IS '作者提交的文字指令，含私人内容';
COMMENT ON COLUMN private_messages.answer IS '模型结构化回复，可能包含故事、分镜和改写结果';
COMMENT ON COLUMN private_messages.thread_id IS '个人对话编号，独立的分镜与写作请求可为空';

COMMENT ON TABLE exports IS '离线图文包或插画包的生成任务及下载期限';
COMMENT ON COLUMN exports.id IS '导出任务编号，成功后同时作为导出文件编号';
COMMENT ON COLUMN exports.library_id IS '导出所属书库编号';
COMMENT ON COLUMN exports.actor_id IS '发起导出的作者账号编号';
COMMENT ON COLUMN exports.work_id IS '导出来源作品编号';
COMMENT ON COLUMN exports.title IS '导出时锁定的书名';
COMMENT ON COLUMN exports.revision IS '导出时锁定的作品修订号';
COMMENT ON COLUMN exports.state IS '导出状态，queued 待处理、done 可下载、cancelled 已取消';
COMMENT ON COLUMN exports.expires_at IS '可下载期限，过期后回收文件';
COMMENT ON COLUMN exports.retry_at IS '允许下次尝试打包的时间';
COMMENT ON COLUMN exports.created_at IS '发起导出的时间';
COMMENT ON COLUMN exports.failures IS '导出失败次数，用于计算重试间隔';
COMMENT ON COLUMN exports.failure_kind IS '最近的失败类别，storage 存储不可用、disk 磁盘空间不足';
COMMENT ON COLUMN exports.format IS '导出格式，book 为图文包，images 为插画包';

COMMENT ON TABLE export_pages IS '打包期间锁定的书页内容，任务结束后释放';
COMMENT ON COLUMN export_pages.work_id IS '快照所属作品编号';
COMMENT ON COLUMN export_pages.export_id IS '所属导出任务编号';
COMMENT ON COLUMN export_pages.num IS '导出时的正文页码';
COMMENT ON COLUMN export_pages.body IS '导出时锁定的本页正文';
COMMENT ON COLUMN export_pages.reading_id IS '导出时引用的阅读图编号，打包期间保留文件';
COMMENT ON COLUMN export_pages.purpose IS '固定为 reading，确保打包使用阅读图';

COMMENT ON TABLE cleanups IS '删除作品后的清理回执，供发起人查询进度';
COMMENT ON COLUMN cleanups.id IS '清理回执编号，可关联多个待删除对象';
COMMENT ON COLUMN cleanups.library_id IS '原作品所属书库编号';
COMMENT ON COLUMN cleanups.requester IS '发起删除的成员账号编号';
COMMENT ON COLUMN cleanups.work_id IS '被删除作品的原编号，作品删除后仍保留';

COMMENT ON TABLE pending_cleanup IS '等待回收的文件、暂存对象或备份记录';
COMMENT ON COLUMN pending_cleanup.asset_id IS '待回收文件编号，处理备份撤销时使用清理回执编号';
COMMENT ON COLUMN pending_cleanup.cleanup_id IS '对应的删书回执编号，普通文件回收时可为空';
COMMENT ON COLUMN pending_cleanup.work_id IS '待清理对象所属作品的原编号';
COMMENT ON COLUMN pending_cleanup.staged IS '是否属于模型输出暂存区';
COMMENT ON COLUMN pending_cleanup.retry_at IS '下次可以尝试清理的时间';
COMMENT ON COLUMN pending_cleanup.source_work_id IS '复制未完成时保留的来源作品编号';
COMMENT ON COLUMN pending_cleanup.backup IS '是否需要从受控备份中撤销该作品';
COMMENT ON COLUMN pending_cleanup.failures IS '清理失败次数，用于计算重试间隔';
COMMENT ON COLUMN pending_cleanup.first_deleted_at IS '首次完成远端删除的时间，供延迟复查使用';

COMMENT ON TABLE worker_state IS '后台工作进程最近一次心跳与调度限制';
COMMENT ON COLUMN worker_state.singleton IS '固定为真，保证全表只有一条运行状态';
COMMENT ON COLUMN worker_state.checked_at IS '最近一次检查存储与磁盘的时间';
COMMENT ON COLUMN worker_state.free_bytes IS '探测到的可用磁盘空间，单位为字节';
COMMENT ON COLUMN worker_state.disk_issue IS '磁盘问题，disk 表示空间不足，unavailable 表示探测失败';
COMMENT ON COLUMN worker_state.model_retry_at IS '模型限流后允许再次派发请求的时间';

COMMENT ON TABLE backup_binding IS '当前数据库与受控备份库的绑定关系';
COMMENT ON COLUMN backup_binding.singleton IS '固定为真，保证当前数据库只绑定一个备份库';
COMMENT ON COLUMN backup_binding.vault_id IS '已绑定的备份库编号，尚未绑定时为空';

COMMENT ON TABLE backup_runs IS '每次备份执行的状态与结果统计';
COMMENT ON COLUMN backup_runs.id IS '备份执行编号，同时用于标识本次备份文件集合';
COMMENT ON COLUMN backup_runs.started_at IS '启动备份的时间';
COMMENT ON COLUMN backup_runs.finished_at IS '备份执行结束时间';
COMMENT ON COLUMN backup_runs.snapshot_at IS '成功备份对应的一致性恢复时间点';
COMMENT ON COLUMN backup_runs.result IS '备份结果，running 进行中、ok 成功、failed 失败';
COMMENT ON COLUMN backup_runs.mirrored IS '是否已写入独立备份副本';
COMMENT ON COLUMN backup_runs.works IS '本次备份报告的作品数';
COMMENT ON COLUMN backup_runs.images IS '本次备份写入的原图和阅读图文件总数，含历史版本引用';

COMMENT ON TABLE release_control IS '当前服务的读写与模型派发模式';
COMMENT ON COLUMN release_control.singleton IS '固定为真，保证全表只有一条模式记录';
COMMENT ON COLUMN release_control.mode IS '运行模式，readonly 只读、paused 暂停新任务、active 正常';
COMMENT ON COLUMN release_control.changed_at IS '最近一次切换运行模式的时间';

COMMENT ON VIEW dispatch_status IS '汇总工作进程心跳、磁盘和模型状态的调度视图';
COMMENT ON COLUMN dispatch_status.checked_at IS '最近一次运行状态检查时间';
COMMENT ON COLUMN dispatch_status.free_bytes IS '可用磁盘空间，单位为字节';
COMMENT ON COLUMN dispatch_status.disk_issue IS '磁盘空间不足或探测异常的原因';
COMMENT ON COLUMN dispatch_status.model_retry_at IS '模型限流后可恢复派发的时间';
COMMENT ON COLUMN dispatch_status.pause IS '当前暂停原因，worker 心跳过期、disk 空间不足、unavailable 探测失败、storage 存储异常、throttled 限流';

COMMENT ON VIEW book_overview IS '绘本概览，每本一行，统计当前配图和可回退版本';
COMMENT ON COLUMN book_overview."作品编号" IS '对应作品主表的编号';
COMMENT ON COLUMN book_overview."书名" IS '当前作品名称';
COMMENT ON COLUMN book_overview."画风" IS '当前绘本的画风描述';
COMMENT ON COLUMN book_overview."阶段" IS '按样品、已确认、书稿和绘本草稿区分';
COMMENT ON COLUMN book_overview."修订号" IS '用于防止覆盖其他设备改动的当前版本号';
COMMENT ON COLUMN book_overview."总页数" IS '正文页总数，不含导出时额外添加的页面';
COMMENT ON COLUMN book_overview."已配图页数" IS '已经采用阅读图的页数，不计未采用的试画';
COMMENT ON COLUMN book_overview."缺图页数" IS '尚未采用阅读图的页数';
COMMENT ON COLUMN book_overview."历史版本数" IS '可用于回退的版本数量，最多保留五版';
COMMENT ON COLUMN book_overview."阅读页码" IS '作者上次阅读的页码';
COMMENT ON COLUMN book_overview."更新时间" IS '作品最近一次记录的更新时间';

COMMENT ON VIEW data_dictionary IS '数据字典，按表名和字段顺序列出中文说明、类型与主外键';
COMMENT ON COLUMN data_dictionary."表名" IS '表或视图的数据库名称';
COMMENT ON COLUMN data_dictionary."表说明" IS '表或视图的中文用途说明';
COMMENT ON COLUMN data_dictionary."对象类型" IS '区分实体表和查询视图';
COMMENT ON COLUMN data_dictionary."序号" IS '字段在数据库对象中的物理顺序';
COMMENT ON COLUMN data_dictionary."字段名" IS '用于编写查询的列名';
COMMENT ON COLUMN data_dictionary."字段说明" IS '字段的业务含义、单位或取值说明';
COMMENT ON COLUMN data_dictionary."类型" IS '数据库字段类型';
COMMENT ON COLUMN data_dictionary."主键" IS '该列是否属于主键，包括联合主键';
COMMENT ON COLUMN data_dictionary."外键指向" IS '外键实际引用的表名与列名，同一字段的多个目标以顿号分隔';
COMMENT ON COLUMN data_dictionary."允许为空" IS '该列是否可为空，视图不判断';
COMMENT ON COLUMN data_dictionary."默认值或生成规则" IS '数据库自动填入的值、自增方式或生成表达式';
