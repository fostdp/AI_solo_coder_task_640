/* =====================================================================
 *  催化转化器统一框架 - 测试验证
 *  ===================================================================== */

'use strict';

const http = require('http');
const CF = require('./public/catalyst-framework.js');

const {
  ReactionKinetics,
  OxygenStorage,
  MassTransfer,
  WaterVaporAdsorption,
  LightoffMemory,
  CatalyticConverter,
  inletComposition,
} = CF;

const testResults = { passed: 0, failed: 0, failures: [] };

function assert(condition, message, details = {}) {
  if (condition) {
    testResults.passed++;
    console.log(`  ✅ PASS: ${message}`);
  } else {
    testResults.failed++;
    const err = `  ❌ FAIL: ${message}`;
    testResults.failures.push({ message, details });
    console.log(err);
    if (Object.keys(details).length) {
      console.log(`     Details: ${JSON.stringify(details, null, 2).replace(/\n/g, '\n     ')}`);
    }
  }
}

function assertGte(actual, expected, message) {
  assert(actual >= expected, `${message} (actual=${typeof actual === 'number' ? actual.toFixed(4) : actual}, expected>=${expected})`, { actual, expected });
}

function assertLte(actual, expected, message) {
  assert(actual <= expected, `${message} (actual=${typeof actual === 'number' ? actual.toFixed(4) : actual}, expected<=${expected})`, { actual, expected });
}

function assertBetween(actual, min, max, message) {
  assert(actual >= min && actual <= max, `${message} (actual=${typeof actual === 'number' ? actual.toFixed(4) : actual}, expected [${min}, ${max}])`, { actual, min, max });
}

console.log('══════════════════════════════════════════════════════');
console.log('  催化转化器统一框架 - 模块单元测试');
console.log('══════════════════════════════════════════════════════');

/* =====================================================================
 *  Test Suite 1: ReactionKinetics 单元测试
 *  ===================================================================== */

console.log('\n📋 Suite 1: ReactionKinetics 反应动力学模块');

const kinetics = new ReactionKinetics();

const k200 = kinetics.arrhenius('co', 200);
const k400 = kinetics.arrhenius('co', 400);
assertGte(k400, k200 * 100, '400℃反应速率 > 200℃反应速率 × 100（温度指数效应）');

const prog200 = kinetics.lightoffProgress(200, 'co');
const prog300 = kinetics.lightoffProgress(300, 'co');
const prog400 = kinetics.lightoffProgress(400, 'co');
assertLte(prog200, 0.1, '200℃时CO起燃进度 < 10%');
assertGte(prog300, 0.5, '300℃时CO起燃进度 > 50%（S型拐点）');
assertGte(prog400, 0.9, '400℃时CO起燃进度 > 90%');

assert(kinetics.stoichiometryFactor(14.7) > kinetics.stoichiometryFactor(13.0),
  '化学计量比下有转化率加成');
assert(kinetics.noxRichBoost(13.0) > kinetics.noxRichBoost(16.0),
  '浓燃下NOx还原有加成');

/* =====================================================================
 *  Test Suite 2: OxygenStorage 氧存储单元测试
 *  ===================================================================== */

console.log('\n📋 Suite 2: OxygenStorage 氧存储模块');

const osc = new OxygenStorage({ capacity: 600, degradationRate: 0.008 });

osc.reset();
assertBetween(osc.level, 0.49, 0.51, '初始OSC水平在50%左右');

osc.reset();
const richResult = osc.step(12.0, 2.0);
assertLte(osc.level, 0.45, '浓燃（λ<1）时OSC释放O₂，水平下降');
assertGte(richResult.o2Release, 0, '浓燃时o2Release > 0');

osc.reset();
const leanResult = osc.step(17.0, 2.0);
assertGte(osc.level, 0.55, '稀燃（λ>1）时OSC吸收O₂，水平上升');
assertGte(leanResult.o2Absorb, 0, '稀燃时o2Absorb > 0');

osc.reset();
for (let i = 0; i < 1000; i++) {
  osc.step(i % 2 ? 12.5 : 16.5, 0.5);
}
assertGte(osc.degradation, 0.1, '持续AFR波动导致OSC老化累积 ≥ 10%');
assertLte(osc.getEffectiveCapacity(), 600 * 0.95, '老化后有效容量下降');

/* =====================================================================
 *  Test Suite 3: MassTransfer 传质单元测试
 *  ===================================================================== */

console.log('\n📋 Suite 3: MassTransfer 传质模块');

const mt = new MassTransfer();

const eta200 = mt.effectivenessFactor(200, 1e6);
const eta600 = mt.effectivenessFactor(600, 1e9);
assertGte(eta200, eta600, '低温下内扩散有效因子 ≥ 高温下（Thiele模数效应）');

const mtLowFlow = mt.overallMassTransfer(50);
const mtHighFlow = mt.overallMassTransfer(300);
assertGte(mtLowFlow, mtHighFlow, '低流量下传质效率 ≥ 高流量下（气膜扩散效应）');

