/**
 * 联网那几步什么时候算卡住（task-9qvqk，src/net-watch.ts）：只有判断，喂 git 说的字、量到的字节数和钟点。
 */
import { expect, it } from 'vitest'
import { descendants, NetWatch, parseNettop, SLOW_UPLOAD_BPS, writtenBytes } from '../src/net-watch'

const MIN = 60_000
const MiB = 1024 ** 2

it('读出「Writing objects」那一行写的包多大', () => {
  expect(writtenBytes('Writing objects: 100% (69/69), 36.01 MiB | 12.00 MiB/s, done.')).toBe(Math.floor(36.005 * MiB))
  expect(writtenBytes('Writing objects:  44% (16/36), 16.06 MiB | 2.95 MiB/s')).toBe(Math.floor(16.055 * MiB))
  expect(writtenBytes('Writing objects: 100% (3/3), 254 bytes | 254.00 KiB/s, done.')).toBe(254)
  expect(writtenBytes('Writing objects: 100% (3/3), 1.20 GiB | 3 MiB/s, done.')).toBe(Math.floor(1.195 * 1024 ** 3))
  expect(writtenBytes('Writing objects:  12% (3/24)')).toBeNull()
  expect(writtenBytes('Receiving objects: 100% (3/3), 2.00 MiB')).toBeNull()
})

it('照用户那次（https 推 239 MB）：包几秒就写完、之后 stderr 一个字都没有，但发出去的字节一直在涨：不算卡住', () => {
  const w = new NetWatch(3 * MIN, 10 * MIN, 0)
  w.said('Enumerating objects: 400, done.\nWriting objects: 100% (400/400), 239.00 MiB | 80.00 MiB/s, done.\nTotal 400 (delta 20), reused 0 (delta 0), pack-reused 0 (from 0)\n', 3_000)
  expect(w.written).toBe(true)
  // 1 MB/s 上传，每 10 秒量一次：一共四分多钟，远超过 3 分钟没字
  let t = 3_000
  for (let sent = 0; sent < 239 * MiB; sent += 10 * MiB) {
    t += 10_000
    w.sample({ sent, got: 900 }, t)
    expect(w.overdue(t)).toBeNull()
    expect(w.uploaded).toBe(false)
  }
  expect(t).toBeGreaterThan(3 * MIN + 3_000)
  expect(w.progress()).toEqual({ sent: 230 * MiB, total: Math.floor(238.995 * MiB) })
})

it('正在传时断网：字节数不再涨、stderr 也没字，3 分钟后算卡住', () => {
  const w = new NetWatch(3 * MIN, 10 * MIN, 0)
  w.said('Writing objects: 100% (10/10), 50.00 MiB | 50 MiB/s, done.\nTotal 10 (delta 0)\n', 1_000)
  w.sample({ sent: 5 * MiB, got: 500 }, 10_000)
  w.sample({ sent: 12 * MiB, got: 500 }, 20_000)
  for (let t = 30_000; t <= 20_000 + 3 * MIN; t += 10_000) {
    w.sample({ sent: 12 * MiB, got: 500 }, t)
    expect(w.overdue(t)).toBeNull()
  }
  w.sample({ sent: 12 * MiB, got: 500 }, 20_000 + 3 * MIN + 10_000)
  expect(w.overdue(20_000 + 3 * MIN + 10_000)).toEqual({ kind: 'stalled', ms: 3 * MIN })
})

it('包传完了、远程在处理：只回保活的几个字节也不杀；一点动静都没有 10 分钟才算远程不回', () => {
  const w = new NetWatch(3 * MIN, 10 * MIN, 0)
  w.said('Writing objects: 100% (10/10), 20.00 MiB | 50 MiB/s, done.\nTotal 10 (delta 0)\n', 1_000)
  w.sample({ sent: 21 * MiB, got: 500 }, 30_000)
  expect(w.uploaded).toBe(true)
  // 远程每 5 秒回一个保活（5 个字节）：一直算有动静
  let got = 500
  for (let t = 40_000; t < 30 * MIN; t += 10_000) {
    got += 10
    w.sample({ sent: 21 * MiB, got }, t)
    expect(w.overdue(t)).toBeNull()
  }
  // 远程一声不吭：9 分多钟还等，过了 10 分钟才停
  const quiet = 30 * MIN
  w.sample({ sent: 21 * MiB, got }, quiet)
  expect(w.overdue(quiet + 9 * MIN)).toBeNull()
  expect(w.overdue(quiet + 10 * MIN + 1)).toEqual({ kind: 'no-reply', ms: 10 * MIN })
})

it('ssh 一类：进度行一秒一行就算有进展；本机还没写完包时 3 分钟没进度算卡住', () => {
  const w = new NetWatch(3 * MIN, 10 * MIN, 0)
  for (let i = 1; i <= 300; i++) w.said(`\rWriting objects:  ${Math.floor(i / 3)}% (${i}/900), ${i} MiB | 1 MiB/s`, i * 1000)
  expect(w.overdue(300_000 + 2 * MIN)).toBeNull()
  expect(w.overdue(300_000 + 3 * MIN + 1)).toEqual({ kind: 'stalled', ms: 3 * MIN })
})

it('量不到字节数（nettop 不在）：包写完以后按大小加长等的时间（64 KB/s 算），真断网也有个头', () => {
  const w = new NetWatch(3 * MIN, 10 * MIN, 0)
  w.said('Writing objects: 100% (400/400), 239.00 MiB | 80.00 MiB/s, done.\nTotal 400 (delta 20)\n', 3_000)
  w.sample(null, 10_000)
  expect(w.measurable).toBe(false)
  const limit = 10 * MIN + Math.ceil((Math.floor(238.995 * MiB) / SLOW_UPLOAD_BPS) * 1000)
  expect(w.limit()).toBe(limit)
  expect(limit).toBeLessThan(80 * MIN)
  expect(w.overdue(3_000 + limit)).toBeNull()
  expect(w.overdue(3_000 + limit + 1)?.kind).toBe('no-reply')
  expect(w.progress()).toBeNull()
})

it('拉取（fetch）：没有「Total」那一行，一直按 3 分钟算；远程说的「remote: Total」不算本机写完', () => {
  const w = new NetWatch(3 * MIN, 10 * MIN, 0)
  w.said('remote: Total 5 (delta 0), reused 0 (delta 0)\nReceiving objects: 100% (5/5), done.\n', 1_000)
  expect(w.written).toBe(false)
  expect(w.overdue(1_000 + 3 * MIN + 1)?.kind).toBe('stalled')
})

it('进度行被切成两半送来也认得', () => {
  const w = new NetWatch(3 * MIN, 10 * MIN, 0)
  w.said('Writing objects: 100% (10/10), 20.0', 1)
  w.said('0 MiB | 5 MiB/s, done.\nTot', 2)
  w.said('al 10 (delta 0), reused 0\n', 3)
  expect(w.packBytes).toBe(Math.floor(19.995 * MiB))
  expect(w.written).toBe(true)
})

it('找 git 和它所有的子孙进程；nettop 的数加起来', () => {
  const ps = ' 1 0\n 100 1\n 200 100\n 201 200\n 300 1\n 202 200\n'
  expect(descendants(100, ps).sort()).toEqual([100, 200, 201, 202])
  expect(parseNettop(',bytes_in,bytes_out,\ngit.100,0,0,\ngit-remote-http.200,837,13418545,\nssh.202,10,20,\n')).toEqual({ sent: 13418565, got: 847 })
})
