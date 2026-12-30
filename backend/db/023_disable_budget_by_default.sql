-- 预算预留自用阶段关闭。用户仍可在模型高级设置里逐个开启。
-- 历史账本保留已写入的预估值与实际费用。
UPDATE relay_models SET estimate_fen=0 WHERE estimate_fen>0;
UPDATE libraries SET daily_fen=0 WHERE daily_fen>0;
UPDATE memberships SET daily_fen=0 WHERE daily_fen>0;

COMMENT ON COLUMN libraries.daily_fen IS '全库每日预算上限，单位为分，仅约束已开启预留的模型';
COMMENT ON COLUMN memberships.daily_fen IS '成员每日预算上限，单位为分，仅约束已开启预留的模型';
COMMENT ON COLUMN usage_ledger.estimate_fen IS '派发时记录的模型预算预留，单位为分，零表示未开启预算';
COMMENT ON COLUMN usage_ledger.actual_fen IS '中转返回或管理员核实的实际费用，单位为分，未知费用保留为空';