/* =====================================================================
 *  Test Suite 4: WaterVaporAdsorption 水汽竞争吸附单元测试
 *  ===================================================================== */

console.log('\n📋 Suite 4: WaterVaporAdsorption 水汽竞争吸附模块');

const water = new WaterVaporAdsorption({ humidity: 0.05 });

const cov100 = water.siteCoverage(100);
const cov300 = water.siteCoverage(300);
const cov500 = water.siteCoverage(500);
assertGte(cov100, cov300, '低温下水汽吸附覆盖率 ≥ 中温');
assertGte(cov300, cov500, '中温下水汽吸附覆盖率 ≥ 高温');
assertGte(cov100, 0.5, '100℃下水汽位点覆盖 > 50%');
assertLte(cov500, 0.3, '500℃下水汽位点覆盖 < 30%');

const inhLow = water.inhibitionFactor(100);
const inhHigh = water.inhibitionFactor(500);
assertLte(inhLow, inhHigh, '低温下抑制因子 ≤ 高温下（低温吸附更强）');
assertLte(inhLow, 0.9, '100℃下抑制因子 < 0.9（显著降低可用位点）');

water.humidity = 0.01;
const covDry = water.siteCoverage(200);
water.humidity = 0.10;
const covWet = water.siteCoverage(200);
assertGte(covWet, covDry * 1.5, '高湿度下覆盖率 ≥ 低湿度下 × 1.5');

/* =====================================================================
 *  Test Suite 5: LightoffMemory 起燃温度记忆单元测试
 *  ===================================================================== */

console.log('\n📋 Suite 5: LightoffMemory 起燃温度记忆模块');

const mem = new LightoffMemory({ convThreshold: 0.5 });

mem.reset();
assert(!mem.lightoffDetected, '初始未检测到起燃');

for (let t = 0; t < 50; t += 0.1) {
  const T = 150 + t * 5;
  const convCo = Math.min(1, Math.max(0, (T - 250) / 100));
  const convHc = Math.min(1, Math.max(0, (T - 280) / 100));
  const convNox = Math.min(1, Math.max(0, (T - 300) / 100));
  mem.step(T, { avg: (convCo + convHc + convNox) / 3 }, t, convCo, convHc, convNox);
}
assert(mem.lightoffDetected, '升温过程中检测到起燃');
assertBetween(mem.lightoffTemp, 250, 350, '起燃温度在250-350℃区间');
assertGte(mem.lightoffTime, 0, '记录了起燃时间');

const convCurve = mem.getConversionCurve('co');
const tempCurve = mem.getTemperatureCurve();
assert(Array.isArray(convCurve) && convCurve.length > 0, '可获取CO转化率历史曲线');
assert(Array.isArray(tempCurve) && tempCurve.length > 0, '可获取温度历史曲线');

/* =====================================================================
 *  Test Suite 6: CatalyticConverter 统一集成测试
 *  ===================================================================== */

console.log('\n📋 Suite 6: CatalyticConverter 统一集成测试');

const cat = new CatalyticConverter();

const state150 = cat.step({ afr: 14.7, temperature: 150, flowRate: 100, rpm: 2000, load: 50 }, 0.05);
cat.reset();

const state400 = cat.step({ afr: 14.7, temperature: 400, flowRate: 100, rpm: 2000, load: 50 }, 0.05);
cat.reset();

assertLte(state150.conversion.co, 0.15, '150℃时CO转化率 < 15%');
assertGte(state400.conversion.co, 0.70, '400℃时CO转化率 > 70%');
assertGte(state400.conversion.hc, 0.55, '400℃时HC转化率 > 55%');
assertGte(state400.conversion.nox, 0.40, '400℃时NOx转化率 > 40%');

assert(state150.osc.fill > 0 && state150.osc.fill < 1, 'OSC填充率在有效范围内');
assertBetween(state400.water.inhibitionFactor, 0.7, 1.0, '400℃下水汽抑制因子在合理范围');
assert(typeof state400.massTransfer.coEff === 'number', '传质效率有数值');

cat.reset();
for (let i = 0; i < 400; i += 0.05) {
  const afr = 14.7 + Math.sin(i * 2 * Math.PI * 0.3) * 2.0;
  cat.step({ afr, temperature: 500, flowRate: 100, rpm: 2000, load: 50 }, 0.05);
}
assertGte(cat.oxygenStorage.degradation, 0.05, '持续波动后OSC有明显老化');

cat.reset();
for (let t = 0; t < 60; t += 0.05) {
  const T = 150 + t * 4;
  cat.step({ afr: 14.7, temperature: T, flowRate: 100, rpm: 2000, load: 50 }, 0.05);
}
assert(cat.lightoffMemory.lightoffDetected, '升温过程中统一框架触发起燃检测');

const saved = cat.serializeState();
assert(typeof saved.elapsedTime === 'number', '序列化包含 elapsedTime');
assert(typeof saved.osc.level === 'number', '序列化包含 OSC 状态');
assert(typeof saved.lightoff.detected === 'boolean', '序列化包含起燃状态');

