// Tests of the water hammer (docs/water-hammer.md): the cases of section 12 of its specification, with the values its
// specification team calculated with a program of its own. Usage: node tests/surge.test.cjs
const { loadCore } = require('./load-core');

const PumpIt = loadCore('en');
const { model: M, surge: SG } = PumpIt;
const q = M.q;

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log('  ok   ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ' + detail : '')); }
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const kPa = (x) => x / 1e3;
const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : String(x));

// ---------- the models of the cases (§12): ρ = 998.2 kg/m³, Pv = 2.34 kPa(a), Patm = 101.325 kPa, g0, horizontal pipes,
// given wave speeds and a given Δt (no variance), a fixed friction factor, no losses at the ends, absolute pressures
function base() {
  const m = M.newModel();
  m.system.fluid = { kind: 'user', name: 'test liquid', rho: q(998.2, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.34, 'kPa(a)') };
  m.system.patm = q(101.325, 'kPa(a)');
  m.solution.surge = Object.assign(SG.inputs.newControl(), { on: true });
  return m;
}
const J = (m, type, id, props) => { const j = Object.assign(M.newJunction(type, id, 0, 0), props); m.junctions.push(j); return j; };
function pipe(m, id, up, down, L, D, f, a) {
  const p = M.newPipe(id, up, down);
  p.length = q(L, 'm');
  p.geometry.d = q(D, 'm');
  p.material = { kind: 'user' };
  p.friction = f ? { model: 'explicitF', f } : { model: 'frictionless' };
  p.surge = { wave: 'given', a: q(a, 'm/s') };
  m.pipes.push(p);
  return p;
}
const control = (m, dt, dur, more = {}) => Object.assign(m.solution.surge, { dtMode: 'given', dt: q(dt, 's'), duration: q(dur, 's') }, more);
const area = (D) => Math.PI * D * D / 4;
// an instantaneous closure: an imposed flow whose relative step table is 100 % at 0 s and 0 % from 0.001 s
const closure = () => ({ use: true, what: 'Q', basis: 'relative', start: 'time', when: [], tables: [{ t: [0, 0.001], v: [100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' });

function simulate(m, sid = 'base', opts) {
  const eff = M.effective(m, sid);
  const v = M.validate(eff);
  if (!v.ok) throw new Error('Incomplete model: ' + JSON.stringify([...v.undef]) + ' ' + JSON.stringify(v.items.filter((i) => !i.ok)));
  const r = SG.run(eff, opts);
  if (!r.ok) throw new Error('Failed: ' + r.errors.join('; '));
  return r;
}
const idx = (r, t) => { const i = [...r.times].findIndex((x) => Math.abs(x - t) < 1e-9); if (i < 0) throw new Error('time not recorded: ' + t); return i; };
// the stagnation pressure of a station of a pipe at a time (the station among the recorded ones)
function Pat(r, pid, station, t) {
  const p = r.pipes[pid], s = p.stations.indexOf(station);
  if (s < 0) throw new Error('station not recorded: ' + station);
  return p.series.P[s][idx(r, t)];
}
const seriesOf = (r, pid, station, field) => { const p = r.pipes[pid]; return p.series[field][p.stations.indexOf(station)]; };

// ---------- T1: wave speed
console.log('\nT1  Wave speed');
{
  const W = SG.wavespeed;
  const K = 2.19e9, rho = 998.2, D = 0.3, e = 0.01, E = 207e9, nu = 0.3, G = 10e9;
  const exp = {
    thinUp: [0.85, 1314.46], thinAnchored: [0.91, 1304.72], thinJoints: [1, 1290.49], thickUp: [0.90925, 1304.84],
    thickAnchored: [0.96731, 1295.61], thickJoints: [1.05441, 1282.12], tunnelUnlined: [NaN, 1341.56], tunnelLined: [NaN, 1393.65], buried: [NaN, 1435.19],
  };
  check('√(K/ρ) of the fluid alone', near(Math.sqrt(K / rho), 1481.20, 0.01), Math.sqrt(K / rho).toFixed(2));
  for (const [s, [c1, a]] of Object.entries(exp)) {
    const x = W.speed({ support: s, K, rho, D, e, E, nu, G, buriedPct: 10 });
    const cc = W.c1Of(s, nu, D, e);
    check(`${s}: c1 and a`, near(x, a, 0.01) && (Number.isNaN(c1) || near(cc, c1, 5e-6)), `c1 = ${Number.isFinite(cc) ? cc.toFixed(5) : '—'}, a = ${x.toFixed(2)} m/s`);
  }
  const ah = W.speed({ support: 'thickAnchored', K, rho, D: 0.2, e: 0.0182, E: 0.9e9, nu: 0.45 });
  const at = W.speed({ support: 'thinAnchored', K, rho, D: 0.2, e: 0.0182, E: 0.9e9, nu: 0.45 });
  check('HDPE: thick wall anchored c1 0.99488, a 281.93 m/s; thin 313.48 m/s', near(W.c1Of('thickAnchored', 0.45, 0.2, 0.0182), 0.99488, 5e-6) && near(ah, 281.93, 0.01) && near(at, 313.48, 0.01), `${ah.toFixed(2)} / ${at.toFixed(2)}`);
  const c = PumpIt.fluids.waterSoundSpeed(20);
  check('water at 20 °C (Marczak): c = 1482.380 m/s, K = 2.1935 GPa with ρ = 998.2', near(c, 1482.380, 0.001) && near(998.2 * c * c / 1e9, 2.1935, 5e-5), `${c.toFixed(3)} m/s`);
  // a pipe of the model: the catalogue of its material and its wall
  const m = base();
  const p = M.newPipe(1, 1, 2);
  p.material = { kind: 'steel', nps: '10', sch: '40' };
  p.geometry.d = q(10.020, 'in');
  const wv = W.pipeSpeed(p, 2.19e9, 998.2);
  const e10 = 0.365 * 0.0254, D10 = 10.020 * 0.0254;
  const exp10 = Math.sqrt((2.19e9 / 998.2) / (1 + 0.91 * 2.19e9 * D10 / (207e9 * e10)));
  check('a catalogue pipe takes E, ν of its material and its wall', near(wv.a, exp10, 1e-9), `${wv.a.toFixed(2)} m/s`);
  void m;
}

// ---------- T2: sectioning
console.log('\nT2  Sectioning');
{
  const pipes = [{ id: 1, L: 500, a: 1250 }, { id: 2, L: 73, a: 1180 }, { id: 3, L: 312, a: 1050 }, { id: 4, L: 1440, a: 1310 }];
  const r10 = SG.sectioning.section(pipes, { mode: 'auto', limit: 0.10, ncMin: 1, ncMax: 20 });
  check('controller pipe 2, T = 0.0618644 s', r10.controller === 2 && near(r10.pipes[1].T, 0.0618644, 1e-7));
  check('10 %: N_c 1.00, Δt 0.06186441 s, n 6 1 5 18', near(r10.nc, 1, 1e-12) && near(r10.dt, 0.06186441, 1e-8) && r10.pipes.map((p) => p.n).join() === '6,1,5,18');
  check("10 %: a' 1347.03 1180.00 1008.66 1293.15 m/s", [1347.03, 1180, 1008.66, 1293.15].every((a, i) => near(r10.pipes[i].aAdj, a, 0.005)));
  check('10 %: variances +7.763 0 −3.937 −1.286 %', [7.763, 0, -3.937, -1.286].every((v, i) => near(100 * r10.pipes[i].variance, v, 0.0005)));
  const r5 = SG.sectioning.section(pipes, { mode: 'auto', limit: 0.05, ncMin: 1, ncMax: 20 });
  check('5 %: N_c 1.05, Δt 0.05891848 s, n 7 1 5 19, largest variance 5.000 % (the 1e-9 tolerance)', near(r5.nc, 1.05, 1e-12) && near(r5.dt, 0.05891848, 1e-8) && r5.pipes.map((p) => p.n).join() === '7,1,5,19' && near(100 * r5.worst, 5, 1e-6) && r5.ok);
  const r1 = SG.sectioning.section(pipes, { mode: 'auto', limit: 0.01, ncMin: 1, ncMax: 20 });
  check('1 %: N_c 4.95, Δt 0.01249786 s, n 32 5 24 88, largest variance 1.000 %', near(r1.nc, 4.95, 1e-12) && near(r1.dt, 0.01249786, 1e-8) && r1.pipes.map((p) => p.n).join() === '32,5,24,88' && near(100 * r1.worst, 1, 5e-4));
  const rn = SG.sectioning.section(pipes, { mode: 'auto', limit: 1e-6, ncMin: 1, ncMax: 2 });
  check('no N_c meets the limit: the smallest largest variance, not ok', !rn.ok && rn.nc >= 1 && rn.nc <= 2);
}

// ---------- T3 and T4: instantaneous closure, without and with friction
function t3(f) {
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
  J(m, 'flow', 2, { Q: q(area(0.5), 'm³/s'), dir: 'out', surge: closure() });
  pipe(m, 1, 1, 2, 1200, 0.5, f, 1200);
  control(m, 0.1, 10);
  return m;
}
console.log('\nT3  Instantaneous closure without friction');
{
  const r = simulate(t3(0));
  check('ρ·a·V₀ = 1197.840 kPa; steady flow 195.996 kg/s', near(r.steady.pipes[1].m, 195.996, 5e-4), r.steady.pipes[1].m.toFixed(3));
  const valve = (t) => kPa(Pat(r, 1, 10, t));
  const rng = (a, b) => { const out = []; for (let k = Math.round(a * 10); k <= Math.round(b * 10); k++) out.push(k / 10); return out; };
  check('valve 3197.840 kPa from 0.1 to 2.0 s', rng(0.1, 2.0).every((t) => near(valve(t), 3197.840, 0.001)));
  check('valve 802.160 kPa from 2.1 to 4.0 s', rng(2.1, 4.0).every((t) => near(valve(t), 802.160, 0.001)));
  check('valve 3197.840 kPa from 4.1 to 6.0 s (period 4 s)', rng(4.1, 6.0).every((t) => near(valve(t), 3197.840, 0.001)));
  // the middle (station 5) is not an output station by default: the extremes and a run with every station
  const m = t3(0);
  m.pipes[0].surge.stations = 'all';
  const ra = simulate(m);
  const mid = (t) => kPa(Pat(ra, 1, 5, t));
  check('middle: 2000.000 kPa up to 0.5 s, 3197.840 from 0.6 to 1.5 s', rng(0, 0.5).every((t) => near(mid(t), 2000, 0.001)) && rng(0.6, 1.5).every((t) => near(mid(t), 3197.840, 0.001)));
  check('middle: 2000.000 from 1.6 to 2.5 s, 802.160 from 2.6 to 3.5 s, 2000.000 from 3.6 to 4.5 s', rng(1.6, 2.5).every((t) => near(mid(t), 2000, 0.001)) && rng(2.6, 3.5).every((t) => near(mid(t), 802.160, 0.001)) && rng(3.6, 4.5).every((t) => near(mid(t), 2000, 0.001)));
  const out = seriesOf(r, 1, 0, 'mD');
  const flow = (t) => out[idx(r, t)];
  check('flow out of the reservoir: +195.996 up to 1.0 s, −195.996 from 1.1 to 3.0 s, +195.996 from 3.1 to 5.0 s', rng(0, 1).every((t) => near(flow(t), 195.996, 5e-4)) && rng(1.1, 3).every((t) => near(flow(t), -195.996, 5e-4)) && rng(3.1, 5).every((t) => near(flow(t), 195.996, 5e-4)));
  check('the test step gives the steady state back', r.artificial.ok && r.artificial.worstP < 1e-12, `largest change ${r.artificial.worstP.toExponential(2)}`);
}

console.log('\nT4  Instantaneous closure with friction');
let t4run;
{
  const r = simulate(t3(0.02));
  t4run = r;
  check('R of the pipe 0.623640 Pa/(kg/s)²', near(r.pipes[1].R, 0.623640, 5e-7), r.pipes[1].R.toFixed(6));
  const valve = (t) => kPa(Pat(r, 1, 10, t));
  check('steady state at the valve 1976.043 kPa', near(valve(0), 1976.043, 0.001), f3(valve(0)));
  const pts = { 0.1: 3176.279, 1.0: 3185.852, 1.9: 3197.818, 2.1: 844.540, 3.0: 834.973, 4.1: 3135.366, 9.9: 3118.617 };
  for (const [t, v] of Object.entries(pts)) check(`valve at ${t} s: ${v} kPa`, near(valve(+t), v, 0.001), f3(valve(+t)));
  const X = r.extremes.pipes[1];
  check('valve: maximum 3197.818 kPa (1.9 s), minimum 823.015 kPa (3.9 s)', near(kPa(X.Pmax[10]), 3197.818, 0.001) && near(X.tPmax[10], 1.9, 1e-9) && near(kPa(X.Pmin[10]), 823.015, 0.001), `${f3(kPa(X.Pmax[10]))} at ${X.tPmax[10]} s, ${f3(kPa(X.Pmin[10]))} at ${X.tPmin[10]} s`);
  const m = t3(0.02);
  m.pipes[0].surge.stations = [5];
  const r5 = simulate(m);
  check('middle at 1.0 s: 3187.049 kPa', near(kPa(Pat(r5, 1, 5, 1.0)), 3187.049, 0.001), f3(kPa(Pat(r5, 1, 5, 1.0))));
}

// ---------- T5: linear closure of an exit valve
function t5(start = 'time', when = [], close = 3, dur = 10) {
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
  J(m, 'exitvalve', 2, {
    Pout: q(101.325, 'kPa(a)'), lossModel: 'opening', char: 'linear', CvMax: 300, open: 100,
    surge: { use: true, what: 'open', basis: 'absolute', start, when, tables: [{ t: [0, close], v: [100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' },
  });
  pipe(m, 1, 1, 2, 600, 0.3, 0.018, 1200);
  control(m, 0.05, dur);
  return m;
}
console.log('\nT5  Linear closure of an exit valve');
let t5run;
{
  const r = simulate(t5());
  t5run = r;
  const s = r.steady;
  check('steady: 198.058 kg/s (2.8070 m/s), 858.429 kPa at the valve, 757.104 kPa across it', near(s.pipes[1].m, 198.058, 5e-4) && near(s.pipes[1].V, 2.8070, 5e-5) && near(kPa(s.pipes[1].P0out), 858.429, 0.001) && near(kPa(s.junctions[2].dP), 757.104, 0.001), `${s.pipes[1].m.toFixed(3)} kg/s, ${f3(kPa(s.pipes[1].P0out))} kPa`);
  const valve = (t) => kPa(Pat(r, 1, 10, t));
  const pts = { 1: 1354.241, 2: 1737.209, 2.5: 1848.228, 3: 1885.578, 4: 120.878, 5: 1872.756, 7: 1860.292 };
  for (const [t, v] of Object.entries(pts)) check(`valve at ${t} s: ${v} kPa`, near(valve(+t), v, 0.001), f3(valve(+t)));
  const X = r.extremes.pipes[1];
  check('valve: maximum 1885.578 kPa at 3.00 s, minimum 120.878 kPa at 4.00 s', near(kPa(X.Pmax[10]), 1885.578, 0.001) && near(X.tPmax[10], 3, 1e-9) && near(kPa(X.Pmin[10]), 120.878, 0.001) && near(X.tPmin[10], 4, 1e-9), `${f3(kPa(X.Pmax[10]))} at ${X.tPmax[10]}, ${f3(kPa(X.Pmin[10]))} at ${X.tPmin[10]}`);
  check('middle: maximum 1448.503 kPa at 3.00 s, minimum 554.140 kPa', near(kPa(X.Pmax[5]), 1448.503, 0.001) && near(X.tPmax[5], 3, 1e-9) && near(kPa(X.Pmin[5]), 554.140, 0.001), `${f3(kPa(X.Pmax[5]))} at ${X.tPmax[5]}, ${f3(kPa(X.Pmin[5]))}`);
}

// ---------- T6: the wave transmitted at a tee
console.log('\nT6  Wave transmitted at a tee');
{
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
  J(m, 'branch', 2, { source: q(0, 'kg/s') });
  J(m, 'flow', 3, { Q: q(0, 'm³/s'), dir: 'out' });
  J(m, 'flow', 4, { Q: q(area(0.3) * 2, 'm³/s'), dir: 'out', surge: closure() });
  pipe(m, 1, 1, 2, 1200, 0.5, 0, 1200);
  pipe(m, 2, 2, 3, 1200, 0.4, 0, 1200);
  pipe(m, 3, 2, 4, 600, 0.3, 0, 1200);
  control(m, 0.1, 3);
  const r = simulate(m);
  check('steady flow in C 141.117 kg/s, B at rest', near(r.steady.pipes[3].m, 141.117, 5e-4) && Math.abs(r.steady.pipes[2].m) < 1e-9);
  const J2 = r.junctions[2].series.P, at = (t) => kPa(J2[idx(r, t)]);
  const rng = (a, b) => { const out = []; for (let k = Math.round(a * 10); k <= Math.round(b * 10); k++) out.push(k / 10); return out; };
  check('J: 2000.000 kPa up to 0.5 s', rng(0, 0.5).every((t) => near(at(t), 2000, 0.001)));
  check('J: 2862.445 kPa from 0.6 to 1.5 s (the transmitted wave)', rng(0.6, 1.5).every((t) => near(at(t), 2862.445, 0.001)), f3(at(1.0)));
  check('J: 2310.480 kPa at 1.6 s', near(at(1.6), 2310.480, 0.001), f3(at(1.6)));
  const end = (t) => kPa(Pat(r, 3, 5, t));
  check('closed end of C: 4395.680 kPa from 0.1 to 1.0 s, 1329.210 kPa at 1.4 s', rng(0.1, 1.0).every((t) => near(end(t), 4395.680, 0.001)) && near(end(1.4), 1329.210, 0.001), `${f3(end(0.5))}, ${f3(end(1.4))}`);
}

// ---------- T7: column separation (vapour cavities)
function t7(psi) {
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(300, 'kPa(a)') });
  J(m, 'flow', 2, { Q: q(area(0.1), 'm³/s'), dir: 'out', surge: closure() });
  pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
  control(m, 0.01, 1.2, { cavitation: 'dvcm', psi, cavBasis: 'stagnation' });
  return m;
}
console.log('\nT7  Column separation, vapour cavities');
{
  for (const [psi, exp] of [[0.5, { on: 0.21, off: 0.86, V: 1198.07, peak: 1671.460, tPeak: 1.05 }], [1, { on: 0.21, off: 0.85, V: 1201.09, peak: 1671.364, tPeak: 1.04 }]]) {
    const r = simulate(t7(psi));
    if (psi === 0.5) check('steady at the valve 290.018 kPa', near(kPa(r.steady.pipes[1].P0out), 290.018, 0.001), f3(kPa(r.steady.pipes[1].P0out)));
    const V = seriesOf(r, 1, 10, 'V'), P = seriesOf(r, 1, 10, 'P');
    const times = [...r.times];
    const on = times.find((t, i) => V[i] > 0);
    let off = NaN;
    for (let i = 1; i < times.length; i++) if (V[i - 1] > 0 && !(V[i] > 0)) { off = times[i]; break; }
    const X = r.extremes.pipes[1];
    // the peak after the first collapse
    let pk = -Infinity, tp = NaN;
    for (let i = 0; i < times.length; i++) if (times[i] > off && P[i] > pk) { pk = P[i]; tp = times[i]; }
    check(`ψ = ${psi}: the cavity at the valve appears at ${exp.on} s and collapses at ${exp.off} s`, near(on, exp.on, 1e-9) && near(off, exp.off, 1e-9), `${on} s, ${off} s`);
    check(`ψ = ${psi}: largest volume ${exp.V} cm³ (0.05 %)`, near(X.Vmax[10] * 1e6, exp.V, exp.V * 5e-4), `${(X.Vmax[10] * 1e6).toFixed(2)} cm³`);
    check(`ψ = ${psi}: peak after the collapse ${exp.peak} kPa at ${exp.tPeak} s (0.05 %)`, near(kPa(pk), exp.peak, exp.peak * 5e-4) && near(tp, exp.tPeak, 1e-9), `${f3(kPa(pk))} kPa at ${tp} s`);
    check(`ψ = ${psi}: minimum at the valve 2.340 kPa`, near(kPa(X.Pmin[10]), 2.340, 0.001), f3(kPa(X.Pmin[10])));
    if (psi === 0.5) check('cavities form at inner stations too', [...X.Vmax].slice(1, 10).some((v) => v > 0));
  }
}

// ---------- T8: pump trip by its inertia, without reverse flow
function t8() {
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(150, 'kPa(a)') });
  J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
  J(m, 'pump', 2, {
    mode: 'curve', speed: 100, nPumps: 1, state: 'on',
    curve: { x: [0, 0.1, 0.2], y: [70, 60, 30], xUnit: 'm³/s', yUnit: 'm', fit: '2' },
    eff: { x: [], y: [], xUnit: 'm³/s', fit: '2' },
    power: { x: [0, 0.1, 0.2], y: [50, 75, 100], xUnit: 'm³/s', yUnit: 'kW', fit: '2' },
    inertia: q(10, 'kg·m²'), rpm: q(1750, 'rpm'),
    surge: { use: true, what: 'trip', start: 'time', when: [], at: q(0, 's') },
  });
  pipe(m, 1, 1, 2, 10, 0.3, 0.015, 1000);
  pipe(m, 2, 2, 3, 500, 0.3, 0.015, 1000);
  control(m, 0.01, 20);
  return m;
}
console.log('\nT8  Pump trip by its inertia, without reverse flow');
let t8run;
{
  const r = simulate(t8());
  t8run = r;
  const pr = r.steady.pumps[2];
  check('steady: 164.550 kg/s (164.847 L/s), H 42.826 m', near(r.steady.pipes[2].m, 164.550, 5e-4) && near(pr.Q * 1e3, 164.847, 5e-4) && near(pr.dH, 42.826, 5e-4), `${r.steady.pipes[2].m.toFixed(3)} kg/s, ${pr.dH.toFixed(3)} m`);
  const sj = r.junctions[2].series;
  check('torque at the start 497.719 N·m', near(sj.T[0], 497.719, 5e-4), sj.T[0].toFixed(3));
  const rows = { 0.5: [87.862, 156.033, 441.544], 1: [78.046, 149.760, 348.206], 2: [63.688, 118.048, 294.064], 3: [54.175, 84.571, 284.357], 5: [43.462, 20.777, 278.969] };
  for (const [t, [s, Q, Pd]] of Object.entries(rows)) {
    const i = idx(r, +t);
    const pd = kPa(Pat(r, 2, 0, +t));
    check(`at ${t} s: speed ${s} %, flow ${Q} L/s, discharge ${Pd} kPa`, near(sj.s[i], s, s * 1e-5 + 5e-4) && near(sj.m[i] / 998.2 * 1e3, Q, 5e-4) && near(pd, Pd, 0.001), `${sj.s[i].toFixed(3)} %, ${(sj.m[i] / 998.2 * 1e3).toFixed(3)} L/s, ${f3(pd)} kPa`);
  }
  const times = [...r.times];
  const stop = times.find((t, i) => sj.m[i] === 0 && t > 0);
  check('the pump stops pumping at 5.63 s', near(stop, 5.63, 1e-9), `${stop} s`);
  const X = r.extremes.pipes[2], Xs = r.extremes.pipes[1];
  check('discharge: minimum 273.052 kPa at 5.62 s, maximum 724.811 kPa at 6.62 s', near(kPa(X.Pmin[0]), 273.052, 0.001) && near(X.tPmin[0], 5.62, 1e-9) && near(kPa(X.Pmax[0]), 724.811, 0.001) && near(X.tPmax[0], 6.62, 1e-9), `${f3(kPa(X.Pmin[0]))} at ${X.tPmin[0]}, ${f3(kPa(X.Pmax[0]))} at ${X.tPmax[0]}`);
  check('suction end: maximum 155.914 kPa', near(kPa(Xs.Pmax[1]), 155.914, 0.001), f3(kPa(Xs.Pmax[1])));
  check('the trip is in the log', r.log.some((e) => e.key === 'surge.log.pumpTrip' && e.t === 0));
}

// ---------- T9: surge tank, mass oscillation (phase G2)
const jSeries = (r, jid, f) => r.junctions[jid].series[f];
const jAt = (r, jid, f, t) => jSeries(r, jid, f)[idx(r, t)];
function t9() {
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(50, 'm'), surfP: q(101.325, 'kPa(a)') });
  J(m, 'surgeTank', 2, { level: 'steady', shape: 'constant', area: q(50, 'm²'), bottom: q(0, 'm'), height: q(null, 'm') });
  J(m, 'flow', 3, { Q: q(area(3) * 2, 'm³/s'), dir: 'out', surge: closure() });
  pipe(m, 1, 1, 2, 3000, 3, 0.015, 1000);
  pipe(m, 2, 2, 3, 200, 2, 0.015, 1000);
  // the values of the case come without the cavitation model (decision W-48): with vapour cavities the column of the
  // penstock separates after the closure, and its collapses go above the first peak
  control(m, 0.1, 600, { cavitation: 'none' });
  return m;
}
console.log('\nT9  Surge tank, mass oscillation');
{
  const r = simulate(t9());
  check('steady flow in the tunnel 14 111.7 kg/s (2 m/s)', near(r.steady.pipes[1].m, 14111.7, 0.05), r.steady.pipes[1].m.toFixed(1));
  const lv = (t) => jAt(r, 2, 'level', t);
  check('steady level of the tank 46.941 m (a loss of 3.059 m in the tunnel)', near(lv(0), 46.941, 0.001), lv(0).toFixed(4));
  const X = r.extremes.junctions[2].level;
  check('level: maximum 61.219 m at 81.4 s', near(X.max, 61.219, 0.001) && near(X.tmax, 81.4, 1e-9), `${X.max.toFixed(4)} m at ${X.tmax} s`);
  check('level: minimum 41.139 m at 228.2 s', near(X.min, 41.139, 0.001) && near(X.tmin, 228.2, 1e-9), `${X.min.toFixed(4)} m at ${X.tmin} s`);
  for (const [t, v] of [[60, 60.060], [150, 51.565], [300, 49.365], [450, 50.001]]) check(`level at ${t} s: ${v} m`, near(lv(t), v, 0.001), lv(t).toFixed(4));
  const Xe = r.extremes.pipes[2];
  check('closed end: maximum 5052.723 kPa at 0.30 s', near(kPa(Xe.Pmax[2]), 5052.723, 0.001) && near(Xe.tPmax[2], 0.3, 1e-9), `${f3(kPa(Xe.Pmax[2]))} at ${Xe.tPmax[2]} s`);
  const g = 9.80665, A = area(3), As = 50, L = 3000;
  check('rigid column without friction, for comparison: amplitude 13.153 m, period 292.3 s', near(2 * Math.sqrt(L * A / (g * As)), 13.153, 0.001) && near(2 * Math.PI * Math.sqrt(L * As / (g * A)), 292.3, 0.05));
}

// ---------- T10: air vessel
function t10() {
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
  J(m, 'airVessel', 2, { n: 1.2, gasInit: 'given', Vg0: q(2, 'm³'), shape: 'none', vol: q(null, 'm³') });
  J(m, 'exitvalve', 3, {
    Pout: q(101.325, 'kPa(a)'), lossModel: 'opening', char: 'linear', CvMax: 300, open: 100,
    surge: { use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 2], v: [100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' },
  });
  pipe(m, 1, 1, 2, 2000, 0.4, 0.02, 1000);
  pipe(m, 2, 2, 3, 200, 0.4, 0.02, 1000);
  control(m, 0.1, 60);
  return m;
}
console.log('\nT10 Air vessel');
{
  const r = simulate(t10());
  const s = r.steady;
  check('steady: 132.263 kg/s (1.0544 m/s), 444.510 kPa at the vessel, 337.636 kPa across the valve', near(s.pipes[1].m, 132.263, 5e-4) && near(s.pipes[1].V, 1.0544, 5e-5) && near(kPa(s.junctions[2].P0in), 444.510, 0.001) && near(kPa(s.junctions[3].dP), 337.636, 0.001), `${s.pipes[1].m.toFixed(3)} kg/s, ${f3(kPa(s.junctions[2].P0in))} kPa, ${f3(kPa(s.junctions[3].dP))} kPa`);
  for (const [t, P, V] of [[5, 613.163, 1.5297], [10, 849.658, 1.1656], [20, 525.790, 1.7388], [30, 338.512, 2.5097]]) {
    const p = kPa(jAt(r, 2, 'P', t)), v = jAt(r, 2, 'Vg', t);
    check(`vessel at ${t} s: ${P} kPa and ${V} m³`, near(p, P, 0.01) && near(v, V, 1e-4), `${f3(p)} kPa, ${v.toFixed(4)} m³`);
  }
  const X = r.extremes.junctions[2];
  check('vessel: maximum 868.722 kPa at 11.2 s, gas 1.1443 m³ at the least', near(kPa(X.P.max), 868.722, 0.01) && near(X.P.tmax, 11.2, 1e-9) && near(X.Vg.min, 1.1443, 1e-4), `${f3(kPa(X.P.max))} kPa at ${X.P.tmax} s, ${X.Vg.min.toFixed(4)} m³`);
  check('vessel: minimum 329.285 kPa at 33.1 s', near(kPa(X.P.min), 329.285, 0.01) && near(X.P.tmin, 33.1, 1e-9), `${f3(kPa(X.P.min))} kPa at ${X.P.tmin} s`);
  const Xv = r.extremes.pipes[2];
  check('valve: maximum 982.921 kPa at 10.80 s', near(kPa(Xv.Pmax[2]), 982.921, 0.01) && near(Xv.tPmax[2], 10.8, 1e-9), `${f3(kPa(Xv.Pmax[2]))} at ${Xv.tPmax[2]} s`);
  const low = Math.min(...Xv.Pmin);
  check('smallest pressure in pipe 2: 242.755 kPa', near(kPa(low), 242.755, 0.01), f3(kPa(low)));
}

// ---------- T11: infinite pipe
console.log('\nT11 Infinite pipe');
{
  const m = base();
  J(m, 'pressure', 1, { P: q(2000, 'kPa(a)'), ptype: 'stagnation', surgeSpecial: 'infinitePipe' });
  J(m, 'flow', 2, { Q: q(area(0.5), 'm³/s'), dir: 'out', surge: closure() });
  pipe(m, 1, 1, 2, 1200, 0.5, 0, 1200);
  control(m, 0.1, 10);
  const r = simulate(m);
  const P = seriesOf(r, 1, 10, 'P'), times = [...r.times];
  const bad = times.filter((t, i) => t > 0.05 && !near(kPa(P[i]), 3197.840, 0.001));
  check('valve at 3197.840 kPa in every step from 0.1 to 10 s', !bad.length, bad.length ? `${bad.length} steps differ, first at ${bad[0]} s: ${f3(kPa(P[times.indexOf(bad[0])]))}` : '');
  const one = base();
  J(one, 'pressure', 1, { P: q(2000, 'kPa(a)'), ptype: 'stagnation', surgeSpecial: 'infinitePipe' });
  J(one, 'flow', 2, { Q: q(area(0.5), 'm³/s'), dir: 'out' });
  pipe(one, 1, 1, 2, 120, 0.5, 0, 1200);
  control(one, 0.1, 1);
  const r1 = SG.run(M.effective(one, 'base'));
  check('an infinite pipe needs 2 sections in its pipe', !r1.ok && r1.errors.length > 0, r1.errors[0] || '');
}

// ---------- T15: relief valve
function t15(dur = 10) {
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
  J(m, 'reliefValve', 2, { mode: 'pressure', Pset: q(2500, 'kPa(a)'), Pfull: q(2750, 'kPa(a)'), Pclose: q(2500, 'kPa(a)'), lossModel: 'Cv', Cv: 2000, Pext: q(101.325, 'kPa(a)'), rate: null });
  J(m, 'flow', 3, { Q: q(area(0.5), 'm³/s'), dir: 'out', surge: closure() });
  pipe(m, 1, 1, 2, 1200, 0.5, 0, 1200);
  pipe(m, 2, 2, 3, 240, 0.5, 0, 1200);
  control(m, 0.1, dur);
  return m;
}
console.log('\nT15 Relief valve');
{
  const r = simulate(t15());
  const opened = r.log.find((e) => e.obj === 'j:2' && e.key === 'surge.log.state' && e.params.to === 'open');
  const closed = r.log.find((e) => e.obj === 'j:2' && e.key === 'surge.log.state' && e.params.to === 'closed');
  check('opens at 0.3 s and closes for the first time at 2.3 s', opened && closed && near(opened.t, 0.3, 1e-9) && near(closed.t, 2.3, 1e-9), `${opened && opened.t} s, ${closed && closed.t} s`);
  for (const [t, P, mr] of [[0.3, 2523.365, 220.721], [0.5, 2523.365, 220.721], [1.0, 2500.786, 7.389], [2.0, 2521.909, 206.906], [3.0, 2173.689, 0]]) {
    const p = kPa(jAt(r, 2, 'P', t)), m = jAt(r, 2, 'mr', t);
    check(`node at ${t} s: ${P} kPa, ${mr} kg/s relieved`, near(p, P, 0.001) && near(m, mr, 5e-4), `${f3(p)} kPa, ${m.toFixed(3)} kg/s`);
  }
  // the same largest value from 0.3 to 0.5 s: its first time depends on the rounding (as in T14)
  const X = r.extremes.junctions[2].mr;
  check('the largest relieved flow is that of 0.3 s', near(X.max, 220.721, 5e-4) && near(jAt(r, 2, 'mr', 0.3), X.max, 1e-9 * X.max), `${X.max.toFixed(3)} kg/s`);
  const Xc = r.extremes.pipes[2], Xa = r.extremes.pipes[1];
  check('closed end: maximum 3197.840 kPa at 0.1 s (the direct wave does not pass the relief)', near(kPa(Xc.Pmax[2]), 3197.840, 0.001) && near(Xc.tPmax[2], 0.1, 1e-9), `${f3(kPa(Xc.Pmax[2]))} at ${Xc.tPmax[2]}`);
  const lowC = Math.min(...Xc.Pmin), lowA = Math.min(...Xa.Pmin);
  check('smallest pressures: 1803.732 kPa in pipe C, 1804.466 kPa in pipe A', near(kPa(lowC), 1803.732, 0.001) && near(kPa(lowA), 1804.466, 0.001), `${f3(kPa(lowC))}, ${f3(kPa(lowA))}`);
}

// ---------- T16: air flow of an air valve
console.log('\nT16 Air flow of an air valve');
{
  const D = SG.devices, p0 = 101325, T0 = 293.15, CdA = 1e-3;
  check('critical pressure ratio 0.52828', near(D.RC, 0.52828, 5e-6), D.RC.toFixed(5));
  const cases = [['in, 50 kPa inside (sonic)', 50e3, 0.239174], ['in, 80 kPa inside (subsonic)', 80e3, 0.199458], ['out, 150 kPa inside (subsonic)', 150e3, -0.336621], ['out, 250 kPa inside (sonic)', 250e3, -0.590115]];
  for (const [name, p, exp] of cases) {
    const m = D.airFlow(CdA, CdA, p, p0, T0, T0);
    check(`${name}: ${Math.abs(exp)} kg/s`, near(m, exp, 5e-7), m.toFixed(6));
  }
}

// ---------- phase G2 beyond the cases of §12: what the specification asks without values of its own
console.log('\nG2  Devices, finite reservoir and friction that varies');
{
  // the surge tank of T9 with an orifice (smaller swings) and one-way (it only feeds the network)
  const swing = (props) => {
    const m = t9();
    Object.assign(m.junctions[1], props);
    m.solution.surge.duration = q(200, 's');
    const r = simulate(m);
    return { r, X: r.extremes.junctions[2].level };
  };
  const free = swing({});
  const orifice = swing({ orifice: true, CdAin: q(1, 'm²'), CdAout: q(1, 'm²') });
  check('surge tank: an orifice damps the swing of the level', orifice.X.max < free.X.max - 0.1 && orifice.X.max > 46.941, `${orifice.X.max.toFixed(3)} m against ${free.X.max.toFixed(3)} m`);
  const riser = swing({ riser: true, riserL: q(20, 'm'), riserD: q(2, 'm'), riserF: 0.015 });
  check('surge tank: a riser with its inertia gives a run of its own, its level near the free one', riser.r.ok && Math.abs(riser.X.max - free.X.max) < 1 && riser.X.max !== free.X.max, `${riser.X.max.toFixed(3)} m`);
  const one = swing({ oneWay: true });
  check('surge tank one-way: the level never rises above that of the steady state', one.X.max <= 46.941 + 1e-6, `largest ${one.X.max.toFixed(4)} m`);
  const top = swing({ height: q(55, 'm') });
  check('surge tank with a top: the level stays at the top, the excess overflows (warning and log)', near(top.X.max, 55, 1e-9) && top.r.junctions[2].totals.over > 0 && top.r.warnings.some((w) => w.key === 'surge.warn.tankFull') && top.r.log.some((e) => e.key === 'surge.log.state' && e.params.to === 'full'), `${top.r.junctions[2].totals.over.toFixed(1)} m³ overflowed`);

  // a finite reservoir: its volume follows the flows of its pipes exactly (the trapezoid rule of the run)
  const fr = t3(0.02);
  Object.assign(fr.junctions[0], { liquidElev: q(5, 'm'), surfP: q(1900, 'kPa(a)'), tank: Object.assign(PumpIt.time.tanks.newTank(fr.junctions[0]), { area: q(2, 'm²'), height: q(20, 'm') }) });
  const rf = simulate(fr);
  const lvl = jSeries(rf, 1, 'level'), nf = jSeries(rf, 1, 'net');
  let vol = 0;
  for (let i = 1; i < rf.times.length; i++) vol -= (nf[i] + nf[i - 1]) / 2 * rf.dt / 998.2;
  const dV = (lvl[lvl.length - 1] - lvl[0]) * 2;
  check('finite reservoir: the change of its volume is the flow that came in', near(dV, vol, 1e-9 * Math.max(1, Math.abs(vol))) && Math.abs(dV) > 1e-3, `${dV.toFixed(6)} m³ against ${vol.toFixed(6)} m³`);
  const n0 = rf.steady.junctions[1].net;
  check('finite reservoir: at 0 s its net flow is that of the steady state, which its first step integrates', near(nf[0], n0, 1e-12 * Math.abs(n0)) && Math.abs(n0) > 1, `${nf[0]} against ${n0} kg/s`);
  const inf = simulate(t3(0.02));
  const ni = jSeries(inf, 1, 'net');
  check('a reservoir and an imposed flow give at 0 s the net flow of the steady state', near(ni[0], inf.steady.junctions[1].net, 1e-12 * Math.abs(ni[0])) && near(jSeries(inf, 2, 'net')[0], inf.steady.junctions[2].net, 1e-12 * Math.abs(ni[0])), `${ni[0]} kg/s`);
  check('finite reservoir: its level moves, so the run differs from the infinite one', kPa(Pat(rf, 1, 10, 9.9)) !== kPa(Pat(inf, 1, 10, 9.9)));
  const fu = t3(0.02);
  Object.assign(fu.junctions[0], { liquidElev: q(0, 'm'), surfP: q(1900, 'kPa(a)'), tank: Object.assign(PumpIt.time.tanks.newTank(fu.junctions[0]), { area: q(2, 'm²'), height: q(20, 'm') }) });
  const ru = SG.run(M.effective(fu, 'base'));
  check('finite reservoir: a tank that starts with the end of its pipe uncovered stops the run, saying why', !ru.ok && ru.errors.length === 1 && ru.errors[0].includes('J1') && ru.errors[0].includes('P1') && ru.errors[0].includes('uncovered'), ru.errors[0] || '');
  const qs = SG.inputs.quantities(fr.junctions[0]);
  check('finite reservoir: only its surface pressure takes a table', qs.length === 1 && qs[0].what === 'surfP');

  // an air valve at the middle of a line whose upstream flow stops at once
  const av = (type) => {
    const m = base();
    J(m, 'flow', 1, { Q: q(area(0.3), 'm³/s'), dir: 'in', surge: closure() });
    J(m, type, 2, type === 'airValve' ? { avType: 'both', CdAin: q(50, 'cm²'), CdAout: q(5, 'cm²'), Tair: q(20, '°C') } : { source: q(0, 'kg/s') });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(150, 'kPa(a)') });
    pipe(m, 1, 1, 2, 500, 0.3, 0.02, 1000);
    pipe(m, 2, 2, 3, 500, 0.3, 0.02, 1000);
    control(m, 0.01, 25, { cavitation: 'none' });
    return simulate(m);
  };
  const ra = av('airValve'), rb = av('branch');
  const Xa = ra.extremes.junctions[2], Xb = rb.extremes.junctions[2];
  check('air valve: the pressure of the line would fall far below vacuum without it', Xb.P.min < 0, `${f3(kPa(Xb.P.min))} kPa`);
  check('air valve: it lets air in and holds the pressure above the vapour pressure', Xa.Va.max > 0 && Xa.P.min > 2340 && ra.log.some((e) => e.obj === 'j:2' && e.params.to === 'admit'), `${f3(kPa(Xa.P.min))} kPa, ${(Xa.Va.max * 1e3).toFixed(2)} L of air`);
  check('air valve: the air goes out again and the valve closes', ra.log.some((e) => e.obj === 'j:2' && e.params.to === 'expel') && ra.log.some((e) => e.obj === 'j:2' && e.params.from !== 'closed' && e.params.to === 'closed'));
  // an air valve whose steady pressure is already below its opening pressure (the atmosphere): a warning, as a relief valve
  // above its set pressure (TODO of the own review of ba5b909)
  const avLow = () => {
    const m = base();
    J(m, 'flow', 1, { Q: q(area(0.3), 'm³/s'), dir: 'in' });
    J(m, 'airValve', 2, { avType: 'both', CdAin: q(50, 'cm²'), CdAout: q(5, 'cm²'), Tair: q(20, '°C') });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(60, 'kPa(a)') });
    pipe(m, 1, 1, 2, 500, 0.3, 0.02, 1000);
    pipe(m, 2, 2, 3, 500, 0.3, 0.02, 1000);
    control(m, 0.01, 1, { cavitation: 'none' });
    return simulate(m);
  };
  const airW = (r) => (r.warnings || []).some((w) => w.obj === 'j:2' && /already below its opening pressure/.test(w.text));
  const rl = avLow();
  check('air valve: a steady pressure below its opening pressure is warned of; none above it', rl.ok && airW(rl) && !airW(ra), rl.ok ? '' : rl.errors.join('; '));

  // the friction that varies with the Reynolds number: the steady state holds, and a transient differs from the steady
  // friction once the flows change
  const vf = (friction) => {
    const m = t3(0);
    m.pipes[0].friction = { model: 'roughness', eps: q(0.05, 'mm') };
    m.solution.surge.friction = friction;
    return m;
  };
  const still = vf('variable');
  still.junctions[1].surge = null;
  const rs = simulate(still);
  const Xs = rs.extremes.pipes[1];
  let worst = 0;
  for (let i = 0; i <= 10; i++) worst = Math.max(worst, Math.abs(Xs.Pmax[i] - rs.pipes[1].steady.P[i]) / rs.pipes[1].steady.P[i], Math.abs(Xs.Pmin[i] - rs.pipes[1].steady.P[i]) / rs.pipes[1].steady.P[i]);
  check('friction that varies: the steady state holds (test step and every step)', rs.artificial.ok && worst < 1e-9, worst.toExponential(1));
  const rv = simulate(vf('variable')), rq = simulate(vf('steady'));
  const pv = kPa(Pat(rv, 1, 10, 0.1)), pq = kPa(Pat(rq, 1, 10, 0.1));
  check('friction that varies: the same first step, a different decay later', near(pv, pq, 1e-9) && Math.abs(kPa(Pat(rv, 1, 10, 9.9)) - kPa(Pat(rq, 1, 10, 9.9))) > 1e-3, `${f3(kPa(Pat(rv, 1, 10, 9.9)))} against ${f3(kPa(Pat(rq, 1, 10, 9.9)))} kPa at 9.9 s`);

  // the checklists of the devices
  const ck = (type, props, key) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(200, 'kPa(a)') });
    J(m, type, 2, props);
    pipe(m, 1, 1, 2, 100, 0.3, 0.02, 1000);
    control(m, 0.01, 1);
    const v = M.validate(M.effective(m, 'base'));
    return (v.undef.get('j:2') || []).includes(PumpIt.i18n.t('surge.checklist.' + key));
  };
  check('checklist: a surge tank needs its area', ck('surgeTank', { area: q(null, 'm²') }, 'device.area'));
  check('checklist: an air vessel needs its gas, and n from 1 to 1.4', ck('airVessel', { Vg0: q(null, 'm³') }, 'device.Vg0') && ck('airVessel', { n: 1.6 }, 'device.n'));
  check('checklist: a relief valve opens fully above its set pressure', ck('reliefValve', { Pfull: q(9, 'kgf/cm²(g)') }, 'device.Pfull'));
  check('checklist: the largest speed of a relief valve is above zero, or empty', ck('reliefValve', { rate: -5 }, 'device.rate') && ck('reliefValve', { rate: 0 }, 'device.rate') && !ck('reliefValve', { rate: null }, 'device.rate') && !ck('reliefValve', { rate: 10 }, 'device.rate'));
  check('checklist: an air valve of a fluid without a temperature needs that of its air', ck('airValve', { Tair: q(null, '°C') }, 'device.Tair'));
  const tb = { h: [0, 10], V: [0, 100], hUnit: 'm', vUnit: 'm³' };
  check('checklist: a surge tank with a table needs its top, and the table reaching it', ck('surgeTank', { shape: 'table', table: tb, height: q(null, 'm') }, 'device.height') && ck('surgeTank', { shape: 'table', table: tb, height: q(12, 'm') }, 'device.tableShort') && !ck('surgeTank', { shape: 'table', table: tb, height: q(10, 'm') }, 'device.tableShort') && !ck('surgeTank', { shape: 'constant', height: q(null, 'm') }, 'device.height'));
}

