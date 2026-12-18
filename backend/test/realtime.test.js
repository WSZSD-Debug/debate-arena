/**
 * 竞技场实时房间测试（docs/dev-contract.md 1.7）
 *
 * 覆盖：create 返回 room 且公共接口不泄露 hostToken；观众 SSE + control 广播；
 * 聊天校验/节流/100 条上限；应援节流与投票改票；发言中途连接/重连恢复 live；
 * 控制鉴权 403 / 重复控制 409；出错广播 error 并恢复 ready；旧 next-round / run-all
 * SSE 兼容并广播给房间；join / 房间列表 / presence；DELETE 清理房间。
 *
 * 说明：全部用独立 debateId；SSE 用 fetch 读流并解析事件，结束统一 abort + close server。
 * 假模型默认用 helpers.installFakeModel；"发言中途"与"运行中"两个场景需要把模型流暂停在
 * 半途，故在这两个用例里用 aiService.setClientFactory 安装一个带 gate 的假模型（仍是原生 fetch
 * / node:test，无新增依赖）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createApp } = require('../src/index');
const { setClientFactory } = require('../src/services/aiService');
const { textChunks, toolCallChunks, installFakeModel } = require('./helpers');

const ROUNDS2 = [
  { position: 'affirmative_1', styleId: 'generic_pro', timeLimit: 200 },
  { position: 'negative_1', styleId: 'generic_pro', timeLimit: 200 },
];

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

/** 6 位显式房间码（以 T 开头，避免和自动生成码的低概率混淆） */
function randomCode() {
  return `T${crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5)}`;
}

function postJson(base, path, body) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// SSE 读取 / 解析
// ---------------------------------------------------------------------------

function parseSseFrame(raw) {
  let id = null;
  let event = 'message';
  const dataLines = [];
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const idx = line.indexOf(':');
    const field = idx === -1 ? line : line.slice(0, idx);
    let value = idx === -1 ? '' : line.slice(idx + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'id') id = value;
    else if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  }
  if (dataLines.length === 0) return null; // retry / 注释帧
  const text = dataLines.join('\n');
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* 不是 JSON 就保留字符串 */
  }
  return { id, event, data };
}

/**
 * 轻量 SSE 客户端：后台读取并解析事件；waitFor 按顺序消费事件（匹配前的事件被跳过，
 * 但仍保留在 client.events 里供整体断言）。所有等待都带超时，避免测试挂起。
 */
function createSseClient(response, controller) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buffer = '';
  let cursor = 0;
  let ended = false;
  let failure = null;
  let waiter = null;
  let endWaiters = [];

  const pump = () => {
    if (!waiter) return;
    while (cursor < events.length) {
      const ev = events[cursor];
      cursor += 1;
      if (waiter.predicate(ev)) {
        const w = waiter;
        waiter = null;
        clearTimeout(w.timer);
        w.resolve(ev);
        return;
      }
    }
    if (ended) {
      const w = waiter;
      waiter = null;
      clearTimeout(w.timer);
      w.reject(failure || new Error(`SSE 流已结束，未等到期望事件（${w.label}）`));
    }
  };

  (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep;
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          const raw = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          const ev = parseSseFrame(raw);
          if (ev) events.push(ev);
        }
        pump();
      }
    } catch (e) {
      failure = e;
    } finally {
      ended = true;
      const pending = endWaiters;
      endWaiters = [];
      for (const fn of pending) fn();
      pump();
    }
  })();

  return {
    events,
    /** 等待下一个匹配事件；predicate 可进一步筛选（用于区分多次 presence 等） */
    waitFor(type, { predicate, timeoutMs = 5000 } = {}) {
      return new Promise((resolve, reject) => {
        const entry = {
          label: type,
          predicate: ev => ev.event === type && (!predicate || predicate(ev)),
          resolve,
          reject,
          timer: null,
        };
        entry.timer = setTimeout(() => {
          if (waiter === entry) waiter = null;
          reject(new Error(`等待 SSE 事件超时：${type}（已收到：${events.map(e => e.event).join(',') || '无'}）`));
        }, timeoutMs);
        if (typeof entry.timer.unref === 'function') entry.timer.unref();
        waiter = entry;
        pump();
      });
    },
    waitForEnd(timeoutMs = 3000) {
      if (ended) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('等待 SSE 流结束超时')), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
        endWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
    abort() {
      try {
        controller.abort();
      } catch {
        /* 已结束 */
      }
    },
  };
}

/** 每个用例独立的 server + SSE 客户端登记表；结束后 abort 所有流并关闭 server */
function setup(t) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const controllers = [];

  t.after(async () => {
    for (const controller of controllers) {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(resolve => server.close(() => resolve()));
  });

  async function openStream(roomId, { viewerId, name } = {}) {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (viewerId) params.set('viewerId', viewerId);
    if (name) params.set('name', name);
    const qs = params.toString();
    const response = await fetch(
      `${base}/api/rooms/${encodeURIComponent(roomId)}/stream${qs ? `?${qs}` : ''}`,
      { signal: controller.signal, headers: { Accept: 'text/event-stream' } },
    );
    assert.equal(response.status, 200, 'SSE 应返回 200');
    assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
    const client = createSseClient(response, controller);
    controllers.push(controller);
    const snapshotEvent = await client.waitFor('snapshot');
    return { client, snapshot: snapshotEvent.data, snapshotEvent };
  }

  return { base, openStream, server };
}

async function createRoom(base, { id = uid('room'), rounds = ROUNDS2, materials, allowWebSearch = false, code } = {}) {
  const qs = code ? `?code=${encodeURIComponent(code)}` : '';
  const res = await postJson(base, `/api/debate/create${qs}`, {
    id,
    topic: `辩题-${id}`,
    rounds,
    materials,
    allowWebSearch,
  });
  const body = await res.json();
  assert.equal(res.status, 200, `创建辩论失败：${JSON.stringify(body)}`);
  assert.equal(body.success, true);
  assert.ok(body.room && body.room.id === id, 'POST /create 应返回 room');
  return { id, debate: body.debate, room: body.room };
}

// ---------------------------------------------------------------------------
// 带 gate 的假模型（用于把流暂停在发言中途 / 运行中途）
// ---------------------------------------------------------------------------

/** 第 1 次模型调用返回 search_library 工具调用；第 2 次先吐 first，等 gate 放行后再吐 rest */
function installGatedModel(gate, { first, rest, toolName = 'search_library', toolArgs = { query: '事实' } }) {
  const delta = content => ({ choices: [{ delta: { content } }] });
  let call = 0;
  setClientFactory(() => ({
    chat: {
      completions: {
        create: async () => {
          call += 1;
          if (call === 1) {
            const chunks = toolCallChunks([{ name: toolName, args: toolArgs }]);
            return (async function* () {
              for (const c of chunks) yield c;
            })();
          }
          return (async function* () {
            yield delta(first);
            await gate.promise;
            yield delta(rest);
          })();
        },
      },
    },
  }));
}

/** 第 1 次模型调用吐 first 后等 gate；第 2 次调用直接吐 second（用于 run-all 进行中重复控制） */
function installTwoRoundGatedModel(gate, { first, second }) {
  const delta = content => ({ choices: [{ delta: { content } }] });
  let call = 0;
  setClientFactory(() => ({
    chat: {
      completions: {
        create: async () => {
          call += 1;
          const index = call;
          return (async function* () {
            if (index === 1) {
              yield delta(first);
              await gate.promise;
            } else {
              yield delta(second);
            }
          })();
        },
      },
    },
  }));
}

// ===========================================================================
// 1. create 返回 room，公共接口不泄露 hostToken
// ===========================================================================

