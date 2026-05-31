const express = require('express');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB_FILE = path.join(__dirname, 'data.sqlite');
const PORT = process.env.PORT || 3000;

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let db;

async function initDB() {
  const SQL = await initSqlJs();
  let data = null;
  if (fs.existsSync(DB_FILE)) {
    data = fs.readFileSync(DB_FILE);
  }
  db = new SQL.Database(data);

  db.run(`
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      air_fuel_ratio REAL NOT NULL,
      temperature REAL NOT NULL,
      flow_rate REAL NOT NULL,
      co_in REAL NOT NULL,
      hc_in REAL NOT NULL,
      nox_in REAL NOT NULL,
      o2_in REAL NOT NULL,
      co_out REAL NOT NULL,
      hc_out REAL NOT NULL,
      nox_out REAL NOT NULL,
      o2_out REAL NOT NULL,
      co_conversion REAL NOT NULL,
      hc_conversion REAL NOT NULL,
      nox_conversion REAL NOT NULL,
      o2_storage REAL NOT NULL,
      o2_storage_capacity REAL NOT NULL DEFAULT 0,
      lightoff_time REAL NOT NULL,
      lightoff_temp REAL NOT NULL DEFAULT 0,
      is_lightoff INTEGER NOT NULL,
      osc_degradation REAL NOT NULL DEFAULT 0,
      conv_co_curve TEXT,
      conv_hc_curve TEXT,
      conv_nox_curve TEXT,
      temp_curve TEXT,
      time_curve TEXT
    );
  `);

  const cols = db.exec("PRAGMA table_info(snapshots)");
  const existing = (cols[0]?.values || []).map(r => r[1]);
  const needed = [
    ['o2_storage_capacity', 'REAL NOT NULL DEFAULT 0'],
    ['lightoff_temp', 'REAL NOT NULL DEFAULT 0'],
    ['osc_degradation', 'REAL NOT NULL DEFAULT 0'],
    ['conv_co_curve', 'TEXT'],
    ['conv_hc_curve', 'TEXT'],
    ['conv_nox_curve', 'TEXT'],
    ['temp_curve', 'TEXT'],
    ['time_curve', 'TEXT']
  ];
  for (const [name, def] of needed) {
    if (!existing.includes(name)) {
      db.run(`ALTER TABLE snapshots ADD COLUMN ${name} ${def}`);
    }
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS parameters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      updated_at INTEGER NOT NULL,
      air_fuel_ratio REAL NOT NULL,
      temperature REAL NOT NULL,
      flow_rate REAL NOT NULL,
      rpm REAL NOT NULL,
      load REAL NOT NULL
    );
  `);

  const row = db.exec('SELECT COUNT(*) AS c FROM parameters');
  if (!row.length || row[0].values[0][0] === 0) {
    db.run(
      'INSERT INTO parameters (id, updated_at, air_fuel_ratio, temperature, flow_rate, rpm, load) VALUES (1, ?, ?, ?, ?, ?, ?)',
      [Date.now(), 14.7, 400, 100, 2000, 50]
    );
  }

  saveDB();
}

function saveDB() {
  const data = db.export();
  fs.writeFileSync(DB_FILE, Buffer.from(data));
}

function rowsToObjects(result) {
  if (!result || !result.length) return [];
  const { columns, values } = result[0];
  return values.map((row) => {
    const obj = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
}

app.get('/api/parameters', (req, res) => {
  const result = db.exec('SELECT * FROM parameters WHERE id = 1');
  res.json(rowsToObjects(result)[0] || null);
});

app.put('/api/parameters', (req, res) => {
  const { air_fuel_ratio, temperature, flow_rate, rpm, load } = req.body || {};
  const now = Date.now();
  db.run(
    `UPDATE parameters SET
      updated_at = ?,
      air_fuel_ratio = COALESCE(?, air_fuel_ratio),
      temperature = COALESCE(?, temperature),
      flow_rate = COALESCE(?, flow_rate),
      rpm = COALESCE(?, rpm),
      load = COALESCE(?, load)
     WHERE id = 1`,
    [now, air_fuel_ratio, temperature, flow_rate, rpm, load]
  );
  saveDB();
  const result = db.exec('SELECT * FROM parameters WHERE id = 1');
  res.json(rowsToObjects(result)[0]);
});

function encodeCurve(arr) {
  if (!arr || !arr.length) return null;
  return arr.map(v => (typeof v === 'number' ? v.toFixed(3) : v)).join(',');
}

app.post('/api/snapshots', (req, res) => {
  const b = req.body || {};
  const now = Date.now();
  const curves = b.curves || {};
  db.run(
    `INSERT INTO snapshots (
      timestamp, air_fuel_ratio, temperature, flow_rate,
      co_in, hc_in, nox_in, o2_in,
      co_out, hc_out, nox_out, o2_out,
      co_conversion, hc_conversion, nox_conversion,
      o2_storage, o2_storage_capacity,
      lightoff_time, lightoff_temp, is_lightoff, osc_degradation,
      conv_co_curve, conv_hc_curve, conv_nox_curve,
      temp_curve, time_curve
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      now,
      b.air_fuel_ratio ?? 14.7,
      b.temperature ?? 400,
      b.flow_rate ?? 100,
      b.co_in ?? 0,
      b.hc_in ?? 0,
      b.nox_in ?? 0,
      b.o2_in ?? 0,
      b.co_out ?? 0,
      b.hc_out ?? 0,
      b.nox_out ?? 0,
      b.o2_out ?? 0,
      b.co_conversion ?? 0,
      b.hc_conversion ?? 0,
      b.nox_conversion ?? 0,
      b.o2_storage ?? 0,
      b.o2_storage_capacity ?? 0,
      b.lightoff_time ?? 0,
      b.lightoff_temp ?? 0,
      b.is_lightoff ? 1 : 0,
      b.osc_degradation ?? 0,
      encodeCurve(curves.co),
      encodeCurve(curves.hc),
      encodeCurve(curves.nox),
      encodeCurve(curves.temp),
      encodeCurve(curves.time),
    ]
  );
  const idRow = db.exec('SELECT last_insert_rowid() AS id');
  const id = idRow[0]?.values[0]?.[0] ?? 0;
  saveDB();
  res.json({ id, timestamp: now });
});