// ---------- phase G3 before its addendum: the largest speed of a control valve (W-49) and the start of a pump (W-50),
// checked against what they must do (an analytic speed, the steady state they end in), without values of the specification
console.log('\nG3  Largest speed of a control valve, start of a pump');
{
  // a pressure reducing valve that controls at every step, upstream of an imposed flow that closes in 2 s
  const prv = (rate, mode = 'ideal', more = {}) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(600, 'kPa(a)') });
    J(m, 'control', 2, Object.assign({ ctype: 'PRV', setP: q(300, 'kPa(a)'), basis: 'stagnation', kOpen: 0, char: 'linear', CvMax: 1000, surgeControl: mode, surgeRate: rate }, more));
    J(m, 'flow', 3, { Q: q(0.1, 'm³/s'), dir: 'out', surge: { use: true, what: 'Q', basis: 'relative', start: 'time', when: [], tables: [{ t: [0, 2], v: [100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' } });
    pipe(m, 1, 1, 2, 200, 0.3, 0.02, 1000);
    pipe(m, 2, 2, 3, 1000, 0.3, 0.02, 1000);
    control(m, 0.01, 10);
    return m;
  };
  const same = (a, b) => ['P1', 'P2', 'm', 'x'].every((f) => a.junctions[2].series[f].every((x, i) => Object.is(x, b.junctions[2].series[f][i])));
  const ideal = simulate(prv(null)), fast = simulate(prv(1e9)), slow = simulate(prv(5));
  check('control valve: a speed it never reaches gives the run of the ideal valve, bit for bit (its opening too)', same(ideal, fast) && JSON.stringify(ideal.log) === JSON.stringify(fast.log) && !!ideal.junctions[2].series.x);
  const x = [...slow.junctions[2].series.x];
  const r0 = slow.steady.junctions[2];
  const cv0 = PumpIt.junctionTypes.shared.equivalentCv(r0.m, r0.P0in - r0.P0out, 998.2);
  check('control valve: its opening starts from the Cv of the steady state (linear, 1000 fully open)', near(x[0], cv0 / 10, 1e-9) && near(x[0], 24.571, 5e-4), `${x[0].toFixed(4)} %`);
  let steepest = 0;
  for (let i = 1; i < x.length; i++) steepest = Math.max(steepest, Math.abs(x[i] - x[i - 1]) / slow.dt);
  check('control valve: its opening never moves faster than 5 %/s, and moves at that speed while it lags', steepest <= 5 * (1 + 1e-9) && near(steepest, 5, 1e-6), `${steepest.toFixed(6)} %/s`);
  const p2 = (r, tt) => kPa(r.junctions[2].series.P2[idx(r, tt)]);
  check('control valve: the ideal valve holds its outlet at 300 kPa while it controls; held back, the outlet goes above', near(p2(ideal, 2), 300, 1e-6) && p2(slow, 2) > 700, `${f3(p2(ideal, 2))} and ${f3(p2(slow, 2))} kPa at 2 s`);
  const sameFrozen = (a, b) => ['P1', 'P2', 'm'].every((f) => a.junctions[2].series[f].every((x, i) => Object.is(x, b.junctions[2].series[f][i])));
  check('control valve: frozen, the largest speed changes nothing', sameFrozen(simulate(prv(5, 'frozen')), simulate(prv(null, 'frozen'))));
  const ckv = (props, key) => {
    const v = M.validate(M.effective(prv(5, 'ideal', props), 'base'));
    return (v.undef.get('j:2') || []).includes(PumpIt.i18n.t('surge.checklist.' + key));
  };
  check('checklist: a largest speed above zero, which needs the characteristic of the valve', ckv({ surgeRate: -1 }, 'valve.rate') && ckv({ char: 'none' }, 'valve.char') && !ckv({}, 'valve.char') && !ckv({ surgeControl: 'frozen', surgeRate: -1 }, 'valve.rate'));

  // the start of a pump stopped and closed in the steady state, between reservoirs at 150 kPa and highP
  const wr = 1750 * 2 * Math.PI / 60, a0 = 50000 / wr; // the torque of the pump without flow at its rated speed (N·m)
  const motor = { x: [0, 50, 90, 100], y: [400, 450, 700, 0], yUnit: 'N·m' };
  const start = (mt, highP, I, dt, dur, at = 0) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(150, 'kPa(a)') });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(highP, 'kPa(a)') });
    J(m, 'pump', 2, {
      mode: 'curve', speed: 100, nPumps: 1, state: 'offClosed',
      curve: { x: [0, 0.1, 0.2], y: [70, 60, 30], xUnit: 'm³/s', yUnit: 'm', fit: '2' },
      eff: { x: [], y: [], xUnit: 'm³/s', fit: '2' },
      power: { x: [0, 0.1, 0.2], y: [50, 75, 100], xUnit: 'm³/s', yUnit: 'kW', fit: '2' },
      inertia: q(I, 'kg·m²'), rpm: q(1750, 'rpm'), motor: mt,
      surge: { use: true, what: 'start', start: 'time', when: [], at: q(at, 's') },
    });
    pipe(m, 1, 1, 2, 10, 0.3, 0.015, 1000);
    pipe(m, 2, 2, 3, 500, 0.3, 0.015, 1000);
    control(m, dt, dur);
    return m;
  };
  // against a pressure it cannot overcome the flow stays zero, and with a motor of the constant torque a0,
  // I·ω_r·ds/dt = a0·(1 − s²): s = tanh(a0·t/(I·ω_r))
  const ra = simulate(start({ x: [0, 200], y: [a0, a0], yUnit: 'N·m' }, 1500, 1, 0.001, 2));
  const sa = ra.junctions[2].series;
  let worst = 0, mMax = 0;
  for (let i = 0; i < ra.times.length; i++) { worst = Math.max(worst, Math.abs(sa.s[i] / 100 - Math.tanh(a0 * ra.times[i] / wr))); mMax = Math.max(mMax, Math.abs(sa.m[i])); }
  check('pump start against a pressure it cannot overcome: no flow, the speed of tanh(a·t/(I·ω_r)) within 10⁻⁶', mMax === 0 && worst < 1e-6, worst.toExponential(2));
  check('pump start: in the log at 0 s', ra.log.some((e) => e.key === 'surge.log.pumpStart' && e.t === 0));
  // a start that pumps: its check valve opens once its head at no flow passes the 350 kPa against it
  const rb = simulate(start(motor, 500, 10, 0.01, 40));
  const sb = rb.junctions[2].series, n = rb.times.length;
  const opens = rb.log.find((e) => e.obj === 'j:2' && e.key === 'surge.log.state');
  const io = opens ? idx(rb, opens.t) : -1, sOpen = 100 * Math.sqrt(350e3 / (998.2 * 9.80665 * 70));
  check('pump start: held by its check valve until its head overcomes the pressure against it', !!opens && opens.params.from === 'shut' && opens.params.to === 'run' && sb.s[io - 1] <= sOpen && sb.s[io] > sOpen && sb.m[io - 1] === 0 && sb.m[io] > 0, opens ? `opens at ${opens.t} s, ${sb.s[io].toFixed(3)} % against ${sOpen.toFixed(3)} %` : '');
  const sEnd = sb.s[n - 1] / 100, mc = SG.pumps.motorCurve({ motor });
  check('pump start: the speed settles where the torque of the motor meets that of the pump', near(mc.at(sEnd), sb.T[n - 1], 1e-6 * sb.T[n - 1]), `${sb.s[n - 1].toFixed(4)} %, ${sb.T[n - 1].toFixed(4)} N·m`);
  const mm = start(motor, 500, 10, 0.01, 40);
  Object.assign(mm.junctions[2], { state: 'on', speed: sEnd * 100, surge: null });
  const ss = PumpIt.solver.run(M.effective(mm, 'base'));
  check('pump start: it ends with the flow of the steady state at that speed', near(sb.m[n - 1], ss.pipes[2].m, 1e-5 * ss.pipes[2].m), `${sb.m[n - 1].toFixed(5)} against ${ss.pipes[2].m.toFixed(5)} kg/s`);
  const rc = simulate(start(motor, 500, 10, 0.01, 2, 1));
  const sc = rc.junctions[2].series;
  check('pump start at 1 s: nothing moves before it, the speed rises after it', [...rc.times].every((tt, i) => tt > 1 + 1e-9 || (sc.s[i] === 0 && sc.m[i] === 0)) && sc.s[idx(rc, 1.01)] > 0 && rc.log.some((e) => e.key === 'surge.log.pumpStart' && near(e.t, 1, 1e-9)));
  const rd = simulate(start({ x: [0, 50], y: [a0, a0], yUnit: 'N·m' }, 1500, 1, 0.01, 2));
  check('pump start: a speed past the last point of the table of the motor gives a caution', rd.warnings.some((w) => w.key === 'surge.warn.motorBeyond'));
  const ckp = (props, key) => {
    const m = start(motor, 500, 10, 0.01, 1);
    Object.assign(m.junctions[2], props);
    const v = M.validate(M.effective(m, 'base'));
    return (v.undef.get('j:2') || []).includes(PumpIt.i18n.t('surge.checklist.' + key));
  };
  check('checklist: a start needs the pump off and closed, the table of its motor from 0 % with a starting torque, and its inertia',
    ckp({ state: 'on' }, 'pump.startState') && ckp({ state: 'on' }, 'data.what') && ckp({ motor: null }, 'pump.motor') && ckp({ motor: { x: [10, 100], y: [400, 0], yUnit: 'N·m' } }, 'pump.motor')
    && ckp({ motor: { x: [0, 100], y: [0, 0], yUnit: 'N·m' } }, 'pump.motor') && ckp({ inertia: q(null, 'kg·m²') }, 'pump.inertia') && !ckp({}, 'pump.motor'));
}

// ---------- phase G3: the cases T19 to T31 of the addendum of the specification (golpe-de-ariete-g3-respostas.md), with
// the values of its team. Speeds and openings in % come with four decimals, so they are checked within half of the last
// one; the other quantities within the tolerances of the addendum
const pct4 = (a, b) => Math.abs(a - b) <= 5e-5 + 1e-9;
const dec = (a, b, d) => Math.abs(a - b) <= 0.5 * Math.pow(10, -d) + 1e-12;
const LS = (m) => m / 998.2 * 1e3;

// T19: the largest speed of a control valve (W-49)
function t19(rate) {
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
  J(m, 'control', 2, { ctype: 'PRV', setP: q(500, 'kPa(a)'), basis: 'stagnation', kOpen: 0, char: 'linear', CvMax: 600, surgeControl: 'ideal', surgeRate: rate });
  J(m, 'exitvalve', 3, {
    Pout: q(101.325, 'kPa(a)'), lossModel: 'opening', char: 'linear', CvMax: 400, open: 100,
    surge: { use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 5], v: [100, 40], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' },
  });
  pipe(m, 1, 1, 2, 500, 0.3, 0.02, 1000);
  pipe(m, 2, 2, 3, 1000, 0.3, 0.02, 1000);
  control(m, 0.1, 15);
  return m;
}
console.log('\nT19 Largest speed of a control valve');
{
  const r = simulate(t19(null));
  const r0 = r.steady.junctions[2], cv0 = PumpIt.junctionTypes.shared.equivalentCv(r0.m, r0.P0in - r0.P0out, 998.2);
  const x = (rr, tt) => rr.junctions[2].series.x[idx(rr, tt)];
  const p2 = (rr, tt) => kPa(rr.junctions[2].series.P2[idx(rr, tt)]);
  check('steady: 150.763 kg/s (2.1367 m/s), 924.045 kPa at the inlet of the valve, Cv 305.138, opening 50.8563 %', near(r.steady.pipes[1].m, 150.763, 5e-4) && near(r.steady.pipes[1].V, 2.1367, 5e-5) && near(kPa(r0.P0in), 924.045, 0.001) && near(cv0, 305.138, 5e-4) && pct4(x(r, 0), 50.8563), `${r.steady.pipes[1].m.toFixed(3)} kg/s, ${f3(kPa(r0.P0in))} kPa, Cv ${cv0.toFixed(3)}, ${x(r, 0).toFixed(4)} %`);
  const P2 = r.junctions[2].series.P2;
  check('without a limit: the valve controls at every step, P2 = 500.000 kPa', P2.every((v) => near(kPa(v), 500, 0.001)));
  const ideal = { 2: 43.3992, 3: 42.7609, 5: 29.3659, 7: 33.1168, 10: 18.9153, 15: 30.4371 };
  check('without a limit: the openings at 2, 3, 5, 7, 10 and 15 s', Object.entries(ideal).every(([tt, v]) => pct4(x(r, +tt), v)), Object.keys(ideal).map((tt) => x(r, +tt).toFixed(4)).join(' '));
  const Xr = r.extremes.junctions[2].x, Xe = r.extremes.pipes[2];
  check('without a limit: the smallest opening 18.8562 % at 8.0 s, at the exit valve at most 738.406 kPa at 5.0 s', pct4(Xr.min, 18.8562) && near(Xr.tmin, 8, 1e-9) && near(kPa(Xe.Pmax[10]), 738.406, 0.001) && near(Xe.tPmax[10], 5, 1e-9), `${Xr.min.toFixed(4)} % at ${Xr.tmin} s, ${f3(kPa(Xe.Pmax[10]))} kPa at ${Xe.tPmax[10]} s`);
  const r3 = simulate(t19(3));
  const tab3 = { 1: [50.8563, 500.000], 2: [47.8563, 538.802], 3: [44.8563, 547.866], 5: [38.8563, 666.077], 7: [32.8563, 638.197], 10: [23.8563, 515.679], 15: [23.4735, 500.000] };
  for (const [tt, [o, p]] of Object.entries(tab3)) check(`3 %/s at ${tt} s: opening ${o} %, P2 ${p} kPa`, pct4(x(r3, +tt), o) && near(p2(r3, +tt), p, 0.001), `${x(r3, +tt).toFixed(4)} %, ${f3(p2(r3, +tt))} kPa`);
  const xs3 = r3.junctions[2].series.x, ts3 = [...r3.times];
  const lagging = ts3.filter((tt, i) => i > 0 && near(Math.abs(xs3[i] - xs3[i - 1]), 0.3, 1e-9));
  check('3 %/s: the opening lags from 1.1 s to 10.3 s, 0.3 % per step, then follows the one asked for again', near(lagging[0], 1.1, 1e-9) && near(lagging[lagging.length - 1], 10.2, 1e-9) && lagging.length === 92, `${lagging[0]} to ${lagging[lagging.length - 1]} s, ${lagging.length} steps`);
  const X3 = r3.extremes.junctions[2].P2, Xe3 = r3.extremes.pipes[2];
  check('3 %/s: P2 at most 771.024 kPa at 6.0 s, at the exit valve at most 828.049 kPa at 5.0 s', near(kPa(X3.max), 771.024, 0.001) && near(X3.tmax, 6, 1e-9) && near(kPa(Xe3.Pmax[10]), 828.049, 0.001) && near(Xe3.tPmax[10], 5, 1e-9), `${f3(kPa(X3.max))} at ${X3.tmax} s, ${f3(kPa(Xe3.Pmax[10]))} at ${Xe3.tPmax[10]} s`);
  const r10 = simulate(t19(10));
  const X10 = r10.extremes.junctions[2].P2;
  check('10 %/s: at 7 s the opening is 28.7763 % and P2 468.414 kPa; P2 between 468.414 kPa (7.0 s) and 531.358 kPa (7.7 s)', pct4(x(r10, 7), 28.7763) && near(p2(r10, 7), 468.414, 0.001) && near(kPa(X10.min), 468.414, 0.001) && near(X10.tmin, 7, 1e-9) && near(kPa(X10.max), 531.358, 0.001) && near(X10.tmax, 7.7, 1e-9), `${x(r10, 7).toFixed(4)} %, ${f3(kPa(X10.min))} at ${X10.tmin} s, ${f3(kPa(X10.max))} at ${X10.tmax} s`);
}