test('create 返回 room（code/hostToken），公共接口不泄露 hostToken', async t => {
  const { base } = setup(t);
  const id = uid('room');
  const code = randomCode();
  const { room } = await createRoom(base, { id, code });

  assert.equal(room.id, id);
  assert.equal(room.code, code);
  assert.match(room.hostToken, /^[0-9a-f]{32}$/);

  // 显式 code 冲突 / 非法 → 自动生成合法且不同的码
  const conflict = await createRoom(base, { id: uid('room'), code });
  assert.notEqual(conflict.room.code, code);
  assert.match(conflict.room.code, /^[A-Z0-9]{6}$/);
  assert.notEqual(conflict.room.hostToken, room.hostToken, 'hostToken 每次创建都应不同');
  const illegal = await createRoom(base, { id: uid('room'), code: 'bad' });
  assert.match(illegal.room.code, /^[A-Z0-9]{6}$/);
  assert.notEqual(illegal.room.code, 'BAD');

  // 房间列表：字段齐全、按 createdAt 倒序、不含 hostToken
  const list = await fetch(`${base}/api/rooms`).then(r => r.json());
  assert.ok(Array.isArray(list.rooms));
  for (let i = 1; i < list.rooms.length; i += 1) {
    assert.ok(list.rooms[i - 1].createdAt >= list.rooms[i].createdAt, '房间应按 createdAt 倒序');
  }
  const summary = list.rooms.find(r => r.id === id);
  assert.ok(summary, '列表应包含新创建的房间');
  assert.equal(summary.code, code);
  assert.equal(summary.topic, `辩题-${id}`);
  assert.equal(summary.status, 'ready');
  assert.equal(summary.currentRound, 0);
  assert.equal(summary.totalRounds, 2);
  assert.equal(summary.viewerCount, 0);
  assert.equal(typeof summary.createdAt, 'string');
  assert.ok(!('hostToken' in summary));

  // 快照结构（1.4）
  const snapRes = await fetch(`${base}/api/rooms/${id}`);
  assert.equal(snapRes.status, 200);
  const { snapshot } = await snapRes.json();
  assert.equal(snapshot.room.id, id);
  assert.equal(snapshot.room.code, code);
  assert.equal(snapshot.room.topic, `辩题-${id}`);
  assert.equal(snapshot.room.status, 'ready');
  assert.equal(snapshot.room.currentRound, 0);
  assert.equal(snapshot.room.totalRounds, 2);
  assert.equal(typeof snapshot.room.createdAt, 'string');
  assert.equal(snapshot.debate.id, id);
  assert.equal(snapshot.debate.topic, `辩题-${id}`);
  assert.deepEqual(snapshot.debate.history, []);
  assert.equal(snapshot.debate.currentRound, 0);
  assert.equal(snapshot.live, null);
  assert.deepEqual(snapshot.viewers, []);
  assert.equal(snapshot.viewerCount, 0);
  assert.deepEqual(snapshot.chat, []);
  assert.deepEqual(snapshot.reactions, { affirmative: 0, negative: 0, applause: 0 });
  assert.deepEqual(snapshot.poll, { round: 1, affirmative: 0, negative: 0, total: 0 });
  assert.equal(snapshot.seq, 0);
  assert.equal(typeof snapshot.serverTime, 'string');
  assert.ok(!('hostToken' in snapshot.room));

  // hostToken 不能出现在任何公共响应（房间列表 / 快照 / 辩论详情 / 资料库）
  const detailRes = await fetch(`${base}/api/debate/${id}`);
  const detailRaw = await detailRes.text();
  const detail = JSON.parse(detailRaw);
  assert.equal(detail.debate.id, id);
  assert.ok(!detailRaw.includes(room.hostToken), 'GET /api/debate/:id 不能泄露 hostToken');
  assert.ok(!JSON.stringify(list).includes(room.hostToken), 'GET /api/rooms 不能泄露 hostToken');
  const snapRaw = JSON.stringify(snapshot);
  assert.ok(!snapRaw.includes(room.hostToken), 'snapshot 不能泄露 hostToken');
  // create 响应本身返回 room.hostToken，但 debate 部分不应包含它
  const createRaw = await postJson(base, '/api/debate/create', {
    id: uid('room2'),
    topic: '另一个辩题',
    rounds: ROUNDS2,
    allowWebSearch: false,
  }).then(r => r.text());
  const createBody = JSON.parse(createRaw);
  assert.ok(createBody.room && createBody.room.hostToken);
  assert.ok(!JSON.stringify(createBody.debate).includes(createBody.room.hostToken));
  assert.ok(createBody.room.id && createBody.room.code && createBody.room.hostToken);
});

// ===========================================================================
// 1b. 资料 origin 映射（prep 保留）；旧 /list 与 /library 行为不变
// ===========================================================================

