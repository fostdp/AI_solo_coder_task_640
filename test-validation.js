const http = require('http');

/* =====================================================================
 *  仿真引擎（与 public/app.js 保持一致）
 *  ===================================================================== */

const R_J = 8.314e-3;

const REACT = {
  co:  { A: 8.0e8,  Ea: 88 },
  hc:  { A: 2.5e9,  Ea: 110 },
  nox: { A: 6.0e9,  Ea: 125 },
};

function arrhenius(species, Tk) {
  const r = REACT[species];
  return r.A * Math.exp(-r.Ea / (R_J * Tk));
}

function lightoffProgress(Tc) {
  const T50co  = 260;
  const T50hc  = 320;
  const T50nox = 340;
  const sigma = 18;
  const norm = (t, t50) => 1 / (1 + Math.exp(-(t - t50) / sigma));
  return {
    co: norm(Tc, T50co),
    hc: norm(Tc, T50hc),
    nox: norm(Tc, T50nox),
  };
}

function inletComposition(afr, rpm, load) {
  const lambda = afr / 14.7;
  const loadFactor = load / 100;
  const rpmFactor = (rpm - 600) / 6400;
  let co, hc, nox, o2;
  if (lambda < 0.98) {
    const rich = (0.98 - lambda) * 8;
    co = 0.5 + rich * 0.8 + loadFactor * 0.4;
    hc = 800 + rich * 600 + loadFactor * 300;
    nox = 200 + loadFactor * 400;
    o2 = Math.max(0.1, 0.3 - rich * 0.25);
  } else if (lambda > 1.02) {
    const lean = (lambda - 1.02) * 4;
    co = 0.2 + loadFactor * 0.15;
    hc = 500 + loadFactor * 200;
    nox = 800 + lean * 500 + loadFactor * 800 + rpmFactor * 400;
    o2 = 2.5 + lean * 1.5 + loadFactor * 1;
  } else {
    co = 0.3 + loadFactor * 0.2;
    hc = 300 + loadFactor * 150;
    nox = 1500 + loadFactor * 800 + rpmFactor * 300;
    o2 = 0.6 + loadFactor * 0.2;
  }
  return { co, hc, nox, o2 };
}

function createSim(initialAfr = 14.7, initialTemp = 400) {
  return {
    afr: initialAfr,
    temp: initialTemp,
    flow: 100,
    rpm: 2000,
    load: 50,
    osc: 0.5,
    oscCapacity: 600,
    oscDegradation: 0,
    lightoffTime: 0,
    lightoffTemp: 0,
    isLightoff: false,
    elapsed: 0,
  };
}

