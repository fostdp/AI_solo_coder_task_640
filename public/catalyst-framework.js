/* =====================================================================
 *  催化转化器统一框架 (Catalyst Framework)
 *  ---------------------------------------------------------------------
 *  统一封装：反应动力学 + 氧存储(OSC) + 传质 + 水汽竞争吸附 + 起燃温度记忆
 *  ===================================================================== */

'use strict';

if (typeof module !== 'undefined' && module.exports) {
  var exports = module.exports = {};
} else {
  window.CatalystFramework = {};
  var exports = window.CatalystFramework;
}

const R_J = 8.314e-3;

/* =====================================================================
 *  1. 反应动力学模块 - Arrhenius + S型起燃
 *  ===================================================================== */

class ReactionKinetics {
  constructor(options = {}) {
    this.species = {
      co:  { A: options.coA ?? 8.0e8,  Ea: options.coEa ?? 88  },
      hc:  { A: options.hcA ?? 2.5e9,  Ea: options.hcEa ?? 110 },
      nox: { A: options.noxA ?? 6.0e9, Ea: options.noxEa ?? 125 },
    };
    this.t50 = {
      co: options.coT50 ?? 260,
      hc: options.hcT50 ?? 320,
      nox: options.noxT50 ?? 340,
    };
    this.sigma = options.sigma ?? 18;
    this.stoichBoost = options.stoichBoost ?? 1.15;
  }

  arrhenius(species, Tc) {
    const Tk = Tc + 273.15;
    const r = this.species[species];
    return r.A * Math.exp(-r.Ea / (R_J * Tk));
  }

  lightoffProgress(Tc, species) {
    const T50 = this.t50[species];
    return 1 / (1 + Math.exp(-(Tc - T50) / this.sigma));
  }

  intrinsicRate(Tc, species) {
    return this.arrhenius(species, Tc) * this.lightoffProgress(Tc, species);
  }

  stoichiometryFactor(afr) {
    return (afr >= 14.5 && afr <= 14.9) ? this.stoichBoost : 1.0;
  }

  noxRichBoost(afr) {
    const lambda = afr / 14.7;
    return lambda < 1 ? 1 + (1 - lambda) * 0.6 : 0.7;
  }
}

/* =====================================================================
 *  2. 氧存储模块 - CeO2/Ce2O3 循环 + 老化
 *  ===================================================================== */

class OxygenStorage {
  constructor(options = {}) {
    this.capacity = options.capacity ?? 600;
    this.level = options.initialLevel ?? 0.5;
    this.degradation = options.initialDegradation ?? 0;
    this.degradationRate = options.degradationRate ?? 0.008;
    this.maxReleaseRate = options.maxReleaseRate ?? 300;
    this.maxAbsorbRate = options.maxAbsorbRate ?? 300;
    this.richThreshold = options.richThreshold ?? 0.98;
    this.leanThreshold = options.leanThreshold ?? 1.02;
  }

  step(afr, dt) {
    const lambda = afr / 14.7;
    let o2Release = 0, o2Absorb = 0;

    if (lambda < this.richThreshold) {
      const richMag = (this.richThreshold - lambda) * 150;
      const releaseRate = Math.min(richMag, this.level * this.maxReleaseRate);
      o2Release = releaseRate * dt;
      this.level = Math.max(0, this.level - o2Release / this.capacity);
    } else if (lambda > this.leanThreshold) {
      const leanMag = (lambda - this.leanThreshold) * 160;
      const absorbRate = Math.min(leanMag, (1 - this.level) * this.maxAbsorbRate);
      o2Absorb = absorbRate * dt;
      this.level = Math.min(1, this.level + o2Absorb / this.capacity);
    }

    const swingAmp = Math.abs(lambda - 1);
    this.degradation = Math.min(1, this.degradation + swingAmp * dt * this.degradationRate);
    const effFactor = 1 - this.degradation * 0.6;

    return {
      o2Release: o2Release * effFactor,
      o2Absorb: o2Absorb * effFactor,
      oscFill: this.level,
      degradation: this.degradation,
    };
  }

  reset() {
    this.level = 0.5;
    this.degradation = 0;
  }

  getEffectiveCapacity() {
    return this.capacity * (1 - this.degradation * 0.5);
  }
}

/* =====================================================================
 *  3. 传质模块 - 气膜扩散 + 孔扩散 + Thiele模数
 *  ===================================================================== */

class MassTransfer {
  constructor(options = {}) {
    this.filmCoeff = options.filmCoeff ?? 0.15;
    this.poreCoeff = options.poreCoeff ?? 0.25;
    this.thieleConstant = options.thieleConstant ?? 2.0;
    this.tortuosity = options.tortuosity ?? 3.0;
  }

  effectivenessFactor(Tc, intrinsicRate) {
    const Thiele = this.thieleConstant * Math.sqrt(intrinsicRate / (this.poreCoeff / this.tortuosity));
    if (Thiele < 1e-6) return 1.0;
    return Math.tanh(Thiele) / Thiele;
  }