test('create 资料 origin 保留 prep（其余兼容），旧 /list 与 /library 行为不变', async t => {
  const { base } = setup(t);
  const id = uid('origin');
  const res = await postJson(base, '/api/debate/create', {
    id,
    topic: '备赛资料带入',
    rounds: ROUNDS2,
    allowWebSearch: false,
    materials: [
      { title: '备赛资料', content: '来自备赛模块的共享资料', origin: 'prep' },
      { title: '研究资料', content: '来自研究 Agent 的资料', origin: 'research' },
      { title: '普通资料', content: '用户手动添加的资料' },
    ],
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.room.id, id);
  const detail = await fetch(`${base}/api/debate/${id}`).then(r => r.json());
  assert.deepEqual(detail.debate.library.map(s => s.origin), ['prep', 'research', 'user']);
  assert.equal(detail.debate.library[0].title, '备赛资料');
  // 旧 /list 行为不变：仍列出引擎中的辩论
  const list = await fetch(`${base}/api/debate/list`).then(r => r.json());
  const summary = list.debates.find(d => d.id === id);
  assert.ok(summary);
  assert.equal(summary.topic, '备赛资料带入');
  assert.equal(summary.status, 'ready');
  assert.equal(summary.totalRounds, 2);
  assert.ok(!JSON.stringify(list).includes(body.room.hostToken));
  // 旧 /library 行为不变
  const lib = await fetch(`${base}/api/debate/${id}/library`).then(r => r.json());
  assert.equal(lib.sources.length, 3);
  assert.equal(lib.sources[0].origin, 'prep');
  assert.equal(lib.sources[1].origin, 'research');
  assert.equal(lib.sources[2].origin, 'user');
});

// ===========================================================================
// 2. 观众 SSE + control next 广播；round_end 与 GET debate 一致；poll 随轮重置
// ===========================================================================

test('观众 SSE：control next 广播 round_start/tool_call/round_end/state，记录与 GET debate 一致，poll 随轮重置', async t => {
  const { base, openStream } = setup(t);
  const id = uid('ctrl');
  const { room } = await createRoom(base, {
    id,
    materials: [{ title: '自备资料', content: '一条可以检索的事实' }],
  });

  // 观众先 join 再连 SSE
  const joinedRes = await postJson(base, '/api/rooms/join', { code: room.code, name: '观众甲' });
  assert.equal(joinedRes.status, 200);
  const joined = await joinedRes.json();
  const viewerId = joined.session.viewerId;
  const { client, snapshot } = await openStream(id, { viewerId, name: joined.session.name });
  assert.equal(snapshot.room.status, 'ready');
  assert.equal(snapshot.room.totalRounds, 2);
  assert.equal(snapshot.viewerCount, 1);
  assert.deepEqual(snapshot.viewers, [{ viewerId, name: '观众甲' }]);
  assert.equal(snapshot.live, null);

  // 第一轮开始前先投一票，验证 round_start 会重置 poll
  let res = await postJson(base, `/api/rooms/${id}/vote`, { viewerId, choice: 'affirmative' });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).poll, { round: 1, affirmative: 1, negative: 0, total: 1 });

  installFakeModel([
    () => toolCallChunks([{ name: 'search_library', args: { query: '事实' } }]),
    () => textChunks('根据资料[S1]，我方认为有利。'),
    () => toolCallChunks([{ name: 'search_library', args: { query: '事实' } }]),
    () => textChunks('对方观点站不住脚[S1]。'),
  ]);

  const control = action => postJson(base, `/api/rooms/${id}/control`, { action, hostToken: room.hostToken });

  // 第一轮
  res = await control('next');
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { ok: true, started: true, action: 'next' });

  const start1 = await client.waitFor('round_start');
  assert.match(String(start1.id), /^\d+$/);
  assert.equal(start1.data.round, 1);
  assert.equal(start1.data.total, 2);
  assert.equal(start1.data.position, '正方一辩');
  assert.equal(start1.data.positionId, 'affirmative_1');
  assert.equal(start1.data.style, '专业辩手');
  assert.deepEqual(start1.data.tools, ['search_library']);

  // 轮次开始 → poll 重置为该轮并清空票
  const pollReset1 = await client.waitFor('poll');
  assert.deepEqual(pollReset1.data, { round: 1, affirmative: 0, negative: 0, total: 0 });
  assert.equal(Number(pollReset1.id), Number(start1.id) + 1, 'round_start 后应紧跟重置 poll');
  // 在 round_start 之前，投票时的 poll 广播确实到达过（已被顺序消费跳过，仍在 events 中）
  assert.ok(client.events.some(e => e.event === 'poll' && e.data.affirmative === 1), '投票应广播 poll');

  const toolCall1 = await client.waitFor('tool_call');
  assert.equal(toolCall1.data.name, 'search_library');
  assert.deepEqual(toolCall1.data.args, { query: '事实' });
  const toolResult1 = await client.waitFor('tool_result');
  assert.equal(toolResult1.data.name, 'search_library');
  assert.match(toolResult1.data.summary, /1 条/);

  const end1 = await client.waitFor('round_end');
  assert.equal(end1.data.round, 1);
  assert.equal(end1.data.position, 'affirmative_1');
  assert.equal(end1.data.speaker, '正方一辩');
  assert.equal(end1.data.content, '根据资料[S1]，我方认为有利。');
  assert.deepEqual(end1.data.citations, [{ id: 'S1', title: '自备资料', url: null }]);
  assert.deepEqual(end1.data.invalidCitations, []);

  const state1 = await client.waitFor('state');
  assert.deepEqual(state1.data, { status: 'ready', currentRound: 1 });
  assert.equal(Number(state1.id), Number(end1.id) + 1, 'round_end 后应紧跟 state');

  // 第一轮结束后再投一票（进入第二轮前），验证第二轮 round_start 会把 poll 重置到 round 2
  res = await postJson(base, `/api/rooms/${id}/vote`, { viewerId, choice: 'negative' });
  assert.deepEqual((await res.json()).poll, { round: 1, affirmative: 0, negative: 1, total: 1 });

  // 第二轮
  res = await control('next');
  assert.equal(res.status, 202);
  const start2 = await client.waitFor('round_start');
  assert.equal(start2.data.round, 2);
  assert.equal(start2.data.total, 2);
  assert.equal(start2.data.position, '反方一辩');
  assert.equal(start2.data.positionId, 'negative_1');
  const pollReset2 = await client.waitFor('poll');
  assert.deepEqual(pollReset2.data, { round: 2, affirmative: 0, negative: 0, total: 0 });
  assert.ok(client.events.some(e => e.event === 'poll' && e.data.round === 1 && e.data.negative === 1));

  await client.waitFor('tool_call');
  await client.waitFor('tool_result');
  const end2 = await client.waitFor('round_end');
  assert.equal(end2.data.round, 2);
  assert.equal(end2.data.position, 'negative_1');
  assert.equal(end2.data.speaker, '反方一辩');
  assert.equal(end2.data.content, '对方观点站不住脚[S1]。');
  assert.deepEqual(end2.data.citations, [{ id: 'S1', title: '自备资料', url: null }]);

  const state2 = await client.waitFor('state');
  assert.deepEqual(state2.data, { status: 'finished', currentRound: 2 });

  // round_end 记录与 GET /api/debate/:id 完全一致
  const detail = await fetch(`${base}/api/debate/${id}`).then(r => r.json());
  assert.equal(detail.debate.history.length, 2);
  assert.deepEqual(detail.debate.history[0], end1.data);
  assert.deepEqual(detail.debate.history[1], end2.data);

  // SSE id 单调递增
  const ids = client.events.map(e => Number(e.id));
  assert.ok(ids.every((n, i) => i === 0 || n > ids[i - 1]), `seq 应严格递增：${ids.join(',')}`);

  await sleep(30);
  assert.ok(client.events.some(e => e.event === 'chunk'), '应收到 chunk 事件');
  assert.ok(!client.events.some(e => e.event === 'done'), '单轮 next 不应广播 done');
  assert.ok(!client.events.some(e => e.event === 'error'));

  // 结束后的快照
  const snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.equal(snap.snapshot.room.status, 'finished');
  assert.equal(snap.snapshot.room.currentRound, 2);
  assert.equal(snap.snapshot.live, null);
  assert.equal(snap.snapshot.debate.history.length, 2);
  assert.deepEqual(snap.snapshot.poll, { round: 2, affirmative: 0, negative: 0, total: 0 });
  assert.equal(snap.snapshot.viewerCount, 1);
});

// ===========================================================================
// 3. 聊天广播 + 校验 + 节流
// ===========================================================================

test('聊天：广播、空/超长 400、600ms 节流 429、注册昵称优先', async t => {
  const { base, openStream } = setup(t);
  const id = uid('chat');
  const { room } = await createRoom(base, { id });

  const join = async (name) => {
    const res = await postJson(base, '/api/rooms/join', { code: room.code, name });
    assert.equal(res.status, 200);
    return (await res.json()).session;
  };
  const s1 = await join('观众甲');
  const { client } = await openStream(id, { viewerId: s1.viewerId, name: s1.name });
  const chat = body => postJson(base, `/api/rooms/${id}/chat`, body);
  const text = { viewerId: s1.viewerId, name: '冒名者', text: '' };

  // 空 / 纯空格 / 超长 / 缺 viewerId → 400
  let res = await chat({ ...text, text: '   ' });
  assert.equal(res.status, 400);
  assert.ok((await res.json()).error);
  res = await chat({ ...text, text: '字'.repeat(201) });
  assert.equal(res.status, 400);
  assert.ok((await res.json()).error);
  res = await chat({ text: '没有 viewerId' });
  assert.equal(res.status, 400);

  // 正常发送：trim 文本；昵称优先用已登记名字（body.name 被忽略）
  res = await chat({ ...text, text: '  第一条聊天  ' });
  assert.equal(res.status, 200);
  const firstBody = await res.json();
  assert.equal(firstBody.ok, true);
  assert.equal(firstBody.chat.text, '第一条聊天');
  assert.equal(firstBody.chat.name, '观众甲');
  assert.equal(firstBody.chat.viewerId, s1.viewerId);
  assert.match(firstBody.chat.id, /^c_/);
  assert.equal(typeof firstBody.chat.at, 'string');
  const chatEv1 = await client.waitFor('chat');
  assert.deepEqual(chatEv1.data, firstBody.chat);

  // 600ms 内同一 viewer 再发 → 429
  res = await chat({ ...text, text: '第二条' });
  assert.equal(res.status, 429);
  assert.ok((await res.json()).error);

  // 另一个 viewer 不受节流影响
  const s2 = await join('观众乙');
  res = await chat({ viewerId: s2.viewerId, text: '观众乙的发言' });
  assert.equal(res.status, 200);
  const secondBody = await res.json();
  assert.equal(secondBody.chat.name, '观众乙');
  const chatEv2 = await client.waitFor('chat');
  assert.equal(chatEv2.data.text, '观众乙的发言');
  assert.equal(chatEv2.data.name, '观众乙');

  // 等过节流窗口，同一 viewer 可再次发言
  await sleep(650);
  res = await chat({ ...text, text: '第三条' });
  assert.equal(res.status, 200);
  const thirdBody = await res.json();
  assert.equal(thirdBody.chat.text, '第三条');
  const chatEv3 = await client.waitFor('chat');
  assert.equal(chatEv3.data.text, '第三条');

  // snapshot.chat 与广播顺序一致
  const snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.deepEqual(snap.snapshot.chat.map(c => c.text), ['第一条聊天', '观众乙的发言', '第三条']);
  assert.ok(snap.snapshot.chat.every(c => c.id && c.viewerId && c.name && c.at));
});