// T20 to T23: the system of T8 with the pump off and closed (a start) or with the four-quadrant data
const TH = [0, 10, 20, 30, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 150, 160, 170, 180, 190, 200, 210, 220, 225, 230, 240, 250, 260, 270, 280, 290, 300, 310, 315, 320, 330, 340, 350, 360];
const WH = [0.6, 0.668404, 0.728558, 0.773205, 0.796962, 0.8, 0.796962, 0.773205, 0.728558, 0.668404, 0.6, 0.681457, 0.813396, 0.979904, 1.160897, 1.25, 1.334545, 1.479904, 1.57944, 1.621149, 1.6, 1.533662, 1.342649, 1.05, 0.691013, 0.5, 0.308987, -0.05, -0.342649, -0.533662, -0.6, -0.598018, -0.523905, -0.386603, -0.20267, -0.1, 0.005708, 0.213397, 0.395348, 0.529614, 0.6];
const WB = [-0.8, -0.677815, -0.479906, -0.230144, 0.041346, 0.175, 0.301818, 0.519856, 0.669161, 0.731724, 0.7, 0.661275, 0.618175, 0.575897, 0.539543, 0.525, 0.513496, 0.500897, 0.503268, 0.520321, 0.55, 0.638541, 0.671173, 0.643958, 0.560181, 0.5, 0.429944, 0.268958, 0.096639, -0.066228, -0.2, -0.320698, -0.463023, -0.609808, -0.743348, -0.8, -0.847537, -0.909808, -0.92265, -0.884514, -0.8];
const fourQ = (ref, more = {}) => Object.assign({ use: true, ref, theta: TH, wh: WH, wb: WB }, more);
function t8x(state, what, fourQuad, motor, dur) {
  const m = t8();
  Object.assign(m.junctions[2], { state, fourQuad, motor, surge: what ? { use: true, what, start: 'time', when: [], at: q(0, 's') } : null });
  m.solution.surge.duration = q(dur, 's');
  return m;
}
// the speed (%), the flow (L/s) and the discharge pressure (kPa) of the pump at the times of a table
function pumpTable(r, rows, name) {
  const sj = r.junctions[2].series;
  for (const [tt, [s, Q, Pd]] of Object.entries(rows)) {
    const i = idx(r, +tt), pd = kPa(Pat(r, 2, 0, +tt));
    check(`${name} at ${tt} s: speed ${s} %, flow ${Q} L/s, discharge ${Pd} kPa`, pct4(sj.s[i], s) && dec(LS(sj.m[i]), Q, 4) && near(pd, Pd, 0.001), `${sj.s[i].toFixed(4)} %, ${LS(sj.m[i]).toFixed(4)} L/s, ${f3(pd)} kPa`);
  }
}
const motor20 = { x: [0, 50, 80, 95, 100, 103], y: [900, 950, 1300, 1100, 550, 0], yUnit: 'N·m' };
console.log('\nT20 Start with the curve of the motor, overcoming the difference');
{
  const r = simulate(t8x('offClosed', 'start', null, motor20, 20));
  const op = r.log.find((e) => e.obj === 'j:2' && e.key === 'surge.log.state');
  check('the check valve of the pump opens (it pumps) at 1.43 s', !!op && op.params.to === 'run' && near(op.t, 1.43, 1e-9), op ? `${op.t} s` : '—');
  pumpTable(r, { 0.5: [24.7407, 0, 500], 1: [49.2477, 0, 500], 2: [99.4094, 22.6208, 819.727], 3: [101.0238, 65.9872, 802.021], 5: [100.5669, 127.1151, 681.256], 10: [100.2855, 163.5007, 575.711], 20: [100.2673, 165.7389, 568.626] }, 'T20');
  const X = r.extremes.pipes[2], Xs = r.extremes.pipes[1];
  check('discharge: at most 846.737 kPa at 2.42 s; suction end: at least 137.517 kPa', near(kPa(X.Pmax[0]), 846.737, 0.001) && near(X.tPmax[0], 2.42, 1e-9) && near(kPa(Xs.Pmin[1]), 137.517, 0.001), `${f3(kPa(X.Pmax[0]))} at ${X.tPmax[0]} s, ${f3(kPa(Xs.Pmin[1]))} kPa`);
}
console.log('\nT21 Start that does not overcome the difference');
{
  const r = simulate(t8x('offClosed', 'start', null, { x: [0, 50, 70], y: [300, 100, 0], yUnit: 'N·m' }, 20));
  const sj = r.junctions[2].series;
  check('the check valve never opens: no flow, the pressures constant over the run', sj.m.every((v) => v === 0) && !r.log.some((e) => e.key === 'surge.log.state') && r.extremes.pipes[2].Pmax[0] === r.extremes.pipes[2].Pmin[0]);
  const rows = { 1: 14.6006, 2: 25.8576, 5: 44.6983, 10: 52.9126, 20: 54.0405 };
  check('the speed at 1, 2, 5, 10 and 20 s', Object.entries(rows).every(([tt, v]) => pct4(sj.s[idx(r, +tt)], v)), Object.keys(rows).map((tt) => sj.s[idx(r, +tt)].toFixed(4)).join(' '));
  // it tends to where the torque of the motor, 350 − 500·s, meets that of the pump without flow, a·s² with a = P1(0)/ω_r
  // (272.837 N·m)
  const a0 = 50000 / (1750 * 2 * Math.PI / 60);
  const sEq = (-500 + Math.sqrt(500 * 500 + 4 * a0 * 350)) / (2 * a0);
  check('it tends to 54.0554 %, where the torque of the motor meets that of the pump without flow (272.837·s² N·m)', near(100 * sEq, 54.0554, 5e-5) && near(sj.T[sj.T.length - 1] / Math.pow(sj.s[sj.s.length - 1] / 100, 2), 272.837, 5e-4), `${(100 * sEq).toFixed(4)} %`);
}
console.log('\nT22 Trip in four quadrants');
{
  const r = simulate(t8x('on', 'trip', fourQ('steady'), null, 30));
  const fq = r.junctions[2].info.fourQuad;
  check('Q_R 164.847 L/s, H_R 42.8255 m, T_R 497.719 N·m, N_R 1750 rpm, c_H = c_B = 1', dec(fq.QR * 1e3, 164.847, 3) && dec(fq.HR, 42.8255, 4) && dec(fq.TR, 497.719, 3) && near(fq.NR * 60 / (2 * Math.PI), 1750, 1e-9) && near(fq.cH, 1, 1e-12) && near(fq.cB, 1, 1e-12), `${(fq.QR * 1e3).toFixed(3)} L/s, ${fq.HR.toFixed(4)} m, ${fq.TR.toFixed(3)} N·m`);
  pumpTable(r, {
    0.5: [87.9624, 156.2161, 444.165], 1: [78.3699, 150.1420, 353.745], 2: [64.2896, 119.0749, 298.577], 3: [54.6799, 85.9015, 285.396], 5: [43.3921, 21.4508, 274.761], 6: [40.5119, -10.9327, 268.363],
    8: [34.3170, -71.3714, 298.448], 10: [20.5869, -117.2705, 328.553], 15: [-56.0091, -147.3294, 512.629], 20: [-81.0467, -103.7559, 499.534], 30: [-77.1276, -101.2455, 473.875],
  }, 'T22');
  const fr = r.log.find((e) => e.key === 'surge.log.pumpFlowReversed'), sr = r.log.find((e) => e.key === 'surge.log.pumpSpeedReversed');
  check('the flow reverses at 5.64 s and the speed at 11.71 s (the log)', !!fr && !!sr && near(fr.t, 5.64, 1e-9) && near(sr.t, 11.71, 1e-9), `${fr && fr.t} s, ${sr && sr.t} s`);
  const X = r.extremes.junctions[2];
  check('the smallest speed −81.2088 % at 19.40 s; the largest reverse flow −155.8577 L/s at 13.49 s', pct4(X.s.min, -81.2088) && near(X.s.tmin, 19.4, 1e-9) && dec(LS(X.m.min), -155.8577, 4) && near(X.m.tmin, 13.49, 1e-9), `${X.s.min.toFixed(4)} % at ${X.s.tmin} s, ${LS(X.m.min).toFixed(4)} L/s at ${X.m.tmin} s`);
  const Xd = r.extremes.pipes[2];
  check('discharge: at least 267.832 kPa at 6.10 s, never above the steady 567.862 kPa', near(kPa(Xd.Pmin[0]), 267.832, 0.001) && near(Xd.tPmin[0], 6.1, 1e-9) && near(kPa(Xd.Pmax[0]), 567.862, 0.001) && Xd.tPmax[0] === 0, `${f3(kPa(Xd.Pmin[0]))} at ${Xd.tPmin[0]} s, ${f3(kPa(Xd.Pmax[0]))} kPa`);
}
console.log('\nT23 Start in four quadrants');
{
  const r = simulate(t8x('offClosed', 'start', fourQ('user', { Q: q(0.165, 'm³/s'), H: q(43, 'm'), N: q(1750, 'rpm'), P: q(90, 'kW') }), motor20, 20));
  const op = r.log.find((e) => e.obj === 'j:2' && e.key === 'surge.log.state');
  check('it pumps from 1.44 s', !!op && op.params.to === 'run' && near(op.t, 1.44, 1e-9), op ? `${op.t} s` : '—');
  pumpTable(r, { 0.5: [24.7422, 0, 500], 1: [49.2596, 0, 500], 2: [99.4102, 21.4834, 803.630], 3: [100.9546, 63.1597, 793.325], 5: [100.5433, 123.9398, 681.959], 10: [100.3166, 163.4816, 577.801], 20: [100.3020, 166.4353, 569.228] }, 'T23');
  const X = r.extremes.pipes[2], Xs = r.extremes.pipes[1];
  check('discharge: at most 830.521 kPa at 2.43 s; suction end: at least 138.044 kPa', near(kPa(X.Pmax[0]), 830.521, 0.001) && near(X.tPmax[0], 2.43, 1e-9) && near(kPa(Xs.Pmin[1]), 138.044, 0.001), `${f3(kPa(X.Pmax[0]))} at ${X.tPmax[0]} s, ${f3(kPa(Xs.Pmin[1]))} kPa`);
}

// T24 to T27: the check valves, between a pressure imposed from 1050 kPa down to 650 kPa in 1 s and a reservoir of 1000 kPa
function tCheck(dynamic, props = {}, table = true) {
  const m = base();
  J(m, 'pressure', 1, { P: q(1050, 'kPa(a)'), ptype: 'stagnation', surge: table ? { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1], v: [1050, 650], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'linear' } : null });
  J(m, 'check', 2, Object.assign({ lossModel: 'K', K: 2, vClose: q(0, 'm/s'), dPopen: q(0, 'kPa'), dynamic }, props));
  J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
  pipe(m, 1, 1, 2, 100, 0.3, 0.02, 1000);
  pipe(m, 2, 2, 3, 200, 0.3, 0.02, 1000);
  control(m, 0.01, 3);
  return m;
}
const swingT26 = () => ({
  thetaMax: q(60, '°'), seat: q(10, '°'), I: q(1, 'kg·m²'), md: q(20, 'kg'), rcg: q(0.2, 'm'), Ad: q(null, 'cm²'), rp: q(0.2, 'm'),
  Ts0: q(null, 'N·m'), ks: q(null, 'N·m/rad'), c: q(null, 'N·m·s/rad'), Wc: q(null, 'N'), rc: q(null, 'm'), delta: q(0, '°'),
  fluidMass: 'calculated', mf: q(null, 'kg'), rhoM: q(7850, 'kg/m³'), orient: 'horizontal', phi: q(0, '°'),
  cv: { x: [0, 10, 20, 30, 40, 50, 60], y: [0, 10, 25, 45, 65, 85, 100], xUnit: '°' },
});
const nozzleT27 = () => ({
  xMax: q(50, 'mm'), m: q(6, 'kg'), Ad: q(0.04, 'm²'), F0: q(40, 'N'), k: q(1500, 'N/m'), c: q(null, 'N·s/m'),
  fluidMass: 'user', mf: q(0.75, 'kg'), rhoM: q(7850, 'kg/m³'), orient: 'horizontal', phi: q(0, '°'),
  cv: { x: [0, 10, 20, 30, 40, 50], y: [0, 30, 55, 75, 90, 100], xUnit: 'mm' },
});
// the closure of a check valve: its time, the velocity of the step before it and the smallest one before it, and the
// extremes on its two sides (station 0 of pipe 2 downstream, station 10 of pipe 1 upstream)
function closing(r) {
  const s = r.junctions[2].series, times = [...r.times], A = area(0.3);
  const cl = r.log.find((e) => e.obj === 'j:2' && e.key === 'surge.log.state' && e.params.to === 'closed');
  const ic = cl ? idx(r, cl.t) : -1;
  let vmin = Infinity, tv = NaN;
  for (let i = 0; i < ic; i++) { const V = s.m[i] / (998.2 * A); if (V < vmin) { vmin = V; tv = times[i]; } }
  const Xd = r.extremes.pipes[2], Xu = r.extremes.pipes[1];
  return { t: cl ? cl.t : NaN, Vprev: ic > 0 ? s.m[ic - 1] / (998.2 * A) : NaN, vmin, tv, down: kPa(Xd.Pmax[0]), tDown: Xd.tPmax[0], up: kPa(Xu.Pmin[10]), tUp: Xu.tPmin[10] };
}
const closingText = (c) => `closes at ${c.t} s, V ${c.Vprev.toFixed(5)} m/s the step before (smallest ${c.vmin.toFixed(5)} at ${c.tv} s), downstream ${f3(c.down)} kPa at ${c.tDown} s, upstream ${f3(c.up)} kPa at ${c.tUp} s`;
console.log('\nT24 Instantaneous check valve');
let t24run;
{
  const r = simulate(tCheck('none'));
  t24run = r;
  check('steady: 150.567 kg/s (2.13393 m/s), 4.545455 kPa across the check valve', near(r.steady.pipes[1].m, 150.567, 5e-4) && dec(r.steady.pipes[1].V, 2.13393, 5) && dec(kPa(r.steady.junctions[2].dP), 4.545455, 6), `${r.steady.pipes[1].m.toFixed(3)} kg/s, ${kPa(r.steady.junctions[2].dP).toFixed(6)} kPa`);
  const s = r.junctions[2].series, i1 = idx(r, 1);
  check('at 1.0 s: 755.287 kPa at the inlet, 753.089 kPa at the outlet, V = 1.48383 m/s', near(kPa(s.P1[i1]), 755.287, 0.001) && near(kPa(s.P2[i1]), 753.089, 0.001) && dec(s.m[i1] / (998.2 * area(0.3)), 1.48383, 5));
  const c = closing(r);
  check('closes at 2.25 s, with V = 0.00588 m/s the step before; downstream at most 1259.230 kPa at 2.65 s; upstream at least 566.244 kPa at 2.44 s', near(c.t, 2.25, 1e-9) && dec(c.Vprev, 0.00588, 5) && near(c.down, 1259.230, 0.001) && near(c.tDown, 2.65, 1e-9) && near(c.up, 566.244, 0.001) && near(c.tUp, 2.44, 1e-9), closingText(c));
}
// up to the time a disc leaves its stop, the dynamic models give the instantaneous one
const sameUntil = (a, b, t1) => [...a.times].every((tt, i) => tt > t1 + 1e-9 || ['P1', 'P2', 'm'].every((f) => near(a.junctions[2].series[f][i], b.junctions[2].series[f][i], 1e-9 * Math.max(1, Math.abs(a.junctions[2].series[f][i])))));
console.log('\nT25 Check valve by deceleration');
{
  const r = simulate(tCheck('decel', { decel: { x: [0, 0.5, 1, 2, 5, 10], y: [0, 0.05, 0.12, 0.30, 0.90, 2.0], xUnit: 'm/s²', yUnit: 'm/s' }, decelWindow: q(0.1, 's') }));
  const inv = r.log.find((e) => e.key === 'surge.log.checkDecel');
  check('reverses at 2.25 s, with a_d = 1.04916 m/s² and V_R = 0.12885 m/s (the log)', !!inv && near(inv.t, 2.25, 1e-9) && dec(inv.params.ad, 1.04916, 5) && dec(inv.params.VR, 0.12885, 5), inv ? `${inv.t} s, ${inv.params.ad.toFixed(5)} m/s², ${inv.params.VR.toFixed(5)} m/s` : '—');
  const c = closing(r);
  check('closes at 2.37 s; the velocity before it −0.11931 m/s (2.36 s); downstream at most 1379.745 kPa at 2.76 s; upstream at least 442.309 kPa at 2.56 s', near(c.t, 2.37, 1e-9) && dec(c.vmin, -0.11931, 5) && near(c.tv, 2.36, 1e-9) && near(c.down, 1379.745, 0.001) && near(c.tDown, 2.76, 1e-9) && near(c.up, 442.309, 0.001) && near(c.tUp, 2.56, 1e-9), closingText(c));
  check('the same as the instantaneous check valve until it reverses', sameUntil(r, t24run, 2.24));
}
console.log('\nT26 Swing check valve with its inertia');
{
  const r = simulate(tCheck('swing', { swing: swingT26() }));
  const s = r.junctions[2].series;
  check('steady torque at its stop: +32.0861 N·m (open)', dec(s.Td[0], 32.0861, 4), s.Td[0].toFixed(4));
  const leaves = r.log.find((e) => e.key === 'surge.log.discLeaves');
  check('leaves its stop at 0.98 s', !!leaves && near(leaves.t, 0.98, 1e-9), leaves ? `${leaves.t} s` : '—');
  const ang = { 1.2: 55.7906, 1.4: 41.5325, 1.6: 34.4065, 2.0: 19.4769, 2.2: 7.6478 };
  check('the angle at 1.2, 1.4, 1.6, 2.0 and 2.2 s', Object.entries(ang).every(([tt, v]) => dec(s.th[idx(r, +tt)] * 180 / Math.PI, v, 4)), Object.keys(ang).map((tt) => (s.th[idx(r, +tt)] * 180 / Math.PI).toFixed(4)).join(' '));
  const c = closing(r);
  check('closes at 2.29 s; the velocity before it −0.03171 m/s (2.28 s); downstream at most 1299.878 kPa at 2.68 s; upstream at least 545.360 kPa at 2.47 s', near(c.t, 2.29, 1e-9) && dec(c.vmin, -0.03171, 5) && near(c.tv, 2.28, 1e-9) && near(c.down, 1299.878, 0.001) && near(c.tDown, 2.68, 1e-9) && near(c.up, 545.360, 0.001) && near(c.tUp, 2.47, 1e-9), closingText(c));
  check('the same as the instantaneous check valve until it leaves its stop', sameUntil(r, t24run, 0.97));
}
console.log('\nT27 Nozzle check valve');
{
  const r = simulate(tCheck('nozzle', { nozzle: nozzleT27() }));
  const s = r.junctions[2].series;
  check('steady force at its stop: +66.8182 N', dec(s.Fd[0], 66.8182, 4), s.Fd[0].toFixed(4));
  const leaves = r.log.find((e) => e.key === 'surge.log.discLeaves');
  check('leaves its stop at 0.82 s', !!leaves && near(leaves.t, 0.82, 1e-9), leaves ? `${leaves.t} s` : '—');
  const trav = { 1.0: 40.6323, 1.2: 34.5055, 1.4: 27.3983, 1.6: 20.1930, 2.0: 8.3920, 2.2: 1.1548 };
  check('the travel at 1.0, 1.2, 1.4, 1.6, 2.0 and 2.2 s', Object.entries(trav).every(([tt, v]) => dec(s.xd[idx(r, +tt)] * 1000, v, 4)), Object.keys(trav).map((tt) => (s.xd[idx(r, +tt)] * 1000).toFixed(4)).join(' '));
  const c = closing(r);
  check('closes at 2.25 s without reverse flow (V = 0.00135 m/s the step before); downstream at most 1259.199 kPa at 2.64 s; upstream at least 561.254 kPa at 2.44 s', near(c.t, 2.25, 1e-9) && dec(c.Vprev, 0.00135, 5) && c.vmin > 0 && near(c.down, 1259.199, 0.001) && near(c.tDown, 2.64, 1e-9) && near(c.up, 561.254, 0.001) && near(c.tUp, 2.44, 1e-9), closingText(c));
}

console.log('\nT28 Unsteady friction of Brunone');
{
  const brunone = (k) => {
    const m = t3(0.02);
    m.solution.surge.friction = 'brunone';
    m.solution.surge.duration = q(20, 's');
    m.pipes[0].surge.k = k;
    return simulate(m);
  };
  const r0 = brunone(0), m4 = t3(0.02);
  m4.solution.surge.duration = q(20, 's');
  const r4 = simulate(m4);
  check('with k = 0 the case gives T4 exactly (bit for bit)', r0.pipes[1].series.P.every((x, s) => x.every((v, i) => Object.is(v, r4.pipes[1].series.P[s][i]))));
  const r = brunone(0.05), P = r.pipes[1].series.P[1];
  const valve = { 1: 3185.734, 3: 863.119, 5: 3090.816, 7: 952.688, 9: 3006.117, 11: 1033.045, 13: 2929.543, 15: 1106.395, 17: 2858.872, 19: 1174.899 };
  for (const [tt, v] of Object.entries(valve)) check(`k = 0.05, valve at ${tt} s: ${v} kPa`, near(kPa(P[idx(r, +tt)]), v, 0.001), f3(kPa(P[idx(r, +tt)])));
  const windows = [[3197.552, 851.338], [3102.539, 941.015], [3017.819, 1021.128], [2941.977, 1093.019], [2873.749, 1157.843]];
  const got = windows.map((_, w) => { let mx = -Infinity, mn = Infinity; r.times.forEach((tt, i) => { if (tt > 4 * w + 1e-9 && tt <= 4 * w + 4 + 1e-9) { mx = Math.max(mx, P[i]); mn = Math.min(mn, P[i]); } }); return [kPa(mx), kPa(mn)]; });
  check('k = 0.05: the largest and smallest at the valve in every window of 4 s', got.every(([mx, mn], w) => near(mx, windows[w][0], 0.001) && near(mn, windows[w][1], 0.001)), got.map(([a, b]) => `${f3(a)}/${f3(b)}`).join(' '));
  const K = SG.network.brunoneK;
  check('k from the Reynolds number: 0.034496 (1500), 0.007422 (10⁵), 0.003697 (10⁶)', dec(K(1500), 0.034496, 6) && dec(K(1e5), 0.007422, 6) && dec(K(1e6), 0.003697, 6), `${K(1500).toFixed(6)} ${K(1e5).toFixed(6)} ${K(1e6).toFixed(6)}`);
}

console.log('\nT29 Discrete gas cavities');
{
  for (const [psi, exp] of [[0.95, { V: 1191.349, back: 0.86, peak: 1678.590, tPeak: 1.03 }], [1, { V: 1191.938, back: 0.86, peak: 1673.138, tPeak: 1.03 }]]) {
    const m = t7(psi);
    Object.assign(m.solution.surge, { cavitation: 'dgcm', alpha0: 1e-7, p0: q(101.325, 'kPa(a)') });
    const r = simulate(m);
    const P = seriesOf(r, 1, 10, 'P'), V = seriesOf(r, 1, 10, 'V'), times = [...r.times];
    const X = r.extremes.pipes[1];
    if (psi === 0.95) {
      check('gas at the valve at the start (half a section): 1.351209·10⁻³ cm³; the valve at 0.01 s: 1289.202 kPa', dec(V[0] * 1e9, 1.351209, 6) && near(kPa(P[1]), 1289.202, 0.001), `${(V[0] * 1e9).toFixed(6)}·10⁻³ cm³, ${f3(kPa(P[1]))} kPa`);
      const below = times.filter((tt, i) => P[i] < 10e3);
      check('the valve stays below 10 kPa from 0.21 s on, never below the vapour pressure: at least 2.340 kPa', near(below[0], 0.21, 1e-9) && near(kPa(X.Pmin[10]), 2.340, 0.001) && X.Pmin[10] > 2340, `${below[0]} s, ${kPa(X.Pmin[10]).toFixed(4)} kPa`);
    }
    const iV = times.indexOf(X.tVmax[10]);
    const back = times.find((tt, i) => i > iV && P[i] > 300e3);
    let pk = -Infinity, tp = NaN;
    times.forEach((tt, i) => { if (tt >= back && P[i] > pk) { pk = P[i]; tp = tt; } });
    check(`ψ = ${psi}: largest gas volume at the valve ${exp.V} cm³ at 0.60 s (0.05 %)`, near(X.Vmax[10] * 1e6, exp.V, exp.V * 5e-4) && near(X.tVmax[10], 0.6, 1e-9), `${(X.Vmax[10] * 1e6).toFixed(3)} cm³ at ${X.tVmax[10]} s`);
    check(`ψ = ${psi}: back above 300 kPa at ${exp.back} s, the next peak ${exp.peak} kPa at ${exp.tPeak} s (0.05 %)`, near(back, exp.back, 1e-9) && near(kPa(pk), exp.peak, exp.peak * 5e-4) && near(tp, exp.tPeak, 1e-9), `${back} s, ${f3(kPa(pk))} kPa at ${tp} s`);
  }
}

console.log('\nT30 Unbalanced forces');
{
  const m = t3(0.02);
  m.solution.surge.forces = [
    { name: 'pipe', kind: 'segment', a: { pipe: 1, x: q(0, 'm') }, b: { pipe: 1, x: q(1200, 'm') }, ambient: 'atm' },
    { name: 'end', kind: 'point', a: { pipe: 1, x: q(1200, 'm') }, ambient: 'atm' },
  ];
  const r = simulate(m);
  const [seg, pt] = r.forces;
  const kN = (f, tt) => f.series[idx(r, tt)] / 1e3;
  check('the segment of the pipe of T4 between its stations 0 and 10: 0 in the steady state', Math.abs(seg.steady) < 1e-6 && seg.a.i === 0 && seg.b.i === 10, `${seg.steady.toExponential(1)} N`);
  const segT = { 0.1: 235.215, 0.5: 234.274, 1.0: 232.863, 2.0: 230.898, 2.1: -231.167, 3.0: -228.963, 4.1: 226.891 };
  check('the segment at 0.1, 0.5, 1.0, 2.0, 2.1, 3.0 and 4.1 s (kN)', Object.entries(segT).every(([tt, v]) => near(kN(seg, +tt), v, 0.001)), Object.keys(segT).map((tt) => kN(seg, +tt).toFixed(3)).join(' '));
  check('the segment: at most 235.215 kN at 0.1 s, at least −231.167 kN at 2.1 s', near(seg.max / 1e3, 235.215, 0.001) && near(seg.tmax, 0.1, 1e-9) && near(seg.min / 1e3, -231.167, 0.001) && near(seg.tmin, 2.1, 1e-9) && near(seg.p2p, seg.max - seg.min, 1e-9));
  check('at station 10: 368.198 kN in the steady state, 603.766 kN at 0.1 s, 145.930 kN at 2.1 s', near(pt.steady / 1e3, 368.198, 0.001) && near(kN(pt, 0.1), 603.766, 0.001) && near(kN(pt, 2.1), 145.930, 0.001), `${(pt.steady / 1e3).toFixed(3)} ${kN(pt, 0.1).toFixed(3)} ${kN(pt, 2.1).toFixed(3)}`);
  const m5 = t5();
  m5.solution.surge.forces = [{ name: 'exit', kind: 'exit', a: { pipe: 1, x: q(0, 'm') }, b: { pipe: 1, x: q(600, 'm') }, ambient: 'atm', As: q(0.02, 'm²') }];
  const r5 = simulate(m5);
  const ex = r5.forces[0];
  const exT = { 0: -1.965, 1: 31.254, 2: 54.179, 3: 62.598, 4: -62.142, 5: 61.692 };
  check('the exit of T5 from station 0 to the exit valve, A_s = 0.02 m² (kN)', Object.entries(exT).every(([tt, v]) => near(ex.series[idx(r5, +tt)] / 1e3, v, 0.001)), Object.keys(exT).map((tt) => (ex.series[idx(r5, +tt)] / 1e3).toFixed(4)).join(' '));
  check('the exit: at most 62.598 kN at 3.00 s, at least −62.142 kN at 4.00 s', near(ex.max / 1e3, 62.598, 0.001) && near(ex.tmax, 3, 1e-9) && near(ex.min / 1e3, -62.142, 0.001) && near(ex.tmin, 4, 1e-9), `${(ex.max / 1e3).toFixed(4)} at ${ex.tmax} s, ${(ex.min / 1e3).toFixed(4)} at ${ex.tmin} s`);
}

console.log('\nT31 The steady state holds (phase G3)');
{
  const holds = (name, m) => {
    const r = simulate(m, 'base', { steps: 200 });
    let dP = 0, dm = 0, mRef = 0;
    for (const id in r.pipes) mRef = Math.max(mRef, Math.abs(r.pipes[id].steady.m));
    for (const id in r.pipes) {
      const p = r.pipes[id], X = r.extremes.pipes[id];
      for (let i = 0; i <= p.n; i++) {
        const P0 = p.steady.P[i];
        dP = Math.max(dP, Math.abs(X.Pmax[i] - P0) / Math.abs(P0), Math.abs(X.Pmin[i] - P0) / Math.abs(P0));
        dm = Math.max(dm, Math.abs(X.mmax[i] - p.steady.m), Math.abs(X.mmin[i] - p.steady.m));
      }
    }
    check(`${name}: the test step passes, 200 steps within 10⁻⁶`, r.artificial.ok && dP <= 1e-6 && dm <= 1e-6 * mRef, `ΔP ${dP.toExponential(1)}, Δṁ ${(dm / mRef).toExponential(1)}`);
  };
  holds('T22 without the trip', t8x('on', null, fourQ('steady'), null, 2));
  holds('T26 without the table of J1', tCheck('swing', { swing: swingT26() }, false));
  holds('T27 without the table of J1', tCheck('nozzle', { nozzle: nozzleT27() }, false));
  const mb = t3(0.02);
  mb.junctions[1].surge = null;
  Object.assign(mb.solution.surge, { friction: 'brunone' });
  mb.pipes[0].surge.k = 0.05;
  holds('T4 with Brunone (k = 0.05) without the closure', mb);
  const mg = t7(0.95);
  mg.junctions[1].surge = null;
  mg.solution.surge.cavitation = 'dgcm';
  holds('T7 with gas cavities without the closure', mg);
}

console.log('\nG3  Checklists of the addendum');
{
  const undef = (m, key) => M.validate(M.effective(m, 'base')).undef.get(key) || [];
  const has = (m, key, k) => undef(m, key).includes(PumpIt.i18n.t('surge.checklist.' + k));
  const pump = (four, state = 'on', what = null) => t8x(state, what, four, null, 1);
  check('four quadrants: a periodic table of at least 9 points from 0 to 360°', has(pump(fourQ('steady', { theta: TH.slice(0, 8), wh: WH.slice(0, 8), wb: WB.slice(0, 8) })), 'j:2', 'pump.fourTable') && has(pump(fourQ('steady', { wh: WH.slice(0, -1).concat([0.7]) })), 'j:2', 'pump.fourTable') && !has(pump(fourQ('steady')), 'j:2', 'pump.fourTable'));
  check('four quadrants: the steady reference needs the pump running, the user one its four values', has(pump(fourQ('steady'), 'offClosed', 'start'), 'j:2', 'pump.fourSteady') && has(pump(fourQ('user')), 'j:2', 'pump.fourUser') && !has(pump(fourQ('user', { Q: q(0.165, 'm³/s'), H: q(43, 'm'), N: q(1750, 'rpm'), P: q(90, 'kW') })), 'j:2', 'pump.fourUser'));
  const offSpeed = t8x('offClosed', null, fourQ('bep'), null, 1);
  offSpeed.junctions[2].surge = { use: true, what: 'speed', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1], v: [0, 100], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' };
  check('four quadrants: a table of speed starts a pump off and closed (a start with a known speed)', !has(offSpeed, 'j:2', 'pump.mode') && M.validate(M.effective(offSpeed, 'base')).ok);
  const ck = (props) => tCheck('swing', Object.assign({ swing: swingT26() }, props));
  check('dynamic check valves: a quadratic loss fully open (K, Cv or Kv)', has(ck({ lossModel: 'opening', char: 'linear', CvMax: 300, open: 100 }), 'j:2', 'check.loss') && !has(ck({}), 'j:2', 'check.loss'));
  check('dynamic check valves: the table of the deceleration, the inertia of a disc and a table of its Cv up to its stop', has(tCheck('decel', { decel: { x: [1], y: [0.1], xUnit: 'm/s²', yUnit: 'm/s' } }), 'j:2', 'check.decel')
    && has(ck({ swing: Object.assign(swingT26(), { I: q(null, 'kg·m²') }) }), 'j:2', 'check.inertia') && has(ck({ swing: Object.assign(swingT26(), { thetaMax: q(70, '°') }) }), 'j:2', 'check.cvTable'));
  const cg = t7(0.95);
  Object.assign(cg.solution.surge, { cavitation: 'dgcm', alpha0: 0 });
  check('gas cavities: a void fraction above zero', has(cg, 'surge', 'control.alpha0') || M.validate(M.effective(cg, 'base')).items.some((i) => i.key === 'surge' && !i.ok && i.detail.includes(PumpIt.i18n.t('surge.checklist.control.alpha0'))));
  const cf = t3(0.02);
  cf.solution.surge.forces = [{ name: 'F', kind: 'segment', a: { pipe: 1, x: q(0, 'm') }, b: { pipe: 7, x: q(10, 'm') }, ambient: 'atm' }];
  check('forces: a set needs pipes of the model', M.validate(M.effective(cf, 'base')).items.some((i) => i.key === 'surge' && !i.ok && i.detail.includes(PumpIt.i18n.t('surge.checklist.control.forces'))));
  const ckk = t3(0.02);
  ckk.pipes[0].surge.k = -1;
  check('Brunone: the coefficient of a pipe is 0 or more, or empty', has(ckk, 'p:1', 'pipe.k'));
}

// ---------- T12: every example keeps its steady state
console.log('\nT12 The steady state holds');
{
  for (const ex of PumpIt.examples.EXAMPLES) {
    const m = ex.build();
    if (M.isCompressible(m)) continue;
    m.solution.surge = Object.assign(SG.inputs.newControl(), { on: true });
    m.solution.time.on = false;
    // a pipe out of the catalogues has no wall to calculate its wave speed from: it gets one
    const K = SG.wavespeed.fluidK(m.system);
    let given = 0;
    for (const p of m.pipes) if (SG.wavespeed.inputs(p, K).miss.length) { p.surge = { wave: 'given', a: q(1200, 'm/s') }; given++; }
    const eff = M.effective(m, 'base');
    const v = M.validate(eff);
    if (!v.ok) { check(`${ex.id}: checklist complete`, false, JSON.stringify(v.items.filter((i) => !i.ok)) + JSON.stringify([...v.undef])); continue; }
    const r = SG.run(eff, { steps: 200 });
    if (!r.ok) { check(`${ex.id}: runs`, false, r.errors.join('; ')); continue; }
    let dP = 0, dm = 0, mRef = 0;
    for (const id in r.pipes) mRef = Math.max(mRef, Math.abs(r.pipes[id].steady.m));
    for (const id in r.pipes) {
      const p = r.pipes[id], X = r.extremes.pipes[id];
      for (let i = 0; i <= p.n; i++) {
        const P0 = p.steady.P[i];
        dP = Math.max(dP, Math.abs(X.Pmax[i] - P0) / Math.abs(P0), Math.abs(X.Pmin[i] - P0) / Math.abs(P0));
        dm = Math.max(dm, Math.abs(X.mmax[i] - p.steady.m), Math.abs(X.mmin[i] - p.steady.m));
      }
    }
    check(`${ex.id}: test step passes, 200 steps within 1e-6`, r.artificial.ok && dP <= 1e-6 && dm <= 1e-6 * mRef, `${r.N} steps, Δt ${r.dt.toPrecision(4)} s, ΔP ${dP.toExponential(1)}, Δṁ ${(dm / mRef).toExponential(1)}${given ? `, ${given} pipe(s) with a given wave speed` : ''}`);
  }
}

// ---------- T13: closure started by an event
console.log('\nT13 Closure started by an event');
{
  const r = simulate(t5('single', [{ q: 'time', op: '>=', value: q(0.49, 's') }]));
  const valve = (t) => kPa(Pat(r, 1, 10, t));
  const ev = r.log.find((e) => e.key === 'surge.log.tableStarted');
  check('the event fires at 0.50 s', ev && near(ev.t, 0.5, 1e-9), ev ? String(ev.t) : '—');
  check('valve at 1.5 s: 1354.241 kPa (T5 shifted by 0.5 s)', near(valve(1.5), 1354.241, 0.001), f3(valve(1.5)));
  const X = r.extremes.pipes[1];
  check('maximum 1885.578 kPa at 3.50 s', near(kPa(X.Pmax[10]), 1885.578, 0.001) && near(X.tPmax[10], 3.5, 1e-9), `${f3(kPa(X.Pmax[10]))} at ${X.tPmax[10]}`);
}

