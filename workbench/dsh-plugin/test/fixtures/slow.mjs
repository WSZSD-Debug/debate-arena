import { setTimeout as delay } from 'node:timers/promises';
// 慢速 fixture：取第一个纯数字参数作为休眠毫秒数（忽略 --no-color 等标志位）。
const numArg = process.argv.slice(2).find(a => /^\d+$/.test(a));
const ms = numArg ? Number(numArg) : 10000;
process.stdout.write('slow-fixture-started\n');
await delay(ms);
process.stdout.write('slow-fixture-finished\n');