test('聊天仅保留最近 100 条', async t => {
  const { base } = setup(t);
  const id = uid('chat100');
  await createRoom(base, { id });

  // 105 个不同 viewer 各发 1 条（不受 600ms 节流限制）
  for (let i = 0; i < 105; i += 1) {
    const res = await postJson(base, `/api/rooms/${id}/chat`, {
      viewerId: `v_bulk_${i}`,
      name: `观众${i}`,
      text: `消息${i}`,
    });
    assert.equal(res.status, 200);
  }

  const snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.equal(snap.snapshot.chat.length, 100);
  assert.equal(snap.snapshot.chat[0].text, '消息5');
  assert.equal(snap.snapshot.chat[0].name, '观众5');
  assert.equal(snap.snapshot.chat.at(-1).text, '消息104');
  assert.equal(snap.snapshot.seq, 105, '无订阅者时广播仍推进房间 seq');
});

// ===========================================================================
// 4. 应援计数/节流 + 投票改票
// ===========================================================================

test('应援：计数、同 viewer 同 type 300ms 节流、广播；投票：改票计数与 snapshot 一致', async t => {
  const { base, openStream } = setup(t);
  const id = uid('interact');
  const { room } = await createRoom(base, { id });
  assert.equal(room.code.length, 6);
  const { client } = await openStream(id, { viewerId: 'v_react_1', name: '应援甲' });
  const post = (path, body) => postJson(base, `/api/rooms/${id}/${path}`, body);

  // --- reaction ---
  let res = await post('reaction', { viewerId: 'v_react_1', type: 'affirmative' });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).reactions, { affirmative: 1, negative: 0, applause: 0 });
  const reactEv1 = await client.waitFor('reaction');
  assert.deepEqual(reactEv1.data, {
    reactions: { affirmative: 1, negative: 0, applause: 0 },
    type: 'affirmative',
  });

  // 同 viewer 同 type 300ms 内只计一次（不报错、不重复广播）
  res = await post('reaction', { viewerId: 'v_react_1', type: 'affirmative' });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).reactions, { affirmative: 1, negative: 0, applause: 0 });

  // 不同 type 立即计数
  res = await post('reaction', { viewerId: 'v_react_1', type: 'negative' });
  assert.equal((await res.json()).reactions.negative, 1);
  const reactEv2 = await client.waitFor('reaction');
  assert.equal(reactEv2.data.type, 'negative');

  // 不同 viewer 同 type 计数（applause）
  res = await post('reaction', { viewerId: 'v_react_2', type: 'applause' });
  assert.deepEqual((await res.json()).reactions, { affirmative: 1, negative: 1, applause: 1 });
  const reactEv3 = await client.waitFor('reaction');
  assert.deepEqual(reactEv3.data, {
    reactions: { affirmative: 1, negative: 1, applause: 1 },
    type: 'applause',
  });

  // 等过节流窗口后，同一 viewer 同 type 再 +1
  await sleep(350);
  res = await post('reaction', { viewerId: 'v_react_1', type: 'affirmative' });
  assert.deepEqual((await res.json()).reactions, { affirmative: 2, negative: 1, applause: 1 });
  const reactEv4 = await client.waitFor('reaction');
  assert.deepEqual(reactEv4.data, {
    reactions: { affirmative: 2, negative: 1, applause: 1 },
    type: 'affirmative',
  });

  // 非法 type / 缺 viewerId → 400
  res = await post('reaction', { viewerId: 'v_react_1', type: 'boo' });
  assert.equal(res.status, 400);
  res = await post('reaction', { type: 'affirmative' });
  assert.equal(res.status, 400);

  // --- vote ---
  res = await post('vote', { viewerId: 'v_vote_1', choice: 'affirmative' });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).poll, { round: 1, affirmative: 1, negative: 0, total: 1 });
  // 每次投票都广播 poll；用数据条件定位目标事件（并发到达时不会被旧事件误匹配）
  const pollEv1 = await client.waitFor('poll', {
    predicate: ev => ev.data.affirmative === 1 && ev.data.negative === 0 && ev.data.total === 1,
  });
  assert.deepEqual(pollEv1.data, { round: 1, affirmative: 1, negative: 0, total: 1 });

  res = await post('vote', { viewerId: 'v_vote_2', choice: 'affirmative' });
  assert.deepEqual((await res.json()).poll, { round: 1, affirmative: 2, negative: 0, total: 2 });

  // v_vote_1 改票：affirmative → negative
  res = await post('vote', { viewerId: 'v_vote_1', choice: 'negative' });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).poll, { round: 1, affirmative: 1, negative: 1, total: 2 });
  const pollEv3 = await client.waitFor('poll', {
    predicate: ev => ev.data.affirmative === 1 && ev.data.negative === 1 && ev.data.total === 2,
  });
  assert.deepEqual(pollEv3.data, { round: 1, affirmative: 1, negative: 1, total: 2 });

  // 第三人投反方（neg=2, total=3）；v_vote_1 再改回正方（aff=2, neg=1, total=3）
  await post('vote', { viewerId: 'v_vote_3', choice: 'negative' });
  res = await post('vote', { viewerId: 'v_vote_1', choice: 'affirmative' });
  assert.deepEqual((await res.json()).poll, { round: 1, affirmative: 2, negative: 1, total: 3 });
  const pollEv5 = await client.waitFor('poll', {
    predicate: ev => ev.data.affirmative === 2 && ev.data.negative === 1 && ev.data.total === 3,
  });
  assert.deepEqual(pollEv5.data, { round: 1, affirmative: 2, negative: 1, total: 3 });

  // 重复投同一选项：票数不变
  res = await post('vote', { viewerId: 'v_vote_1', choice: 'affirmative' });
  assert.deepEqual((await res.json()).poll, { round: 1, affirmative: 2, negative: 1, total: 3 });

  // 非法 choice / 缺 viewerId → 400
  assert.equal((await post('vote', { viewerId: 'v_vote_1', choice: 'draw' })).status, 400);
  assert.equal((await post('vote', { choice: 'affirmative' })).status, 400);

  // snapshot 与广播后的计数一致
  const snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.deepEqual(snap.snapshot.reactions, { affirmative: 2, negative: 1, applause: 1 });
  assert.deepEqual(snap.snapshot.poll, { round: 1, affirmative: 2, negative: 1, total: 3 });
});