// ---------- T14: envelopes
console.log('\nT14 Envelopes and extremes');
{
  const X = t4run.extremes.pipes[1];
  const max = [2000.000, 3187.049, 3188.245, 3189.442, 3190.638, 3191.835, 3193.032, 3194.228, 3195.425, 3196.621, 3197.818];
  const min = [2000.000, 833.777, 832.581, 831.385, 830.190, 828.994, 827.798, 826.602, 825.407, 824.211, 823.015];
  check('maximum of every station', max.every((v, i) => near(kPa(X.Pmax[i]), v, 0.001)), [...X.Pmax].map((x) => f3(kPa(x))).join(' '));
  check('minimum of every station', min.every((v, i) => near(kPa(X.Pmin[i]), v, 0.001)), [...X.Pmin].map((x) => f3(kPa(x))).join(' '));
}

// ---------- T17: reproducibility
console.log('\nT17 Reproducibility');
{
  const same = (a, b) => {
    if (a.times.length !== b.times.length) return false;
    for (const id in a.pipes) for (const f of ['P', 'mU', 'mD']) for (let s = 0; s < a.pipes[id].series[f].length; s++) {
      const x = a.pipes[id].series[f][s], y = b.pipes[id].series[f][s];
      for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    }
    for (const id in a.junctions) for (const f of a.junctions[id].fields) {
      const x = a.junctions[id].series[f], y = b.junctions[id].series[f];
      for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    }
    return true;
  };
  for (const [name, build, first] of [['T5', () => t5(), t5run], ['T8', t8, t8run]]) {
    const again = simulate(build());
    const eff = M.effective(build(), 'base');
    const job = SG.start(eff);
    let calls = 0;
    while (!job.step(0).done) calls++;
    const sliced = job.result();
    check(`${name}: twice and in ${calls + 1} slices, identical bit for bit`, same(first, again) && same(first, sliced));
  }
}

// ---------- T18: a child scenario
console.log('\nT18 Child scenario');
{
  const m = t5();
  const s = M.addScenario(m, 'base', 'slow');
  M.setField(m, s.id, 'sol', 'surge.duration', q(12, 's'));
  const d = M.clone(m.junctions[1].surge);
  d.tables[0].t = [0, 6];
  M.setField(m, s.id, 'j:2', 'surge', d);
  const rb = simulate(m, 'base'), rc = simulate(m, s.id);
  const Xb = rb.extremes.pipes[1], Xc = rc.extremes.pipes[1];
  check('the base scenario gives T5', near(kPa(Xb.Pmax[10]), 1885.578, 0.001) && near(rb.duration, 10, 1e-9));
  check('the child gives a lower maximum at the valve, over 12 s', kPa(Xc.Pmax[10]) < 1885.578 - 1 && near(rc.duration, 12, 1e-9), f3(kPa(Xc.Pmax[10])));
  check('the base scenario does not change', m.junctions[1].surge.tables[0].t[1] === 3 && m.solution.surge.duration.value === 10);
}

// ---------- the module is off by default, and the checklist
console.log('\nModule and checklist');
{
  const m = M.newModel();
  check('a new model has the water hammer off', !SG.inputs.isOn(m) && !SG.inputs.controlOf(m).on);
  const old = { solution: {} };
  SG.inputs.normalize(old);
  check('a model saved before it stays without the control, and reads it off', old.solution.surge === undefined && !SG.inputs.isOn(old) && SG.inputs.controlOf(old).cavitation === 'dvcm');
  const bad = { solution: { surge: { on: 'yes', cavitation: 'x', duration: 5, artificial: { stop: false } } } };
  SG.inputs.normalize(bad);
  const bc = bad.solution.surge;
  check('a damaged control gets its defaults, off', bc.on === false && bc.cavitation === 'dvcm' && bc.duration.unit === 's' && bc.artificial.stop === false && bc.artificial.criterion === 0.5);
  const g = t5();
  g.system.regime = 'compressible';
  const vg = M.validate(M.effective(g, 'base'));
  check('refused in the compressible mode', !vg.ok && vg.items.some((i) => i.key === 'surge' && !i.ok));
  const tm = t5();
  tm.solution.time.on = true;
  const vt = M.validate(M.effective(tm, 'base'));
  check('refused with the time simulation on', !vt.ok && vt.items.some((i) => i.key === 'surge' && !i.ok));
  const np = t5();
  np.pipes[0].surge = { wave: 'calculated' };
  const vn = M.validate(M.effective(np, 'base'));
  check('a calculated wave speed needs the wall of a pipe out of the catalogues', !vn.ok && (vn.undef.get('p:1') || []).length > 0, (vn.undef.get('p:1') || []).join('; '));
  const off = t5();
  off.solution.surge.on = false;
  off.pipes[0].surge = { wave: 'calculated' };
  const vo = M.validate(M.effective(off, 'base'));
  check('with the water hammer off its data are not checked', vo.ok);
}

// ---------- review of 6c4f0fa, item 9: a level table of the reservoir J1 of the example of pumping between tanks, 3 and
// 2.7 m in 1 s, is the same run given in % of the steady level, 100 and 90 %
console.log('\nA level table in metres or in % of the steady level');
{
  const levelRun = (tb, basis) => {
    const m = PumpIt.examples.get('pump').build();
    m.solution.surge = Object.assign(SG.inputs.newControl(), { on: true, duration: { value: 1, unit: 's' } });
    m.junctions.find((j) => j.id === 1).surge = { use: true, what: 'level', basis, start: 'time', when: [], tables: [tb], repeat: false, interp: 'linear' };
    return simulate(m);
  };
  const a = levelRun({ t: [0, 1], v: [3, 2.7], tUnit: 's', vUnit: 'm' }, 'absolute');
  const b = levelRun({ t: [0, 1], v: [100, 90], tUnit: 's', vUnit: '%' }, 'relative');
  const n = a.times.length, Pa = seriesOf(a, 1, 0, 'P'), Pb = seriesOf(b, 1, 0, 'P');
  check('171 samples and 127 070.44 Pa at the end, at the first station of P1', n === 171 && b.times.length === 171 && Math.abs(Pa[n - 1] - 127070.44) < 0.005, `${n} ${Pa[n - 1]}`);
  check('the two representations give the same series', Pa.every((x, i) => Math.abs(x - Pb[i]) <= 1e-9 * Math.abs(x)));
}

// Review of aca2807, case 13: the highest pressure of a pipe is optional; blank with a unit (a file of before) it is no
// limit, and a number below the pressure reached still gives its warning
console.log('\nReview of aca2807, case 13: the highest pressure of a pipe');
{
  const closing = (pMax) => {
    const m = base();
    J(m, 'pressure', 1, { P: q(2000, 'kPa(a)'), ptype: 'stagnation' });
    J(m, 'flow', 2, { Q: q(area(0.5), 'm³/s'), dir: 'out', surge: closure() });
    pipe(m, 1, 1, 2, 1200, 0.5, 0, 1200);
    m.pipes[0].surge.pMax = pMax;
    control(m, 0.1, 2);
    return m;
  };
  const blank = closing({ value: null, unit: 'bar(g)' });
  check('blank with a unit: the model is complete and runs, without the warning', M.validate(M.effective(blank, 'base')).ok && !simulate(blank).warnings.some((w) => w.key === 'surge.warn.pMax'));
  const low = simulate(closing({ value: 10, unit: 'bar(g)' }));
  check('10 bar(g), below the pressure reached: the warning of the highest pressure', low.warnings.some((w) => w.key === 'surge.warn.pMax' && w.obj === 'p:1'));
}

// ---------- review of a952425, items 6 and 7: pipe ends above the liquid of a reservoir
console.log('\nReview of a952425: pipe ends above the liquid of a reservoir');
{
  // J1 with its bottom and its pipe at −1 m and its surface at h1, J2 with its bottom at 0 m, its surface at 1 m and its pipe
  // at 2 m (dry), the gas at the atmospheric pressure; one pipe of L = 20 m, 100 mm, f = 0.02, a = 1000 m/s, no end K
  const two = (h1, flip, more = {}, L = 20, dur = 0.5) => {
    const m = base();
    J(m, 'reservoir', 1, Object.assign({ elevation: q(-1, 'm'), liquidElev: q(h1, 'm'), surfP: q(101.325, 'kPa(a)'), pipeK: { 1: { elev: q(-1, 'm'), kIn: 0, kOut: 0 } } }, more));
    J(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(101.325, 'kPa(a)'), pipeK: { 1: { elev: q(2, 'm'), kIn: 0, kOut: 0 } } });
    pipe(m, 1, flip ? 2 : 1, flip ? 1 : 2, L, 0.1, 0.02, 1000);
    control(m, 0.001, dur);
    return m;
  };
  // the largest departure of the run from its steady state: pressures relative, flows in kg/s
  const drift = (r) => {
    let dP = 0, dm = 0;
    for (const id in r.pipes) {
      const p = r.pipes[id], X = r.extremes.pipes[id];
      for (let i = 0; i <= p.n; i++) {
        const P0 = p.steady.P[i];
        dP = Math.max(dP, Math.abs(X.Pmax[i] - P0) / Math.abs(P0), Math.abs(X.Pmin[i] - P0) / Math.abs(P0));
        dm = Math.max(dm, Math.abs(X.mmax[i] - p.steady.m), Math.abs(X.mmin[i] - p.steady.m));
      }
    }
    return { dP, dm };
  };
  const side = (flip) => (flip ? ' (the pipe drawn from J2)' : ' (the pipe drawn from J1)');
  for (const flip of [false, true]) {
    // the free jet into J2: its exit loss is the kinetic energy of the jet in the transient too, so the steady state holds
    const rj = simulate(two(10, flip)), dj = drift(rj), mj = rj.steady.pipes[1].m;
    check('a free jet into a reservoir: the steady state (158.390 m³/h) holds, its exit loss the kinetic energy of the jet' + side(flip),
      near(Math.abs(rj.steady.pipes[1].Q) * 3600, 158.38998, 1e-4) && rj.artificial.ok && dj.dP <= 1e-9 && dj.dm <= 1e-9 * Math.abs(mj),
      `${(Math.abs(rj.steady.pipes[1].Q) * 3600).toFixed(5)} m³/h, ΔP ${dj.dP.toExponential(1)}, Δṁ ${(dj.dm / Math.abs(mj)).toExponential(1)}`);
    // the pipe that the steady state closed at the dry end: it stands still, its pressure that of the end at J1
    const rc = simulate(two(0, flip)), dc = drift(rc);
    check('a pipe closed at a dry end in the steady state stands still in the transient' + side(flip),
      rc.steady.states.P1 === 'dry' && rc.steady.pipes[1].m === 0 && dc.dP <= 1e-9 && dc.dm <= 1e-9, `ΔP ${dc.dP.toExponential(1)}, Δṁ ${dc.dm.toExponential(1)} kg/s`);
  }
  // a pipe of 4 m, and the surface pressure of J1 falls by 90 kPa at 0.05 s, below what lifts the liquid to the end of the
  // pipe at J2: the jet stops, and J2 gives no liquid through its dry end, which holds the column (a closed end)
  const drop = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.05], v: [101.325, 11.325], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
  const rd = simulate(two(10, false, { surge: drop }, 4, 2));
  const pd = rd.pipes[1], intoJ2 = seriesOf(rd, 1, pd.n, 'mD'), times = [...rd.times];
  const stop = times[intoJ2.findIndex((x) => x === 0)], lowest = Math.min(...intoJ2);
  check('the flow into a dry end that would turn back: the jet stops (about 1.5 s) and the end gives no liquid, the flow into J2 never below zero',
    stop > 1 && stop < 2 && lowest === 0 && intoJ2[intoJ2.length - 1] === 0, `stops at ${stop} s, lowest flow into J2 ${lowest} kg/s`);
}

// ---------- review of a952425, item 9: a static imposed pressure with an end K
console.log('\nReview of a952425: a static imposed pressure with an end K');
{
  // J1 a reservoir at 2 bar(a), J2 a static pressure of 1 bar(a) whose table gives its pipe a K out and in of 4, or none;
  // one pipe of 10 m, 100 mm, f = 0.02 (fL/D = 2), a = 1000 m/s: 100 kPa = (1 + 2)·ρV²/2 with the K left out
  const one = (k, flip) => {
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(200, 'kPa(a)') });
    J(m, 'pressure', 2, { elevation: q(0, 'm'), P: q(100, 'kPa(a)'), ptype: 'static', pipeK: { 1: { kIn: k, kOut: k } } });
    pipe(m, 1, flip ? 2 : 1, flip ? 1 : 2, 10, 0.1, 0.02, 1000);
    control(m, 0.001, 0.2);
    return m;
  };
  // the largest departure of the run from its steady state: pressures relative, flows in kg/s
  const drift = (r) => {
    let dP = 0, dm = 0;
    for (const id in r.pipes) {
      const p = r.pipes[id], X = r.extremes.pipes[id];
      for (let i = 0; i <= p.n; i++) {
        const P0 = p.steady.P[i];
        dP = Math.max(dP, Math.abs(X.Pmax[i] - P0) / Math.abs(P0), Math.abs(X.Pmin[i] - P0) / Math.abs(P0));
        dm = Math.max(dm, Math.abs(X.mmax[i] - p.steady.m), Math.abs(X.mmin[i] - p.steady.m));
      }
    }
    return { dP, dm };
  };
  const V = Math.sqrt(2 * 1e5 / (3 * 998.2)), m0 = 998.2 * area(0.1) * V;
  for (const flip of [false, true]) {
    const r4 = simulate(one(4, flip)), r0 = simulate(one(0, flip)), d = drift(r4), m4 = Math.abs(r4.steady.pipes[1].m);
    check('a static pressure with an end K: the transient leaves the K out as the steady state, which holds (' + V.toFixed(4) + ' m/s)' + (flip ? ' (the pipe drawn from J2)' : ' (the pipe drawn from J1)'),
      near(m4, m0, 1e-9 * m0) && near(Math.abs(r0.steady.pipes[1].m), m4, 1e-12 * m4) && r4.artificial.ok && d.dP <= 1e-9 && d.dm <= 1e-9 * m4,
      `${m4.toFixed(6)} × ${m0.toFixed(6)} kg/s, ΔP ${d.dP.toExponential(1)}, Δṁ ${(d.dm / m4).toExponential(1)}`);
  }
}

// Review of f309c58, item 6: the velocity of a junction is that of the end of its inlet pipe that touches it, which
// moves with its flow (the far end lags by the travel of the wave); item 12: beside a static imposed pressure, that
// pressure (its node holds the stagnation pressure)
console.log('\nReview of f309c58: the velocity of a valve as a trigger, and the static pressure of a boundary');
{
  const line = (which) => {
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'valve', 2, { elevation: q(0, 'm'), lossModel: 'K', K: 0 });
    J(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(Math.PI / 16, 'm³/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 1000, 0.5, 0, 1000); pipe(m, 2, 2, 3, 500, 0.5, 0, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.1, 3);
    M.getObj(m, 'j:3').surge = { use: true, what: 'Q', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.001], v: [Math.PI / 16, 0], tUnit: 's', vUnit: 'm³/s' }], repeat: false, interp: 'step' };
    const cond = which === 'velocity' ? { q: 'velocity', obj: 'j:2', op: '<', value: q(0.5, 'm/s') } : { q: 'flowMass', obj: 'j:2', op: '<', value: q(97.998, 'kg/s') };
    M.getObj(m, 'j:1').surge = { use: true, what: 'surfP', basis: 'absolute', start: 'single', when: [cond], tables: [{ t: [0, 0.001], v: [2000, 1900], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    const r = simulate(m);
    return { t: r.log.filter((e) => e.kind === 'event').map((e) => e.t), P: [...r.junctions[1].series.P] };
  };
  const v = line('velocity'), w = line('flowMass');
  check('the velocity of the valve and its mass flow start the table at the same step, 0.6 s', v.t.length === 1 && near(v.t[0], 0.6, 1e-9) && w.t.length === 1 && near(w.t[0], 0.6, 1e-9), v.t.join(',') + ' / ' + w.t.join(','));
  check('... and the same pressure of J1 at every step', v.P.every((x, i) => x === w.P[i]));
  const m = base();
  m.system.fluid = M.newModel().system.fluid;
  J(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(200, 'kPa(a)'), ptype: 'static' });
  J(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(20, 'L/s'), dir: 'out' });
  pipe(m, 1, 1, 2, 50, 0.05, 0, 1000);
  for (const j of m.junctions) j.pipeK = {};
  control(m, 0.05, 0.8);
  const r = simulate(m), o = r.junctions[1], X = r.extremes.junctions[1];
  check('a static imposed pressure: the static pressure of the junction is the imposed one at every step', o.fields.includes('Ps') && [...o.series.Ps].every((x) => near(x, 200e3, 1e-6)), f3(kPa(o.series.Ps[0])) + ' kPa(a); node ' + f3(kPa(o.series.P[0])));
  check('... and its extremes', near(X.Ps.max, 200e3, 1e-6) && near(X.Ps.min, 200e3, 1e-6));
  check('... as the steady results give it', near(r.steady.junctions[1].Pin, 200e3, 1e-6));
  const k = base();
  J(k, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm') });
  J(k, 'flow', 2, { elevation: q(0, 'm'), Q: q(5, 'L/s'), dir: 'out' });
  pipe(k, 1, 1, 2, 100, 0.1, 0, 1000);
  for (const j of k.junctions) j.pipeK = {};
  control(k, 0.1, 0.5);
  const rk = simulate(k);
  check('a reservoir keeps its pressure at rest, an imposed demand the static pressure at its inlet', !rk.junctions[1].fields.includes('Ps') && rk.junctions[2].fields.includes('Ps') && near(rk.junctions[2].series.Ps[0], rk.steady.junctions[2].Pin, 1e-6 * rk.steady.junctions[2].Pin));
}

// Review of b96997b, items 2 and 3: the conditions of events read the static pressures of a junction as the steady
// results give them (a reservoir at rest, an imposed static pressure on both sides), and an exit valve its opening and Cv
console.log('\nReview of b96997b: the readings of the conditions of events');
{
  const fluid = (m) => { m.system.fluid = { kind: 'user', name: 'test liquid', rho: q(998.2, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.34, 'kPa(a)') }; return m; };
  // J1 at 200 kPa(a) (static imposed, or a reservoir surface at the pipe) → 50 m of 50 mm without friction → J2 out 20 L/s
  const staticCase = (kind, cond) => {
    const m = fluid(base());
    if (kind === 'static') J(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(200, 'kPa(a)'), ptype: 'static' });
    else J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(200, 'kPa(a)') });
    const j2 = J(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(20, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 50, 0.05, 0, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.05, 0.5, { cavitation: 'none' });
    j2.surge = { use: true, what: 'Q', basis: 'absolute', start: 'single', when: [cond], tables: [{ t: [0, 1], v: [10, 10], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' };
    const r = simulate(m);
    return { r, fired: r.log.filter((e) => e.kind === 'event').map((e) => e.t), m: [...seriesOf(r, 1, 1, 'mD')] };
  };
  const ps = (end, op, v) => ({ q: 'pStatic', obj: 'j:1', end, op, value: q(v, 'kPa(a)') });
  const a = staticCase('static', ps('in', '>', 225)), b = staticCase('static', ps('out', '>', 225)), c = staticCase('static', ps('in', '>', 190));
  check('b96997b-2 a static imposed 200 kPa(a): its inlet side above 225 kPa(a) fires nothing (read 251.783, fired at 0 s)', !a.fired.length && !b.fired.length && near(a.m[1], a.m[0], 1e-9), a.fired.join(','));
  check('… above 190 kPa(a) it fires at 0 s and the flow falls by half', c.fired.length === 1 && c.fired[0] === 0 && near(c.m[c.m.length - 1] / c.m[0], 0.5, 1e-3), `${f3(c.m[0])} → ${f3(c.m[c.m.length - 1])} kg/s`);
  const d = staticCase('res', ps('out', '<', 175)), e = staticCase('res', ps('in', '<', 175));
  check('b96997b-2 a reservoir surface at 200 kPa(a): its outlet side below 175 kPa(a) fires nothing (read 148.217)', !d.fired.length && !e.fired.length, d.fired.join(','));

  // J1 reservoir 350 kPa(a) → 50 m of 100 mm, f 0.02 → exit valve J2 to 200 kPa(a), linear, Cv max 100, open 100 %
  const valveCase = (cond) => {
    const m = fluid(base());
    const j1 = J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(350, 'kPa(a)') });
    J(m, 'exitvalve', 2, { elevation: q(0, 'm'), Pout: q(200, 'kPa(a)'), lossModel: 'opening', char: 'linear', CvMax: 100, open: 100 });
    pipe(m, 1, 1, 2, 50, 0.1, 0.02, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.05, 0.5, { cavitation: 'none' });
    j1.surge = { use: true, what: 'surfP', basis: 'absolute', start: 'single', when: [cond], tables: [{ t: [0, 1], v: [300, 300], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    const r = simulate(m);
    return { r, fired: r.log.filter((x) => x.kind === 'event').map((x) => x.t).join(','), P: [...r.junctions[1].series.P], m: [...seriesOf(r, 1, 1, 'mD')] };
  };
  const vo = valveCase({ q: 'opening', obj: 'j:2', op: '>', value: q(50, '%') });
  const vc = valveCase({ q: 'cv', obj: 'j:2', op: '>', value: q(50, '') });
  const vt = valveCase({ q: 'time', op: '>=', value: q(0, 's') });
  const vn = valveCase({ q: 'opening', obj: 'j:2', op: '<', value: q(50, '%') });
  const sv = vt.r.steady.valves[2];
  check('b96997b-3 the steady state: opening 100 %, Cv 100, 24.301679 L/s', sv.open === 100 && near(sv.Cv, 100, 1e-6) && near(sv.Q * 1e3, 24.301679, 1e-6), `${f3(sv.Cv)} · ${(sv.Q * 1e3).toFixed(6)} L/s`);
  check('b96997b-3 the opening and the Cv of the exit valve fire at 0 s as the clock does (never fired)', vo.fired === '0' && vc.fired === '0' && vt.fired === '0', [vo.fired, vc.fired, vt.fired].join(' | '));
  check('… with the same series of pressure and flow, J1 at 300 kPa(a) at the end', [vo, vc].every((x) => x.P.every((v, i) => v === vt.P[i]) && x.m.every((v, i) => v === vt.m[i])) && near(vt.P[vt.P.length - 1], 300e3, 1e-6));
  check('… and an opening below 50 % fires nothing', vn.fired === '' && near(vn.P[vn.P.length - 1], 350e3, 1e-6));

  // before the first disturbance, every boundary reads on both sides what the steady results give
  const cases = {
    reservoir: (m) => J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(300, 'kPa(a)') }),
    finiteReservoir: (m) => { const j = J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(5, 'm'), surfP: q(300, 'kPa(a)') }); j.tank = Object.assign(PumpIt.time.tanks.newTank(j), { area: q(2, 'm²'), height: q(20, 'm') }); },
    static: (m) => J(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'static' }),
    stagnation: (m) => J(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'stagnation' }),
    staticInfinite: (m) => J(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'static', surgeSpecial: 'infinitePipe' }),
  };
  const ends = {
    flow: (m) => J(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(15, 'L/s'), dir: 'out' }),
    exitValve: (m) => J(m, 'exitvalve', 3, { elevation: q(0, 'm'), Pout: q(150, 'kPa(a)'), lossModel: 'opening', char: 'linear', CvMax: 100, open: 60 }),
  };
  const mids = {
    valve: (m) => J(m, 'valve', 2, { elevation: q(0, 'm'), lossModel: 'K', K: 2 }),
    surgeTank: (m) => J(m, 'surgeTank', 2, { elevation: q(0, 'm'), level: 'steady', shape: 'constant', area: q(5, 'm²'), bottom: q(0, 'm'), height: q(null, 'm') }),
    airVessel: (m) => J(m, 'airVessel', 2, { elevation: q(0, 'm'), n: 1.2, gasInit: 'given', Vg0: q(2, 'm³'), shape: 'none', vol: q(null, 'm³') }),
  };
  const bad = [];
  let n = 0;
  for (const [k1, up] of Object.entries(cases)) for (const [k2, mid] of Object.entries(mids)) for (const [k3, end] of Object.entries(ends)) {
    const m = fluid(base());
    up(m); mid(m); end(m);
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.01, 0.1, { cavitation: 'none' });
    const P = SG.prepare(M.effective(m, 'base'));
    if (P.errors.length) { bad.push(`${k1}/${k2}/${k3}: ${P.errors[0]}`); continue; }
    for (const [id, b] of P.byJ) {
      const r = b.row(), s = P.net.res.junctions[id];
      for (const f of ['P0in', 'P0out', 'Pin', 'Pout']) if (!near(r.junction[f], s[f], 1e-6 * Math.abs(s[f]))) bad.push(`${k1}/${k2}/${k3} J${id} ${f}: ${f3(r.junction[f] / 1e3)} against ${f3(s[f] / 1e3)} kPa`);
      const sv2 = P.net.res.valves[id];
      if (sv2) for (const f of ['Cv', 'open']) if (Number.isFinite(sv2[f]) && !(r.valve && near(r.valve[f], sv2[f], 1e-6 * Math.abs(sv2[f])))) bad.push(`${k1}/${k2}/${k3} J${id} ${f}: ${r.valve && r.valve[f]} against ${sv2[f]}`);
      n++;
    }
  }
  check(`b96997b-2 before the first disturbance, the ${n} readings of reservoirs, imposed pressures, an infinite pipe, valves, a surge tank and an air vessel are those of the steady state on both sides`, !bad.length && n === 90, bad.slice(0, 4).join('; '));
}

// Review of 5929e16, items 2 to 5 and its TODO: a pump stopped keeps the term in Q² of its curve; a half of steps,
// sections or stations is rounded up in any unit; the forecast of the size counts the pipes of the run only
console.log('\nReview of 5929e16: a stopped pump, ties of rounding and the size of a run');
{
  const run5 = (m) => { const eff = M.effective(m, 'base'); const v = M.validate(eff); return v.ok ? SG.run(eff) : { invalid: true }; };
  const relClose = (t1) => ({ use: true, what: 'Q', basis: 'relative', start: 'time', when: [], tables: [{ t: [0, t1], v: [100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' });
  // item 2: a reservoir at 5150 kPa(a) → 10 m → pump (70 − 1000 Q², fitted as a quadratic or a cubic) → 500 m → 5500 kPa(a);
  // the speed falls from 100 % to 0 % at 0.01 s
  const pumpCase = (fit, y) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(5150, 'kPa(a)') });
    J(m, 'pump', 2, { mode: 'curve', speed: 100, nPumps: 1, state: 'on', curve: { x: [0, 0.05, 0.1, 0.2], y, xUnit: 'm³/s', yUnit: 'm', fit }, eff: { x: [], y: [], xUnit: 'm³/s', fit: '2' }, power: { x: [0, 0.1, 0.2], y: [50, 75, 100], xUnit: 'm³/s', yUnit: 'kW', fit: '2' }, inertia: q(10, 'kg·m²'), rpm: q(1750, 'rpm'),
      surge: { use: true, what: 'speed', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.01], v: [100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' } });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(5500, 'kPa(a)') });
    pipe(m, 1, 1, 2, 10, 0.3, 0.015, 1000); pipe(m, 2, 2, 3, 500, 0.3, 0.015, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.01, 3);
    const s = simulate(m).junctions[2].series;
    return { m: s.m, dH: s.dH };
  };
  const p2 = pumpCase('2', [70, 67.5, 60, 30]), p3 = pumpCase('3', [70, 67.499875, 59.999, 29.992]);
  const law = (p) => -1000 * (p.m[1] / 998.2) ** 2;
  check('5929e16-2 at 0 % the quadratic and the cubic fits follow −1000·Q² (the cubic gave −251.718 m and 62.695 kg/s)', near(p2.dH[1], law(p2), 1e-3) && near(p3.dH[1], law(p3), 0.05) && near(p3.m[1], p2.m[1], 0.05) && near(p3.dH[1], p2.dH[1], 0.01), `${f3(p2.dH[1])} m, ${f3(p2.m[1])} kg/s; ${f3(p3.dH[1])} m, ${f3(p3.m[1])} kg/s`);
  check('… at 100 % both fits stay on their curve', near(p2.dH[0], p3.dH[0], 0.01) && near(p2.m[0], p3.m[0], 0.05), `${f3(p2.dH[0])} / ${f3(p3.dH[0])} m`);

  // item 3: 1200 m of 500 mm, a 1200 m/s, a closure at 1.31 s; Δt 0.1 s, a duration of 1.35 s or 0.0225 min
  const durCase = (dur) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(0.19634954085, 'm³/s'), dir: 'out', surge: relClose(1.31) });
    pipe(m, 1, 1, 2, 1200, 0.5, 0, 1200);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.1, 1); m.solution.surge.duration = dur;
    const r = simulate(m), P = r.pipes[1].series.P;
    return { steps: r.times.length - 1, end: r.times[r.times.length - 1], pmax: Math.max(...P[P.length - 1]) };
  };
  const ds = durCase(q(1.35, 's')), dm = durCase(q(0.0225, 'min'));
  check('5929e16-3 a duration of 1.35 s or 0.0225 min: 14 steps to 1.4 s, the same peak (0.0225 min gave 13 steps and 2000 kPa(a))', ds.steps === 14 && dm.steps === 14 && near(dm.end, 1.4, 1e-9) && near(kPa(dm.pmax), 3197.84, 0.01) && dm.pmax === ds.pmax, `${dm.steps} steps, ${f3(kPa(dm.pmax))} kPa(a)`);
  const N = SG.network.stepsOf;
  check('… a duration clearly below or above a half keeps its rounding', N(1.3499, 0.1) === 13 && N(1.3501, 0.1) === 14 && N(1.35, 0.1) === 14 && N(0.1, 0.1) === 2, [N(1.3499, 0.1), N(1.3501, 0.1)].join(','));

  // item 5: 129.2 m of 500 mm, a 800 m/s, Δt 0.019 s: T/Δt = 8.5
  const lenCase = (L, u) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(0.19634954085, 'm³/s'), dir: 'out', surge: closure() });
    const p = pipe(m, 1, 1, 2, L, 0.5, 0, 800); p.length = q(L, u);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.019, 1.9);
    const r = simulate(m), P = r.pipes[1];
    return { n: P.stations[P.stations.length - 1], end: P.series.P[P.series.P.length - 1] };
  };
  const lm = lenCase(129.2, 'm'), lk = lenCase(0.1292, 'km');
  check('5929e16-5 129.2 m or 0.1292 km: 9 sections and the same series (8 in m, 9 in km before)', lm.n === 9 && lk.n === 9 && lm.end.length === lk.end.length && [...lm.end].every((v, i) => near(v, lk.end[i], 1e-9 * Math.abs(v))), `${lm.n} / ${lk.n}`);
  const sec = (T) => SG.sectioning.section([{ id: 1, L: T * 800, a: 800 }], { mode: 'given', dt: 1, limit: 1, ncMin: 1, ncMax: 100 }).pipes[0].n;
  check('… a travel time clearly below or above a half keeps its sections', sec(8.4999) === 8 && sec(8.5001) === 9 && sec(8.5) === 9, [sec(8.4999), sec(8.5001)].join(','));

  // the TODO: a point force at 65.7 m of a pipe of 73 m and 10 sections (station 4.5)
  const forceCase = (x, u) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(0.19634954085, 'm³/s'), dir: 'out', surge: closure() });
    pipe(m, 1, 1, 2, 73, 0.5, 0, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.0146, 0.73);
    m.solution.surge.forces = [{ name: 'pt', kind: 'point', a: { pipe: 1, x: q(x, u) }, ambient: 'atm' }];
    const f = simulate(m).forces[0];
    return { i: f.a.i, s: [...f.series] };
  };
  const fm = forceCase(65.7, 'm'), fk = forceCase(0.0657, 'km');
  check('5929e16 TODO a point force at 65.7 m or 0.0657 km: station 5 and the same forces (568.8 kN; station 4 and 372.902 kN in km before)', fm.i === 5 && fk.i === 5 && JSON.stringify(fm.s) === JSON.stringify(fk.s) && near(fk.s[1] / 1e3, 568.8, 0.01), `${fm.i} / ${fk.i}, ${f3(fk.s[1] / 1e3)} kN`);
  const st = SG.forces.stationOf;
  check('… a distance clearly below or above a half keeps its station', st(4.4999, 10, 10) === 4 && st(4.5001, 10, 10) === 5 && st(4.5, 10, 10) === 5 && st(-1, 10, 10) === 0 && st(11, 10, 10) === 10);

  // item 4: the reference (1200 m of 500 mm from a reservoir) and a short pipe P3 behind a closed pipe, isolated
  const isoCase = (L3, closed = true) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(0.19634954085, 'm³/s'), dir: 'out', surge: closure() });
    pipe(m, 1, 1, 2, 1200, 0.5, 0, 1200);
    if (L3) { J(m, 'branch', 3, {}); J(m, 'flow', 4, { Q: q(0, 'L/s'), dir: 'out' }); pipe(m, 2, 1, 3, 10, 0.1, 0.02, 1200).closed = closed; pipe(m, 3, 3, 4, L3, 0.1, 0.02, 1200); }
    for (const j of m.junctions) j.pipeK = {};
    Object.assign(m.solution.surge, { dtMode: 'auto', duration: q(600, 's') });
    const eff = M.effective(m, 'base'), size = SG.network.sizeOf(eff), r = run5(m);
    return { size: size && `${size.stations}×${size.steps}`, r, P: r.ok ? JSON.stringify([...r.pipes[1].series.P[1]].slice(0, 50)) : '' };
  };
  const ref = isoCase(null), i1 = isoCase(1), i05 = isoCase(0.5);
  check('5929e16-4 a short pipe isolated behind a closed one: the forecast and the run are those of the reference (1203×720000 and 2403×1440000, refused, before)', ref.size === '2×600' && i1.size === ref.size && i05.size === ref.size && i1.r.ok && i05.r.ok && i05.r.dt === ref.r.dt && i05.P === ref.P && i1.P === ref.P, `${i1.size} ${i05.size}`);
  const open = isoCase(0.5, false);
  check('… the same pipe joined to the network counts, and the limit of the size still refuses the run', open.r.invalid === true && open.size !== ref.size, open.size);
}