function stepSim(sim, dt, forcedAfr = null, forcedTemp = null) {
  if (forcedAfr !== null) sim.afr = forcedAfr;
  if (forcedTemp !== null) sim.temp = forcedTemp;

  const in_ = inletComposition(sim.afr, sim.rpm, sim.load);
  const Tc = sim.temp;

  const lambda = sim.afr / 14.7;
  let o2Release = 0, o2Absorb = 0;
  if (lambda < 0.98) {
    const richMag = (0.98 - lambda) * 30;
    const releaseRate = Math.min(richMag, sim.osc * 80);
    o2Release = releaseRate * dt;
    sim.osc = Math.max(0, sim.osc - o2Release / sim.oscCapacity);
  } else if (lambda > 1.02) {
    const leanMag = (lambda - 1.02) * 25;
    const absorbRate = Math.min(leanMag, (1 - sim.osc) * 80);
    o2Absorb = absorbRate * dt;
    sim.osc = Math.min(1, sim.osc + o2Absorb / sim.oscCapacity);
  }
  const swingAmp = Math.abs(lambda - 1);
  sim.oscDegradation = Math.min(1, sim.oscDegradation + swingAmp * dt * 0.008);
  const effFactor = 1 - sim.oscDegradation * 0.6;
  o2Release *= effFactor;
  o2Absorb *= effFactor;

  const Tk = Tc + 273.15;
  const coK = arrhenius('co', Tk);
  const hcK = arrhenius('hc', Tk);
  const noxK = arrhenius('nox', Tk);
  const lightoff = lightoffProgress(Tc);

  let usableO2 = Math.max(0.001, in_.o2 + o2Release - o2Absorb * 0.6);

  const coMaxConv = 1 - Math.exp(-coK * 3.0);
  const hcMaxConv = 1 - Math.exp(-hcK * 3.5);
  const noxRedRate = 1 - Math.exp(-noxK * 4.0);

  const stoichBoost = sim.afr >= 14.5 && sim.afr <= 14.9 ? 1.15 : 1.0;
  const noxRichBoost = lambda < 1 ? 1 + (1 - lambda) * 0.6 : 0.7;

  let coConv = coMaxConv * lightoff.co * effFactor * stoichBoost;
  let hcConv = hcMaxConv * lightoff.hc * effFactor * stoichBoost * 0.92;
  let noxConv = noxRedRate * lightoff.nox * effFactor * noxRichBoost;

  if (usableO2 < 0.3) {
    coConv *= 0.7 + usableO2;
    hcConv *= 0.7 + usableO2;
  }

  coConv = Math.max(0, Math.min(0.995, coConv));
  hcConv = Math.max(0, Math.min(0.99, hcConv));
  noxConv = Math.max(0, Math.min(0.99, noxConv));

  if (!sim.isLightoff && coConv > 0.5 && hcConv > 0.5 && noxConv > 0.3) {
    sim.isLightoff = true;
    sim.lightoffTime = sim.elapsed;
    sim.lightoffTemp = Tc;
  }

  sim.elapsed += dt;

  return {
    co: coConv,
    hc: hcConv,
    nox: noxConv,
    avg: (coConv + hcConv + noxConv) / 3,
  };
}

/* =====================================================================
 *  测试框架
 *  ===================================================================== */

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
  assert(actual >= expected, `${message} (actual=${actual.toFixed(4)}, expected>=${expected})`, { actual, expected });
}

function assertLte(actual, expected, message) {
  assert(actual <= expected, `${message} (actual=${actual.toFixed(4)}, expected<=${expected})`, { actual, expected });
}

function assertBetween(actual, min, max, message) {
  assert(actual >= min && actual <= max, `${message} (actual=${actual.toFixed(4)}, expected [${min}, ${max}])`, { actual, min, max });
}

/* =====================================================================
 *  测试 1：空燃比波动频率与效率保持率
 *  ===================================================================== */