cat.reset();
cat.restoreState(saved);
assert(cat.elapsedTime === saved.elapsedTime, '状态恢复成功 - elapsedTime');
assert(cat.oxygenStorage.level === saved.osc.level, '状态恢复成功 - OSC level');

/* =====================================================================
 *  Test Suite 7: 水汽吸附影响的集成验证
 *  ===================================================================== */

console.log('\n📋 Suite 7: 水汽吸附影响的集成验证');

const catDry = new CatalyticConverter({ water: { humidity: 0.01 } });
const catWet = new CatalyticConverter({ water: { humidity: 0.15 } });

const dryResult = catDry.step({ afr: 14.7, temperature: 250, flowRate: 100, rpm: 2000, load: 50 }, 0.05);
const wetResult = catWet.step({ afr: 14.7, temperature: 250, flowRate: 100, rpm: 2000, load: 50 }, 0.05);

assertGte(dryResult.conversion.co, wetResult.conversion.co * 1.05,
  '干燥环境下CO转化率 ≥ 潮湿环境下 × 1.05');
assertGte(dryResult.water.inhibitionFactor, wetResult.water.inhibitionFactor,
  '干燥环境下抑制因子 ≥ 潮湿环境下');

/* =====================================================================
 *  Test Suite 8: 后端 API 集成测试（起燃时间 + 曲线）
 *  ===================================================================== */

console.log('\n📋 Suite 8: 后端 API 集成测试');

function httpRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try { resolve({ statusCode: res.statusCode, body: JSON.parse(data) }); }
        catch { resolve({ statusCode: res.statusCode, body: data }); }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function testBackend() {
  const baseOpts = { hostname: 'localhost', port: 3000, path: '/api/snapshots', method: 'POST', headers: { 'Content-Type': 'application/json' } };

  const snapBody = JSON.stringify({
    air_fuel_ratio: 14.7, temperature: 500, flow_rate: 120,
    co_in: 0.3, hc_in: 300, nox_in: 1500, o2_in: 0.6,
    co_out: 0.015, hc_out: 20, nox_out: 120, o2_out: 0.35,
    co_conversion: 95, hc_conversion: 93.3, nox_conversion: 92,
    o2_storage: 45, o2_storage_capacity: 570,
    lightoff_time: 18.7, lightoff_temp: 278, is_lightoff: true,
    osc_degradation: 5, humidity: 3, water_coverage: 12, water_inhibition: 0.92,
    curves: {
      co: [0.5, 1.2, 5.0, 25, 60, 88, 95],
      hc: [0.2, 0.8, 3.5, 18, 48, 80, 93],
      nox: [0.1, 0.5, 2.0, 12, 35, 68, 92],
      temp: [150, 200, 250, 280, 320, 400, 500],
      time: [0, 5, 10, 15, 20, 30, 40],
    }
  });

  try {
    const postRes = await httpRequest(baseOpts, snapBody);
    assert(postRes.statusCode === 200, `POST /api/snapshots 返回 200 (实际 ${postRes.statusCode})`);
    const id = postRes.body.id;
    assert(typeof id === 'number' && id > 0, 'POST 返回有效ID');

    const getRes = await httpRequest({ ...baseOpts, method: 'GET', path: `/api/snapshots/${id}` });
    assert(getRes.statusCode === 200, `GET /api/snapshots/${id} 返回 200`);

    const b = getRes.body;
    assert(typeof b.lightoff_time === 'number', '返回 lightoff_time');
    assert(typeof b.lightoff_temp === 'number', '返回 lightoff_temp');
    assert(Array.isArray(b.conv_co_curve), '返回 conv_co_curve 数组');
    assert(Array.isArray(b.temp_curve), '返回 temp_curve 数组');
    assert(b.conv_co_curve.length === b.temp_curve.length, '转化率曲线与温度曲线长度一致');
    assert(Math.abs(b.lightoff_time - 18.7) < 0.01, 'lightoff_time 数值正确');

  } catch (e) {
    assert(false, `API 调用失败: ${e.message}`);
  }
}

/* =====================================================================
 *  主函数
 *  ===================================================================== */

async function main() {
  await testBackend();

  console.log('\n══════════════════════════════════════════════════════');
  console.log(`  测试结果: ${testResults.passed} 通过, ${testResults.failed} 失败`);
  console.log('══════════════════════════════════════════════════════');

  if (testResults.failures.length > 0) {
    console.log('\n📌 失败用例明细:');
    testResults.failures.forEach((f, i) => {
      console.log(`\n  ${i+1}. ${f.message}`);
      if (Object.keys(f.details).length) {
        console.log(`     ${JSON.stringify(f.details, null, 2).replace(/\n/g, '\n     ')}`);
      }
    });
    process.exit(1);
  } else {
    console.log('\n🎉 所有框架测试通过！');
    process.exit(0);
  }
}

main().catch((e) => {
  console.error('测试运行异常:', e);
  process.exit(2);
});