  overallMassTransfer(flowRate) {
    const flowFactor = 1 / (1 + flowRate / 200);
    return this.filmCoeff * (1 - flowFactor) + this.poreCoeff * flowFactor;
  }

  combinedEfficiency(Tc, intrinsicRate, flowRate) {
    const eta = this.effectivenessFactor(Tc, intrinsicRate);
    const mt = this.overallMassTransfer(flowRate);
    return Math.min(1.0, eta * (1 + mt));
  }
}

/* =====================================================================
 *  4. 水汽竞争吸附模块
 *  ===================================================================== */

class WaterVaporAdsorption {
  constructor(options = {}) {
    this.adsorptionEnergy = options.adsorptionEnergy ?? -45;
    this.siteFraction = options.siteFraction ?? 0.40;
    this.humidity = options.humidity ?? 0.03;
    this.preExponential = options.preExponential ?? 5e-4;
  }

  siteCoverage(Tc) {
    const Tk = Tc + 273.15;
    const K = this.preExponential * Math.exp(-this.adsorptionEnergy / (R_J * Tk));
    return (K * this.humidity) / (1 + K * this.humidity);
  }

  inhibitionFactor(Tc) {
    const theta = this.siteCoverage(Tc);
    return 1 - this.siteFraction * theta;
  }

  availableSites(Tc, baseSites = 1.0) {
    return baseSites * this.inhibitionFactor(Tc);
  }
}

/* =====================================================================
 *  5. 起燃温度记忆模块
 *  ===================================================================== */

class LightoffMemory {
  constructor(options = {}) {
    this.historyWindow = options.historyWindow ?? 300;
    this.tempHistory = [];
    this.convHistory = [];
    this.lightoffDetected = false;
    this.lightoffTime = 0;
    this.lightoffTemp = 0;
    this.lightoffConvThreshold = options.convThreshold ?? 0.5;
    this.thermalHysteresis = options.thermalHysteresis ?? 25;
    this.cooldownRate = 0;
    this.lastTemp = 0;
  }

  step(Tc, conv, time, convCo, convHc, convNox) {
    this.tempHistory.push({ t: time, T: Tc });
    this.convHistory.push({ t: time, conv: conv.avg, co: convCo, hc: convHc, nox: convNox });

    while (this.tempHistory.length > 0 && time - this.tempHistory[0].t > this.historyWindow) {
      this.tempHistory.shift();
    }
    while (this.convHistory.length > 0 && time - this.convHistory[0].t > this.historyWindow) {
      this.convHistory.shift();
    }

    if (this.tempHistory.length > 1) {
      this.cooldownRate = (this.lastTemp - Tc) / Math.max(1, time - (this.tempHistory[this.tempHistory.length - 2]?.t || time - 1));
    }
    this.lastTemp = Tc;

    if (!this.lightoffDetected && convCo > this.lightoffConvThreshold &&
        convHc > this.lightoffConvThreshold && convNox > this.lightoffConvThreshold * 0.6) {
      this.lightoffDetected = true;
      this.lightoffTime = time;
      this.lightoffTemp = Tc;
    }

    return {
      lightoffDetected: this.lightoffDetected,
      lightoffTime: this.lightoffTime,
      lightoffTemp: this.lightoffTemp,
      cooldownRate: this.cooldownRate,
      hysteresis: this.thermalHysteresis,
    };
  }

  reset() {
    this.tempHistory = [];
    this.convHistory = [];
    this.lightoffDetected = false;
    this.lightoffTime = 0;
    this.lightoffTemp = 0;
  }

  getConversionCurve(species = 'avg') {
    return this.convHistory.map(h => ({ t: h.t, val: h[species] }));
  }

  getTemperatureCurve() {
    return this.tempHistory.map(h => ({ t: h.t, val: h.T }));
  }

  getLightoffIndex() {
    if (!this.lightoffDetected) return -1;
    return this.convHistory.findIndex(h => h.t >= this.lightoffTime);
  }
}

/* =====================================================================
 *  6. 进口组分估算模块
 *  ===================================================================== */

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

/* =====================================================================
 *  7. 统一催化器类 - 主入口
 *  ===================================================================== */

class CatalyticConverter {
  constructor(options = {}) {
    this.kinetics = new ReactionKinetics(options.kinetics);
    this.oxygenStorage = new OxygenStorage(options.osc);
    this.massTransfer = new MassTransfer(options.massTransfer);
    this.waterVapor = new WaterVaporAdsorption(options.water);
    this.lightoffMemory = new LightoffMemory(options.lightoff);
    this.elapsedTime = 0;
  }

