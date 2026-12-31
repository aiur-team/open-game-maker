#!/usr/bin/env python3
"""How long does a newer message wait behind a lost packet? WebSocket against an unreliable data channel.

Real kernel TCP and Chromium's real WebRTC stack inside a private network namespace. `tc netem` is the usual tool; where
the kernel lacks it, this script delays and drops each IP packet itself through netfilter's queue (NFQUEUE).

Linux, root. Needs iproute2, iptables, libnetfilter-queue-dev, Chromium, and:
    pip install NetfilterQueue websockets playwright
Run:  unshare -n python3 measure.py [--seconds 120] [--chromium /path/to/chromium]
"""
import argparse, asyncio, heapq, json, multiprocessing, random, select, subprocess, time

from netfilterqueue import NetfilterQueue
from playwright.async_api import async_playwright
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

ONE_WAY_MS, JITTER_MS = 40, 10  # 80 ms round trip; each packet's one-way delay is uniform in 30..50 ms
UP_PORT, DOWN_PORT, PAGE_BYTES = 9001, 9002, 200


def link(loss, seed, ready):
    """Hold every queued packet for its delay, or drop it. Order is kept, as on one real path."""
    rng, held, last, n = random.Random(seed), [], {}, 0

    def arrive(packet):
        nonlocal n
        if rng.random() < loss:
            return packet.drop()
        head = packet.get_payload()
        flow = head[12:24]  # addresses and ports: order is kept per direction of a flow
        due = time.monotonic() + (ONE_WAY_MS + rng.uniform(-JITTER_MS, JITTER_MS)) / 1000
        due = last[flow] = max(due, last.get(flow, 0))
        packet.retain()
        n += 1
        heapq.heappush(held, (due, n, packet))

    queue = NetfilterQueue()
    queue.bind(1, arrive, max_len=10000)
    ready.set()
    while True:
        wait = max(0, held[0][0] - time.monotonic()) if held else 0.05
        if select.select([queue.get_fd()], [], [], wait)[0]:
            queue.run(block=False)
        while held and held[0][0] <= time.monotonic():
            heapq.heappop(held)[2].accept()


def network():
    """Packets are queued on arrival, not on departure: a packet held on the way out still counts against its sender's
    TCP small-queue limit, which slows a 60 message a second stream even without loss.

    Queue the sender's TCP connection (both directions) and all UDP; the receiver's socket stays instant."""
    run = lambda *a: subprocess.run(a, check=True)
    run("ip", "link", "set", "lo", "up", "mtu", "1500")
    # WebRTC offers no address on a bare loopback; a veth pair gives it one. Its traffic still goes through lo.
    run("ip", "link", "add", "v0", "type", "veth", "peer", "name", "v1")
    run("ip", "addr", "add", "10.41.42.1/24", "dev", "v0")
    run("ip", "link", "set", "v0", "up")
    run("ip", "link", "set", "v1", "up")
    run("ip", "route", "add", "default", "via", "10.41.42.2", "dev", "v0")  # Chromium offers the default route's address
    for rule in (["-p", "tcp", "--dport", str(UP_PORT)], ["-p", "tcp", "--sport", str(UP_PORT)], ["-p", "udp"]):
        run("iptables", "-A", "INPUT", *rule, "-j", "NFQUEUE", "--queue-num", "1")