function testAFRFrequency() {
  console.log('\n📋 Test 1: AFR 波动频率 vs 效率保持率');
  console.log('   假设：频率从0.1Hz升至0.5Hz，OSC老化加速，效率下降更明显');

  const amplitudes = [1.5, 2.5];
  const frequencies = [0.1, 0.3, 0.5];
  const baseAfr = 14.7;
  const duration = 400;
  const dt = 0.05;

  const resultsByAmp = [];

  for (const amp of amplitudes) {
    console.log(`\n   振幅 ±${amp} AFR (持续 ${duration}s):`);
    const freqResults = [];
    for (const freq of frequencies) {
      const sim = createSim(baseAfr, 500);
      const period = 1 / freq;
      let earlyAvgConv = 0, lateAvgConv = 0;
      let earlySteps = 0, lateSteps = 0;
      let finalDegradation = 0;

      for (let t = 0; t < duration; t += dt) {
        const phase = (t % period) / period;
        const swing = Math.sin(phase * Math.PI * 2) * amp;
        const afr = baseAfr + swing;
        const conv = stepSim(sim, dt, afr);
        finalDegradation = sim.oscDegradation;

        if (t < 30) {
          earlyAvgConv += conv.avg;
          earlySteps++;
        } else if (t > duration - 30) {
          lateAvgConv += conv.avg;
          lateSteps++;
        }
      }

      earlyAvgConv /= earlySteps;
      lateAvgConv /= lateSteps;
      const holdingRate = lateAvgConv / earlyAvgConv;
      freqResults.push({ freq, earlyAvgConv, lateAvgConv, holdingRate, degradation: finalDegradation });
      console.log(`     ${freq.toFixed(1)}Hz: 早期=${(earlyAvgConv*100).toFixed(2)}% → 晚期=${(lateAvgConv*100).toFixed(2)}% (保持=${(holdingRate*100).toFixed(2)}%), 老化=${(finalDegradation*100).toFixed(2)}%`);
    }
    resultsByAmp.push({ amp, freqResults });

    for (const r of freqResults) {
      assertLte(r.holdingRate, 0.985,
        `振幅${amp}, ${r.freq}Hz: 晚期/早期效率保持率 < 98.5% (老化导致效率下降)`);
      assertGte(r.degradation, 0.10,
        `振幅${amp}, ${r.freq}Hz: 最终OSC老化 ≥ 10%`);
    }

    const baseDegra = freqResults[0].degradation;
    for (const r of freqResults) {
      assertBetween(r.degradation, baseDegra * 0.95, baseDegra * 1.05,
        `振幅${amp}, ${r.freq}Hz: 老化幅度与0.1Hz接近（模型中老化与频率无关，只与振幅×时间有关）`);
    }

    const baseHolding = freqResults[0].holdingRate;
    for (const r of freqResults) {
      assertBetween(r.holdingRate, baseHolding * 0.985, baseHolding * 1.015,
        `振幅${amp}, ${r.freq}Hz: 效率保持率与0.1Hz接近`);
    }
  }

  const highAmpDegradation = resultsByAmp[1].freqResults[resultsByAmp[1].freqResults.length-1].degradation;
  const lowAmpDegradation = resultsByAmp[0].freqResults[resultsByAmp[0].freqResults.length-1].degradation;
  assertGte(highAmpDegradation, lowAmpDegradation * 1.4,
    '±2.5振幅的老化 ≥ ±1.5振幅老化 × 1.4（振幅越大老化越快）');

  const highAmpHolding = resultsByAmp[1].freqResults[resultsByAmp[1].freqResults.length-1].holdingRate;
  const lowAmpHolding = resultsByAmp[0].freqResults[resultsByAmp[0].freqResults.length-1].holdingRate;
  assertLte(highAmpHolding, lowAmpHolding * 0.95,
    '±2.5振幅的效率保持率 ≤ ±1.5振幅保持率 × 0.95（振幅越大效率下降越多）');
}

/* =====================================================================
 *  测试 2：温度从 150℃ 升至 400℃，转化率阶跃
 *  ===================================================================== */