app.get('/api/snapshots', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 100, 1000);
  const result = db.exec(
    `SELECT id, timestamp, air_fuel_ratio, temperature, flow_rate,
            co_conversion, hc_conversion, nox_conversion,
            o2_storage, o2_storage_capacity,
            lightoff_time, lightoff_temp, is_lightoff, osc_degradation
     FROM snapshots ORDER BY timestamp DESC LIMIT ${limit}`
  );
  res.json(rowsToObjects(result));
});

app.get('/api/snapshots/:id', (req, res) => {
  const result = db.exec(
    `SELECT * FROM snapshots WHERE id = ${parseInt(req.params.id, 10)}`
  );
  const rows = rowsToObjects(result);
  if (!rows.length) return res.status(404).json({ error: 'not found' });
  const snap = rows[0];
  for (const k of ['conv_co_curve', 'conv_hc_curve', 'conv_nox_curve', 'temp_curve', 'time_curve']) {
    if (typeof snap[k] === 'string') {
      snap[k] = snap[k].split(',').map(parseFloat);
    }
  }
  res.json(snap);
});

app.delete('/api/snapshots/:id', (req, res) => {
  db.run(`DELETE FROM snapshots WHERE id = ${parseInt(req.params.id, 10)}`);
  saveDB();
  res.json({ ok: true });
});

app.delete('/api/snapshots', (req, res) => {
  db.run('DELETE FROM snapshots');
  saveDB();
  res.json({ ok: true });
});

app.get('/api/health', (req, res) => res.json({ ok: true }));

/* =====================================================================
 *  催化器老化预测模型
 *  ===================================================================== */

const AGING_MODEL = {
  MAX_DEGRADATION: 1.0,
  WARNING_THRESHOLD: 0.6,
  DANGER_THRESHOLD: 0.85,
  AVG_DAILY_OPERATION_HOURS: 2.5,
  DEGRADATION_RATE_PER_HOUR: 0.0008,
  TEMP_ACCELERATION_FACTOR: 0.00002,
  AFR_FLUCTUATION_FACTOR: 0.00003,
};