// ===========================================================================
// 5. 发言中途连接 / 重连：snapshot 恢复完整 live.content 与 toolSteps
// ===========================================================================

test('发言中途连接/重连：snapshot 恢复 live.content 与 toolSteps，结束后 live 清空、后加入可看回放', async t => {
  const { base, openStream } = setup(t);
  const id = uid('live');
  const { room } = await createRoom(base, {
    id,
    rounds: [ROUNDS2[0]],
    materials: [{ title: '自备资料', content: '一条可以检索的事实' }],
  });
  const gate = deferred();
  installGatedModel(gate, { first: '第一段实时内容。', rest: '第二段收尾内容。' });

  // 观众 A 先连上
  const streamA = await openStream(id, { viewerId: 'v_live_a', name: '观众A' });
  assert.equal(streamA.snapshot.viewerCount, 1);

  // 主持人开始（后台执行）
  const res = await postJson(base, `/api/rooms/${id}/control`, { action: 'next', hostToken: room.hostToken });
  assert.equal(res.status, 202);
  assert.equal((await res.json()).started, true);

  // 等到第一段 chunk：live 已有 content 和 toolSteps；step=2（第 1 步工具调用，第 2 步生成文本）
  const chunkEv = await streamA.client.waitFor('chunk');
  assert.equal(chunkEv.data.content, '第一段实时内容。');
  assert.equal(chunkEv.data.full, '第一段实时内容。');
  assert.equal(chunkEv.data.step, 2);

  // 发言中途加入的新观众 B：snapshot 里 live 是完整当前状态
  const streamB = await openStream(id, { viewerId: 'v_live_b', name: '观众B' });
  const liveB = streamB.snapshot.live;
  assert.ok(liveB, '发言进行中 snapshot.live 应非空');
  assert.equal(liveB.round, 1);
  assert.equal(liveB.total, 1);
  assert.equal(liveB.position, '正方一辩');
  assert.equal(liveB.positionId, 'affirmative_1');
  assert.equal(liveB.style, '专业辩手');
  assert.deepEqual(liveB.tools, ['search_library']);
  assert.equal(liveB.content, '第一段实时内容。', 'live.content 应是当前已生成的完整文本');
  assert.equal(liveB.step, 2);
  assert.equal(liveB.toolSteps.length, 1);
  assert.equal(liveB.toolSteps[0].step, 1);
  assert.equal(liveB.toolSteps[0].name, 'search_library');
  assert.deepEqual(liveB.toolSteps[0].args, { query: '事实' });
  assert.match(liveB.toolSteps[0].summary, /1 条/);
  assert.equal(streamB.snapshot.viewerCount, 2);
  assert.deepEqual(new Set(streamB.snapshot.viewers.map(v => v.name)), new Set(['观众A', '观众B']));

  // 观众 A 断开：从在线列表移除并广播 presence（B 收到 viewerCount 1）
  streamA.client.abort();
  const presenceAfterLeave = await streamB.client.waitFor('presence', {
    predicate: ev => ev.data.viewerCount === 1,
  });
  assert.deepEqual(presenceAfterLeave.data.viewers, [{ viewerId: 'v_live_b', name: '观众B' }]);

  // 观众 A 重连（同一 viewerId）：新连接同样先收 snapshot，live 仍完整
  const streamA2 = await openStream(id, { viewerId: 'v_live_a', name: '观众A' });
  assert.equal(streamA2.snapshot.live.content, '第一段实时内容。');
  assert.equal(streamA2.snapshot.live.toolSteps.length, 1);
  assert.equal(streamA2.snapshot.live.toolSteps[0].name, 'search_library');
  assert.equal(streamA2.snapshot.viewerCount, 2);
  assert.equal(streamA2.snapshot.live.positionId, 'affirmative_1');

  // 放行剩余文本
  gate.resolve();
  const endB = await streamB.client.waitFor('round_end');
  assert.equal(endB.data.content, '第一段实时内容。第二段收尾内容。');
  const endA2 = await streamA2.client.waitFor('round_end');
  assert.deepEqual(endA2.data, endB.data);
  const stateB = await streamB.client.waitFor('state');
  assert.deepEqual(stateB.data, { status: 'finished', currentRound: 1 });

  // 结束后快照：live=null，history 完整
  const snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.equal(snap.snapshot.live, null);
  assert.equal(snap.snapshot.room.status, 'finished');
  assert.equal(snap.snapshot.debate.history.length, 1);
  assert.equal(snap.snapshot.debate.history[0].content, '第一段实时内容。第二段收尾内容。');

  // 结束后才加入的 C 也能从 snapshot 恢复完整回放
  const streamC = await openStream(id, { viewerId: 'v_live_c', name: '观众C' });
  assert.equal(streamC.snapshot.live, null);
  assert.equal(streamC.snapshot.debate.history.length, 1);
  assert.equal(streamC.snapshot.debate.history[0].content, '第一段实时内容。第二段收尾内容。');
  assert.equal(streamC.snapshot.viewerCount, 3);
});

// ===========================================================================
// 6. 控制鉴权 403 / 非法 action / 房间不存在 404
// ===========================================================================

test('控制鉴权：无/错 hostToken → 403，非法 action → 400，房间不存在 → 404', async t => {
  const { base } = setup(t);
  const id = uid('auth');
  const { room } = await createRoom(base, { id });
  const control = (body, roomId = id) => postJson(base, `/api/rooms/${roomId}/control`, body);

  // 房间不存在 → 404（先于鉴权，不泄露房间是否存在）
  let res = await control({ action: 'next', hostToken: '0'.repeat(32) }, uid('missing'));
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: '房间不存在' });

  // 缺 token / 错 token / 长度不同 → 403
  res = await control({ action: 'next' });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: '无主持权限' });
  res = await control({ action: 'next', hostToken: 'a'.repeat(32) });
  assert.equal(res.status, 403);
  res = await control({ action: 'run-all', hostToken: 'abc' });
  assert.equal(res.status, 403);

  // 用别的房间的合法 hostToken 也不能控制本房间
  const other = await createRoom(base, { id: uid('auth_other') });
  res = await control({ action: 'next', hostToken: other.room.hostToken });
  assert.equal(res.status, 403);

  // 正确 token 但 action 非法 → 400
  res = await control({ action: 'pause', hostToken: room.hostToken });
  assert.equal(res.status, 400);
  assert.ok((await res.json()).error);

  // 未启动任何执行
  const snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.equal(snap.snapshot.room.status, 'ready');
  assert.equal(snap.snapshot.debate.history.length, 0);

  // 不存在的房间：GET / stream / chat 都 404
  const missing = uid('missing');
  assert.equal((await fetch(`${base}/api/rooms/${missing}`)).status, 404);
  assert.equal((await fetch(`${base}/api/rooms/${missing}/stream`)).status, 404);
  res = await postJson(base, `/api/rooms/${missing}/chat`, { viewerId: 'v_x', text: 'hi' });
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: '房间不存在' });
});

// ===========================================================================
// 7. 运行中重复控制 409；run-all 结束广播 state + done；结束后控制 409
// ===========================================================================