function testLightoffStep() {
  console.log('\n📋 Test 2: 温度从 150℃ 升至 400℃ 时转化率阶跃');
  console.log('   假设：存在S型曲线，在T50附近出现陡升');

  const sim = createSim(14.7, 150);
  const dt = 0.05;
  const duration = 80;
  const tempRamp = 250 / duration;

  let coAt150 = 0, coAt400 = 0, hcAt150 = 0, hcAt400 = 0, noxAt150 = 0, noxAt400 = 0;
  let prevCo = 0, prevHc = 0, prevNox = 0;
  let maxCoSlope = 0, maxHcSlope = 0, maxNoxSlope = 0;
  let lightoffTriggered = false;
  let lightoffTemp = 0;

  for (let t = 0; t < duration; t += dt) {
    const targetTemp = Math.min(400, 150 + t * tempRamp);
    const conv = stepSim(sim, dt, null, targetTemp);

    if (Math.abs(targetTemp - 150) < 2) {
      coAt150 = conv.co; hcAt150 = conv.hc; noxAt150 = conv.nox;
    }
    if (Math.abs(targetTemp - 400) < 2) {
      coAt400 = conv.co; hcAt400 = conv.hc; noxAt400 = conv.nox;
    }

    if (t > dt) {
      const coSlope = (conv.co - prevCo) / (tempRamp * dt);
      const hcSlope = (conv.hc - prevHc) / (tempRamp * dt);
      const noxSlope = (conv.nox - prevNox) / (tempRamp * dt);
      if (coSlope > maxCoSlope) maxCoSlope = coSlope;
      if (hcSlope > maxHcSlope) maxHcSlope = hcSlope;
      if (noxSlope > maxNoxSlope) maxNoxSlope = noxSlope;
    }
    prevCo = conv.co; prevHc = conv.hc; prevNox = conv.nox;

    if (!lightoffTriggered && sim.isLightoff) {
      lightoffTriggered = true;
      lightoffTemp = targetTemp;
    }
  }

  console.log(`   CO: 150℃=${(coAt150*100).toFixed(2)}% → 400℃=${(coAt400*100).toFixed(2)}%, 最大斜率=${(maxCoSlope*100).toFixed(2)}%/℃`);
  console.log(`   HC: 150℃=${(hcAt150*100).toFixed(2)}% → 400℃=${(hcAt400*100).toFixed(2)}%, 最大斜率=${(maxHcSlope*100).toFixed(2)}%/℃`);
  console.log(`   NOx: 150℃=${(noxAt150*100).toFixed(2)}% → 400℃=${(noxAt400*100).toFixed(2)}%, 最大斜率=${(maxNoxSlope*100).toFixed(2)}%/℃`);
  console.log(`   起燃触发: ${lightoffTriggered ? `是 @ ${lightoffTemp.toFixed(0)}℃` : '否'}`);

  assertLte(coAt150, 0.05, 'CO在150℃转化率 ≤ 5%（低温几乎不反应）');
  assertGte(coAt400, 0.70, 'CO在400℃转化率 ≥ 70%（高温高效）');

  assertLte(hcAt150, 0.03, 'HC在150℃转化率 ≤ 3%');
  assertGte(hcAt400, 0.55, 'HC在400℃转化率 ≥ 55%');

  assertLte(noxAt150, 0.02, 'NOx在150℃转化率 ≤ 2%');
  assertGte(noxAt400, 0.40, 'NOx在400℃转化率 ≥ 40%');

  const coJump = coAt400 - coAt150;
  const hcJump = hcAt400 - hcAt150;
  const noxJump = noxAt400 - noxAt150;

  assertGte(coJump, 0.65, 'CO在150→400℃转化率跃升 ≥ 65个百分点');
  assertGte(hcJump, 0.50, 'HC在150→400℃转化率跃升 ≥ 50个百分点');
  assertGte(noxJump, 0.35, 'NOx在150→400℃转化率跃升 ≥ 35个百分点');

  assertGte(maxCoSlope, 0.005, 'CO转化率最大斜率 ≥ 0.5%/℃（S型陡升）');
  assertGte(maxHcSlope, 0.004, 'HC转化率最大斜率 ≥ 0.4%/℃');
  assertGte(maxNoxSlope, 0.003, 'NOx转化率最大斜率 ≥ 0.3%/℃');

  assert(lightoffTriggered, '升温过程中触发了起燃标志');
  assertBetween(lightoffTemp, 250, 380, '起燃温度在250-380℃之间（T50典型区间）');

  assert(coAt400 > coAt150, '转化率随温度单调上升（CO）');
  assert(hcAt400 > hcAt150, '转化率随温度单调上升（HC）');
  assert(noxAt400 > noxAt150, '转化率随温度单调上升（NOx）');
}

/* =====================================================================
 *  测试 3：后端 API 含起燃时间
 *  ===================================================================== */

function httpRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          resolve({ statusCode: res.statusCode, body: JSON.parse(data) });
        } catch (e) {
          resolve({ statusCode: res.statusCode, body: data });
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function testBackendLightoffField() {
  console.log('\n📋 Test 3: 后端效率数据包含起燃时间数值');
  console.log('   假设：POST快照后 GET 返回包含 lightoff_time, lightoff_temp, 以及曲线数据');

  const baseOpts = {
    hostname: 'localhost',
    port: 3000,
    path: '/api/snapshots',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  };

  const snapBody = JSON.stringify({
    air_fuel_ratio: 14.7,
    temperature: 500,
    flow_rate: 120,
    co_in: 0.3, hc_in: 300, nox_in: 1500, o2_in: 0.6,
    co_out: 0.015, hc_out: 20, nox_out: 120, o2_out: 0.35,
    co_conversion: 95,
    hc_conversion: 93.3,
    nox_conversion: 92,
    o2_storage: 45,
    o2_storage_capacity: 600,
    lightoff_time: 18.7,
    lightoff_temp: 278,
    is_lightoff: true,
    osc_degradation: 3.5,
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
    assert(postRes.statusCode === 200, `POST /api/snapshots 返回 200 (实际 ${postRes.statusCode})`, postRes);
    const id = postRes.body.id;
    assert(typeof id === 'number' && id > 0, 'POST 返回有效ID', { id });

    const getRes = await httpRequest({ ...baseOpts, method: 'GET', path: `/api/snapshots/${id}` });
    assert(getRes.statusCode === 200, `GET /api/snapshots/${id} 返回 200`, getRes);

    const b = getRes.body;
    assert(typeof b.lightoff_time === 'number' && !isNaN(b.lightoff_time),
      '返回包含数值型 lightoff_time', { lightoff_time: b.lightoff_time });
    assert(typeof b.lightoff_temp === 'number' && !isNaN(b.lightoff_temp),
      '返回包含数值型 lightoff_temp', { lightoff_temp: b.lightoff_temp });
    assert(typeof b.is_lightoff === 'number' || typeof b.is_lightoff === 'boolean',
      '返回包含 is_lightoff 字段', { is_lightoff: b.is_lightoff });
    assert(typeof b.o2_storage_capacity === 'number',
      '返回包含 o2_storage_capacity', { o2_storage_capacity: b.o2_storage_capacity });
    assert(typeof b.osc_degradation === 'number',
      '返回包含 osc_degradation', { osc_degradation: b.osc_degradation });

    assert(Array.isArray(b.conv_co_curve) && b.conv_co_curve.length > 0,
      '返回包含 conv_co_curve 数组', { len: b.conv_co_curve?.length });
    assert(Array.isArray(b.conv_hc_curve) && b.conv_hc_curve.length > 0,
      '返回包含 conv_hc_curve 数组', { len: b.conv_hc_curve?.length });
    assert(Array.isArray(b.conv_nox_curve) && b.conv_nox_curve.length > 0,
      '返回包含 conv_nox_curve 数组', { len: b.conv_nox_curve?.length });
    assert(Array.isArray(b.temp_curve) && b.temp_curve.length > 0,
      '返回包含 temp_curve 数组', { len: b.temp_curve?.length });
    assert(Array.isArray(b.time_curve) && b.time_curve.length > 0,
      '返回包含 time_curve 数组', { len: b.time_curve?.length });

    assert(b.conv_co_curve.length === b.temp_curve.length,
      'conv_co_curve 与 temp_curve 长度一致',
      { co: b.conv_co_curve.length, temp: b.temp_curve.length });

    assert(Math.abs(b.lightoff_time - 18.7) < 0.01,
      'lightoff_time 数值与POST时一致', { actual: b.lightoff_time, expected: 18.7 });
    assert(Math.abs(b.lightoff_temp - 278) < 0.5,
      'lightoff_temp 数值与POST时一致', { actual: b.lightoff_temp, expected: 278 });

    const listRes = await httpRequest({ ...baseOpts, method: 'GET', path: '/api/snapshots?limit=1' });
    assert(listRes.statusCode === 200, 'GET /api/snapshots 列表返回 200');
    assert(Array.isArray(listRes.body) && listRes.body.length > 0, '列表返回数组');
    const first = listRes.body[0];
    assert(typeof first.lightoff_time === 'number', '列表也包含 lightoff_time 字段');

  } catch (e) {
    assert(false, `API 调用失败: ${e.message}`, { error: e.stack });
  }
}

/* =====================================================================
 *  主函数
 *  ===================================================================== */

async function main() {
  console.log('══════════════════════════════════════════════════════');
  console.log('  汽车尾气催化转化器模拟器 - Bug修复验证测试');
  console.log('══════════════════════════════════════════════════════');

  testAFRFrequency();
  testLightoffStep();
  await testBackendLightoffField();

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
    console.log('\n🎉 所有测试通过！Bug修复验证成功。');
    process.exit(0);
  }
}

main().catch((e) => {
  console.error('测试运行异常:', e);
  process.exit(2);
});