// Review of d7189cc, items 1, 4 and 5: a connection by depth follows the level of an infinite reservoir; a surge tank
// with its level given starts from the flow of the steady state; the automatic step gives an infinite pipe its 2 sections
console.log('\nReview of d7189cc: depth connections, the first balance of a surge tank and the sections of an infinite pipe');
{
  const made = [];
  const mk = SG.boundaries.make;
  SG.boundaries.make = (...a) => { const b = mk(...a); made.push(b); return b; };
  const res = (by, stepped) => {
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(stepped ? 10 : 5, 'm'), surfP: q(1000, 'kPa(a)'), connBy: by });
    J(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(1, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    for (const j of m.junctions) j.pipeK = {};
    m.junctions[0].pipeK = { 1: by === 'depth' ? { depth: q(2, 'm') } : { elev: q(8, 'm') } };
    if (stepped) m.junctions[0].surge = { use: true, what: 'level', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1], v: [10, 5], tUnit: 's', vUnit: 'm' }], repeat: false, interp: 'step' };
    control(m, 0.1, 0.4, { cavitation: 'none' });
    made.length = 0;
    const r = simulate(m), b = made.find((x) => x.jid === 1);
    return { m: [...seriesOf(r, 1, 0, 'mD')], P: [...seriesOf(r, 1, 0, 'P')].map(kPa), pt: b.ports[0] };
  };
  const d = res('depth', true), d5 = res('depth', false), e = res('elevation', true);
  SG.boundaries.make = mk;
  // (the head of the end is that of the surface: the pressure of the station of the MOC, which keeps its elevation, falls
  // by ρg·5 m with the level; review of b26d626, item 2, where it stayed at the old level)
  const drop = d.P[1] - d.P[0], want = -998.2 * 9.80665 * 5 / 1e3;
  check('d7189cc-1 a depth of 2 m under a level stepped from 10 to 5 m: joined at 3 m, never dry (it ran dry at 8 m before), and the end feels the 5 m fall of the head', d.pt.zJoint === 3 && !d.pt.dry && d.m.every((x) => x > 0.5) && near(drop, want, 1e-3), `${d.m.map((x) => x.toFixed(4)).join(' ')} kg/s, ${f3(drop)} kPa`);
  check('… an end fixed at 8 m still runs dry after the step', e.pt.zEnd === 8 && e.pt.dry && near(e.m[0], 0.9982, 1e-4) && e.m.slice(1).every((x) => x === 0), e.m.map((x) => x.toFixed(4)).join(' '));

  const tank = (dir, level) => {
    const m = base();
    J(m, 'surgeTank', 1, Object.assign({ elevation: q(0, 'm'), shape: 'constant', area: q(0.02, 'm²'), bottom: q(0, 'm'), height: q(2, 'm'), oneWay: false, orifice: false, riser: false }, level === 'given' ? { level: 'given', liquidElev: q(0.2, 'm') } : { level: 'steady' }));
    J(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir });
    pipe(m, 1, 1, 2, 100, 0.3, 0.02, 1000);
    // in equilibrium a reservoir feeds the network through the node of the tank
    if (level !== 'given') { J(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(101.325, 'kPa(a)') }); pipe(m, 2, 3, 1, 100, 0.3, 0.02, 1000); }
    control(m, 0.1, 0.2, { cavitation: 'none' });
    const r = simulate(m), mD = [...seriesOf(r, 1, 0, 'mD')], lv = [...jSeries(r, 1, 'level')], mt = [...jSeries(r, 1, 'mt')];
    // the level by the trapezoid of the flows into the tank (the end of the pipe at station 0 takes −mD from it)
    let z = lv[0], worst = 0;
    for (let k = 1; k < lv.length; k++) { z += 0.1 / 2 * (-mD[k] - mD[k - 1]) / 998.2 / 0.02; worst = Math.max(worst, Math.abs(z - lv[k])); }
    return { mD, lv, mt, worst };
  };
  const out = tank('out', 'given'), inn = tank('in', 'given'), eq = tank('out', 'steady');
  check('d7189cc-4 a surge tank with its level given, emptying: its first flow that of the steady state (−9.982 kg/s, 0 before) and its level the trapezoid of the flows (0.150086 m at 0.1 s; 0.17504 m before)', near(out.mt[0], -9.982, 1e-6) && near(out.lv[1], 0.150086, 1e-6) && out.worst < 1e-12 && out.mt.every((x, i) => near(x, -out.mD[i], 1e-9)), `${out.mt[0].toFixed(3)} kg/s, ${out.lv[1].toFixed(6)} m`);
  check('… filling: +9.982 kg/s and 0.249914 m at 0.1 s', near(inn.mt[0], 9.982, 1e-6) && near(inn.lv[1], 0.249914, 1e-6) && inn.worst < 1e-12, `${inn.mt[0].toFixed(3)} kg/s, ${inn.lv[1].toFixed(6)} m`);
  check('… a tank in equilibrium on a pipeline starts from no flow and stays at rest', eq.mt.every((x) => Math.abs(x) < 1e-9) && eq.lv.every((x) => near(x, eq.lv[0], 1e-12)), eq.lv.map((x) => x.toFixed(6)).join(' '));

  const inf = (given) => {
    const m = base();
    J(m, 'pressure', 1, { P: q(2000, 'kPa(a)'), ptype: 'stagnation', surgeSpecial: 'infinitePipe' });
    J(m, 'flow', 2, { Q: q(area(0.5), 'm³/s'), dir: 'out', surge: closure() });
    pipe(m, 1, 1, 2, given ? 120 : 1200, 0.5, 0, 1200);
    m.solution.surge.duration = q(10, 's');
    if (given) control(m, 0.1, 1);
    const eff = M.effective(m, 'base'), sz = SG.network.sizeOf(eff), r = SG.run(eff);
    return { sz, r, pmax: r.ok ? Math.max(...r.extremes.pipes[1].Pmax) : NaN };
  };
  const a = inf(false), g1 = inf(true);
  check('d7189cc-5 an infinite pipe with the automatic step: 2 sections without variance, the forecast of the run, and the run to 10 s at 3197.840 kPa(a) (refused with 1 section before)', a.r.ok && a.r.pipes[1].n === 2 && a.sz.sec.pipes[0].n === 2 && a.sz.sec.worst === 0 && a.sz.dt === a.r.dt && a.sz.steps === a.r.times.length - 1 && near(kPa(a.pmax), 3197.840, 0.001), a.r.ok ? `${a.r.pipes[1].n} sections, ${f3(kPa(a.pmax))} kPa(a)` : a.r.errors[0]);
  check('… a step given that leaves 1 section is still refused', !g1.r.ok && /2 sections/.test(g1.r.errors[0] || ''), g1.r.errors[0] || '');
}

// Review of d7189cc, its TODO: a list of output stations of a pipe that its sections no longer have after the step changed
console.log('\nReview of d7189cc, TODO: output stations past the last one of a pipe');
{
  const mk = (dt, list) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(area(0.5), 'm³/s'), dir: 'out', surge: closure() });
    const p = pipe(m, 1, 1, 2, 1200, 0.5, 0, 1200);
    p.surge.stations = list;
    control(m, dt, 10);
    return m;
  };
  const lst = (m) => { const eff = M.effective(m, 'base'); return { L: SG.inputs.listOf(eff, eff.pipes[0]), miss: SG.inputs.checkPipe(eff, eff.pipes[0]), v: M.validate(eff) }; };
  const a = lst(mk(0.1, [4])), b = lst(mk(0.5, [4])), c = lst(mk(0.5, [1, 4]));
  const ra = simulate(mk(0.1, [4]));
  check('d7189cc TODO a list [4] with 10 sections records station 4 and passes the checklist', a.L.n === 10 && !a.L.gone.length && a.L.kept.join() === '4' && !a.miss.length && a.v.ok && ra.pipes[1].stations.join() === '4');
  check('… with 2 sections the checklist names the station gone and the run would record 0 and 2 (it passed in silence before)', b.L.n === 2 && b.L.gone.join() === '4' && b.L.kept.join() === '0,2' && b.miss.includes('stationsGone') && !b.v.ok, `${b.miss.join()}; kept ${b.L.kept.join()}`);
  check('… a list with a station left records it, and still names the one gone', c.L.kept.join() === '1' && c.L.gone.join() === '4' && c.miss.includes('stationsGone'));
}

// Own review of ba5b909, item 1: a surge tank with a given level has its orifice, the friction of its riser and its one-way
// check in the steady state too, so the water hammer starts from a state that holds
console.log('\nOwn review of ba5b909, item 1: a surge tank with a given level and its connection');
{
  const mk = (lvl, more) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(50, 'm') });
    J(m, 'surgeTank', 2, Object.assign({ level: 'given', liquidElev: q(lvl, 'm'), area: q(10, 'm²'), CdAin: q(0.005, 'm²'), CdAout: q(0.005, 'm²'), riserL: q(5, 'm'), riserD: q(0.1, 'm'), riserF: 0.02 }, more));
    J(m, 'reservoir', 3, { liquidElev: q(5, 'm') });
    pipe(m, 1, 1, 2, 500, 0.2, 0.015, 1000);
    pipe(m, 2, 2, 3, 500, 0.2, 0.015, 1000);
    control(m, 0.01, 1, { cavitation: 'none' });
    return m;
  };
  // the largest change of the pressure of the node over the run that the level of the tank does not explain (a tank that
  // feeds the network or takes from it moves its level), relative to the pressure at the start
  const drift = (r) => { const s = r.junctions[2].series, P = s.P, z = s.level, k = r.env.rho * r.env.g; return Math.max(...[...P].map((x, i) => Math.abs(x - P[0] - k * (z[i] - z[0])))) / P[0]; };
  const st = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const rho = 998.2, Pt = 101325 + rho * 9.80665 * 30, kOut = 1 / (2 * rho * 0.005 * 0.005);
  const so = st(mk(30, { orifice: true })), mo = -so.junctions[2].net;
  check('ba5b909-1 the orifice in the steady state: the node at the tank pressure less the loss of the outflow, the level the one given', so.ok && mo < 0 && Math.abs(so.junctions[2].P0in - (Pt - kOut * mo * mo)) < 1e-6 * Pt && so.junctions[2].level === 30, `${f3(kPa(so.junctions[2].P0in))} kPa(a), ${f3(-mo)} kg/s out of the tank`);
  const ro = simulate(mk(30, { orifice: true }));
  check('… and the run holds it (refused as an artificial transient before; what is left is the loss of the flow that the falling level slows)', drift(ro) < 1e-5, drift(ro).toExponential(2));
  const rr = simulate(mk(30, { riser: true }));
  check('… the friction of a riser: the run holds the steady state (the pressure fell 1e-3 of itself in the first 0.02 s before)', drift(rr) < 1e-5, drift(rr).toExponential(2));
  const s1 = st(mk(20, { oneWay: true }));
  check('… one-way, the liquid would go in: the check shuts in the steady state, the tank takes nothing', s1.ok && Math.abs(s1.junctions[2].net) < 1e-9 && s1.states[2] === 'shut', `${f3(kPa(s1.junctions[2].P0in))} kPa(a), state ${s1.states[2]}`);
  const r1 = simulate(mk(20, { oneWay: true }));
  check('… and the run holds it (a false water hammer from 297 to 890 kPa(a) before)', drift(r1) < 1e-9, drift(r1).toExponential(2));
  const s2 = st(mk(30, { oneWay: true })), r2 = simulate(mk(30, { oneWay: true }));
  check('… one-way, feeding the network: open, and the run holds it', s2.states[2] === 'open' && s2.junctions[2].net > 0 && drift(r2) < 1e-9, drift(r2).toExponential(2));
  const s3 = st(mk(30, {}));
  check('… without a connection it is still a fixed pressure', Math.abs(s3.junctions[2].P0in - Pt) < 1e-6);
}

// Own review of ba5b909, item 2: the gas cavities with an exit valve of K = 0, whose discharge fixes the pressure of its node
console.log('\nOwn review of ba5b909, item 2: gas cavities at an exit valve without a loss');
{
  const mk = (K, ev) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(40, 'm') });
    J(m, 'exitvalve', 2, { Pout: q(1, 'kgf/cm²(g)'), lossModel: 'K', K, surge: ev ? { use: true, what: 'K', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.5], v: [K, 1e4], tUnit: 's', vUnit: '' }], repeat: false, interp: 'linear' } : undefined });
    pipe(m, 1, 1, 2, 1000, 0.2, 0.015, 1000);
    control(m, 0.01, 3, { cavitation: 'dgcm' });
    return m;
  };
  const r0 = SG.run(M.effective(mk(0, false), 'base'));
  const P = r0.ok ? r0.junctions[2].series.P : [];
  check('ba5b909-2 an exit valve of K = 0 with the gas cavities: the run holds the steady state (refused as an artificial transient before)', r0.ok && Math.max(...[...P].map((x) => Math.abs(x - P[0]))) < 1e-9 * P[0], r0.ok ? '' : r0.errors[0]);
  const a = simulate(mk(0, true)), b = simulate(mk(1e-6, true));
  const pm = (r) => Math.max(...r.extremes.pipes[1].pmax);
  check('… closing from K = 0: the peak of K = 10⁻⁶ within 0.01 %', Math.abs(pm(a) - pm(b)) <= 1e-4 * pm(b), `${f3(kPa(pm(a)))} / ${f3(kPa(pm(b)))} kPa(a)`);
}

// ---------- review of b26d626, block 1: the start and the boundaries of the water hammer
console.log('\nReview of b26d626, block 1');
const evTimes = (r) => (r.log || []).filter((e) => e.kind === 'event').map((e) => e.t);
{
  // item 2: a connection by depth to a reservoir whose level falls 5 m
  const mk = (conn, table) => {
    const m = base();
    const j1 = J(m, 'reservoir', 1, { liquidElev: q(10, 'm'), surfP: q(1000, 'kPa(a)') });
    const j2 = J(m, 'reservoir', 2, { liquidElev: q(10, 'm'), surfP: q(1000, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    if (conn === 'depth') { j1.connBy = 'depth'; j1.pipeK = { 1: { depth: q(2, 'm'), in: 0, out: 0 } }; } else { j1.connBy = 'elevation'; j1.pipeK = { 1: { elev: q(3, 'm'), in: 0, out: 0 } }; }
    j2.pipeK = { 1: { elev: q(0, 'm'), in: 0, out: 0 } };
    control(m, 0.1, 100, { cavitation: 'none' });
    if (table) j1.surge = { use: true, what: 'level', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1], v: [10, 5], tUnit: 's', vUnit: 'm' }], repeat: false, interp: 'step' };
    return m;
  };
  const end = (r) => { const a = r.pipes[1].series.mU[0]; return a[a.length - 1]; };
  const a = simulate(mk('depth', true)), b = simulate(mk('elev', true)), c = simulate(mk('depth', false));
  check('b26d626-2 a level falling from 10 to 5 m with a connection by depth: the flow of the 5 m head (none before)', near(end(a), -17.3601, 1e-3) && near(end(a), end(b), 1e-6), `${end(a).toFixed(4)} / ${end(b).toFixed(4)} kg/s`);
  check('… equal levels stay at rest', Math.abs(end(c)) < 1e-6, end(c).toExponential(2));
}
{
  // item 35: a condition on the surface pressure and one on the stagnation pressure of the same reservoir
  const mk = (cond) => {
    const m = base();
    const j1 = J(m, 'reservoir', 1, { elevation: q(1, 'm'), liquidElev: q(1.5, 'm'), surfP: q(3000, 'kPa(a)'), pipeK: { 1: { elev: q(1, 'm'), in: 0, out: 0 } } });
    const j2 = J(m, 'flow', 2, { elevation: q(1, 'm'), Q: q(10, 'L/s'), dir: 'out', pipeK: {} });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    j1.surge = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1], v: [3001, 3001], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    j2.surge = { use: true, what: 'Q', basis: 'relative', start: 'single', when: [cond], tables: [{ t: [0, 0.001], v: [100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' };
    control(m, 0.01, 0.04, { cavitation: 'none' });
    return m;
  };
  const a = simulate(mk({ q: 'surfP', obj: 'j:1', op: '>', value: q(3000.5, 'kPa(a)') }));
  const b = simulate(mk({ q: 'pStag', obj: 'j:1', end: 'in', op: '>', value: q(3000.5, 'kPa(a)') }));
  const same = [...a.junctions[2].series.P].every((x, i) => near(x, b.junctions[2].series.P[i], 1e-6));
  check('b26d626-35 a surface pressure crossing at 0.01 s fires at 0.01 s, as the stagnation pressure (0 s before)', evTimes(a)[0] === 0.01 && evTimes(b)[0] === 0.01 && same, `${evTimes(a)} / ${evTimes(b)}`);
}
const tankNet = (closed, area, level, dur) => {
  const m = base();
  J(m, 'reservoir', 1, { elevation: q(1, 'm'), liquidElev: q(level, 'm'), surfP: q(3000, 'kPa(a)'), pipeK: { 1: { elev: q(1, 'm'), in: 0, out: 0 } },
    tank: Object.assign({ model: closed ? 'closed' : 'open', bottom: q(0, 'm'), height: q(2, 'm'), shape: 'constant', area: q(area, 'm²') }, closed ? { gas: { n: 1, pMax: q(null, 'kPa(a)'), pMin: q(null, 'kPa(a)') } } : {}) });
  J(m, 'flow', 2, { elevation: q(1, 'm'), Q: q(10, 'L/s'), dir: 'out', pipeK: {} });
  pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
  control(m, 0.01, dur, { cavitation: 'none' });
  return m;
};
{
  // item 36: the surface uncovers the connection within a step
  for (const lv of [1.0132, 1.0133]) {
    const r = simulate(tankNet(false, 0.02, lv, 0.05)), o = r.junctions[1];
    const L = o.series.level, N = o.series.net;
    let worst = 0;
    for (let i = 1; i < r.times.length; i++) worst = Math.max(worst, Math.abs((L[i - 1] - L[i]) * 0.02 - (N[i - 1] + N[i]) / 2 / 998.2 * 0.01));
    check(`b26d626-36 level ${lv} m: the volume of each step is the trapezoid of its flows`, worst < 1e-9, `${(worst * 1e3).toExponential(2)} L`);
  }
  const p3 = (lv) => { const r = simulate(tankNet(false, 0.02, lv, 0.05)); return r.pipes[1].series.P[0][3]; };
  check('… the pressure at the end at 0.03 s no longer jumps by 1.27 MPa with 0.1 mm more of level', Math.abs(p3(1.0132) - p3(1.0133)) < 1e5, `${f3(kPa(p3(1.0132)))} / ${f3(kPa(p3(1.0133)))} kPa(a)`);
}
{
  // item 37: a closed tank with 10 L of gas
  const r = SG.run(M.effective(tankNet(true, 1, 1.99, 0.04), 'base'));
  check('b26d626-37 a closed tank with 10 L of gas runs (refused at 0 s before): 2970.636 kPa(a) at 0.01 s', r.ok && near(r.junctions[1].series.P[1] / 1e3, 2970.636, 1e-3), r.ok ? f3(kPa(r.junctions[1].series.P[1])) : r.errors[0]);
}
{
  // item 10: a relief valve with a table of its opening started by an event, against the same opening by the clock
  const mk = (byEvent) => {
    const m = base();
    const j1 = J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
    const j2 = J(m, 'reliefValve', 2, { Pset: q(600, 'kPa(a)'), Pfull: q(700, 'kPa(a)'), Pext: q(101.325, 'kPa(a)'), lossModel: 'CdA', CdA: q(2, 'cm²'), pipeK: {} });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    j1.surge = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1], v: [500, 800], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    j2.surge = byEvent
      ? { use: true, what: 'open', basis: 'absolute', start: 'single', when: [{ q: 'time', op: '>=', value: q(0.6, 's') }], tables: [{ t: [0, 0.1], v: [0, 100], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' }
      : { use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.7], v: [0, 100], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' };
    control(m, 0.1, 1, { cavitation: 'none' });
    return m;
  };
  const a = simulate(mk(true)), b = simulate(mk(false));
  const ser = (r, f) => [...r.junctions[2].series[f]];
  const same = ['P', 'mr', 'x'].every((f) => ser(a, f).every((x, i) => near(x, ser(b, f)[i], 1e-6 * Math.max(1, Math.abs(x)))));
  check('b26d626-10 a pilot valve waits for its event closed (52.77 % open at 0.2 s before): the series of the clock', same, `P(0.2 s) ${f3(kPa(ser(a, 'P')[2]))} / ${f3(kPa(ser(b, 'P')[2]))} kPa(a)`);
}
{
  // item 12: a pressure reducing valve open by its special condition, from rest
  const mk = (kind, Q0) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    if (kind === 'prv') J(m, 'control', 2, { ctype: 'PRV', setP: q(1500, 'kPa(a)'), special: 'open', kOpen: 1 });
    else J(m, 'valve', 2, { lossModel: 'K', K: 1 });
    const j3 = J(m, 'flow', 3, { Q: q(Q0, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    j3.surge = { use: true, what: 'Q', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1], v: [Q0, 2], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' };
    control(m, 0.1, 1, { cavitation: 'none' });
    return m;
  };
  const a = simulate(mk('prv', 0)), b = simulate(mk('valve', 0));
  const m2 = (r) => r.pipes[2].series.mU[0][2], p9 = (r) => r.junctions[3].series.P[9];
  check('b26d626-12 a reducing valve open by its special condition, from rest: the series of a valve of K 1 (no flow before)', near(m2(a), m2(b), 1e-9) && near(p9(a), p9(b), 1e-3) && near(m2(a), 1.9937, 1e-4), `${m2(a).toFixed(4)} kg/s, ${f3(kPa(p9(a)))} / ${f3(kPa(p9(b)))} kPa(a)`);
}
{
  // item 21: an ideal PDCV with the flow against its drawing, its opening watched by a condition
  const mk = (rev, thr) => {
    const m = base();
    const j1 = J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(rev ? 500 : 800, 'kPa(a)') });
    J(m, 'control', 2, { ctype: 'PDCV', setDP: q(rev ? -100 : 100, 'kPa'), kOpen: 0, alwaysControl: false, surgeControl: 'ideal', char: 'linear', CvMax: 1000 });
    const j3 = J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(rev ? 800 : 500, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    const low = rev ? j1 : j3;
    low.surge = { use: true, what: 'surfP', basis: 'absolute', start: 'single', when: [{ q: 'opening', obj: 'j:2', op: '>', value: q(thr, '%') }], tables: [{ t: [0, 0.1], v: [500, 600], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    control(m, 0.1, 0.5, { cavitation: 'none' });
    return m;
  };
  const a = simulate(mk(true, 50)), b = simulate(mk(false, 50));
  const x0 = (r) => r.junctions[2].series.x[0];
  check('b26d626-21 an ideal PDCV with a reverse flow opens 10.342 % (100 % before), no event at 50 %', near(x0(a), 10.342, 1e-3) && near(x0(b), 10.342, 1e-3) && !evTimes(a).length && !evTimes(b).length, `${x0(a).toFixed(4)} / ${x0(b).toFixed(4)} %`);
  const c = simulate(mk(true, 5)), d = simulate(mk(false, 5));
  check('… with 5 % the event fires in both', evTimes(c).length === 1 && evTimes(d).length === 1);
}
{
  // item 14: a pump sizing a flow, its speed watched by a condition
  const mk = (cond) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
    J(m, 'pump', 2, { mode: 'fixedFlow', fixedFlow: q(10, 'L/s'), state: 'on' });
    const j3 = J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    j3.surge = { use: true, what: 'surfP', basis: 'absolute', start: 'single', when: [cond], tables: [{ t: [0, 0.1], v: [700, 900], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    control(m, 0.1, 1, { cavitation: 'none' });
    return m;
  };
  const r = simulate(mk({ q: 'pumpSpeed', obj: 'j:2', op: '<', value: q(1, '%') }));
  check('b26d626-14 a pump sizing a flow has no speed: a condition below 1 % does not fire (0 % fired it at 0 s before)', !evTimes(r).length && Number.isNaN(r.junctions[2].series.s[0]) && near(r.junctions[3].series.P[5], 700e3, 1), `events ${evTimes(r)}`);
}
{
  // item 24: an infinite pipe whose static pressure falls below the vapour pressure, on the static basis
  const mk = (P1) => {
    const m = base();
    J(m, 'pressure', 1, { elevation: q(10, 'm'), P: q(P1, 'kPa(a)'), ptype: 'stagnation', surgeSpecial: 'infinitePipe', pipeK: {} });
    const Q0 = area(0.1) * 10 * 1000;
    const j2 = J(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(Q0, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.1, 0, 1000);
    j2.surge = { use: true, what: 'Q', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.05], v: [Q0, Q0 * 10.009 / 10], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' };
    control(m, 0.05, 0.5, { cavitation: 'dvcm', cavBasis: 'static' });
    return m;
  };
  const warned = (r) => (r.warnings || []).some((w) => /infinite/i.test(w.key || '') || /infinite/i.test(w.text || ''));
  const a = simulate(mk(60)), b = simulate(mk(62));
  check('b26d626-24 an infinite pipe below the vapour pressure on the static basis warns (60 kPa), not at 62 kPa', warned(a) && !warned(b));
}
{
  // TODO: a pressure below the vapour pressure at the start
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(96, 'kPa(a)') });
  J(m, 'flow', 2, { Q: q(area(0.1) * 3 * 1000, 'L/s'), dir: 'out' });
  pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
  control(m, 0.01, 0.02, { cavitation: 'none', cavBasis: 'static' });
  const r = SG.run(M.effective(m, 'base'));
  const w = r.ok && r.warnings.find((x) => x.key === 'surge.warn.belowVapor');
  check('b26d626 TODO a pressure below the vapour pressure at the start: pipe 1, station 10, at 0 s (0.01 s before)', !!w && w.params.t === 0 && w.params.i === 10);
}
{
  // TODO: a run stopped between two records keeps its last state
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(600, 'kPa(a)') });
  J(m, 'flow', 2, { Q: q(area(0.1) * 3 * 1000, 'L/s'), dir: 'out', surge: closure() });
  pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
  control(m, 0.01, 1.2, { cavitation: 'dvcm', cavBasis: 'static', saveEvery: 50 });
  for (const j of m.junctions) j.pipeK = {};
  const job = SG.start(M.effective(m, 'base'));
  for (let k = 0; k < 23; k++) job.step(0);
  job.cancel();
  const r = job.result(), ts = [...r.times];
  check('… stopped at 0.23 s between records: samples at 0 and 0.23 s', ts.length === 2 && near(ts[1], 0.23, 1e-9), ts.join(' '));
}

// ---------- review of b26d626, block 2: limits within a step and the laws of the transient
console.log('\nReview of b26d626, block 2');
{
  // item 6: an air vessel of 9 L of gas, its smallest volume 8.9 L, under a step of 800 kPa
  const mk = (dt, min) => {
    const m = base();
    const j1 = J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, 'airVessel', 2, { n: 1.2, gasInit: 'given', Vg0: q(9, 'L'), vol: q(20, 'L'), vgMin: q(min, 'L'), shape: 'none' });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    for (const j of m.junctions) j.pipeK = {};
    j1.surge = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1], v: [1000, 1800], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    control(m, dt, 1, { cavitation: 'none' });
    return m;
  };
  for (const dt of [0.1, 0.01]) {
    const r = simulate(mk(dt, 8.9)), o = r.junctions[2].series;
    const Vg = [...o.Vg], mt = [...o.mt], Pg = [...o.Pg];
    let inflow = 0;
    for (let i = 1; i < Vg.length; i++) inflow += (mt[i - 1] + mt[i]) / 2 * dt / 998.2;
    const vmin = Math.min(...Vg), k = Vg.indexOf(vmin);
    check(`b26d626-6 Δt ${dt} s: the gas reaches 8.9 L (it stayed at 9 L before), the liquid in is the volume the gas lost, and the gas follows P·V^1.2`, near(vmin, 8.9e-3, 1e-12) && near(inflow, Vg[0] - Vg[Vg.length - 1], 1e-12) && near(Pg[k], 1000e3 * Math.pow(9 / 8.9, 1.2), 1), `${(vmin * 1e3).toFixed(6)} L, ${(inflow * 1e3).toFixed(6)} L in, ${((Vg[0] - Vg[Vg.length - 1]) * 1e3).toFixed(6)} L lost, ${f3(kPa(Pg[k]))} kPa(a)`);
  }
}

{
  // item 5: a component whose fitted curve, beyond its last point, turns into a gain as the demand grows
  const mk = (Qend) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(3000, 'kPa(a)') });
    J(m, 'generic', 2, { genModel: 'curve', curve: { x: [0, 1, 2], y: [0, 15, 20], xUnit: 'L/s', yUnit: 'kPa', fit: '2' } });
    const j3 = J(m, 'flow', 3, { Q: q(1, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    for (const j of m.junctions) j.pipeK = {};
    j3.surge = { use: true, what: 'Q', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 10, 12], v: [1, Qend, Qend], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'linear' };
    control(m, 0.1, 12, { cavitation: 'none' });
    return m;
  };
  const r = SG.run(M.effective(mk(5), 'base'));
  const st = r.stopped || {};
  check('b26d626-5 the extrapolated curve turns into a gain: the run stops there naming J2 (it went on to 12 s before)', st.reason === 'error' && st.t < 10 && /J2/.test((st.errors || [])[0] || ''), `${st.t} s: ${(st.errors || [])[0]}`);
  const c = simulate(mk(3));
  check('… an extrapolation that still dissipates runs to the end', !c.stopped || c.stopped.reason !== 'error');
}

{
  // item 13: a curve of shaft power through three rising points, fitted by a parabola that goes below zero between them
  const mk = (fit) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, 'pump', 2, { mode: 'curve', state: 'on', speed: 100, rpm: q(1750, 'rpm'), inertia: q(10, 'kg·m²'),
      curve: { x: [0, 100, 200], y: [20, 15, 5], xUnit: 'L/s', yUnit: 'm', fit: '2' },
      power: { x: [0, 190, 200], y: [20, 25, 40], xUnit: 'L/s', yUnit: 'kW', fit },
      surge: { use: true, what: 'trip', start: 'time', when: [], at: q(0, 's') } });
    J(m, 'flow', 3, { Q: q(90, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.3, 0.015, 1000); pipe(m, 2, 2, 3, 100, 0.3, 0.015, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.1, 1, { cavitation: 'none' });
    return m;
  };
  const has = (m) => (M.validate(M.effective(m, 'base')).undef.get('j:2') || []).includes(PumpIt.i18n.t('surge.checklist.pump.powerNegative'));
  check('b26d626-13 a fit of the shaft power below zero within its points is a checklist item (the pump sped up to 106.97 % after its trip before)', has(mk('2')));
  const r = simulate(mk('xy'));
  check('… in straight lines it passes and the pump slows down', !has(mk('xy')) && near(r.junctions[2].series.s[5], 96.77, 0.01), `${r.junctions[2].series.s[5].toFixed(2)} % at 0.5 s`);
}

{
  // item 8: the static pressure of a vapour cavity on the static basis is the vapour pressure, with the flows of the step
  for (const v of [3, 1]) {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(600, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(area(0.1) * v * 1000, 'L/s'), dir: 'out', surge: closure() });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.01, 1.2, { cavitation: 'dvcm', cavBasis: 'static', psi: 0.5, stations: 'all' });
    const r = simulate(m), o = r.pipes[1];
    let worst = 0, n = 0;
    o.stations.forEach((i, s) => {
      if (i === 0 || i === 10 || !o.series.V) return;
      for (let k = 0; k < r.times.length; k++) {
        if (!(o.series.V[s][k] > 0)) continue;
        const mm = (o.series.mU[s][k] + o.series.mD[s][k]) / 2, Ps = o.series.P[s][k] - mm * mm / (2 * 998.2 * area(0.1) ** 2);
        worst = Math.max(worst, Math.abs(Ps - 2340)); n++;
      }
    });
    check(`b26d626-8 ${v} m/s: the static pressure of every inner cavity is the vapour pressure (4.097 kPa(a) at 3 m/s before)`, n > 0 && worst < 1e-6, `${n} samples, worst ${worst.toExponential(2)} Pa`);
  }
}

{
  // item 22: the exit of one pipe, drawn from the reservoir to the discharge and back
  const mk = (rev, two) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(5, 'L/s'), dir: 'out', surge: closure() });
    if (two) {
      J(m, 'branch', 3, {});
      if (rev) { pipe(m, 1, 3, 1, 50, 0.1, 0, 1000); pipe(m, 2, 2, 3, 50, 0.1, 0, 1000); } else { pipe(m, 1, 1, 3, 50, 0.1, 0, 1000); pipe(m, 2, 3, 2, 50, 0.1, 0, 1000); }
    } else if (rev) pipe(m, 1, 2, 1, 100, 0.1, 0, 1000); else pipe(m, 1, 1, 2, 100, 0.1, 0, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.01, 0.5, { cavitation: 'none' });
    const L = two ? 50 : 100, x0 = rev ? L : 0, bp = two ? 2 : 1;
    m.solution.surge.forces = [
      { name: 'exit', kind: 'exit', a: { pipe: 1, x: q(x0, 'm') }, b: { pipe: bp, x: q(0, 'm') }, ambient: 'atm' },
      { name: 'seg', kind: 'segment', a: { pipe: 1, x: q(x0, 'm') }, b: { pipe: bp, x: q(rev ? 0 : L, 'm') }, ambient: 'atm' },
    ];
    return m;
  };
  for (const two of [false, true]) {
    const r0 = simulate(mk(false, two)), r1 = simulate(mk(true, two));
    const [e0, s0] = r0.forces, [e1, s1] = r1.forces;
    const k = idx(r0, 0.01);
    const same = e0.series.every((v, i) => Math.abs(Math.abs(v) - Math.abs(e1.series[i])) < 1e-6 * Math.max(1, Math.abs(v)));
    check(`b26d626-22 ${two ? 'two pipes' : 'one pipe'}: the exit force of the pipe drawn from the discharge is that drawn from the reservoir (−3.177 N against +4989.411 N before), the closed jet equal to the segment`,
      same && near(Math.abs(e1.series[k]), Math.abs(s1.series[k]), 1e-6) && near(Math.abs(e0.series[k]), 4989.411, 0.001) && e1.b.i === 0 && e0.b.i > 0, `${e0.series[k].toFixed(3)} / ${e1.series[k].toFixed(3)} N, end ${e0.b.i} / ${e1.b.i}`);
  }
}

