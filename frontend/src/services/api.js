const API_BASE = '/api';

async function getJSON(path, options) {
  const res = await fetch(`${API_BASE}${path}`, options);
  return res.json();
}

export const getHealth = () => getJSON('/health');
export const getStyles = () => getJSON('/debate/styles');
export const getPositions = () => getJSON('/debate/positions');
export const getDebate = id => getJSON(`/debate/${id}`);
export const listDebates = () => getJSON('/debate/list');
export const deleteDebate = id => getJSON(`/debate/${id}`, { method: 'DELETE' });

export const createDebate = data => getJSON('/debate/create', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
});

/**
 * POST 一个 SSE 接口，按 "event: x / data: {...}" 块解析并回调 onEvent(type, data)。
 * 事件块以空行分隔；网络分包可能把一个块拆开，所以先缓存到出现空行再解析。
 */
function streamPost(path, body, onEvent) {
  fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async res => {
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      onEvent('error', err);
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let sep;
      while ((sep = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        let type = 'message';
        let data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event: ')) type = line.slice(7).trim();
          else if (line.startsWith('data: ')) data += line.slice(6);
        }
        if (!data) continue;
        try {
          onEvent(type, JSON.parse(data));
        } catch {
          // 忽略无法解析的块
        }
      }
    }
  }).catch(err => onEvent('error', { error: err.message }));
}

export const analyzeTopic = (topic, modelConfig, onEvent) => streamPost('/analysis/topic', { topic, modelConfig }, onEvent);
export const searchMaterials = (topic, modelConfig, onEvent) => streamPost('/analysis/materials', { topic, modelConfig }, onEvent);
export const runNextRound = (debateId, onEvent) => streamPost(`/debate/${debateId}/next-round`, null, onEvent);
export const runAllRounds = (debateId, onEvent) => streamPost(`/debate/${debateId}/run-all`, null, onEvent);
