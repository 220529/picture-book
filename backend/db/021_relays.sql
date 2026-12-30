-- 连接与能力分开。每个模型独立授权、定价和设为默认。
CREATE TABLE relay_services (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 48),
  base_url text NOT NULL,
  protocol text NOT NULL DEFAULT 'openai',
  encrypted_key bytea NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0)
);
CREATE UNIQUE INDEX relay_name ON relay_services(lower(name));
CREATE TABLE relay_models (
  code text PRIMARY KEY REFERENCES model_catalog(code) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES relay_services(id),
  model_id text NOT NULL,
  estimate_fen integer NOT NULL CHECK (estimate_fen BETWEEN 1 AND 100000),
  options jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(options)='object')
);
CREATE INDEX models_by_service ON relay_models(service_id);
-- 管理员生图测试不创建绘本页，仍需有操作号、派发时间和计费预留。
ALTER TABLE usage_ledger DROP CONSTRAINT valid_reservation,
  ADD CONSTRAINT valid_reservation CHECK (item_id IS NOT NULL OR state<>'reserved' OR kind='text'
    OR (operation_id IS NOT NULL AND fingerprint='relay.probe' AND sent_at IS NOT NULL));
COMMENT ON TABLE relay_services IS '中转服务连接，多个模型共用一份加密凭据';
COMMENT ON COLUMN relay_services.id IS '中转服务编号';
COMMENT ON COLUMN relay_services.name IS '管理员设置的服务名称';
COMMENT ON COLUMN relay_services.base_url IS '规范化的 HTTPS 接口前缀';
COMMENT ON COLUMN relay_services.protocol IS '中转协议适配器名称';
COMMENT ON COLUMN relay_services.encrypted_key IS '绑定本服务和接口前缀的加密密钥，解密材料不入库';
COMMENT ON COLUMN relay_services.revision IS '服务编辑版本，防止跨页面覆盖';
COMMENT ON TABLE relay_models IS '按能力配置的中转模型，与模型目录和成员授权关联';
COMMENT ON COLUMN relay_models.code IS '授权与使用记录引用的模型版本代号';
COMMENT ON COLUMN relay_models.service_id IS '所属中转服务编号';
COMMENT ON COLUMN relay_models.model_id IS '中转服务识别的外部模型名称';
COMMENT ON COLUMN relay_models.estimate_fen IS '每次调用预留的预算，单位为分';
COMMENT ON COLUMN relay_models.options IS '模型能力专属参数，如推理深度或默认画质';