{
  // item 16: the static pressure beside a closed relief valve and an air valve without air is that of a branch
  const mk = (type, props) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(180, 'kPa(a)') });
    J(m, type, 2, props);
    J(m, 'flow', 3, { Q: q(78.53981634, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.1, 0, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.01, 0.5, { cavitation: 'none' });
    return m;
  };
  const Ps = (m) => { const r = simulate(m), o = r.junctions[2]; const k = idx(r, 0.1); return { v: o.series.Ps[k], f: o.fields }; };
  const br = Ps(mk('branch', {}));
  const rv = Ps(mk('reliefValve', { Pset: q(300, 'kPa(a)'), Pfull: q(350, 'kPa(a)') }));
  const av = Ps(mk('airValve', { avType: 'both', CdAin: q(5, 'cm²'), CdAout: q(5, 'cm²'), Tair: q(300, 'K') }));
  check('b26d626-16 the static pressure beside a closed relief valve and an air valve without air is that of a branch, 130.090 kPa(a) (180 kPa(a) before)', [br, rv, av].every((x) => near(kPa(x.v), 130.090, 0.001)), [br, rv, av].map((x) => f3(kPa(x.v))).join(' / '));
}

{
  // TODO: an air valve with a temperature of the air given at or below 0 K
  const mk = (T, u) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(180, 'kPa(a)') });
    J(m, 'airValve', 2, { avType: 'both', Tair: q(T, u) });
    J(m, 'flow', 3, { Q: q(10, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.1, 0, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.01, 0.5, { cavitation: 'none' });
    return m;
  };
  const has = (m) => (M.validate(M.effective(m, 'base')).undef.get('j:2') || []).includes(PumpIt.i18n.t('surge.checklist.device.Tair'));
  check('b26d626 TODO an air temperature of 0 K or −300 °C is a checklist item, 20 °C is not', has(mk(0, 'K')) && has(mk(-300, '°C')) && !has(mk(20, '°C')));
}

{
  // item 13: a shaft power below ρgQH at the start warns
  const mk = (kW) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, 'pump', 2, { mode: 'curve', state: 'on', speed: 100, rpm: q(1750, 'rpm'), inertia: q(10, 'kg·m²'),
      curve: { x: [0, 100, 200], y: [20, 15, 5], xUnit: 'L/s', yUnit: 'm', fit: '2' },
      power: { x: [0, 200], y: [kW, kW], xUnit: 'L/s', yUnit: 'kW', fit: 'xy' },
      surge: { use: true, what: 'trip', start: 'time', when: [], at: q(0, 's') } });
    J(m, 'flow', 3, { Q: q(90, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.3, 0.015, 1000); pipe(m, 2, 2, 3, 100, 0.3, 0.015, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.1, 0.2, { cavitation: 'none' });
    return m;
  };
  const warned = (kW) => simulate(mk(kW)).warnings.some((w) => w.key === 'surge.warn.powerBelowHydraulic');
  check('b26d626-13 a shaft power of 10 kW against about 14 kW given to the liquid warns; 30 kW does not', warned(10) && !warned(30));
}

{
  // item 20: a pump controlling the discharge pressure its own curve gives at 100 %, on a point of its data
  const mk = (mode, speed, setP) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
    J(m, 'pump', 2, { mode, state: 'on', speed, setP: q(setP, 'Pa(a)'),
      curve: { x: [90, 100, 110], y: [40, 38, 32], xUnit: 'L/s', yUnit: 'm', fit: '2' },
      eff: { x: [90, 100, 110], y: [75, 80, 75], xUnit: 'L/s', fit: '2' } });
    J(m, 'flow', 3, { Q: q(100, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.3, 0.015, 1000); pipe(m, 2, 2, 3, 100, 0.3, 0.015, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.1, 0.5, { cavitation: 'none' });
    return m;
  };
  const ref = simulate(mk('curve', 100, 0)), Pd = ref.steady.junctions[2].Pout;
  for (const s0 of [100, 80]) {
    const r = simulate(mk('controlDischarge', s0, Pd)), pr = r.steady.pumps[2];
    const dH = [...r.junctions[2].series.P2].map((x, i) => x - r.junctions[2].series.P1[i]);
    check(`b26d626-20 controlling the pressure it gives (speed typed ${s0} %): 100 %, 80 %, 46.498 kW, and the transient holds (unreachable above 300 % before)`, near(pr.speed, 100, 1e-6) && near(pr.eta, 0.8, 1e-9) && near(pr.Pshaft / 1e3, 46.498, 0.001) && dH.every((x) => near(x, dH[0], 1e-3)), `${pr.speed} %, ${pr.eta} %, ${(pr.Pshaft / 1e3).toFixed(3)} kW`);
  }
  const hi = PumpIt.solver.run(M.effective(mk('controlDischarge', 100, Pd + 3e6), 'base'));
  const tooHigh = PumpIt.i18n.t('junctions.pump.warn.speedTooHigh', { id: 2 });
  check('… a pressure 3 MPa higher is still out of reach', (hi.warnings || []).some((w) => w.text === tooHigh), (hi.warnings || []).map((w) => w.text).join(' | ').slice(0, 200));
}

{
  // item 23: an ideal PDCV, the four combinations of supply and sign of its drop: gain only where Q·ΔP < 0
  const mk = (p1, p3, dp) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(p1, 'kPa(a)') });
    J(m, 'control', 2, { ctype: 'PDCV', setDP: q(dp, 'kPa'), kOpen: 0, alwaysControl: false, char: 'linear', CvMax: 1000 });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(p3, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    for (const j of m.junctions) j.pipeK = {};
    return m;
  };
  const gainText = PumpIt.i18n.t('junctions.states.addingPressure');
  const rows = [];
  let ok = true;
  for (const [p1, p3] of [[500, 800], [800, 500]]) for (const dp of [100, -100]) {
    const r = PumpIt.solver.run(M.effective(mk(p1, p3, dp), 'base')), jr = r.valves[2];
    const gain = jr.m * jr.dP < 0, shown = jr.state === gainText, crit = r.warnings.some((w) => w.level === 'critical' && w.obj === 'j:2');
    ok = ok && gain === shown && gain === crit;
    rows.push(`${p1}/${p3} ${dp}: Q·ΔP ${(jr.Q * jr.dP / 1e3).toFixed(3)} kW ${shown ? 'gain' : 'drop'}`);
  }
  check('b26d626-23 a PDCV is said to add pressure exactly when Q·ΔP < 0 (by the sign of ΔP alone before)', ok, rows.join('; '));
}

{
  // item 4: a block removed in the base keeps the edits of a grandchild below a scenario that has the block of its own
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(10, 'm'), surfP: q(1000, 'kPa(a)') });
  J(m, 'flow', 2, { Q: q(20, 'L/s'), dir: 'out' });
  pipe(m, 1, 1, 2, 100, 0.05, 0.02, 1000);
  const block = (v2) => ({ use: true, what: 'level', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1], v: [10, v2], tUnit: 's', vUnit: 'm' }], repeat: false, interp: 'step' });
  const C = M.addScenario(m, 'base', 'C'), G = M.addScenario(m, C.id, 'G'), D = M.addScenario(m, 'base', 'D');
  M.setField(m, C.id, 'j:1', 'surge', block(8));
  const tg = M.clone(M.effValue(m, G.id, 'j:1', 'surge.tables')); tg[0].v[1] = 5;
  M.setField(m, G.id, 'j:1', 'surge.tables', tg);
  M.setField(m, 'base', 'j:1', 'surge', block(9));
  const td = M.clone(M.effValue(m, D.id, 'j:1', 'surge.tables')); td[0].v[1] = 7;
  M.setField(m, D.id, 'j:1', 'surge.tables', td);
  M.setField(m, 'base', 'j:1', 'surge', null);
  const last = (sid) => { const d = M.effValue(m, sid, 'j:1', 'surge'); return d && d.tables ? d.tables[0].v[1] : null; };
  check('b26d626-4 removing the block in the base keeps 8 m in C and its grandchild\'s 5 m (8 m before); D, which inherited it, loses its fragment', last(C.id) === 8 && last(G.id) === 5 && last(D.id) === null, `${last(C.id)} / ${last(G.id)} / ${last(D.id)}`);
}

console.log('\nTODO of the own review of ba5b909: a vapour cavity at a node with one pipe takes the loss of its end');
{
  // 300 m from 400 kPa(a) to an exit valve (K 1) into 0.5 kPa(a), a K of 5 at the end of the pipe; the reservoir falls to
  // 1 kPa(a) and the end of the pipe reaches the vapour pressure while the liquid still leaves: the junction side is the
  // cavity less the loss of the end at its flow (it took the cavity pressure itself, and discharged 15.74 kg/s for 6.43)
  const m = M.newModel();
  const r1 = Object.assign(M.newJunction('reservoir', 1, 0, 0), { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(400, 'kPa(a)') });
  const ev = Object.assign(M.newJunction('exitvalve', 2, 0, 0), { elevation: q(0, 'm'), lossModel: 'K', K: 1, Pout: q(0.5, 'kPa(a)'), pipeK: { 1: { kIn: 5, kOut: 5 } } });
  const p = Object.assign(M.newPipe(1, 1, 2), { length: q(300, 'm') });
  m.junctions = [r1, ev]; m.pipes = [p];
  r1.surge = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1, 0.3], v: [400e3, 400e3, 1e3], tUnit: 's', vUnit: 'Pa(a)' }], repeat: false, interp: 'linear' };
  m.solution.surge = Object.assign(SG.inputs.newControl(), { on: true, duration: q(14, 's'), cavitation: 'dvcm', friction: 'steady', dtMode: 'given', dt: q(0.005, 's') });
  p.surge = Object.assign({}, p.surge || {}, { wave: 'given', a: q(1000, 'm/s') });
  const r = SG.run(M.effective(m, 'base'));
  let nc = 0, worst = 0, qmax = 0;
  if (r.ok) {
    const s = r.pipes[1].series, n = s.P.length - 1, js = r.junctions[2].series, A = r.steady.pipes[1].A, rho = PumpIt.fluids.evaluate(m.system).rho;
    for (let k = 0; k < r.times.length; k++) {
      if (!(s.V[n][k] > 0)) continue;
      const qd = s.mD[n][k], loss = 5 * qd * Math.abs(qd) / (2 * rho * A * A);
      nc++; qmax = Math.max(qmax, Math.abs(qd));
      worst = Math.max(worst, Math.abs(s.P[n][k] - js.P[k] - loss) / Math.max(1, loss));
    }
  }
  check('a cavity at the end of the pipe: the junction side is the cavity less the loss of the end, at the flow it discharges', r.ok && nc > 100 && qmax > 5 && qmax < 7 && worst < 1e-6, `${nc} steps,${qmax.toFixed(3)} kg/s, ${worst.toExponential(2)}`);
}

console.log('\nOwn review of 1e610e6: a pump beyond zero flow, and a dry end in a cavity');
{
  // T8 driven by a table of its speed: the discharge reservoir (500 kPa(a)) pushes the flow back through the pump. Its
  // curve 70 − 1000·Q² keeps 1000·Q² as a loss below zero flow, so stopped the flow settles where the 35.754 m between the
  // reservoirs are 260.2·Q² in the pipes and 1000·Q² in the pump, −168.13 kg/s. Before, the stopped pump drove the reverse
  // flow without limit (pressures of 10¹⁰ Pa), and so did the curve carried below zero flow while it still turned
  const byTable = (to, ramp) => {
    const m = t8();
    m.junctions.find((x) => x.id === 2).surge = { use: true, what: 'speed', basis: 'absolute', start: 'time', when: [], tables: [{ t: ramp ? [0, ramp] : [0, 0.001], v: [100, to], tUnit: 's', vUnit: '%' }], repeat: false, interp: ramp ? 'linear' : 'step' };
    m.solution.surge.duration = q(30, 's');
    const r = simulate(m), sj = r.junctions[2].series, n = r.times.length;
    // the head of the law at every step that runs back: s²·70 + 1000·Q² (m)
    let worst = 0, back = 0;
    for (let i = 0; i < n; i++) {
      const Q = sj.m[i] / 998.2;
      if (!(Q < -1e-3)) continue;
      back++;
      worst = Math.max(worst, Math.abs(sj.dH[i] - ((sj.s[i] / 100) ** 2 * 70 + 1000 * Q * Q)));
    }
    const X = Object.values(r.extremes.pipes);
    const Pmax = Math.max(...X.flatMap((x) => [...x.Pmax])), mMax = Math.max(...X.flatMap((x) => [...x.mmax, ...x.mmin].map(Math.abs)));
    return { r, mEnd: sj.m[n - 1], worst, back, Pmax, mMax, warned: r.warnings.some((w) => w.key === 'surge.warn.pumpReverse') };
  };
  const at0 = byTable(0, 0), slow = byTable(0, 10), at10 = byTable(10, 0);
  const sum = (x) => `${x.mEnd.toFixed(3)} kg/s at 30 s, law within ${x.worst.toExponential(1)} m over ${x.back} steps, largest ${kPa(x.Pmax).toFixed(1)} kPa(a) and ${x.mMax.toFixed(1)} kg/s`;
  check('1e610e6-1 a pump stopped at once by its table: the flow goes back through its loss 1000·Q² and settles at −168.13 kg/s, no larger than the steady flow',
    near(at0.mEnd, -168.13, 0.02) && at0.back > 2000 && at0.worst < 1e-6 && at0.Pmax < 600e3 && at0.mMax < 170 && !at0.warned, sum(at0));
  check('… stopped over 10 s, the flow goes back while it still turns (a warning), with the head s²·70 + 1000·Q², and the run stays bounded',
    near(slow.mEnd, -168.13, 0.02) && slow.back > 2000 && slow.worst < 1e-6 && slow.Pmax < 600e3 && slow.mMax < 170 && slow.warned, sum(slow));
  check('… held at 10 %, the flow goes back through it at 0.7 + 1000·Q² m: −166.5 kg/s',
    near(at10.mEnd, -166.47, 0.02) && at10.worst < 1e-6 && at10.Pmax < 600e3 && at10.mMax < 170 && at10.warned, sum(at10));
}
{
  // J1 an infinite reservoir with its surface at 10 m and the pipe joined at 5 m, J2 at 0 m; 100 m, 100 mm, f = 0.02, a =
  // 1000 m/s, vapour cavities. The level of J1 falls to 4 m at 0.05 s, which leaves the end dry while the pipe draws from
  // it: the end closes, and the column that goes on to J2 leaves a vapour cavity there, at the vapour pressure (the closed
  // end went down to about −2.4 MPa before)
  const m = base();
  const j1 = J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(101.325, 'kPa(a)'), connBy: 'elevation', pipeK: { 1: { elev: q(5, 'm'), kIn: 0, kOut: 0 } } });
  J(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(101.325, 'kPa(a)'), pipeK: { 1: { elev: q(0, 'm'), kIn: 0, kOut: 0 } } });
  pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
  j1.surge = { use: true, what: 'level', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.05], v: [10, 4], tUnit: 's', vUnit: 'm' }], repeat: false, interp: 'step' };
  control(m, 0.005, 1, { cavitation: 'dvcm', stations: 'all' });
  const r = simulate(m), s = r.pipes[1], k0 = s.stations.indexOf(0);
  const P0 = s.series.P[k0], V0 = s.series.V[k0], into = s.series.mU[k0];
  const cav = [...V0].filter((v) => v > 0).length, lowest = Math.min(...P0), m0 = r.steady.pipes[1].m;
  const fed = [...into].some((x, i) => V0[i] > 0 && x !== 0);
  check('1e610e6-2 a level that leaves the end of a pipe dry while it draws: the end holds a vapour cavity at the vapour pressure, and J1 gives it no liquid meanwhile',
    m0 > 10 && cav > 10 && near(lowest, 2340, 1e-6) && near(r.extremes.pipes[1].Pmin[0], 2340, 1e-6) && !fed, `steady ${m0.toFixed(3)} kg/s, ${cav} steps in a cavity, lowest ${f3(kPa(lowest))} kPa(a)`);
  // the same with a finite tank that uncovers the end within a step (the net of item 36 of the review of b26d626, with
  // its cavities on): the end stood closed at −800 kPa(a) and 805 kPa(a) in turn
  const t = tankNet(false, 0.02, 1.0133, 0.3);
  t.solution.surge.cavitation = 'dvcm';
  const rt = simulate(t), st = rt.pipes[1], o = rt.junctions[1];
  const L = o.series.level, N = o.series.net;
  let worst = 0;
  for (let i = 1; i < rt.times.length; i++) worst = Math.max(worst, Math.abs((L[i - 1] - L[i]) * 0.02 - (N[i - 1] + N[i]) / 2 / 998.2 * 0.01));
  const lowT = Math.min(...st.series.P[0]), cavT = [...st.series.V[0]].filter((v) => v > 0).length;
  check('… a finite tank that uncovers the end: a cavity at the vapour pressure there, and the volume of each step still the trapezoid of its flows',
    near(lowT, 2340, 1e-6) && cavT > 3 && worst < 1e-9, `lowest ${f3(kPa(lowT))} kPa(a), ${cavT} steps in a cavity, ${(worst * 1e3).toExponential(2)} L`);
}

console.log('\nOwn review of e4658aa: a cavity that collapses into a liquid below its pressure, and a pump back at its speed');
{
  // the gravity example with its valve by opening (Cv 3000, equal percentage, R = 50) closed from 0.1 s to 0.15 s, a =
  // 1000 m/s, vapour cavities: with ψ < 1 a collapsing cavity could leave its station liquid far below the vapour pressure
  // (−3.263 kPa(a) with ψ = 0.5, −1.529 kPa(a) with ψ = 0.75 in these 3 s, −82.9 kPa(a) later on); the cavity now forms
  // again from no volume (W-68). With ψ = 1
  // that never happens and the run is as before
  const gravity = (psi) => {
    const m = PumpIt.examples.get('gravity').build();
    const v = m.junctions.find((x) => x.type === 'valve');
    Object.assign(v, { lossModel: 'opening', open: 100, CvMax: 3000, char: 'equalPct', R: 50 });
    v.surge = { use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1, 0.15], v: [100, 100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' };
    m.solution.surge = Object.assign(SG.inputs.newControl(), { on: true, duration: q(3, 's'), cavitation: 'dvcm', psi, friction: 'steady', dtMode: 'given', dt: q(0.005, 's'), stations: 'all' });
    for (const p of m.pipes) p.surge = Object.assign({}, p.surge || {}, { wave: 'given', a: q(1000, 'm/s') });
    const r = simulate(m);
    let lo = Infinity, cav = 0;
    for (const id in r.pipes) {
      const S = r.pipes[id].series;
      for (const row of S.P) for (const x of row) lo = Math.min(lo, x);
      for (const row of S.V) for (const x of row) if (x > 0) cav++;
    }
    const X = Object.values(r.extremes.pipes);
    return { lo, cav, Pmax: Math.max(...X.flatMap((x) => [...x.Pmax])) };
  };
  const g5 = gravity(0.5), g75 = gravity(0.75), g1 = gravity(1);
  const line = (x) => `lowest ${f3(kPa(x.lo))} kPa(a), ${x.cav} samples in a cavity, highest ${kPa(x.Pmax).toFixed(1)} kPa(a)`;
  check('e4658aa-1 vapour cavities with ψ = 0.5: no station below the vapour pressure after a collapse', g5.cav > 100 && near(g5.lo, g1.lo, 1e-6), line(g5));
  check('… with ψ = 0.75 too', g75.cav > 100 && near(g75.lo, g1.lo, 1e-6), line(g75));
  check('… with ψ = 1 the lowest is the vapour pressure of the water', g1.cav > 100 && g1.lo > 2300 && g1.lo < 2400, line(g1));
}
{
  // T8 with its pump running at its speed (no trip), and the discharge reservoir raised from 500 to 1200 kPa(a) between
  // 0.05 s and 0.1 s: the flow goes back through the pump while it turns at 100 %, where its head is that of W-67, 70 +
  // 1000·Q², so the 107.264 m between the reservoirs settle the flow at the root of 70 + 1260.2·Q² (−171.6 kg/s). Before,
  // the pump at its steady speed took the curve carried below zero flow, 70 − 1000·Q², and drove the reverse flow
  const m = t8();
  m.junctions.find((x) => x.id === 2).surge = { use: false };
  m.junctions.find((x) => x.id === 3).surge = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.05, 0.1], v: [500, 500, 1200], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'linear' };
  m.solution.surge.duration = q(30, 's');
  const r = simulate(m), sj = r.junctions[2].series, n = r.times.length;
  let worst = 0, back = 0;
  for (let i = 0; i < n; i++) {
    const Q = sj.m[i] / 998.2;
    if (!(Q < -1e-3)) continue;
    back++;
    worst = Math.max(worst, Math.abs(sj.dH[i] - (70 + 1000 * Q * Q)));
  }
  const X = Object.values(r.extremes.pipes);
  const Pmax = Math.max(...X.flatMap((x) => [...x.Pmax])), Pmin = Math.min(...X.flatMap((x) => [...x.Pmin]));
  const warned = r.warnings.some((w) => w.key === 'surge.warn.pumpReverse');
  check('e4658aa-2 a pump at its steady speed whose flow goes back: its head 70 + 1000·Q² (W-67), the flow settles at −171.6 kg/s',
    near(sj.m[n - 1], -171.6, 0.1) && back > 2000 && worst < 1e-6 && warned && Pmin > 0 && Pmax < 1500e3,
    `${sj.m[n - 1].toFixed(3)} kg/s at 30 s, law within ${worst.toExponential(1)} m over ${back} steps, pressures ${kPa(Pmin).toFixed(1)} to ${kPa(Pmax).toFixed(1)} kPa(a)`);
}

