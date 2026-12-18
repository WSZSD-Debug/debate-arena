import ArenaIcon from './ArenaIcons';
import {
  TOOL_LABELS,
  formatClock,
  positionLabelFromId,
  resolveSide,
  sideLabel,
} from './arenaUtils';

function toolLabel(name) {
  return TOOL_LABELS[name] || name || '工具';
}

function toolQuery(args) {
  if (!args || typeof args !== 'object') return '';
  if (typeof args.query === 'string' && args.query) return args.query;
  if (typeof args.topic === 'string' && args.topic) return args.topic;
  const keys = Object.keys(args);
  if (keys.length === 0) return '';
  try {
    return JSON.stringify(args);
  } catch {
    return '';
  }
}

/** 工具调用步骤：完成态默认折叠；实时态展开并显示进行中状态。 */
function ToolSteps({ steps, live = false }) {
  if (!Array.isArray(steps) || steps.length === 0) return null;

  const items = steps.map((step, index) => {
    const name = step?.name || 'tool';
    const pending = live && step?.summary == null;
    const query = toolQuery(step?.args);
    const summary = pending ? '正在检索…' : (step?.summary || '已完成');
    return (
      <li
        key={`${step?.step ?? index}-${name}-${index}`}
        className={`arena-tool-item${pending ? ' is-pending' : ''}`}
      >
        <span className="arena-tool-index">#{index + 1}</span>
        <span className="arena-tool-name">
          <ArenaIcon name="tool" size={13} />
          {toolLabel(name)}
        </span>
        {query && (
          <span className="arena-tool-query" title={query}>
            {query}
          </span>
        )}
        <span className={`arena-tool-result${pending ? ' is-pending' : ''}`}>
          {pending && <span className="arena-mini-spinner" aria-hidden="true" />}
          {summary}
        </span>
      </li>
    );
  });

  if (live) {
    return (
      <div className="arena-tools arena-tools-live" aria-label="实时工具调用">
        <div className="arena-tools-head">
          <ArenaIcon name="tool" size={13} />
          工具调用 · {steps.length} 次
        </div>
        <ul className="arena-tool-list">{items}</ul>
      </div>
    );
  }

  const names = [...new Set(steps.map(step => toolLabel(step?.name)))];
  return (
    <details className="arena-tools">
      <summary className="arena-tools-summary">
        <ArenaIcon name="tool" size={13} />
        <span>调用了 {steps.length} 次工具</span>
        <span className="arena-tools-names">{names.join(' · ')}</span>
        <ArenaIcon name="chevron-down" size={14} className="arena-tools-chevron" />
      </summary>
      <ul className="arena-tool-list">{items}</ul>
    </details>
  );
}