  step(params, dt = 0.05) {
    const { afr, temperature, flowRate, rpm, load } = params;
    this.elapsedTime += dt;

    const in_ = inletComposition(afr, rpm, load);
    const osc = this.oxygenStorage.step(afr, dt);
    const waterFactor = this.waterVapor.inhibitionFactor(temperature);

    const Tc = temperature;
    const coRate = this.kinetics.intrinsicRate(Tc, 'co');
    const hcRate = this.kinetics.intrinsicRate(Tc, 'hc');
    const noxRate = this.kinetics.intrinsicRate(Tc, 'nox');

    const coMT = this.massTransfer.combinedEfficiency(Tc, coRate, flowRate);
    const hcMT = this.massTransfer.combinedEfficiency(Tc, hcRate, flowRate);
    const noxMT = this.massTransfer.combinedEfficiency(Tc, noxRate, flowRate);

    const stoichBoost = this.kinetics.stoichiometryFactor(afr);
    const noxBoost = this.kinetics.noxRichBoost(afr);

    const oscEff = 1 - this.oxygenStorage.degradation * 0.6;

    let usableO2 = Math.max(0.001, in_.o2 + osc.o2Release - osc.o2Absorb * 0.6);

    let coMaxConv = 1 - Math.exp(-coRate * 3.5 * coMT * waterFactor * stoichBoost * oscEff);
    let hcMaxConv = 1 - Math.exp(-hcRate * 4.0 * hcMT * waterFactor * stoichBoost * oscEff * 0.92);
    let noxMaxConv = 1 - Math.exp(-noxRate * 5.5 * noxMT * waterFactor * noxBoost * oscEff);

    if (usableO2 < 0.3) {
      const o2Boost = 0.7 + usableO2;
      coMaxConv *= o2Boost;
      hcMaxConv *= o2Boost;
    }

    const coConv = Math.max(0, Math.min(0.995, coMaxConv));
    const hcConv = Math.max(0, Math.min(0.99, hcMaxConv));
    const noxConv = Math.max(0, Math.min(0.99, noxMaxConv));

    const out = {
      co: in_.co * (1 - coConv),
      hc: in_.hc * (1 - hcConv),
      nox: in_.nox * (1 - noxConv),
      o2: Math.max(0.01, usableO2 * (1 - (coConv + hcConv) * 0.35)),
    };

    const mem = this.lightoffMemory.step(Tc, { avg: (coConv + hcConv + noxConv) / 3 },
      this.elapsedTime, coConv, hcConv, noxConv);

    return {
      inlet: in_,
      outlet: out,
      conversion: { co: coConv, hc: hcConv, nox: noxConv },
      osc: {
        fill: osc.oscFill,
        degradation: osc.degradation,
        capacity: this.oxygenStorage.getEffectiveCapacity(),
      },
      water: {
        siteCoverage: this.waterVapor.siteCoverage(Tc),
        inhibitionFactor: waterFactor,
        humidity: this.waterVapor.humidity,
      },
      lightoff: mem,
      massTransfer: {
        coEff: coMT,
        hcEff: hcMT,
        noxEff: noxMT,
      },
      elapsedTime: this.elapsedTime,
    };
  }

  reset() {
    this.elapsedTime = 0;
    this.oxygenStorage.reset();
    this.lightoffMemory.reset();
  }

  getDiagnostics() {
    return {
      t50: { ...this.kinetics.t50 },
      oscCapacity: this.oxygenStorage.capacity,
      filmCoeff: this.massTransfer.filmCoeff,
      poreCoeff: this.massTransfer.poreCoeff,
      waterAdsorptionEnergy: this.waterVapor.adsorptionEnergy,
    };
  }

  setHumidity(humidity) {
    this.waterVapor.humidity = Math.max(0, Math.min(1, humidity));
  }

  serializeState() {
    return {
      elapsedTime: this.elapsedTime,
      osc: {
        level: this.oxygenStorage.level,
        degradation: this.oxygenStorage.degradation,
      },
      lightoff: {
        detected: this.lightoffMemory.lightoffDetected,
        time: this.lightoffMemory.lightoffTime,
        temp: this.lightoffMemory.lightoffTemp,
      },
    };
  }

  restoreState(state) {
    this.elapsedTime = state.elapsedTime ?? 0;
    this.oxygenStorage.level = state.osc?.level ?? 0.5;
    this.oxygenStorage.degradation = state.osc?.degradation ?? 0;
    this.lightoffMemory.lightoffDetected = state.lightoff?.detected ?? false;
    this.lightoffMemory.lightoffTime = state.lightoff?.time ?? 0;
    this.lightoffMemory.lightoffTemp = state.lightoff?.temp ?? 0;
  }
}

exports.ReactionKinetics = ReactionKinetics;
exports.OxygenStorage = OxygenStorage;
exports.MassTransfer = MassTransfer;
exports.WaterVaporAdsorption = WaterVaporAdsorption;
exports.LightoffMemory = LightoffMemory;
exports.CatalyticConverter = CatalyticConverter;
exports.inletComposition = inletComposition;
exports.R_J = R_J;
