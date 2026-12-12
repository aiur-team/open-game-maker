const sys = ogm.sys;
const check = (condition, name) => {
  if (!condition) throw new Error(name);
};

check(sys.lid() === 0, 'closed lid');
const battery = sys.battery();
check(battery?.percent === 76 && battery.charging, 'PMIC battery status');
check(sys.battery()?.percent === 76, 'cached battery status');
const net = sys.net();
check(net.present && net.up && net.iface === 'wlan0', 'Wi-Fi status');
check(sys.firmware().name === 'stock' && sys.firmware().version === '20261212', 'firmware version');
check(sys.clockSynced(), 'NTP marker');
check(sys.nowMs() > 0, 'wall clock');
check(sys.env('PATH') === null && sys.env('OGM_RUN').endsWith('/run'), 'environment allowlist');
const random = sys.random(32);
check(random instanceof Uint8Array && random.length === 32, 'random bytes');
check(sys.random(0).length === 0, 'empty random bytes');
sys.exit(42);