test('控制：运行中重复控制 409；run-all 广播每轮 state 与末尾 done；结束后再控制 409', async t => {
  const { base, openStream } = setup(t);
  const id = uid('runall');
  const { room } = await createRoom(base, { id });
  const gate = deferred();
  installTwoRoundGatedModel(gate, { first: '第一轮发言内容。', second: '第二轮发言内容。' });

  const { client } = await openStream(id, { viewerId: 'v_host', name: '主持人' });
  const control = action => postJson(base, `/api/rooms/${id}/control`, { action, hostToken: room.hostToken });

  let res = await control('run-all');
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { ok: true, started: true, action: 'run-all' });

  // 等到第一轮的第一个 chunk：确认正在运行
  const chunk1 = await client.waitFor('chunk');
  assert.equal(chunk1.data.content, '第一轮发言内容。');

  // 运行中再次控制 → 409（next 与 run-all 都不允许）
  res = await control('next');
  assert.equal(res.status, 409);
  assert.ok((await res.json()).error);
  res = await control('run-all');
  assert.equal(res.status, 409);
  assert.ok((await res.json()).error);

  // 放行：第一轮结束 → state(ready,1)；第二轮立即完成 → round_end → state(finished,2) → done
  gate.resolve();
  const end1 = await client.waitFor('round_end');
  assert.equal(end1.data.round, 1);
  assert.equal(end1.data.speaker, '正方一辩');
  assert.equal(end1.data.content, '第一轮发言内容。');
  const state1 = await client.waitFor('state');
  assert.deepEqual(state1.data, { status: 'ready', currentRound: 1 });

  const start2 = await client.waitFor('round_start');
  assert.equal(start2.data.round, 2);
  assert.equal(start2.data.position, '反方一辩');
  assert.equal(start2.data.positionId, 'negative_1');
  const end2 = await client.waitFor('round_end');
  assert.equal(end2.data.round, 2);
  assert.equal(end2.data.position, 'negative_1');
  assert.equal(end2.data.content, '第二轮发言内容。');
  const state2 = await client.waitFor('state');
  assert.deepEqual(state2.data, { status: 'finished', currentRound: 2 });
  const done = await client.waitFor('done');
  assert.deepEqual(done.data, { status: 'finished' });

  // 结束后再控制 → 409
  res = await control('next');
  assert.equal(res.status, 409);
  assert.ok((await res.json()).error);
  res = await control('run-all');
  assert.equal(res.status, 409);

  await sleep(30);
  // 每轮结束各一次 state，run-all 收尾与最后一轮去重，不重复发
  assert.equal(client.events.filter(e => e.event === 'state').length, 2);
  // 事件顺序：round_start(1) ... round_end(1), state, round_start(2) ... round_end(2), state, done
  const order = client.events.map(e => e.event).filter(e => ['round_start', 'round_end', 'state', 'done'].includes(e));
  assert.deepEqual(order, ['round_start', 'round_end', 'state', 'round_start', 'round_end', 'state', 'done']);

  // 快照与详情
  const snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.equal(snap.snapshot.room.status, 'finished');
  assert.equal(snap.snapshot.room.currentRound, 2);
  assert.equal(snap.snapshot.live, null);
  assert.equal(snap.snapshot.debate.history.length, 2);
  assert.deepEqual(snap.snapshot.debate.history.map(h => h.position), ['affirmative_1', 'negative_1']);
  assert.equal(snap.snapshot.debate.history[1].content, '第二轮发言内容。');
});

// ===========================================================================
// 8. 执行出错：广播 error {error, recoverable:true} 并把状态恢复为 ready，可重试
// ===========================================================================

test('控制执行出错：广播 error 并恢复 ready，live 清空，可重试成功', async t => {
  const { base, openStream } = setup(t);
  const id = uid('err');
  const { room } = await createRoom(base, { id, rounds: [ROUNDS2[0]] });
  const { client } = await openStream(id, { viewerId: 'v_err', name: '观众' });
  const control = () => postJson(base, `/api/rooms/${id}/control`, { action: 'next', hostToken: room.hostToken });

  installFakeModel([() => {
    throw new Error('模型炸了');
  }]);

  let res = await control();
  assert.equal(res.status, 202);
  assert.equal((await res.json()).started, true);

  const errEv = await client.waitFor('error');
  assert.equal(errEv.data.error, '模型炸了');
  assert.equal(errEv.data.recoverable, true);
  const stateEv = await client.waitFor('state');
  assert.deepEqual(stateEv.data, { status: 'ready', currentRound: 0 });

  // 快照：live 清空、状态恢复 ready、没有半截记录
  let snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.equal(snap.snapshot.room.status, 'ready');
  assert.equal(snap.snapshot.live, null);
  assert.equal(snap.snapshot.debate.history.length, 0);

  // 重试成功
  installFakeModel([() => textChunks('重试成功。')]);
  res = await control();
  assert.equal(res.status, 202);
  const end = await client.waitFor('round_end');
  assert.equal(end.data.content, '重试成功。');
  const state2 = await client.waitFor('state');
  assert.deepEqual(state2.data, { status: 'finished', currentRound: 1 });

  snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.equal(snap.snapshot.room.status, 'finished');
  assert.equal(snap.snapshot.live, null);
  assert.equal(snap.snapshot.debate.history.length, 1);
});

// ===========================================================================
// 9. 旧 next-round SSE 保持兼容，同时向房间订阅者广播
// ===========================================================================