PAGE = """async ({ rate, seconds, size, up, down }) => {
  const now = () => performance.now();
  const open = (target) => new Promise((ok, no) => { target.onopen = () => ok(target); target.onerror = no; });
  const receiver = await open(new WebSocket(`ws://127.0.0.1:${down}`));
  const sender = await open(new WebSocket(`ws://127.0.0.1:${up}`));
  const a = new RTCPeerConnection(), b = new RTCPeerConnection();
  a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
  b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
  const channel = a.createDataChannel('newest', { ordered: false, maxRetransmits: 0 });
  const incoming = new Promise((ok) => { b.ondatachannel = (e) => ok(e.channel); });
  await a.setLocalDescription(); await b.setRemoteDescription(a.localDescription);
  await b.setLocalDescription(); await a.setRemoteDescription(b.localDescription);
  await Promise.race([open(channel), new Promise((_, no) => setTimeout(() => no(new Error('no data channel')), 20000))]);
  const far = await incoming;
  const got = { ws: {}, dc: {} }, sent = [];
  const record = (name) => (e) => { got[name][JSON.parse(e.data).i] ??= now(); };
  receiver.onmessage = record('ws'); far.onmessage = record('dc');
  const count = rate * seconds, start = now();
  await new Promise((done) => {
    const tick = () => {
      while (sent.length < count && now() - start >= sent.length * 1000 / rate) {
        const message = JSON.stringify({ i: sent.length, pad: 'x'.repeat(size) });
        sent.push(now()); sender.send(message); channel.send(message);
      }
      sent.length < count ? setTimeout(tick, 2) : done();
    };
    tick();
  });
  await new Promise((ok) => setTimeout(ok, 5000));
  a.close(); b.close(); sender.close(); receiver.close();
  return { sent, got };
}"""


def summarise(sent, got):
    got = {int(k): v for k, v in got.items()}
    delay = [got[i] - t for i, t in enumerate(sent) if i in got]
    # "current after": from sending message i until the receiver holds i or anything newer. Lost messages count here.
    fresh, best = [], float("inf")
    for i in range(len(sent) - 1, -1, -1):
        best = min(best, got.get(i, float("inf")))
        if best != float("inf"):
            fresh.append(best - sent[i])

    def pct(values):
        values = sorted(values)
        return [round(values[min(len(values) - 1, int(p * len(values)))]) for p in (0.5, 0.95, 0.99)]

    return {"delay": pct(delay), "current": pct(fresh), "missing": round(100 * (1 - len(delay) / len(sent)), 2)}


async def main(args):
    pairs = {}

    async def up(socket):
        try:
            async for message in socket:
                await pairs["down"].send(message)
        except ConnectionClosed:
            pass  # the page closed; its last packets may have been dropped

    async def down(socket):
        pairs["down"] = socket
        await socket.wait_closed()

    network()
    async with serve(up, "127.0.0.1", UP_PORT, compression=None), serve(down, "127.0.0.1", DOWN_PORT, compression=None):
        async with async_playwright() as p:
            browser = await p.chromium.launch(
                executable_path=args.chromium,
                args=["--allow-loopback-in-peer-connection", "--disable-features=WebRtcHideLocalIpsWithMdns"],
            )
            print(f"Chromium {browser.version}, {args.seconds} s a row, {PAGE_BYTES} B messages; ms as p50 / p95 / p99")
            print("| loss | msg/s | channel | delay of delivered | current after | never arrived |\n|---|---|---|---|---|---|")
            for loss in (0, 1, 2, 5):
                for rate in (20, 60):
                    ready = multiprocessing.Event()
                    emulator = multiprocessing.Process(target=link, args=(loss / 100, 4142 + loss * 100 + rate, ready))
                    # The handshake runs over the same link, so it can lose packets too.
                    emulator.start()
                    ready.wait()
                    page = await browser.new_page()
                    result = await page.evaluate(
                        PAGE, {"rate": rate, "seconds": args.seconds, "size": PAGE_BYTES - 20, "up": UP_PORT, "down": DOWN_PORT}
                    )
                    await page.close()
                    emulator.kill()
                    emulator.join()
                    for name, label in (("ws", "WebSocket"), ("dc", "data channel, newest wins")):
                        s = summarise(result["sent"], result["got"][name])
                        show = lambda v: " / ".join(map(str, v))
                        print(f"| {loss} % | {rate} | {label} | {show(s['delay'])} | {show(s['current'])} | {s['missing']} % |", flush=True)
            await browser.close()


parser = argparse.ArgumentParser()
parser.add_argument("--seconds", type=int, default=120)
parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
asyncio.run(main(parser.parse_args()))
