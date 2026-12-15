const API_BASE = '/api';

export async function getStyles() {
  const res = await fetch(`${API_BASE}/debate/styles`);
  return res.json();
}

export async function getPositions() {
  const res = await fetch(`${API_BASE}/debate/positions`);
  return res.json();
}

export async function createDebate(data) {
  const res = await fetch(`${API_BASE}/debate/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return res.json();
}

export async function getDebate(id) {
  const res = await fetch(`${API_BASE}/debate/${id}`);
  return res.json();
}

export async function listDebates() {
  const res = await fetch(`${API_BASE}/debate/list`);
  return res.json();
}

export async function deleteDebate(id) {
  const res = await fetch(`${API_BASE}/debate/${id}`, { method: 'DELETE' });
  return res.json();
}

/**
 * 流式分析辩题
 * @param {string} topic
 * @param {Object} modelConfig
 * @param {Function} onEvent - 回调: (eventType, data)
 */
export function analyzeTopic(topic, modelConfig, onEvent) {
  fetch(`${API_BASE}/analysis/topic`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, modelConfig }),
  }).then(async (res) => {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('event: ')) {
          const eventType = line.slice(7).trim();
          const dataLine = lines[lines.indexOf(line) + 1];
          if (dataLine?.startsWith('data: ')) {
            try {
              const data = JSON.parse(dataLine.slice(6));
              onEvent(eventType, data);
            } catch {}
          }
        }
      }
    }
  }).catch(err => onEvent('error', { error: err.message }));
}

/**
 * 流式搜索材料
 */
export function searchMaterials(topic, modelConfig, onEvent) {
  fetch(`${API_BASE}/analysis/materials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, modelConfig }),
  }).then(async (res) => {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('event: ')) {
          const eventType = line.slice(7).trim();
          const dataLine = lines[lines.indexOf(line) + 1];
          if (dataLine?.startsWith('data: ')) {
            try {
              const data = JSON.parse(dataLine.slice(6));
              onEvent(eventType, data);
            } catch {}
          }
        }
      }
    }
  }).catch(err => onEvent('error', { error: err.message }));
}

/**
 * SSE 流式辩论 - 单轮
 */
export function runNextRound(debateId, onEvent) {
  fetch(`${API_BASE}/debate/${debateId}/next-round`, { method: 'POST' }).then(async (res) => {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      let currentEvent = '';
      for (const line of lines) {
        if (line.startsWith('event: ')) {
          currentEvent = line.slice(7).trim();
        } else if (line.startsWith('data: ') && currentEvent) {
          try {
            const data = JSON.parse(line.slice(6));
            onEvent(currentEvent, data);
          } catch {}
          currentEvent = '';
        }
      }
    }
  }).catch(err => onEvent('error', { error: err.message }));
}

/**
 * SSE 流式辩论 - 全部轮次
 */
export function runAllRounds(debateId, onEvent) {
  fetch(`${API_BASE}/debate/${debateId}/run-all`, { method: 'POST' }).then(async (res) => {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      let currentEvent = '';
      for (const line of lines) {
        if (line.startsWith('event: ')) {
          currentEvent = line.slice(7).trim();
        } else if (line.startsWith('data: ') && currentEvent) {
          try {
            const data = JSON.parse(line.slice(6));
            onEvent(currentEvent, data);
          } catch {}
          currentEvent = '';
        }
      }
    }
  }).catch(err => onEvent('error', { error: err.message }));
}