/** 引用来源与编造引用警示（编造引用不只靠颜色：有图标 + 明确文字）。 */
function Citations({ record }) {
  const sources = Array.isArray(record?.citations) ? record.citations : [];
  const invalid = Array.isArray(record?.invalidCitations) ? record.invalidCitations : [];
  if (sources.length === 0 && invalid.length === 0) return null;

  return (
    <div className="arena-citations-wrap">
      {sources.length > 0 && (
        <div className="arena-citations">
          <div className="arena-citations-title">
            <ArenaIcon name="link" size={13} />
            引用来源 · {sources.length}
          </div>
          <ul className="arena-citation-list">
            {sources.map((source, index) => {
              const id = source?.id || `S${index + 1}`;
              const title = source?.title || source?.url || '未命名来源';
              const url = typeof source?.url === 'string' && /^https?:\/\//i.test(source.url) ? source.url : '';
              return (
                <li key={`${id}-${index}`} className="arena-citation">
                  <span className="arena-cite-id">[{id}]</span>
                  {url ? (
                    <a href={url} target="_blank" rel="noreferrer" title={title}>
                      {title}
                    </a>
                  ) : (
                    <span>{title}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {invalid.length > 0 && (
        <div className="arena-citation-warn" role="note">
          <ArenaIcon name="alert" size={15} />
          <div>
            <strong>编造引用警示：</strong>
            资料库中不存在 {invalid.map(id => `[${id}]`).join('、')}。该引用由模型编造、没有来源依据，请勿采信。
          </div>
        </div>
      )}
    </div>
  );
}

function speechMeta(record) {
  const side = resolveSide(record) || 'unknown';
  const content = typeof record?.content === 'string' ? record.content : '';
  const round = Number.isFinite(Number(record?.round)) ? Number(record.round) : null;
  const speaker =
    record?.speaker || positionLabelFromId(record?.position) || (side === 'unknown' ? '辩手' : `${sideLabel(side)}辩手`);
  const style = record?.style || '';
  const toolCount = Array.isArray(record?.toolCalls) ? record.toolCalls.length : 0;
  const time = formatClock(record?.timestamp);
  return { side, content, round, speaker, style, toolCount, time };
}

/** 已完成发言卡片：正反色条、辩位、风格、轮次、字数、工具调用折叠、引用与编造引用警示。 */
export function SpeechCard({ record }) {
  const { side, content, round, speaker, style, toolCount, time } = speechMeta(record);
  const sideText = side === 'affirmative' ? '正方' : side === 'negative' ? '反方' : '发言';
  const avatarText = side === 'affirmative' ? '正' : side === 'negative' ? '反' : '辩';

  return (
    <article
      className={`arena-speech arena-speech-${side}`}
      data-arena-round={round != null ? round : undefined}
      aria-label={`第 ${round != null ? round : '?'} 轮发言：${speaker}`}
    >
      <div className="arena-speech-rail" aria-hidden="true">
        <div className="arena-speech-avatar">{avatarText}</div>
      </div>
      <div className="arena-speech-card">
        <header className="arena-speech-head">
          <span className="arena-side-chip">{sideText}</span>
          <h3 className="arena-speaker" title={speaker}>
            {speaker}
          </h3>
          {style && (
            <span className="arena-style-chip" title={`辩手风格：${style}`}>
              {style}
            </span>
          )}
          <span className="arena-speech-meta">
            {round != null && <span className="arena-meta-chip">第 {round} 轮</span>}
            <span className="arena-meta-chip">{content.length} 字</span>
            {toolCount > 0 && (
              <span className="arena-meta-chip arena-meta-tool">
                <ArenaIcon name="tool" size={12} />
                工具 ×{toolCount}
              </span>
            )}
            {time && (
              <time className="arena-speech-time" dateTime={record?.timestamp || undefined}>
                <ArenaIcon name="clock" size={12} />
                {time}
              </time>
            )}
          </span>
        </header>

        <ToolSteps steps={record?.toolCalls} />

        <div className="arena-speech-content">{content || '（本轮没有生成发言内容）'}</div>

        <Citations record={record} />
      </div>
    </article>
  );
}

/** 进行中的实时发言气泡：打字光标、已生成字数、工具调用步骤、实时标记。 */
export function LiveSpeech({ live }) {
  const side = resolveSide(live) || 'unknown';
  const content = typeof live?.content === 'string' ? live.content : '';
  const round = Number.isFinite(Number(live?.round)) ? Number(live.round) : null;
  const speaker =
    live?.position || positionLabelFromId(live?.positionId) || (side === 'unknown' ? '辩手' : `${sideLabel(side)}辩手`);
  const style = live?.style || '';
  const toolSteps = Array.isArray(live?.toolSteps) ? live.toolSteps : [];
  const step = Number.isFinite(Number(live?.step)) ? Number(live.step) : 1;
  const sideText = side === 'affirmative' ? '正方' : side === 'negative' ? '反方' : '发言';
  const avatarText = side === 'affirmative' ? '正' : side === 'negative' ? '反' : '辩';
  const toolPending = toolSteps.some(item => item?.summary == null);
  const thinkingText = toolSteps.length > 0 && toolPending ? '正在检索资料，随后组织发言…' : '辩手正在组织语言…';

  return (
    <article
      className={`arena-speech arena-speech-${side} arena-speech-live`}
      data-arena-round={round != null ? round : undefined}
      data-arena-live="true"
      aria-label={`实时发言：${speaker}`}
    >
      <div className="arena-speech-rail" aria-hidden="true">
        <div className="arena-speech-avatar">
          {avatarText}
          <span className="arena-avatar-ring" />
        </div>
      </div>
      <div className="arena-speech-card">
        <header className="arena-speech-head">
          <span className="arena-side-chip">{sideText}</span>
          <h3 className="arena-speaker" title={speaker}>
            {speaker}
          </h3>
          {style && (
            <span className="arena-style-chip" title={`辩手风格：${style}`}>
              {style}
            </span>
          )}
          <span className="arena-live-flag">
            <span className="arena-pulse-dot" aria-hidden="true" />
            实时发言中
          </span>
          <span className="arena-speech-meta">
            {round != null && <span className="arena-meta-chip">第 {round} 轮</span>}
            <span className="arena-meta-chip arena-meta-generated">已生成 {content.length} 字</span>
          </span>
        </header>

        <ToolSteps steps={toolSteps} live />

        {content ? (
          <div className="arena-speech-content arena-live-content">
            {content}
            <span className="arena-typing-cursor" aria-hidden="true" />
          </div>
        ) : (
          <div className="arena-live-thinking" role="status">
            <span>{thinkingText}</span>
            <span className="arena-typing-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </div>
        )}

        <div className="arena-live-foot">
          <span className="arena-live-foot-step">
            <ArenaIcon name="layers" size={12} />
            第 {step} 步
          </span>
          <span>发言结束后自动校验引用来源</span>
        </div>
      </div>
    </article>
  );
}