console.log('\nReview of f1e1e59: control valves, checks, devices and pumps in the water hammer');
{
  // item 1: J1 1000 kPa(a) → PDCV J2 → J3 700 kPa(a), 100 m pipes of 100 mm; the PDCV starts fully open by its special
  // condition and an event at 0.01 s gives it a table of 0, 150 and 200 kPa: it controls from then on, as the same
  // valve that starts with no special condition (it stayed open at 850 and 850 kPa(a) before)
  const pdcv = (special, start) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, 'control', 2, { ctype: 'PDCV', setDP: q(0, 'kPa'), kOpen: 0, char: 'none', alwaysControl: false, surgeControl: 'ideal', special,
      surge: { use: true, what: 'set', basis: 'absolute', start, when: start === 'time' ? [] : [{ q: 'time', op: '>=', value: q(0.01, 's') }], tables: [{ t: [0, 0.02, 0.05], v: [0, 150, 200], tUnit: 's', vUnit: 'kPa' }], repeat: false, interp: 'step' } });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    control(m, 0.01, 1, { cavitation: 'none' });
    return m;
  };
  const dp = (r, t) => (jAt(r, 2, 'P1', t) - jAt(r, 2, 'P2', t)) / 1e3;
  const ref = simulate(pdcv('none', 'time')), open = simulate(pdcv('open', 'time'));
  const n = ref.times.length - 1;
  check('f1e1e59-1 a PDCV fully open by its special condition takes its table: 150 kPa at 0.04 s, 200 kPa at 0.10 s, as one with no special condition',
    near(dp(open, 0.04), 150, 1e-6) && near(dp(open, 0.1), 200, 1e-6) && near(open.junctions[2].series.m[n], ref.junctions[2].series.m[n], 1e-9),
    `${dp(open, 0.04).toFixed(3)} and ${dp(open, 0.1).toFixed(3)} kPa, ${open.junctions[2].series.m[n].toFixed(6)} against ${ref.junctions[2].series.m[n].toFixed(6)} kg/s at 1 s`);
}
{
  // item 2: the same line with an ideal FCV of 0.5 L/s, failing closed, whose set point goes to 5 L/s at 0.02 s and back to
  // 0.5 L/s at 0.05 s: it closes at the pulse and controls 0.4991 kg/s again from 0.05 s (it stayed closed to the end)
  const fcv = (peak, special = 'none') => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, 'control', 2, { ctype: 'FCV', setQ: q(0.5, 'L/s'), kOpen: 0, char: 'none', alwaysControl: false, failAction: 'closed', surgeControl: 'ideal', special,
      surge: { use: true, what: 'set', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.02, 0.05], v: [0.5, peak, 0.5], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' } });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    control(m, 0.01, 1, { cavitation: 'none' });
    return m;
  };
  const big = simulate(fcv(5)), small = simulate(fcv(1));
  const mAt = (r, t) => jAt(r, 2, 'm', t);
  check('f1e1e59-2 an ideal FCV closed by its failure at a pulse of its set point controls again once the set point comes back',
    near(mAt(big, 0.03), 0, 1e-12) && near(mAt(big, 0.05), 0.4991, 1e-4) && near(mAt(big, 1), 0.4991, 1e-4) && near(mAt(small, 0.05), 0.4991, 1e-4),
    `${mAt(big, 0.03)} kg/s at 0.03 s, ${mAt(big, 0.05).toFixed(6)} at 0.05 s, ${mAt(big, 1).toFixed(6)} at 1 s`);
}
{
  // item 23: the window of a check valve by its deceleration typed as 9 ms or 0.009 s (1.5 intervals of 0.006 s: 2 by the
  // half up rule) gives the same run; 0.009 s took one interval before
  const run = (w) => {
    const m = base();
    J(m, 'pressure', 1, { P: q(1000.2, 'kPa(a)'), ptype: 'stagnation', surge: { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.03], v: [1000.2, 650], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' } });
    J(m, 'check', 2, { lossModel: 'K', K: 2, vClose: q(0, 'm/s'), dPopen: q(0, 'kPa'), dynamic: 'decel', decelWindow: w, decel: { x: [0, 100], y: [0, 0.3], xUnit: 'm/s²', yUnit: 'm/s' } });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    pipe(m, 1, 1, 2, 30, 0.3, 0.02, 1000);
    pipe(m, 2, 2, 3, 60, 0.3, 0.02, 1000);
    control(m, 0.006, 0.3, { cavitation: 'none' });
    return simulate(m);
  };
  const ms = run(q(9, 'ms')), s = run(q(0.009, 's'));
  const sameRun = ['P1', 'P2', 'm'].every((f) => ms.junctions[2].series[f].every((x, i) => near(x, s.junctions[2].series[f][i], 1e-9 * Math.max(1, Math.abs(x)))));
  check('f1e1e59-23 a deceleration window of 9 ms and of 0.009 s give the same run', sameRun,
    `lowest flow ${Math.min(...ms.junctions[2].series.m).toFixed(5)} and ${Math.min(...s.junctions[2].series.m).toFixed(5)} kg/s`);
}
{
  // item 3: J1 1000 kPa(a) and J3 900 kPa(a) on a valve by opening (linear, Cv 100) at 0 %; an event on J1 when the Cv of J2
  // is below 1 raises J1 to 1200 kPa(a). Closed, its Cv is 0 in both drawings (unknown when drawn against the drop)
  const run = (rev, what, thr, open = 0, P3 = 900) => {
    const m = base();
    const j1 = J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, 'valve', 2, { lossModel: 'opening', open, char: 'linear', CvMax: 100, R: 50 });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(P3, 'kPa(a)') });
    if (rev) { pipe(m, 1, 2, 1, 100, 0.1, 0.02, 1000); pipe(m, 2, 3, 2, 100, 0.1, 0.02, 1000); }
    else { pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000); }
    j1.surge = { use: true, what: 'surfP', basis: 'absolute', start: 'single', when: [{ q: what, obj: 'j:2', op: thr[0], value: q(thr[1], what === 'cv' ? '' : '%') }], tables: [{ t: [0, 1], v: [1200, 1200], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    control(m, 0.01, 0.4, { cavitation: 'none', artificial: { criterion: 0.5, minFlow: q(0, 'm³/h'), stop: false } });
    return simulate(m);
  };
  const fired = (r) => r.log.some((e) => e.kind === 'event');
  const r0P = (r, rev) => { const st = r.pipes[1].stations; return Pat(r, 1, rev ? st[st.length - 1] : 0, 0.01); };
  const a = run(false, 'cv', ['<', 1]), b = run(true, 'cv', ['<', 1]);
  check('f1e1e59-3 the Cv of a closed valve by opening is 0 in both drawings: the event fires at 0 s either way',
    fired(a) && fired(b) && near(r0P(a), 1200e3, 1) && near(r0P(b, true), 1200e3, 1), `${(r0P(a) / 1e3).toFixed(3)} and ${(r0P(b, true) / 1e3).toFixed(3)} kPa(a) at J1 at 0.01 s`);
  const at80 = run(false, 'cv', ['>', 50], 80, 1000), at20 = run(false, 'cv', ['>', 50], 20, 1000);
  check('… at rest, its Cv is that of its characteristic: Cv > 50 fires at 80 % and not at 20 %', fired(at80) && !fired(at20));
}
{
  // item 4: two reservoirs at 1000 kPa(a) at rest on a valve wide open (linear, Cv 100), J1 raised to 1100 kPa(a) at
  // 0.01 s. A K = 1 in each pipe gave the pipes R = 4e40 from the rounding of the steady state (no flow after the step);
  // at rest R is (f·L/D + K)/(2ρA²) = 170.527, as with a demand elsewhere that makes the largest flow real
  const run = (K, demand) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)'), surge: { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.01], v: [1000, 1100], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' } });
    J(m, 'valve', 2, { lossModel: 'opening', open: 100, char: 'linear', CvMax: 100, R: 50 });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    const p1 = pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000), p2 = pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    if (K) for (const p of [p1, p2]) p.fittings = [{ model: 'K', value: K, qty: 1 }];
    if (demand) { J(m, 'flow', 4, { Q: q(1, 'L/s'), dir: 'out' }); pipe(m, 3, 3, 4, 100, 0.1, 0.02, 1000); }
    control(m, 0.01, 0.4, { cavitation: 'none', artificial: { criterion: 0.5, minFlow: q(0.001, 'L/s'), stop: true } });
    return simulate(m);
  };
  const k1 = run(1, false), k1d = run(1, true), k0 = run(0, false);
  const mEnd = (r) => r.junctions[2].series.m[r.times.length - 1];
  check('f1e1e59-4 a K in pipes at rest keeps the resistance of rest: the valve passes the flow it passes with a demand elsewhere',
    near(mEnd(k1), mEnd(k1d), 1e-6) && near(mEnd(k1), 1.563606, 1e-4) && near(mEnd(k0), 1.563828, 1e-4),
    `${mEnd(k1).toFixed(6)} kg/s, ${mEnd(k1d).toFixed(6)} with the demand, ${mEnd(k0).toFixed(6)} without the K`);
}
{
  // item 5: the FCV of item 2 (Cv 10, linear) at most 100 %/s, its set point 0.5 → 0.01 L/s at 0.02 s, against a valve by
  // opening that follows the openings the FCV took, step by step: the same flows (0.0494 against 0.0081 kg/s at 0.12 s)
  const line = (j2) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, j2.type, 2, j2);
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    control(m, 0.01, 0.2, { cavitation: 'none' });
    return m;
  };
  const fcv = simulate(line({ type: 'control', ctype: 'FCV', setQ: q(0.5, 'L/s'), kOpen: 0, char: 'linear', CvMax: 10, R: 50, alwaysControl: false, failAction: 'closed', surgeControl: 'ideal', surgeRate: 100,
    surge: { use: true, what: 'set', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.02, 0.05], v: [0.5, 0.01, 0.01], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' } }));
  const x = [...fcv.junctions[2].series.x], ts = [...fcv.times];
  const valve = simulate(line({ type: 'valve', lossModel: 'opening', open: x[0], char: 'linear', CvMax: 10, R: 50,
    surge: { use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t: ts, v: x, tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' } }));
  const k = idx(fcv, 0.12);
  check('f1e1e59-5 an FCV held by its largest speed passes what a valve at the same opening passes',
    near(fcv.junctions[2].series.m[k], valve.junctions[2].series.m[k], 1e-6) && x[k] < x[0],
    `${fcv.junctions[2].series.m[k].toFixed(6)} against ${valve.junctions[2].series.m[k].toFixed(6)} kg/s at 0.12 s, opening ${x[k].toFixed(4)} %`);
}
{
  // item 6: the swing disc of T26 with a liquid of 100 mPa·s: its valve by K = 2 and by the Cv (and Kv) of that K at
  // 300 mm close at the same step with the same reverse flow (a Cv took the laminar correction of the steady state:
  // 4.456 against 2.237 kg/s)
  const viscous = (props) => { const m = tCheck('swing', Object.assign({ swing: swingT26() }, props)); m.system.fluid.mu = q(100, 'mPa·s'); return simulate(m); };
  const rK = viscous({ lossModel: 'K', K: 2 }), rCv = viscous({ lossModel: 'Cv', Cv: 2943.386263758669 }), rKv = viscous({ lossModel: 'Kv', Kv: 2544.690049 });
  const cK = closing(rK), cCv = closing(rCv), cKv = closing(rKv);
  const back = (r) => -Math.min(...r.junctions[2].series.m);
  check('f1e1e59-6 a dynamic check valve by K, by its Cv and by its Kv: the same closure and reverse flow',
    cK.t === cCv.t && cK.t === cKv.t && near(back(rK), back(rCv), 1e-3) && near(back(rK), back(rKv), 1e-3) && near(cK.down, cCv.down, 0.01),
    `closes at ${cK.t}, ${cCv.t}, ${cKv.t} s; reverse ${back(rK).toFixed(6)}, ${back(rCv).toFixed(6)}, ${back(rKv).toFixed(6)} kg/s`);
}
{
  // item 21: a relief valve at the end of a 100 m pipe from J1 at 500 kPa(a), which falls to 200 kPa(a) at 0.1 s; its
  // pilot opens it to 1 % between 0.2 s and 0.3 s, below its outside pressure of 400 kPa(a): it discharges nothing, so the
  // node and its vapour cavity evolve as with the valve closed (−100 kPa(a) at 0.2 s before)
  const run = (pulse) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)'), surge: { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1], v: [500, 200], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' } });
    J(m, 'reliefValve', 2, { Pset: q(600, 'kPa(a)'), Pfull: q(700, 'kPa(a)'), Pext: q(400, 'kPa(a)'), lossModel: 'CdA', CdA: q(2, 'cm²'), pipeK: {},
      surge: { use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.2, 0.3], v: [0, pulse, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' } });
    pipe(m, 1, 1, 2, 100, 0.1, 0, 1000);
    control(m, 0.05, 0.5, { cavitation: 'dvcm', cavBasis: 'stagnation' });
    return simulate(m);
  };
  const shut = run(0), pulse = run(1);
  const P = (r) => [...r.junctions[2].series.P];
  const worst = Math.max(...P(shut).map((x, i) => Math.abs(x - P(pulse)[i])));
  check('f1e1e59-21 a relief valve opened by its pilot with nothing to discharge: the node as with the valve closed, no pressure below the vapour pressure',
    worst < 1 && Math.max(...pulse.junctions[2].series.mr) === 0 && Math.min(...P(pulse)) > 2000, `largest difference ${worst.toExponential(2)} Pa, lowest ${f3(kPa(Math.min(...P(pulse))))} kPa(a)`);
}
{
  // item 22: the line of item 21 with a liquid of Pv 47.4 kPa(a) and an air valve that only lets air in through 1 mm²:
  // its air falls to 20.6 kPa(a), below the vapour pressure, which a warning now says with the cavities on too
  const run = (cav, CdAin) => {
    const m = base();
    m.system.fluid = { kind: 'user', name: 'hot water', rho: q(971.8, 'kg/m³'), mu: q(0.355, 'mPa·s'), pv: q(47.4, 'kPa(a)') };
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)'), surge: { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1], v: [500, 200], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' } });
    J(m, 'airValve', 2, { avType: 'in', CdAin: q(CdAin, 'mm²'), Tair: q(293.15, 'K'), Popen: q(101.325, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0, 1000);
    control(m, 0.1, 0.5, { cavitation: cav });
    return simulate(m);
  };
  const warned = (r) => r.warnings.some((w) => w.key === 'surge.warn.airBelowVapour');
  const d1 = run('dvcm', 1), g1 = run('dgcm', 1), d4 = run('dvcm', 4);
  const low = (r) => Math.min(...r.junctions[2].series.P);
  check('f1e1e59-22 an air valve whose air falls below the vapour pressure warns, with vapour or gas cavities; not when it stays above',
    warned(d1) && warned(g1) && !warned(d4) && low(d4) > 47.4e3, `lowest ${f3(kPa(low(d1)))} and ${f3(kPa(low(d4)))} kPa(a)`);
}
{
  // item 24: T8 with its pump stopped and closed (four quadrants), its suction reservoir at 490 kPa(a) stepped to 520 and
  // 450 kPa(a) at 0.10 s and 0.15 s; a table of speed started by an event at 0.30 s (or at 0.50 s, past the run) leaves
  // the pump closed until then, as with no table (1.77 and −3.53 kg/s passed it before)
  const run = (at) => {
    const m = t8();
    const p = m.junctions.find((x) => x.id === 2);
    Object.assign(p, { state: 'offClosed', fourQuad: fourQ('user', { Q: q(0.165, 'm³/s'), H: q(43, 'm'), N: q(1750, 'rpm'), P: q(90, 'kW') }) });
    p.surge = at ? { use: true, what: 'speed', basis: 'absolute', start: 'single', when: [{ q: 'time', op: '>=', value: q(at, 's') }], tables: [{ t: [0, 0.1], v: [0, 10], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'linear' } : { use: false };
    const j1 = m.junctions.find((x) => x.id === 1);
    j1.surfP = q(490, 'kPa(a)');
    j1.surge = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.1, 0.15], v: [490, 520, 450], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' };
    m.junctions.find((x) => x.id === 3).surfP = q(500, 'kPa(a)');
    Object.assign(m.solution.surge, { duration: q(0.4, 's'), dt: q(0.01, 's'), cavitation: 'none' });
    return simulate(m);
  };
  const none = run(0), at30 = run(0.3), at50 = run(0.5);
  const ms = (r, t1) => [...r.junctions[2].series.m].filter((x, i) => r.times[i] < t1 - 1e-9);
  const zero = (a) => a.every((x) => x === 0);
  const s = at30.junctions[2].series.s;
  check('f1e1e59-24 a stopped, closed pump with a table of speed that an event starts later passes no flow until then',
    zero(ms(none, 1)) && zero(ms(at30, 0.3)) && zero(ms(at50, 1)) && near(s[idx(at30, 0.4)], 10, 1e-6),
    `${Math.max(...ms(at50, 1).map(Math.abs))} kg/s at most with the event at 0.5 s, speed ${s[idx(at30, 0.4)].toFixed(3)} % at 0.4 s`);
}


console.log('\nReview of ba4ac5e');
{
  // item 21: J1 reservoir (0 m) → 50 m → pump J2 stopped and closed → 50 m → J3 at 50 m; a table of the surface pressure
  // of J3 (0, 100, 100 kPa(g) at 0, 0.1 and 0.5 s) started by the head of J2 above 45 m: the rotor of a stopped pump
  // gives none, so it never starts (the 50 m the closed pump holds started it at 0 s); a running pump above the limit
  // still starts it
  const line = (state, thr) => {
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    J(m, 'pump', 2, { elevation: q(0, 'm'), mode: 'curve', curve: { x: [0, 108, 180], y: [40, 25.6, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' }, state, noReverse: false, speed: 100, nPumps: 1 });
    J(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(state === 'on' ? 10 : 50, 'm'), surfP: q(0, 'kPa(g)'),
      surge: { use: true, what: 'surfP', basis: 'absolute', start: 'single', when: [{ q: 'pumpHead', obj: 'j:2', op: '>', value: q(thr, 'm') }], tables: [{ t: [0, 0.1, 0.5], v: [0, 100, 100], tUnit: 's', vUnit: 'kPa(g)' }], repeat: false, interp: 'linear' } });
    pipe(m, 1, 1, 2, 50, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 50, 0.1, 0.02, 1000);
    control(m, 0.005, 0.5);
    return simulate(m);
  };
  const fired = (r) => r.log.filter((e) => e.key === 'surge.log.tableStarted' && e.obj === 'j:3');
  const a = line('offClosed', 45), b = line('offClosed', 55), c = line('on', 20);
  const Pd = (r) => seriesOf(r, 2, 0, 'P');
  const flat = (r) => Math.max(...Pd(r)) - Math.min(...Pd(r)) < 1;
  check('ba4ac5e-21 a stopped closed pump reads no head: no table starts and its discharge stays at rest; a running pump above the limit starts it',
    fired(a).length === 0 && fired(b).length === 0 && flat(a) && flat(b) && fired(c).length === 1 && fired(c)[0].t === 0,
    `${fired(a).length} ${fired(b).length} ${fired(c).map((e) => e.t)}`);
}
{
  // item 19: a pump controlling 10 L/s between reservoirs at 0 and 10 m, the surface of the second raised by 250 kPa in
  // 0.2 s: a check valve kept from its curve mode (hidden in the control mode, as the steady state ignores it) does not
  // act, so the run is that of the pump without it (it closed at 0.66 s, 186.7 kPa more at its peak)
  const line = (noReverse) => {
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    J(m, 'pump', 2, { elevation: q(0, 'm'), mode: 'controlFlow', setQ: q(10, 'L/s'), curve: { x: [0, 108, 180], y: [40, 25.6, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' }, state: 'on', noReverse, speed: 100, nPumps: 1 });
    J(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)'),
      surge: { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.2, 2], v: [0, 250, 250], tUnit: 's', vUnit: 'kPa(g)' }], repeat: false, interp: 'linear' } });
    pipe(m, 1, 1, 2, 50, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 50, 0.1, 0.02, 1000);
    control(m, 0.005, 2);
    return simulate(m);
  };
  const a = line(false), b = line(true);
  const same = (f) => seriesOf(a, 2, 0, f).every((x, i) => x === seriesOf(b, 2, 0, f)[i]);
  check('ba4ac5e-19 a controlled pump ignores a check valve of its curve mode, as its steady state does', same('P') && same('mU') && seriesOf(a, 2, 0, 'mU').some((x) => x < 0),
    `${Math.max(...seriesOf(a, 2, 0, 'P'))} ${Math.max(...seriesOf(b, 2, 0, 'P'))}`);
}
{
  // item 20: the four-quadrant data of a controlled pump with a reference of the user need its rated speed, and the
  // checklist says so for them (it asked for the speed of a trip or a start)
  const m = base();
  J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(150, 'kPa(a)') });
  J(m, 'pump', 2, { elevation: q(0, 'm'), mode: 'controlFlow', setQ: q(0.15, 'm³/s'), curve: { x: [0, 0.1, 0.2], y: [70, 60, 30], xUnit: 'm³/s', yUnit: 'm', fit: '2' }, state: 'on', speed: 100, nPumps: 1,
    fourQuad: { use: true, ref: 'user', theta: [], wh: [], wb: [], Q: q(0.165, 'm³/s'), H: q(43, 'm'), N: q(1750, 'rpm'), P: q(90, 'kW') } });
  J(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
  pipe(m, 1, 1, 2, 10, 0.3, 0.015, 1000); pipe(m, 2, 2, 3, 500, 0.3, 0.015, 1000);
  control(m, 0.01, 1);
  const text = JSON.stringify([...M.validate(M.effective(m, 'base')).undef]);
  check('ba4ac5e-20 the rated speed of a four-quadrant reference is asked for as such', /four-quadrant reference/.test(text) && !/trip or start/.test(text), text);
}
console.log('\nReview of ba4ac5e (continuation), block E: the water hammer');
const stepCut = (start, when) => ({ use: true, what: 'Q', basis: 'relative', start, when, tables: [{ t: [0, 0.001], v: [100, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' });
const eventTimes = (r) => r.log.filter((l) => l.kind === 'event').map((l) => l.t);
{
  // item 22: a flow control valve with a largest speed asks for the opening of the steady state with the laminar
  // correction of its K, as an ordinary valve at that opening
  const line = (lam, fcv, open) => {
    const m = base();
    m.system.fluid.mu = q(100, 'mPa·s');
    m.system.laminarK = lam;
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    if (fcv) J(m, 'control', 2, { ctype: 'FCV', setQ: q(1, 'L/s'), kOpen: 0, char: 'linear', CvMax: 100, alwaysControl: false, failAction: 'close', surgeControl: 'ideal', surgeRate: 1,
      surge: { use: true, what: 'set', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.02, 0.5], v: [1, 2, 2], tUnit: 's', vUnit: 'L/s' }], repeat: false, interp: 'step' } });
    else J(m, 'valve', 2, { lossModel: 'opening', char: 'linear', CvMax: 100, open,
      surge: { use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.02, 0.5], v: [open, open + 0.01, open + 0.01], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' } });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    control(m, 0.01, 0.1);
    return m;
  };
  for (const lam of ['craneFt', 'none']) {
    const r = simulate(line(lam, true)), x0 = r.junctions[2].series.x[0], open = r.steady.valves[2].open;
    const v = simulate(line(lam, false, x0));
    const mF = r.junctions[2].series.m, mV = v.junctions[2].series.m;
    check(`ba4ac5e-22 ${lam}: the flow control valve starts at the opening of its steady state (${lam === 'craneFt' ? '13.335783' : '2.403241'} %) and moves as a valve at that opening`,
      Math.abs(x0 - open) < 1e-9 && Math.abs(x0 - (lam === 'craneFt' ? 13.335783 : 2.403241)) < 1e-6 && [0, 1, 2].every((i) => Math.abs(mF[i] - mV[i]) < 1e-9) && Math.abs(r.junctions[2].series.x[2] - x0 - 0.01) < 1e-9,
      `${x0.toFixed(6)} % (${open.toFixed(6)}), ${mF[2].toFixed(6)} / ${mV[2].toFixed(6)} kg/s at 0.02 s`);
  }
}
{
  // item 23: an infinite pipe with two pipes has no pressure of its own: a condition on it is a checklist item, and the
  // end of each pipe decides alone, whichever pipe was drawn first
  const net = (first, cond) => {
    const m = base();
    J(m, 'pressure', 1, { P: q(2000, 'kPa(a)'), ptype: 'stagnation', surgeSpecial: 'infinitePipe' });
    J(m, 'flow', 2, { Q: q(5, 'L/s'), dir: 'out', surge: stepCut('time', []) });
    J(m, 'flow', 3, { Q: q(5, 'L/s'), dir: 'out', surge: stepCut('single', [cond]) });
    if (first === 2) { pipe(m, 1, 1, 2, 100, 0.1, 0, 1000); pipe(m, 2, 1, 3, 100, 0.1, 0, 1000); } else { pipe(m, 2, 1, 3, 100, 0.1, 0, 1000); pipe(m, 1, 1, 2, 100, 0.1, 0, 1000); }
    control(m, 0.01, 0.5);
    return m;
  };
  const onJ1 = { q: 'pStag', obj: 'j:1', end: 'in', op: '>', value: q(2300, 'kPa(a)') };
  const refused = [2, 3].every((first) => JSON.stringify([...M.validate(M.effective(net(first, onJ1), 'base')).undef]).includes('infinite pipe with two pipes'));
  const fires = (pid) => [2, 3].map((first) => { const r = simulate(net(first, { q: 'pStag', obj: 'p:' + pid, end: 'in', op: '>', value: q(2300, 'kPa(a)') })); return eventTimes(r).join(','); });
  const r = simulate(net(2, { q: 'time', op: '>', value: q(1, 's') }));
  check('ba4ac5e-23 a condition on the pressure of an infinite pipe with two pipes is refused; the end of P1 fires at 0.11 s, that of P2 never, in both orders; the junction records no pressure',
    refused && fires(1).every((s) => s === '0.11') && fires(2).every((s) => s === '') && r.junctions[1].series.P.every((v) => Number.isNaN(v)), `${refused} ${fires(1)} ${fires(2)}`);
}
{
  // item 24: the junction side of an infinite pipe with an outlet K: 1000 kPa at the junction, 750.450 kPa at the pipe
  const net = (special, cond) => {
    const m = base();
    J(m, 'pressure', 1, { P: q(1000, 'kPa(a)'), ptype: 'stagnation', surgeSpecial: special, pipeK: { 1: { kOut: 5, kIn: 0 } } });
    J(m, 'flow', 2, { Q: q(78.53981634, 'L/s'), dir: 'out', surge: stepCut('single', [cond]) });
    pipe(m, 1, 1, 2, 100, 0.1, 0, 1000);
    control(m, 0.01, 0.5);
    return m;
  };
  const atJ = { q: 'pStag', obj: 'j:1', end: 'out', op: '<', value: q(900, 'kPa(a)') }, atP = { q: 'pStag', obj: 'p:1', end: 'in', op: '<', value: q(900, 'kPa(a)') };
  const rows = ['none', 'infinitePipe'].map((sp) => [simulate(net(sp, atJ)), simulate(net(sp, atP))]);
  check('ba4ac5e-24 an infinite pipe reads its junction beyond the K of the end: 1000 kPa at J1 and 750.450 kPa at P1 at 0 s; only the sensor on the pipe fires, as without the condition',
    rows.every(([a, b]) => Math.abs(kPa(a.junctions[1].series.P[0]) - 1000) < 1e-6 && Math.abs(kPa(seriesOf(a, 1, 0, 'P')[0]) - 750.45) < 1e-3 && eventTimes(a).length === 0 && eventTimes(b).join() === '0'),
    rows.map(([a, b]) => `${f3(kPa(a.junctions[1].series.P[0]))} ${eventTimes(a).length}/${eventTimes(b).join()}`).join(' | '));
}
{
  // item 25: a pump turning backwards in four quadrants holds the head of its law; a condition on a head under 1 m stays
  // false as the series says
  const m = t8x('on', 'trip', fourQ('steady'), null, 30);
  const tableJ3 = (cond) => ({ use: true, what: 'surfP', basis: 'absolute', start: 'single', when: [cond], tables: [{ t: [0, 1, 2], v: [500, 650, 650], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'linear' });
  m.junctions.find((j) => j.id === 3).surge = tableJ3({ q: 'pumpHead', obj: 'j:2', op: '<', value: q(1, 'm') });
  const a = simulate(m);
  m.junctions.find((j) => j.id === 3).surge = tableJ3({ q: 'time', op: '>', value: q(35, 's') });
  const b = simulate(m);
  const same = ['P', 'mU'].every((f) => seriesOf(a, 2, 0, f).every((x, i) => x === seriesOf(b, 2, 0, f)[i]));
  check('ba4ac5e-25 a trip in four quadrants: the head stays above 11.6 m through the reverse speed and no event fires (567.862 kPa at most, −101.063 kg/s at 30 s)',
    same && Math.min(...a.junctions[2].series.dH) > 11.6 && Math.abs(kPa(Math.max(...seriesOf(a, 2, 0, 'P'))) - 567.862) < 1e-3, `${same} ${Math.min(...a.junctions[2].series.dH).toFixed(3)} m`);
}
{
  // item 26: the static pressure beside a closed valve takes the flow through it, as its series Ps1
  const net = (lim, rev) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(300, 'kPa(a)'), surge: { use: true, what: 'surfP', basis: 'absolute', start: 'single', when: [{ q: 'pStatic', obj: 'j:2', end: rev ? 'out' : 'in', op: '<', value: q(lim, 'kPa(a)') }], tables: [{ t: [0, 0.02, 0.5], v: [300, 500, 500], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'linear' } });
    J(m, 'valve', 2, { lossModel: 'opening', char: 'linear', CvMax: 200, open: 100, surge: { use: true, what: 'open', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.01, 0.2], v: [100, 0, 0], tUnit: 's', vUnit: '%' }], repeat: false, interp: 'step' } });
    J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(400, 'kPa(a)') });
    if (rev) { pipe(m, 1, 3, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 1, 100, 0.1, 0.02, 1000); } else { pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000); }
    control(m, 0.005, 0.5);
    return m;
  };
  const runs = [false, true].flatMap((rev) => [2, 1.5].map((lim) => simulate(net(lim, rev))));
  const end = (r, pid, st) => seriesOf(r, pid, st, 'mU')[r.times.length - 1];
  check('ba4ac5e-26 a valve shut against a cavity: no event below 2 kPa(a) where Ps1 never goes under 2.340 kPa(a), in both drawings; the flow ends as without the event (−6.032667 kg/s)',
    runs.every((r) => eventTimes(r).length === 0 && Math.min(...r.junctions[2].series.Ps1) >= 2339.99) && Math.abs(end(runs[0], 1, 0) - end(runs[1], 1, 0)) < 1e-12 && Math.abs(end(runs[0], 1, 0) + 6.032667) < 1e-6,
    runs.map((r) => eventTimes(r).length).join(',') + ` ${end(runs[0], 1, 0).toFixed(6)}`);
}
{
  // item 27: the static pressure of an infinite pipe of an imposed static pressure is that pressure, both ways
  const net = (special, rev) => {
    const m = base();
    J(m, 'pressure', 1, { P: q(300, 'kPa(a)'), ptype: 'static', surgeSpecial: special });
    J(m, 'flow', 2, { Q: q(78.53981634, 'L/s'), dir: 'out' });
    if (rev) pipe(m, 1, 2, 1, 100, 0.1, 0, 1000); else pipe(m, 1, 1, 2, 100, 0.1, 0, 1000);
    control(m, 0.01, 0.5);
    return m;
  };
  const rows = [false, true].map((rev) => simulate(net('infinitePipe', rev)));
  check('ba4ac5e-27 an infinite pipe of a static pressure of 300 kPa(a) records 300 kPa(a) static at every step and in its extremes, 349.910 kPa(a) of stagnation, both ways',
    rows.every((r) => r.junctions[1].series.Ps.every((v) => Math.abs(kPa(v) - 300) < 1e-6) && Math.abs(kPa(r.extremes.junctions[1].Ps.max) - 300) < 1e-6 && Math.abs(kPa(r.junctions[1].series.P[10]) - 349.91) < 1e-3),
    rows.map((r) => `${f3(kPa(r.extremes.junctions[1].Ps.min))}–${f3(kPa(r.extremes.junctions[1].Ps.max))}`).join(' '));
}
{
  // item 29: the test step leaves the shape of an imposed static pressure as the steady state had it
  const net = (v, obj) => {
    const m = base();
    J(m, 'pressure', 1, { P: q(3000, 'kPa(a)'), ptype: 'static', surge: { use: true, what: 'P', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 0.01, 0.4], v, tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'step' } });
    J(m, 'flow', 2, { Q: q(10, 'L/s'), dir: 'out', surge: stepCut('single', [{ q: 'pStatic', obj, end: obj === 'j:1' ? 'out' : 'in', op: '>', value: q(3000.5, 'kPa(a)') }]) });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    control(m, 0.01, 0.4);
    return m;
  };
  const a = simulate(net([3001, 3000, 3000], 'j:1')), b = simulate(net([3001, 3000, 3000], 'p:1'));
  const c = simulate(net([3000, 3001, 3001], 'j:1'));
  const same = seriesOf(a, 1, 10, 'P').every((x, i) => x === seriesOf(b, 1, 10, 'P')[i]);
  check('ba4ac5e-29 a table at 3001 kPa(a) at 0 s: 3000 kPa(a) static at J1 at 0 s, no cut on either sensor and the same series; above at 0.01 s it cuts there',
    Math.abs(kPa(a.junctions[1].series.Ps[0]) - 3000) < 1e-9 && !eventTimes(a).length && !eventTimes(b).length && same && eventTimes(c).join() === '0.01', `${f3(kPa(a.junctions[1].series.Ps[0]))} ${eventTimes(c)}`);
}
// items 30 and 31: a finite reservoir with two connections at its side, each to an outflow
const tank2 = (Qs, dz = 0, z2 = 1, first = 1) => {
  const m = base();
  J(m, 'reservoir', 1, { elevation: q(1 + dz, 'm'), liquidElev: q(1.0145 + dz, 'm'), surfP: q(3000, 'kPa(a)'), pipeK: { 1: { elev: q(1 + dz, 'm'), in: 0, out: 0 }, 2: { elev: q(z2 + dz, 'm'), in: 0, out: 0 } },
    tank: { model: 'open', bottom: q(dz, 'm'), height: q(2, 'm'), shape: 'constant', area: q(0.02, 'm²') } });
  J(m, 'flow', 2, { elevation: q(1 + dz, 'm'), Q: q(Math.abs(Qs[0]), 'L/s'), dir: Qs[0] >= 0 ? 'out' : 'in', pipeK: {} });
  J(m, 'flow', 3, { elevation: q(z2 + dz, 'm'), Q: q(Math.abs(Qs[1]), 'L/s'), dir: Qs[1] >= 0 ? 'out' : 'in', pipeK: {} });
  const mk = [() => pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000), () => pipe(m, 2, 1, 3, 100, 0.1, 0.02, 1000)];
  if (first === 1) { mk[0](); mk[1](); } else { mk[1](); mk[0](); }
  control(m, 0.01, 0.4, { cavitation: 'none' });
  return m;
};
const worstStep = (r, area) => {
  const o = r.junctions[1], L = o.series.level, N = o.series.net;
  let w = 0;
  for (let i = 1; i < r.times.length; i++) w = Math.max(w, Math.abs((L[i - 1] - L[i]) * area - (N[i - 1] + N[i]) / 2 / 998.2 * 0.01));
  return w;
};
{
  const cases = [[9, 1], [5, 5], [12, -2]].flatMap((Qs) => [1, 2].map((first) => ({ Qs, first, r: simulate(tank2(Qs, 0, 1, first)) })));
  const i3 = (r) => idx(r, 0.03);
  check('ba4ac5e-30 two connections at the level of the surface: every step keeps the trapezoid within 1e-9 m³, 7.9902 kg/s out at 0.03 s, a feed of 2 L/s keeps flowing, either pipe drawn first',
    cases.every(({ r }) => worstStep(r, 0.02) < 1e-9 && Math.abs(r.junctions[1].series.net[i3(r)] - 7.9902) < 1e-4)
      && cases.filter((c) => c.Qs[1] < 0).every(({ r }) => seriesOf(r, 2, 0, 'mU')[i3(r)] < -1.99 && Math.abs(kPa(seriesOf(r, 2, 0, 'P')[i3(r)]) - 3000) < 1e-3),
    cases.map(({ Qs, first, r }) => `${Qs}/${first}: ${(worstStep(r, 0.02) * 1e6).toExponential(1)} mL`).join(' '));
  const [lo, hi] = [0, 1500].map((dz) => simulate(tank2([5, 5], dz, 0.999)));
  let dP = 0, dm = 0;
  for (const pid of [1, 2]) for (const f of ['P', 'mU', 'mD']) {
    const a = lo.pipes[pid].series[f], b = hi.pipes[pid].series[f];
    for (let s = 0; s < a.length; s++) for (let i = 0; i < a[s].length; i++) { const d = Math.abs(a[s][i] - b[s][i]); if (f === 'P') dP = Math.max(dP, d); else dm = Math.max(dm, d); }
  }
  const i = idx(lo, 0.03);
  check('ba4ac5e-31 the same tank 1500 m higher gives the same flows and pressures within 1 Pa; at 0.03 s 3.000319 and 4.989886 kg/s, the lower connection still under the surface',
    dP < 1 && dm < 1e-9 && Math.abs(seriesOf(lo, 1, 0, 'mU')[i] - 3.000319) < 1e-6 && Math.abs(seriesOf(lo, 2, 0, 'mU')[i] - 4.989886) < 1e-6, `${dP.toExponential(1)} Pa, ${seriesOf(hi, 1, 0, 'mU')[i].toFixed(6)} ${seriesOf(hi, 2, 0, 'mU')[i].toFixed(6)}`);
}
{
  // item 42: a tall open tank reconciles the step in which the surface reaches its connection, whatever its height
  const runs = [2, 4, 5, 6, 10].map((H) => {
    const m = tankNet(false, 50.075, 1.001, 5.05);
    m.junctions[0].tank.height = q(H, 'm');
    const r = simulate(m), i = idx(r, 5.01), L = r.junctions[1].series.level, N = r.junctions[1].series.net;
    return { P: kPa(seriesOf(r, 1, 0, 'P')[i]), m: N[i], res: Math.abs((L[i - 1] - L[i]) * 50.075 - (N[i - 1] + N[i]) / 2 / 998.2 * 0.01) };
  });
  check('ba4ac5e-42 heights of 2, 4, 5, 6 and 10 m: 2362.639 kPa(a) at the end of P1 at 5.01 s within 0.1 kPa, 4.98254 kg/s, the step balanced within 0.001 mL',
    runs.every((x) => Math.abs(x.P - 2362.639) < 0.1 && Math.abs(x.P - runs[0].P) < 1e-6 && Math.abs(x.m - 4.98254) < 1e-5 && x.res < 1e-9), runs.map((x) => `${f3(x.P)} ${x.m.toFixed(6)} ${(x.res * 1e6).toExponential(1)}`).join(' | '));
}
{
  // item 43: a laminar line of 0.5 g/s beside a circuit of 510 kg/s keeps its own steady loss (W-04)
  const net = (Q4, rev, fric, other, ev) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(0.0005, 'L/s'), dir: 'out', surge: ev ? stepCut('single', [{ q: 'pStag', obj: 'p:1', end: rev ? 'in' : 'out', op: '>', value: q(1900, 'kPa(a)') }]) : null });
    const p1 = rev ? pipe(m, 1, 2, 1, 10, 0.001, 0, 1000) : pipe(m, 1, 1, 2, 10, 0.001, 0, 1000);
    p1.friction = { model: 'roughness', eps: q(0.001, 'mm') };
    if (other) { J(m, 'reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') }); J(m, 'flow', 4, { Q: q(Q4, 'L/s'), dir: 'out' }); pipe(m, 3, 3, 4, 10, 1, 0.02, 1000); }
    control(m, 0.001, 0.1, { cavitation: 'none', friction: fric });
    return m;
  };
  const out = [];
  for (const fric of ['steady', 'variable']) for (const rev of [false, true]) for (const [Q4, other] of [[490, true], [510, true], [0, false]]) {
    const r = simulate(net(Q4, rev, fric, other, true)), Pend = seriesOf(r, 1, rev ? 0 : 10, 'P');
    out.push({ ok: Math.abs(kPa(r.junctions[2].series.P[0]) - 1796.282) < 0.01 && Pend.every((v) => Math.abs(kPa(v) - 1796.282) < 0.01) && !eventTimes(r).length && !r.warnings.some((w) => w.key === 'surge.warn.zeroFlow'), d: `${fric}/${rev}/${Q4}: ${f3(kPa(Math.max(...Pend)))}` });
  }
  check('ba4ac5e-43 the end of the laminar line stays at 1796.282 kPa(a) with and without the other circuit, both ways and both frictions, with no event nor information of zero flow',
    out.every((x) => x.ok), out.filter((x) => !x.ok).map((x) => x.d).join(' | ') || `${out.length} runs`);
}
{
  // item 58: the friction of Brunone at joints of two alike pipes is that of one pipe
  const line = (n, cav, flips = []) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, 'flow', 100, { Q: q(0.19634954084936207, 'm³/s'), dir: 'out', surge: closure() });
    const ids = [1];
    for (let i = 1; i < n; i++) { J(m, 'branch', 10 + i, {}); ids.push(10 + i); }
    ids.push(100);
    for (let i = 0; i < n; i++) (flips.includes(i) ? pipe(m, i + 1, ids[i + 1], ids[i], 1200 / n, 0.5, 0.02, 1200) : pipe(m, i + 1, ids[i], ids[i + 1], 1200 / n, 0.5, 0.02, 1200)).surge.k = 0.03;
    control(m, 0.1, 10, { friction: 'brunone', cavitation: cav, psi: 0.95, cavBasis: 'stagnation' });
    return m;
  };
  for (const [cav, peak] of [['dvcm', 3337.997], ['dgcm', 3071.685]]) {
    const one = simulate(line(1, cav)).junctions[100].series.P;
    const top = (s) => { let b = -Infinity, at = -1; s.forEach((v, i) => { if (v > b) { b = v; at = i; } }); return [b, at]; };
    const rows = [[2, []], [5, []], [5, [1, 3]]].map(([n, flips]) => { const s = simulate(line(n, cav, flips)).junctions[100].series.P; return { n, flips, d: Math.max(...s.map((v, i) => Math.abs(v - one[i]))), at: top(s)[1] }; });
    check(`ba4ac5e-58 ${cav}: one, two and five pipes (two of them reversed) give the same series at J2 within 0.01 kPa, peak ${peak} kPa(a) at 5.9 s`,
      Math.abs(kPa(top(one)[0]) - peak) < 1e-3 && near(top(one)[1] * 0.1, 5.9, 1e-9) && rows.every((x) => x.d < 10 && x.at === top(one)[1]), rows.map((x) => `${x.n}${x.flips.length ? 'r' : ''}: ${x.d.toExponential(1)} Pa`).join(' '));
  }
}
{
  // items 59, 60 and 62: a line drawn from the reservoir or from the discharge, reversed with its references
  const line = (p0, D, Q, fric, cav, flip) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(p0, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(Q, 'm³/s'), dir: 'out', surge: closure() });
    if (flip) pipe(m, 1, 2, 1, 1200, D, 0.02, 1200); else pipe(m, 1, 1, 2, 1200, D, 0.02, 1200);
    control(m, 0.1, 10, { friction: fric, cavitation: cav, psi: 0.5, cavBasis: 'stagnation' });
    return m;
  };
  const reverse = (m) => { M.swapEnds(m.pipes[0]); return M.reverseRefs(m, m.pipes[0].id); };
  const seg = (flip) => [{ name: 'F', kind: 'segment', a: { pipe: 1, x: q(flip ? 1200 : 0, 'm') }, b: { pipe: 1, x: q(flip ? 0 : 1200, 'm') }, ambient: 'atm' }];
  const res = ['variable', 'brunone'].map((fric) => [false, true].map((flip) => {
    const m = line(5000, 0.1, area(0.1) * 2, fric, 'none', flip);
    m.pipes[0].friction = { model: 'roughness', eps: q(0.05, 'mm') };
    m.solution.surge.forces = seg(flip);
    return simulate(m).forces[0];
  }));
  check('ba4ac5e-59 a segment with a friction that varies: the same forces whichever end the pipe is drawn from, 18.895579 kN at most and −15.748780 kN at least',
    res.every(([a, b]) => a.series.every((v, i) => Math.abs(v - b.series[i]) < 0.01)) && Math.abs(res[0][0].max / 1e3 - 18.895579) < 1e-6 && Math.abs(res[0][0].min / 1e3 + 15.74878) < 1e-6,
    res.map(([a, b]) => `${(a.max / 1e3).toFixed(6)}/${(b.max / 1e3).toFixed(6)}`).join(' '));
  const m60 = line(2000, 0.5, 0.196349540849, 'steady', 'dvcm', false);
  m60.solution.surge.forces = [{ name: 'J2', kind: 'point', a: { pipe: 1, x: q(1200, 'm') }, ambient: 'atm' }];
  const swing = () => { const f = simulate(m60).forces[0]; return [(f.max - f.min) / 1e3, f.a.i]; };
  const s0 = swing(), n1 = reverse(m60), s1 = swing(), n2 = reverse(m60), s2 = swing();
  check('ba4ac5e-60 a force at J2 stays at J2 through a reversal and back (station 10 → 0 → 10, 466.291 kN of swing)',
    n1 === 1 && n2 === 1 && [s0, s1, s2].every(([w]) => Math.abs(w - 466.291) < 1e-3) && s0[1] === 10 && s1[1] === 0 && s2[1] === 10, [s0, s1, s2].map(([w, i]) => `${w.toFixed(3)} kN at ${i}`).join(', '));
  const m62 = line(2000, 0.5, 0.19634954, 'steady', 'dvcm', false);
  m62.junctions[1].surge = Object.assign(closure(), { start: 'single', when: [{ q: 'pStag', obj: 'p:1', end: 'out', op: '<', value: q(1990, 'kPa(a)') }] });
  const peak = () => { const r = simulate(m62); return [kPa(Math.max(...r.junctions[2].series.P)), eventTimes(r).length]; };
  const p0 = peak(), k1 = reverse(m62), p1 = peak();
  check('ba4ac5e-62 a sensor of pressure at the end beside J2 stays there through a reversal: the closure fires and J2 peaks at 3197.818 kPa(a)',
    k1 === 1 && m62.junctions[1].surge.when[0].end === 'in' && [p0, p1].every(([p, e]) => Math.abs(p - 3197.818) < 0.01 && e === 1), `${f3(p0[0])} ${f3(p1[0])}`);
  // a scenario with its own length and its own force set, and a condition whose end only the scenario changes
  const m = line(2000, 0.5, 0.196349540849, 'steady', 'none', false);
  m.junctions[1].surge = Object.assign(closure(), { start: 'single', when: [{ q: 'pStag', obj: 'p:1', end: 'in', op: '<', value: q(1990, 'kPa(a)') }] });
  m.solution.surge.forces = [{ name: 'F', kind: 'point', a: { pipe: 1, x: q(0.3, 'km') }, ambient: 'atm' }];
  M.addScenario(m, 'base', 'S');
  const sc = m.scenarios.list.find((s) => s.id !== 'base');
  sc.overrides['p:1|length'] = q(1500, 'm');
  sc.overrides['sol|surge.forces'] = [{ name: 'G', kind: 'point', a: { pipe: 1, x: q(100, 'm') }, ambient: 'atm' }];
  sc.overrides['j:2|surge.when.0.end'] = 'out';
  const n = reverse(m);
  const e = M.effective(m, sc.id);
  check('ba4ac5e-60/62 a reversal maps the base (0.3 km → 0.9 km), a scenario with its own length (100 → 1400 m) and the end a scenario sets (out → in)',
    n === 4 && JSON.stringify(m.solution.surge.forces[0].a.x) === JSON.stringify(q(0.9, 'km')) && JSON.stringify(e.solution.surge.forces[0].a.x) === JSON.stringify(q(1400, 'm')) && e.junctions[1].surge.when[0].end === 'in' && m.junctions[1].surge.when[0].end === 'out',
    `${n} ${JSON.stringify(m.solution.surge.forces[0].a.x)} ${JSON.stringify(e.solution.surge.forces[0].a.x)} ${e.junctions[1].surge.when[0].end}`);
}
{
  // the TODO items of the water hammer (15 December 2026)
  // an exit force from 52 m of a pipe of 100 m: the same end at a step of 0.01 s and 0.002 s; the end fixed by the set
  const mk = (dt, discharge, a, b, kind = 'exit') => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { Q: q(5, 'L/s'), dir: 'out', surge: closure() });
    pipe(m, 1, 1, 2, 100, 0.1, 0, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, dt, 0.2, { cavitation: 'none' });
    m.solution.surge.forces = [Object.assign({ name: 'F', kind, a: { pipe: 1, x: q(a, 'm') }, b: { pipe: 1, x: q(b, 'm') }, ambient: 'atm' }, discharge ? { discharge } : {})];
    return m;
  };
  const end = (m) => { const r = simulate(m); return { i: r.forces[0].b.i, x: r.forces[0].b.x }; };
  const c1 = end(mk(0.01, null, 52, 0)), f1 = end(mk(0.002, null, 52, 0));
  const c2 = end(mk(0.01, 'down', 52, 0)), f2 = end(mk(0.002, 'down', 52, 0)), c3 = end(mk(0.01, 'up', 48, 0));
  check('ba4ac5e TODO an exit force from 52 m of 100 m discharges at the same end at both steps; fixed, at the end the set gives',
    c1.x === 0 && f1.x === 0 && c2.x === 100 && f2.x === 100 && c3.x === 0, `${JSON.stringify([c1, f1, c2, f2, c3])}`);
  // a segment whose two ends take one station (49 and 51 m, station 5 of 10): no value, and a warning; both ways
  const r1 = simulate(mk(0.01, null, 49, 51, 'segment')), r2 = simulate(mk(0.01, null, 51, 49, 'segment'));
  const warned = (r) => r.warnings.some((w) => /same station/.test(w.text));
  check('ba4ac5e TODO a segment of one station has no value (not +230.948 N either way) and warns',
    [r1, r2].every((r) => r.forces[0].series.every((v) => Number.isNaN(v)) && Number.isNaN(r.forces[0].max) && Number.isNaN(r.forces[0].p2p) && warned(r)), `${r1.forces[0].max} ${r2.forces[0].max}`);

  // an air valve whose opening pressure is below vacuum (−110 kPa(g) = −8.675 kPa(a)) is a checklist item; −10 kPa(g) and
  // an empty field (the atmosphere) are not
  const av = (Popen) => {
    const m = base();
    J(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(180, 'kPa(a)') });
    J(m, 'airValve', 2, { avType: 'both', CdAin: q(50, 'cm²'), CdAout: q(5, 'cm²'), Tair: q(20, '°C'), Popen });
    J(m, 'flow', 3, { Q: q(10, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.1, 0, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0, 1000);
    for (const j of m.junctions) j.pipeK = {};
    control(m, 0.01, 0.5, { cavitation: 'none' });
    return (M.validate(M.effective(m, 'base')).undef.get('j:2') || []).includes(PumpIt.i18n.t('surge.checklist.device.Popen'));
  };
  check('ba4ac5e TODO an air valve opening below vacuum (−110 kPa(g), −5 kPa(a)) is refused; −10 kPa(g), 50 kPa(a) and an empty field are not',
    av(q(-110, 'kPa(g)')) && av(q(-5, 'kPa(a)')) && !av(q(-10, 'kPa(g)')) && !av(q(50, 'kPa(a)')) && !av(q(null, 'kPa(g)')));

  // an open tank of 10 m whose level is not known for the time run keeps 15 m in its field: the water hammer, which
  // starts from it, refuses it; with 5 m it passes
  const tank = (lv) => {
    const m = base();
    const j = J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(lv, 'm'), surfP: q(300, 'kPa(a)') });
    j.tank = Object.assign(PumpIt.time.tanks.newTank(j), { area: q(2, 'm²'), height: q(10, 'm'), known: { level: false, pressure: true } });
    J(m, 'flow', 2, { Q: q(5, 'L/s'), dir: 'out', surge: closure() });
    pipe(m, 1, 1, 2, 100, 0.1, 0, 1000);
    for (const jj of m.junctions) jj.pipeK = {};
    control(m, 0.01, 0.2, { cavitation: 'none' });
    return (M.validate(M.effective(m, 'base')).undef.get('j:1') || []).join(' | ');
  };
  const t15 = tank(15), t5 = tank(5);
  check('ba4ac5e TODO a level of 15 m in a tank of 10 m not known for the time run is refused by the water hammer; 5 m passes',
    t15.includes(PumpIt.i18n.t('core.checklist.tank.level')) && !t5.includes(PumpIt.i18n.t('core.checklist.tank.level')), `${t15} || ${t5}`);
}
console.log('\nReview of 3ceb0df');
const evts = (r) => r.log.filter((e) => e.kind === 'event').map((e) => +e.t.toFixed(9));
const warned = (r, key) => (r.warnings || []).filter((w) => w.key === key);
const quick = (pts, what = 'Q', vUnit = '%', basis = 'relative', start = 'time', when = []) => ({ use: true, what, basis, start, when, tables: [{ t: pts.map((p) => p[0]), v: pts.map((p) => p[1]), tUnit: 's', vUnit }], repeat: false, interp: 'step' });
{
  // item 12: a finite tank whose surface reaches its connection within a step gives no water below it, at any step
  const res = [0.005, 0.01, 0.002, 0.001].map((dt) => {
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(1.001, 'm'), surfP: q(3000, 'kPa(a)'), connBy: 'elevation', pipeK: { 1: { elev: q(1, 'm') } }, tank: { model: 'open', bottom: q(0, 'm'), height: q(2, 'm'), shape: 'constant', area: q(0.02, 'm²') } });
    J(m, 'flow', 2, { elevation: q(1, 'm'), Q: q(10, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    J(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(3000, 'kPa(a)') });
    J(m, 'flow', 4, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out', surge: quick([[0, 100], [0.001, 0]], 'Q', '%', 'relative', 'single', [{ q: 'tankLevel', obj: 'j:1', op: '<', value: q(0.999, 'm') }]) });
    pipe(m, 2, 3, 4, 100, 0.1, 0.02, 1000);
    control(m, dt, 0.15, { cavitation: 'none' });
    const r = simulate(m);
    const P = r.pipes[2].series.P[r.pipes[2].stations.length - 1];
    return [dt, (1.001 - Math.min(...r.junctions[1].series.level)) * 0.02 * 1e6, evts(r).length, Math.max(...P) / 1e3];
  });
  check('item 12 a tank 1 mm above its connection gives 20 mL at steps of 0.005, 0.01, 0.002 and 0.001 s (25 to 50 mL), its level never below 0.999 m (an event at 0.01 s), J4 2983.818 kPa(a)',
    res.every(([, mL, n, P]) => near(mL, 20, 1e-3) && n === 0 && near(P, 2983.818, 1e-3)), JSON.stringify(res));
}
{
  // item 13: the static pressure at the inlet of an exit valve in reverse flow is that of the end of its pipe
  const res = [['p:1', 'out', 1185], ['j:2', 'in', 1185], ['p:1', 'out', 1180], ['j:2', 'in', 1180]].map(([obj, end, lim]) => {
    const m = base();
    J(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(1000, 'kPa(a)'), ptype: 'stagnation' });
    J(m, 'exitvalve', 2, { elevation: q(0, 'm'), Pout: q(1200, 'kPa(a)'), lossModel: 'K', K: 1, surge: quick([[0, 1], [0.05, 20]], 'K', '', 'absolute', 'single', [{ q: 'pStatic', obj, end, op: '>', value: q(lim, 'kPa(a)') }]) });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
    control(m, 0.01, 0.5);
    return evts(simulate(m)).join();
  });
  check('item 13 a sensor > 1185 kPa(a) at the end of the pipe and at the inlet of the exit valve in reverse flow (1180.952 kPa(a) both) never fires; > 1180 kPa(a) fires at 0 s on both (the valve read 1190.476)',
    res.join('|') === '||0|0', res.join('|'));
}
{
  // item 16: a pump on at a fixed flow of zero runs at no speed, and a condition below 1 % of its speed meets it
  const run = (pump, cond) => {
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
    J(m, 'pump', 2, Object.assign({ elevation: q(0, 'm') }, pump));
    J(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)'), surge: quick([[0, 700], [0.1, 900]], 'surfP', 'kPa(a)', 'absolute', 'single', [cond]) });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    control(m, 0.1, 1, { cavitation: 'none' });
    const r = simulate(m);
    return [r.junctions[2].series.s[0], evts(r).join(), Math.max(...r.pipes[2].series.P[0]) / 1e3];
  };
  const speed = { q: 'pumpSpeed', obj: 'j:2', op: '<', value: q(1, '%') };
  const zero = [run({ mode: 'fixedFlow', fixedFlow: q(0, 'L/s'), state: 'on' }, speed), run({ mode: 'fixedFlow', fixedFlow: q(0, 'L/s'), state: 'on' }, { q: 'state', obj: 'j:2', op: '=', value: 'off' }), run({ mode: 'fixedFlow', fixedFlow: q(0, 'L/s'), state: 'offClosed' }, speed)];
  const ten = run({ mode: 'fixedFlow', fixedFlow: q(10, 'L/s'), state: 'on' }, speed);
  check('item 16 a pump on at 0 L/s: speed 0 and speed < 1 % fires at 0 s, as its state off and a pump stopped do (the discharge 1100 kPa(a)); at 10 L/s no speed and no event (716.182 kPa(a))',
    zero.every(([s, e, P]) => s === 0 && e === '0' && near(P, 1100, 1e-3)) && Number.isNaN(ten[0]) && ten[1] === '' && near(ten[2], 716.182, 1e-3), JSON.stringify(zero.concat([ten])));
}
// a line J1 → P1 → J2 (check valve) → P2 → J3 without friction, J1 stepped from P1a to P1b at 0.01 s
const checkLine = (P1a, P1b, P3, chk) => {
  const m = base();
  J(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(P1a, 'kPa(a)'), ptype: 'stagnation', surge: quick([[0, P1a], [0.01, P1b]], 'P', 'kPa(a)', 'absolute') });
  J(m, 'check', 2, Object.assign({ elevation: q(0, 'm'), lossModel: 'K', vClose: q(0, 'm/s'), dPopen: q(100, 'kPa') }, chk));
  J(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(P3, 'kPa(a)'), ptype: 'stagnation' });
  pipe(m, 1, 1, 2, 100, 0.1, 0, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0, 1000);
  control(m, 0.01, 0.3, { cavitation: 'none' });
  return simulate(m);
};
{
  // item 23: a check valve by deceleration reopens at its setting as the plain one does
  const decel = { K: 1, dynamic: 'decel', decelWindow: q(0.1, 's'), decel: { x: [0, 100], y: [0, 0.3], xUnit: 'm/s²', yUnit: 'm/s' } };
  const res = [244.999, 245, 245.000002].map((P1b) => [P1b, ...[{ K: 1 }, decel].map((c) => { const s = checkLine(190, P1b, 200, c).junctions[2].series; return +s.m[s.m.length - 1].toFixed(6); })]);
  check('item 23 300 kPa against 200 kPa at the valve with a setting of 100 kPa: the valve by deceleration reopens at 245 kPa(a) upstream as the plain one (0.392694 kg/s; it stayed shut), and not at 244.999',
    res.map((x) => x.join(':')).join('|') === '244.999:0:0|245:0.392694:0.392694|245.000002:0.392694:0.392694', res.map((x) => x.join(':')).join('|'));
}
{
  // item 24: a check valve by deceleration closes when the reverse velocity reaches its table
  const res = [300.35999, 300.36, 300.36001].map((P1b) => {
    const r = checkLine(500.009982, P1b, 500, { K: 2, dynamic: 'decel', decelWindow: q(0.1, 's'), decel: { x: [0, 100], y: [0.1, 0.1], xUnit: 'm/s²', yUnit: 'm/s' } });
    const s = r.junctions[2].series, i = idx(r, 0.12);
    return [r.log.filter((x) => x.obj === 'j:2' && x.key === 'surge.log.state').map((x) => +x.t.toFixed(9) + ':' + x.params.to).join(), +(s.P1[i] / 1e3).toFixed(3), +(s.P2[i] / 1e3).toFixed(3)];
  });
  check('item 24 a reverse velocity reaching the 0.1 m/s of its table (300.36 kPa(a)) closes the valve at 0.11 s, 200.530 and 400.180 kPa(a) at 0.12 s (it stayed open at 300.36); just short of it it stays open',
    JSON.stringify(res) === '[["0.11:closed",200.53,400.18],["0.11:closed",200.53,400.18],["",300.35,300.36]]', JSON.stringify(res));
}
{
  // item 29: a flow control valve asked a Cv below the range of its characteristic has no opening, closes nothing and
  // says so; at a set point of zero it closes
  const run = (cond, more = {}) => {
    const { rate, CvMax = 50, char = 'equalPct', to = 0.1 } = more;
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, 'control', 2, Object.assign({ elevation: q(0, 'm'), ctype: 'FCV', setQ: q(0.5, 'L/s'), kOpen: 1, char, CvMax, R: 50, alwaysControl: false, surgeControl: 'ideal', surge: quick([[0, 0.5], [0.02, to]], 'set', 'L/s', 'absolute') }, rate ? { surgeRate: rate } : {}));
    J(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    J(m, 'reservoir', 4, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 5, { elevation: q(0, 'm'), Q: q(5, 'L/s'), dir: 'out', surge: quick([[0, 100], [0.001, 0]], 'Q', '%', 'relative', 'single', [cond]) });
    pipe(m, 3, 4, 5, 100, 0.1, 0.02, 1000);
    control(m, 0.01, 0.5, { cavitation: 'none' });
    const r = simulate(m), P = r.pipes[3].series.P[r.pipes[3].stations.length - 1], w = warned(r, 'surge.warn.belowRange');
    return [evts(r).join(), +(Math.max(...P) / 1e3).toFixed(3), w.length ? +w[0].params.t : null];
  };
  const op = { q: 'opening', obj: 'j:2', op: '<=', value: q(0, '%') }, closed = { q: 'state', obj: 'j:2', op: '=', value: 'closed' };
  const below = [run(op), run(op, { rate: 100 }), run(closed), run(closed, { rate: 100 })], inRange = [run(op, { CvMax: 10 }), run(op, { char: 'linear' })], shut = [run(op, { to: 0 }), run(op, { to: 0, rate: 100 })];
  check('item 29 an FCV asked 0.1 L/s below the Cv range of its equal percentage (CvMax 50, R 50): no opening ≤ 0 % and no closed state, J5 1995.954 kPa(a) (2635.473 by a false closure), warned at 0.02 s (0.06 s at 100 %/s)',
    below.every(([e, P]) => e === '' && P === 1995.954) && below.map((x) => x[2]).join() === '0.02,0.06,0.02,0.06' && inRange.every(([e, P, w]) => e === '' && P === 1995.954 && w === null)
      && shut.map((x) => x[0]).join('|') === '0.02|0.06' && shut.every(([, P]) => P === 2635.473), JSON.stringify(below.concat(inRange, shut)));
}
{
  // item 30: a pipe between two valves closed at the start, which tables open, takes part at rest
  const tbl = (pts) => quick(pts, 'open', '%', 'absolute');
  const mk = (o2, t2, o3, t3, cav = 'none') => {
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    J(m, 'valve', 2, { elevation: q(0, 'm'), lossModel: 'opening', open: o2, char: 'linear', CvMax: 100, R: 50, surge: tbl(t2) });
    J(m, 'valve', 3, { elevation: q(0, 'm'), lossModel: 'opening', open: o3, char: 'linear', CvMax: 100, R: 50, surge: tbl(t3) });
    J(m, 'reservoir', 4, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000); pipe(m, 3, 3, 4, 100, 0.1, 0.02, 1000);
    control(m, 0.01, 100, { cavitation: cav });
    return m;
  };
  const out = (m) => {
    const r = simulate(m), s2 = r.junctions[2].series, s3 = r.junctions[3].series, e = s2.m.length - 1;
    return [Object.keys(r.pipes).join(','), +s2.m[e].toFixed(5), +s3.m[e].toFixed(5), +(s2.P2[0] / 1e3).toFixed(3), Math.max(...[...s2.m].slice(0, idx(r, 1)).map(Math.abs)), warned(r, 'surge.warn.restStart').length];
  };
  const ctl = out(mk(100, [[0, 100]], 100, [[0, 100]]));
  const cases = [out(mk(0, [[0, 0], [0.05, 100]], 0, [[0, 0], [1, 100]])), out(mk(0, [[0, 0], [1, 100]], 0, [[0, 0], [0.05, 100]])), out(mk(0, [[0, 0], [1, 100]], 0, [[0, 0], [0.05, 100]], 'dvcm'))];
  const none = mk(0, [[0, 0]], 0, [[0, 0]]); none.junctions[1].surge.use = false; none.junctions[2].surge.use = false;
  const left = Object.keys(simulate(none).pipes).join(',');
  check('item 30 P2 between two valves shut at the start, opened by their tables, in either order and with DVCM: at rest at 1000 kPa(a), no flow before 1 s, 18.95894 kg/s at the end as with both open (P2 was left out); without tables it stays out',
    ctl[0] === '1,2,3' && cases.every((x) => x[0] === '1,2,3' && x[1] === ctl[1] && x[2] === ctl[2] && x[3] === 1000 && x[4] === 0 && x[5] === 1) && ctl[1] === 18.95894 && left === '1,3', JSON.stringify(cases.concat([ctl, left])));
}
{
  // items 14, 15 and TODO d: the force sets of a pipe reversed
  const closeJ2 = () => quick([[0, 100], [0.001, 0]]);
  const one = (L = 100) => {
    const m = base();
    J(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(5, 'L/s'), dir: 'out', surge: closeJ2() });
    pipe(m, 1, 1, 2, L, 0.1, 0, 1000);
    control(m, 0.01, 0.4, { cavitation: 'none' });
    return m;
  };
  const pp = (r) => { const s = r.forces[0].series; return Math.max(...s) - Math.min(...s); };
  const m = one();
  m.solution.surge.forces = [{ name: 'F', kind: 'point', a: { pipe: 1, x: q(0, 'm') }, ambient: 'atm' }];
  const ch = M.addScenario(m, 'base', 'C'); ch.overrides['p:1|length'] = q(150, 'm');
  const gc = M.addScenario(m, ch.id, 'G'), gd = M.addScenario(m, ch.id, 'D'); gd.overrides['p:1|length'] = q(50, 'm');
  const sids = ['base', ch.id, gc.id, gd.id];
  const xs = () => sids.map((sid) => M.effective(m, sid).solution.surge.forces[0].a.x.value).join();
  M.swapEnds(m.pipes[0]); M.reverseRefs(m, 1);
  const after = xs(), pps = sids.map((sid) => pp(simulate(m, sid)));
  M.swapEnds(m.pipes[0]); M.reverseRefs(m, 1);
  const back = xs(), re = pp(simulate(JSON.parse(JSON.stringify(m)), ch.id));
  check('item 14 a point set at J1 of a pipe reversed in the base stays at J1 in a scenario of 150 m, its child and a grandchild of 50 m (100, 150, 150, 50 m; the scenario had 100 m, 4989.411 N), and back at 0 m after a second reversal',
    after === '100,150,150,50' && pps.every((x) => x === 0) && back === '0,0,0,0' && re === 0, `${after} ${pps} ${back} ${re}`);
  const two = () => {
    const x = base();
    J(x, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(2000, 'kPa(a)') });
    J(x, 'flow', 2, { elevation: q(0, 'm'), Q: q(5, 'L/s'), dir: 'out', surge: closeJ2() });
    J(x, 'branch', 3, { elevation: q(0, 'm') });
    pipe(x, 1, 1, 3, 100, 0.1, 0, 1000); pipe(x, 2, 3, 2, 100, 0.1, 0, 1000);
    control(x, 0.01, 0.4, { cavitation: 'none' });
    x.solution.surge.forces = [{ name: 'F', kind: 'exit', a: { pipe: 1, x: q(0, 'm') }, b: { pipe: 2, x: q(100, 'm') }, discharge: 'down', ambient: 'atm' }];
    return x;
  };
  const e = two(), c = M.addScenario(e, 'base', 'C'), p0 = pp(simulate(e));
  M.swapEnds(e.pipes[1]); M.reverseRefs(e, 2);
  const d1 = [e.solution.surge.forces[0].discharge, M.effective(e, c.id).solution.surge.forces[0].discharge].join(), p1 = pp(simulate(e));
  M.swapEnds(e.pipes[1]); M.reverseRefs(e, 2);
  const p2 = pp(simulate(e));
  const f = two(), fc = M.addScenario(f, 'base', 'C');
  fc.overrides['sol|surge.forces.0.discharge'] = 'down'; f.solution.surge.forces[0].discharge = 'auto';
  M.swapEnds(f.pipes[1]); M.reverseRefs(f, 2);
  const own = [fc.overrides['sol|surge.forces.0.discharge'], f.solution.surge.forces[0].discharge].join(), p3 = pp(simulate(f, fc.id));
  check('item 15 an exit set discharging at the end of the last pipe follows its reversal (down → up, in the base and in a scenario with its own field) and keeps 4992.589 N peak to peak (no path before)',
    d1 === 'up,up' && own === 'up,auto' && [p0, p1, p2, p3].every((x) => near(x, 4992.589, 1e-3)), `${d1} ${own} ${[p0, p1, p2, p3].map(f3)}`);
  const res = [5, 4.99, 5.01].flatMap((x) => [0.01, 0.005].map((dt) => {
    const k = one(); k.solution.surge.forces = [{ name: 'F', kind: 'point', a: { pipe: 1, x: q(x, 'm') }, ambient: 'atm' }];
    control(k, dt, 0.4, { cavitation: 'none' });
    const a = simulate(k); M.swapEnds(k.pipes[0]); M.reverseRefs(k, 1); const b = simulate(k);
    return [x, dt, a.forces[0].a.i, b.forces[0].a.i, Math.round(pp(a)), Math.round(pp(b))];
  }));
  check('TODO d a point at 5 m of 100 m (ten sections, a tie) is the same station either way of the pipe: 9982 N both (0 N after the reversal), and at 4.99 and 5.01 m too',
    res.every((x) => x[4] === x[5]) && res[0][2] + res[0][3] === 10 && res[0][4] === 9982, JSON.stringify(res));
}