test('旧 next-round SSE：事件 + 末尾 done 不变，同时广播给房间订阅者（含 positionId/state）', async t => {
  const { base, openStream } = setup(t);
  const id = uid('legacy');
  const { room } = await createRoom(base, {
    id,
    materials: [{ title: '自备资料', content: '一条可以检索的事实' }],
  });
  const { client } = await openStream(id, { viewerId: 'v_legacy', name: '观众' });

  installFakeModel([
    () => toolCallChunks([{ name: 'search_library', args: { query: '事实' } }]),
    () => textChunks('根据资料[S1]，我方认为有利。'),
  ]);

  const res = await fetch(`${base}/api/debate/${id}/next-round`, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
  const body = await res.text();

  // 旧响应：最后仍是 done（next 的 done data 仍为 {}），且没有房间专用事件
  const types = [...body.matchAll(/^event: (\w+)/gm)].map(m => m[1]);
  assert.equal(types.at(-1), 'done');
  assert.ok(types.includes('round_start'));
  assert.ok(types.includes('tool_call'));
  assert.ok(types.includes('tool_result'));
  assert.ok(types.includes('chunk'));
  assert.ok(types.includes('round_end'));
  assert.ok(!types.includes('state'), '旧 SSE 响应不应多出 state');
  assert.ok(!types.includes('poll'), '旧 SSE 响应不应多出 poll');
  assert.ok(body.endsWith('event: done\ndata: {}\n\n'), '旧 next-round 的 done 数据应保持 {}');

  // 旧 SSE 的 round_start 也带 positionId（补字段，不改名）
  const legacyStart = JSON.parse(body.match(/event: round_start\ndata: ([^\n]+)/)[1]);
  const legacyEnd = JSON.parse(body.match(/event: round_end\ndata: ([^\n]+)/)[1]);
  assert.equal(legacyStart.position, '正方一辩');
  assert.equal(legacyStart.positionId, 'affirmative_1');
  assert.equal(legacyStart.total, 2);

  // 房间订阅者收到同样的事件 + state
  const roomStart = await client.waitFor('round_start');
  assert.deepEqual(roomStart.data, legacyStart);
  const roomToolCall = await client.waitFor('tool_call');
  assert.equal(roomToolCall.data.name, 'search_library');
  const roomToolResult = await client.waitFor('tool_result');
  assert.match(roomToolResult.data.summary, /1 条/);
  const roomEnd = await client.waitFor('round_end');
  assert.deepEqual(roomEnd.data, legacyEnd);
  const stateEv = await client.waitFor('state');
  assert.deepEqual(stateEv.data, { status: 'ready', currentRound: 1 });

  // 与 GET /api/debate/:id 一致
  const detail = await fetch(`${base}/api/debate/${id}`).then(r => r.json());
  assert.equal(detail.debate.history.length, 1);
  assert.deepEqual(detail.debate.history[0], roomEnd.data);
  assert.equal(detail.debate.history[0].content, '根据资料[S1]，我方认为有利。');

  // 房间快照：状态 ready、轮次 1、live 清空
  const snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.equal(snap.snapshot.room.status, 'ready');
  assert.equal(snap.snapshot.room.currentRound, 1);
  assert.equal(snap.snapshot.live, null);
  assert.equal(snap.snapshot.debate.history.length, 1);

  await sleep(30);
  assert.ok(!client.events.some(e => e.event === 'done'), '旧 next-round 不应向房间广播 done');

  // 第二轮可以用主持控制继续（同一房间、旧接口执行过）
  installFakeModel([
    () => toolCallChunks([{ name: 'search_library', args: { query: '事实' } }]),
    () => textChunks('反方收尾[S1]。'),
  ]);
  const ctrlRes = await postJson(base, `/api/rooms/${id}/control`, { action: 'next', hostToken: room.hostToken });
  assert.equal(ctrlRes.status, 202);
  const start2 = await client.waitFor('round_start');
  assert.equal(start2.data.round, 2);
  assert.equal(start2.data.positionId, 'negative_1');
  const end2 = await client.waitFor('round_end');
  assert.equal(end2.data.round, 2);
  assert.equal(end2.data.speaker, '反方一辩');
  const state2 = await client.waitFor('state');
  assert.deepEqual(state2.data, { status: 'finished', currentRound: 2 });
});

// ===========================================================================
// 10. 旧 run-all SSE 保持兼容，并向房间广播 state / done
// ===========================================================================

test('旧 run-all SSE：末尾 done data 不变，同时广播每轮 state 与 done {status:finished}', async t => {
  const { base, openStream } = setup(t);
  const id = uid('legacyall');
  const { room } = await createRoom(base, { id });
  const { client } = await openStream(id, { viewerId: 'v_legacyall', name: '观众' });

  installFakeModel([
    () => textChunks('第一轮发言。'),
    () => textChunks('第二轮发言。'),
  ]);

  const res = await fetch(`${base}/api/debate/${id}/run-all`, { method: 'POST' });
  assert.equal(res.status, 200);
  const body = await res.text();
  const types = [...body.matchAll(/^event: (\w+)/gm)].map(m => m[1]);
  assert.equal(types.at(-1), 'done');
  assert.deepEqual(types.filter(t => t === 'round_start').length, 2);
  assert.deepEqual(types.filter(t => t === 'round_end').length, 2);
  // 旧接口 done 数据保持原样 { message: '全部轮次已完成' }
  assert.ok(body.endsWith('event: done\ndata: {"message":"全部轮次已完成"}\n\n'), '旧 run-all 的 done 数据应保持原样');

  // 房间：每轮 round_end 后 state，最后 done {status:'finished'}
  const r1 = await client.waitFor('round_start');
  assert.equal(r1.data.round, 1);
  const e1 = await client.waitFor('round_end');
  assert.equal(e1.data.content, '第一轮发言。');
  const s1 = await client.waitFor('state');
  assert.deepEqual(s1.data, { status: 'ready', currentRound: 1 });
  const r2 = await client.waitFor('round_start');
  assert.equal(r2.data.round, 2);
  assert.equal(r2.data.positionId, 'negative_1');
  const e2 = await client.waitFor('round_end');
  assert.equal(e2.data.content, '第二轮发言。');
  const s2 = await client.waitFor('state');
  assert.deepEqual(s2.data, { status: 'finished', currentRound: 2 });
  const done = await client.waitFor('done');
  assert.deepEqual(done.data, { status: 'finished' });

  await sleep(30);
  assert.equal(client.events.filter(e => e.event === 'state').length, 2, '收尾 state 与最后一轮去重');
  const order = client.events.map(e => e.event).filter(e => ['round_start', 'round_end', 'state', 'done'].includes(e));
  assert.deepEqual(order, ['round_start', 'round_end', 'state', 'round_start', 'round_end', 'state', 'done']);

  // 旧接口完成后，房间与详情一致
  const snap = await fetch(`${base}/api/rooms/${id}`).then(r => r.json());
  assert.equal(snap.snapshot.room.status, 'finished');
  assert.equal(snap.snapshot.room.currentRound, 2);
  assert.equal(snap.snapshot.live, null);
  const detail = await fetch(`${base}/api/debate/${id}`).then(r => r.json());
  assert.equal(detail.debate.history.length, 2);
  assert.equal(detail.debate.history[1].content, '第二轮发言。');

  // 已结束的辩论再调旧 run-all：保持旧行为（200 + done {message}，不报错）
  installFakeModel([]);
  const again = await fetch(`${base}/api/debate/${id}/run-all`, { method: 'POST' });
  assert.equal(again.status, 200);
  const againBody = await again.text();
  assert.ok(againBody.endsWith('event: done\ndata: {"message":"全部轮次已完成"}\n\n'));
});

// ===========================================================================
// 11. join 按 code 加入；列表 viewerCount；presence 增删
// ===========================================================================

test('join 按 code / roomId 加入、昵称规则；房间列表含 viewerCount；连接与断开广播 presence', async t => {
  const { base, openStream } = setup(t);
  const id = uid('join');
  const code = randomCode();
  const { room } = await createRoom(base, { id, code });
  const join = body => postJson(base, '/api/rooms/join', body);

  // 房间不存在 → 404
  let res = await join({ code: 'ZZZZZZ', name: 'x' });
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: '房间不存在' });

  // 小写 code 可加入；昵称 trim；只 join 未连 SSE 时不计在线
  res = await join({ code: code.toLowerCase(), name: '  观众甲  ' });
  assert.equal(res.status, 200);
  const joined = await res.json();
  assert.equal(joined.session.roomId, id);
  assert.equal(joined.session.code, code);
  assert.match(joined.session.viewerId, /^v_/);
  assert.equal(joined.session.name, '观众甲');
  assert.equal(joined.session.topic, `辩题-${id}`);
  assert.equal(joined.snapshot.room.id, id);
  assert.equal(joined.snapshot.room.code, code);
  assert.equal(joined.snapshot.viewerCount, 0);
  assert.deepEqual(joined.snapshot.viewers, []);

  // 缺省昵称 → 观众
  res = await join({ code: room.code });
  assert.equal(res.status, 200);
  const anon = await res.json();
  assert.equal(anon.session.name, '观众');
  assert.notEqual(anon.session.viewerId, joined.session.viewerId);

  // 兼容：直接传 roomId 加入
  res = await join({ code: id, name: '直连观众' });
  assert.equal(res.status, 200);
  const direct = await res.json();
  assert.equal(direct.session.roomId, id);
  assert.equal(direct.session.name, '直连观众');

  // 缺 code → 400
  res = await join({ name: '无码' });
  assert.equal(res.status, 400);
  assert.ok((await res.json()).error);

  // 观众连接 SSE 后计入在线人数
  const streamA = await openStream(id, { viewerId: joined.session.viewerId, name: joined.session.name });
  assert.equal(streamA.snapshot.viewerCount, 1);
  assert.deepEqual(streamA.snapshot.viewers, [{ viewerId: joined.session.viewerId, name: '观众甲' }]);

  // 列表：含 viewerCount / code / 状态，不含 hostToken
  const list = await fetch(`${base}/api/rooms`).then(r => r.json());
  const entry = list.rooms.find(r => r.id === id);
  assert.ok(entry, '房间列表应包含该房间');
  assert.equal(entry.code, code);
  assert.equal(entry.topic, `辩题-${id}`);
  assert.equal(entry.status, 'ready');
  assert.equal(entry.currentRound, 0);
  assert.equal(entry.totalRounds, 2);
  assert.equal(entry.viewerCount, 1);
  assert.ok(!JSON.stringify(list).includes(room.hostToken));

  // 第二个观众连接 → presence 广播（A 收到 viewerCount 2）；B 的 snapshot 含 2 人
  const streamB = await openStream(id, { viewerId: 'v_second', name: '观众乙' });
  assert.equal(streamB.snapshot.viewerCount, 2);
  const presenceJoin = await streamA.client.waitFor('presence', { predicate: ev => ev.data.viewerCount === 2 });
  assert.equal(presenceJoin.data.viewers.length, 2);
  assert.deepEqual(
    new Set(presenceJoin.data.viewers.map(v => v.name)),
    new Set(['观众甲', '观众乙']),
  );

  // B 断开 → 从在线列表移除并广播 presence；列表 viewerCount 回到 1
  streamB.client.abort();
  const presenceLeave = await streamA.client.waitFor('presence', { predicate: ev => ev.data.viewerCount === 1 });
  assert.deepEqual(presenceLeave.data.viewers, [{ viewerId: joined.session.viewerId, name: '观众甲' }]);
  const listAfter = await fetch(`${base}/api/rooms`).then(r => r.json());
  assert.equal(listAfter.rooms.find(r => r.id === id).viewerCount, 1);

  // 同一 viewer 多连接（多标签页）只算一个在线观众；带新昵称重连会更新登记昵称
  const streamA2 = await openStream(id, { viewerId: joined.session.viewerId, name: '观众甲改名' });
  assert.equal(streamA2.snapshot.viewerCount, 1);
  assert.deepEqual(streamA2.snapshot.viewers, [{ viewerId: joined.session.viewerId, name: '观众甲改名' }]);
  // 原连接也收到改名后的 presence
  const presenceRename = await streamA.client.waitFor('presence', {
    predicate: ev => ev.data.viewers.some(v => v.name === '观众甲改名'),
  });
  assert.equal(presenceRename.data.viewerCount, 1);
  // 聊天仍以「已登记」昵称为准（body.name 传入旧名字也不会生效）
  res = await postJson(base, `/api/rooms/${id}/chat`, {
    viewerId: joined.session.viewerId,
    name: '旧名字',
    text: '改名后的发言',
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).chat.name, '观众甲改名');

  streamA2.client.abort();
  await sleep(60);
  const listAfter2 = await fetch(`${base}/api/rooms`).then(r => r.json());
  assert.equal(listAfter2.rooms.find(r => r.id === id).viewerCount, 1, 'A 原连接仍在，仍在线');
});

