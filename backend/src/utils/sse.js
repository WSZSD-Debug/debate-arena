/**
 * 把一个异步任务包装成 SSE 响应：任务里用 send(type, data) 推事件，
 * 正常结束推 done，出错推 error。
 */
async function streamSSE(res, task) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const send = (type, data) => {
    if (!res.writableEnded) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  try {
    const result = await task(send);
    send('done', result ?? {});
  } catch (e) {
    send('error', { error: e.message });
  } finally {
    res.end();
  }
}

module.exports = { streamSSE };
