import { LOGIC_CHAIN_FIELDS, crossStageMeta } from './prepUtils';
import { PrepIcon } from './PrepUi';

/* ============================ 培训校准共用展示块（Guide / Outline 复用） ============================ */

/** 模考计划块：guide.drillPlan 与 dossier.mootPlan 同形状（rounds + rules） */
export function DrillPlanBlock({ drillPlan, emptyText = '尚无模考计划。' }) {
  const rounds = Array.isArray(drillPlan?.rounds) ? drillPlan.rounds : [];
  const rules = Array.isArray(drillPlan?.rules) ? drillPlan.rules : [];
  if (rounds.length === 0 && rules.length === 0) {
    return (
      <div className="prep-inline-note">
        <PrepIcon name="info" size={15} />
        <span>{emptyText}</span>
      </div>
    );
  }
  return (
    <div className="prep-drillplan">
      {rounds.length > 0 && (
        <div className="prep-drill-rounds">
          {rounds.map((round, index) => {
            const tasks = Array.isArray(round?.tasks) ? round.tasks : [];
            const checkpoints = Array.isArray(round?.checkpoints) ? round.checkpoints : [];
            return (
              <article key={round?.id || `round-${index}`} className="prep-drill-round">
                <div className="prep-drill-round-head">
                  <span className="prep-drill-round-num">{String(index + 1).padStart(2, '0')}</span>
                  <div className="prep-drill-round-title-wrap">
                    <h4 className="prep-drill-round-title">{round?.name || `模辩 ${index + 1}`}</h4>
                    {round?.goal && <p className="prep-drill-round-goal">{round.goal}</p>}
                  </div>
                </div>
                {tasks.length > 0 && (
                  <div className="prep-drill-block">
                    <span className="prep-drill-block-title">
                      <PrepIcon name="check-circle" size={13} /> 本场任务
                    </span>
                    <ul className="prep-drill-list">
                      {tasks.map((task, i) => (
                        <li key={i}>
                          <span className="prep-tcard-bullet" aria-hidden="true" />
                          <span>{task}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {checkpoints.length > 0 && (
                  <div className="prep-drill-block prep-drill-checkpoints">
                    <span className="prep-drill-block-title">
                      <PrepIcon name="flag" size={13} /> 检查点
                    </span>
                    <ul className="prep-drill-list">
                      {checkpoints.map((cp, i) => (
                        <li key={i}>
                          <span className="prep-tcard-bullet prep-tcard-bullet-warn" aria-hidden="true" />
                          <span>{cp}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      {rules.length > 0 && (
        <div className="prep-drill-rules">
          <span className="prep-drill-rules-title">
            <PrepIcon name="shield" size={13} /> 模考规则
          </span>
          <ul className="prep-drill-rules-list">
            {rules.map((rule, i) => (
              <li key={i}>
                <span className="prep-drill-rule-num">{i + 1}</span>
                <span>{rule}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** 质询阶段徽标：摸/打/结/堵；缺失或非法 → 未分阶段 */
export function CrossStageBadge({ stage, size = 'sm' }) {
  const meta = crossStageMeta(stage);
  const title = meta.desc || '未标注质询阶段（摸/打/结/堵）；可重新生成提纲补齐。';
  return (
    <span
      className={`prep-stage prep-stage-${meta.tone} ${size === 'md' ? 'prep-stage-md' : 'prep-stage-sm'}`.trim()}
      title={title}
      aria-label={`质询阶段：${meta.label}。${meta.desc || ''}`}
    >
      {meta.key ? (
        <>
          <span className="prep-stage-key">{meta.short}</span>
          <span className="prep-stage-word">阶段</span>
        </>
      ) : (
        '未分阶段'
      )}
    </span>
  );
}

/**
 * 逻辑链自检三格：充分性 / 必要性 / 清晰性。
 * 旧数据缺 logicChain 或三项全空时显示「待补」提示；单格缺失显示待补。
 */
export function LogicChainCells({ logicChain }) {
  const lc = logicChain && typeof logicChain === 'object' ? logicChain : {};
  const values = LOGIC_CHAIN_FIELDS.map((field) => ({
    ...field,
    value: typeof lc[field.key] === 'string' ? lc[field.key].trim() : '',
  }));
  const filled = values.filter((v) => v.value).length;

  return (
    <div className="prep-logic-chain-wrap">
      <div className="prep-logic-chain-head">
        <span className="prep-logic-chain-title">
          <PrepIcon name="scale" size={13} /> 逻辑链自检
        </span>
        <span className={`prep-chip prep-chip-sm ${filled === LOGIC_CHAIN_FIELDS.length ? 'prep-chip-teal' : 'prep-chip-amber'}`}>
          {filled}/{LOGIC_CHAIN_FIELDS.length} 已填
        </span>
      </div>
      <div className="prep-logic-chain">
        {values.map((cell) => (
          <div key={cell.key} className={`prep-lc-cell ${cell.value ? 'is-filled' : 'is-empty'}`}>
            <span className="prep-lc-label">
              {cell.label}
              <span className="prep-lc-hint" title={cell.hint}>
                {cell.hint}
              </span>
            </span>
            {cell.value ? (
              <p className="prep-lc-text">{cell.value}</p>
            ) : (
              <p className="prep-lc-missing">
                <PrepIcon name="info" size={12} /> 待补：{cell.hint}
              </p>
            )}
          </div>
        ))}
      </div>
      {filled === 0 && (
        <p className="prep-lc-foot">
          当前提纲还没有逻辑链自检（旧数据或未生成）；可重新生成提纲补齐，或用上方引导问题让队友逐条回答「反着说通不通」「评委能否一句话复述」。
        </p>
      )}
    </div>
  );
}
