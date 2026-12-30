-- 原有正数预留继续生效。零表示只记用量，不能据此推断实际价格。
ALTER TABLE relay_models
  DROP CONSTRAINT relay_models_estimate_fen_check,
  ADD CONSTRAINT relay_models_estimate_fen_check CHECK (estimate_fen BETWEEN 0 AND 100000),
  ALTER COLUMN estimate_fen SET DEFAULT 0;

ALTER TABLE usage_ledger ADD COLUMN total_tokens integer CHECK (total_tokens>=0);
COMMENT ON COLUMN relay_models.estimate_fen IS '每次调用预留的分值，零表示不启用金额预算';
COMMENT ON COLUMN libraries.daily_fen IS '全库每日预算上限，单位为分，仅约束开启预留的模型';
COMMENT ON COLUMN memberships.daily_fen IS '成员每日预算上限，单位为分，仅约束开启预留的模型';
COMMENT ON COLUMN usage_ledger.estimate_fen IS '派发时的单次预留，单位为分，零表示本次不占金额预算';
COMMENT ON COLUMN usage_ledger.actual_fen IS '已知费用，单位为分，未返回或待核对时为空';
COMMENT ON COLUMN usage_ledger.total_tokens IS '服务返回的本次请求总 Token 数，缺少完整用量时为空';