// Own review of e5b265d: a network at rest. The test step from the steady state compared flows of 10⁻²⁴ kg/s between
// two equal pressures, moved by their rounding by 100 %, and stopped the run as an artificial transient
{
  const rest = (dynamic) => {
    const m = base();
    J(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(200, 'kPa(a)'), ptype: 'stagnation' });
    J(m, 'check', 2, Object.assign({ elevation: q(0, 'm'), lossModel: 'K', K: 1, vClose: q(0, 'm/s'), dPopen: q(0, 'kPa') }, dynamic ? { dynamic: 'decel', decelWindow: q(0.1, 's'), decel: { x: [0, 100], y: [0, 0], xUnit: 'm/s²', yUnit: 'm/s' } } : {}));
    J(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(200, 'kPa(a)'), ptype: 'stagnation' });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000); pipe(m, 2, 2, 3, 100, 0.1, 0.02, 1000);
    control(m, 0.01, 0.3, { cavitation: 'none' });
    return SG.run(M.effective(m, 'base'));
  };
  const rs = [false, true].map(rest);
  const still = (r) => r.ok && [1, 2].every((pid) => ['mU', 'mD'].every((f) => r.pipes[pid].series[f].every((s) => s.every((x) => Math.abs(x) < 1e-12))));
  check('own review of e5b265d a check valve at rest between two pressures of 200 kPa runs, at rest throughout (without and with a dynamic closure)',
    rs.every(still), rs.map((r) => (r.ok ? 'ok' : r.errors.join())).join(' | '));
}

// Own review of 5c9c0b5 (TODO): a spray that takes liquid in at the steady state (its external pressure above the line)
// has a caution there, and the water hammer, where a nozzle is a discharge only (W-10), names it instead of stopping at
// its test step as an artificial transient
{
  const m = base();
  J(m, 'reservoir', 1, { liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)') });
  J(m, 'spray', 2, { Pext: q(2, 'kgf/cm²(g)') });
  pipe(m, 1, 1, 2, 100, 0.1, 0.02, 1000);
  control(m, 0.01, 1);
  const eff = M.effective(m, 'base');
  const st = PumpIt.solver.run(eff), r = SG.run(eff);
  check('a spray that takes liquid in has a caution at the steady state, and the water hammer names it',
    st.ok && st.warnings.some((w) => /Nozzle J2 with flow entering the system/.test(w.text)) && !r.ok && /J2 could not be prepared \(it takes liquid in from outside/.test(r.errors.join()),
    (st.ok ? st.warnings.map((w) => w.text).join(' | ') : st.errors[0]) + ' · ' + (r.ok ? 'ran' : r.errors.join()));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