function predictAgingForecast(currentDegradation, avgTemperature = 400, afrFluctuation = 0.5) {
  const tempAccel = 1 + Math.max(0, avgTemperature - 400) * AGING_MODEL.TEMP_ACCELERATION_FACTOR;
  const afrAccel = 1 + afrFluctuation * AGING_MODEL.AFR_FLUCTUATION_FACTOR;
  const effectiveRate = AGING_MODEL.DEGRADATION_RATE_PER_HOUR * tempAccel * afrAccel;

  const remainingDegradation = AGING_MODEL.MAX_DEGRADATION - currentDegradation;
  const remainingHours = remainingDegradation / effectiveRate;
  const remainingDays = remainingHours / AGING_MODEL.AVG_DAILY_OPERATION_HOURS;

  let status = 'healthy';
  let alertMessage = '催化器状态良好';
  if (currentDegradation >= AGING_MODEL.DANGER_THRESHOLD) {
    status = 'danger';
    alertMessage = '⚠️ 催化器已严重老化，建议立即更换！';
  } else if (currentDegradation >= AGING_MODEL.WARNING_THRESHOLD) {
    status = 'warning';
    alertMessage = '⚡ 催化器老化加速，建议在30天内安排更换';
  } else if (currentDegradation >= 0.4) {
    status = 'caution';
    alertMessage = '🔍 催化器中度老化，建议定期检查';
  }

  return {
    currentDegradation: currentDegradation * 100,
    remainingLifeHours: Math.max(0, remainingHours),
    remainingLifeDays: Math.max(0, remainingDays),
    predictedReplaceDate: remainingDays > 0
      ? new Date(Date.now() + remainingDays * 24 * 3600 * 1000).toISOString().split('T')[0]
      : '立即更换',
    status,
    alertMessage,
    thresholds: {
      warning: AGING_MODEL.WARNING_THRESHOLD * 100,
      danger: AGING_MODEL.DANGER_THRESHOLD * 100,
    },
    degradationTrend: {
      current: currentDegradation * 100,
      in30Days: Math.min(100, (currentDegradation + effectiveRate * AGING_MODEL.AVG_DAILY_OPERATION_HOURS * 30) * 100),
      in90Days: Math.min(100, (currentDegradation + effectiveRate * AGING_MODEL.AVG_DAILY_OPERATION_HOURS * 90) * 100),
      in180Days: Math.min(100, (currentDegradation + effectiveRate * AGING_MODEL.AVG_DAILY_OPERATION_HOURS * 180) * 100),
    },
  };
}

app.get('/api/aging/prediction', (req, res) => {
  const currentDegradation = parseFloat(req.query.degradation) || 0;
  const avgTemperature = parseFloat(req.query.avgTemp) || 400;
  const afrFluctuation = parseFloat(req.query.afrFluct) || 0.5;

  const prediction = predictAgingForecast(
    Math.min(1, Math.max(0, currentDegradation / 100)),
    avgTemperature,
    afrFluctuation
  );

  res.json(prediction);
});

app.get('/api/aging/history', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
  const result = db.exec(
    `SELECT timestamp, osc_degradation, temperature, air_fuel_ratio,
            co_conversion, hc_conversion, nox_conversion
     FROM snapshots
     WHERE osc_degradation IS NOT NULL
     ORDER BY timestamp ASC
     LIMIT ${limit}`
  );
  res.json(rowsToObjects(result));
});

app.post('/api/aging/analyze', (req, res) => {
  const snapshots = db.exec(
    `SELECT osc_degradation, temperature, air_fuel_ratio, co_conversion, timestamp
     FROM snapshots
     WHERE osc_degradation IS NOT NULL
     ORDER BY timestamp DESC
     LIMIT 50`
  );

  const data = rowsToObjects(snapshots);
  if (data.length < 2) {
    return res.json({
      hasEnoughData: false,
      message: '需要更多快照数据进行准确分析',
    });
  }

  const avgTemp = data.reduce((s, d) => s + d.temperature, 0) / data.length;
  const avgAfrStd = data.reduce((s, d) => s + Math.abs(d.air_fuel_ratio - 14.7), 0) / data.length;
  const latestDegradation = data[0].osc_degradation;
  const oldestDegradation = data[data.length - 1].osc_degradation;
  const degradationRate = (latestDegradation - oldestDegradation) /
    ((data[0].timestamp - data[data.length - 1].timestamp) / (1000 * 3600));

  const prediction = predictAgingForecast(latestDegradation, avgTemp, avgAfrStd);

  res.json({
    hasEnoughData: true,
    sampleSize: data.length,
    averageTemperature: avgTemp,
    afrDeviation: avgAfrStd,
    degradationRatePerHour: degradationRate * 100,
    prediction,
    recommendations: [
      avgTemp > 500 ? '⚠️ 长期高温运行加速老化，建议检查排气系统' : '✅ 运行温度正常',
      avgAfrStd > 1.0 ? '⚠️ 空燃比波动较大，建议检查氧传感器' : '✅ 空燃比控制稳定',
      latestDegradation > 0.6 ? '🔧 建议预约催化器更换服务' : '✅ 继续保持正常维护',
    ],
  });
});

initDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Catalytic converter simulator running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('DB init failed:', err);
    process.exit(1);
  });