// ===========================================================================
// 12. 历史辩论（引擎里存在但未建房间）访问房间接口时惰性建房间
// ===========================================================================

test('历史辩论惰性建房间：GET 快照 / join 传 roomId 都按引擎 state 建房间，旧 next-round 可继续并广播', async t => {
  const { base, openStream } = setup(t);
  const debateEngine = require('../src/services/debateEngine');

  // 仅存在于引擎、没有房间的历史辩论
  const id = uid('lazy');
  debateEngine.createDebate(id, { topic: '历史辩题', rounds: ROUNDS2, materials: [], allowWebSearch: false });

  // 访问快照 → 惰性建房间（code/hostToken 自动生成；hostToken 不暴露）
  const res = await fetch(`${base}/api/rooms/${id}`);
  assert.equal(res.status, 200);
  const { snapshot } = await res.json();
  assert.equal(snapshot.room.id, id);
  assert.match(snapshot.room.code, /^[A-Z0-9]{6}$/);
  assert.equal(snapshot.room.topic, '历史辩题');
  assert.equal(snapshot.room.totalRounds, 2);
  assert.equal(snapshot.debate.topic, '历史辩题');
  assert.ok(!('hostToken' in snapshot.room));
  const lazyCode = snapshot.room.code;

  // 房间列表可见
  const list = await fetch(`${base}/api/rooms`).then(r => r.json());
  assert.ok(list.rooms.some(r => r.id === id && r.code === lazyCode));

  // 惰性房间的 hostToken 没有对外发放过：任意 token 控制 → 403
  const ctrl = await postJson(base, `/api/rooms/${id}/control`, { action: 'next', hostToken: '0'.repeat(32) });
  assert.equal(ctrl.status, 403);

  // 旧 next-round 仍可执行，并广播给房间订阅者
  const { client } = await openStream(id, { viewerId: 'v_lazy', name: '观众' });
  installFakeModel([() => textChunks('历史辩论继续发言。')]);
  const legacy = await fetch(`${base}/api/debate/${id}/next-round`, { method: 'POST' });
  assert.equal(legacy.status, 200);
  const body = await legacy.text();
  assert.ok(body.endsWith('event: done\ndata: {}\n\n'));
  const start = await client.waitFor('round_start');
  assert.equal(start.data.positionId, 'affirmative_1');
  const end = await client.waitFor('round_end');
  assert.equal(end.data.content, '历史辩论继续发言。');
  const state = await client.waitFor('state');
  assert.deepEqual(state.data, { status: 'ready', currentRound: 1 });

  // join 直接传 roomId 也可惰性建房间（兼容旧链接）
  const id2 = uid('lazy');
  debateEngine.createDebate(id2, { topic: '历史辩题二', rounds: ROUNDS2, materials: [], allowWebSearch: false });
  const joinRes = await postJson(base, '/api/rooms/join', { code: id2, name: '直连观众' });
  assert.equal(joinRes.status, 200);
  const joined = await joinRes.json();
  assert.equal(joined.session.roomId, id2);
  assert.match(joined.session.code, /^[A-Z0-9]{6}$/);
  assert.equal(joined.snapshot.room.topic, '历史辩题二');
  assert.equal(joined.snapshot.room.totalRounds, 2);
});

// ===========================================================================
// 13. DELETE /api/debate/:id 同时清理房间并结束 SSE
// ===========================================================================

test('DELETE /api/debate/:id 清理房间：结束 SSE、列表移除、再次访问 404', async t => {
  const { base, openStream } = setup(t);
  const id = uid('del');
  await createRoom(base, { id });
  const { client } = await openStream(id, { viewerId: 'v_del', name: '观众' });

  const res = await fetch(`${base}/api/debate/${id}`, { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true });

  // 在线订阅者收到终止错误并结束流
  const errEv = await client.waitFor('error');
  assert.equal(errEv.data.error, '房间已删除');
  assert.equal(errEv.data.recoverable, false);
  await client.waitForEnd();

  // 房间已清理：GET 404、列表不含、辩论详情 404
  const roomRes = await fetch(`${base}/api/rooms/${id}`);
  assert.equal(roomRes.status, 404);
  const list = await fetch(`${base}/api/rooms`).then(r => r.json());
  assert.ok(!list.rooms.some(r => r.id === id), '删除后房间不应出现在列表');
  assert.equal((await fetch(`${base}/api/debate/${id}`)).status, 404);
  assert.equal((await fetch(`${base}/api/rooms/${id}/stream`)).status, 404);
  // 再删一次仍保持旧接口 200
  assert.equal((await fetch(`${base}/api/debate/${id}`, { method: 'DELETE' })).status, 200);
  // 从未建过房间的 id 也安全
  assert.equal((await fetch(`${base}/api/debate/${uid('never')}`, { method: 'DELETE' })).status, 200);
});
