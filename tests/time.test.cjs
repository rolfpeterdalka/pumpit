// Tests of the time simulation (docs/time-simulation.md): the cases of section 12 of its specification, with the values
// its specification team calculated on its own. Usage: node tests/time.test.cjs
const { loadCore } = require('./load-core');

const PumpIt = loadCore('en');
const { model: M, time: TM, units: U } = PumpIt;
const q = M.q;

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log('  ok   ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ' + detail : '')); }
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);
const f6 = (x) => (Number.isFinite(x) ? x.toFixed(6) : String(x));

// ---------- models of the cases: user liquid of 1000 kg/m³ and 1 mPa·s, g0, 101.325 kPa, explicit friction factors
function base() {
  const m = M.newModel();
  m.system.fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  m.system.patm = q(101.325, 'kPa(a)');
  m.solution.time.on = true;
  return m;
}
function junction(m, type, id, props) {
  const j = Object.assign(M.newJunction(type, id, 0, 0), props);
  m.junctions.push(j);
  return j;
}
function pipe(m, id, up, down, L, D, f, unit = 'm') {
  const p = M.newPipe(id, up, down);
  p.length = q(L, unit);
  p.geometry.d = q(D, 'm');
  p.friction = { model: 'explicitF', f };
  m.pipes.push(p);
  return p;
}
const tank = (bottom, height, area, more = {}) => Object.assign({ model: 'open', bottom: q(bottom, 'm'), height: q(height, 'm'), shape: 'constant', area: q(area, 'm²') }, more);
const control = (m, stop, step, unit = 's', more = {}) => Object.assign(m.solution.time, { start: q(0, unit), stop: q(stop, unit), step: q(step, unit) }, more);
const timeData = (what, start, when, tables, more = {}) => Object.assign({ use: true, what, basis: 'absolute', start, when, tables, repeat: false, interp: 'linear' }, more);
const table = (t, v, tUnit, vUnit) => ({ t, v, tUnit, vUnit });

// a run of the effective model of a scenario, with its checklist complete
function simulate(m, sid = 'base') {
  const eff = M.effective(m, sid);
  const v = M.validate(eff);
  if (!v.ok) throw new Error('Incomplete model: ' + JSON.stringify([...v.undef]) + ' ' + JSON.stringify(v.items.filter((i) => !i.ok)));
  const r = TM.run(eff);
  if (!r.ok) throw new Error('Failed: ' + r.errors.join('; '));
  if (r.stopped) throw new Error('Stopped at ' + r.stopped.t + ': ' + r.stopped.errors.join('; '));
  return r;
}
// a value of the series at the time t
function at(r, kind, id, field, t) {
  const i = [...r.times].findIndex((x) => Math.abs(x - t) < 1e-9);
  if (i < 0) throw new Error('time not recorded: ' + t);
  return r.series[kind][id][field][i];
}
const events = (r, key) => r.events.filter((e) => e.key === key);
const balance = (r, jid) => { const o = r.totals.tanks[jid]; return { o, closure: o.sumQ - (o.Vf - o.V0 + o.over - o.def) }; };

// ---------- T1: a tank draining into a lower reservoir
function t1(step, method, tolRel) {
  const m = base();
  if (tolRel) m.solution.tolRel = tolRel;
  junction(m, 'reservoir', 1, { elevation: q(10, 'm'), liquidElev: q(15, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(10, 8, 10) });
  junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
  pipe(m, 1, 1, 2, 100, 0.1, 0.02);
  control(m, 2400, step, 's', { method });
  return m;
}
const T1_EXACT = { 300: 4.109926, 600: 3.247073, 900: 2.411442, 1200: 1.603032, 1500: 0.821844, 1800: 0.067878 };
const c1 = (Math.PI * 0.01 / 4) / 10 * Math.sqrt(2 * 9.80665 * 0.1 / (0.02 * 100));
const h1Exact = (t) => (Math.sqrt(15) - c1 * t / 2) ** 2 - 10;

console.log('\nT1  Draining into a lower reservoir');
{
  check('exact solution of the case (c and h)', near(c1, 7.77768e-4, 1e-9) && Object.entries(T1_EXACT).every(([t, h]) => near(h1Exact(+t), h, 1e-6)), 'c = ' + c1.toExponential(6));
  const r = simulate(t1(60, 'forward'));
  check('Q0 = 0.030122835 m³/s', near(at(r, 'pipes', 1, 'Q', 0), 0.030122835, 1e-9), f6(at(r, 'pipes', 1, 'Q', 0) * 1e3) + ' L/s');
  const exp = { 'forward 60': [3.241780, 2.403631, 1.592795], 'forward 30': [3.244430, 2.407543, 1.597922], 'central 60': [3.247065, 2.411430, 1.603016], 'central 30': [3.247071, 2.411439, 1.603028] };
  for (const [name, hs] of Object.entries(exp)) {
    const [method, dt] = name.split(' ');
    const rr = method === 'forward' && dt === '60' ? r : simulate(t1(+dt, method));
    const got = [600, 900, 1200].map((t) => at(rr, 'tanks', 1, 'h', t));
    check(`${method}, Δt = ${dt} s: h(600, 900, 1200 s)`, got.every((h, i) => near(h, hs[i], 1e-5)), got.map(f6).join(' · '));
  }
  check('h(1800 s) = 0.053070 m', near(at(r, 'tanks', 1, 'h', 1800), 0.053070, 1e-5), f6(at(r, 'tanks', 1, 'h', 1800)));
  const { o, closure } = balance(r, 1);
  check('emptied at 1860 s with a deficit of 0.948926 m³', near(at(r, 'tanks', 1, 'V', 1860), 0, 1e-12) && near(o.def, 0.948926, 1e-6), 'deficit ' + f6(o.def) + ' m³');
  check('the warning of the deficit', r.warnings.some((w) => w.obj === 'j:1' && /too long for the emptying/.test(w.text)));
  const empty = events(r, 'core.time.log.tank.empty'), closed = events(r, 'core.time.log.pipe.closed');
  check('the log shows "empty" and "pipe closed" at 1860 s', empty.length === 1 && empty[0].t === 1860 && closed.length === 1 && closed[0].t === 1860 && closed[0].obj === 'p:1');
  const after = [...r.times].map((t, i) => [t, r.series.pipes[1].Q[i], r.series.tanks[1].h[i]]).filter(([t]) => t >= 1860);
  check('no flow and a level of zero from 1860 s to 2400 s', after.length === 10 && after.every(([, Q, h]) => Q === 0 && h === 0));
  check('T12: the volume balance of the tank closes', Math.abs(closure) <= 1e-9 * 80, closure.toExponential(2) + ' m³');
}

console.log('\nT9  Order of accuracy, forward × central');
{
  const err = (dt, method) => at(simulate(t1(dt, method, 1e-8)), 'tanks', 1, 'h', 900) - h1Exact(900);
  const f60 = err(60, 'forward'), f30 = err(30, 'forward'), c60 = err(60, 'central'), c30 = err(30, 'central');
  check('forward: −7.8104e-3 and −3.8991e-3 m at 900 s', near(f60, -7.8104e-3, 2e-7) && near(f30, -3.8991e-3, 2e-7), f60.toExponential(4) + ' · ' + f30.toExponential(4));
  check('forward: first order (ratio between 1.8 and 2.2)', f60 / f30 > 1.8 && f60 / f30 < 2.2, (f60 / f30).toFixed(3));
  check('central: −1.2300e-5 and −3.0750e-6 m at 900 s', near(c60, -1.23e-5, 2e-7) && near(c30, -3.075e-6, 2e-7), c60.toExponential(4) + ' · ' + c30.toExponential(4));
  check('central: second order (ratio between 3.6 and 4.4)', c60 / c30 > 3.6 && c60 / c30 < 4.4, (c60 / c30).toFixed(3));
}

console.log('\nT2  Two tanks levelling');
{
  const m = base();
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(6, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 10, 5) });
  junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(2, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 10, 5) });
  pipe(m, 1, 1, 2, 50, 0.08, 0.025);
  control(m, 1800, 30);
  const r = simulate(m);
  const exp = { 300: 2.752091, 600: 1.734874, 900: 0.948971, 1200: 0.395465, 1500: 0.076799, 1800: 0.001142 };
  const got = Object.keys(exp).map((t) => at(r, 'tanks', 1, 'h', +t) - at(r, 'tanks', 2, 'h', +t));
  check('Δh at 300 … 1800 s', got.every((d, i) => near(d, Object.values(exp)[i], 1e-5)), got.map(f6).join(' · '));
  const h1 = r.series.tanks[1].h, h2 = r.series.tanks[2].h;
  check('h1 + h2 = 8 m in every step (conservation)', [...h1].every((h, i) => Math.abs(h + h2[i] - 8) <= 1e-9));
  const beta = 0.001126329, lim = (beta * 30) ** 2;
  const first = [...h1].findIndex((h, i) => Math.abs(h - h2[i]) < 4 * lim);
  // the step after the first one below 4·(β·Δt)² lands within (β·Δt)²: the period-2 cycle of the forward method
  check('near the levelling, |Δh| ≤ (β·Δt)² after the first step below 4·(β·Δt)²', first > 0 && first < h1.length - 1 && [...h1].slice(first + 1).every((h, i) => Math.abs(h - h2[first + 1 + i]) <= lim * (1 + 1e-6)), 'from ' + r.times[first + 1] + ' s');
  for (const id of [1, 2]) { const { closure } = balance(r, id); check(`T12: balance of tank J${id}`, Math.abs(closure) <= 1e-9 * 50); }
}

// ---------- T3: filling by a pump stopped by the level (one event)
function t3() {
  const m = base();
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
  junction(m, 'pump', 2, {
    elevation: q(0, 'm'), mode: 'curve', curve: { x: [0, 108, 180], y: [50, 32, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' }, stopMode: 'closed',
    time: timeData('speed', 'single', [{ q: 'tankLevel', obj: 'j:3', op: '>=', value: q(8, 'm') }], [table([0], [0], 's', '%')]),
  });
  junction(m, 'reservoir', 3, { elevation: q(20, 'm'), liquidElev: q(20, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(20, 10, 20) });
  pipe(m, 1, 1, 2, 10, 0.15, 0.02);
  pipe(m, 2, 2, 3, 190, 0.15, 0.02);
  control(m, 7200, 60);
  return m;
}
console.log('\nT3  Filling by a pump stopped by the level (single event)');
let r3;
{
  r3 = simulate(t3());
  const r = r3;
  check('Q0 = 0.0350976 m³/s', rel(at(r, 'pipes', 2, 'Q', 0), 0.0350976) < 1e-5, f6(at(r, 'pipes', 2, 'Q', 0)));
  const exp = { 1200: [2.070715, 0.0338646], 2400: [4.067452, 0.0326316], 3600: [5.990209, 0.0313986], 4800: [7.838983, 0.0301655], 4920: [8.019791, 0.0300422] };
  for (const [t, [h, Q]] of Object.entries(exp)) {
    const gh = at(r, 'tanks', 3, 'h', +t), gq = at(r, 'pipes', 2, 'Q', +t);
    check(`h and Q at ${t} s`, rel(gh, h) < 1e-5 && rel(gq, Q) < 1e-5, f6(gh) + ' m · ' + gq.toFixed(7) + ' m³/s');
  }
  const ev = events(r, 'core.time.log.table.started');
  check('the event fires at 4920 s', ev.length === 1 && ev[0].t === 4920 && ev[0].obj === 'j:2');
  const after = [...r.times].map((t, i) => [t, r.series.pipes[2].Q[i], r.series.tanks[3].h[i]]).filter(([t]) => t >= 4980);
  check('from 4980 s on, Q = 0 and h = 8.109918 m', after.every(([, Q, h]) => Q === 0 && rel(h, 8.109918) < 1e-5), f6(after[0][2]));
  check('the log shows the pump stopped at 4980 s', events(r, 'core.time.log.pump.off').map((e) => e.t).join() === '4980');
  const { closure } = balance(r, 3);
  check('T12: balance of the tank, and the pump fills it', Math.abs(closure) <= 1e-9 * 200 && rel(r.totals.pumps[2].V, r.totals.tanks[3].Vin) < 1e-12, f6(r.totals.pumps[2].V) + ' m³ pumped');
}

console.log('\nT11 Reproducing a step');
{
  const s = r3.snapshot(40);
  check('snapshot(40) is the step recorded at 2400 s', s && s.time.t === 2400 && rel(s.pipes[2].Q, at(r3, 'pipes', 2, 'Q', 2400)) < 1e-9 && rel(s.junctions[2].P0out, at(r3, 'junctions', 2, 'P0out', 2400)) < 1e-9, s ? s.pipes[2].Q.toFixed(7) : 'none');
  const m = t3();
  m.solution.time.on = false;
  const j = m.junctions.find((x) => x.id === 3);
  delete j.tank;
  j.liquidElev = q(24.067452, 'm');
  const st = PumpIt.solver.run(M.effective(m, 'base'));
  check('a steady state with the surface at 24.067452 m gives Q = 0.0326316 m³/s', st.ok && rel(st.pipes[2].Q, 0.0326316) < 1e-5, st.ok ? st.pipes[2].Q.toFixed(7) : st.errors.join());
}

// ---------- T4: on and off by the level, two cyclic events
function t4() {
  const m = base();
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)') });
  junction(m, 'pump', 2, {
    elevation: q(0, 'm'), mode: 'fixedFlow', fixedFlow: q(0, 'm³/s'),
    time: timeData('Q', 'dualCyclic', [
      { q: 'tankLevel', obj: 'j:3', op: '<=', value: q(2, 'm') },
      { q: 'tankLevel', obj: 'j:3', op: '>=', value: q(4, 'm') },
    ], [table([0], [3 / 64], 's', 'm³/s'), table([0], [0], 's', 'm³/s')]),
  });
  junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(4, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 5, 8) });
  junction(m, 'flow', 4, { elevation: q(0, 'm'), Q: q(1 / 64, 'm³/s'), dir: 'out' });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02);
  pipe(m, 2, 2, 3, 10, 0.1, 0.02);
  pipe(m, 3, 3, 4, 10, 0.1, 0.02);
  control(m, 8192, 64);
  return m;
}
console.log('\nT4  On and off by the level (two cyclic events)');
{
  const r = simulate(t4());
  const ev = events(r, 'core.time.log.table.started');
  const e1 = ev.filter((e) => e.params.n === 1).map((e) => e.t), e2 = ev.filter((e) => e.params.n === 2).map((e) => e.t);
  check('E1 (on) at 1024, 2944, 4864 and 6784 s', e1.join() === '1024,2944,4864,6784', e1.join());
  check('E2 (off) at 1664, 3584, 5504 and 7424 s', e2.join() === '1664,3584,5504,7424', e2.join());
  const X = r.extremes.tanks[3];
  check('lowest and highest levels 1.875 and 4.375 m', near(X.hmin.v, 1.875, 1e-12) && near(X.hmax.v, 4.375, 1e-12), X.hmin.v + ' · ' + X.hmax.v);
  const p = r.totals.pumps[2];
  check('the pump: 2560 s running, 4 starts, 120 m³', near(p.ton, 2560, 1e-9) && p.starts === 4 && near(p.V, 120, 1e-9), `${p.ton} s · ${p.starts} · ${f6(p.V)} m³`);
  check('the demand: 128 m³', near(r.totals.flows[4].V, 128, 1e-9), f6(r.totals.flows[4].V));
  check('level of 3.0 m at 8192 s', near(at(r, 'tanks', 3, 'h', 8192), 3, 1e-12));
  const { o, closure } = balance(r, 3);
  check('balance: 120 − 128 = −8 m³ = (3.0 − 4.0)·8', near(o.Vf - o.V0, -8, 1e-9) && Math.abs(closure) <= 1e-12 * 40, f6(o.Vf - o.V0));
  check('the pump starts and stops in the log', events(r, 'core.time.log.pump.on').map((e) => e.t).join() === '1088,3008,4928,6848' && events(r, 'core.time.log.pump.off').length === 4);
}

console.log('\nT16 Child scenario');
{
  const m = t4();
  const s = M.addScenario(m, 'base', 'child');
  M.setField(m, s.id, 'sol', 'time.stop', q(2048, 's'));
  M.setField(m, s.id, 'j:2', 'time.when.0.value', q(2.5, 'm'));
  const r = simulate(m, s.id);
  const ev = events(r, 'core.time.log.table.started').map((e) => e.t + ':' + e.params.n);
  check('E1 at 768 s and E2 at 1280 s, nothing else', ev.join() === '768:1,1280:2', ev.join());
  check('level of 3.0 m at 2048 s', near(at(r, 'tanks', 3, 'h', 2048), 3, 1e-12), f6(at(r, 'tanks', 3, 'h', 2048)));
  const rb = simulate(m, 'base');
  check('the base scenario still gives T4', events(rb, 'core.time.log.table.started').length === 8 && near(at(rb, 'tanks', 3, 'h', 8192), 3, 1e-12));
}

// ---------- T5: a daily demand profile, relative, repeated
function t5(more) {
  const m = base();
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(50, 'm'), surfP: q(0, 'kPa(g)') });
  junction(m, 'flow', 2, {
    elevation: q(0, 'm'), Q: q(18, 'm³/h'), dir: 'out',
    time: timeData('Q', 'time', [], [table([0, 6, 8, 12, 18, 22, 24], [100, 100, 300, 240, 360, 120, 100], 'h', '%')], Object.assign({ basis: 'relative', repeat: true }, more)),
  });
  pipe(m, 1, 1, 2, 100, 0.1, 0.02);
  control(m, 48, 30, 'h', { step: q(30, 'min') });
  return m;
}
console.log('\nT5  Daily demand profile (relative table, repeated)');
{
  const r = simulate(t5());
  const Qh = (t) => at(r, 'pipes', 1, 'Q', t * 3600) * 3600;
  const exp = { 7: 36, 10: 48.6, 20.5: 37.8, 24: 18, 31: 36 };
  const got = Object.keys(exp).map((t) => Qh(+t));
  check('flows at 7, 10, 20.5, 24 and 31 h', got.every((v, i) => near(v, Object.values(exp)[i], 1e-9)), got.map((x) => x.toFixed(3)).join(' · '));
  const day = (from, to) => { let s = 0; for (let k = from; k <= to; k++) s += r.series.pipes[1].Q[k] * 1800; return s; };
  check('910.8 m³ delivered each day', near(day(0, 47), 910.8, 1e-9) && near(day(48, 95), 910.8, 1e-9), f6(day(0, 47)) + ' · ' + f6(day(48, 95)));
  check('the totals: 1821.6 m³ delivered', near(r.totals.flows[2].V, 1821.6, 1e-9), f6(r.totals.flows[2].V));
  const h = simulate(t5({ repeat: false }));
  const Qhh = (t) => at(h, 'pipes', 1, 'Q', t * 3600) * 3600;
  let d2 = 0; for (let k = 48; k <= 95; k++) d2 += h.series.pipes[1].Q[k] * 1800;
  check('held: 18 m³/h after 24 h, 432 m³ the second day, and its caution', near(Qhh(25), 18, 1e-9) && near(Qhh(40), 18, 1e-9) && near(d2, 432, 1e-9) && h.warnings.some((w) => w.level === 'caution' && /ends before the simulation does, and its last value is held/.test(w.text)));
  m5x = t5({ repeat: false });
  m5x.solution.time.dataEnd = 'extrapolate';
  const x = simulate(m5x);
  const Qx = (t) => at(x, 'pipes', 1, 'Q', t * 3600) * 3600;
  check('extrapolated: 16.2 at 25 h, 7.2 at 30 h, 0 from 34 h, with its warning', near(Qx(25), 16.2, 1e-9) && near(Qx(30), 7.2, 1e-9) && Qx(34) === 0 && Qx(40) === 0 && x.warnings.some((w) => w.level === 'warning' && /extrapolated/.test(w.text)), [25, 30, 34, 40].map((t) => Qx(t).toFixed(3)).join(' · '));
}
var m5x;

console.log('\nT6  Tank with a table of volume against height');
{
  const m = base();
  junction(m, 'flow', 1, { elevation: q(0, 'm'), Q: q(1 / 16, 'm³/s'), dir: 'in' });
  junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 3, 1, { shape: 'table', table: { h: [0, 1, 2, 3], V: [0, 2, 6, 12], hUnit: 'm', vUnit: 'm³' } }) });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02);
  control(m, 13 * 16, 16);
  const r = simulate(m);
  const exp = { 1: 0.5, 2: 1, 3: 1.25, 6: 2, 7: 2.1666667, 9: 2.5, 12: 3, 13: 3 };
  const got = Object.keys(exp).map((k) => at(r, 'tanks', 2, 'h', 16 * k));
  check('levels at the steps 1, 2, 3, 6, 7, 9, 12 and 13', got.every((h, i) => near(h, Object.values(exp)[i], 1e-7)), got.map(f6).join(' · '));
  check('full at step 12, 1 m³ overflowed at step 13', at(r, 'tanks', 2, 'state', 192) === 1 && near(r.totals.tanks[2].over, 1, 1e-12));
  check('the empty tank does not close the pipe that fills it', events(r, 'core.time.log.pipe.closed').length === 0);
  const { closure } = balance(r, 2);
  check('T12: balance of the tank', Math.abs(closure) <= 1e-9 * 12);
}

console.log('\nT7  Overflow');
{
  const run = (stop) => {
    const m = base();
    junction(m, 'flow', 1, { elevation: q(0, 'm'), Q: q(1 / 32, 'm³/s'), dir: 'in' });
    junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(2.5, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 3, 4) });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02);
    control(m, stop, 8);
    return simulate(m);
  };
  const r = run(96);
  check('the level rises 0.0625 m per step and reaches 3.0 m at 64 s', [0, 8, 16, 32, 56, 64].every((t) => at(r, 'tanks', 2, 'h', t) === 2.5 + 0.0625 * t / 8));
  check('the log shows "full" at 64 s', events(r, 'core.time.log.tank.full').map((e) => e.t).join() === '64');
  const over = [72, 80, 88, 96].map((t) => run(t).totals.tanks[2].over);
  check('overflowed 0.25, 0.5, 0.75 and 1.0 m³ at 72, 80, 88 and 96 s', over.join() === '0.25,0.5,0.75,1', over.join(' · '));
  check('the level stays at 3.0 m', [72, 80, 88, 96].every((t) => at(r, 'tanks', 2, 'h', t) === 3));
  const { closure } = balance(r, 2);
  check('T12: balance of the tank', Math.abs(closure) <= 1e-9 * 12);
}

console.log('\nT8  Valve ramp started by the time');
{
  const m = base();
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)') });
  junction(m, 'valve', 2, {
    elevation: q(0, 'm'), lossModel: 'Cv', Cv: 100,
    time: timeData('Cv', 'single', [{ q: 'time', op: '>=', value: q(60, 's') }], [table([0, 30], [100, 0], 's', '')]),
  });
  junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02);
  pipe(m, 2, 2, 3, 10, 0.1, 0.02);
  control(m, 150, 10);
  const r = simulate(m);
  const used = (t) => at(r, 'inputs', 2, 'v', t);
  check('Cv 100 from 0 to 60 s', [0, 10, 30, 60].every((t) => used(t) === 100));
  check('Cv 66.6667 at 70 s and 33.3333 at 80 s', near(used(70), 200 / 3, 1e-9) && near(used(80), 100 / 3, 1e-9), f6(used(70)) + ' · ' + f6(used(80)));
  check('closed from 90 s: no flow', [90, 100, 150].every((t) => used(t) === 0 && at(r, 'pipes', 1, 'Q', t) === 0));
  check('a positive flow until 80 s', [0, 60, 70, 80].every((t) => at(r, 'pipes', 1, 'Q', t) > 0));
  check('the result Cv follows the table', rel(at(r, 'valves', 2, 'Cv', 70), 200 / 3) < 1e-6, f6(at(r, 'valves', 2, 'Cv', 70)));
  check('the log: the event at 60 s and "valve closed" at 90 s', events(r, 'core.time.log.table.started').map((e) => e.t).join() === '60' && events(r, 'core.time.log.valve.closed').map((e) => e.t).join() === '90');
}

console.log('\nT10 The steady state in every step');
{
  for (const ex of PumpIt.examples.EXAMPLES) {
    const m = ex.build();
    M.normalizeTime(m);
    for (const scn of m.scenarios.list) {
      const eff = M.effective(m, scn.id);
      if (!M.validate(eff).ok) continue;
      const st = PumpIt.solver.run(eff);
      eff.solution.time = Object.assign(M.newTimeControl(), { on: true, start: q(0, 'h'), stop: q(3, 'h'), step: q(1, 'h') });
      const r = TM.run(eff);
      let bad = 0, n = 0;
      for (const kind of ['pipes', 'junctions', 'pumps', 'valves']) {
        for (const id in st[kind]) {
          for (const f in st[kind][id]) {
            if (typeof st[kind][id][f] !== 'number') continue;
            const s = r.series[kind][id][f];
            for (let i = 0; i < r.times.length; i++) {
              n++;
              const a = s[i], b = st[kind][id][f];
              if (!(Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) <= 1e-12 * Math.abs(b))) bad++;
            }
          }
        }
      }
      check(`${ex.name} [${scn.name}]: ${r.times.length} steps equal to the steady state`, r.ok && !r.stopped && bad === 0 && n > 0, `${n} values${bad ? ', ' + bad + ' differ' : ''}`);
    }
  }
}

console.log('\nT13 Answer key of the reference program');
{
  const m = M.newModel();
  m.system.fluid = { kind: 'water', T: q(70, '°F'), name: 'water' };
  m.solution.time.on = true;
  const ft = (v) => q(v, 'ft');
  junction(m, 'reservoir', 1, { elevation: ft(0), liquidElev: ft(10), surfP: q(0, 'psig') });
  junction(m, 'pump', 2, { elevation: ft(0), mode: 'curve', curve: { x: [0, 500, 1000], y: [300, 380, 250], xUnit: 'gpm', yUnit: 'ft', fit: '2' } });
  junction(m, 'valve', 3, {
    elevation: ft(200), lossModel: 'Cv', Cv: 100,
    time: timeData('Cv', 'single', [{ q: 'tankLevel', obj: 'j:4', op: '>', value: ft(15) }], [table([0, 30, 3600], [100, 0, 0], 's', '')]),
  });
  junction(m, 'reservoir', 4, { elevation: ft(200), liquidElev: ft(200), surfP: q(0, 'psig'), tank: { model: 'open', bottom: ft(200), height: ft(30), shape: 'constant', area: q(150, 'ft²') } });
  const steel = (id, up, down, L) => { const p = M.newPipe(id, up, down); p.length = ft(L); m.pipes.push(p); };
  steel(1, 1, 2, 10); steel(2, 2, 3, 980); steel(3, 3, 4, 10);
  control(m, 60, 1, 'min');
  const r = simulate(m);
  const gpm = (t) => at(r, 'pipes', 2, 'Q', t) / U.CATS.volFlow.gpm;
  check('flow at 0: 504.0 gpm ± 0.15 %', rel(gpm(0), 504.0) <= 0.0015, gpm(0).toFixed(2) + ' gpm');
  check('flow at 10 min: 498.7 gpm ± 0.15 %', rel(gpm(600), 498.7) <= 0.0015, gpm(600).toFixed(2) + ' gpm');
  const h10 = at(r, 'tanks', 4, 'h', 600) / 0.3048, V10 = at(r, 'tanks', 4, 'V', 600) / 0.3048 ** 3;
  check('height in the tank at 10 min: 4.472 ft ± 0.01 ft', near(h10, 4.472, 0.01), h10.toFixed(4) + ' ft');
  check('volume in the tank at 10 min: 670.8 ft³ ± 1.5 ft³', near(V10, 670.8, 1.5), V10.toFixed(2) + ' ft³');
  const hf = at(r, 'tanks', 4, 'h', 3600) / 0.3048;
  const ev = events(r, 'core.time.log.table.started');
  check('final height between 15.5 and 16.5 ft', hf > 15.5 && hf < 16.5, hf.toFixed(3) + ' ft, event at ' + (ev[0] ? ev[0].t / 60 + ' min' : 'none'));
  // review of b26d626, TODO: the valve closed at the end has no K, in the series and at the cursor (4.8·10⁶⁰ there before)
  const iEnd = r.times.length - 1, Kc = r.snapshotAt(iEnd).junctions[3].K;
  check('b26d626 TODO the closed valve has no K at the cursor at 60 min, and an open one keeps it', Number.isNaN(Kc) && Number.isFinite(r.snapshotAt(0).junctions[3].K), String(Kc));
}

console.log('\nT14 Demand without supply');
{
  const m = base();
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0.5, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 2, 1) });
  junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(1 / 256, 'm³/s'), dir: 'out' });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02);
  control(m, 256, 32);
  const r = simulate(m);
  const hs = [0, 32, 64, 96, 128].map((t) => at(r, 'tanks', 1, 'h', t));
  check('levels 0.5, 0.375, 0.25, 0.125 and 0 at 128 s, without a deficit', hs.join() === '0.5,0.375,0.25,0.125,0' && r.totals.tanks[1].def === 0, hs.join(' · '));
  check('the demand left without supply: 0.5 m³ until 256 s', near(r.totals.flows[2].unmet, 0.5, 1e-12) && near(r.totals.flows[2].V, 0.5, 1e-12), f6(r.totals.flows[2].unmet));
  const at128 = (key) => events(r, key).map((e) => e.t).join();
  check('the log: "empty", "pipe closed" and "demand without supply", all at 128 s', at128('core.time.log.tank.empty') === '128' && at128('core.time.log.pipe.closed') === '128' && at128('core.time.log.demand.unsupplied') === '128');
  const { closure } = balance(r, 1);
  check('T12: balance of the tank, and the demand closes with it', Math.abs(closure) <= 1e-9 * 2 && near(r.totals.tanks[1].Vout, r.totals.flows[2].V, 1e-12));
}

console.log('\nTables, checklist and options');
{
  const tb = TM.tables;
  const T = tb.prepare(table([0, 10, 10, 20], [1, 2, 5, 6], 's', ''), { cat: 'none' }, { basis: 'absolute', ctx: {} });
  const o = { repeat: false, interp: 'linear', dataEnd: 'hold' };
  check('two points at the same time: the second applies from that time', tb.valueAt(T, 9.999, o).v < 2 && tb.valueAt(T, 10, o).v === 5 && tb.valueAt(T, 15, o).v === 5.5);
  check('step interpolation', tb.valueAt(T, 15, Object.assign({}, o, { interp: 'step' })).v === 5);
  const K = tb.prepare(table([0, 10], [4, -1], 's', ''), { cat: 'none', space: PumpIt.junctionTypes.shared.K_SPACE }, { basis: 'absolute', ctx: {} });
  check('a ramp of K is interpolated in 1/√K and K < 0 closes', near(tb.valueAt(K, 5, o).v, 16, 1e-12) && tb.valueAt(K, 10, o).v === -1, f6(tb.valueAt(K, 5, o).v));
  // the checklist with the time simulation on
  const m = t4();
  m.solution.time.step = q(0, 's');
  m.junctions[1].time.when[0].obj = 'j:4';
  m.junctions[2].tank.area = q(0, 'm²');
  const v = M.validate(M.effective(m, 'base'));
  check('the checklist: time control, an event on a junction without a tank, a tank without area', !v.ok && v.items.some((i) => i.key === 'time' && !i.ok) && v.undef.has('j:2') && v.undef.has('j:3'));
  m.solution.time.on = false;
  check('with the simulation off, the time data and the tanks are kept and not checked', M.validate(M.effective(m, 'base')).ok);
  // the solver options without the time simulation
  const s = base();
  junction(s, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(5, 'm') });
  junction(s, 'valve', 2, { elevation: q(0, 'm'), closed: true });
  junction(s, 'flow', 3, { elevation: q(0, 'm'), Q: q(10, 'm³/h'), dir: 'out' });
  pipe(s, 1, 1, 2, 10, 0.1, 0.02); pipe(s, 2, 2, 3, 10, 0.1, 0.02);
  const eff = M.effective(s, 'base');
  const r0 = PumpIt.solver.run(eff), r1 = PumpIt.solver.run(eff, { dropUnsupplied: true });
  check('a demand behind a closed valve: an error, or without supply with dropUnsupplied', !r0.ok && r1.ok && r1.unsupplied.length === 1 && r1.unsupplied[0].jid === 3 && r1.pipes[2].m === 0);
}

// ---------- T17: reading the .fth files, written here from Annex A of the specification (no file of another program)
console.log('\nT17 Reading the time data of .fth files');
{
  const FTH = PumpIt.importers.fth;
  // records with the documented positions: a pipe, and a junction with its common block (b+0 … b+45), the tables of the
  // common block closed by −999 at b+68, then the block of its kind from b+69
  function pipeRec({ id, from, to, L = 10, z1 = 0, z2 = 0 }) {
    const blk = new Array(64).fill('0');
    Object.assign(blk, { 0: 'None', 1: '-1', 3: from, 4: to, 5: 10, 6: 'cm', 8: 'None', 10: 'None', 11: 'None', 12: '0', 13: 0.004572, 14: 'cm', 17: 'None', 18: 'None', 19: 'None', 20: 0, 21: '06 None', 22: 1, 23: 1, 26: 'None', 32: 'None', 34: 'None', 36: 'None', 38: 0, 39: 'None', 40: 1 });
    return [id, 'Pipe', 'meters', 'meters', z1, 1, L, z2, 0, 2, 0, 0, 0, 100, 0, 0, ...blk].join(',');
  }
  const TABLES = ['1', '-1', '3', '1', '%ALL%', '3', 'Percent', '1', '100', '2', '100', '3', '100', '0', '2', 'years', '-9999', '-9999', '4', '0', '5', '0', '-999'];
  function juncRec({ type, id, pipes, z = 0, t }) {
    const blk = new Array(46).fill('0');
    Object.assign(blk, { 2: -1, 4: 24, 5: -1, 7: z, 9: 'meters', 14: 'None', 15: 1, 18: 'None', 20: 'None', 22: 'None', 23: 'None', 24: -1, 25: 0, 26: '' });
    return [type, id, 1, 8, 'J' + id, pipes.length, ...pipes, ...blk, ...TABLES, ...t].join(',');
  }
  // the block of the time data as version 1.0 of Annex A.2 wrote it: the trigger, two events of 8 fields, a name, and
  // the tables [1, n, time unit, value unit, pairs, text]. Version 1.1 reads the same fields as tables [key, nY = 1, n,
  // units, rows] after four options, here the zeros of the padding (tests/fth-import.test.cjs writes that layout)
  const ev = (e) => (e ? [e.code, e.cond, e.v, e.unit, 1, e.obj ?? -1, -1, -1] : [-1, -1, 0, 'None', -1, -1, -1, -1]);
  const tbl = (x) => [1, x.pts.length, x.tu, x.vu, ...x.pts.flat(), 'None'];
  const timeBlock = ({ trig, e1, e2, t1, t2 }) => [trig, ...ev(e1), ...ev(e2), 'None', ...tbl(t1), ...(t2 ? tbl(t2) : [1, 0, 'seconds', 'None', 'None'])];
  const pad = (blk, at) => { while (blk.length < at) blk.push('0'); return blk; };
  // blocks of the kinds, padded up to the place of their time data (b+69 is the first field of the block of the kind)
  const valveT = (Cv, time) => [...pad([0, 0, 0, 'None', 0, 'None', -1, 1, 5, 0, 0, 0, 0, 0, 1, 0, 'None', 0, 'None', 0, 'None', Cv, 0, 0, 'None', 0, 1, 0, 'None', 2], 110 - 69), ...timeBlock(time)];
  const flowT = (Q, qu, out, time) => [...pad([0, Q, qu, out ? 1 : 0, 0, 'None', 0, 'None', 0, 'NA', 0, 0, 0], 83 - 69), ...(time ? timeBlock(time) : [])];
  function tankT({ np = 1, P = 0, level, bottom, height, area, model = 1, byHeight = 1, time }) {
    const o = 5 * (np - 1), blk = pad([], 42 + o);
    Object.assign(blk, { [6 + o]: 'meters', [7 + o]: P, [8 + o]: 'barG', [10 + o]: 'None', [12 + o]: 'None', [17 + o]: 'NA', [18 + o]: '' });
    Object.assign(blk, { [19 + o]: model, [20 + o]: byHeight, [21 + o]: level, [22 + o]: 'meters', [24 + o]: bottom, [25 + o]: 'meters', [26 + o]: height, [27 + o]: 'meters', [28 + o]: 0, [29 + o]: area, [30 + o]: 'meters2' });
    return time ? [...blk, ...timeBlock(time)] : blk;
  }
  function pumpT(time) {
    const cfgs = ['', -1, -1, 'None', 200, 1, 3, 50, 0, -0.00154321, 'Table1', 1, 0, 2, -9999, 1, 0, 0, -1, 'None', 0, 'None', -1, -1, -1, -1, -1, -1, -1, 'None'];
    const post = [1, 0, -1, 0, 0, 'None', 0, 0, 'None', '', 0, 0, 'None'];
    return [...pad([0, 0, 0, 'None', 0, 0, 'meters', 0, 'm3/hr', 0, 'Percent', 1, 1, ...cfgs, ...post], 168 - 69), ...timeBlock(time)];
  }
  const fthText = (junctions, pipes, transient, analysis = 2) => [
    'Synthetic file written by tests/time.test.cjs', '[SCENARIO MANAGER]', 'Number of Scenarios= 1', 'Scenario #1= Base Scenario,,0,,0,0,0,0',
    '[SETTINGS]', 'AnalysisType=' + analysis, '[FLUID DATA]', 'Number of Fluids= 1', 'Fluid 1= Water,0,Water,0', 'Ambient Pressure= 1,atm',
    'Temperature= 20,deg. C', 'Density= 998.2,kg/m3', 'Viscosity= 1.002,centipoise', 'Vapor Pressure= 2.339,kPa', 'Gravity= 1',
    '[TRANSIENT CONTROL]', ...Object.entries(transient).map(([k, v]) => `${k}= ${v}`),
    '[JUNCTIONS -- SCENARIO #1 -- Base Scenario]', ...junctions, '[PIPES -- SCENARIO #1 -- Base Scenario]', ...pipes,
  ].join('\r\n') + '\r\n';
  const text = fthText([
    juncRec({ type: 2, id: 1, pipes: [-1], t: tankT({ level: 10, bottom: 0, height: 20, area: 1, model: 0, byHeight: 0 }) }),
    juncRec({ type: 17, id: 2, pipes: [1, -2], t: pumpT({ trig: 2, e1: { code: 21, cond: 3, v: 2, unit: 'meters', obj: 4 }, e2: { code: 21, cond: 1, v: 4, unit: 'meters', obj: 4 }, t1: { tu: 'seconds', vu: 'Percent', pts: [[0, 100]] }, t2: { tu: 'seconds', vu: 'Percent', pts: [[0, 0]] } }) }),
    juncRec({ type: 8, id: 3, pipes: [2, -3], z: 20, t: valveT(100, { trig: 1, e1: { code: 21, cond: 1, v: 15, unit: 'feet', obj: 4 }, t1: { tu: 'seconds', vu: 'None', pts: [[0, 100], [30, 0]] } }) }),
    juncRec({ type: 2, id: 4, pipes: [3], z: 20, t: tankT({ level: 2, bottom: 20, height: 10, area: 5 }) }),
    juncRec({ type: 2, id: 5, pipes: [-4], t: tankT({ level: 30, bottom: 0, height: 40, area: 1, model: 0, byHeight: 0 }) }),
    juncRec({ type: 3, id: 6, pipes: [4], t: flowT(18, 'm3/hr', true, { trig: 0, t1: { tu: 'hours', vu: 'm3/hr', pts: [[0, 18], [6, 18], [12, 40], [18, 30], [24, 18]] } }) }),
    juncRec({ type: 3, id: 7, pipes: [-5], t: flowT(10, 'm3/hr', false, { trig: 1, e1: { code: 99, cond: 1, v: 1, unit: 'None', obj: 8 }, t1: { tu: 'seconds', vu: 'm3/hr', pts: [[0, 20]] } }) }),
    juncRec({ type: 2, id: 8, pipes: [5, -6], t: tankT({ np: 2, level: 3, bottom: 0, height: 6, area: 2 }) }),
    juncRec({ type: 3, id: 9, pipes: [6], t: flowT(5, 'm3/hr', true) }),
  ], [
    pipeRec({ id: 1, from: 1, to: 2 }), pipeRec({ id: 2, from: 2, to: 3, L: 100, z2: 20 }), pipeRec({ id: 3, from: 3, to: 4, z1: 20, z2: 20 }),
    pipeRec({ id: 4, from: 5, to: 6 }), pipeRec({ id: 5, from: 7, to: 8 }), pipeRec({ id: 6, from: 8, to: 9 }),
  ], {
    StartTime: 0, StopTime: 2, TimeUnits: 'hours', TimeStep: 5, TimeStepUnits: 'minutes', Frequency: 2, TotalSteps: 24,
    DifferenceMethod: 0, RelativeTolerance: 1e-5, AbsoluteTolerance: 0.0001, AbsoluteToleranceUnits: 'feet', MaxIterations: 10000, Relaxation: 1,
  });
  const res = FTH.read(text, { name: 'time.fth' });
  const m = res.model, J = (id) => m.junctions.find((j) => j.id === id);
  const tc = m.solution.time;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check('the time control', tc.on === true && same(tc.start, q(0, 'h')) && same(tc.stop, q(2, 'h')) && same(tc.step, q(5, 'min')) && tc.saveEvery === 2 && tc.method === 'forward'
    && tc.relTol === 1e-5 && same(tc.absTol, q(0.0001, 'ft')) && tc.maxIter === 10000 && tc.relax === 1, JSON.stringify([tc.start, tc.stop, tc.step]));
  check('the note of a time simulation', res.notes.some((n) => n.key === 'timeControl'));
  const v = J(3).time;
  check('a valve with an event on the level of a tank', v && v.what === 'Cv' && v.start === 'single' && same(v.when, [{ q: 'tankLevel', obj: 'j:4', op: '>=', value: q(15, 'ft') }])
    && same(v.tables, [{ t: [0, 30], v: [100, 0], tUnit: 's', vUnit: '' }]) && v.basis === 'absolute' && v.repeat === false, JSON.stringify(v && v.when));
  const p = J(2).time;
  check('a pump with two cyclic events', p && p.what === 'speed' && p.start === 'dualCyclic' && p.when.length === 2 && p.when[0].op === '<=' && p.when[1].op === '>='
    && same(p.tables.map((x) => x.v), [[100], [0]]) && p.tables.every((x) => x.vUnit === '%'), JSON.stringify(p && p.tables));
  const fl = J(6).time;
  check('an imposed flow with a table of 24 h', fl && fl.what === 'Q' && fl.start === 'time' && same(fl.tables[0], { t: [0, 6, 12, 18, 24], v: [18, 18, 40, 30, 18], tUnit: 'h', vUnit: 'm³/h' }));
  check('the notes of the time data (repetition, relative values, use: assumed)', ['J2', 'J3', 'J6'].every((o) => res.notes.some((n) => n.key === 'timeData' && n.objs.includes(o))));
  const t4 = J(4).tank, t8 = J(8).tank;
  check('a finite open tank with one pipe', t4 && t4.model === 'open' && same(t4.bottom, q(20, 'm')) && same(t4.height, q(10, 'm')) && same(t4.area, q(5, 'm²')) && same(J(4).liquidElev, q(22, 'm')), JSON.stringify(J(4).liquidElev));
  check('a finite open tank with two pipes', t8 && t8.model === 'open' && same(t8.bottom, q(0, 'm')) && same(t8.height, q(6, 'm')) && same(t8.area, q(2, 'm²')) && same(J(8).liquidElev, q(3, 'm')));
  check('the infinite reservoirs stay infinite', !J(1).tank && !J(5).tank);
  check('an event of unknown code: a note, and no time data for the junction', !J(7).time && res.notes.some((n) => n.key === 'timeEvent' && n.objs.includes('J7')));
  const eff = M.effective(m, 'base');
  const vv = M.validate(eff);
  check('the imported model is complete for the time simulation', vv.ok, JSON.stringify([...vv.undef]));
  const r = vv.ok ? TM.run(eff) : null;
  check('and it runs', r && r.ok && !r.stopped && r.times.length === 13, r ? `${r.times.length} recorded steps, ${r.events.length} events` : '');
  const off = FTH.read(text.replace('AnalysisType=2', 'AnalysisType=1'), { name: 'steady.fth' }).model;
  check('a steady analysis keeps the time data with the simulation off', off.solution.time.on === false && !!off.junctions.find((j) => j.id === 3).time);
  // F2: a closed tank keeps its model, with the exponent of its gas for the user; an event on the opening of a control
  // valve is read, and the user gives the characteristic of the valve
  const text2 = text
    .replace(juncRec({ type: 2, id: 8, pipes: [5, -6], t: tankT({ np: 2, level: 3, bottom: 0, height: 6, area: 2 }) }), juncRec({ type: 2, id: 8, pipes: [5, -6], t: tankT({ np: 2, level: 3, bottom: 0, height: 6, area: 2, model: 2, P: 2 }) }))
    .replace(juncRec({ type: 3, id: 7, pipes: [-5], t: flowT(10, 'm3/hr', false, { trig: 1, e1: { code: 99, cond: 1, v: 1, unit: 'None', obj: 8 }, t1: { tu: 'seconds', vu: 'm3/hr', pts: [[0, 20]] } }) }),
      juncRec({ type: 3, id: 7, pipes: [-5], t: flowT(10, 'm3/hr', false, { trig: 1, e1: { code: 25, cond: 3, v: 40, unit: 'Percent', obj: 3 }, t1: { tu: 'seconds', vu: 'm3/hr', pts: [[0, 20]] } }) }));
  const res2 = FTH.read(text2, { name: 'time2.fth' });
  const J2 = (id) => res2.model.junctions.find((j) => j.id === id);
  const t8c = J2(8).tank;
  check('F2: a closed tank, with its exponent left for the user', t8c && t8c.model === 'closed' && t8c.gas.n === null && res2.notes.some((n) => n.key === 'tankClosed' && n.level === 'missing' && n.objs.includes('J8')));
  check('F2: an event on the opening of a valve, with a note on its characteristic', same(J2(7).time.when, [{ q: 'opening', obj: 'j:3', op: '<=', value: q(40, '%') }]) && res2.notes.some((n) => n.key === 'timeOpening' && n.objs.includes('J7')));
}

// ==================== phase F2: complements
// ---------- T15: a closed tank filled from below
function t15(n, more = {}) {
  const m = base();
  junction(m, 'flow', 1, { elevation: q(0, 'm'), Q: q(1 / 64, 'm³/s'), dir: 'in' });
  junction(m, 'reservoir', 2, {
    elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(200, 'kPa(a)'),
    tank: tank(0, 4, 2, { model: 'closed', gas: Object.assign({ n, pMax: q(null, 'kPa(a)'), pMin: q(null, 'kPa(a)') }, more) }),
  });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02);
  return m;
}
console.log('\nT15 Closed tank (F2)');
{
  const m1 = t15(1); control(m1, 128, 16);
  const r1 = simulate(m1);
  const kPa = (r, t) => at(r, 'tanks', 2, 'Pg', t) / 1e3;
  const exp1 = [200, 218.1818, 240, 266.6667, 300], exp14 = [200, 225.9092, 258.1569, 299.1880, 352.8237];
  const ts = [0, 32, 64, 96, 128];
  check('n = 1: the gas pressure at 0, 32, 64, 96 and 128 s', ts.every((t, i) => near(kPa(r1, t), exp1[i], 1e-4)), ts.map((t) => kPa(r1, t).toFixed(4)).join(' · '));
  const m14 = t15(1.4); control(m14, 128, 16);
  const r14 = simulate(m14);
  check('n = 1.4: the gas pressure at 0, 32, 64, 96 and 128 s', ts.every((t, i) => near(kPa(r14, t), exp14[i], 1e-4)), ts.map((t) => kPa(r14, t).toFixed(4)).join(' · '));
  check('the gas volume: 6 m³ at the start, 5 m³ at 64 s', near(at(r1, 'tanks', 2, 'Vg', 0), 6, 1e-12) && near(at(r1, 'tanks', 2, 'Vg', 64), 5, 1e-12));
  // with a relief at 350 kPa
  const mr = t15(1, { pMax: q(350, 'kPa(a)') }); control(mr, 448, 16);
  const rr = simulate(mr);
  check('pMax = 350 kPa: 342.857 kPa at 160 s', near(kPa(rr, 160), 342.857, 1e-3), kPa(rr, 160).toFixed(3));
  check('at 176 s the pressure is held at 350 kPa, and the log shows the relief', near(kPa(rr, 176), 350, 1e-9) && events(rr, 'core.time.log.tank.relief').some((e) => e.t === 176), kPa(rr, 176).toFixed(3));
  const full = events(rr, 'core.time.log.tank.full');
  check('full of liquid at 384 s', full.length === 1 && full[0].t === 384 && near(at(rr, 'tanks', 2, 'h', 384), 4, 1e-12), full.map((e) => e.t).join(','));
  const o = rr.totals.tanks[2];
  check('then 0.25 m³ overflow per step through the relief (1 m³ at 448 s)', near(o.over, 1, 1e-12) && near(at(rr, 'tanks', 2, 'Pg', 448) / 1e3, 350, 1e-9), 'overflow ' + f6(o.over));
  check('T12: the balance of the closed tank closes', Math.abs(balance(rr, 2).closure) <= 1e-9 * 8);
  // without a relief the tank stops the run when it fills
  const mf = t15(1); control(mf, 448, 16);
  const rf = TM.run(M.effective(mf, 'base'));
  check('without a relief, a closed tank full of liquid stops the run at 384 s', rf.stopped && rf.stopped.reason === 'error' && rf.stopped.t === 384 && /full of liquid/.test(rf.stopped.errors[0]), rf.stopped && rf.stopped.errors[0]);
  // with a vent: a tank drained below its vent pressure takes gas in
  const mv = t15(1, { pMin: q(160, 'kPa(a)') });
  mv.junctions[0].dir = 'out';
  control(mv, 112, 16);
  const rv = simulate(mv);
  // Vg from 6 to 6.5 m³ at 32 s: 200·6/6.5 = 184.6 kPa; 160 kPa at 96 s; at 112 s, 154.8 kPa is held at 160 kPa
  check('a vent holds the pressure at its value, and the log shows it', near(kPa(rv, 32), 200 * 6 / 6.5, 1e-9) && near(kPa(rv, 96), 160, 1e-9) && near(kPa(rv, 112), 160, 1e-9) && events(rv, 'core.time.log.tank.vent').map((e) => e.t).join() === '112', kPa(rv, 112).toFixed(4));
  // the checklist of a closed tank
  const bad = t15(0, { pMax: q(150, 'kPa(a)'), pMin: q(180, 'kPa(a)') }); control(bad, 128, 16);
  const ck = M.validate(M.effective(bad, 'base'));
  const txt = JSON.stringify([...ck.undef].concat(ck.items.map((i) => i.detail)));
  check('the checklist: exponent, vent below the relief, gas pressure between them', !ck.ok && /exponent/.test(JSON.stringify(M.checkJunction(M.effective(bad, 'base'), M.effective(bad, 'base').junctions[1])))
    && /vent pressure below the relief/.test(JSON.stringify(M.checkJunction(M.effective(bad, 'base'), M.effective(bad, 'base').junctions[1]))), txt.slice(0, 80));
}

console.log('\nLevel or pressure unknown at the start (F2)');
{
  // two reservoirs at 30 m and 0 m through two equal pipes; a tank hangs on the middle junction by a third pipe, where
  // the energy grade line is at 15 m
  function floating(tk, level) {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(30, 'm'), liquidElev: q(30, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'branch', 2, { elevation: q(0, 'm'), source: q(0, 'm³/s') });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'reservoir', 4, { elevation: q(0, 'm'), liquidElev: q(level, 'm'), surfP: q(0, 'kPa(g)'), tank: tk });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02);
    pipe(m, 2, 2, 3, 100, 0.1, 0.02);
    pipe(m, 3, 2, 4, 10, 0.1, 0.02);
    control(m, 600, 60);
    return m;
  }
  const r = simulate(floating(tank(0, 20, 1, { known: { level: false, pressure: true } }), 3));
  check('an open tank of unknown level starts at the grade line of its junction (15 m)', near(at(r, 'tanks', 4, 'zs', 0), 15, 1e-9) && near(at(r, 'tanks', 4, 'V', 0), 15, 1e-9), f6(at(r, 'tanks', 4, 'zs', 0)));
  check('and stays there, without flow, from the first step on', near(at(r, 'tanks', 4, 'zs', 600), 15, 1e-6) && Math.abs(at(r, 'pipes', 3, 'Q', 60)) < 1e-6, f6(at(r, 'tanks', 4, 'zs', 600)));
  check('the start of the totals is the volume found', near(r.totals.tanks[4].V0, 15, 1e-9));
  const rc = simulate(floating(tank(0, 20, 1, { model: 'closed', gas: { n: 1, pMax: q(null, 'kPa(a)'), pMin: q(null, 'kPa(a)') }, known: { level: true, pressure: false } }), 12));
  const Pexp = 101325 + 1000 * 9.80665 * 3;
  check('a closed tank of unknown pressure starts with the gas that holds its level against the junction', near(at(rc, 'tanks', 4, 'Pg', 0), Pexp, 1e-3) && near(at(rc, 'tanks', 4, 'zs', 600), 12, 1e-6), (at(rc, 'tanks', 4, 'Pg', 0) / 1e3).toFixed(4) + ' kPa');
  const out = TM.run(M.effective(floating(tank(0, 10, 1, { known: { level: false, pressure: true } }), 3), 'base'));
  check('a level found outside the tank stops the run at the start', out.stopped && /outside the tank/.test(out.stopped.errors[0]), out.stopped && out.stopped.errors[0]);
  const both = floating(tank(0, 20, 1, { model: 'closed', gas: { n: 1, pMax: q(null, 'kPa(a)'), pMin: q(null, 'kPa(a)') }, known: { level: false, pressure: false } }), 3);
  check('the level and the pressure of a closed tank cannot both be unknown (an open tank has its pressure)', /level or the pressure known/.test(JSON.stringify(M.checkJunction(M.effective(both, 'base'), M.effective(both, 'base').junctions[3]))));
}

console.log('\nCombined events (F2)');
{
  // T4 with the start of the pump by a combined event: the level at or below 2 m and the time at or after 2000 s
  const m = t4();
  m.events = [
    { name: 'low', cond: { q: 'tankLevel', obj: 'j:3', op: '<=', value: q(2, 'm') } },
    { name: 'late', cond: { q: 'time', op: '>=', value: q(2000, 's') } },
    { name: 'go', op: 'and', of: ['low', 'late'] },
  ];
  Object.assign(m.junctions[1].time, { start: 'combined', combined: 'go', when: [], tables: [table([0], [3 / 64], 's', 'm³/s')] });
  const r = simulate(m);
  const ev = events(r, 'core.time.log.table.started');
  check('"and": the pump starts at the first step where both hold (2048 s)', ev.length === 1 && ev[0].t === 2048, ev.map((e) => e.t).join(','));
  const eff = M.effective(m, 'base');
  check('the events of the model reach the effective model of a scenario', Array.isArray(eff.events) && eff.events.length === 3);
  const S = (t, h) => ({ t, ta: 0, sol: { pipes: {}, junctions: {}, pumps: {}, valves: {} }, model: eff, si: (x, c) => U.toSI(x.value, x.unit, c), tank: () => ({ h, zs: h, V: 8 * h }) });
  const ctx = { patm: 101325, rho: 1000 };
  const named = (ev2) => { const mm = M.clone(eff); mm.events = eff.events.concat([ev2]); return TM.events.prepareNamed(mm, ev2.name, ctx); };
  const or = named({ name: 'either', op: 'or', of: ['low', 'late'] }), not = named({ name: 'neither', op: 'not', of: ['low', 'late'] });
  check('"or" and "not"', TM.events.holds(or, S(0, 1)) && !TM.events.holds(or, S(0, 3)) && TM.events.holds(not, S(0, 3)) && !TM.events.holds(not, S(2500, 3)));
  const cyc = M.clone(eff);
  cyc.events = [{ name: 'a', op: 'or', of: ['b', 'low'] }, { name: 'b', op: 'and', of: ['a', 'late'] }].concat(eff.events);
  check('an event inside itself is refused, and a junction cannot use it', TM.events.checkNamed(cyc).includes('events.cycle') && !TM.events.namedOk(cyc, 'a') && TM.events.namedOk(cyc, 'go'));
  const miss = M.clone(eff);
  miss.events = [{ name: 'x', op: 'and', of: ['low', 'nothing'] }, { name: 'x', cond: { q: 'time', op: '>=', value: q(1, 'h') } }];
  check('a missing event and a repeated name are refused', TM.events.checkNamed(miss).includes('events.ref') && TM.events.checkNamed(miss).includes('events.duplicate'));
  // a difference of two objects: the levels of two tanks
  const c = TM.events.prepare({ q: 'pStag', obj: 'p:1', end: 'in', obj2: 'p:1', end2: 'out', op: '>', value: q(1, 'kPa') }, eff, ctx);
  const sol = { pipes: { 1: { P0in: 205000, P0out: 203500 } }, junctions: {}, pumps: {}, valves: {} };
  check('a difference of a quantity between two places (1.5 kPa > 1 kPa)', TM.events.holds(c, { t: 0, ta: 0, sol, model: eff, si: () => NaN, tank: () => null }) && c.v === 1000);
}

console.log('\nCheck valves (F2)');
{
  function line(z1, z2, type, more = {}) {
    const m = base();
    m.solution.time.on = false;
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(z1, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, type, 2, Object.assign({ elevation: q(0, 'm') }, more));
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(z2, 'm'), surfP: q(0, 'kPa(g)') });
    pipe(m, 1, 1, 2, 50, 0.1, 0.02);
    pipe(m, 2, 2, 3, 50, 0.1, 0.02);
    return m;
  }
  const solve = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const fwd = solve(line(10, 0, 'check', { K: 2 })), ref = solve(line(10, 0, 'valve', { K: 2 }));
  check('forward flow: open, with the loss of its K', fwd.ok && fwd.states[2] === 'open' && near(fwd.pipes[1].Q, ref.pipes[1].Q, 1e-9 * ref.pipes[1].Q), f6(fwd.pipes[1].Q * 1e3) + ' L/s');
  const back = solve(line(0, 10, 'check', { K: 2 }));
  check('reverse flow: it closes, and nothing flows', back.ok && back.states[2] === 'closed' && back.pipes[1].Q === 0 && /closed/.test(back.valves[2].state));
  const held = solve(line(10, 0, 'check', { K: 2, vClose: q(10, 'm/s') }));
  check('a closing velocity above the flow keeps it closed', held.ok && held.states[2] === 'closed');
  // over time: the upstream level rises from 0 to 20 m in 200 s; the valve opens once it passes 10 m (and logs it)
  const m = line(0, 10, 'check', { K: 2 });
  m.solution.time.on = true;
  m.junctions[0].time = timeData('level', 'time', [], [table([0, 200], [0, 20], 's', 'm')]);
  control(m, 200, 10);
  const r = simulate(m);
  const op = events(r, 'core.time.log.check.open');
  check('over time: closed while the level is below 10 m, open from 110 s, in the log', op.length === 1 && op[0].t === 110 && at(r, 'pipes', 1, 'Q', 100) === 0 && at(r, 'pipes', 1, 'Q', 120) > 0, op.map((e) => e.t).join(','));
  // a pump with its check valve against a head above its shutoff: no flow; with the head falling, it opens
  const pm = line(0, 50, 'pump', { mode: 'curve', curve: { x: [0, 108, 180], y: [40, 25.6, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' }, state: 'on', noReverse: true });
  const pr = solve(pm);
  pm.junctions[1].noReverse = false;
  const pb = solve(pm);
  check('a pump with a check valve against 50 m (shutoff 40 m): closed, no flow; without it, reverse flow', pr.ok && pr.states[2] === 'shut' && pr.pipes[1].Q === 0 && pr.pumps[2].checkClosed === true && pb.ok && pb.pipes[1].Q < 0);
  pm.junctions[1].noReverse = true;
  pm.solution.time.on = true;
  pm.junctions[2].time = timeData('level', 'time', [], [table([0, 100], [50, 30], 's', 'm')]);
  control(pm, 100, 10);
  const rp = simulate(pm);
  const ro = rp.events.filter((e) => e.obj === 'j:2' && /check/.test(e.key));
  check('over time the check valve of the pump opens once the head is below its shutoff (from 60 s)', ro.length === 1 && ro[0].key === 'core.time.log.check.open' && ro[0].t === 60 && at(rp, 'pipes', 1, 'Q', 50) === 0 && at(rp, 'pipes', 1, 'Q', 60) > 0, ro.map((e) => e.t + ' ' + e.key).join(','));
  // a model saved before the check valve was removed opens as a check valve with the fields it lacks, closed when its
  // special condition closed it
  const old = line(10, 0, 'check', {});
  for (const k of ['vClose', 'dPopen', 'closed']) delete old.junctions[1][k];
  old.junctions[1].special = 'closed';
  M.migrate(old);
  check('an old check valve gets its new fields, and stays closed', old.junctions[1].type === 'check' && JSON.stringify(old.junctions[1].vClose) === JSON.stringify(q(0, 'm/s')) && old.junctions[1].closed === true);
}

console.log('\nOpening with the characteristic of the valve (F2)');
{
  function valveLine(more) {
    const m = base();
    m.solution.time.on = false;
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'valve', 2, Object.assign({ elevation: q(0, 'm') }, more));
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02);
    pipe(m, 2, 2, 3, 10, 0.1, 0.02);
    return m;
  }
  const Q = (more) => PumpIt.solver.run(M.effective(valveLine(more), 'base')).pipes[1].Q;
  check('linear: an opening of 50 % is half the Cv', near(Q({ lossModel: 'opening', CvMax: 100, char: 'linear', open: 50 }), Q({ lossModel: 'Cv', Cv: 50 }), 1e-12));
  const ep = 100 * Math.pow(50, -0.5);
  check('equal percentage: Cv = Cvmax·R^(x−1) (R = 50, 50 %: Cv = 14.142)', near(Q({ lossModel: 'opening', CvMax: 100, char: 'equalPct', R: 50, open: 50 }), Q({ lossModel: 'Cv', Cv: ep }), 1e-12));
  const shut = PumpIt.solver.run(M.effective(valveLine({ lossModel: 'opening', CvMax: 100, char: 'equalPct', R: 50, open: 0 }), 'base'));
  check('an opening of 0 closes the valve, also in equal percentage', shut.ok && shut.pipes[1].Q === 0 && shut.valves[2].open === 0);
  check('the results give the opening', PumpIt.solver.run(M.effective(valveLine({ lossModel: 'opening', CvMax: 100, char: 'linear', open: 35 }), 'base')).valves[2].open === 35);
  // over time: the opening from 100 % to 0 in 30 s, after 60 s (as T8)
  const m = valveLine({ lossModel: 'opening', CvMax: 100, char: 'linear', open: 100 });
  m.solution.time.on = true;
  m.junctions[1].time = timeData('open', 'single', [{ q: 'time', op: '>=', value: q(60, 's') }], [table([0, 30], [100, 0], 's', '%')]);
  control(m, 150, 10);
  const r = simulate(m);
  check('a table of the opening: 66.67 % at 70 s, closed from 90 s', near(at(r, 'valves', 2, 'open', 70), 200 / 3, 1e-9) && at(r, 'pipes', 1, 'Q', 90) === 0 && events(r, 'core.time.log.valve.closed').some((e) => e.t === 90));
  // a control valve with a characteristic: its opening is the inverse of its Cv
  const cm = valveLine({});
  cm.junctions[1] = Object.assign(M.newJunction('control', 2, 0, 0), { elevation: q(0, 'm'), ctype: 'FCV', setQ: q(10, 'L/s'), char: 'linear', CvMax: 400 });
  const cr = PumpIt.solver.run(M.effective(cm, 'base'));
  check('a control valve gives its opening from its Cv (linear: 100·Cv/Cvmax)', cr.ok && near(cr.valves[2].open, 100 * cr.valves[2].Cv / 400, 1e-9) && cr.valves[2].open > 0 && cr.valves[2].open < 100, (cr.valves[2].open || NaN).toFixed(3) + ' %');
  // a condition on the opening
  const effc = M.effective(cm, 'base');
  const pc = TM.events.prepare({ q: 'opening', obj: 'j:2', op: '<', value: q(cr.valves[2].open + 1, '%') }, effc, { patm: 101325 });
  check('a condition on the opening of a valve', TM.events.check({ q: 'opening', obj: 'j:2', op: '<', value: q(5, '%') }, effc).length === 0 && TM.events.holds(pc, { t: 0, ta: 0, sol: cr, model: effc, si: () => NaN, tank: () => null }));
  const nochar = M.clone(effc); nochar.junctions[1].char = 'none';
  check('… which needs a characteristic', TM.events.check({ q: 'opening', obj: 'j:2', op: '<', value: q(5, '%') }, nochar).includes('object'));
}

console.log('\nEnergy cost (F2)');
{
  // a pump between two reservoirs, at a constant power; 1 per kWh from 0 to 6 h, 2 from 6 h on
  function pumping(stopH) {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'pump', 2, { elevation: q(0, 'm'), mode: 'curve', state: 'on', curve: { x: [0, 108, 180], y: [50, 32, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' } });
    junction(m, 'reservoir', 3, { elevation: q(20, 'm'), liquidElev: q(20, 'm'), surfP: q(0, 'kPa(g)') });
    pipe(m, 1, 1, 2, 10, 0.15, 0.02);
    pipe(m, 2, 2, 3, 190, 0.15, 0.02);
    control(m, stopH, 0.5, 'h', { tariff: { use: true, currency: 'R$', t: [0, 6], v: [1, 2], tUnit: 'h' } });
    return m;
  }
  const r = simulate(pumping(12));
  const P = at(r, 'pumps', 2, 'Pshaft', 0);
  const c = r.totals.cost;
  check('cost of 12 h: P·(6 h × 1 + 6 h × 2) per kWh', near(c.total, P / 1000 * 18, 1e-9 * P) && near(r.totals.pumps[2].cost, c.total, 1e-12) && c.currency === 'R$', c.total.toFixed(4) + ' R$');
  check('no yearly estimate for half a day', Number.isNaN(c.annual));
  const r24 = simulate(pumping(24));
  const c24 = r24.totals.cost;
  check('a whole day: the yearly estimate is 365 days of it', near(c24.total, P / 1000 * (6 + 18 * 2), 1e-9 * P) && near(c24.annual, 365 * c24.total, 1e-9 * c24.total), c24.annual.toFixed(2));
  check('the tariff repeats every day', near(TM.cost.priceAt({ hs: [0, 21600], ps: [1, 2] }, 86400 + 3600), 1, 0) && TM.cost.priceAt({ hs: [0, 21600], ps: [1, 2] }, 86400 + 30000) === 2);
  const badT = pumping(12); badT.solution.time.tariff.t = [1, 6];
  check('the checklist of the tariff (its first time is 0)', !M.validate(M.effective(badT, 'base')).ok && TM.cost.check(badT.solution.time.tariff).includes('tariff'));
}

console.log('\nHorizontal cylinder (F2)');
{
  const T = TM.tanks.prepare({ id: 1, type: 'reservoir', elevation: q(0, 'm'), liquidElev: q(0, 'm'), tank: { model: 'open', bottom: q(0, 'm'), shape: 'horizontalCylinder', diameter: q(2, 'm'), length: q(5, 'm') } },
    { pipes: [], junctions: [] }, (x, c) => U.toSI(x.value, x.unit, c));
  check('full: π·R²·L, half full at h = R', near(T.Vmax, Math.PI * 5, 1e-12) && near(TM.tanks.volumeOf(T, 1), Math.PI * 2.5, 1e-12) && near(TM.tanks.levelOf(T, Math.PI * 2.5), 1, 1e-11));
  const hs = [0.1, 0.5, 1.3, 1.9];
  check('the level from the volume (bisection to 1e-12 m)', hs.every((h) => near(TM.tanks.levelOf(T, TM.tanks.volumeOf(T, h)), h, 2e-12)));
  // a tank 10 km wide (10000 typed in m instead of mm): 1e-12 m is below the precision of its levels
  const W = TM.tanks.prepare({ id: 1, type: 'reservoir', elevation: q(0, 'm'), liquidElev: q(0, 'm'), tank: { model: 'open', bottom: q(0, 'm'), shape: 'horizontalCylinder', diameter: q(10000, 'm'), length: q(5, 'm') } },
    { pipes: [], junctions: [] }, (x, c) => U.toSI(x.value, x.unit, c));
  check('a tank 10 km wide: the level of a nearly full tank comes back (was a tab that hung)', Math.abs(TM.tanks.levelOf(W, TM.tanks.volumeOf(W, 9000)) - 9000) < 1e-6);
  // filled from below at 0.1 m³/s: 1 m³ every 10 s
  const m = base();
  junction(m, 'flow', 1, { elevation: q(0, 'm'), Q: q(0.1, 'm³/s'), dir: 'in' });
  junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)'), tank: { model: 'open', bottom: q(0, 'm'), height: q(1, 'm'), shape: 'horizontalCylinder', diameter: q(2, 'm'), length: q(5, 'm') } });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02);
  control(m, 200, 10);
  const r = simulate(m);
  check('filling: the level of the volume at every step, and full at 160 s (15.708 m³)', [50, 100, 150].every((t) => near(at(r, 'tanks', 2, 'h', t), TM.tanks.levelOf(T, t / 10), 1e-12)) && events(r, 'core.time.log.tank.full')[0].t === 160);
}

console.log('\nExact time of an event (F2, optional)');
{
  // T3: without the option the pump stops at the step after the level passes 8 m; with it, at the crossing itself
  const r0 = simulate(t3());
  const h1 = at(r0, 'tanks', 3, 'h', 4860), h2 = at(r0, 'tanks', 3, 'h', 4920);
  const tStar = 4860 + 60 * (8 - h1) / (h2 - h1);
  const m = t3();
  m.solution.time.exactEvents = true;
  const r = simulate(m);
  const ev = events(r, 'core.time.log.table.started');
  check('the event fires at the crossing of 8 m, between two steps', ev.length === 1 && near(ev[0].t, tStar, 1e-9) && ev[0].t > 4860 && ev[0].t < 4920, ev.map((e) => e.t.toFixed(3)).join(','));
  const i = [...r.times].findIndex((x) => x === ev[0].t);
  check('a step is recorded at that time, marked as such, and the pump stops there', i > 0 && r.exact[i] === 1 && r.steps[i] === 81 && r.series.pipes[2].Q[i] === 0);
  check('so the level stops at 8 m (8.109918 m without the option)', near(at(r, 'tanks', 3, 'h', 7200), 8, 1e-9) && near(at(r0, 'tanks', 3, 'h', 7200), 8.109918, 1e-5), f6(at(r, 'tanks', 3, 'h', 7200)));
  check('the step at the event is solved again from its snapshot', near(r.snapshotAt(i).pipes[2].Q, 0, 0) && r.snapshot(81).time.t === 4860);
  check('T12: the balance of the tank still closes', Math.abs(balance(r, 3).closure) <= 1e-9 * 200);
  const mc = t3();
  Object.assign(mc.solution.time, { exactEvents: true, method: 'central' });
  check('with the central method the option is not used', !simulate(mc).exact.some((x) => x));
}

// ==================== phase F3: gas vessels
// a vessel of 1 m³ of air at 1000 kPa and 293.15 K discharging through a short wide pipe and a nozzle (Cd 0.62, a hole
// of 10 mm) to 101.325 kPa
function blowdown(mode, step, stop = 60) {
  const m = base();
  m.system.regime = 'compressible';
  m.system.gasMode = mode;
  m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'air', Z: 1, T: q(293.15, 'K') });
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)'), vessel: { model: 'finite', volume: q(1, 'm³') } });
  junction(m, 'spray', 2, { elevation: q(0, 'm'), sprayModel: 'CdA', Cd: 0.62, dHole: q(10, 'mm'), nHoles: 1, Pext: q(101.325, 'kPa(a)') });
  pipe(m, 1, 1, 2, 0.1, 0.5, 0.02);
  control(m, stop, step);
  return m;
}
const kPaV = (r, t) => at(r, 'tanks', 1, 'Pv', t) / 1e3;
console.log('\nT18 Isothermal gas vessel, choked discharge (F3)');
{
  const kk = 1.4, R = 287.0550, T = 293.15, A = 0.62 * Math.PI * 0.01 * 0.01 / 4;
  const c = A * Math.sqrt(kk / (R * T)) * Math.pow(2 / (kk + 1), (kk + 1) / (2 * (kk - 1)));
  const tau = 1 / (c * R * T);
  check('the exact solution of the case (τ = 103.3881 s)', near(tau, 103.3881, 1e-4) && near(1000 * Math.exp(-30 / tau), 748.137, 1e-3) && near(1000 * Math.exp(-60 / tau), 559.709, 1e-3), 'τ = ' + tau.toFixed(4) + ' s');
  const r1 = simulate(blowdown('isothermal', 1));
  check('forward, Δt = 1 s: P(60 s) = 558.131 kPa (0.1 %)', rel(kPaV(r1, 60), 558.131) < 1e-3, kPaV(r1, 60).toFixed(3));
  const r05 = simulate(blowdown('isothermal', 0.5));
  check('forward, Δt = 0.5 s: P(60 s) = 558.922 kPa (0.1 %)', rel(kPaV(r05, 60), 558.922) < 1e-3, kPaV(r05, 60).toFixed(3));
  check('against the exact solution at 30 s (0.2 %, the error of the step)', rel(kPaV(r05, 30), 748.137) < 2e-3, kPaV(r05, 30).toFixed(3));
  check('the temperature stays at 293.15 K', near(at(r1, 'tanks', 1, 'Tv', 60), 293.15, 1e-9));
  const o = r1.totals.tanks[1];
  check('the mass of the vessel balances what left it', Math.abs(o.closure) <= 1e-12 * o.M0 && o.Mout > 0 && near(o.Mf, at(r1, 'tanks', 1, 'M', 60), 1e-12), 'left ' + o.Mout.toFixed(4) + ' kg');
  check('the flow is choked at the nozzle in every step', r1.series.junctions[2].choked.length === 61 && r1.series.junctions[2].choked.every((x) => x === 1));
}

console.log('\nT19 Adiabatic gas vessel, choked discharge (F3)');
{
  const exp = { 1: [461.226, 234.759], 0.5: [462.430, 235.054], 0.25: [463.028, 235.201] };
  for (const [dt, [P60, T60]] of Object.entries(exp)) {
    const r = simulate(blowdown('adiabatic', +dt));
    const P = kPaV(r, 60), T = at(r, 'tanks', 1, 'Tv', 60);
    check(`forward, Δt = ${dt} s: P(60 s) = ${P60} kPa and T(60 s) = ${T60} K (0.1 %)`, rel(P, P60) < 1e-3 && rel(T, T60) < 1e-3, P.toFixed(3) + ' kPa · ' + T.toFixed(3) + ' K');
  }
  // the gas left behind expands isentropically: T/T0 = (P/P0)^((k−1)/k) at every step
  const r = simulate(blowdown('adiabatic', 0.25, 30));
  // (the forward steps are isentropic to the order of the step)
  const dev = Math.max(...[10, 20, 30].map((t) => rel(at(r, 'tanks', 1, 'Tv', t) / 293.15, Math.pow(kPaV(r, t) / 1000, 0.4 / 1.4))));
  check('the gas left in the vessel expands isentropically (to 0.05 %)', dev < 5e-4, dev.toExponential(2));
  check('against the exact solution at 30 s (0.1 %)', rel(kPaV(r, 30), 673.757) < 1e-3 && rel(at(r, 'tanks', 1, 'Tv', 30), 261.873) < 1e-3, kPaV(r, 30).toFixed(3) + ' kPa');
}

console.log('\nGas vessels in the model (F3)');
{
  const m = blowdown('isothermal', 1, 10);
  const eff = M.effective(m, 'base');
  check('a finite vessel needs a volume above zero', (() => { const e2 = M.clone(eff); e2.junctions[0].vessel.volume = q(0, 'm³'); return !M.validate(e2).ok; })());
  check('a liquid tank kept in the model is not used for a gas (and does not stop it)', (() => { const e2 = M.clone(eff); e2.junctions[0].tank = tank(0, 4, 1); return M.validate(e2).ok; })());
  check('the reservoir of a finite vessel takes no table for a gas', PumpIt.junctionTypes.get('reservoir').time.quantities(eff.junctions[0], { gas: true }).length === 0
    && PumpIt.junctionTypes.get('reservoir').time.quantities(Object.assign(M.clone(eff.junctions[0]), { vessel: undefined }), { gas: true }).length === 2);
  const r = simulate(m);
  check('the first step is the steady state of the model as it is', near(at(r, 'pipes', 1, 'm', 0), PumpIt.solver.run(eff).pipes[1].m, 1e-12));
  check('a step solved again from its snapshot gives the recorded flow', near(r.snapshot(5).pipes[1].m, at(r, 'pipes', 1, 'm', 5), 1e-9 * Math.abs(at(r, 'pipes', 1, 'm', 5))));
  const mc = blowdown('isothermal', 1, 10);
  mc.solution.time.method = 'central';
  const rc = simulate(mc);
  check('with the central method asked, the vessels go forward, with a caution', rc.method === 'forward' && rc.warnings.some((w) => /forward/.test(w.text)));
}

console.log('\nA vessel filled by a compressor (F3)');
{
  // the atmosphere, a compressor at a fixed pressure ratio and a vessel of 1 m³ that starts at the pressure of the
  // atmosphere; a table takes the ratio from 2 to 3 in 10 s, and then to 0, which stops the compressor
  function filling(mode) {
    const m = base();
    m.system.regime = 'compressible';
    m.system.gasMode = mode;
    m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'air', Z: 1, T: q(293.15, 'K') });
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(101.325, 'kPa(a)') });
    junction(m, 'pump', 2, { elevation: q(0, 'm'), mode: 'ratio', ratio: 2, state: 'on' });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(101.325, 'kPa(a)'), vessel: { model: 'finite', volume: q(1, 'm³') } });
    pipe(m, 1, 1, 2, 1, 0.05, 0.02);
    pipe(m, 2, 2, 3, 10, 0.02, 0.02);
    control(m, 20, 1);
    m.junctions[1].time = timeData('ratio', 'time', [], [table([0, 10, 10, 20], [2, 3, 0, 0], 's', '')]);
    return m;
  }
  const r = simulate(filling('isothermal'));
  check('a table drives the pressure ratio of a compressor (§11)', near(at(r, 'pumps', 2, 'ratio', 5), 2.5, 1e-6) && near(at(r, 'pumps', 2, 'ratio', 9), 2.9, 1e-6), at(r, 'pumps', 2, 'ratio', 5).toFixed(6));
  const o = r.totals.tanks[3];
  check('the vessel gains the mass the compressor gives', o.Min > 0 && o.Mout === 0 && Math.abs(o.closure) <= 1e-12 * o.Mf && near(o.Min, r.totals.pumps[2].M, 1e-6 * o.Min), 'gained ' + o.Min.toFixed(4) + ' kg');
  check('its pressure follows its mass (isothermal)', near(at(r, 'tanks', 3, 'Pv', 10), at(r, 'tanks', 3, 'M', 10) * 287.055 * 293.15, 1e-3 * at(r, 'tanks', 3, 'Pv', 10)) && at(r, 'tanks', 3, 'Pv', 10) > 101325);
  check('a ratio of 0 stops the compressor: no flow, and the vessel keeps its gas', at(r, 'pipes', 2, 'm', 15) === 0 && at(r, 'tanks', 3, 'M', 20) === at(r, 'tanks', 3, 'M', 10)
    && events(r, 'core.time.log.pump.off').map((e) => e.t).join() === '10');
  const ra = simulate(filling('adiabatic'));
  check('adiabatic: the gas pushed into the vessel heats it, and it keeps its heat once the flow stops', at(ra, 'tanks', 3, 'Tv', 10) > 300 && at(ra, 'tanks', 3, 'Tv', 20) === at(ra, 'tanks', 3, 'Tv', 10), at(ra, 'tanks', 3, 'Tv', 10).toFixed(2) + ' K');
}

console.log('\nFlows of a gas over time (F3)');
{
  // the vessel of T18 emptied by an imposed flow that a table takes from 100 to 50 Nm³/h in 10 s
  const m = blowdown('isothermal', 1, 10);
  m.junctions[1] = Object.assign(M.newJunction('flow', 2, 0, 0), { elevation: q(0, 'm'), Q: q(100, 'Nm³/h'), dir: 'out' });
  m.junctions[1].time = timeData('Q', 'time', [], [table([0, 10], [100, 50], 's', 'Nm³/h')]);
  const r = simulate(m);
  const rhoN = PumpIt.fluids.normalDensity(PumpIt.fluids.evaluateGas(m.system).MW);
  // forward: the flows of the steps 0 to 9, 100 then 100 − 5k Nm³/h, for 1 s each
  const left = r.totals.tanks[1].M0 - at(r, 'tanks', 1, 'M', 10);
  check('a table in Nm³/h gives a mass flow by the normal density', near(left, rhoN * 775 / 3600, 1e-9 * r.totals.tanks[1].M0), left.toFixed(6) + ' kg');
  const items = (mm) => { const e = M.effective(mm, 'base'); return JSON.stringify(M.checkJunction(e, e.junctions[1])); };
  const mt = M.clone(m); mt.junctions[1].time.tables[0].vUnit = 'm³/h';
  const mj = M.clone(m); mj.junctions[1].Q = q(100, 'm³/h'); mj.junctions[1].time.tables[0].vUnit = 'kg/s';
  check('a volume at the conditions of the pipe cannot follow a table, in the table or in the junction', /normal volume flow/.test(items(mt)) && /normal volume flow/.test(items(mj)) && !/normal volume flow/.test(items(m)));
}

// ==================== phase F4: complements of the gases (Annex D.10 of the specification, version 1.1)
const items = (m, id) => { const e = M.effective(m, 'base'); return JSON.stringify(M.checkJunction(e, e.junctions.find((j) => j.id === id))); };
function airModel(mode, T = 293.15) {
  const m = base();
  m.system.regime = 'compressible';
  m.system.gasMode = mode;
  m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'air', Z: 1, T: q(T, 'K') });
  return m;
}

console.log('\nT18 and T19 with the implicit method (F4)');
{
  const implicit = (mode, dt) => { const m = blowdown(mode, dt); m.solution.time.method = 'implicit'; return simulate(m); };
  const r1 = implicit('isothermal', 1), r05 = implicit('isothermal', 0.5);
  check('T18 implicit, Δt = 1 s: P(60 s) = 561.272 kPa (0.1 %)', rel(kPaV(r1, 60), 561.272) < 1e-3 && r1.method === 'implicit', kPaV(r1, 60).toFixed(3));
  check('T18 implicit, Δt = 0.5 s: P(60 s) = 560.493 kPa (0.1 %)', rel(kPaV(r05, 60), 560.493) < 1e-3, kPaV(r05, 60).toFixed(3));
  const fw = kPaV(simulate(blowdown('isothermal', 1)), 60);
  check('the forward and the implicit methods enclose the exact solution (559.709 kPa)', fw < 559.709 && 559.709 < kPaV(r1, 60), fw.toFixed(3) + ' < 559.709 < ' + kPaV(r1, 60).toFixed(3));
  const o = r1.totals.tanks[1];
  check('implicit: the mass of the vessel balances what left it', Math.abs(o.closure) <= 1e-12 * o.M0 && o.Mout > 0, 'left ' + o.Mout.toFixed(4) + ' kg');
  const exp = { 1: [465.992, 235.924], 0.5: [464.812, 235.637], 0.25: [464.220, 235.492] };
  for (const [dt, [P60, T60]] of Object.entries(exp)) {
    const r = implicit('adiabatic', +dt);
    const P = kPaV(r, 60), T = at(r, 'tanks', 1, 'Tv', 60);
    check(`T19 implicit, Δt = ${dt} s: P(60 s) = ${P60} kPa and T(60 s) = ${T60} K (0.1 %)`, rel(P, P60) < 1e-3 && rel(T, T60) < 1e-3, P.toFixed(3) + ' kPa · ' + T.toFixed(3) + ' K');
  }
  const ri = implicit('isothermal', 1);
  check('the step solved again from its snapshot gives the recorded flow', near(ri.snapshot(5).pipes[1].m, at(ri, 'pipes', 1, 'm', 5), 1e-9 * Math.abs(at(ri, 'pipes', 1, 'm', 5))));
  const ml = t1(60, 'forward');
  ml.solution.time.method = 'implicit';
  const rl = simulate(ml);
  check('a liquid asked for the implicit method goes forward, with a caution', rl.method === 'forward' && rl.warnings.some((w) => /implicit method is for the gas vessels/.test(w.text))
    && at(rl, 'tanks', 1, 'h', 600) === at(simulate(t1(60, 'forward')), 'tanks', 1, 'h', 600));
  const mf = blowdown('isothermal', 1, 10);
  Object.assign(mf.solution.time, { method: 'implicit', maxIter: 1 });
  const rf = TM.run(M.effective(mf, 'base')), rw = TM.run(M.effective(blowdown('isothermal', 1, 10), 'base'));
  // (the run stopped at the first step; own review of 5c9c0b5, TODO: two vessels at a sliding balance stopped there too)
  check('without convergence in maxIter iterations the step is taken with the forward method, with a caution: the forward run exactly',
    rf.ok && !rf.stopped && rf.times.length === 11 && kPaV(rf, 10) === kPaV(rw, 10) && rf.warnings.some((w) => /implicit method of the gas vessels found no state/.test(w.text)), kPaV(rf, 10) + ' ' + kPaV(rw, 10));
}

// T20: a vessel of 500 gallons of air at 1 atm, filled with 100 standard cubic feet per minute until it reaches 125 psig.
// With an imposed flow, an isothermal vessel does not depend on the losses of its pipe, so the values of the case are
// checked in the isothermal model of the system with a pipe 10 m long. (In that model a junction is a node of static
// pressure and a reservoir one of stagnation pressure; through a pipe whose losses are below one velocity head, as the
// short wide pipe of the case, the gas reaches the reservoir with a stagnation pressure above the static pressure it
// left with, and an imposed flow into the reservoir has no solution. The short pipe runs in the adiabatic model, with
// the vessel isothermal.)
function t20(method, step, { gasMode = 'isothermal', L = 10, thermal = 'system' } = {}) {
  const m = airModel(gasMode, 294.261);
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(101.325, 'kPa(a)'), vessel: { model: 'finite', volume: q(1.892706, 'm³'), thermal } });
  junction(m, 'flow', 2, {
    elevation: q(0, 'm'), Q: q(0.0577021, 'kg/s'), dir: 'in',
    time: timeData('Q', 'single', [{ q: 'surfP', obj: 'j:1', op: '>=', value: q(963.170, 'kPa(a)') }], [table([0, 30, 375], [0.0577021, 0, 0], 's', 'kg/s')]),
  });
  pipe(m, 1, 2, 1, L, 0.1, 0.02);
  control(m, 375, step, 's', { method });
  return m;
}
console.log('\nT20 Charging an air receiver, stopped by an event (F4)');
{
  check('before the event the pressure rises 2575.173 Pa/s', near(0.0577021 * 287.055 * 294.261 / 1.892706, 2575.173, 0.01));
  const exp = { 'forward 1': [1003.923, 22.49498], 'forward 0.5': [1003.279, 22.48055], 'implicit 1': [1001.348, 22.43727], 'implicit 0.5': [1001.992, 22.45170] };
  for (const [name, [P375, M375]] of Object.entries(exp)) {
    const [method, dt] = name.split(' ');
    const r = simulate(t20(method, +dt));
    const ev = events(r, 'core.time.log.table.started').map((e) => e.t).join();
    const P = kPaV(r, 375), Mf = at(r, 'tanks', 1, 'M', 375);
    check(`${method}, Δt = ${dt} s: the event at 335 s, P(375 s) = ${P375} kPa and M = ${M375} kg (0.01 %)`, ev === '335' && rel(P, P375) < 1e-4 && rel(Mf, M375) < 1e-4, `${ev} s · ${P.toFixed(3)} kPa · ${Mf.toFixed(5)} kg`);
  }
  const ra = simulate(t20('implicit', 1, { gasMode: 'adiabatic', L: 1, thermal: 'isothermal' }));
  check('the short wide pipe of the case, the system adiabatic and the vessel isothermal: the same', rel(kPaV(ra, 375), 1001.348) < 1e-4 && near(at(ra, 'tanks', 1, 'Tv', 375), 294.261, 1e-9), kPaV(ra, 375).toFixed(3) + ' kPa');
}

// T21 and T22: a closed vessel of 1 m³ of air at 101.325 kPa and 293.15 K, behind a closed valve, whose heat and volume
// follow a table
function closedVessel(method, step, rows) {
  const m = airModel('isothermal');
  const time = TM.vessels.newHeatTable();
  time.tables[0] = { t: rows.map((r) => r[0]), v: rows.map((r) => r[1]), v2: rows.map((r) => r[2]), tUnit: 's', vUnit: 'kW', v2Unit: 'm³' };
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(101.325, 'kPa(a)'), vessel: { model: 'finite', volume: q(1, 'm³'), thermal: 'heatVolume', time } });
  junction(m, 'valve', 2, { elevation: q(0, 'm'), lossModel: 'K', K: 1, closed: true });
  junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(101.325, 'kPa(a)') });
  pipe(m, 1, 1, 2, 1, 0.1, 0.02);
  pipe(m, 2, 2, 3, 1, 0.1, 0.02);
  control(m, 60, step, 's', { method });
  return m;
}
console.log('\nT21 Heating a closed vessel (F4)');
{
  for (const [method, dt] of [['forward', 1], ['forward', 7], ['implicit', 1], ['implicit', 0.5]]) {
    const r = simulate(closedVessel(method, dt, [[0, 1, 1], [60, 1, 1]]));
    const Mv = at(r, 'tanks', 1, 'M', 60), T = at(r, 'tanks', 1, 'Tv', 60), P = kPaV(r, 60);
    check(`${method}, Δt = ${dt} s: M = 1.204097 kg, T = 362.586 K, P = 125.325 kPa`, near(Mv, 1.204097, 1e-6) && near(T, 362.586, 1e-3) && near(P, 125.325, 1e-3), `${Mv.toFixed(6)} kg · ${T.toFixed(3)} K · ${P.toFixed(3)} kPa`);
  }
  const r = simulate(closedVessel('forward', 1, [[0, 1, 1], [60, 1, 1]]));
  check('the vessel gives its heat rate, its volume and its internal energy', at(r, 'tanks', 1, 'Qh', 30) === 1000 && at(r, 'tanks', 1, 'V', 30) === 1
    && near(at(r, 'tanks', 1, 'U', 60) - at(r, 'tanks', 1, 'U', 0), 60000, 1e-6), (at(r, 'tanks', 1, 'U', 60) - at(r, 'tanks', 1, 'U', 0)).toFixed(3) + ' J');
}
console.log('\nT22 Compressing a closed vessel by a table of its volume (F4)');
{
  const rows = [[0, 0, 1], [60, 0, 0.5]];
  const exp = { 'forward 1': [266.780, 385.919], 'implicit 1': [268.028, 387.724], 'implicit 0.1': [267.461, 386.904] };
  for (const [name, [P60, T60]] of Object.entries(exp)) {
    const [method, dt] = name.split(' ');
    const r = simulate(closedVessel(method, +dt, rows));
    const P = kPaV(r, 60), T = at(r, 'tanks', 1, 'Tv', 60);
    check(`${method}, Δt = ${dt} s: P(60 s) = ${P60} kPa and T(60 s) = ${T60} K`, near(P, P60, 2e-3) && near(T, T60, 2e-3), P.toFixed(3) + ' kPa · ' + T.toFixed(3) + ' K');
  }
  const r = simulate(closedVessel('implicit', 0.1, rows));
  check('close to the reversible compression (267.398 kPa, 386.814 K) with a short step', rel(kPaV(r, 60), 267.398) < 5e-4 && rel(at(r, 'tanks', 1, 'Tv', 60), 386.814) < 5e-4);
  const mw = closedVessel('forward', 1, [[0, 0, 0.8], [60, 0, 0.5]]);
  const rw = simulate(mw);
  check('a table that starts at another volume than the vessel has: a caution, and the volume of the table', rw.warnings.some((w) => /another volume/.test(w.text)) && at(rw, 'tanks', 1, 'V', 0) === 0.8);
  const bad = closedVessel('forward', 1, [[0, 0, 1], [60, 0, 0]]);
  check('the checklist asks for volumes above zero', /volumes of the table above zero/.test(items(bad, 1)));
}

console.log('\nT23 A table that starts from the value in use (F4)');
{
  function t23(resume) {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'valve', 2, {
      elevation: q(0, 'm'), lossModel: 'Cv', Cv: 100,
      time: timeData('Cv', 'dualSequential', [{ q: 'time', op: '>=', value: q(10, 's') }, { q: 'time', op: '>=', value: q(20, 's') }],
        [table([0, 20], [100, 0], 's', ''), table([0, 20], [0, 100], 's', '')], { resume }),
    });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02);
    pipe(m, 2, 2, 3, 10, 0.1, 0.02);
    control(m, 40, 1);
    return simulate(m);
  }
  const ts = [10, 11, 20, 21, 25, 30, 40];
  const exp = { start: [100, 95, 50, 5, 25, 50, 100], current: [100, 95, 50, 55, 75, 100, 100] };
  for (const [resume, vs] of Object.entries(exp)) {
    const r = t23(resume);
    const got = ts.map((t) => at(r, 'inputs', 2, 'v', t));
    check(`resume '${resume}': Cv at 10, 11, 20, 21, 25, 30 and 40 s`, got.every((v, i) => near(v, vs[i], 1e-9)), got.map((v) => +v.toFixed(6)).join(' · '));
    const res = events(r, 'core.time.log.table.resumed');
    if (resume === 'current') check('the log gives τ* = 10 s for the second event, and no jump', res.length === 1 && res[0].t === 20 && near(res[0].params.tau, 10, 1e-9) && !events(r, 'core.time.log.table.jump').length
      && /\b10(\.0+)? s of its time/.test(TM.record.eventText(res[0])), res.map((e) => TM.record.eventText(e)).join());
    else check('without it, the second table jumps from 50 to 0', events(r, 'core.time.log.table.jump').some((e) => e.t === 20 && near(e.params.from, 50, 1e-9) && e.params.to === 0));
  }
  // the search on its own: a valve by K (in 1/√K), a value the table never takes, and a table in steps
  const tb = (v, space, interp = 'linear') => ({ T: TM.tables.prepare(table([0, 10, 20], v, 's', ''), { cat: 'none', space }, { basis: 'absolute', ctx: {} }), o: { interp } });
  const KS = PumpIt.junctionTypes.shared.K_SPACE;
  const k = tb([1, 4, -1], KS);
  check('τ* of a valve by K is found in 1/√K: K = 2.25 halfway between K = 1 and K = 4', near(TM.tables.timeOfValue(k.T, 1 / (0.5 * (1 + 0.5)) ** 2, k.o), 5, 1e-9));
  const v = tb([100, 0, 50]);
  check('τ* is the first time the table takes the value', near(TM.tables.timeOfValue(v.T, 25, v.o), 7.5, 1e-12) && TM.tables.timeOfValue(v.T, 120, v.o) === null);
  const s = tb([100, 0, 50], null, 'step');
  check('in steps, only at its points', TM.tables.timeOfValue(s.T, 0, s.o) === 10 && TM.tables.timeOfValue(s.T, 25, s.o) === null);
}

console.log('\nThe state of a vessel at the start calculated (F4)');
{
  // a vessel between a reservoir at 500 kPa and a nozzle: its node free in the first step, it starts in balance
  const m = airModel('adiabatic');
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
  junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(101.325, 'kPa(a)'), vessel: { model: 'finite', volume: q(1, 'm³'), known: false } });
  junction(m, 'spray', 3, { elevation: q(0, 'm'), sprayModel: 'CdA', Cd: 0.62, dHole: q(10, 'mm'), nHoles: 1, Pext: q(101.325, 'kPa(a)') });
  pipe(m, 1, 1, 2, 10, 0.01, 0.02);
  pipe(m, 2, 2, 3, 0.1, 0.5, 0.02);
  control(m, 10, 1);
  const r = simulate(m);
  const P0 = at(r, 'tanks', 2, 'Pv', 0), T0 = at(r, 'tanks', 2, 'Tv', 0), Rg = PumpIt.fluids.evaluateGas(m.system).R;
  check('the first step gives its pressure and temperature, and its mass by the law of the gas', P0 > 101325 && P0 < 500000 && near(r.totals.tanks[2].M0, P0 / (Rg * T0), 1e-12 * r.totals.tanks[2].M0), (P0 / 1e3).toFixed(3) + ' kPa · ' + T0.toFixed(2) + ' K');
  check('in balance with the network, it keeps that state', rel(at(r, 'tanks', 2, 'Pv', 10), P0) < 1e-6 && rel(at(r, 'tanks', 2, 'Tv', 10), T0) < 1e-6, (at(r, 'tanks', 2, 'Pv', 10) / 1e3).toFixed(3) + ' kPa');
  const mi = M.clone(m); mi.solution.time.method = 'implicit';
  check('the same with the implicit method', rel(at(simulate(mi), 'tanks', 2, 'Pv', 10), P0) < 1e-6);
  const mz = M.clone(m); mz.junctions[0].surfP = q(101.325, 'kPa(a)'); mz.pipes.splice(1, 1); mz.junctions.splice(2, 1);
  mz.junctions.push(Object.assign(M.newJunction('valve', 3, 0, 0), { elevation: q(0, 'm'), closed: true }));
  mz.junctions.push(Object.assign(M.newJunction('reservoir', 4, 0, 0), { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(101.325, 'kPa(a)') }));
  pipe(mz, 2, 2, 3, 1, 0.1, 0.02); pipe(mz, 3, 3, 4, 1, 0.1, 0.02);
  mz.pipes[0].closed = true;
  const rz = TM.run(M.effective(mz, 'base'));
  check('a vessel cut off from the network has no state to find: the run stops at the start', rz.ok === false || (rz.stopped && /not known/.test(rz.stopped.errors.join())), rz.stopped ? rz.stopped.errors.join() : rz.errors.join());
}

console.log('\nThe temperature of the gas over time (F4)');
{
  // an imposed pressure of 200 kPa whose gas goes from 300 to 400 K in 10 s, into the atmosphere through a pipe
  function source(basis, v, v2) {
    const m = airModel('adiabatic', 300);
    junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(200, 'kPa(a)'), gasT: q(300, 'K'), time: timeData('P', 'time', [], [Object.assign(table([0, 10], v, 's', basis === 'relative' ? '%' : 'kPa(a)'), { v2, v2Unit: basis === 'relative' ? '%' : 'K' })], { basis }) });
    junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(101.325, 'kPa(a)') });
    pipe(m, 1, 1, 2, 10, 0.05, 0.02);
    control(m, 10, 1);
    return m;
  }
  const r = simulate(source('absolute', [200, 200], [300, 400]));
  check('a second column of the table gives the temperature of the gas a boundary supplies', near(at(r, 'pipes', 1, 'T0in', 5), 350, 1e-6) && near(at(r, 'pipes', 1, 'T0in', 10), 400, 1e-6), at(r, 'pipes', 1, 'T0in', 5).toFixed(3) + ' K');
  const rr = simulate(source('relative', [100, 100], [100, 120]));
  check('relative: % of the absolute temperature of the steady state (300 K → 360 K)', near(at(rr, 'pipes', 1, 'T0in', 10), 360, 1e-6), at(rr, 'pipes', 1, 'T0in', 10).toFixed(3) + ' K');
  check('without a second column, the temperature of the steady state', near(at(simulate(source('absolute', [200, 200])), 'pipes', 1, 'T0in', 10), 300, 1e-6));
  const mi = source('absolute', [200, 200], [300, 400]); mi.system.gasMode = 'isothermal';
  check('the isothermal model takes no second column', !TM.inputs.quantityOf(mi.junctions[0], M.effective(mi, 'base')).second);
  check('the checklist asks for temperatures above absolute zero', /temperatures above absolute zero/.test(items(source('absolute', [200, 200], [300, -500]), 1)));
}

console.log('\nThe rules of coherence of the reference (F4, D.3)');
{
  const valve = (more, special) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm') });
    junction(m, 'valve', 2, Object.assign({ elevation: q(0, 'm'), lossModel: 'Cv', Cv: 100, closed: !!special, time: timeData('Cv', 'single', [{ q: 'time', op: '>=', value: q(5, 's') }], [table([0, 10], [100, 0], 's', '')], more) }));
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm') });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 3, 10, 0.1, 0.02);
    control(m, 20, 1);
    return m;
  };
  check('a table that fits gives no item', !/time data/.test(items(valve({}), 2)));
  check('2: a relative table starts at 100 %', /starts at 100 %/.test(items(valve({ basis: 'relative', tables: [table([0, 10], [90, 0], 's', '%')] }), 2)));
  check('4: a repeated table ends with the values it starts with', /ends with the values it starts with/.test(items(valve({ repeat: true }), 2))
    && !/ends with/.test(items(valve({ repeat: true, tables: [table([0, 5, 10], [100, 0, 100], 's', '')] }), 2)));
  check('5: no relative table on a closed valve', /no relative table/.test(items(valve({ basis: 'relative', tables: [table([0, 10], [100, 0], 's', '%')] }, true), 2)));
  check('6: a valve closed by its special condition starts its table closed', /starts closed or stopped/.test(items(valve({}, true), 2))
    && !/time data/.test(items(valve({ tables: [table([0, 10], [0, 100], 's', '')] }, true), 2)));
  const pump = (state, first) => {
    const m = t4();
    Object.assign(m.junctions[1], { state });
    m.junctions[1].time.tables[0].v = [first];
    return items(m, 2);
  };
  check('9: a pump in fixed flow takes "stopped without flow" with a first flow of 0, not "stopped with free passage"', !/time data/.test(pump('offClosed', 0)) && /starts closed or stopped/.test(pump('offClosed', 3 / 64)) && /special condition of the pump/.test(pump('offOpen', 0)));
  const op = valve({ what: 'open', tables: [table([0, 10], [100, 120], 's', '%')] });
  Object.assign(op.junctions[1], { lossModel: 'opening', CvMax: 100, char: 'linear', open: 100 });
  check('7: an opening between 0 and 100 %', /between 0 and 100 %/.test(items(op, 2)));
  const ct = base();
  junction(ct, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(200, 'kPa(a)'), tank: tank(0, 4, 2, { model: 'closed', gas: { n: 1, pMax: q(null, 'kPa(a)'), pMin: q(null, 'kPa(a)') } }) });
  junction(ct, 'flow', 2, { elevation: q(0, 'm'), Q: q(1 / 64, 'm³/s'), dir: 'in' });
  pipe(ct, 1, 2, 1, 1, 0.1, 0.02);
  ct.junctions[0].time = timeData('pMax', 'time', [], [table([0, 10], [300, 300], 's', 'kPa(a)')]);
  check('8: a table of the relief pressure of a tank that has none', /steady value of the quantity/.test(items(ct, 1)));
  const sd = t4();
  sd.junctions[1].time.when[0] = { q: 'pStatic', obj: 'j:4', end: 'in', obj2: 'j:4', end2: 'out', op: '>=', value: q(1, 'kPa') };
  check('12: a difference across a junction of one pipe', /two pipes or more/.test(items(sd, 2)));
  const cv = blowdown('isothermal', 1, 10);
  cv.junctions.push(Object.assign(M.newJunction('control', 4, 0, 0), { elevation: q(0, 'm'), ctype: 'PRV', setP: q(200, 'kPa(a)'), alwaysControl: true }));
  cv.junctions.push(Object.assign(M.newJunction('spray', 5, 0, 0), { elevation: q(0, 'm'), sprayModel: 'CdA', Cd: 0.62, dHole: q(5, 'mm'), nHoles: 1, Pext: q(101.325, 'kPa(a)') }));
  pipe(cv, 2, 1, 4, 1, 0.05, 0.02); pipe(cv, 3, 4, 5, 1, 0.05, 0.02);
  const rcv = simulate(cv);
  check('10: "always control" stays a caution for a gas too (decision T-36)', rcv.warnings.some((w) => /always control/.test(w.text)));
  check('T5 and T8 keep to the rules', !/time data/.test(items(t5({}), 2)));
}

console.log('\nThe model of a recorded step (the pump chart at the time cursor)');
{
  // the review case: the pump example, its speed going from 100 % at 0 h to 90 % at 1 h in steps of 10 min
  const m = PumpIt.examples.get('pump').build();
  M.normalizeTime(m);
  const eff = M.effective(m, 'base');
  eff.solution.time = Object.assign(M.newTimeControl(), { on: true, start: q(0, 'h'), stop: q(1, 'h'), step: q(10, 'min') });
  eff.junctions.find((j) => j.id === 2).time = timeData('speed', 'time', [], [table([0, 1], [100, 90], 'h', '%')]);
  const r = TM.run(eff);
  const last = r.times.length - 1;
  const speedAt = (i) => r.modelAt(i).junctions.find((j) => j.id === 2).speed;
  check('the speed of the pump in the model of each step', r.ok && speedAt(0) === 100 && near(speedAt(3), 95, 1e-9) && near(speedAt(last), 90, 1e-9), [0, 3, last].map(speedAt).join(' '));
  const mi = r.modelAt(last);
  mi.junctions.find((j) => j.id === 2).speed = 10;
  check('each call gives a copy of its own', near(speedAt(last), 90, 1e-9));
  // the curves drawn from the model of the last step pass through the point of that step, which is the point of the
  // steady scenario "Rotação 90%" of the example
  const pt = r.snapshotAt(last).pumps[2];
  const ref = PumpIt.solver.run(M.effective(m, 's1')).pumps[2];
  check('the point of the last step is that of the steady scenario at 90 %', rel(pt.Q, ref.Q) < 1e-6 && rel(pt.dH, ref.dH) < 1e-6, `${(pt.Q * 3600).toFixed(2)} m³/h ${pt.dH.toFixed(2)} m`);
  const crv = PumpIt.solver.systemCurve(r.modelAt(last), 2, 20);
  const interp = (pts, x) => { for (let i = 1; i < pts.length; i++) if (pts[i][0] >= x) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0); } return NaN; };
  check('the pump curve of that step passes through its point', rel(interp(crv.pump, pt.Q), pt.dH) < 0.01, interp(crv.pump, pt.Q).toFixed(3));
  check('so does the system curve', rel(interp(crv.sys, pt.Q), pt.dH) < 0.01, interp(crv.sys, pt.Q).toFixed(3));
  const c0 = PumpIt.solver.systemCurve(r.modelAt(0), 2, 20), p0 = r.snapshotAt(0).pumps[2];
  check('and at 0 h the curve of 100 % passes through the first point', rel(interp(c0.pump, p0.Q), p0.dH) < 0.01 && !near(interp(c0.pump, pt.Q), interp(crv.pump, pt.Q), 0.5));
}

// Review of 6c4f0fa, item 4 over time: a pump whose fitted efficiency passes 100 % has no shaft power, so its energy, its
// cost and the total cost are not known (no silent fallback to the power given to the liquid)
console.log('\nAn efficiency outside 0 to 100 % leaves the energy unknown');
{
  const m = PumpIt.examples.get('pump').build();
  Object.assign(m.solution.time, { on: true, start: q(0, 'h'), stop: q(1, 'h'), step: q(10, 'min') });
  m.solution.time.tariff = { use: true, currency: '', t: [0], v: [1], tUnit: 'h' };
  m.junctions.find((j) => j.id === 2).eff = { x: [0, 40, 80, 120], y: [0, 85, 98, 99], xUnit: 'm³/h', fit: '2' };
  const r = TM.run(M.effective(m, 'base'));
  const o = r.totals.pumps[2];
  check('energy and cost of J2 not available, nor the total cost; no estimate marker', r.ok && Number.isNaN(o.E) && Number.isNaN(o.cost) && Number.isNaN(r.totals.cost.total) && !o.noEff && o.Eideal > 0,
    `E ${o.E} cost ${o.cost} total ${r.totals.cost.total}`);
}

// Review of 6c4f0fa, item 10: the cost counts the days the run integrated. A whole day of the example of pumping between
// tanks at 1 per kWh, then the same run stopped after 36 steps of 10 min (6 h): its days are 0.25 and it has no estimate
// for a year, its total and its series stay.
console.log('\nThe cost counts the time integrated');
{
  const costModel = () => {
    const m = PumpIt.examples.get('pump').build();
    Object.assign(m.solution.time, { on: true, start: q(0, 'h'), stop: q(24, 'h'), step: q(10, 'min') });
    m.solution.time.tariff = { use: true, currency: '', t: [0], v: [1], tUnit: 'h' };
    return m;
  };
  const full = TM.run(M.effective(costModel(), 'base'));
  const C = full.totals.cost;
  check('a whole day: 357.73 and 130 573.00 in a year, 1 day', full.ok && near(C.total, 357.73, 0.005) && near(C.annual, 130573.00, 0.5) && near(C.days, 1, 1e-12), `${C.total} ${C.annual} ${C.days}`);
  const job = TM.start(M.effective(costModel(), 'base'));
  for (let i = 0; i < 36; i++) job.step(0);
  job.cancel();
  const part = job.result();
  const P = part.totals.cost;
  check('stopped at 6 h: 0.25 day, 89.43370, no estimate for a year', near(P.days, 0.25, 1e-12) && near(P.total, 89.43370, 5e-6) && Number.isNaN(P.annual), `${P.days} ${P.total} ${P.annual}`);
  check('and its totals and series stay', part.ok && part.stopped && part.stopped.reason === 'cancel' && part.totals.pumps[2].E > 0 && part.times.length > 0);
}

// Review of 6c4f0fa, item 11: without an efficiency curve the energy and the cost are those of the power given to the
// liquid, with their marker; with the curve of the example, the energy of the shaft and no marker.
console.log('\nAn efficiency assumed is told in the totals');
{
  const hour = (eff) => {
    const m = PumpIt.examples.get('pump').build();
    Object.assign(m.solution.time, { on: true, start: q(0, 'h'), stop: q(1, 'h'), step: q(10, 'min') });
    m.solution.time.tariff = { use: true, currency: '', t: [0], v: [1], tUnit: 'h' };
    if (eff) m.junctions.find((j) => j.id === 2).eff = eff;
    return TM.run(M.effective(m, 'base'));
  };
  const none = hour({ x: [], y: [], xUnit: 'm³/h', fit: '2' }), o = none.totals.pumps[2];
  check('no efficiency curve: 11.014 kWh given to the liquid, marked, the cost too', near(o.Eideal / 3.6e6, 11.014, 5e-4) && near(o.E, o.Eideal, 1e-6) && o.noEff && none.totals.cost.noEff,
    `${o.E / 3.6e6} ${o.Eideal / 3.6e6} ${o.noEff}`);
  const curve = hour(null), c = curve.totals.pumps[2];
  check('with the curve: 14.906 kWh at the shaft, no marker', near(c.E / 3.6e6, 14.906, 5e-4) && !c.noEff && !curve.totals.cost.noEff, `${c.E / 3.6e6}`);
  // the extremes of the power: marked without the curve (the power given to the liquid), not with it
  const xn = none.extremes.pumps[2], xc = curve.extremes.pumps[2];
  check('extremes: the power without the curve is marked, with the curve it is not', xn.noEff === true && Number.isFinite(xn.Pmax.v) && !xc.noEff,
    `${xn.noEff} ${xc.noEff}`);
}

// Review of 6c4f0fa, item 12: the extremes of a compressor are of its power given to the gas and of its isentropic head,
// at the first time when nothing changes, and its total is the energy given to the gas.
console.log('\nThe extremes of a compressor');
{
  const m = PumpIt.examples.get('airPlant').build();
  Object.assign(m.solution.time, { on: true, start: q(0, 'h'), stop: q(1, 'h'), step: q(10, 'min') });
  const r = TM.run(M.effective(m, 'base'));
  const X = r.extremes.pumps[2], o = r.totals.pumps[2];
  check('92.557 kW and 24 818.65 m (G-45: the suction at its stagnation temperature; 92.432 kW and 24 786.07 m before; 92.559 kW before G-53; 92.5574 kW before G-71, the blowoff at the stagnation temperature of its pipe), highest and lowest, at 0 h', r.ok && near(X.Pmax.v / 1e3, 92.5567, 5e-4) && near(X.Pmin.v / 1e3, 92.5567, 5e-4) && near(X.Hmax.v, 24818.65, 0.005) && near(X.Hmin.v, 24818.65, 0.005)
    && X.Pmax.t === 0 && X.Hmax.t === 0 && X.gas, `${X.Pmax && X.Pmax.v} ${X.Hmax && X.Hmax.v}`);
  const Pg = r.series.pumps[2].Pgas;
  check('the same as the samples recorded', Pg.every((v) => near(v, X.Pmax.v, 1e-6)), `${Pg[0]}`);
  check('1 h: 92.557 kWh given to the gas, no marker', near(o.E / 3.6e6, 92.5567, 5e-4) && !o.noEff, `${o.E / 3.6e6}`);
}

// Review of aca2807, case 1: a gas line whose valve closes at 0.5 h leaves its demand without supply; what it lacks is
// the mass of its own flow, not 1 kg/s. A volume at the conditions of the node has no known mass while it has no supply.
console.log('\nReview of aca2807, case 1: the mass of a gas demand without supply');
{
  const line = (Q, unit) => {
    const m = base();
    m.system.regime = 'compressible';
    m.system.gasMode = 'isothermal';
    m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'air', T: q(20, '°C') });
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(5, 'bar(g)') });
    junction(m, 'valve', 2, { elevation: q(0, 'm'), lossModel: 'K', K: 1, time: timeData('K', 'time', [], [table([0, 0.5], [1, -1], 'h', '')], { interp: 'step' }) });
    junction(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(Q, unit), dir: 'out' });
    pipe(m, 1, 1, 2, 10, 0.10226, 0.02);
    pipe(m, 2, 2, 3, 10, 0.10226, 0.02);
    control(m, 1, 0.25, 'h');
    return simulate(m);
  };
  for (const kg of [0.1, 0.2, 0.4]) {
    const o = line(kg, 'kg/s').totals.flows[3];
    check(kg + ' kg/s: ' + kg * 1800 + ' kg delivered and ' + kg * 1800 + ' kg without supply', near(o.M, kg * 1800, 1e-6) && near(o.unmetM, kg * 1800, 1e-6), o.M + ' / ' + o.unmetM);
  }
  const rN = line(400, 'Nm³/h'), oN = rN.totals.flows[3];
  check('400 Nm³/h: about 258.45 kg each half hour', near(oN.M, 258.45, 0.01) && near(oN.unmetM, oN.M, 1e-6), oN.M + ' / ' + oN.unmetM);
  check('the log gives the demand without supply at 0.5 h', rN.events.some((e) => e.key === 'core.time.log.demand.unsupplied' && e.t === 1800));
  const o0 = line(0, 'kg/s').totals.flows[3] || { M: 0, unmetM: 0 };
  check('no demand: nothing delivered, nothing without supply', o0.M === 0 && o0.unmetM === 0, JSON.stringify(o0));
  const rV = line(600, 'm³/h'), oV = rV.totals.flows[3];
  check('a volume at the conditions of the node: its mass without supply is not known, with a caution', Number.isNaN(oV.unmetM) && oV.M > 0
    && rV.warnings.some((w) => w.obj === 'j:3' && /mass it lacks/.test(w.text)), oV.M + ' / ' + oV.unmetM);
}

// Review of aca2807, case 2: the exact time of an event on a level is on the line of the volume up to where the tank
// fills or empties, not on the line from the volume of the step to the capacity of the tank
console.log('\nReview of aca2807, case 2: the exact time of a level event in a step that fills or empties the tank');
{
  const fill = (lev0, dir, op, step) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(lev0, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 4, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(1, 'm³/s'), dir, time: timeData('Q', 'single', [{ q: 'tankLevel', obj: 'j:1', op, value: q(2, 'm') }], [table([0, 10], [0, 0], 's', 'm³/s')]) });
    pipe(m, 1, 2, 1, 10, 1, 0.02);
    control(m, 10, step, 's', { method: 'forward', exactEvents: true });
    return simulate(m);
  };
  for (const [lev0, dir, op, what] of [[1, 'in', '>=', 'filling'], [3, 'out', '<=', 'emptying']]) {
    for (const step of [10, 2.5]) {
      const r = fill(lev0, dir, op, step), T = r.totals.tanks[1];
      const ev = events(r, 'core.time.log.table.started').map((e) => e.t);
      check(what + ', Δt = ' + step + ' s: the event at 1 s, 2 m³ at the end, no overflow nor deficit', ev.length === 1 && near(ev[0], 1, 1e-9) && near(T.Vf, 2, 1e-9) && T.over === 0 && T.def === 0,
        ev.join(',') + ' s, ' + T.Vf + ' m³, ' + T.over + ' / ' + T.def);
    }
  }
}

// Review of aca2807, case 4: a relative column of temperature is a percentage of the absolute temperature of the source,
// so 0 % and less are below absolute zero
console.log('\nReview of aca2807, case 4: a relative temperature column above absolute zero');
{
  const vessel = (basis, v, v2, v2Unit) => {
    const m = PumpIt.examples.get('air').build();
    m.system.gasMode = 'adiabatic';
    m.junctions[0].time = timeData('surfP', 'time', [], [Object.assign(table([0, 1], v, 'h', basis === 'relative' ? '%' : 'bar(g)'), { v2, v2Unit })], { basis, interp: 'step' });
    control(m, 1, 0.25, 'h', { on: true });
    return m;
  };
  const pend = (m) => (M.validate(M.effective(m, 'base')).undef.get('j:1') || []).join('; ');
  const key = PumpIt.i18n.t('core.checklist.time.data.temperature');
  for (const [v2, unit] of [[[100, -10], '%'], [[100, 0], '%']]) check('relative ' + v2[1] + ' %: J1 has the pending item of its temperature column', pend(vessel('relative', [100, 100], v2, unit)).includes(key), pend(vessel('relative', [100, 100], v2, unit)));
  check('absolute −30 K: the same item (the control)', pend(vessel('absolute', [5, 5], [300, -30], 'K')).includes(key));
  const r = simulate(vessel('relative', [100, 100], [100, 90], '%'));
  const T = r.series.junctions[1].T0, last = T[T.length - 1];
  check('relative 90 %: the run ends with 270 K', near(last, 270, 1e-9), String(last));
}

// Review of aca2807, case 5: the head of a pump in a condition is, for a compressor, its isentropic head
console.log('\nReview of aca2807, case 5: an event on the head of a compressor and of a pump');
{
  const plant = (cond) => {
    const m = PumpIt.examples.get('airPlant').build();
    m.junctions.find((j) => j.id === 5).time = timeData('Q', 'single', [cond], [table([0, 1], [300, 300], 'h', 'Nm³/h')], { interp: 'step' });
    control(m, 1, 0.25, 'h', { on: true });
    return simulate(m);
  };
  const rhoN = PumpIt.fluids.normalDensity(PumpIt.fluids.evaluateGas(PumpIt.examples.get('airPlant').build().system).MW);
  const nm3 = (r) => [...r.series.junctions[5].m].map((x) => Math.abs(x) / rhoN * 3600);
  const r = plant({ q: 'pumpHead', obj: 'j:2', op: '>=', value: q(20000, 'm') }), Q = nm3(r);
  check('20 000 m: an event at 0 h, then 300 Nm³/h after 400 at the start', events(r, 'core.time.log.table.started').map((e) => e.t).join() === '0'
    && near(Q[0], 400, 1e-6) && Q.slice(1).every((x) => near(x, 300, 1e-6)), Q.map((x) => x.toFixed(3)).join(' '));
  const r2 = plant({ q: 'pumpHead', obj: 'j:2', op: '>=', value: q(30000, 'm') });
  check('30 000 m, above the head reached: no event, 400 Nm³/h all along', !events(r2, 'core.time.log.table.started').length && nm3(r2).every((x) => near(x, 400, 1e-6)));
  // a pump of liquid: the head of its curve
  const m = PumpIt.examples.get('pump').build();
  m.junctions.find((j) => j.id === 3).time = timeData('K', 'single', [{ q: 'pumpHead', obj: 'j:2', op: '>=', value: q(30, 'm') }], [table([0], [100], 's', '')]);
  control(m, 1, 0.5, 'h', { on: true });
  const r3 = simulate(m);
  check('a pump of liquid: an event on its head at 0 h', events(r3, 'core.time.log.table.started').map((e) => e.t).join() === '0' && r3.series.pumps[2].dH[0] > 30, String(r3.series.pumps[2].dH[0]));
}

// Review of aca2807, case 6: a table of K whose first point is 0 (an infinite value in its space) resumes where it takes
// the value in use, as with any other first point
console.log('\nReview of aca2807, case 6: the resume of a table of K with a point at K = 0');
{
  const run = (k0) => {
    const m = PumpIt.examples.get('pump').build();
    m.junctions.find((j) => j.id === 3).time = timeData('K', 'single', [{ q: 'time', op: '>=', value: q(0.5, 'h') }], [table([0, 1, 2], [k0, 0.14, 100], 'h', '')], { interp: 'step', resume: 'current' });
    control(m, 3, 0.5, 'h', { on: true });
    return simulate(m);
  };
  const r = run(0);
  const res = events(r, 'core.time.log.table.resumed');
  check('the log gives the resume at 1 h of the table, without a jump', res.length === 1 && res[0].params.tau === 3600 && !events(r, 'core.time.log.table.jump').length);
  check('K is 0.14 at 1 h and 100 at 1.5 h of the clock', near(at(r, 'inputs', 3, 'v', 3600), 0.14, 1e-12) && near(at(r, 'inputs', 3, 'v', 5400), 100, 1e-9), at(r, 'inputs', 3, 'v', 3600) + ' / ' + at(r, 'inputs', 3, 'v', 5400));
  const T = TM.tables.prepare(table([0, 1, 2], [0, 0.14, 100], 'h', ''), { cat: 'none', space: PumpIt.junctionTypes.shared.K_SPACE }, { basis: 'absolute' });
  check('the times of K = 0.14, 100 and 0 in that table: 1 h, 2 h and 0 h', TM.tables.timeOfValue(T, 0.14, { interp: 'step' }) === 3600 && TM.tables.timeOfValue(T, 100, { interp: 'step' }) === 7200 && TM.tables.timeOfValue(T, 0, { interp: 'step' }) === 0);
  const T2 = TM.tables.prepare(table([0, 1], [0.5, 0.14], 'h', ''), { cat: 'none', space: PumpIt.junctionTypes.shared.K_SPACE }, { basis: 'absolute' });
  check('K = 0 in use, a table that never takes it: none', TM.tables.timeOfValue(T2, 0, { interp: 'linear' }) === null);
}

// Review of aca2807, case 12: an extrapolated opening stays between 0 and 100 %, in the table as in the valve
console.log('\nReview of aca2807, case 12: an extrapolated opening within 0 to 100 %');
{
  const run = (to, dataEnd) => {
    const m = PumpIt.examples.get('pump').build();
    Object.assign(m.junctions.find((j) => j.id === 3), { lossModel: 'opening', open: 60, CvMax: 100, char: 'linear' });
    m.junctions.find((j) => j.id === 3).time = timeData('open', 'time', [], [table([0, 1], [60, to], 'h', '%')]);
    control(m, 3, 0.5, 'h', { dataEnd, on: true });
    return simulate(m);
  };
  const series = (r) => [[...r.series.inputs[3].v], [...r.series.valves[3].open]];
  const same = (xs, ys) => xs.length === ys.length && xs.every((x, i) => near(x, ys[i], 1e-9));
  const [a, b] = series(run(90, 'extrapolate'));
  check('rising: 60, 75, 90, 100, 100, 100, 100 % in both series', same(a, [60, 75, 90, 100, 100, 100, 100]) && same(b, a), a.join(' ') + ' / ' + b.join(' '));
  const [c, d] = series(run(30, 'extrapolate'));
  check('falling: down to 0 % in both series', same(c, [60, 45, 30, 15, 0, 0, 0]) && same(d, c), c.join(' '));
  const [e, g] = series(run(90, 'hold'));
  check('held: 90 % after 1 h', same(e, [60, 75, 90, 90, 90, 90, 90]) && same(g, e), e.join(' '));
}

console.log('\nReview of ab3e0d1, bug 2: negating a condition without a value');
{
  const t = PumpIt.i18n.t;
  // the case of the report: example E (compressed air), J5 driven by a named event on a grade line of a pipe
  function plant(trigger, qn) {
    const m = PumpIt.examples.get('airPlant').build();
    m.events = [
      { name: 'Linha', cond: { q: qn, obj: 'p:1', end: 'in', op: '>', value: q(0, 'm') } },
      { name: 'Inversa', op: 'not', of: ['Linha'] },
    ];
    m.junctions.find((j) => j.id === 5).time = {
      use: true, what: 'Q', basis: 'absolute', start: 'combined', combined: trigger, when: [], repeat: false, interp: 'step',
      tables: [{ t: [0, 1], v: [300, 300], tUnit: 'h', vUnit: 'Nm³/h' }],
    };
    Object.assign(m.solution.time, { on: true, start: q(0, 'h'), stop: q(1, 'h'), step: q(0.25, 'h') });
    return m;
  }
  const regimeText = t('core.checklist.time.events.regime');
  for (const qn of ['hgl', 'egl']) {
    for (const trigger of ['Linha', 'Inversa']) {
      const m = plant(trigger, qn), eff = M.effective(m, 'base'), v = M.validate(eff);
      check(`${qn}, ${trigger}: the checklist refuses the event of a gas, with its own item`, !v.ok && TM.events.checkNamed(eff).includes('events.regime') && !TM.events.namedOk(eff, trigger) && JSON.stringify(v.items).includes(regimeText));
      // a study saved before the review, opened again
      const saved = JSON.parse(JSON.stringify(m));
      M.migrate(saved);
      check(`${qn}, ${trigger}: also in a saved study opened again`, !M.validate(M.effective(saved, 'base')).ok);
    }
    // a condition of the junction itself
    const m = plant('Linha', qn), j5 = m.junctions.find((j) => j.id === 5);
    Object.assign(j5.time, { start: 'single', when: [m.events[0].cond] });
    const eff = M.effective(m, 'base');
    check(`${qn}: a condition of a junction on it is refused too`, TM.events.check(m.events[0].cond, eff).join() === 'regime' && !M.validate(eff).ok && M.checkJunction(eff, eff.junctions.find((j) => j.id === 5)).includes(t('core.checklist.time.condition.regime')));
  }
  // run without the checklist, as the report did: the negation of a value that does not exist never fires
  for (const trigger of ['Linha', 'Inversa']) {
    const r = TM.run(M.effective(plant(trigger, 'hgl'), 'base'));
    check(`the run of the report with "${trigger}": no table starts, J5 stays at 0.143585 kg/s`, r.ok && !r.stopped && !events(r, 'core.time.log.table.started').length && [...r.series.junctions[5].m].every((x) => near(x, 0.143585, 5e-7)), [...r.series.junctions[5].m].map(f6).join(' '));
  }
  // a liquid: a branch behind a valve closed by the model and opened by a table at 1 h; its pressure has no value
  // while it is isolated. J5 doubles its demand by "not (the pressure of the branch at or above a limit)"
  function branch(limit) {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'valve', 2, { elevation: q(0, 'm'), lossModel: 'Cv', Cv: 100, closed: true, time: timeData('Cv', 'time', [], [table([0, 1], [0, 100], 'h', '')], { interp: 'step' }) });
    junction(m, 'flow', 4, { elevation: q(0, 'm'), Q: q(0, 'm³/h'), dir: 'out' });
    junction(m, 'flow', 5, { elevation: q(0, 'm'), Q: q(10, 'm³/h'), dir: 'out', time: timeData('Q', 'combined', [], [table([0], [20], 'h', 'm³/h')], { combined: 'notHigh', interp: 'step' }) });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 4, 10, 0.1, 0.02); pipe(m, 3, 1, 5, 10, 0.1, 0.02);
    m.events = [{ name: 'high', cond: { q: 'pStatic', obj: 'p:2', end: 'out', op: '>=', value: q(limit, 'kPa(g)') } }, { name: 'notHigh', op: 'not', of: ['high'] }];
    control(m, 2, 0.25, 'h');
    return simulate(m);
  }
  const rb = branch(200), started = events(rb, 'core.time.log.table.started').map((e) => e.t);
  check('an isolated pressure: its negation keeps the table off while it has no value', [0, 900, 1800, 2700].every((t) => Number.isNaN(at(rb, 'pipes', 2, 'Pout', t)) && near(at(rb, 'pipes', 3, 'Q', t), 10 / 3600, 1e-12)));
  check('the pressure back below the limit: the same negation starts the table (3600 s)', started.join() === '3600' && near(at(rb, 'pipes', 3, 'Q', 4500), 20 / 3600, 1e-12), started.join());
  const rh = branch(50);
  check('the pressure back above the limit: the negation stays false', !events(rh, 'core.time.log.table.started').length);
  // nested combinations, in three values: gone has no value, low and late as in "Combined events"
  {
    const m = t4();
    m.events = [
      { name: 'low', cond: { q: 'tankLevel', obj: 'j:3', op: '<=', value: q(2, 'm') } },
      { name: 'late', cond: { q: 'time', op: '>=', value: q(2000, 's') } },
      { name: 'gone', cond: { q: 'pStatic', obj: 'p:1', end: 'out', op: '>', value: q(0, 'kPa(g)') } },
    ];
    const eff = M.effective(m, 'base'), ctx = { patm: 101325, rho: 1000 };
    const S = (tt, h) => ({ t: tt, ta: 0, sol: { pipes: {}, junctions: {}, pumps: {}, valves: {} }, model: eff, si: (x, c) => U.toSI(x.value, x.unit, c), tank: () => ({ h, zs: h, V: 8 * h }) });
    const tv = (ev, st) => { const mm = M.clone(eff); mm.events = eff.events.concat(ev); return TM.events.truth(TM.events.prepareNamed(mm, ev[ev.length - 1].name, ctx), st); };
    const E = (name, op, of) => ({ name, op, of });
    const cases = [
      ['not gone', [E('x', 'not', ['gone'])], S(0, 1), null],
      ['gone and low (low false)', [E('x', 'and', ['gone', 'low'])], S(0, 3), false],
      ['gone and low (low true)', [E('x', 'and', ['gone', 'low'])], S(0, 1), null],
      ['gone or low (low true)', [E('x', 'or', ['gone', 'low'])], S(0, 1), true],
      ['gone or low (low false)', [E('x', 'or', ['gone', 'low'])], S(0, 3), null],
      ['not (gone and low), low false', [E('y', 'and', ['gone', 'low']), E('x', 'not', ['y'])], S(0, 3), true],
      ['not (gone or low), low true', [E('y', 'or', ['gone', 'low']), E('x', 'not', ['y'])], S(0, 1), false],
      ['not not gone', [E('y', 'not', ['gone']), E('x', 'not', ['y'])], S(0, 1), null],
      ['(not low) and late, both true', [E('y', 'not', ['low']), E('x', 'and', ['y', 'late'])], S(2500, 3), true],
      ['not (low or late), both false', [E('y', 'or', ['low', 'late']), E('x', 'not', ['y'])], S(0, 3), true],
    ];
    const bad = cases.filter(([, ev, st, want]) => tv(ev, st) !== want).map(([n, ev, st]) => n + ' → ' + tv(ev, st));
    check('nested and, or and not in three values; only true holds', !bad.length, bad.join('; '));
  }
}

console.log('\nReview of 319654f, bugs 7 and 8: exact times of events on tanks');
{
  // a finite tank on a reservoir, level 1 m, filled through pipes by flows that stop when an event sees its threshold
  const run = (tank, flows, threshold, quantity = 'tankLevel') => {
    const m = M.newModel();
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(10, 's'), step: q(10, 's'), method: 'forward', exactEvents: true });
    m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(0, 'kPa(g)'), tank }));
    for (const [id, rate] of flows) {
      const condition = { q: quantity, obj: 'j:1', op: '>=', value: q(threshold, quantity === 'tankVolume' ? 'm³' : 'm') };
      m.junctions.push(Object.assign(M.newJunction('flow', id, 0, 0), {
        elevation: q(0, 'm'), Q: q(rate, 'm³/s'), dir: 'in',
        time: { use: true, what: 'Q', basis: 'absolute', start: 'single', when: [condition], tables: [{ t: [0, 10], v: [0, 0], tUnit: 's', vUnit: 'm³/s' }], repeat: false, interp: 'linear' },
      }));
      const pipe = M.newPipe(id, id, 1);
      Object.assign(pipe, { length: q(10, 'm'), geometry: { kind: 'circular', d: q(1, 'm') }, friction: { model: 'explicitF', f: 0.02 } });
      m.pipes.push(pipe);
    }
    m.pipes.sort((a, b) => a.id - b.id);
    const e = M.effective(m, 'base'), r = TM.run(e);
    const started = r.events.filter((x) => x.key === 'core.time.log.table.started').map((x) => [x.obj, x.t]);
    return { ok: M.validate(e).ok && r.ok, r, started, times: [...r.times], h: [...r.series.tanks[1].h] };
  };
  // bug 7: a table tank, 1 m³ per metre up to 2 m and 9 m³ per metre above, filled at 1 m³/s from 1 m: 2 m at 1 s
  const table = { model: 'open', bottom: q(0, 'm'), height: q(4, 'm'), shape: 'table', table: { h: [0, 1, 2, 4], V: [0, 1, 2, 20], hUnit: 'm', vUnit: 'm³' } };
  const lv = run(table, [[2, 1]], 2), vol = run(table, [[2, 1]], 2, 'tankVolume'), se = run(table, [[2, 1]], 2, 'surfaceElev');
  check('exact events: a level of 2 m in a table tank is reached at 1 s (the volume at the threshold), not at 5 s of a line between levels',
    lv.ok && lv.times[1] === 1 && lv.started.length === 1 && lv.started[0][1] === 1 && Math.abs(lv.h[1] - 2) < 1e-12 && Math.abs(lv.h[2] - 2) < 1e-12, JSON.stringify([lv.times, lv.h, lv.started]));
  check('exact events: the same with the volume of 2 m³ and with the surface elevation of 2 m (bottom at 0)',
    vol.ok && vol.started[0][1] === 1 && se.ok && se.started[0][1] === 1, JSON.stringify([vol.started, se.started]));
  // a horizontal cylinder: the time is the one of the volume of the threshold
  const cyl = { model: 'open', bottom: q(0, 'm'), height: q(2, 'm'), shape: 'horizontalCylinder', diameter: q(2, 'm'), length: q(4, 'm') };
  const cy = run(cyl, [[2, 1]], 1.5);
  if (cy.ok) {
    const T = { R: 1, L: 4 }, V = (h) => TM.tanks.volumeOf(T, h);
    check('exact events: in a horizontal cylinder the time is (V(1.5 m) − V(1 m))/Q', Math.abs(cy.started[0][1] - (V(1.5) - V(1))) < 1e-9 && Math.abs(cy.h[1] - 1.5) < 1e-9, JSON.stringify([cy.started, cy.h]));
  } else check('exact events: a horizontal cylinder tank runs', false, JSON.stringify(cy.r.errors));
  // bug 8: two flows into a tank of 1 m², 0.25 and 0.75 m³/s, each stopped at 2 m: both fire at 1 s, in either order
  const cons = { model: 'open', bottom: q(0, 'm'), height: q(20, 'm'), shape: 'constant', area: q(1, 'm²') };
  for (const [name, flows] of [['J2 first', [[2, 0.25], [3, 0.75]]], ['J3 first', [[3, 0.75], [2, 0.25]]]]) {
    const o = run(cons, flows, 2);
    const Q = (id) => [...o.r.series.pipes[id].Q];
    check(`exact events: two conditions crossing at one time both fire there (${name}), the level stays at 2 m`,
      o.ok && o.started.length === 2 && o.started.every(([, t]) => t === 1) && Math.abs(o.h[2] - 2) < 1e-12 && Q(2)[1] === 0 && Q(3)[1] === 0, JSON.stringify([o.started, o.h, Q(2), Q(3)]));
  }
  // a constant section, where the level was already a straight line in time, keeps its time
  const m2 = run(cons, [[2, 0.25], [3, 0.75]], 2);
  check('exact events: the level of a constant section is unchanged by the volume form (2 m at 1 s)', m2.ok && m2.times[1] === 1);
}

// ---------- review of e81e282, item 4: the velocity of a two-port junction, whichever way its inlet pipe is drawn
console.log('\nThe velocity of a valve has the sign of the valve, whichever way its pipes are drawn (T-08)');
{
  // water at 20 °C between reservoirs at 30 and 10 m; the valve J2 (K = 1) between P1 and P2 of 50 m and 100 mm; its
  // table of K (1, then 500 at 1 s) starts when the velocity of the sensor is above 1 m/s
  function valveLine(reversed, sensor) {
    const m = M.newModel();
    m.solution.time.on = true;
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(30, 'm'), surfP: q(0, 'kgf/cm²(g)') });
    junction(m, 'valve', 2, {
      elevation: q(0, 'm'), lossModel: 'K', K: 1,
      time: timeData('K', 'single', [{ q: 'velocity', obj: sensor, op: '>', value: q(1, 'm/s') }], [table([0, 1], [1, 500], 's', '')]),
    });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kgf/cm²(g)') });
    for (const [id, up, down] of [[1, reversed ? 2 : 1, reversed ? 1 : 2], [2, 2, 3]]) {
      const p = M.newPipe(id, up, down);
      p.length = q(50, 'm');
      p.geometry.d = q(100, 'mm');
      p.friction = { model: 'roughness', eps: q(0.046, 'mm') };
      m.pipes.push(p);
    }
    control(m, 3, 1);
    return simulate(m);
  }
  const lps = (r, t) => at(r, 'pipes', 2, 'Q', t) * 1000;
  const row = (r) => [0, 1, 3].map((t) => lps(r, t).toFixed(5)).join(' / ');
  const ahead = valveLine(false, 'j:2'), back = valveLine(true, 'j:2');
  check('P1 from J1 to J2, sensor J2: 36.18509, 6.81772 and 6.81772 L/s at 0, 1 and 3 s',
    near(lps(ahead, 0), 36.18509, 1e-3) && near(lps(ahead, 1), 6.81772, 1e-3) && near(lps(ahead, 3), 6.81772, 1e-3), row(ahead));
  check('P1 drawn from J2 to J1: the same (was 36.18509 L/s at 1 and 3 s, the table never started)',
    near(lps(back, 0), 36.18509, 1e-3) && near(lps(back, 1), 6.81772, 1e-3) && near(lps(back, 3), 6.81772, 1e-3), row(back));
  // a condition on the pipe itself keeps the sign of the pipe: drawn against the flow, its velocity is negative
  const pAhead = valveLine(false, 'p:1'), pBack = valveLine(true, 'p:1');
  check('control: sensor P1 drawn along the flow (+4.6 m/s) starts the table; drawn against it (-4.6 m/s) does not',
    near(lps(pAhead, 3), 6.81772, 1e-3) && near(lps(pBack, 3), 36.18509, 1e-3), row(pAhead) + ' · ' + row(pBack));
}

console.log('\nVelocity of a gas junction at the end of its inlet pipe (review of c3b3ec4, item C)');
{
  // airPlant with the downstream part 500 m lower and P1 of 300 mm: the gas speeds along P1, 3.22933 m/s where it
  // leaves J1 and 3.05551 m/s where it reaches the compressor J2 (G-45, G-53, G-71). The condition reads the end at J2
  const gasPlant = (threshold) => {
    const m = PumpIt.examples.get('airPlant').build();
    for (const j of m.junctions) if (j.id !== 1) j.elevation = q(-500, 'm');
    const p1 = m.pipes.find((p) => p.id === 1);
    p1.material = { kind: 'user' }; Object.assign(p1.geometry, { kind: 'circular', d: q(300, 'mm') }); p1.length = q(500, 'm');
    m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: q(0, 's'), stop: q(3, 's'), step: q(1, 's') });
    const j5 = m.junctions.find((j) => j.id === 5);
    j5.time = timeData('Q', 'single', [{ q: 'velocity', obj: 'j:2', op: '>', value: q(threshold, 'm/s') }],
      [table([0, 3], [300, 300], 's', 'Nm³/h')], { interp: 'step' });
    return m;
  };
  const st = PumpIt.solver.run(M.effective(gasPlant(3.1), 'base')).pipes[1];
  check('P1: 3.22933 m/s at J1 and 3.05551 m/s at J2', near(st.Vin, 3.22933, 1e-5) && near(st.Vout, 3.05551, 1e-5), f6(st.Vin) + ' / ' + f6(st.Vout));
  const j5 = (r) => Array.from(r.series.junctions[5].m);
  const r31 = simulate(gasPlant(3.1)), r30 = simulate(gasPlant(3.0));
  check('threshold 3.1 m/s: no start, J5 at 0.143585 kg/s in all four samples (was 0.107688 from 0 s)',
    j5(r31).length === 4 && j5(r31).every((x) => near(x, 0.143585, 1e-6)), j5(r31).map(f6).join(', '));
  check('threshold 3.0 m/s: the table starts', j5(r30).slice(1).every((x) => near(x, 0.107688, 1e-6)), j5(r30).map(f6).join(', '));
  // a valve on a descending line, drawn both ways: 1.85920 m/s at the far end, 1.75658 m/s at the valve
  const valveLine = (threshold, reversed) => {
    const m = PumpIt.examples.get('airPlant').build();
    m.junctions = m.junctions.filter((j) => j.id <= 3);
    m.pipes = m.pipes.filter((p) => p.id <= 2);
    m.junctions[0].surfP = q(6, 'bar(g)');
    const keep = (j, type) => {
      const k = { id: j.id, x: j.x, y: j.y, name: j.name };
      for (const x of Object.keys(j)) delete j[x];
      return Object.assign(j, M.newJunction(type, k.id, k.x, k.y), { name: k.name, elevation: q(-500, 'm') });
    };
    keep(m.junctions[1], 'valve');
    const j3 = Object.assign(keep(m.junctions[2], 'flow'), { Q: q(3000, 'Nm³/h'), dir: 'out' });
    const p1 = m.pipes[0];
    p1.material = { kind: 'user' }; Object.assign(p1.geometry, { kind: 'circular', d: q(300, 'mm') }); p1.length = q(500, 'm');
    if (reversed) M.swapEnds(p1);
    m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: q(0, 's'), stop: q(3, 's'), step: q(1, 's') });
    j3.time = timeData('Q', 'single', [{ q: 'velocity', obj: 'j:2', op: '>', value: q(threshold, 'm/s') }],
      [table([0, 3], [2000, 2000], 's', 'Nm³/h')], { interp: 'step' });
    return m;
  };
  for (const rev of [false, true]) {
    const fired = (thr) => { const m3 = simulate(valveLine(thr, rev)).series.junctions[3].m; return Math.abs(m3[3] - m3[0]) > 1e-6; };
    check(`valve, P1 drawn ${rev ? 'from J2 to J1' : 'from J1 to J2'}: 1.80 m/s does not start the table, 1.70 m/s does`, !fired(1.8) && fired(1.7));
  }
}

// Review of f309c58, items 8 and 15: times that differ only by rounding are the same time, and a row superseded at its
// own time is never the value in use
console.log('\nReview of f309c58: times in other units, and two rows at the same time');
{
  const grav = () => PumpIt.examples.get('gravity').build();
  const J1 = (m) => m.junctions.find((j) => j.id === 1);
  const Q1 = (r) => [...r.series.pipes[1].Q].map((x) => +(x * 3600).toFixed(4));
  // a step at 7.8 s, given in s and in min (0.13 min is 7.800000000000001 s)
  const stepAt = (t2, tU, stepU) => {
    const m = grav();
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(31.2, 's'), step: stepU === 'min' ? q(0.13, 'min') : q(7.8, 's') });
    J1(m).time = timeData('level', 'time', [], [table([0, t2], [50, 65], tU, 'm')], { interp: 'step' });
    return Q1(simulate(m));
  };
  const ref = stepAt(7.8, 's', 's');
  check('a step at 7.8 s enters at 7.8 s', ref[1] === 92.1736 && ref[0] === 74.6625, ref.join(' · '));
  check('the same step at 0.13 min: the same series', JSON.stringify(stepAt(0.13, 'min', 's')) === JSON.stringify(ref));
  check('a step of 0.13 min and the point at 7.8 s: the same series', JSON.stringify(stepAt(7.8, 's', 'min')) === JSON.stringify(ref));
  // steps of 0.7 s and a point at 2.1 s (3 × 0.7 is 2.0999999999999996)
  {
    const m = grav();
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(4.2, 's'), step: q(0.7, 's') });
    J1(m).time = timeData('level', 'time', [], [table([0, 2.1], [50, 65], 's', 'm')], { interp: 'step' });
    const s = Q1(simulate(m));
    check('steps of 0.7 s: the point at 2.1 s enters at the third step', s[2] === 74.6625 && s[3] === 92.1736, s.join(' · '));
  }
  // a condition time ≥ 0.13 min with steps of 7.8 s fires at 7.8 s
  for (const [v, u] of [[7.8, 's'], [0.13, 'min']]) {
    const m = grav();
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(31.2, 's'), step: q(7.8, 's') });
    J1(m).time = timeData('level', 'single', [{ q: 'time', op: '>=', value: q(v, u) }], [table([0, 1], [65, 65], 's', 'm')], { interp: 'step' });
    const r = simulate(m);
    check(`the condition time ≥ ${v} ${u} holds at 7.8 s`, r.events.some((e) => e.kind === 'event' && Math.abs(e.t - 7.8) < 1e-9) && !r.events.some((e) => e.kind === 'event' && e.t > 8));
  }
  // resume from the value in use: (0, 65), (10, 50), (10, 80), (20, 50) m is the same function as without (10, 50)
  const resume = (rows) => {
    const m = grav();
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(8, 's'), step: q(2, 's') });
    J1(m).time = timeData('level', 'single', [{ q: 'time', op: '>=', value: q(2, 's') }], [table(rows.map((x) => x[0]), rows.map((x) => x[1]), 's', 'm')], { interp: 'step', resume: 'current' });
    const r = simulate(m);
    return { Q: Q1(r), tau: events(r, 'core.time.log.table.resumed').map((e) => e.params.tau) };
  };
  const a = resume([[0, 65], [10, 50], [10, 80], [20, 50]]), b = resume([[0, 65], [10, 80], [20, 50]]);
  check('resume from the value in use skips a row superseded at its own time: τ* = 20 s in both tables', a.tau.length === 1 && near(a.tau[0], 20, 1e-9) && near(b.tau[0], 20, 1e-9), a.tau.join(',') + ' / ' + b.tau.join(','));
  check('... and the same series, without a jump', JSON.stringify(a.Q) === JSON.stringify(b.Q) && a.Q.every((x) => x === 74.6625), a.Q.join(' · '));
}

// ==================== review of d581ce0 (Codex, H1–H6): its cases and its values
// a run that may stop
function runOf(m, sid = 'base') {
  const eff = M.effective(m, sid);
  const v = M.validate(eff);
  if (!v.ok) throw new Error('Incomplete model: ' + JSON.stringify([...v.undef]) + ' ' + JSON.stringify(v.items.filter((i) => !i.ok)));
  return TM.run(eff);
}
const series = (r, kind, id, field) => [...r.series[kind][id][field]];

console.log('\nd581ce0 H2: a connection by depth of a tank whose level is found at the start hangs from that level');
{
  // reservoir J1 (15 m, then 1 m from 1 s) → P1 100 m, 100 mm, f 0.02 → tank J2 (bottom 0, 20 m, 1 m²) with its
  // connection 2 m deep, its level found at the start: 15 m, so the connection is at 13 m whatever level was typed
  const h2 = (typed, byElev) => {
    const m = base();
    const j1 = junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(15, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(typed, 'm'), surfP: q(0, 'kPa(g)'), connBy: byElev ? 'elevation' : 'depth',
      pipeK: { 1: byElev ? { elev: q(13, 'm') } : { depth: q(2, 'm') } }, tank: tank(0, 20, 1, { known: { level: false, pressure: true } }) });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02);
    j1.time = timeData('level', 'time', [], [table([0, 1], [15, 1], 's', 'm')], { interp: 'step' });
    control(m, 300, 1);
    return simulate(m);
  };
  const ref = h2(19, true), Qr = series(ref, 'pipes', 1, 'Q'), zr = series(ref, 'tanks', 2, 'zs');
  // (at the connection itself since item 40 of the review of ba4ac5e: the interval stops where the surface uncovers it)
  check('the copy with the connection at 13 m: 15 m and no flow at the start, 29.101 L/s out at 1 s, the level stops at the connection',
    near(zr[0], 15, 1e-9) && near(Qr[0], 0, 1e-9) && near(-Qr[1] * 1e3, 29.101, 1e-3) && near(zr[zr.length - 1], 13, 1e-9), `${f6(zr[0])} m · ${f6(Qr[1] * 1e3)} L/s · ${f6(zr[zr.length - 1])} m`);
  for (const typed of [19, 15, 5]) {
    const r = h2(typed, false);
    const Q = series(r, 'pipes', 1, 'Q'), z = series(r, 'tanks', 2, 'zs');
    check(`typed ${typed} m before: the same series as the connection at 13 m (was ${typed === 19 ? 'no flow at all' : typed === 5 ? '7.647 m and 20.052 L/s at 300 s' : 'right'})`,
      Q.every((x, i) => near(x, Qr[i], 1e-12)) && z.every((x, i) => near(x, zr[i], 1e-9)), `${f6(z[300])} m · ${f6(Q[300] * 1e3)} L/s at 300 s`);
  }
}

console.log('\nd581ce0 H3: a relief pressure lowered by a table acts on the network at its own time');
{
  // reservoir J1 at 200 kPa(a) → P1 100 m, 100 mm, f 0.02 → closed tank J2 at 200 kPa(a), surfaces at 5 m, relief
  // 250 kPa(a) lowered to 150 kPa(a) at 1 s: 50 kPa through fL/D = 20 is 17.562 L/s at 1 s
  const h3 = (step) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(5, 'm'), surfP: q(200, 'kPa(a)') });
    const j2 = junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(5, 'm'), surfP: q(200, 'kPa(a)'),
      tank: tank(0, 10, 10, { model: 'closed', gas: { n: 1, pMax: q(250, 'kPa(a)'), pMin: q(null, 'kPa(a)') } }) });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02);
    j2.time = timeData('pMax', 'time', [], [table([0, 1], [250, 150], 's', 'kPa(a)')], { interp: 'step' });
    control(m, 3, step);
    return simulate(m);
  };
  const Qex = Math.sqrt(50e3 / (20 * 500)) * Math.PI * 0.1 * 0.1 / 4;
  for (const step of [1, 0.5]) {
    const r = h3(step);
    const Pg = at(r, 'tanks', 2, 'Pg', 1), Q = at(r, 'pipes', 1, 'Q', 1), V1 = at(r, 'tanks', 2, 'V', 1), V2 = at(r, 'tanks', 2, 'V', 1 + step);
    const Psurf = r.snapshotAt([...r.times].indexOf(1)).junctions[2].P;
    check(`Δt = ${step} s: at 1 s the gas and the surface of J2 at 150 kPa(a) and 17.562 L/s in P1 (was still at rest)`,
      near(Pg, 150e3, 1e-6) && near(Q, Qex, 1e-6) && near(Qex * 1e3, 17.562, 1e-3), `${f6(Pg / 1e3)} kPa · ${f6(Q * 1e3)} L/s`);
    check('… the volume of the next interval takes that flow', near(V2 - V1, Q * step, 1e-9 * Math.max(1, V1)), f6(V2 - V1));
    void Psurf;
  }
}

console.log('\nd581ce0 H4: the level found at the start counts the loss of the connections of the tank');
{
  // reservoir at 30 m → P1 → open tank (40 m, 10 m², level found) → P2 → reservoir at 0 m, both pipes 100 m, 100 mm,
  // f 0.02: with K = 80 out of the tank into P2 the coefficients are 20 and 100, so the level is 25 m and 17.39 L/s
  const h4 = (K) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(30, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)'), pipeK: K ? { 2: { kOut: K } } : {},
      tank: tank(0, 40, 10, { known: { level: false, pressure: true } }) });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02);
    pipe(m, 2, 2, 3, 100, 0.1, 0.02);
    control(m, 10, 1);
    return simulate(m);
  };
  const g = 9.80665, A = Math.PI * 0.01 / 4;
  const r = h4(80), z = series(r, 'tanks', 2, 'zs'), Q1 = series(r, 'pipes', 1, 'Q'), Q2 = series(r, 'pipes', 2, 'Q');
  const Qex = Math.sqrt(2 * g * 30 / 120) * A;
  check('K = 80: 25 m from the first record, 17.39 L/s in both pipes (was 15 m and 30.123 L/s, then 13.471 L/s out)',
    z.every((x) => near(x, 25, 1e-6)) && Q1.every((x) => near(x, Qex, 1e-8)) && Q2.every((x) => near(x, Qex, 1e-8)) && near(Qex * 1e3, 17.39, 0.005), `${f6(z[0])} m · ${f6(Q1[0] * 1e3)} / ${f6(Q2[1] * 1e3)} L/s`);
  check('… and its volume stays', near(r.totals.tanks[2].dV, 0, 1e-9));
  const r0 = h4(0), z0 = series(r0, 'tanks', 2, 'zs');
  check('the control without K: 15 m and 30.123 L/s all the run', z0.every((x) => near(x, 15, 1e-6)) && near(at(r0, 'pipes', 2, 'Q', 10) * 1e3, 30.123, 1e-3), f6(at(r0, 'pipes', 2, 'Q', 10) * 1e3));
}

console.log('\nd581ce0 H5: a vessel whose table takes its volume to zero stops the run there');
{
  // the closed vessel of T21 compressed from 1 m³ to 0.5 m³ in 1 s with no heat, the table extrapolated: 0 m³ at 2 s
  const h5 = (method, rows, dataEnd) => {
    const m = closedVessel(method, 1, rows);
    Object.assign(m.solution.time, { stop: q(3, 's'), dataEnd });
    return runOf(m);
  };
  for (const method of ['forward', 'implicit']) {
    const r = h5(method, [[0, 0, 1], [1, 0, 0.5]], 'extrapolate');
    const P1 = at(r, 'tanks', 1, 'Pv', 1);
    check(`${method}: stops at 2 s naming J1 (was Infinity at 2 and 3 s and a run complete)`,
      r.stopped && r.stopped.t === 2 && /J1\b/.test(r.stopped.errors[0]) && /volume to zero/.test(r.stopped.errors[0]) && [...r.times].join() === '0,1' && series(r, 'tanks', 1, 'Pv').every(Number.isFinite),
      (r.stopped ? r.stopped.t + ' s: ' + r.stopped.errors[0] : 'not stopped') + ' · ' + [...r.times].join());
    if (method === 'forward') {
      check('… the last state is the one of 1 s: 101.325 kPa(a) and then 243.180 kPa(a), the mass of the vessel kept',
        near(at(r, 'tanks', 1, 'Pv', 0) / 1e3, 101.325, 1e-6) && near(P1 / 1e3, 243.180, 1e-3) && near(r.totals.tanks[1].Mf, r.totals.tanks[1].M0, 1e-12) && Math.abs(r.totals.tanks[1].closure) < 1e-12, f6(P1 / 1e3));
    }
  }
  const held = h5('forward', [[0, 0, 1], [1, 0, 0.5]], 'hold');
  check('the control holding the last row: 243.180 kPa(a) to the end, no stop', !held.stopped && near(at(held, 'tanks', 1, 'Pv', 3) / 1e3, 243.180, 1e-3), f6(at(held, 'tanks', 1, 'Pv', 3) / 1e3));
  const still = h5('forward', [[0, 0, 1], [1, 0, 1]], 'extrapolate');
  check('the control at a constant volume: 101.325 kPa(a) to the end', !still.stopped && near(at(still, 'tanks', 1, 'Pv', 3) / 1e3, 101.325, 1e-9));
  const none = TM.run(M.effective(closedVessel('forward', 1, [[0, 0, 0], [1, 0, 1]]), 'base'));
  check('a table that starts at no volume is refused before the run', !none.ok && none.errors.some((e) => /volume to zero/.test(e)), none.errors.join(' | '));
}

console.log('\nd581ce0 H6: a step that cannot be taken by one vessel or tank is taken by none of them');
{
  // two branches, each a vessel of air at 300 kPa(a) and 293.15 K giving 0.1 kg/s through 1 m of 100 mm: 1 m³ and
  // 0.1 m³ (0.356505 kg, less than the 1 kg of a step of 10 s)
  const h6 = (smallFirst) => {
    const m = airModel('isothermal');
    const branch = (v, t, V) => {
      junction(m, 'reservoir', v, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(300, 'kPa(a)'), vessel: { model: 'finite', volume: q(V, 'm³') } });
      junction(m, 'flow', t, { elevation: q(0, 'm'), Q: q(0.1, 'kg/s'), dir: 'out' });
    };
    if (smallFirst) { branch(3, 4, 0.1); branch(1, 2, 1); } else { branch(1, 2, 1); branch(3, 4, 0.1); }
    pipe(m, 1, 1, 2, 1, 0.1, 0.02);
    pipe(m, 2, 3, 4, 1, 0.1, 0.02);
    control(m, 10, 10);
    return runOf(m);
  };
  const a = h6(false), b = h6(true);
  const tot = (r) => [1, 3].map((id) => r.totals.tanks[id]).concat([2, 4].map((id) => (r.totals.flows[id] || { M: 0 })));
  const fmt = (r) => [1, 3].map((id) => r.totals.tanks[id].Mf.toFixed(6)).join(' / ') + ' kg · ' + [2, 4].map((id) => (r.totals.flows[id] || { M: 0 }).M.toFixed(6)).join(' / ') + ' kg out';
  check('the vessel of 0.1 m³ would empty in the step of 10 s: stopped at 10 s, only 0 s recorded',
    a.stopped && a.stopped.t === 10 && /J3\b/.test(a.stopped.errors[0]) && [...a.times].join() === '0', a.stopped && a.stopped.errors[0]);
  check('… both vessels keep their masses at 0 s and nothing was delivered (was 1 kg to each, and 2.565055 or 3.565055 kg by the order)',
    near(a.totals.tanks[1].Mf, a.totals.tanks[1].M0, 0) && near(a.totals.tanks[3].Mf, a.totals.tanks[3].M0, 0) && near(a.totals.tanks[3].M0, 0.356505, 1e-6)
    && [2, 4].every((id) => !(a.totals.flows[id] && a.totals.flows[id].M)) && [1, 3].every((id) => a.totals.tanks[id].closure === 0), fmt(a));
  check('… and the same with the small branch created first', JSON.stringify(tot(a)) === JSON.stringify(tot(b)) && b.stopped.errors[0] === a.stopped.errors[0], fmt(b));

  // two closed tanks without a relief, filled from 1000 kPa(a): the small one is full within the step of 100 s
  const liq = (smallFirst) => {
    const m = base();
    const branch = (r, tk, H, A) => {
      junction(m, 'reservoir', r, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
      junction(m, 'reservoir', tk, { elevation: q(0, 'm'), liquidElev: q(H / 2, 'm'), surfP: q(100, 'kPa(a)'),
        tank: tank(0, H, A, { model: 'closed', gas: { n: 1, pMax: q(null, 'kPa(a)'), pMin: q(null, 'kPa(a)') } }) });
    };
    if (smallFirst) { branch(3, 4, 1, 1); branch(1, 2, 10, 100); } else { branch(1, 2, 10, 100); branch(3, 4, 1, 1); }
    pipe(m, 1, 1, 2, 10, 0.1, 0.02);
    pipe(m, 2, 3, 4, 10, 0.1, 0.02);
    control(m, 100, 100);
    return runOf(m);
  };
  const la = liq(false), lb = liq(true);
  const lt = (r) => [2, 4].map((id) => r.totals.tanks[id]);
  check('liquid: the closed tank that fills stops the run, and the other keeps its volume (was taken to 100 s)',
    la.stopped && /J4\b/.test(la.stopped.errors[0]) && lt(la).every((o) => o.Vf === o.V0 && o.sumQ === 0 && o.closure === 0)
    && JSON.stringify(lt(la)) === JSON.stringify(lt(lb)), la.stopped && la.stopped.errors[0]);
}

console.log('\nd581ce0 H1: a static pressure and a valve changed at once: the series, the cursor and the steady model agree');
{
  // stagnation pressure J1 (100 kPa(a)) → valve J2 → static pressure J3, two pipes of 1 m, 100 mm, f 0.01; J3 from 110
  // to 90 kPa(a) and K from 2 to 0.1 at 1 s. At 1 s the 10 kPa from J1 to J3 are (1 + 0.2 + 0.1)·ρV²/2: +30.806 L/s
  // (the other root, −41.981 L/s, is driven by the velocity head at J3 itself)
  const h1 = (reversed) => {
    const m = base();
    junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(100, 'kPa(a)'), ptype: 'stagnation' });
    const v = junction(m, 'valve', 2, { elevation: q(0, 'm'), lossModel: 'K', K: 2 });
    const p = junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(110, 'kPa(a)'), ptype: 'static' });
    if (reversed) pipe(m, 1, 2, 1, 1, 0.1, 0.01); else pipe(m, 1, 1, 2, 1, 0.1, 0.01);
    pipe(m, 2, 2, 3, 1, 0.1, 0.01);
    p.time = timeData('P', 'time', [], [table([0, 1], [110, 90], 's', 'kPa(a)')], { interp: 'step' });
    v.time = timeData('K', 'time', [], [table([0, 1], [2, 0.1], 's', '')], { interp: 'step' });
    control(m, 3, 1);
    return m;
  };
  for (const reversed of [false, true]) {
    const m = h1(reversed), r = simulate(m), s = reversed ? -1 : 1;
    const Q = series(r, 'pipes', 1, 'Q').map((x) => s * x * 1e3);
    const cursor = s * r.snapshotAt(1).pipes[1].Q * 1e3;
    // the steady model with the values of 1 s
    const eff = M.effective(m, 'base');
    eff.junctions[1].K = 0.1; eff.junctions[2].P = q(90, 'kPa(a)');
    for (const j of eff.junctions) delete j.time;
    const steady = s * PumpIt.solver.run(eff).pipes[1].Q * 1e3;
    check(`P1 drawn ${reversed ? 'from J2 to J1' : 'from J1 to J2'}: −32.064 L/s at 0 s, then +30.806 L/s in the series, at the cursor and in the steady model (was −41.981 in the series)`,
      near(Q[0], -32.064, 1e-3) && [Q[1], Q[2], Q[3], cursor, steady].every((x) => near(x, 30.806, 1e-3)), `${Q.map(f6).join(' · ')} · cursor ${f6(cursor)} · steady ${f6(steady)}`);
  }
}

console.log('\nd581ce0 H4 for a gas: a vessel whose state is found at the start counts the loss of its outlet');
{
  // 500 kPa(a) → P1 → vessel of 1 m³ (state found) with K = 10 out into P2 → nozzle of 20 mm to the atmosphere
  const gv = (K) => {
    const m = airModel('isothermal');
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
    junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(300, 'kPa(a)'), pipeK: K ? { 2: { kOut: K } } : {}, vessel: { model: 'finite', volume: q(1, 'm³'), known: false } });
    junction(m, 'spray', 3, { elevation: q(0, 'm'), sprayModel: 'CdA', Cd: 0.62, dHole: q(20, 'mm'), nHoles: 1, Pext: q(101.325, 'kPa(a)') });
    pipe(m, 1, 1, 2, 10, 0.05, 0.02);
    pipe(m, 2, 2, 3, 10, 0.05, 0.02);
    control(m, 10, 1);
    return simulate(m);
  };
  for (const K of [10, 0]) {
    const r = gv(K), m1 = series(r, 'pipes', 1, 'm'), m2 = series(r, 'pipes', 2, 'm'), Pv = series(r, 'tanks', 2, 'Pv');
    check(`K = ${K}: in and out the same mass flow and the pressure of the vessel held from the start${K ? ' (was 0.1974 in and 0.2208 kg/s out at 1 s)' : ''}`,
      m1.every((x, i) => near(x, m2[i], 1e-6 * Math.abs(x))) && Pv.every((x) => near(x, Pv[0], 1e-6 * Pv[0])), `${f6(m1[1])} / ${f6(m2[1])} kg/s · ${f6(Pv[0] / 1e3)} kPa`);
  }
}

console.log('\nb96997b item 4: a relief pressure lowered by a table lets the gas out at its own time');
{
  // closed tank: bottom 0, 10 m high, 1 m², 5 m of liquid, gas at 300 kPa(a), n = 1, no vent → 10 m of 0.3 m, f 0.02 →
  // outflow of 0.1 m³/s; relief 350 kPa(a), 150 from 10 s, 350 from 20 s: 150 × 6 m³ = 900 kPa·m³ from 10 s on
  const b4 = (step, method = 'forward') => {
    const m = base();
    const j1 = junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(5, 'm'), surfP: q(300, 'kPa(a)'),
      tank: tank(0, 10, 1, { model: 'closed', gas: { n: 1, pMax: q(350, 'kPa(a)'), pMin: q(null, 'kPa(a)') } }) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(0.1, 'm³/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 10, 0.3, 0.02);
    j1.time = timeData('pMax', 'time', [], [table([0, 10, 20], [350, 150, 350], 's', 'kPa(a)')], { interp: 'step' });
    control(m, 30, step, 's', { method });
    return simulate(m);
  };
  const exp = { 0: 300, 10: 150, 20: 900 / 7, 30: 112.5 };
  for (const [step, method] of [[10, 'forward'], [5, 'forward'], [1, 'forward'], [10, 'central']]) {
    const r = b4(step, method);
    const got = Object.keys(exp).map((x) => at(r, 'tanks', 1, 'Pg', Number(x)) / 1e3);
    const log = r.events.filter((e) => /tank\.relief/.test(e.key)).map((e) => e.t);
    check(`${method}, Δt = ${step} s: 300, 150, 128.571 and 112.500 kPa(a) at 0, 10, 20 and 30 s (was 150 at 20 s with 10 s)`,
      got.every((x, i) => near(x, Object.values(exp)[i], 0.01)), got.map((x) => x.toFixed(3)).join(' '));
    check('… and the relief opens in the log at 10 s', log[0] === 10 && log.length === 2, log.join(','));
  }
}

console.log('\nb96997b item 5: a step that does not converge stops the run');
{
  // two reservoirs with surfaces at 10 m, 110 and 100 kPa(a) → 100 m of 100 mm, f 0.02; at 1 s the upper one falls to
  // 100.01 kPa(a): 10 Pa through fL/D = 20 is 0.248365 L/s
  const b5 = (maxIter) => {
    const m = base();
    m.solution.maxIter = maxIter;
    const j1 = junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(110, 'kPa(a)') });
    junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(100, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02);
    j1.time = timeData('surfP', 'time', [], [table([0, 1], [110, 100.01], 's', 'kPa(a)')], { interp: 'step' });
    control(m, 10, 1);
    return TM.run(M.effective(m, 'base'));
  };
  const r3 = b5(3), r500 = b5(500);
  check('3 iterations: the run stops at 1 s, naming it, with the step of 0 s at 7.853982 L/s (was 1.002282 L/s to the end)',
    r3.ok && r3.stopped && r3.stopped.t === 1 && /1\.000 s did not converge in 3 iterations/.test(r3.stopped.errors[0]) && r3.times.length === 1 && near(r3.series.pipes[1].Q[0] * 1e3, 7.853982, 1e-6), r3.stopped && r3.stopped.errors[0]);
  const Q = [...r500.series.pipes[1].Q];
  check('500 iterations: 0.248365 L/s from 1 s to 10 s', !r500.stopped && Q.length === 11 && Q.slice(1).every((x) => near(x * 1e3, 0.248365, 1e-6)), (Q[1] * 1e3).toFixed(6));
  // the central method without convergence in its iterations stops with its own text (it threw a TypeError)
  const m = base();
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(20, 'm') });
  junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(5, 'm'), tank: tank(0, 10, 1) });
  pipe(m, 1, 1, 2, 100, 0.1, 0.02);
  control(m, 100, 10, 's', { method: 'central', maxIter: 1 });
  let rc, err = '';
  try { rc = TM.run(M.effective(m, 'base')); } catch (e) { err = e.message; }
  // (it stopped there; own review of 5c9c0b5, TODO: a pump that shuts within a step stopped it after 10000 iterations)
  check('the central method that does not converge takes the step forward, with its caution', !err && !rc.stopped && rc.times.length === 11
    && rc.warnings.some((w) => /central method found no level/.test(w.text)), err || (rc.stopped && rc.stopped.errors[0]));
}

// Review of 5929e16, item 6: the cursor solves an instant again from the flows the run accepted there
console.log('\nReview of 5929e16, item 6: the cursor gives the step the run accepted');
{
  const m = M.newModel();
  m.system.fluid = { kind: 'user', name: 'l', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  m.system.patm = q(101.325, 'kPa(a)'); m.solution.time.on = true; m.solution.maxIter = 5;
  const J = (type, id, p) => { const j = Object.assign(M.newJunction(type, id, 0, 0), p); m.junctions.push(j); return j; };
  const j1 = J('reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(110, 'kPa(a)') });
  J('reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(100, 'kPa(a)') });
  const p = M.newPipe(1, 1, 2); p.length = q(100, 'm'); p.geometry.d = q(0.1, 'm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p);
  j1.time = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1000], v: [110, 100.01], tUnit: 's', vUnit: 'kPa(a)' }], repeat: false, interp: 'linear' };
  Object.assign(m.solution.time, { start: q(0, 's'), stop: q(1000, 's'), step: q(1, 's'), method: 'forward' });
  const r = TM.run(M.effective(m, 'base'));
  const i = [...r.times].indexOf(1000), Qs = r.series.pipes[1].Q[i] * 1e3;
  const s = r.snapshotAt(i);
  check('5929e16-6 at 1000 s the series and the cursor give 0.248365 L/s, converged (the cursor gave 0.323941, not converged)', !r.stopped && near(Qs, 0.248365, 1e-6) && s.converged && near(s.pipes[1].Q * 1e3, Qs, 1e-9), `${f6(Qs)} / ${f6(s.pipes[1].Q * 1e3)} ${s.converged}`);
  for (let k = 0; k < 9; k++) r.snapshotAt(k);
  const again = r.snapshotAt(i);
  check('… the same once the instant was left out of the cache and solved again', again !== s && again.converged && near(again.pipes[1].Q * 1e3, Qs, 1e-9), f6(again.pipes[1].Q * 1e3));
}

console.log('\nReview of b26d626, block 3');
{
  // items 18 and 19: a tank of 1 m² filled at 1 m³/s from 1 m, the inflow stopped by a level event, exact time on
  const mk = (cut, step, named) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 20, 1) });
    const cond = { q: 'tankLevel', obj: 'j:1', op: '>=', value: q(cut, 'm') };
    if (named) m.events = [{ name: 'Full', cond }];
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(1, 'm³/s'), dir: 'in',
      time: named ? timeData('Q', 'combined', [], [table([0, 10], [0, 0], 's', 'm³/s')], { combined: 'Full', interp: 'step' })
        : timeData('Q', 'single', [cond], [table([0, 10], [0, 0], 's', 'm³/s')], { interp: 'step' }) });
    pipe(m, 1, 2, 1, 10, 1, 0.02);
    control(m, 10, step, 's', { exactEvents: true });
    return m;
  };
  const end = (r) => at(r, 'tanks', 1, 'h', 10);
  for (const step of [5, 10]) {
    const r = simulate(mk(2, step, true)), ev = events(r, 'core.time.log.table.started');
    check(`b26d626-18 step ${step} s: a named level event fires once at 1 s and the tank ends at 2 m (5 s and 11 m before)`, ev.length === 1 && near(ev[0].t, 1, 1e-9) && near(end(r), 2, 1e-9), `${ev.map((e) => e.t).join(',')} s, ${f6(end(r))} m`);
  }
  for (const step of [1, 2]) {
    for (const cut of [3, 2.99999, 3.00001]) {
      const r = simulate(mk(cut, step, false)), ev = events(r, 'core.time.log.table.started');
      const times = [...r.times], dup = times.some((x, i) => i > 0 && x === times[i - 1]);
      check(`b26d626-19 step ${step} s, cut at ${cut} m: one event at ${f6(cut - 1)} s, the tank ends at the cut (5 m before at 3 m), one sample per time`, ev.length === 1 && near(ev[0].t, cut - 1, 1e-9) && near(end(r), cut, 1e-9) && !dup, `${ev.map((e) => e.t).join(',')} s, ${f6(end(r))} m`);
    }
  }
}

{
  // item 25: the outlet of an exit valve read by a condition is its external pressure
  const mk = (op, v) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'exitvalve', 2, { elevation: q(0, 'm'), Pout: q(101.325, 'kPa(a)'), lossModel: 'K', K: 50, pipeK: {},
      time: timeData('K', 'single', [{ q: 'pStatic', obj: 'j:2', end: 'out', op, value: q(v, 'kPa(a)') }], [table([0, 1], [-1, -1], 's', '')], { interp: 'step' }) });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02);
    control(m, 4, 1);
    return m;
  };
  const Q = (r) => [...r.series.pipes[1].Q].map((x) => x * 1000);
  const a = simulate(mk('>', 150)), b = simulate(mk('<=', 150));
  check('b26d626-25 the outlet pressure of an exit valve (101.325 kPa(a)) never passes 150 kPa(a): it stays open (closed from 1 s before)', !events(a, 'core.time.log.table.started').length && Q(a).every((x) => near(x, 13.14668, 1e-5)), Q(a).map((x) => x.toFixed(5)).join(' '));
  check('… and a condition ≤ 150 kPa(a) closes it from 1 s (it never fired before)', events(b, 'core.time.log.table.started').length === 1 && Q(b).slice(1).every((x) => x === 0), Q(b).map((x) => x.toFixed(5)).join(' '));
}

{
  // items 11 and 9: an open tank keeps a choice of the closed tank; a table typed with 10 m² of section is the user's
  const mk = (known) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(5, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 20, 1, { known }) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(0.01, 'm³/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02);
    control(m, 10, 1);
    return m;
  };
  const r = simulate(mk({ level: true, pressure: false }));
  check('b26d626-11 an open tank that kept "pressure not known" of a closed tank runs its 11 samples (refused as knownOpen before)', r.times.length === 11);
  check('b26d626-9 a new tank marks its table as the program\'s', TM.tanks.newTank({ elevation: q(0, 'm') }).table.auto === true);
}

console.log('\nOwn review of 8d6f206: the first step of a tank found at the start keeps each pipe at its own connection');
{
  // reservoir J3 (12 m) → P2 50 m, 100 mm, f 0.02 → tank J1 (bottom 0, 10 m, 10 m², level found at the start), P2 at 5 m
  // (or 2 m deep), P1 at the bottom → P1 50 m → 20 L/s out at J4. The flows hold, so every step is the same steady state:
  // the step at 0 s put P2 at the bottom, 0.49 bar above its pressure at 5 m (1.833 against 1.343 bar(a))
  const mk = (pk, connBy) => {
    const m = base();
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(12, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(3, 'm'), surfP: q(0, 'kPa(g)'), connBy, pipeK: pk,
      tank: tank(0, 10, 10, { known: { level: false, pressure: true } }) });
    junction(m, 'flow', 4, { elevation: q(0, 'm'), Q: q(20, 'L/s'), dir: 'out' });
    pipe(m, 2, 3, 1, 50, 0.1, 0.02);
    pipe(m, 1, 1, 4, 50, 0.1, 0.02);
    control(m, 120, 60);
    return m;
  };
  for (const [what, pk, connBy] of [['at 5 m', { 2: { elev: q(5, 'm') } }, 'elevation'], ['2 m deep', { 2: { depth: q(2, 'm') } }, 'depth']]) {
    const r = simulate(mk(pk, connBy));
    const Pout = series(r, 'pipes', 2, 'Pout'), s0 = r.snapshot(0);
    check(`P2 ${what}: the same pressure at the tank in every step, the snapshot of 0 s too`, Pout.every((x) => near(x, Pout[2], 1e-6)) && near(s0.pipes[2].Pout, Pout[2], 1e-6)
      && near(s0.pipes[2].zout, connBy === 'depth' ? r.series.tanks[1].zs[0] - 2 : 5, 1e-9), Pout.map((x) => (x / 1e5).toFixed(4)).join(' ') + ' bar(a)');
  }
}


console.log('\nReview of f1e1e59');
{
  // item 34: J1 (0 m) → pump J2 (40 m shutoff, its own check valve) → J3 at 50 or 46 m; a table of 120 % speed started by
  // the head of J2 above 45 m: the head the condition reads is the shutoff of the pump, 40 m, so it never starts (the
  // difference of its ports, 50 m, started it before); 39 m does start it; a stopped pump (free passage) reads none
  const line = (z3, thr, state = 'on') => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'pump', 2, { elevation: q(0, 'm'), mode: 'curve', curve: { x: [0, 108, 180], y: [40, 25.6, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' }, state, noReverse: true, speed: 100, nPumps: 1 });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(z3, 'm'), surfP: q(0, 'kPa(g)') });
    pipe(m, 1, 1, 2, 50, 0.1, 0.02);
    pipe(m, 2, 2, 3, 50, 0.1, 0.02);
    m.junctions[1].time = timeData('speed', 'single', [{ q: 'pumpHead', obj: 'j:2', op: '>', value: q(thr, 'm') }], [table([0, 1], [state === 'on' ? 120 : 0, 120], 's', '%')], { interp: 'step' });
    control(m, 4, 1);
    return m;
  };
  const started = (r) => r.events.some((e) => e.obj === 'j:2' && /start|table/i.test(e.key));
  const vol = (r) => [...r.series.pipes[1].Q].reduce((a, x) => a + Math.abs(x), 0);
  const a = simulate(line(50, 45)), b = simulate(line(46, 45)), c = simulate(line(50, 39)), d = simulate(line(50, 45, 'offOpen'));
  check('f1e1e59-34 the head of a pump held by its own check valve is its shutoff, and a stopped pump has none: a table on a head above 45 m does not start',
    !started(a) && !started(b) && !started(d) && vol(a) === 0 && vol(b) === 0 && started(c) && vol(c) > 0,
    `${a.events.map((e) => e.key).join(',')} | ${c.events.map((e) => e.key).join(',')}`);
}
{
  // item 25: a tank of 1 m² (20 m) at 9 m that a flow J2 empties at 1 m³/s through 10 m of 1 m (f 0.02), forward, exact
  // time of events; its level below 7 m starts a table of 0 m³/s: it fires once at 2 s and 7 m³ remain, steps of 1, 2,
  // 2.5 and 5 s (a step of 2 s fired at 4 s and left 3 m³ before); filling from 1 m with above 3 m too
  const tankLine = (z0, dir, op, thr, step) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(z0, 'm'), surfP: q(0, 'kPa(g)'), tank: { model: 'open', bottom: q(0, 'm'), height: q(20, 'm'), shape: 'constant', area: q(1, 'm²') } });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(1, 'm³/s'), dir });
    pipe(m, 1, 2, 1, 10, 1, 0.02);
    m.junctions[1].time = timeData('Q', 'single', [{ q: 'tankLevel', obj: 'j:1', op, value: q(thr, 'm') }], [table([0, 10], [0, 0], 's', 'm³/s')], { interp: 'step' });
    control(m, 10, step, 's', { method: 'forward', exactEvents: true });
    return simulate(m);
  };
  const rows = []; let good = true;
  for (const [z0, dir, op, thr, end] of [[9, 'out', '<', 7, 7], [1, 'in', '>', 3, 3]]) for (const step of [1, 2, 2.5, 5]) {
    const r = tankLine(z0, dir, op, thr, step), fired = r.events.filter((e) => e.key === 'core.time.log.table.started');
    const Vf = r.totals.tanks[1].Vf;
    good = good && fired.length === 1 && Math.abs(fired[0].t - 2) < 1e-9 && Math.abs(Vf - end) < 1e-9;
    rows.push(`${dir} ${step} s: at ${fired.map((e) => e.t).join(',')} s, ${Vf.toFixed(6)} m³`);
  }
  check('f1e1e59-25 a strict level condition reached exactly at a step of the clock fires there, for every step', good, rows.join('; '));
}
{
  // item 26: a repeated table of steps of J2 into the tank of item 25 (at 1 m), times 0, 0, 0.05 and 0.35 s with
  // 0, 1, 0, 0 m³/s, to 3.5 s in steps of 0.05 s: 0.45 m³ in, the same in ms (0.2 m³ before) and in minutes (nine
  // pulses of 0.05 m³ from 0.35 s: the first turn repeats its step at the first instant too, T-04; 0.4 m³ before the
  // review of ba4ac5e)
  const run = (k, unit) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(0, 'kPa(g)'), tank: { model: 'open', bottom: q(0, 'm'), height: q(20, 'm'), shape: 'constant', area: q(1, 'm²') } });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(0, 'm³/s'), dir: 'in' });
    pipe(m, 1, 2, 1, 10, 1, 0.02);
    m.junctions[1].time = timeData('Q', 'time', [], [table([0, 0, 0.05, 0.35].map((x) => x * k), [0, 1, 0, 0], unit, 'm³/s')], { interp: 'step', repeat: true });
    control(m, 3.5, 0.05, 's', { method: 'forward' });
    return simulate(m);
  };
  const s = run(1, 's'), ms = run(1000, 'ms'), mn = run(1 / 60, 'min');
  const same = (a, b) => a.series.pipes[1].Q.every((x, i) => Math.abs(x - b.series.pipes[1].Q[i]) < 1e-12);
  check('f1e1e59-26 a repeated table in ms or in minutes gives the series and the volume it gives in s',
    Math.abs(s.totals.flows[2].V - 0.45) < 1e-8 && same(s, ms) && same(s, mn) && Math.abs(ms.totals.flows[2].V - 0.45) < 1e-8,
    `${s.totals.flows[2].V} s, ${ms.totals.flows[2].V} ms, ${mn.totals.flows[2].V} min`);
}
{
  // item 27: a closed tank of 10 m (1 m²) at 9 m, gas at 100 kPa(a), n 1, inlet valve 50 and relief 200 kPa(a); J2 fills
  // it at 1 m³/s for 1 s and J3 then draws 1 m³/s: at 2 s the gas is at 50 kPa(a) for every step (the steps of 1 and 0.5
  // s found the 100 kPa(a) of the gas the relief had let out before)
  const run = (step) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(9, 'm'), surfP: q(100, 'kPa(a)'), tank: tank(0, 10, 1, { model: 'closed', gas: { n: 1, pMax: q(200, 'kPa(a)'), pMin: q(50, 'kPa(a)') } }) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(1, 'm³/s'), dir: 'in' });
    junction(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(0, 'm³/s'), dir: 'out' });
    pipe(m, 1, 2, 1, 10, 1, 0.02); pipe(m, 2, 1, 3, 10, 1, 0.02);
    m.junctions[1].time = timeData('Q', 'time', [], [table([0, 1, 3], [1, 0, 0], 's', 'm³/s')], { interp: 'step' });
    m.junctions[2].time = timeData('Q', 'time', [], [table([0, 1, 3], [0, 1, 1], 's', 'm³/s')], { interp: 'step' });
    control(m, 3, step, 's', { method: 'forward' });
    return simulate(m);
  };
  const rows = []; let good = true;
  for (const step of [1, 0.5, 0.25, 0.125]) {
    const r = run(step), i = [...r.times].findIndex((t) => Math.abs(t - 2) < 1e-9);
    const Pg = r.series.tanks[1].Pg[i];
    good = good && Math.abs(Pg - 50e3) < 10;
    rows.push(`${step} s: ${(Pg / 1e3).toFixed(3)} kPa(a)`);
  }
  check('f1e1e59-27 a closed tank emptied again after its relief takes its inlet pressure: the gas let out is not found again', good, rows.join('; '));
}

console.log('\nReview of ba4ac5e');
// J1 → P1 (10 m, 100 mm, f 0.02) → J2 → P2 (the same) → J3, J1 and J3 at given stagnation pressures
function line3(P1, P3, j2, gas) {
  const m = base();
  if (gas) Object.assign(m.system, { regime: 'compressible', gasMode: gas, fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
  junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(P1, 'kPa(a)'), ptype: 'stagnation' });
  junction(m, j2.type, 2, Object.assign({ elevation: q(0, 'm') }, j2));
  junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(P3, 'kPa(a)'), ptype: 'stagnation' });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 3, 10, 0.1, 0.02);
  control(m, 3, 1, 's', { method: 'forward' });
  return m;
}
const started = (r, id) => r.events.filter((e) => e.key === 'core.time.log.table.started' && e.obj === 'j:' + id);
const valve50 = (open = 50) => ({ type: 'valve', lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open });
{
  // item 9: a stagnation pressure of 218 kPa(a) at J1 against a limit of 218 kPa(a), 2.18 bar(a) or 0.218 MPa(a): the
  // inclusive comparisons hold in the three units and the strict ones in none (2.18 bar(a) is 218000.00000000003 Pa)
  const rows = []; let good = true;
  for (const [v, u] of [[218, 'kPa(a)'], [2.18, 'bar(a)'], [0.218, 'MPa(a)'], [217999, 'Pa(a)'], [218001, 'Pa(a)']]) for (const op of ['>=', '>', '<', '<=']) {
    const m = line3(218, 200, valve50());
    m.junctions[1].time = timeData('open', 'single', [{ q: 'pStag', obj: 'p:1', end: 'in', op, value: q(v, u) }], [table([0, 1, 3], [100, 60, 60], 's', '%')], { basis: 'relative', interp: 'step' });
    const r = simulate(m), fired = started(r, 2).length > 0;
    const x = u === 'Pa(a)' ? v : 218000, want = op === '>=' ? x <= 218000 : op === '>' ? x < 218000 : op === '<' ? x > 218000 : x >= 218000;
    good = good && fired === want;
    if (fired !== want) rows.push(`${op} ${v} ${u}: ${fired}`);
  }
  check('ba4ac5e-9 a limit equal to the pressure but for the rounding of its unit is that pressure: only >= and <= fire, in kPa, bar and MPa; 1 Pa either side still counts', good, rows.join('; '));
}
{
  // item 11: a pump at a fixed flow of 0 (stopped, T-14) between 200 and 400 kPa(a): its rotor gives no head, and a table
  // started by its head of 15 m or more does not start (the 20.4 m the line holds across it started it)
  const pump0 = { type: 'pump', mode: 'fixedFlow', fixedFlow: q(0, 'L/s'), state: 'on', speed: 100, nPumps: 1 };
  const m = line3(200, 400, pump0);
  m.junctions[1].time = timeData('Q', 'single', [{ q: 'pumpHead', obj: 'j:2', op: '>=', value: q(15, 'm') }], [table([0, 1], [0, 10], 's', 'L/s')], { interp: 'step' });
  const r = simulate(m);
  const vol = [...r.series.pipes[1].Q].reduce((a, x) => a + Math.abs(x), 0);
  const c = line3(200, 400, pump0);
  c.junctions[1].time = timeData('Q', 'time', [], [table([0, 1], [0, 10], 's', 'L/s')], { interp: 'step' });
  const rc = simulate(c);
  check('ba4ac5e-11 a pump at a fixed flow of zero reads no head: no start, no flow; by the clock it still delivers its table',
    started(r, 2).length === 0 && vol === 0 && Math.abs(at(rc, 'pipes', 1, 'Q', 1) - 0.01) < 1e-9, `${started(r, 2).length} starts, ${vol}`);
}
{
  // item 13: a PDCV set to 0 Pa (open K 0, linear Cv 1000) between 300 and 200 kPa(a) passes 55.536 L/s without a drop:
  // it reads 100 % open, and a table of J1 started by its opening below 1 % does not start (it read 0 % and fired)
  const run = (dp) => {
    const m = line3(300, 200, { type: 'control', ctype: 'PDCV', setDP: q(dp, 'Pa'), alwaysControl: false, kOpen: 0, char: 'linear', CvMax: 1000, R: 50, special: 'none' });
    m.junctions[0].time = timeData('P', 'single', [{ q: 'opening', obj: 'j:2', op: '<', value: q(1, '%') }], [table([0, 1, 3], [300, 210, 210], 's', 'kPa(a)')], { interp: 'step' });
    return simulate(m);
  };
  const rows = []; let good = true;
  for (const dp of [0.1, 0, 10e3]) {
    const r = run(dp), o = at(r, 'valves', 2, 'open', 0);
    good = good && started(r, 1).length === 0 && Math.abs(at(r, 'pipes', 1, 'Q', 1) - at(r, 'pipes', 1, 'Q', 0)) < 1e-12;
    rows.push(`${dp} Pa: ${o} %, ${(at(r, 'pipes', 1, 'Q', 1) * 1e3).toFixed(6)} L/s`);
  }
  check('ba4ac5e-13 a PDCV without a drop reads fully open, and a condition on a small opening does not fire', good, rows.join('; '));
}
{
  // item 14: a PDCV held fully open by its special condition, then a table of its drop of 0, 50 and 80 kPa: from 1 s it
  // controls, as without the special condition (39.270 and 24.836 L/s), liquid and adiabatic gas
  const rows = []; let good = true;
  for (const gas of [null, 'adiabatic']) {
    const run = (special) => {
      const m = line3(300, 200, { type: 'control', ctype: 'PDCV', setDP: q(0, 'kPa'), alwaysControl: false, kOpen: 0, char: 'none', special }, gas);
      m.junctions[1].time = timeData('set', 'time', [], [table([0, 1, 3], [0, 50, 80], 's', 'kPa')], { interp: 'step' });
      return simulate(m);
    };
    const a = run('open'), b = run('none');
    const m = (r, t) => at(r, 'pipes', 1, 'm', t);
    good = good && [1, 2, 3].every((t) => Math.abs(m(a, t) / m(b, t) - 1) < 1e-6) && m(b, 1) < m(b, 0) * 0.9;
    rows.push(`${gas || 'liquid'}: ${[0, 1, 3].map((t) => m(a, t).toFixed(6)).join(', ')} vs ${[0, 1, 3].map((t) => m(b, t).toFixed(6)).join(', ')}`);
  }
  check('ba4ac5e-14 a PDCV out of its special condition controls the drop of its table', good, rows.join('; '));
}
{
  // item 15: a gas valve shut by its opening (linear, Cv 100) reads Cv 0, so a condition on its Cv fires as one on its
  // opening does; the same for a liquid exit valve at rest
  const rows = []; let good = true;
  for (const gas of ['adiabatic', 'isothermal', null]) {
    const run = (cond) => {
      const m = line3(300, 200, valve50(0), gas);
      m.junctions[1].time = timeData('open', 'single', [cond], [table([0, 1, 3], [0, 50, 50], 's', '%')], { interp: 'step' });
      return simulate(m);
    };
    const a = run({ q: 'cv', obj: 'j:2', op: '<=', value: q(0.1, '') }), b = run({ q: 'opening', obj: 'j:2', op: '<=', value: q(0.1, '%') });
    const ma = at(a, 'pipes', 1, 'm', 1), mb = at(b, 'pipes', 1, 'm', 1);
    good = good && at(a, 'valves', 2, 'Cv', 0) === 0 && started(a, 2).length === 1 && Math.abs(ma / mb - 1) < 1e-9 && ma > 0;
    rows.push(`${gas || 'liquid'}: Cv ${at(a, 'valves', 2, 'Cv', 0)}, ${ma.toFixed(6)} vs ${mb.toFixed(6)} kg/s`);
  }
  for (const P1 of [300, 80]) {
    const run = (cond) => {
      const m = base();
      junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(P1, 'kPa(a)'), ptype: 'stagnation' });
      junction(m, 'exitvalve', 2, { elevation: q(0, 'm'), Pout: q(100, 'kPa(a)'), lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 0 });
      pipe(m, 1, 1, 2, 10, 0.1, 0.02);
      control(m, 3, 1, 's', { method: 'forward' });
      m.junctions[1].time = timeData('open', 'single', [cond], [table([0, 1, 3], [0, 50, 50], 's', '%')], { interp: 'step' });
      return simulate(m);
    };
    const a = run({ q: 'cv', obj: 'j:2', op: '<=', value: q(0.1, '') }), b = run({ q: 'opening', obj: 'j:2', op: '<=', value: q(0.1, '%') });
    const ma = at(a, 'pipes', 1, 'm', 1), mb = at(b, 'pipes', 1, 'm', 1);
    good = good && started(a, 2).length === 1 && Math.abs(ma - mb) < 1e-9 && ma !== 0;
    rows.push(`exit valve ${P1} kPa(a): ${(ma).toFixed(6)} vs ${mb.toFixed(6)} kg/s`);
  }
  check('ba4ac5e-15 a valve at rest reads the Cv of its opening in the compressible mode, and an exit valve both ways', good, rows.join('; '));
}
{
  // item 4: the tank of f1e1e59-25 (1 m² at 9 m, 1 m³/s out, cut below 7 m, exact time of events, steps of 2 s) beside a
  // line of its own J3 (300 kPa(a)) → J4 drawing 0.1 m³/s, cut by a clock event at 2 s: J4 takes its table at 4 s, the
  // next step, with < as with <= and for thresholds of 5, 6 and 7 m (with < it took it at 2 s, 0.2 m³ instead of 0.4)
  const run = (op, thr) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(9, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 20, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(1, 'm³/s'), dir: 'out' });
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'stagnation' });
    junction(m, 'flow', 4, { elevation: q(0, 'm'), Q: q(0.1, 'm³/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 10, 1, 0.02); pipe(m, 2, 3, 4, 10, 1, 0.02);
    m.junctions[1].time = timeData('Q', 'single', [{ q: 'tankLevel', obj: 'j:1', op, value: q(thr, 'm') }], [table([0, 10], [0, 0], 's', 'm³/s')], { interp: 'step' });
    m.junctions[3].time = timeData('Q', 'single', [{ q: 'time', op: '>=', value: q(2, 's') }], [table([0, 10], [0, 0], 's', 'm³/s')], { interp: 'step' });
    control(m, 10, 2, 's', { method: 'forward', exactEvents: true });
    return simulate(m);
  };
  const rows = []; let good = true;
  for (const thr of [5, 6, 7]) for (const op of ['<', '<=']) {
    const r = run(op, thr), V = r.totals.flows[4] ? Math.abs(r.totals.flows[4].V) : NaN;
    const i2 = [...r.times].indexOf(2), Q4 = at(r, 'pipes', 2, 'Q', 4);
    good = good && Math.abs(V - 0.4) < 1e-9 && Q4 === 0 && at(r, 'pipes', 2, 'Q', 2) > 0 && i2 >= 0 && r.exact[i2] !== 1 && Math.abs(r.totals.tanks[1].Vf - thr) < 1e-9;
    rows.push(`${op} ${thr} m: J4 ${V} m³, tank ${r.totals.tanks[1].Vf.toFixed(6)} m³`);
  }
  check('ba4ac5e-4 the exact time of a level event leaves a clock event elsewhere at the next step', good, rows.join('; '));
}
{
  // item 3: a closed tank (1 m², 10 m, 5 m, gas 250 kPa(a), n 1, inlet 100, relief 300 kPa(a)) drained at 1 L/s, its
  // relief from a linear table 300 → 210 kPa(a) in 1 s, extrapolated: at 3 s the relief would be 30 kPa(a), below the
  // inlet: the run stops there, and every step before has the bottom pressure of its gas and its column
  const m = base();
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(5, 'm'), surfP: q(250, 'kPa(a)'), tank: tank(0, 10, 1, { model: 'closed', gas: { n: 1, pMax: q(300, 'kPa(a)'), pMin: q(100, 'kPa(a)') } }) });
  junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(1, 'L/s'), dir: 'out' });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02);
  m.junctions[0].time = timeData('pMax', 'time', [], [table([0, 1], [300, 210], 's', 'kPa(a)')]);
  control(m, 5, 1, 's', { method: 'forward', dataEnd: 'extrapolate' });
  const r = TM.run(M.effective(m, 'base'));
  const n = r.times.length, Pb = (i) => r.series.tanks[1].Pg[i] + 1000 * 9.80665 * r.series.tanks[1].h[i];
  const okCol = [...r.times].every((t, i) => Math.abs(r.series.pipes[1].P0in[i] - Pb(i)) < 1 + 1000 * (r.series.pipes[1].V[i] ** 2));
  check('ba4ac5e-3 a relief pressure extrapolated below the inlet pressure stops the run at 3 s; before it the bottom pressure is that of the gas and its column',
    r.stopped && Math.abs(r.stopped.t - 3) < 1e-9 && /J1/.test(r.stopped.errors.join()) && n === 3 && okCol, `${r.stopped && r.stopped.t} ${r.stopped && r.stopped.errors.join()} ${n}`);
}
{
  // item 8: an adiabatic gas source J1 from 300 to 180 kPa(a) in 1 s, extrapolated, to a valve and J3 at 200 kPa(a): at
  // 2.5 s it would reach zero; the run stops at the first step at or below it (3 s with steps of 1 s, 2.5 s with 0.5 s)
  const rows = []; let good = true;
  for (const [dt, tStop] of [[1, 3], [0.5, 2.5]]) {
    const m = line3(300, 200, valve50(), 'adiabatic');
    m.junctions[0].time = timeData('P', 'time', [], [table([0, 1], [300, 180], 's', 'kPa(a)')]);
    control(m, 3, dt, 's', { method: 'forward', dataEnd: 'extrapolate' });
    const r = TM.run(M.effective(m, 'base'));
    good = good && r.stopped && Math.abs(r.stopped.t - tStop) < 1e-9 && /J1/.test(r.stopped.errors.join());
    rows.push(`${dt} s: ${r.stopped && r.stopped.t} ${r.stopped && r.stopped.errors.join()}`);
  }
  // a gauge pressure below zero with an absolute one above it still runs
  const g = line3(300, 50, valve50(), 'adiabatic');
  g.junctions[2].P = q(-50, 'kPa(g)');
  g.junctions[0].time = timeData('P', 'time', [], [table([0, 1], [300, 80], 's', 'kPa(a)')]);
  const rg = TM.run(M.effective(g, 'base'));
  check('ba4ac5e-8 a gas pressure of a table at or below absolute zero stops the run, at its first step', good && rg.ok && !rg.stopped, rows.join('; ') + (rg.stopped ? ' | ' + rg.stopped.errors.join() : ''));
}
{
  // item 5: an adiabatic vessel of 1 m³ at 500 kPa(a) and 300 K (5.806088 kg of air) drained through 100 m of 300 mm by
  // a constant mass flow, implicit method, one step of 10 s: the discrete balance of T-34 gives T1 = T0·M0/(M0 + 0.4·D)
  // and P1 = P0·(1 − D/M0)·T1/T0; at 0.42 kg/s it stopped as if empty
  const run = (mdot) => {
    const m = base();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)'), vessel: { model: 'finite', volume: q(1, 'm³') } });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(mdot, 'kg/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 100, 0.3, 0.02);
    control(m, 10, 10, 's', { method: 'implicit' });
    return TM.run(M.effective(m, 'base'));
  };
  const rows = []; let good = true;
  for (const [mdot, P1, T1] of [[0.40, 121.933, 235.188], [0.42, 107.272, 232.675], [0.45, 85.858, 229.004]]) {
    const r = run(mdot), P = r.series.tanks[1].Pv ? at(r, 'tanks', 1, 'Pv', 10) / 1e3 : NaN, T = at(r, 'tanks', 1, 'Tv', 10);
    good = good && !r.stopped && Math.abs(P - P1) < 0.01 && Math.abs(T - T1) < 0.01;
    rows.push(`${mdot} kg/s: ${P.toFixed(3)} kPa(a), ${T.toFixed(3)} K`);
  }
  const r6 = run(0.6);
  good = good && r6.stopped && /empty/.test(r6.stopped.errors.join());
  check('ba4ac5e-5 the implicit method finds the balance of a vessel whose trial temperature has no state, and stops only when the gas runs out', good, rows.join('; ') + ' | 0.6: ' + (r6.stopped && r6.stopped.errors.join()));
}
{
  // item 12: J1 (200 kPa(a)) → a machine J2 at a fixed flow → valve J4 (linear, Cv 100) → J3 (400 kPa(a)); J4 at 100, 0
  // and 100 % from 0, 1 and 3 s: the machine delivers the first second and its demand is without supply for two, 20 L
  // of 10 L/s (a liquid) and 0.2 kg of 0.1 kg/s (a gas); open throughout, none
  const run = (gas, shut) => {
    const m = line3(200, 400, gas ? { type: 'pump', mode: 'fixedFlow', fixedFlow: q(0.1, 'kg/s'), state: 'on', speed: 100, nPumps: 1 } : { type: 'pump', mode: 'fixedFlow', fixedFlow: q(10, 'L/s'), state: 'on', speed: 100, nPumps: 1 }, gas ? 'adiabatic' : null);
    m.pipes[1].down = 4;
    junction(m, 'valve', 4, Object.assign({ elevation: q(0, 'm') }, valve50(100)));
    pipe(m, 3, 4, 3, 10, 0.1, 0.02);
    if (shut) m.junctions[3].time = timeData('open', 'time', [], [table([0, 1, 3], [100, 0, 100], 's', '%')], { basis: 'relative', interp: 'step' });
    return simulate(m);
  };
  const rows = []; let good = true;
  for (const gas of [false, true]) for (const shut of [true, false]) {
    const o = run(gas, shut).totals.pumps[2], u = gas ? o.unmetM : o.unmet, want = shut ? (gas ? 0.2 : 0.02) : 0, got = gas ? o.M : o.V;
    good = good && Math.abs(u - want) < 1e-9 && Math.abs(got - (shut ? 1 : 3) * (gas ? 0.1 : 0.01)) < 1e-9;
    rows.push(`${gas ? 'gas' : 'liquid'}${shut ? ' shut' : ''}: delivered ${got}, without supply ${u}`);
  }
  check('ba4ac5e-12 the demand a machine at a fixed flow could not deliver counts as without supply', good, rows.join('; '));
}
{
  // item 17: J1 (300 kPa(a)) → 10 m → exit valve J2 (linear, Cv 100, 50 %) to 100 kPa(a); a table of J2 started by the
  // stagnation pressure of its outlet below 150 kPa(a) fires at 0 s, and the outlet of its series and of its extremes is
  // that same 100 kPa(a), 195.432 kPa below its inlet (both sides read the node, 295.432 kPa(a), before)
  const run = (end) => {
    const m = base();
    junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'stagnation' });
    junction(m, 'exitvalve', 2, { elevation: q(0, 'm'), Pout: q(100, 'kPa(a)'), lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 50 });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02);
    control(m, 3, 1, 's', { method: 'forward' });
    m.junctions[1].time = timeData('open', 'single', [{ q: 'pStag', obj: 'j:2', end, op: '<', value: q(150, 'kPa(a)') }], [table([0, 1, 3], [100, 60, 60], 's', '%')], { basis: 'relative', interp: 'step' });
    return simulate(m);
  };
  const r = run('out'), ri = run('in'), J = r.series.junctions[2], X = r.extremes.junctions && r.extremes.junctions[2];
  check('ba4ac5e-17 the outlet of an exit valve in the series is the outside pressure its condition reads',
    started(r, 2).length === 1 && started(ri, 2).length === 0 && J.P0out[0] === 100e3 && Math.abs((J.P0in[0] - J.P0out[0]) / 1e3 - 195.432) < 1e-3 && Math.abs(at(r, 'pipes', 1, 'Q', 1) * 1e3 - 10.146163) < 1e-6,
    `${J.P0in[0]} ${J.P0out[0]} ${JSON.stringify(X)}`);
}

console.log('\nReview of ba4ac5e (continuation), block B: events and tables');
{
  const lev = (op, v, id = 1) => ({ q: 'tankLevel', obj: 'j:' + id, op, value: q(v, 'm') });
  const zeroQ = (unit = 'L/s', tf = 10) => table([0, tf], [0, 0], 's', unit);
  // item 32: on below 1 m and off above it, with and without a band between them
  const onOff = (hi) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(1.002, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 2, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(2, 'L/s'), dir: 'out',
      time: timeData('Q', 'dualCyclic', [lev('<', 1), lev('>', hi)], [zeroQ(), table([0, 10], [2, 2], 's', 'L/s')], { interp: 'step' }) });
    junction(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(1, 'L/s'), dir: 'in' });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 3, 1, 10, 0.1, 0.02);
    control(m, 10, 2, 's', { method: 'forward', exactEvents: true });
    const job = TM.start(M.effective(m, 'base'));
    let n = 0;
    while (!job.done && n++ < 100) job.step(0);
    return { done: job.done, n, r: job.result() };
  };
  const band = onOff(1.001), none = onOff(1);
  check('ba4ac5e-32 equal levels of on and off stop at 2 s naming J2, the run with a band ends at 10 s',
    band.done && !band.r.stopped && none.done && none.n < 100 && none.r.stopped && none.r.stopped.t === 2 && /J2/.test(none.r.stopped.errors.join()) && /At 2(\.0+)? s/.test(none.r.stopped.errors.join()),
    `${band.n} ${none.n} ${none.r && none.r.stopped && none.r.stopped.errors.join()}`);

  // item 33: a level that crosses its limit at the start itself; another network's table by the clock still starts at
  // step 1
  const startCut = (lim) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 2, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(2, 'L/s'), dir: 'out', time: timeData('Q', 'single', [lev('<', lim)], [zeroQ()], { interp: 'step' }) });
    junction(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(1, 'L/s'), dir: 'in' });
    junction(m, 'pressure', 4, { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'stagnation' });
    junction(m, 'flow', 5, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out', time: timeData('Q', 'time', [], [zeroQ()], { interp: 'step' }) });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 3, 1, 10, 0.1, 0.02); pipe(m, 3, 4, 5, 10, 0.1, 0.02);
    control(m, 10, 2, 's', { method: 'forward', exactEvents: true });
    return simulate(m);
  };
  const c998 = startCut(0.998), c1 = startCut(1);
  const p3 = (r) => [at(r, 'pipes', 3, 'm', 0), at(r, 'pipes', 3, 'm', 2)].map((x) => +x.toFixed(6)).join();
  check('ba4ac5e-33 a crossing at the start leaves the first sample of another network (10 kg/s, then 0 at 2 s, 20 L)',
    p3(c998) === '10,0' && p3(c1) === '10,0' && Math.abs(c1.totals.flows[5].V - 0.02) < 1e-9 && Math.abs(c998.totals.flows[5].V - 0.02) < 1e-9 && at(c1, 'pipes', 1, 'm', 0) === 0,
    `${p3(c998)} ${p3(c1)} ${c1.totals.flows[5].V} ${at(c1, 'pipes', 1, 'm', 0)}`);

  // item 36: two reservoirs at 218 kPa(a), one given as 2.18 bar(a): their difference is no difference
  const pair = (P1, P3, op) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: P1 });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(5, 'L/s'), dir: 'out',
      time: timeData('Q', 'single', [{ q: 'surfP', obj: 'j:1', obj2: 'j:3', op, value: q(0, 'kPa') }], [table([0, 4], [0, 0], 's', 'L/s')], { interp: 'step' }) });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: P3 });
    junction(m, 'flow', 4, { elevation: q(0, 'm'), Q: q(5, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 3, 4, 10, 0.1, 0.02);
    control(m, 4, 1, 's', { method: 'forward' });
    return simulate(m).totals.flows[2].V * 1000;
  };
  const bar = q(2.18, 'bar(a)'), kPa = q(218, 'kPa(a)');
  const vs36 = [pair(bar, kPa, '>'), pair(kPa, bar, '>'), pair(bar, kPa, '<'), pair(kPa, bar, '<'), pair(q(218001, 'Pa(a)'), bar, '>')].map((x) => +x.toFixed(6));
  check('ba4ac5e-36 a difference of 2.18 bar(a) and 218 kPa(a) is none, in both orders and with > and < (20 L); 1 Pa more fires (5 L)', vs36.join() === '20,20,20,20,5', vs36.join());

  // item 38: a sequence of a clock event and a flow event on another network than the tank of a level cut
  const sequence = (lim, op2) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(9, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 20, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(1, 'm³/s'), dir: 'out', time: timeData('Q', 'single', [lev('<=', lim)], [zeroQ('m³/s')], { interp: 'step' }) });
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'stagnation' });
    junction(m, 'flow', 4, { elevation: q(0, 'm'), Q: q(0.1, 'm³/s'), dir: 'out', time: timeData('Q', 'dualSequential',
      [{ q: 'time', op: '>=', value: q(2, 's') }, { q: 'flowVol', obj: 'p:2', op: op2, value: q(0.05, 'm³/s') }],
      [zeroQ('m³/s'), table([0, 10], [0.2, 0.2], 's', 'm³/s')], { interp: 'step' }) });
    pipe(m, 1, 1, 2, 10, 1, 0.02); pipe(m, 2, 3, 4, 10, 1, 0.02);
    control(m, 10, 2, 's', { method: 'forward', exactEvents: true });
    const r = simulate(m);
    return { V: +r.totals.flows[4].V.toFixed(9), n: started(r, 4).length };
  };
  const s38 = [5, 5.5, 6, 6.5, 7].map((l) => sequence(l, '>')), p38 = [5, 6, 7].map((l) => sequence(l, '<'));
  check('ba4ac5e-38 the second event of a sequence waits for the table of the first: one start and 0.4 m³ whatever the level cut of the other network; 1.2 m³ when it holds',
    s38.every((x) => x.V === 0.4 && x.n === 1) && p38.every((x) => x.V === 1.2 && x.n === 2), JSON.stringify(s38) + ' ' + JSON.stringify(p38));

  // items 41 and 63: the crossing of a level compares as the events do
  const fill = (step, op, lim, v0 = 0.7) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(v0, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 20, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'in', time: timeData('Q', 'single', [lev(op, lim)], [zeroQ('L/s', 10)], { interp: 'step' }) });
    pipe(m, 1, 2, 1, 10, 0.1, 0.02);
    control(m, 30, step, 's', { method: 'forward', exactEvents: true });
    const r = simulate(m);
    return { lvl: +(r.totals.tanks[1].Vf).toFixed(9), at10: at(r, 'pipes', 1, 'm', 10), n: started(r, 2).length };
  };
  const f41 = [1, 2, 5, 10].map((s) => fill(s, '>=', 0.8));
  check('ba4ac5e-41 a level reaching 0.80 m at a step of the clock cuts there: 0.80 m³ and no flow at 10 s with steps of 1, 2, 5 and 10 s',
    f41.every((x) => x.lvl === 0.8 && x.at10 === 0 && x.n === 1), JSON.stringify(f41));
  const strict = (exact, injectTo) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0.1, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 1, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(20, 'L/s'), dir: 'in', time: timeData('Q', 'time', [], [table([0, injectTo, 30], [20, 0, 0], 's', 'L/s')], { interp: 'step' }) });
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'stagnation' });
    junction(m, 'flow', 4, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out', time: timeData('Q', 'single', [lev('>', 0.3)], [zeroQ('L/s', 30)], { interp: 'step' }) });
    pipe(m, 1, 2, 1, 10, 0.1, 0.02); pipe(m, 2, 3, 4, 10, 0.1, 0.02);
    control(m, 30, 10, 's', { method: 'forward', exactEvents: exact });
    return +(simulate(m).totals.flows[4].V * 1000).toFixed(6);
  };
  const v63 = [strict(false, 10), strict(true, 10), strict(true, 20)];
  check('ba4ac5e-63 a level that reaches 0.30 m without passing it does not fire "> 0.30 m": 300 L with and without exact events; passing it at 10 s fires there (100 L)',
    v63.join() === '300,300,100', v63.join());

  // item 64: "not below 0.32 m" fires at the crossing as "at least 0.32 m" does, filling and emptying
  const named = (ev, fillIt) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(fillIt ? 0.25 : 0.4, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 1, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: fillIt ? 'in' : 'out', time: timeData('Q', 'combined', [], [zeroQ('L/s', 30)], { interp: 'step', combined: ev }) });
    pipe(m, 1, 2, 1, 10, 0.1, 0.02);
    m.events = fillIt
      ? [{ name: 'Low', cond: lev('<', 0.32) }, { name: 'Stop', op: 'not', of: ['Low'] }, { name: 'High', cond: lev('>=', 0.32) }]
      : [{ name: 'Low', cond: lev('>', 0.33) }, { name: 'Stop', op: 'not', of: ['Low'] }, { name: 'High', cond: lev('<=', 0.33) }];
    control(m, 30, 5, 's', { method: 'forward', exactEvents: true });
    const r = simulate(m), ev2 = started(r, 2);
    return `${ev2.length}@${ev2.map((e) => +e.t.toFixed(9)).join()}:${+(r.totals.tanks[1].Vf).toFixed(9)}`;
  };
  const n64 = [named('High', true), named('Stop', true), named('High', false), named('Stop', false)];
  check('ba4ac5e-64 a negated level condition fires at its crossing (7 s, 0.32 m and 0.33 m), as the complementary one does', n64.join(' ') === '1@7:0.32 1@7:0.32 1@7:0.33 1@7:0.33', n64.join(' '));
}

console.log('\nReview of ba4ac5e (continuation), block C: tanks and devices in time');
{
  const zeroQ = (unit = 'L/s', tf = 10) => table([0, tf], [0, 0], 's', unit);
  const tot = (r, id) => r.totals.flows[id] || {};
  // item 40: a tank with 40 L above its only connection, emptied at 10 L/s for 30 s, any step and both methods
  const drain = (step, method) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0.96, 'm'), liquidElev: q(1, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 20, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out' });
    pipe(m, 1, 2, 1, 10, 0.1, 0.02);
    control(m, 30, step, 's', { method });
    const r = simulate(m), o = r.totals.tanks[1], f = tot(r, 2);
    return `${+r.series.tanks[1].zs[r.times.length - 1].toFixed(9)}|${+(f.V * 1e3).toFixed(6)}|${+(f.unmet * 1e3).toFixed(6)}|${+(r.times[r.times.length - 1]).toFixed(9)}`;
  };
  const d40 = [];
  for (const method of ['forward', 'central']) for (const step of [1, 4, 5, 7, 10, 30]) d40.push(`${method[0]}${step}:${drain(step, method)}`);
  check('ba4ac5e-40 40 L above the connection: the surface stops at 0.96 m, 40 L delivered and 260 L not supplied, any step, forward and central',
    d40.every((x) => x.endsWith(':0.96|40|260|30')), d40.join(' '));
}
{
  const zeroQ = (unit = 'L/s', tf = 10) => table([0, tf], [0, 0], 's', unit);
  const f6 = (x) => +x.toFixed(6);
  // item 37: an FCV of 0.5 L/s, equal percentage (R 50), an event on its opening at 0 % or below; Cvmax 50 and 100
  const fcv = (CvMax, sensor) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    junction(m, 'control', 2, { elevation: q(0, 'm'), ctype: 'FCV', setQ: q(0.5, 'L/s'), kOpen: 1, char: 'equalPct', CvMax, R: 50, alwaysControl: false, special: 'none',
      time: timeData('set', 'single', [sensor ? { q: 'state', obj: 'j:2', op: '=', value: 'closed' } : { q: 'opening', obj: 'j:2', op: '<=', value: q(0, '%') }], [table([0, 4], [0.1, 0.1], 's', 'L/s')], { interp: 'step' }) });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02); pipe(m, 2, 2, 3, 100, 0.1, 0.02);
    control(m, 4, 1, 's', { method: 'forward' });
    return simulate(m);
  };
  const r50 = fcv(50), r100 = fcv(100), rs = fcv(100, true);
  const Qs = (r) => [...r.series.pipes[1].Q].map((x) => f6(x * 1e3)).join();
  const open0 = (r) => at(r, 'valves', 2, 'open', 0);
  check('ba4ac5e-37 an FCV whose Cv is below the least of its characteristic gives no opening: 0.5 L/s and no event with Cvmax 50 (4.70773 %) and 100',
    started(r50, 2).length === 0 && started(r100, 2).length === 0 && Qs(r50) === '0.5,0.5,0.5,0.5,0.5' && Qs(r100) === Qs(r50) && Qs(rs) === Qs(r50)
      && Math.abs(open0(r50) - 4.70773) < 1e-5 && Number.isNaN(open0(r100)) && r100.warnings.some((w) => /least of its characteristic/.test(w.text || w)),
    `${started(r50, 2).length} ${started(r100, 2).length} ${Qs(r50)} | ${Qs(r100)} | ${open0(r50)} ${open0(r100)}`);
}
{
  const zeroQ = (unit = 'L/s', tf = 10) => table([0, tf], [0, 0], 's', unit);
  const f6 = (x) => +x.toFixed(6);
  // item 37, the other side: an FCV closed by its failure (a set flow it cannot reach) reads 0 % and fires
  {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)') });
    junction(m, 'control', 2, { elevation: q(0, 'm'), ctype: 'FCV', setQ: q(500, 'L/s'), kOpen: 1, char: 'equalPct', CvMax: 100, R: 50, alwaysControl: false, special: 'none', failAction: 'closed',
      time: timeData('set', 'single', [{ q: 'opening', obj: 'j:2', op: '<=', value: q(0, '%') }], [table([0, 4], [0.1, 0.1], 's', 'L/s')], { interp: 'step' }) });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(700, 'kPa(a)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02); pipe(m, 2, 2, 3, 100, 0.1, 0.02);
    control(m, 4, 1, 's', { method: 'forward' });
    const r = simulate(m), Q = [...r.series.pipes[1].Q].map((x) => f6(x * 1e3)).join();
    check('ba4ac5e-37 an FCV closed by its failure still reads 0 % and fires: 0.1 L/s from 1 s', at(r, 'valves', 2, 'open', 0) === 0 && started(r, 2).length === 1 && Q === '0,0.1,0.1,0.1,0.1', `${at(r, 'valves', 2, 'open', 0)} ${started(r, 2).length} ${Q}`);
  }
  // item 45: a closed tank whose level found at the start is its top (15 m of 15 m): the run stops at 0 naming it; with
  // 15.01 m the equilibrium holds
  const full = (H, relief) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(30, 'm'), liquidElev: q(30, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'branch', 2, { elevation: q(0, 'm'), source: q(0, 'm³/s') });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'reservoir', 4, { elevation: q(0, 'm'), liquidElev: q(3, 'm'), surfP: q(101.325, 'kPa(a)'),
      tank: tank(0, H, 1, { model: 'closed', gas: { n: 1, pMax: relief ? q(150, 'kPa(a)') : q(null, 'kPa(a)'), pMin: q(null, 'kPa(a)') }, known: { level: false, pressure: true } }) });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02); pipe(m, 2, 2, 3, 100, 0.1, 0.02); pipe(m, 3, 2, 4, 10, 0.1, 0.02);
    control(m, 600, 60);
    const eff = M.effective(m, 'base');
    if (!M.validate(eff).ok) return 'invalid';
    const r = TM.run(eff);
    return r.stopped ? `stop@${r.stopped.t}:${r.stopped.errors.join()}:${r.times.length}` : `ok:${f6(r.series.tanks[4].Pg ? Math.max(...r.series.tanks[4].Pg) / 1e3 : NaN)}:${f6(Math.max(...[...r.series.pipes[3].Q].map(Math.abs)) * 1e3)}`;
  };
  const f45 = [full(15, true), full(15, false), full(15.01, true)];
  check('ba4ac5e-45 a closed tank full at the level found stops at 0 naming J4 and 15 m, with or without a relief; 15.01 m keeps its gas at 101.325 kPa(a)',
    /^stop@0:J4: .*15(\.0+)? m.*no room for its gas\.:0$/.test(f45[0]) && /^stop@0:J4: .*no room for its gas\.:0$/.test(f45[1]) && /^ok:101\.325/.test(f45[2]), f45.join(' | '));
}
{
  const f6 = (x) => +x.toFixed(6);
  const tot = (r, id) => r.totals.flows[id] || {};
  const unsup = (r) => r.events.filter((e) => /unsupplied|notSupplied|noSupply/i.test(e.key)).length;
  // item 53: an automatic control valve (FCV of 20 L/s failing open; PSV of 100 kPa(g)) before a withdrawal of 10 L/s
  const ctl = (more) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(30, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'control', 2, Object.assign({ elevation: q(0, 'm'), kOpen: 1, alwaysControl: false, special: 'none', char: 'none' }, more));
    junction(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 50, 0.1, 0.02); pipe(m, 2, 2, 3, 50, 0.1, 0.02);
    control(m, 10, 1, 's', { method: 'forward' });
    return m;
  };
  const cases53 = [{ ctype: 'FCV', setQ: q(20, 'L/s'), failAction: 'open' }, { ctype: 'PSV', setP: q(100, 'kPa(g)'), basis: 'static' }];
  const out53 = cases53.map((c) => {
    const m = ctl(c), st = PumpIt.solver.run(M.effective(m, 'base')), r = simulate(m), f = tot(r, 3);
    return `${c.ctype}:${st.ok ? f6(st.pipes[2].Q * 1e3) : 'error'}:${f6(f.V * 1e3)}:${f6(f.unmet * 1e3)}:${[...r.series.pipes[1].Q].every((x) => Math.abs(x - 0.01) < 1e-9)}`;
  });
  const shut = ctl({ ctype: 'FCV', setQ: q(20, 'L/s'), failAction: 'open', special: 'closed' }), rShut = simulate(shut);
  check('ba4ac5e-53 a control valve that need not throttle before a withdrawal stays open: 10 L/s steady and in time, 100 L delivered and none unmet (FCV and PSV); shut, 100 L unmet',
    out53.join(' ') === 'FCV:10:100:0:true PSV:10:100:0:true' && Math.abs(tot(rShut, 3).unmet - 0.1) < 1e-12 && tot(rShut, 3).V === 0, out53.join(' ') + ' | ' + f6(tot(rShut, 3).unmet * 1e3));

  // item 55: a check valve shuts when the withdrawal past it stops at 1 s, and opens again when it comes back at 2 s
  const pause = (closed) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(30, 'm'), surfP: q(0, 'kPa(g)'), time: timeData('level', 'time', [], [table([0, 2, 10], [30, 60, 60], 's', 'm')], { interp: 'step' }) });
    junction(m, 'check', 2, { elevation: q(0, 'm'), lossModel: 'K', K: 1, vClose: q(0.1, 'm/s'), dPopen: q(0.5, 'kPa'), closed });
    junction(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out', time: timeData('Q', 'time', [], [table([0, 2, 10], [0, 10, 10], 's', 'L/s')], { interp: 'step' }) });
    pipe(m, 1, 1, 2, 50, 0.1, 0.02); pipe(m, 2, 2, 3, 50, 0.1, 0.02);
    control(m, 10, 1, 's', { method: 'forward' });
    const r = simulate(m), f = tot(r, 3);
    return `${[...r.series.pipes[2].Q].map((x) => f6(x * 1e3)).join(',')}|${f6(f.V * 1e3)}|${f6(f.unmet * 1e3)}`;
  };
  const p55 = pause(false), c55 = pause(true);
  check('ba4ac5e-55 a check valve shut at 1 s opens again when the withdrawal comes back at 2 s: 90 L delivered, none unmet; shut by hand, 90 L unmet',
    p55 === '10,0,10,10,10,10,10,10,10,10,10|90|0' && /\|0\|90$/.test(c55), p55 + ' / ' + c55);

  // item 56: a check valve opens at its set difference itself, 100 kPa
  const reopen = (P2) => {
    const m = base();
    junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(190, 'kPa(a)'), ptype: 'stagnation', time: timeData('P', 'time', [], [table([0, 2, 10], [190, P2, P2], 's', 'kPa(a)')], { interp: 'step' }) });
    junction(m, 'check', 2, { elevation: q(0, 'm'), lossModel: 'K', K: 1, vClose: q(0, 'm/s'), dPopen: q(100, 'kPa'), closed: false });
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(200, 'kPa(a)'), ptype: 'stagnation' });
    pipe(m, 1, 1, 2, 50, 0.1, 0.02); pipe(m, 2, 2, 3, 50, 0.1, 0.02);
    control(m, 10, 1, 's', { method: 'forward' });
    const r = simulate(m);
    return f6(r.totals.pipes ? r.totals.pipes[1].V * 1e3 : [...r.series.pipes[1].Q].slice(0, 10).reduce((a, b) => a + b, 0) * 1e3);
  };
  const v56 = [reopen(299.999), reopen(300), reopen(300.000002)];
  check('ba4ac5e-56 a check valve of 100 kPa opens at 300 kPa(a) against 200 kPa(a) (193.903 L from 2 s), not at 299.999 kPa(a)',
    v56[0] === 0 && Math.abs(v56[1] - 193.903) < 1e-3 && Math.abs(v56[2] - 193.903) < 1e-3, v56.join());

  // item 57: an empty tank fed again by a source beyond it, in both drawings of its pipe and at three steps
  const refill = (step, rev) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0.01, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 10, 1) });
    junction(m, 'branch', 2, { elevation: q(0, 'm'), source: q(0, 'L/s'), time: timeData('source', 'time', [], [table([0, 2, 10], [0, 20, 20], 's', 'L/s')], { interp: 'step' }) });
    junction(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out' });
    if (rev) pipe(m, 1, 2, 1, 50, 0.1, 0.02); else pipe(m, 1, 1, 2, 50, 0.1, 0.02);
    pipe(m, 2, 2, 3, 50, 0.1, 0.02);
    control(m, 10, step, 's', { method: 'forward' });
    const r = simulate(m), f = tot(r, 3), o = r.totals.tanks[1];
    return `${f6(o.Vf)}|${f6(f.V * 1e3)}|${f6(f.unmet * 1e3)}|${f6((tot(r, 2).unmet || 0) * 1e3)}`;
  };
  const r57 = [];
  for (const step of [0.25, 0.5, 1]) for (const rev of [false, true]) r57.push(refill(step, rev));
  check('ba4ac5e-57 an empty tank fills again from 2 s: 0.08 m³, 90 L delivered, 10 L unmet and nothing unmet at the source, three steps and both drawings',
    r57.every((x) => x === '0.08|90|10|0'), r57.join(' '));
}
{
  const f6 = (x) => +x.toFixed(6);
  // item 65: a sensor of the mass flow before or after a valve, isothermal air, a withdrawal of 0.4 kg/s
  const sensor = (obj, op, v) => {
    const m = line3(400, 350, valve50(), 'isothermal');
    m.junctions = m.junctions.filter((j) => j.id !== 3);
    junction(m, 'flow', 3, { elevation: q(0, 'm'), Q: q(0.4, 'kg/s'), dir: 'out',
      time: timeData('Q', 'single', [{ q: 'flowMass', obj, op, value: q(v, 'kg/s') }], [table([0, 3], [0, 0], 's', 'kg/s')], { interp: 'step' }) });
    return f6(simulate(m).totals.flows[3].M);
  };
  const s65 = [];
  for (const obj of ['p:2', 'p:1', 'j:2']) s65.push(`${obj}:${sensor(obj, '>=', 0.4)},${sensor(obj, '<', 0.4)},${sensor(obj, '>=', 0.399)},${sensor(obj, '>=', 0.401)}`);
  check('ba4ac5e-65 the mass flow of 0.4 kg/s before the valve, after it and at it reaches 0.4 kg/s (0.4 kg) and is not below it (1.2 kg); 0.399 and 0.401 kg/s still part',
    s65.every((x) => x.endsWith(':0.4,1.2,0.4,1.2')), s65.join(' '));

  // item 66: two pumps in series with their check valves, the suction lowered for a second
  const series2 = (P1s, noRev4 = true) => {
    const m = base();
    const curve = { x: [0, 108, 180], y: [40, 25.6, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' };
    junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(400, 'kPa(a)'), ptype: 'stagnation', time: timeData('P', 'time', [], [table([0, 1, 2, 3], P1s, 's', 'kPa(a)')], { interp: 'step' }) });
    junction(m, 'pump', 2, { elevation: q(0, 'm'), mode: 'curve', curve, state: 'on', noReverse: true });
    junction(m, 'pump', 4, { elevation: q(0, 'm'), mode: 'curve', curve, state: 'on', noReverse: noRev4 });
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(1100, 'kPa(a)'), ptype: 'stagnation' });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 4, 10, 0.1, 0.02); pipe(m, 3, 4, 3, 10, 0.1, 0.02);
    control(m, 3, 1, 's', { method: 'forward' });
    const r = simulate(m);
    return { Q: [...r.series.pipes[2].Q].map((x) => f6(x * 1e3)).join(), P: f6(at(r, 'pipes', 2, 'Pin', 2) / 1e3), P0: f6(at(r, 'pipes', 2, 'P0in', 2) / 1e3), V: f6(r.totals.pumps[2].V * 1e3) };
  };
  const a66 = series2([400, 200, 400, 400]), b66 = series2([400, 200, 400, 400], false), c66 = series2([400, 200, 200, 200]);
  check('ba4ac5e-66 two pumps in series shut at 200 kPa(a) run again at 400 kPa(a): 15.27173 L/s, 750 and 751.89046 kPa(a) at the inlet of P2, 30.54347 L; as without the second check valve; none while 200 kPa(a)',
    a66.Q === '15.271733,0,15.271733,15.271733' && a66.P === 750 && Math.abs(a66.P0 - 751.89046) < 1e-5 && Math.abs(a66.V - 30.54347) < 1e-5 && b66.Q === a66.Q && c66.Q === '15.271733,0,0,0',
    JSON.stringify([a66, b66, c66]));

  // item 67: a PDCV with the liquid coming from its outlet pipe of 50 mm, and its mirror (50 cP, laminar K)
  const pdcv = (rev, lim) => {
    const m = base();
    m.system.fluid.mu = q(50, 'cP');
    m.system.laminarK = 'craneFt';
    junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(rev ? 350 : 400, 'kPa(a)'), ptype: 'stagnation' });
    junction(m, 'control', 2, { elevation: q(0, 'm'), ctype: 'PDCV', setDP: q(rev ? -49 : 49, 'kPa'), kOpen: 0, char: 'linear', CvMax: 100, R: 50, alwaysControl: false, special: 'none',
      time: timeData('set', 'single', [{ q: 'opening', obj: 'j:2', op: '>', value: q(lim, '%') }], [table([0, 3], [rev ? -46 : 46, rev ? -46 : 46], 's', 'kPa')], { interp: 'step' }) });
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(rev ? 400 : 350, 'kPa(a)'), ptype: 'stagnation' });
    pipe(m, 1, 1, 2, 10, rev ? 0.2 : 0.05, 0.02); pipe(m, 2, 2, 3, 10, rev ? 0.05 : 0.2, 0.02);
    control(m, 3, 1, 's', { method: 'forward' });
    const r = simulate(m);
    const f5 = (x) => +x.toFixed(5);
    return `${f5(at(r, 'valves', 2, 'open', 0))}|${started(r, 2).length}|${[...r.series.pipes[1].Q].map((x) => f5(Math.abs(x) * 1e3)).join(',')}`;
  };
  const d67 = [pdcv(false, 30), pdcv(true, 30)], e67 = [pdcv(false, 15), pdcv(true, 15)];
  check('ba4ac5e-67 the opening of a PDCV in reverse flow takes the pipe of its loss: 17.92973 % both ways, no event and 1.38772 L/s; a limit of 15 % fires both',
    d67.every((x) => x === '17.92973|0|1.38772,1.38772,1.38772,1.38772') && e67.every((x) => /\|1\|/.test(x)), d67.concat(e67).join(' '));
}
{
  // item 69: an in-line valve that opens at 1 s on a condition on a shut exit valve beyond it, which opens at 2 s; the
  // condition on its opening below 1 % or on its state closed, liquid and gas
  const twoValves = (byState, gas) => {
    const m = line3(400, 300, Object.assign(valve50(0), { time: timeData('open', 'single',
      [byState ? { q: 'state', obj: 'j:3', op: '=', value: 'closed' } : { q: 'opening', obj: 'j:3', op: '<', value: q(1, '%') }],
      [table([0, 1, 3], [0, 100, 100], 's', '%')], { interp: 'step' }) }), gas);
    m.junctions = m.junctions.filter((j) => j.id !== 3);
    junction(m, 'exitvalve', 3, { elevation: q(0, 'm'), Pout: q(300, 'kPa(a)'), lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 0,
      time: timeData('open', 'time', [], [table([0, 2, 3], [0, 100, 100], 's', '%')], { interp: 'step' }) });
    const r = simulate(m);
    return { open0: at(r, 'valves', 3, 'open', 0), ev: started(r, 2).map((e) => e.t).join(), m: [...r.series.pipes[2].m].map((x) => +x.toFixed(5)).join() };
  };
  const rows = [];
  let good = true;
  for (const gas of [null, 'isothermal', 'adiabatic']) {
    const a = twoValves(false, gas), b = twoValves(true, gas);
    rows.push(`${gas || 'liquid'}: ${a.open0} ${a.ev} ${a.m} / ${b.m}`);
    good = good && a.open0 === 0 && a.ev === '0' && a.m === b.m && /^0,0,[1-9]/.test(a.m);
  }
  check('ba4ac5e-69 a shut exit valve, isolated, still reads 0 %: the valve before it opens at 1 s as with the condition on its state, liquid and gas', good, rows.join(' | '));
}
console.log('\nReview of ba4ac5e (continuation), block D: gas');
{
  // item 34: a hole of 14 mm emptied the vessel at the flow of its first pressure, in one implicit step of 60 s
  for (const [d, P1] of [[12, 544.755], [14, 467.844691]]) {
    const m = blowdown('isothermal', 60, 60);
    m.junctions.find((j) => j.id === 2).dHole = q(d, 'mm');
    m.solution.time.method = 'implicit';
    const r = simulate(m);
    const ok = r.ok && !r.stopped;
    check(`ba4ac5e-34: implicit, one step of 60 s, a hole of ${d} mm: ${P1} kPa(a)`, ok && near(kPaV(r, 60), P1, d === 14 ? 1e-6 : 1e-3), ok ? kPaV(r, 60).toFixed(6) : JSON.stringify(r.stopped || r.errors));
  }
  // item 35: a closed vessel that grows to 3.51 m³ in one step spent more than its energy at the pressure of its start
  for (const [V1, P1] of [[3.49, null], [3.51, 22.446832], [4, null]]) {
    const r = simulate(closedVessel('implicit', 60, [[0, 0, 1], [60, 0, V1]]));
    const Pex = P1 || 101.325 / (V1 + 0.4 * (V1 - 1));
    const ok = r.ok && !r.stopped;
    check(`ba4ac5e-35: implicit, closed, 1 to ${V1} m³ in one step: P = P0·V0/(V1 + 0.4·(V1 − V0)), the mass kept`, ok && near(kPaV(r, 60), Pex, 1e-6) && near(at(r, 'tanks', 1, 'M', 60), 1.204097, 1e-6), ok ? kPaV(r, 60).toFixed(6) + ' ' + at(r, 'tanks', 1, 'M', 60).toFixed(6) : JSON.stringify(r.stopped || r.errors));
  }
  // item 68: two vessels of 100 m³ equalizing through a pipe; an event on that flow running back cut a withdrawal of
  // another line, the implicit misfit of 4 Pa of each vessel took the flow backwards for a step
  const equal = (sensor) => {
    const m = base();
    m.system.regime = 'compressible';
    m.system.gasMode = 'isothermal';
    m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(401, 'kPa(a)'), vessel: { model: 'finite', volume: q(100, 'm³'), thermal: 'isothermal' } });
    junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(400, 'kPa(a)'), vessel: { model: 'finite', volume: q(100, 'm³'), thermal: 'isothermal' } });
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(500, 'kPa(a)'), ptype: 'stagnation' });
    junction(m, 'flow', 4, Object.assign({ elevation: q(0, 'm'), Q: q(0.1, 'kg/s'), dir: 'out' }, sensor ? {
      time: timeData('Q', 'single', [{ q: 'flowMass', obj: 'p:1', op: '<', value: q(-0.0005, 'kg/s') }], [table([0, 60], [0, 0], 's', 'kg/s')], { interp: 'step' }) } : {}));
    pipe(m, 1, 1, 2, 10, 0.05, 0.02);
    pipe(m, 2, 3, 4, 10, 0.1, 0.02);
    control(m, 60, 1, 's', { method: 'implicit', relax: 0.5, relTol: 1e-5, maxIter: 10000 });
    const r = simulate(m);
    const mP1 = [...r.series.pipes[1].m];
    return { M: r.totals.flows[4].M, min: Math.min(...mP1), warn: (r.warnings || []).length };
  };
  const e0 = equal(false), e1 = equal(true);
  check('ba4ac5e-68: two vessels equalizing, implicit: the flow between them does not run back (within a milligram a second), and the withdrawal of the other line gives 6 kg with or without the event',
    e0.min > -1e-6 && e1.min > -1e-6 && near(e0.M, 6, 1e-6) && near(e1.M, 6, 1e-6), `${e0.min.toExponential(3)} ${e1.min.toExponential(3)} ${e0.M.toFixed(6)} ${e1.M.toFixed(6)} ${e1.warn}`);
  // item 44: a vessel whose start is found, between a pipe of 18 mm and one of 50 mm (isothermal): its pressure balanced
  // the flows at a node of static pressure, not at the vessel at rest. The nozzle takes the stagnation temperature of the
  // end of its pipe (G-71: 419.407400 kPa(a) and 0.192650 kg/s before)
  const found = (mode, d1, known, event) => {
    const m = airModel(mode);
    junction(m, 'pressure', 1, Object.assign({ elevation: q(0, 'm'), P: q(500, 'kPa(a)'), ptype: 'stagnation' }, event ? {
      time: timeData('P', 'single', [{ q: 'surfP', obj: 'j:2', op: '>', value: q(430, 'kPa(a)') }], [table([0, 1], [400, 400], 's', 'kPa(a)')], { interp: 'step' }) } : {}));
    junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(known || 300, 'kPa(a)'), vessel: { model: 'finite', volume: q(1, 'm³'), known: !!known } });
    junction(m, 'spray', 3, { elevation: q(0, 'm'), sprayModel: 'CdA', Cd: 0.62, dHole: q(20, 'mm'), nHoles: 1, Pext: q(101.325, 'kPa(a)') });
    pipe(m, 1, 1, 2, 1, d1, 0.02);
    pipe(m, 2, 2, 3, 1, 0.05, 0.02);
    control(m, 1, 0.1, 's', { method: 'forward' });
    return simulate(m);
  };
  const r44 = found('isothermal', 0.018, null, false), r44e = found('isothermal', 0.018, null, true);
  const P44 = at(r44, 'tanks', 2, 'Pv', 0) / 1e3, in44 = at(r44, 'pipes', 1, 'm', 0), out44 = at(r44, 'pipes', 2, 'm', 0);
  check('ba4ac5e-44: isothermal, 18 and 50 mm: the start found is 419.464527 kPa(a), 0.192612 kg/s in and out, and no event fires (P1 flows on)',
    near(P44, 419.4645, 0.01) && Math.abs(in44 - out44) < 1e-6 && near(in44, 0.192612, 1e-6) && at(r44e, 'pipes', 1, 'm', 0.1) > 0 && near(at(r44e, 'pipes', 1, 'm', 0.1), at(r44, 'pipes', 1, 'm', 0.1), 1e-9),
    `${P44.toFixed(6)} ${in44.toFixed(6)} ${out44.toFixed(6)} ${at(r44e, 'pipes', 1, 'm', 0.1).toFixed(6)}`);
  const sweep = [];
  for (const mode of ['isothermal', 'adiabatic']) for (const d1 of [0.02, 0.05]) {
    const r = found(mode, d1, null, false);
    sweep.push(Math.abs(at(r, 'pipes', 1, 'm', 0) - at(r, 'pipes', 2, 'm', 0)));
  }
  check('ba4ac5e-44: the start found balances the flows in both models, with pipes alike or not', sweep.every((x) => x < 1e-6), sweep.map((x) => x.toExponential(1)).join(' '));
}
{
  // item 83: a gas pipe isolated between two closed valves reads no volume flow, so an event on it stays unknown (T-08):
  // its mass flow of zero over the density of the system read 0 L/s and fired
  const iso83 = (sensor, j2always) => {
    const m = line3(400, 200, { type: 'valve', lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 100 }, 'adiabatic');
    m.junctions = m.junctions.filter((j) => j.id !== 3);
    junction(m, 'valve', 4, { elevation: q(0, 'm'), lossModel: 'opening', CvMax: 100, char: 'linear', R: 50, open: 100 });
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(200, 'kPa(a)'), ptype: 'stagnation' });
    m.pipes = m.pipes.filter((p) => p.id !== 2);
    pipe(m, 2, 2, 4, 10, 0.1, 0.02); pipe(m, 3, 4, 3, 10, 0.1, 0.02);
    const shut = () => timeData('open', 'time', [], [table([0, 1, 3], [100, 0, 100], 's', '%')], { interp: 'step' });
    if (!j2always) m.junctions.find((j) => j.id === 2).time = shut();
    m.junctions.find((j) => j.id === 4).time = shut();
    m.junctions.find((j) => j.id === 1).time = timeData('P', 'single', [sensor === 'Q' ? { q: 'flowVol', obj: 'p:2', op: '<=', value: q(0, 'L/s') } : { q: 'velocity', obj: 'p:2', op: '<=', value: q(0, 'm/s') }],
      [table([0, 1], [400, 250], 's', 'kPa(a)')], { interp: 'step' });
    const r = simulate(m);
    return `${started(r, 1).length}:${at(r, 'pipes', 1, 'm', 3).toFixed(6)}`;
  };
  const r83 = ['Q', 'V'].map((s) => iso83(s, false)), c83 = ['Q', 'V'].map((s) => iso83(s, true));
  check('ba4ac5e-83 an isolated gas pipe reads no volume flow nor velocity: no event, 1.311341 kg/s again at 3 s; with J2 open both fire and give 0.572536 kg/s',
    r83.every((x) => x === '0:1.311341') && c83.every((x) => x === '1:0.572536'), r83.concat(c83).join(' '));
}
{
  // item 49: a compressor or a pump at a fixed flow of zero is stopped (T-14): it reads no speed, so a start on a low
  // speed comes, and no head of its own, so a start on a high head does not
  const comp49 = (offClosed, byHead) => {
    const m = line3(500, 600, { type: 'pump', mode: 'fixedFlow', fixedFlow: q(0, 'kg/s'), state: offClosed ? 'offClosed' : 'on', stopMode: 'closed', etaGas: 75, speed: 100, nPumps: 1 }, 'adiabatic');
    m.pipes.forEach((p) => { p.length = q(1, 'm'); });
    m.junctions.find((j) => j.id === 2).time = timeData('Q', 'single', [byHead ? { q: 'pumpHead', obj: 'j:2', op: '>', value: q(1000, 'm') } : { q: 'pumpSpeed', obj: 'j:2', op: '<', value: q(1, '%') }],
      [table([0, 0.1], [0, 0.1], 'h', 'kg/s')], { interp: 'step' });
    control(m, 1, 0.1, 'h', { method: 'forward' });
    const r = simulate(m);
    return `${started(r, 2).length}:${r.totals.pumps[2].M.toFixed(3)}`;
  };
  const g49 = [comp49(false, false), comp49(true, false)], h49 = [comp49(false, true), comp49(true, true)];
  check('ba4ac5e-49 a compressor at a fixed flow of zero reads speed 0, as one switched off: a start on a speed below 1 % gives 324 kg; on a head above 1000 m nothing starts',
    g49.every((x) => x === '1:324.000') && h49.every((x) => x === '0:0.000'), g49.concat(h49).join(' '));
  const pump49 = (offClosed, byState) => {
    const m = line3(200, 400, { type: 'pump', mode: 'fixedFlow', fixedFlow: q(0, 'L/s'), state: offClosed ? 'offClosed' : 'on', stopMode: 'closed', speed: 100, nPumps: 1 });
    m.junctions.find((j) => j.id === 2).time = timeData('Q', 'single', [byState ? { q: 'state', obj: 'j:2', op: '=', value: 'off' } : { q: 'pumpSpeed', obj: 'j:2', op: '<', value: q(10, '%') }],
      [table([0, 1], [0, 10], 's', 'L/s')], { interp: 'step' });
    const r = simulate(m);
    return (r.totals.pumps[2].V * 1e3).toFixed(6);
  };
  const l49 = [pump49(false, false), pump49(false, true), pump49(true, false), pump49(true, true)];
  check('ba4ac5e-49 a pump at a fixed flow of zero reads speed 0: a start on its speed below 10 % or on its state off gives 20 L, stopped by the zero or switched off',
    l49.every((x) => x === '20.000000'), l49.join(' '));
}
{
  // item 51: a vertical pipe with hot gas below and cold above, whose ends both drive a flow at 495 and 496 kPa(a): the
  // run keeps the direction of the step before, the same in both drawings and in both units
  const chimney = (up, unit, f) => {
    const m = base();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(500 * f, unit), ptype: 'stagnation', gasT: q(450, 'K') });
    junction(m, 'pressure', 2, { elevation: q(100, 'm'), P: q(494 * f, unit), ptype: 'stagnation', gasT: q(300, 'K'),
      time: timeData('P', 'time', [], [table([0, 1, 2, 3], [494, 495, 496, 497].map((x) => x * f), 's', unit)], { interp: 'step' }) });
    if (up) pipe(m, 1, 1, 2, 100, 0.1, 0.02); else pipe(m, 1, 2, 1, 100, 0.1, 0.02);
    control(m, 3, 1, 's', { method: 'forward' });
    const r = simulate(m);
    return [...r.series.pipes[1].m].map((x) => (up ? x : -x).toFixed(6)).join(' ') + (r.warnings.some((w) => /either way/.test(w.text)) ? ' W' : '');
  };
  const s51 = [chimney(true, 'kPa(a)', 1), chimney(false, 'kPa(a)', 1), chimney(true, 'bar(a)', 0.01), chimney(false, 'bar(a)', 0.01)];
  check('ba4ac5e-51 a vertical pipe whose ends both drive a flow keeps the direction of the step before: one history in both drawings and units, told by a warning',
    s51.every((x) => x === '0.229763 0.170251 0.071577 -0.308303 W'), s51.join(' | '));
}
{
  // item 54: a pressure reducing valve whose set pressure no flow reaches past it (the pipe after it too short): open,
  // steady and in time, from 6 m down to 1 m; set lower it still regulates
  const prv54 = (L2, setP = 110) => {
    const m = line3(0, 0, { type: 'control', ctype: 'PRV', setP: q(setP, 'kPa(g)'), basis: 'static', kOpen: 1, alwaysControl: false, special: 'none', char: 'none' });
    m.junctions = m.junctions.filter((j) => j.type === 'control');
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(30, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'reservoir', 3, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)') });
    m.pipes = [];
    pipe(m, 1, 1, 2, 50, 0.1, 0.02); pipe(m, 2, 2, 3, L2, 0.1, 0.02);
    control(m, 10, 1, 's', { method: 'forward' });
    const st = PumpIt.solver.run(M.effective(m, 'base'));
    const r = simulate(m);
    return `${st.ok ? (st.pipes[2].Q * 1e3).toFixed(3) : 'fail'}/${(at(r, 'pipes', 2, 'Q', 10) * 1e3).toFixed(3)}`;
  };
  const p54 = [6, 5, 4, 1].map((L) => prv54(L));
  check('ba4ac5e-54 a PRV that cannot reach its set pressure opens: 44.535, 44.904, 45.283 and 46.481 L/s for 6, 5, 4 and 1 m, steady and in time; set at 100 kPa(g) it regulates 34.535 L/s',
    p54.join(' ') === '44.535/44.535 44.904/44.904 45.283/45.283 46.481/46.481' && prv54(6, 100) === '34.535/34.535', p54.join(' ') + ' ' + prv54(6, 100));
}
console.log('\nReview of ba4ac5e (continuation), item 82: the speed of a pump with nothing to control');
{
  // a pump that controls its flow, shut in by a valve from 1 s to 3 s: its speed is not known then (it was 1 % or
  // 100 %, whichever its last iteration reached, and a condition on it fired or not as that one said)
  const liquid = (lim) => {
    const m = base();
    junction(m, 'pressure', 1, { P: q(200, 'kPa(a)'), ptype: 'stagnation', time: timeData('P', 'single', [{ q: 'pumpSpeed', obj: 'j:2', op: '<=', value: q(lim, '%') }], [table([0, 1], [200, 350], 's', 'kPa(a)')], { interp: 'step' }) });
    junction(m, 'pump', 2, { mode: 'controlFlow', setQ: q(20, 'L/s'), curve: { x: [0, 108, 180], y: [40, 25.6, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' }, state: 'on', speed: 100, nPumps: 1 });
    junction(m, 'valve', 4, { lossModel: 'opening', char: 'linear', CvMax: 100, open: 100, time: timeData('open', 'time', [], [table([0, 1, 3], [100, 0, 100], 's', '%')], { interp: 'step' }) });
    junction(m, 'pressure', 3, { P: q(400, 'kPa(a)'), ptype: 'stagnation' });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 4, 10, 0.1, 0.02); pipe(m, 3, 4, 3, 10, 0.1, 0.02);
    control(m, 3, 1, 's', { method: 'forward' });
    return m;
  };
  const runs = [1, 0.9].map((lim) => simulate(liquid(lim)));
  const sp = (r) => [...r.series.pumps[2].speed].map((x) => (Number.isNaN(x) ? 'NaN' : x.toFixed(6))).join(' ');
  check('ba4ac5e-82 liquid: the speed is unknown at 1 s and 2 s and told by a warning; no condition on it fires at either limit, J1 stays at 200 kPa(a) and the pump comes back at 29.450483 m',
    runs.every((r) => sp(r) === '94.671118 NaN NaN 94.671118' && [0, 1, 2, 3].every((t) => at(r, 'junctions', 1, 'P0out', t) === 200e3) && Math.abs(at(r, 'pumps', 2, 'dH', 3) - 29.450483) < 1e-6
      && r.warnings.some((w) => /no head or flow to control/.test(w.text))), runs.map(sp).join(' | '));
  const gas = (lim) => {
    const m = airModel('adiabatic');
    junction(m, 'pressure', 1, { P: q(300, 'kPa(a)'), ptype: 'stagnation', gasT: q(293.15, 'K'), time: timeData('P', 'single', [{ q: 'pumpSpeed', obj: 'j:2', op: '<=', value: q(lim, '%') }], [table([0, 1], [300, 305], 's', 'kPa(a)')], { interp: 'step' }) });
    junction(m, 'pump', 2, { mode: 'controlFlow', setQ: q(0.1, 'kg/s'), curve: { x: [0, 216, 360], y: [800, 512, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' }, state: 'on', speed: 100, nPumps: 1 });
    junction(m, 'valve', 4, { lossModel: 'opening', char: 'linear', CvMax: 100, open: 100, time: timeData('open', 'time', [], [table([0, 1, 3], [100, 0, 100], 's', '%')], { interp: 'step' }) });
    junction(m, 'pressure', 3, { P: q(310, 'kPa(a)'), ptype: 'stagnation', gasT: q(293.15, 'K') });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 4, 10, 0.1, 0.02); pipe(m, 3, 4, 3, 10, 0.1, 0.02);
    control(m, 3, 1, 's', { method: 'forward' });
    return m;
  };
  const g = [1, 0.9].map((lim) => simulate(gas(lim)));
  check('ba4ac5e-82 gas: a compressor shut in has no known speed either, and both limits give the same history',
    g.every((r) => Number.isNaN(r.series.pumps[2].speed[1]) && Number.isNaN(r.series.pumps[2].speed[2]) && Number.isFinite(r.series.pumps[2].speed[3])) && sp(g[0]) === sp(g[1])
      && [...g[0].series.junctions[1].P0out].every((x, i) => x === g[1].series.junctions[1].P0out[i]), g.map(sp).join(' | '));
}

console.log('\nThe TODO items of the time simulation (15 December 2026)');
{
  // the tariff: a change of band given in hours is reached by the step that lands on it (T-01), the next day too, and
  // a change that comes later stays later
  const tariffNet = (tf, start, stop, step, unit) => {
    const m = base();
    junction(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
    junction(m, 'pump', 2, { mode: 'fixedFlow', fixedFlow: q(10, 'L/s'), state: 'on', speed: 100, nPumps: 1 });
    junction(m, 'reservoir', 3, { liquidElev: q(20, 'm'), surfP: q(0, 'kPa(g)') });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 3, 100, 0.1, 0.02);
    control(m, stop, step, unit, { method: 'forward' });
    m.solution.time.start = q(start, unit);
    m.solution.time.tariff = Object.assign({ use: true, currency: 'R$' }, tf);
    return simulate(m).totals.cost.total;
  };
  const c171 = [['h', [0, 17.1]], ['min', [0, 1026]], ['s', [0, 61560]]].map(([u, t]) => tariffNet({ t, v: [1, 2], tUnit: u }, 17, 17.2, 0.1, 'h'));
  const next = tariffNet({ t: [0, 17.1], v: [1, 2], tUnit: 'h' }, 41, 41.2, 0.1, 'h');
  const c66 = [['min', [0, 66]], ['h', [0, 1.1]]].map(([u, t]) => tariffNet({ t, v: [1, 3], tUnit: u }, 0, 132, 66, 'min'));
  const later = [[0, 3960.001], [0, 3959]].map((t) => tariffNet({ t, v: [1, 3], tUnit: 's' }, 0, 7920, 3960, 's'));
  check('TODO a change of the tariff at 17.1 h and at 1.1 h is reached in hours as in minutes and seconds, the next day too; one 1 ms later waits for the next step',
    c171.every((x) => Math.abs(x - c171[0]) < 1e-12) && Math.abs(next - c171[0]) < 1e-12 && Math.abs(c66[0] - c66[1]) < 1e-12 && Math.abs(later[0] / later[1] - 0.5) < 1e-12,
    `${c171.map((x) => x.toFixed(6))} ${next.toFixed(6)} | ${c66.map((x) => x.toFixed(6))} | ${later.map((x) => x.toFixed(6))}`);
}
{
  // the times of the tariff and their unit go together in a scenario: the base rewritten in minutes leaves a child with
  // its own times in hours
  const m = base();
  junction(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
  junction(m, 'pump', 2, { mode: 'curve', state: 'on', speed: 100, nPumps: 1, curve: { x: [0, 108, 180], y: [40, 25.6, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' }, eff: { x: [0, 180], y: [75, 75], xUnit: 'm³/h', fit: '1' } });
  junction(m, 'reservoir', 3, { liquidElev: q(20, 'm'), surfP: q(0, 'kPa(g)') });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 3, 100, 0.1, 0.02);
  control(m, 10, 1, 'h', { method: 'forward' });
  m.solution.time.tariff = { use: true, currency: 'R$', t: [0, 1, 9], v: [1, 4, 1], tUnit: 'h' };
  M.addScenario(m, 'base', 'B');
  const b = m.scenarios.list.find((s) => s.id !== 'base');
  const toMin = () => { M.setField(m, 'base', 'sol', 'time.tariff.t', [0, 60, 540]); M.setField(m, 'base', 'sol', 'time.tariff.v', [1, 4, 1]); M.setField(m, 'base', 'sol', 'time.tariff.tUnit', 'min'); };
  const cost = (sid) => simulate(m, sid).totals.cost.total;
  b.overrides['sol|time.tariff.t'] = [0, 2, 9];
  const before = cost(b.id), base0 = cost('base');
  toMin();
  const kept = cost(b.id), tfOld = M.effective(m, b.id).solution.time.tariff;
  delete b.overrides['sol|time.tariff.t']; delete b.overrides['sol|time.tariff.tUnit'];
  M.setField(m, 'base', 'sol', 'time.tariff.t', [0, 1, 9]); M.setField(m, 'base', 'sol', 'time.tariff.tUnit', 'h');
  M.setField(m, b.id, 'sol', 'time.tariff.t', [0, 2, 9]); M.setField(m, b.id, 'sol', 'time.tariff.v', [1, 4, 1]); M.setField(m, b.id, 'sol', 'time.tariff.tUnit', 'h');
  const own = Object.keys(b.overrides).sort().join(',');
  toMin();
  const kept2 = cost(b.id);
  M.clearOverride(m, b.id, 'sol', 'time.tariff.t');
  const back = M.effective(m, b.id).solution.time.tariff;
  check('TODO a child keeps its own times of the tariff in their unit when the base rewrites its own in minutes (an old file and an edit now); restoring the times restores the unit',
    Math.abs(kept - before) < 1e-9 && tfOld.tUnit === 'h' && Math.abs(kept2 - before) < 1e-9 && own === 'sol|time.tariff.t,sol|time.tariff.tUnit'
      && back.tUnit === 'min' && back.t.join() === '0,60,540' && Math.abs(cost(b.id) - base0) < 1e-9 && Object.keys(b.overrides).length === 0,
    `${before.toFixed(4)} → ${kept.toFixed(4)}, ${kept2.toFixed(4)}; base ${base0.toFixed(4)}; ${own}`);
}
{
  // a supply temperature extrapolated to absolute zero stops the run there, naming the junction, the time and the
  // temperature; held, the run goes on
  const tNet = (dataEnd, T2) => {
    const m = airModel('adiabatic');
    junction(m, 'pressure', 1, { P: q(500, 'kPa(a)'), ptype: 'stagnation', gasT: q(400, 'K'), time: timeData('P', 'time', [], [Object.assign(table([0, 10], [500, 500], 's', 'kPa(a)'), { v2: [400, T2], v2Unit: 'K' })]) });
    junction(m, 'flow', 2, { Q: q(0.1, 'kg/s'), dir: 'out' });
    pipe(m, 1, 1, 2, 10, 0.1, 0.02);
    control(m, 20, 5, 's', { method: 'forward', dataEnd });
    const eff = M.effective(m, 'base');
    return M.validate(eff).ok ? TM.run(eff) : null;
  };
  const z = tNet('extrapolate', 200), ok = tNet('extrapolate', 250), held = tNet('hold', 200);
  const msg = z && z.stopped ? z.stopped.errors.join(' ') : '';
  check('TODO a temperature of 400 → 200 K extrapolated stops the run at 20 s (0 K) naming J1 and the second column; 250 K reaches 20 s, and so does a held table',
    z && z.stopped && z.stopped.t === 20 && /J1/.test(msg) && /second column/.test(msg) && /0\.00 K/.test(msg) && [...z.times].join() === '0,5,10,15'
      && ok && !ok.stopped && [...ok.times].pop() === 20 && held && !held.stopped && [...held.times].pop() === 20, msg);
}
{
  // a connection whose flow turns back tells what came in and what went out
  const m = base();
  junction(m, 'pressure', 1, { P: q(200, 'kPa(a)'), ptype: 'stagnation' });
  junction(m, 'branch', 2, { source: q(10, 'L/s'), time: timeData('source', 'time', [], [table([0, 1, 2], [10, -10, -10], 's', 'L/s')], { interp: 'step' }) });
  junction(m, 'pressure', 3, { P: q(200, 'kPa(a)'), ptype: 'stagnation' });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 3, 10, 0.1, 0.02);
  control(m, 2, 1, 's', { method: 'forward' });
  const o = simulate(m).totals.flows[2];
  check('TODO a source of +10 then −10 L/s: 10 L into the network and 10 L out of it (20 L moved, which was called delivered)',
    Math.abs(o.Vin - 0.01) < 1e-12 && Math.abs(o.Vout - 0.01) < 1e-12 && Math.abs(o.V - 0.02) < 1e-12 && Math.abs(o.Min - 10) < 1e-9 && Math.abs(o.Mout - 10) < 1e-9, JSON.stringify(o));
}
{
  // a pump stopped at 2 s: its lowest power is zero and the lowest head of its rotor zero, while the line holds 30 m
  // between its ports; its energy is that of the two seconds it ran
  const m = base();
  junction(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(0, 'kPa(g)') });
  junction(m, 'pump', 2, { mode: 'curve', state: 'on', speed: 100, nPumps: 1, noReverse: true, curve: { x: [0, 20, 40, 60], y: [42, 40.5, 36, 28.5], xUnit: 'm³/h', yUnit: 'm', fit: '2' },
    time: timeData('speed', 'time', [], [table([0, 2, 10], [100, 0, 0], 's', '%')], { interp: 'step' }) });
  junction(m, 'reservoir', 3, { liquidElev: q(30, 'm'), surfP: q(0, 'kPa(g)') });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 3, 100, 0.1, 0.02);
  control(m, 10, 1, 's', { method: 'forward' });
  const r = simulate(m), x = r.extremes.pumps[2], P1 = r.series.pumps[2].dH[1] * 1000 * 9.80665 * r.series.pumps[2].Q[1];
  check('TODO a pump stopped at 2 s: lowest power 0 W and lowest head of its rotor 0 m at 2 s, the 30 m between its ports kept, the energy of its 2 s of running',
    x.Pmin.v === 0 && x.Pmin.t === 2 && x.HRmin.v === 0 && x.HRmin.t === 2 && Math.abs(x.Hmin.v - 30) < 1e-6 && x.HRmax.v > 30 && Math.abs(r.totals.pumps[2].E - 2 * P1) < 1e-6 * P1,
    `${x.Pmin.v} W at ${x.Pmin.t} s, rotor ${x.HRmin.v} m at ${x.HRmin.t} s, ports ${x.Hmin.v.toFixed(3)} m, E ${r.totals.pumps[2].E.toFixed(3)} J`);
}
{
  // a condition on the speed of a machine at a fixed ratio or a fixed flow: refused when its stop (0 %) cannot meet it
  const m = airModel('adiabatic');
  junction(m, 'pressure', 1, { P: q(300, 'kPa(a)'), ptype: 'stagnation' });
  junction(m, 'pump', 2, { mode: 'ratio', ratio: 1.2, state: 'on', etaGas: 75, speed: 100, nPumps: 1 });
  junction(m, 'pressure', 3, { P: q(320, 'kPa(a)'), ptype: 'stagnation', time: timeData('P', 'single', [{ q: 'pumpSpeed', obj: 'j:2', op: '>', value: q(0, '%') }], [table([0, 1], [320, 330], 's', 'kPa(a)')]) });
  pipe(m, 1, 1, 2, 10, 0.1, 0.02); pipe(m, 2, 2, 3, 10, 0.1, 0.02);
  const keys = (op, v, mode = 'ratio') => { m.junctions[1].mode = mode; m.junctions[1].fixedFlow = q(1, 'kg/s'); m.junctions[2].time.when[0] = { q: 'pumpSpeed', obj: 'j:2', op, value: q(v, '%') }; return PumpIt.time.events.check(m.junctions[2].time.when[0], M.effective(m, 'base')).join(); };
  const res = [keys('>', 0), keys('>=', 1), keys('<', 1), keys('<=', 0), keys('>', 0, 'fixedFlow'), keys('<', 1, 'fixedFlow'), keys('>', 0, 'curve')];
  check('TODO a speed above 0 % or from 1 % on a machine at a fixed ratio or flow is refused; below 1 % or at 0 % tells its stop; a machine on its curve keeps every condition',
    res.join('|') === 'speed|speed|||speed||', res.join('|'));
}
{
  // a repeated table with a step at its first instant: the first turn too, as the table written out
  const rep = (tab, repeat) => {
    const m = base();
    junction(m, 'reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)') });
    junction(m, 'flow', 2, { Q: q(0, 'L/s'), dir: 'out', time: timeData('Q', 'time', [], [tab], { interp: 'step', repeat }) });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02);
    control(m, 13, 1, 's', { method: 'forward' });
    return simulate(m);
  };
  const a = rep(table([1, 1, 2, 5], [0, 10, 0, 0], 's', 'L/s'), true), b = rep(table([1, 1, 2, 5, 5, 6, 9, 9, 10, 13, 13, 14], [0, 10, 0, 0, 10, 0, 0, 10, 0, 0, 10, 0], 's', 'L/s'), false);
  const qs = (r) => [...r.series.pipes[1].Q].map((x) => +(x * 1e3).toFixed(9)).join(',');
  check('TODO a repeated pulse (1, 0), (1, 10), (2, 0), (5, 0) gives 10 L/s at 1, 5, 9 and 13 s and 30 L, as the pulses written out (0 at 5 s and 20 L before)',
    qs(a) === qs(b) && qs(a) === '0,10,0,0,0,10,0,0,0,10,0,0,0,10' && Math.abs(a.totals.flows[2].Vout - 0.03) < 1e-12, `${qs(a)} ${a.totals.flows[2].Vout}`);
}

console.log('\nReview of 3ceb0df');
{
  // item 4: an event at the start (exact instants) leaves the relief of another tank, programmed by the clock, as it is
  // without the event; TODO b: the sample at 0 s stays reachable
  const net = (lim, relief) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 20, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out', time: timeData('Q', 'single', [{ q: 'tankLevel', obj: 'j:1', op: '<', value: q(lim, 'm') }], [table([0, 3], [0, 0], 's', 'L/s')], { interp: 'step' }) });
    pipe(m, 1, 2, 1, 10, 0.1, 0.02);
    junction(m, 'reservoir', 3, {
      elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(200, 'kPa(a)'),
      tank: tank(0, 10, 10, { model: 'closed', gas: { n: 1, pMax: q(250, 'kPa(a)'), pMin: q(null, 'kPa(a)') } }),
      time: timeData('pMax', 'time', [], [table([0, 1], relief, 's', 'kPa(a)')], { interp: 'step' }),
    });
    junction(m, 'pressure', 4, { elevation: q(0, 'm'), P: q(180, 'kPa(a)'), ptype: 'stagnation' });
    pipe(m, 2, 3, 4, 10, 0.1, 0.02);
    control(m, 3, 1, 's', { method: 'forward', exactEvents: true });
    return simulate(m);
  };
  const sig = (r) => [...r.series.pipes[2].Q].map((x) => (x * 1e3).toFixed(6)).join(',') + '|' + [...r.series.tanks[3].Pg].map((x) => (x / 1e3).toFixed(6)).join(',');
  const a = net(1, [150, 250]), b = net(0.99, [150, 250]), c = net(1, [250, 150]), d = net(0.99, [250, 150]);
  check('item 4 an event at 0 s keeps the relief of the other tank by its clock: 150 → 250 kPa(a) as without the event (P2 42.879 L/s and 200 kPa(a) at 0 s, not 150), 250 → 150 too',
    sig(a) === sig(b) && sig(c) === sig(d) && near(a.series.pipes[2].Q[0] * 1e3, 42.879, 1e-3) && near(a.series.tanks[3].Pg[0], 200e3, 1e-6) && near(c.series.tanks[3].Pg[1], 150e3, 1e-6),
    `${sig(a)} / ${sig(b)}`);
  const s0 = a.snapshot(0), sa = a.snapshotAt(0);
  check('TODO b the event cut at 0 s: indexOf(0) 0 and snapshot(0) the state at 0 s, the same as snapshotAt(0), once',
    a.indexOf(0) === 0 && !!s0 && s0.ok && s0 === sa && [...a.times].join(',') === '0,1,2,3', `indexOf ${a.indexOf(0)}, times ${[...a.times]}`);
}
// a tank Jt (level 1 m, area 1 m², 20 m high) with its connection at zc, drained by a withdrawal Jw through a pipe drawn Jw → Jt
const drain = (m, jt, jw, pid, zc, Q, tab) => {
  junction(m, 'reservoir', jt, { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(0, 'kPa(g)'), connBy: 'elevation', pipeK: { [pid]: { elev: q(zc, 'm') } }, tank: tank(0, 20, 1) });
  junction(m, 'flow', jw, Object.assign({ elevation: q(0, 'm'), Q: q(Q, 'L/s'), dir: 'out' }, tab ? { time: timeData('Q', 'time', [], [tab], { interp: 'step' }) } : {}));
  pipe(m, pid, jw, jt, 10, 0.1, 0.02);
};
const outL = (r, id) => r.totals.flows[id].Vout * 1e3;
{
  // item 5: a second tank uncovered in the same interval of the central method does not let the first one give water
  // below its connection
  const res = [];
  for (const [method, order] of [['central', 0], ['central', 1], ['forward', 0]]) {
    const m = base();
    const a = () => drain(m, 3, 4, 3, 0.975, 10, table([0, 5], [10, 0], 's', 'L/s'));
    const b = () => drain(m, 1, 2, 1, 0.96, 10);
    if (order) { b(); a(); } else { a(); b(); }
    control(m, 30, 5, 's', { method });
    const r = simulate(m);
    res.push([outL(r, 4), Math.min(...r.series.tanks[3].h), outL(r, 2), Math.min(...r.series.tanks[1].h)]);
  }
  check('item 5 J3 (connection at 0.975 m) gives 25 L and J1 (0.96 m) 40 L by the central method in both orders, as by the forward method (J3 gave 40 L and fell to 0.96 m)',
    res.every(([a, h3, b, h1]) => near(a, 25, 1e-9) && near(h3, 0.975, 1e-12) && near(b, 40, 1e-9) && near(h1, 0.96, 1e-12)), JSON.stringify(res));
}
{
  // item 6: the withdrawal through a connection uncovered within a long step of the central method
  const res = [1, 2, 5, 10].map((step) => {
    const m = base();
    drain(m, 1, 2, 1, 0.96, 20, table([0, 5], [20, 10], 's', 'L/s'));
    control(m, 30, step, 's', { method: 'central' });
    const r = simulate(m);
    return [step, outL(r, 2), Math.min(...r.series.tanks[1].h)];
  });
  check('item 6 a demand of 20 L/s from a tank with 40 L above its connection gives 40 L at every step of the central method (80 L at 5 and 10 s)',
    res.every(([, v, h]) => near(v, 40, 1e-9) && near(h, 0.96, 1e-12)), JSON.stringify(res));
}
{
  // item 11: a connection uncovered while the demand grows: the central method converges at steps of 8 and 10 s
  const res = [[7, 10000], [8, 10000], [10, 10000], [8, 80], [10, 80]].map(([step, maxIter]) => {
    const m = base();
    drain(m, 1, 2, 1, 0.96, 0, table([0, 1], [0, 10], 's', 'L/s'));
    control(m, 30, step, 's', { method: 'central', maxIter });
    const r = simulate(m);
    return [step, maxIter, outL(r, 2), Math.min(...r.series.tanks[1].h)];
  });
  check('item 11 a demand that grows past the 40 L above the connection gives 40 L at steps of 7, 8 and 10 s, with 80 or 10000 iterations (it stopped at 8 and 10 s)',
    res.every(([, , v, h]) => near(v, 40, 1e-9) && near(h, 0.96, 1e-12)), JSON.stringify(res));
}
{
  // TODO a: the sample within a step of the central method belongs to the interval it is in
  const m = base();
  drain(m, 1, 2, 1, 0.96, 10);
  control(m, 30, 30, 's', { method: 'central' });
  const r = simulate(m);
  check('TODO a one step of 30 s with the connection uncovered at 4 s: times 0, 4, 30 s, intervals 0, 0, 1, the one at 4 s within a step, and step 1 at index 2',
    [...r.times].map((x) => +x.toFixed(9)).join(',') === '0,4,30' && [...r.steps].join(',') === '0,0,1' && [...r.exact].join(',') === '0,1,0' && r.indexOf(1) === 2,
    `${[...r.times]} ${[...r.steps]} ${[...r.exact]} ${r.indexOf(1)}`);
}
{
  // item 7: an event of two levels that cross within a step comes at the exact instant of the first that makes it true
  const run = (named, use, levB = 0.38) => {
    const m = base();
    for (const [jt, jf, pid] of [[1, 2, 1], [3, 4, 3]]) {
      junction(m, 'reservoir', jt, { elevation: q(0, 'm'), liquidElev: q(0.25, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 1, 1) });
      junction(m, 'flow', jf, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'in', time: timeData('Q', 'combined', [], [table([0, 30], [0, 0], 's', 'L/s')], { combined: use, interp: 'step' }) });
      pipe(m, pid, jf, jt, 10, 0.1, 0.02);
    }
    m.events = [{ name: 'A', cond: { q: 'tankLevel', obj: 'j:1', op: '>=', value: q(0.32, 'm') } }, { name: 'B', cond: { q: 'tankLevel', obj: 'j:3', op: '>=', value: q(levB, 'm') } }].concat(named);
    control(m, 30, 5, 's', { method: 'forward', exactEvents: true });
    const r = simulate(m);
    const end = (id) => r.series.tanks[id].h[r.series.tanks[id].h.length - 1];
    return [started(r, 2).map((e) => +e.t.toFixed(9)).join(), end(1), end(3)];
  };
  const ok = (x, t, h) => x[0] === String(t) && near(x[1], h, 1e-9) && near(x[2], h, 1e-9);
  const or = [run([{ name: 'AorB', op: 'or', of: ['A', 'B'] }], 'AorB'), run([{ name: 'BorA', op: 'or', of: ['B', 'A'] }], 'BorA')];
  const and = [run([{ name: 'AandB', op: 'and', of: ['A', 'B'] }], 'AandB'), run([{ name: 'BandA', op: 'and', of: ['B', 'A'] }], 'BandA'),
    run([{ name: 'nAandB', op: 'not', of: ['AandB'] }, { name: 'AandB', op: 'and', of: ['A', 'B'] }, { name: 'X', op: 'not', of: ['nAandB'] }], 'X')];
  check('item 7 A or B (0.32 and 0.38 m) at 7 s with both tanks at 0.32 m, A and B at 13 s at 0.38 m, in either order and through not(not(A and B)) (0.40 and 0.45 m at the end of the step)',
    or.every((x) => ok(x, 7, 0.32)) && and.every((x) => ok(x, 13, 0.38)), JSON.stringify(or.concat(and)));
}
{
  // item 8: a strict level at the height of a connection that the tank uncovers is never met (the level stops there)
  const run = (op, lim, step) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(0, 'kPa(g)'), connBy: 'elevation', pipeK: { 1: { elev: q(0.96, 'm') } }, tank: tank(0, 20, 1) });
    junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out' });
    pipe(m, 1, 2, 1, 10, 0.1, 0.02);
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(300, 'kPa(a)'), ptype: 'stagnation' });
    junction(m, 'flow', 4, { elevation: q(0, 'm'), Q: q(10, 'L/s'), dir: 'out', time: timeData('Q', 'single', [{ q: 'tankLevel', obj: 'j:1', op, value: q(lim, 'm') }], [table([0, 30], [0, 0], 's', 'L/s')], { interp: 'step' }) });
    pipe(m, 2, 3, 4, 10, 0.1, 0.02);
    control(m, 30, step, 's', { method: 'forward', exactEvents: true });
    const r = simulate(m);
    return [started(r, 4).map((e) => +e.t.toFixed(9)).join(), outL(r, 4)];
  };
  const lt = [1, 4, 5, 10, 30].map((s) => run('<', 0.96, s)), le = [1, 5, 30].map((s) => run('<=', 0.96, s)), lt2 = run('<', 0.961, 5);
  check('item 8 level < 0.96 m at a connection at 0.96 m never fires (300 L at every step; it fired at 5, 10 and 30 s), ≤ 0.96 m fires at 4 s (40 L), < 0.961 m at 3.9 s (39 L)',
    lt.every(([t, v]) => t === '' && near(v, 300, 1e-9)) && le.every(([t, v]) => t === '4' && near(v, 40, 1e-9)) && lt2[0] === '3.9' && near(lt2[1], 39, 1e-9), JSON.stringify([lt, le, lt2]));
}
{
  // item 25: the laminar correction of K grows monotonically across the transition, and a passive line goes through it
  // and back to its flow
  const H = PumpIt.hyd, fT = H.craneFT(0.5);
  let prev = -1, mono = true;
  for (let Re = 2000; Re <= 4500; Re += 0.5) { const dp = Re * Re * H.laminarKFactor(Re, fT); if (dp < prev * (1 - 1e-12)) mono = false; prev = dp; }
  check('item 25 the loss of a K with the laminar correction (Crane fT) grows with Re from 2000 to 4500 (it fell by 7 % from Re 3500 to 4000), continuous at 2300 and 4000',
    mono && near(H.laminarKFactor(2300, fT), H.laminarKFactor(2299.999999, fT), 1e-6) && near(H.laminarKFactor(3999.999999, fT), 1, 1e-6), `factor at 2300 ${H.laminarKFactor(2300, fT)}`);
  const line = (fitting, lam) => {
    const m = base();
    m.system.fluid.mu = q(50, 'cP');
    m.system.laminarK = lam;
    junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(508.2, 'kPa(a)'), ptype: 'stagnation', time: timeData('P', 'time', [], [table([0, 1, 2, 3], [508.2, 507, 508.2, 508.2], 's', 'kPa(a)')], { interp: 'step' }) });
    junction(m, fitting ? 'branch' : 'valve', 2, fitting ? { elevation: q(0, 'm') } : { elevation: q(0, 'm'), lossModel: 'K', K: 100 });
    junction(m, 'pressure', 3, { elevation: q(0, 'm'), P: q(500, 'kPa(a)'), ptype: 'stagnation' });
    const p1 = pipe(m, 1, 1, 2, 10, 0.5, 0.02); pipe(m, 2, 2, 3, 10, 0.5, 0.02);
    if (fitting) p1.fittings = [{ model: 'K', value: 100, qty: 1 }];
    control(m, 3, 1, 's', { method: 'forward' });
    return simulate(m);
  };
  const qs = [line(false, 'craneFt'), line(true, 'craneFt'), line(false, 'none')].map((r) => [...r.series.pipes[1].Q].map((x) => +(x * 1e3).toFixed(5)));
  check('item 25 a valve and a fitting of K 100 at 508.2 → 507 → 508.2 kPa(a) come back to 79.19934 L/s (58.74298 L/s at 507 kPa(a)); without the correction 73.17515 L/s',
    qs.every((x) => x[0] === 79.19934 && x[2] === 79.19934 && x[3] === 79.19934) && qs[0][1] === 58.74298 && qs[1][1] === 58.74298 && qs[2][1] === 73.17515, JSON.stringify(qs));
}
{
  // item 1: an adiabatic start that stalls at a step of nothing goes on to the other guess at once (a valve of K 0.2 by
  // a pipe of 0.1 m hung the recalculation for more than 25 s at 500 iterations)
  const flow = (K) => {
    const m = line3(300, 200, { type: 'valve', lossModel: 'K', K }, 'adiabatic');
    m.solution.time.on = false;
    m.pipes[1].length = q(0.1, 'm');
    const t0 = Date.now(), r = PumpIt.solver.run(M.effective(m, 'base'));
    return [r.ok && r.converged ? r.pipes[1].m : NaN, Date.now() - t0];
  };
  const a = flow(0.2), b = flow(0);
  check('item 1 adiabatic air 300 → 200 kPa(a) through a valve of K 0.2 by a pipe of 0.1 m: 3.439604 kg/s within 5 s at 500 iterations; with K 0 3.550012 kg/s',
    near(a[0], 3.439604, 1e-5) && near(b[0], 3.550012, 1e-5) && a[1] < 5000 && b[1] < 5000, `${a[0]} kg/s in ${a[1]} ms, ${b[0]} kg/s in ${b[1]} ms`);
}
{
  // item 2: a lossless valve open by K 0 has no Cv wherever the junction sits on the line; a valve with a finite Cv
  // above the limit still fires
  const run = (L1, L2, K) => {
    const m = line3(300, 230, { type: 'valve', lossModel: 'K', K }, 'isothermal');
    m.pipes[0].length = q(L1, 'm'); m.pipes[1].length = q(L2, 'm');
    m.junctions[0].time = timeData('P', 'single', [{ q: 'cv', obj: 'j:2', op: '>', value: q(100, '') }], [table([0, 1], [300, 245], 's', 'kPa(a)')], { interp: 'step' });
    const r = simulate(m);
    return [started(r, 1).map((e) => e.t).join(), [...r.series.pipes[1].m].map((x) => +x.toFixed(6))];
  };
  const res = [[6, 14], [10, 10], [8, 12]].map(([a, b]) => run(a, b, 0)), ctl = run(10, 10, 1);
  check('item 2 a valve of K 0 between pipes of 6 + 14, 10 + 10 and 8 + 12 m: no Cv, no start, 2.410010 kg/s to 3 s (a Cv of 3.7·10⁶ cut it to 1.111819 kg/s); K 1 (a finite Cv above 100) starts at 0 s',
    res.every(([t, ms]) => t === '' && ms.every((x) => near(x, 2.41001, 1e-5))) && ctl[0] === '0', JSON.stringify(res.concat([ctl])));
}
{
  // item 3: the static pressures on both sides of a plain junction of a uniform line are the same reading
  const run = (L1, L2, op, v, flip, gas = 'isothermal') => {
    const m = line3(300, 200, { type: 'branch' }, gas);
    m.pipes[0].length = q(L1, 'm'); m.pipes[1].length = q(L2, 'm');
    const c = flip ? { q: 'pStatic', obj: 'p:2', end: 'in', obj2: 'p:1', end2: 'out', op, value: q(v, 'Pa') } : { q: 'pStatic', obj: 'p:1', end: 'out', obj2: 'p:2', end2: 'in', op, value: q(v, 'Pa') };
    m.junctions[0].time = timeData('P', 'single', [c], [table([0, 1], [300, 220], 's', 'kPa(a)')], { interp: 'step' });
    const r = simulate(m);
    return [started(r, 1).map((e) => e.t).join(), r.series.pipes[1].m[3]];
  };
  const none = [[5, 6], [1, 10], [10, 1]].flatMap(([a, b]) => [run(a, b, '>', 0, false), run(a, b, '>', 0, true)]).concat([run(10, 10, '>', 0, false, 'adiabatic')]);
  const ge = [run(1, 10, '>=', 0, false), run(10, 1, '>=', 0, true)], real = run(5, 6, '>', -1, false);
  check('item 3 out of P1 less into P2 > 0 Pa at 5 + 6, 1 + 10 and 10 + 1 m, either way, and adiabatic at 10 + 10 m: no start, 3.314865 kg/s (it fired at 1 + 10 m, 1.583225 kg/s); ≥ 0 Pa and > −1 Pa fire',
    none.slice(0, 6).every(([t, mm]) => t === '' && near(mm, 3.314865, 1e-5)) && none[6][0] === '' && ge.every(([t]) => t === '0') && real[0] === '0', JSON.stringify(none.concat(ge, [real])));
}
{
  // item 18: a compressor held at a suction of 499 kPa(a) reads 499 kPa(a) at its inlet, whatever the length of the
  // pipe after it
  const run = (L2, op, v, clock) => {
    const m = line3(500, 600, { type: 'pump', state: 'on', mode: 'controlSuction', setP: q(499, 'kPa(a)'), etaGas: 75, speed: 100, nPumps: 1,
      curve: { x: [0, 0.1, 0.2], y: [10000, 8000, 3000], xUnit: 'm³/s', yUnit: 'm', fit: '2' } }, 'adiabatic');
    m.pipes[1].length = q(L2, 'm');
    m.junctions[0].time = clock ? timeData('P', 'time', [], [table([0, 1], [500, 520], 's', 'kPa(a)')], { interp: 'step' })
      : timeData('P', 'single', [{ q: 'pStatic', obj: 'j:2', end: 'in', op, value: q(v, 'kPa(a)') }], [table([0, 1], [500, 520], 's', 'kPa(a)')], { interp: 'step' });
    const r = simulate(m);
    return [clock ? 'clock' : started(r, 1).map((e) => e.t).join(), r.series.pumps[2].Q[3] * 1e3];
  };
  const fire = [run(30, '>=', 499), run(10, '>=', 499)], clock = [run(30, '', 0, true), run(10, '', 0, true)], not = [run(30, '<', 499), run(10, '<', 499), run(10, '>=', 499.01)];
  check('item 18 suction held at 499 kPa(a): ≥ 499 kPa(a) at its inlet fires at 0 s after pipes of 30 and 10 m, as by the clock (381.186 L/s; 84.192 L/s at 10 m); < 499 and ≥ 499.01 never',
    fire.every(([t], i) => t === '0' && near(fire[i][1], clock[i][1], 1e-6)) && near(clock[1][1], 381.186, 1e-3) && not.every(([t]) => t === ''), JSON.stringify(fire.concat(clock, not)));
}
{
  // item 19: the flow of a machine and its volume flow meet the same limit alike
  const run = (qn, op, v) => {
    const m = line3(500, 600, { type: 'pump', state: 'on', mode: 'fixedFlow', fixedFlow: q(20, 'L/s'), etaGas: 75, nPumps: 1 }, 'isothermal');
    m.junctions[0].time = timeData('P', 'single', [{ q: qn, obj: 'j:2', op, value: q(v, 'L/s') }], [table([0, 1], [500, 300], 's', 'kPa(a)')], { interp: 'step' });
    const r = simulate(m);
    return started(r, 1).map((e) => e.t).join();
  };
  const res = ['flowVol', 'pumpFlow'].map((x) => [run(x, '>=', 20), run(x, '<', 20), run(x, '>=', 19.99), run(x, '>=', 20.01), run(x, '<', 20.01)]);
  check('item 19 a compressor at a fixed 20 L/s: its volume flow and its pump flow ≥ 20 L/s both fire at 0 s, < 20 L/s neither (the pump flow did the opposite); 19.99 and 20.01 L/s stay apart',
    res.every((x) => x.join('|') === '0||0||0'), JSON.stringify(res));
}
{
  // item 21: a line between two equal pressures is at rest, and a flow above zero never starts its table
  const run = (qn, op, swap, P1 = 500) => {
    const m = line3(P1, 500, { type: 'valve', lossModel: 'K', K: 1 });
    if (swap) { for (const p of m.pipes) M.swapEnds(p); }
    const unit = qn === 'flowMass' ? 'kg/s' : qn === 'flowVol' ? 'L/s' : 'm/s';
    m.junctions[0].time = timeData('P', 'single', [{ q: qn, obj: 'p:1', op, value: q(0, unit) }], [table([0, 1], [P1, 600], 's', 'kPa(a)')], { interp: 'step' });
    const r = simulate(m);
    return [started(r, 1).map((e) => e.t).join(), r.series.pipes[1].Q[1] * 1e3];
  };
  const rest = ['flowMass', 'flowVol', 'velocity'].flatMap((x) => [run(x, '>', false), run(x, '<', true)]), real = run('flowMass', '>', false, 501);
  check('item 21 500 → 500 kPa(a) through a valve: flow above zero (mass, volume, velocity) and below zero with the pipes reversed never start (it started at 0 s and drew 49.67 L/s at 1 s); at 501 kPa(a) the table starts',
    rest.every(([t, Q]) => t === '' && Math.abs(Q) < 1e-9) && real[0] === '0' && real[1] > 17, JSON.stringify(rest.concat([real])));
}
{
  // item 13: the inlet of an exit valve in reverse flow reads the static pressure of the end of its pipe, steady and in
  // time
  const run = (obj, lim) => {
    const m = base();
    junction(m, 'pressure', 1, { elevation: q(0, 'm'), P: q(1000, 'kPa(a)'), ptype: 'stagnation' });
    junction(m, 'exitvalve', 2, { elevation: q(0, 'm'), Pout: q(1200, 'kPa(a)'), lossModel: 'K', K: 1,
      time: timeData('K', 'single', [{ q: 'pStatic', obj, end: obj[0] === 'p' ? 'out' : 'in', op: '>', value: q(lim, 'kPa(a)') }], [table([0, 1], [1, 200], 's', '')], { interp: 'step' }) });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02);
    control(m, 3, 1, 's', { method: 'forward' });
    const r = simulate(m), s = PumpIt.solver.run(M.effective(m, 'base'));
    return [started(r, 2).map((e) => e.t).join(), s.junctions[2].Pin / 1e3, s.pipes[1].Pout / 1e3];
  };
  const res = [run('p:1', 1185), run('j:2', 1185), run('p:1', 1180), run('j:2', 1180)];
  check('item 13 an exit valve drawing back 34.278 L/s: its inlet reads 1180.952 kPa(a), the end of its pipe (1190.476 before), and > 1185 kPa(a) fires on neither, > 1180 kPa(a) on both',
    res.map((x) => x[0]).join('|') === '||0|0' && res.every((x) => near(x[1], x[2], 1e-9) && near(x[1], 1180.952, 1e-3)), JSON.stringify(res));
}

// Own review of e5b265d: a line at rest between two equal pressures (a given f, no slope at zero flow) was left at
// 6·10⁻⁹ kg/s, and a table started by a flow above zero started at 0 s
{
  const res = [['flowMass', 'kg/s'], ['flowVol', 'L/s'], ['velocity', 'm/s']].map(([qn, unit]) => {
    const m = line3(500, 500, { type: 'branch' });
    m.junctions[0].time = timeData('P', 'single', [{ q: qn, obj: 'p:1', op: '>', value: q(0, unit) }], [table([0, 1], [500, 600], 's', 'kPa(a)')], { interp: 'step' });
    const r = simulate(m);
    return started(r, 1).length + ':' + at(r, 'pipes', 1, 'm', 3);
  });
  check('own review of e5b265d a flow above zero does not start a table on a line at rest between equal pressures (by mass, volume and velocity)',
    res.every((x) => x === '0:0'), res.join(' '));
}

// Own review of 5c9c0b5 (G-57): two vessels joined by a vertical pipe of 1000 m settle with the implicit method at a
// tight tolerance. The column at rest differed from the one the march reaches (1.3·10⁻⁸ of the pressure), so near rest the
// pipe found no flux, and the run stopped at 30 s
{
  const m = base();
  m.system.regime = 'compressible';
  m.system.gasMode = 'isothermal';
  m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(293.15, 'K') });
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(1000, 'kPa(a)'), vessel: { model: 'finite', volume: q(5, 'm³') } });
  junction(m, 'reservoir', 2, { elevation: q(1000, 'm'), liquidElev: q(1000, 'm'), surfP: q(850, 'kPa(a)'), vessel: { model: 'finite', volume: q(5, 'm³') } });
  pipe(m, 1, 1, 2, 1000, 0.1, 0.02);
  control(m, 40, 10, 's', { method: 'implicit', relTol: 1e-11 });
  let r = null, err = '';
  try { r = simulate(m); } catch (e) { err = e.message; }
  // at rest the upper vessel holds the column of the march over the lower one, (1 − a)/(1 + a) a step over 100 steps,
  // within the band of tiny drives (10⁻⁹ of the pressure; the exact column is 1.3·10⁻⁸ away)
  const a = 9.80665 * 1000 / (2 * 100 * (8314.462618 / 28.9647) * 293.15);
  const P1 = r && at(r, 'tanks', 1, 'Pv', 40), P2 = r && at(r, 'tanks', 2, 'Pv', 40);
  check('own review of 5c9c0b5 two isothermal vessels 1000 m apart settle with the implicit method at a relative tolerance of 1e-11 (it stopped at 30 s), at rest in the column of the pipe',
    !!r && Math.abs(at(r, 'pipes', 1, 'm', 40)) <= 1e-9 && rel(P2, P1 * Math.pow((1 - a) / (1 + a), 100)) < 1e-9,
    err || (P1 / 1e3).toFixed(6) + ' and ' + (P2 / 1e3).toFixed(6) + ' kPa(a), ' + at(r, 'pipes', 1, 'm', 40).toExponential(2) + ' kg/s');
}

// Own review of 5c9c0b5 (G-62): the first states of a step cut a part off. The states are searched as in a steady run,
// and only the parts that no states supply are left without supply: they were left out at once, and the withdrawals
// after a check valve closed by its first review (liquid), or after valves left in control (gas), were not supplied from
// the first step on, where the steady run supplied them
{
  const rough = (m, list) => {
    for (const [id, a, b, L, D] of list) {
      const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.material = { kind: 'user' }; p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p);
    }
  };
  const at0 = (z, more) => Object.assign({ elevation: q(z, 'm') }, more);
  const cv = (setP, setQ, unit, more) => Object.assign({ setP: q(setP, 'kPa(g)'), setQ: q(setQ, unit), setDP: q(50, 'kPa'), alwaysControl: false }, more);
  // liquid: two reservoirs, a control valve, a sustaining valve, two check valves and three withdrawals
  const ml = base();
  for (const [id, z, top] of [[1, 31, 33], [2, 5, 7]]) junction(ml, 'reservoir', id, at0(z, { liquidElev: q(top, 'm'), surfP: q(0, 'kPa(g)') }));
  for (const [id, z] of [[3, 18], [4, 26], [5, 29], [6, 16], [7, 12]]) junction(ml, 'branch', id, at0(z));
  junction(ml, 'control', 8, at0(26, cv(546, 30, 'm³/h', { basis: 'stagnation', failAction: 'closed' })));
  junction(ml, 'check', 9, at0(20, { dPopen: q(0, 'kPa') }));
  junction(ml, 'check', 10, at0(17, { vClose: q(0.05, 'm/s'), dPopen: q(0, 'kPa') }));
  junction(ml, 'control', 11, at0(2, cv(560, 21, 'm³/h', { ctype: 'PSV', kOpen: 2 })));
  for (const [id, z, Q] of [[12, 26, 25], [13, 12, 24], [14, 18, 7]]) junction(ml, 'flow', id, at0(z, { Q: q(Q, 'm³/h') }));
  rough(ml, [[1, 5, 8, 271, 0.1], [2, 8, 4, 104, 0.05], [3, 5, 7, 484, 0.2], [4, 3, 9, 130, 0.08], [5, 9, 4, 288, 0.1], [6, 5, 1, 434, 0.2], [7, 2, 10, 118, 0.05], [8, 10, 3, 189, 0.1],
    [9, 7, 6, 196, 0.2], [10, 6, 4, 252, 0.15], [11, 2, 11, 369, 0.15], [12, 11, 1, 197, 0.08], [13, 4, 12, 293, 0.1], [14, 7, 13, 70, 0.15], [15, 3, 14, 234, 0.1]]);
  // gas: two supplies, five control valves and three withdrawals, the first states cutting three parts off
  const mg = base();
  Object.assign(mg.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
  for (const [id, z, P] of [[1, 31, 576], [2, 5, 638]]) junction(mg, 'reservoir', id, at0(z, { liquidElev: q(z + 2, 'm'), surfP: q(P, 'kPa(g)') }));
  for (const [id, z] of [[3, 18], [4, 26], [5, 29], [6, 16], [7, 12]]) junction(mg, 'branch', id, at0(z));
  junction(mg, 'control', 8, at0(26, cv(365, 432, 'kg/h', { ctype: 'PSV', basis: 'stagnation', failAction: 'closed' })));
  junction(mg, 'control', 9, at0(20, cv(456, 146, 'kg/h', { ctype: 'PRV', kOpen: 0.5, failAction: 'closed' })));
  junction(mg, 'control', 10, at0(3, cv(344, 425, 'kg/h', { ctype: 'PSV' })));
  junction(mg, 'control', 11, at0(3, cv(649, 111, 'kg/h', { ctype: 'FCV', basis: 'stagnation', kOpen: 2, failAction: 'closed' })));
  junction(mg, 'control', 12, at0(8, cv(400, 420, 'kg/h', { ctype: 'PRV' })));
  for (const [id, z, Q] of [[13, 29, 309], [14, 12, 271], [15, 16, 296]]) junction(mg, 'flow', id, at0(z, { Q: q(Q, 'kg/h') }));
  rough(mg, [[1, 5, 8, 271, 0.1], [2, 8, 4, 104, 0.05], [3, 5, 7, 484, 0.2], [4, 3, 9, 207, 0.1], [5, 9, 4, 171, 0.2], [6, 1, 10, 189, 0.1], [7, 10, 3, 175, 0.05],
    [8, 5, 11, 303, 0.15], [9, 11, 2, 435, 0.05], [10, 2, 12, 421, 0.1], [11, 12, 6, 274, 0.1], [12, 5, 13, 166, 0.08], [13, 7, 14, 274, 0.2], [14, 6, 15, 12, 0.08]]);
  const res = [[ml, [12, 13, 14]], [mg, [13, 14, 15]]].map(([m, wd]) => {
    control(m, 600, 300, 's');
    const st = PumpIt.solver.run(M.effective(m, 'base'));
    let r = null, err = '';
    try { r = simulate(m); } catch (e) { err = e.message; }
    const same = !!r && st.ok && wd.every((id) => rel(at(r, 'junctions', id, 'm', 0), st.junctions[id].m) < 1e-9 && st.junctions[id].m > 0)
      && Object.keys(st.pipes).every((id) => Math.abs(at(r, 'pipes', +id, 'm', 0) - st.pipes[id].m) <= 1e-9 * Math.max(1e-3, Math.abs(st.pipes[id].m)));
    return { same, unsup: r ? events(r, 'core.time.log.demand.unsupplied').map((e) => e.obj) : [], err };
  });
  check('own review of 5c9c0b5 the first step of a time run whose first states cut parts off is the steady solution, its withdrawals supplied, liquid and gas (they were left without supply)',
    res.every((x) => x.same && !x.unsup.length), res.map((x) => x.err || (x.same ? 'same' : 'differs') + (x.unsup.length ? ', unsupplied ' + x.unsup.join(' ') : '')).join(' | '));
}

// Own review of 5c9c0b5 (G-66): a gas vessel filling to its balance through pipes whose ends hold gas at two
// temperatures comes to rest (the step where its flow reversed did not converge)
{
  const m = base();
  Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
  const z = (v, more) => Object.assign({ elevation: q(v, 'm') }, more);
  // a vessel of 1.38 m³ at 211 kPa(g) (its reference at 48 m) filled from a supply at 292 kPa(g) (9 m) through pipes
  // down to 7 m and up to 24 m; another vessel, behind a PRV that stays closed, does not take part
  junction(m, 'reservoir', 1, z(18, { liquidElev: q(20, 'm'), surfP: q(337, 'kPa(g)'), vessel: { model: 'finite', volume: q(3.76, 'm³') } }));
  junction(m, 'reservoir', 2, z(46, { liquidElev: q(48, 'm'), surfP: q(211, 'kPa(g)'), vessel: { model: 'finite', volume: q(1.38, 'm³') } }));
  junction(m, 'branch', 3, z(7)); junction(m, 'branch', 4, z(24));
  junction(m, 'control', 5, z(18, { ctype: 'PRV', setP: q(132, 'kPa(g)'), failAction: 'open' }));
  junction(m, 'pressure', 6, z(9, { P: q(292, 'kPa(g)'), ptype: 'stagnation' }));
  for (const [id, a, b, L, D, eps] of [[1, 3, 2, 340, 0.08, 0.046], [2, 1, 5, 150, 0.1, 0.046], [3, 5, 2, 430, 0.1, 0.046], [4, 3, 4, 401, 0.2, 0.26], [5, 4, 6, 291, 0.05, 0.046]]) {
    const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.friction = { model: 'roughness', eps: q(eps, 'mm') }; m.pipes.push(p);
  }
  control(m, 30, 0.5);
  let r = null, err = '';
  try { r = simulate(m); } catch (e) { err = e.message; }
  const n = r ? r.times.length - 1 : 0;
  check('own review of 5c9c0b5 a gas vessel filling to its balance comes to rest, the run going on to its end (the step where its flow reversed did not converge, 12.5 s)',
    !!r && Math.abs(r.times[n] - 30) < 1e-9 && at(r, 'pipes', 1, 'm', 10) > 0.02 && Math.abs(at(r, 'pipes', 1, 'm', 30)) < 1e-9 && Math.abs(at(r, 'tanks', 2, 'Pv', 30) - at(r, 'tanks', 2, 'Pv', 20)) < 1e-6,
    err || (r ? `P1 ${at(r, 'pipes', 1, 'm', 10).toExponential(3)} kg/s at 10 s, ${at(r, 'pipes', 1, 'm', 30).toExponential(3)} at 30 s, vessel ${(at(r, 'tanks', 2, 'Pv', 30) / 1e3).toFixed(4)} kPa(a)` : ''));
}

// Own review of 5c9c0b5 (the device loop): a tank filled by a source of its own past the head that two pumps in
// parallel give at no flow, each pump with its own check valve or followed by one. The pumps shut and the run goes on to
// its end (the steady state of the step where they shut did not converge, 648 s)
{
  const res = [[true, 'forward', 0.15], [true, 'central', 0.15], [false, 'forward', 0.25]].map(([own, method, D]) => {
    const m = base();
    const z = (more) => Object.assign({ elevation: q(0, 'm') }, more);
    junction(m, 'reservoir', 1, z({ liquidElev: q(2, 'm'), surfP: q(0, 'kPa(g)') }));
    junction(m, 'reservoir', 2, z({ liquidElev: q(20, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 47, 2) }));
    junction(m, 'flow', 7, z({ Q: q(40, 'm³/h'), dir: 'in' }));
    junction(m, 'branch', 3, z()); junction(m, 'branch', 4, z());
    const links = [[1, 3, 100], [4, 2, 100], [7, 2, 10]];
    for (const p of [10, 11]) {
      junction(m, 'pump', p, z({ mode: 'curve', speed: 100, nPumps: 1, state: 'on', noReverse: own, curve: { x: [0, 50, 100], y: [30, 27, 18], xUnit: 'm³/h', yUnit: 'm', fit: '2' } }));
      if (own) links.push([3, p, 2], [p, 4, 2]);
      else {
        junction(m, 'check', p + 10, z({ lossModel: 'K', K: 2 })); junction(m, 'branch', p + 20, z());
        links.push([3, p, 2], [p, p + 20, 2], [p + 20, p + 10, 2], [p + 10, 4, 2]);
      }
    }
    links.forEach(([a, b, L], i) => {
      const p = M.newPipe(i + 1, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p);
    });
    control(m, 4320, 216, 's', { method });
    let r = null, err = '';
    try { r = simulate(m); } catch (e) { err = e.message.slice(0, 90); }
    const ms = r ? [10, 11].map((p) => [...r.series.pumps[p].m]) : [];
    const n = r ? r.times.length - 1 : 0;
    return { tag: (own ? 'own check valves ' : 'check valves after ') + method, err, ok: !!r && Math.abs(r.times[n] - 4320) < 1e-9 && ms.every((x) => x[0] > 1 && Math.abs(x[n]) < 1e-9 && Math.min(...x) > -1e-6),
      detail: err || ms.map((x) => `start ${x[0].toFixed(3)}, least ${Math.min(...x).toExponential(2)}, end ${x[n].toExponential(2)} kg/s`).join('; ') };
  });
  check('own review of 5c9c0b5 a tank filled past the head of two pumps in parallel at no flow: the pumps shut, none backwards, and the run reaches its end (it stopped at 648 s)',
    res.every((x) => x.ok), res.map((x) => x.tag + ': ' + x.detail).join(' | '));
}

// Own reviews of e5b265d and 5c9c0b5 (TODO): exact events at the rounding of a step end, the datum of a relative level,
// the cautions of swings, the forward steps of the implicit and central methods, a choked withdrawal
console.log('\nOwn reviews of e5b265d and 5c9c0b5: rounding of events, relative levels, swings, fallbacks, choking');
const airIn = (m, mode, T = 300) => {
  m.system.regime = 'compressible';
  m.system.gasMode = mode;
  m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'air', Z: 1, T: q(T, 'K') });
};
const vessel = (m, id, P, V) => junction(m, 'reservoir', id, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(P, 'kPa(a)'), vessel: { model: 'finite', volume: q(V, 'm³') } });
const tried = (m) => { try { return { r: simulate(m), err: '' }; } catch (e) { return { r: null, err: e.message }; } };
const said = (r, re) => !!r && r.warnings.some((w) => re.test(w.text));
{
  // an exact event within the rounding of the start or the end of a step falls on it: a level limit 3·10⁻¹² m above the
  // level of a step start, or above or below that of a step end, added a step of 3·10⁻¹² s (crossing() did not snap)
  const mk = (cut) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(100, 'm'), liquidElev: q(100.1, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(100, 20, 1) });
    junction(m, 'flow', 2, { elevation: q(100, 'm'), Q: q(1, 'm³/s'), dir: 'in',
      time: timeData('Q', 'single', [{ q: 'tankLevel', obj: 'j:1', op: '>=', value: q(cut, 'm') }], [table([0, 100], [0, 0], 's', 'm³/s')], { interp: 'step' }) });
    pipe(m, 1, 2, 1, 10, 1, 0.02);
    control(m, 5, 1, 's', { method: 'forward', exactEvents: true });
    return m;
  };
  const res = [0.1 + 3e-12, 2.1 + 3e-12, 2.1 - 3e-12].map((cut) => {
    const { r, err } = tried(mk(cut));
    return r ? [...r.times].join(' ') + ' @' + events(r, 'core.time.log.table.started').map((e) => e.t).join(',') : err;
  });
  check('an exact event within the rounding of a step start or end falls on it, with no step of its own (a step of 3·10⁻¹² s)',
    res.join(' | ') === '0 1 2 3 4 5 @0 | 0 1 2 3 4 5 @2 | 0 1 2 3 4 5 @2', res.join(' | '));
}
{
  // a relative level table of an infinite reservoir is a percentage of its depth above its elevation: 90 % of a level
  // 3 m above it falls 0.3 m at any datum (the same reservoir 100 m higher fell 10.3 m)
  const flow = (z) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(z, 'm'), liquidElev: q(z + 3, 'm'), surfP: q(0, 'kPa(g)'),
      time: timeData('level', 'time', [], [table([0, 10], [100, 90], 's', '%')], { basis: 'relative' }) });
    junction(m, 'reservoir', 2, { elevation: q(z, 'm'), liquidElev: q(z + 1, 'm'), surfP: q(0, 'kPa(g)') });
    pipe(m, 1, 1, 2, 100, 0.1, 0.02);
    control(m, 10, 5, 's', { method: 'forward' });
    const { r, err } = tried(m);
    return r ? at(r, 'pipes', 1, 'Q', 10) : err;
  };
  // at 10 s the drive is 0.9·3 − 1 = 1.7 m over 100 m of 100 mm with f 0.02 alone
  const Qx = Math.PI * 0.01 / 4 * Math.sqrt(2 * 9.80665 * 1.7 * 0.1 / (0.02 * 100));
  const Qs = [0, 100, -50].map(flow);
  check('a relative level of an infinite reservoir is a share of its depth above its elevation: the same flow at elevations 0, 100 and −50 m',
    Qs.every((x) => typeof x === 'number' && rel(x, Qx) < 1e-9), Qs.join(' ') + ' against ' + Qx);
}
{
  // two adiabatic vessels of 1 and 2 m³ at 1000 and 200 kPa(a) through 20 m of 50 mm: with the forward method at 1 s the
  // flow reverses at every step near their balance, each swing mixing the gas (438 and 481 kPa(a) at 60 s), and a caution
  // tells it; the implicit method settles at the balance, P·V of both kept, 1400/3 kPa(a) (it stopped at 22 s, its
  // iterations taking steps within the rounding of the states)
  const mk = (method) => {
    const m = base();
    airIn(m, 'adiabatic');
    vessel(m, 1, 1000, 1);
    vessel(m, 2, 200, 2);
    const p = pipe(m, 1, 1, 2, 20, 0.05, 0.02);
    p.friction = { model: 'roughness', eps: q(0.046, 'mm') };
    control(m, 60, 1, 's', { method });
    return m;
  };
  const f = tried(mk('forward')), i = tried(mk('implicit'));
  const swung = (r) => (r ? r.warnings.filter((w) => /its flow changes direction at every step/.test(w.text)).length : -1);
  const P1 = i.r && at(i.r, 'tanks', 1, 'Pv', 60), P2 = i.r && at(i.r, 'tanks', 2, 'Pv', 60);
  check('the forward method of two gas vessels swinging past their balance has a caution for each; the implicit method settles at 1400/3 kPa(a) with none',
    swung(f.r) === 2 && swung(i.r) === 0 && rel(P1, 1400e3 / 3) < 1e-4 && rel(P2, 1400e3 / 3) < 1e-4,
    (f.err || swung(f.r)) + ' · ' + (i.err || (P1 / 1e3).toFixed(3) + ' and ' + (P2 / 1e3).toFixed(3) + ' kPa(a)'));
}
{
  // three isothermal vessels, a PRV fully open between the first two: at steps of 1 s the PRV closes against the flow
  // that passes the balance and opens at the next step, and a caution names it; the implicit method runs on to the
  // balance of the three, 360 kPa(a), where it stopped at 22 s after 10000 iterations at one state
  const mk = (method) => {
    const m = base();
    airIn(m, 'isothermal');
    vessel(m, 1, 1000, 1);
    vessel(m, 2, 200, 2);
    vessel(m, 4, 200, 2);
    junction(m, 'control', 3, { elevation: q(0, 'm'), ctype: 'PRV', basis: 'static', setP: q(2000, 'kPa(g)'), alwaysControl: false, kOpen: 0.5, failAction: 'open', special: 'none', char: 'none' });
    pipe(m, 1, 1, 3, 10, 0.05, 0.02);
    pipe(m, 2, 3, 2, 10, 0.05, 0.02);
    pipe(m, 3, 2, 4, 100, 0.05, 0.02);
    control(m, 60, 1, 's', { method });
    return m;
  };
  const f = tried(mk('forward')), i = tried(mk('implicit'));
  const Ps = i.r ? [1, 2, 4].map((id) => at(i.r, 'tanks', id, 'Pv', 60)) : [];
  check('a PRV between gas vessels that closes and opens at nearly every step has a caution that names it',
    said(f.r, /J3 changes its state at nearly every step/), f.err || f.r.warnings.map((w) => w.text.slice(0, 50)).join(' | '));
  check('the implicit method runs on to the balance of the three vessels, 360 kPa(a) (it stopped at 22 s)',
    Ps.length === 3 && Ps.every((P) => rel(P, 360e3) < 1e-3),
    i.err || Ps.map((P) => (P / 1e3).toFixed(2)).join(' ') + ' kPa(a)');
}
{
  // the central method of the tanks near the balance of a closed tank (9.7 m², gas at 350 kPa(a), n = 1.4) with a
  // reservoir at 100 kPa(g) through 15 m of 150 mm: the end level went round two values, the pipe carrying flows of
  // opposite signs by turns, and the run stopped after 10000 iterations at 330 to 360 s for steps of 10, 20 and 40 s.
  // The balance: P0·(10/(20 − h))^1.4 + ρ·g·h = (100 + 101.325) kPa + ρ·g·10
  const misfit = (h) => 350e3 * Math.pow(10 / (20 - h), 1.4) + 9806.65 * h - (201325 + 98066.5);
  let lo = 0, hi = 15;
  for (let k = 0; k < 200; k++) { const mid = (lo + hi) / 2; if ((misfit(mid) > 0) === (misfit(lo) > 0)) lo = mid; else hi = mid; }
  const balance = (lo + hi) / 2;
  const res = [10, 20, 40].map((dt) => {
    const m = base();
    junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(248.675, 'kPa(g)'),
      tank: tank(0, 20, 9.7, { model: 'closed', gas: { n: 1.4, pMax: q(null, 'kPa(a)'), pMin: q(null, 'kPa(a)') } }) });
    junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(100, 'kPa(g)') });
    pipe(m, 1, 1, 2, 15, 0.15, 0.02);
    control(m, 600, dt, 's', { method: 'central' });
    const { r, err } = tried(m);
    return r ? { h: at(r, 'tanks', 1, 'h', 600), fw: said(r, /central method found no level/) } : { err };
  });
  check('the central method settles a closed tank at its balance with a reservoir through a short wide pipe, steps of 10, 20 and 40 s (it stopped at 330 to 360 s)',
    res.every((x) => !x.err && !x.fw && Math.abs(x.h - balance) < 5e-3), res.map((x) => x.err || x.h.toFixed(4) + (x.fw ? ' forward' : '')).join(' ') + ' against ' + balance.toFixed(4) + ' m');
}
{
  // the central method where two pumps whose fitted curve rises from no flow shut within a step (a tank fed past their
  // head at no flow by a source of its own): the end level went round two values, the pumps running at one and shut at
  // the other, and the run stopped after all of its iterations (here 300)
  const m = base();
  const J = (type, id, props) => junction(m, type, id, Object.assign({ elevation: q(0, 'm') }, props));
  const P = (a, b, L) => { const p = pipe(m, m.pipes.length + 1, a, b, L, 0.1, 0.02); p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; };
  J('reservoir', 1, { liquidElev: q(2, 'm'), surfP: q(0, 'kPa(g)') });
  J('reservoir', 2, { liquidElev: q(15.2, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 35, 2) });
  J('flow', 7, { Q: q(40, 'm³/h'), dir: 'in' });
  J('branch', 3, {});
  J('branch', 4, {});
  P(1, 3, 100); P(4, 2, 100); P(7, 2, 10);
  for (const k of [0, 1]) {
    J('pump', 10 + k, { mode: 'curve', speed: 100, nPumps: 1, state: 'on', curve: { x: [0, 62, 124], y: [22, 17.6, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' } });
    J('check', 20 + k, { lossModel: 'K', K: 2 });
    J('branch', 30 + k, {});
    P(3, 10 + k, 2); P(10 + k, 30 + k, 2); P(30 + k, 20 + k, 2); P(20 + k, 4, 2);
  }
  control(m, 3168, 53, 's', { method: 'central', maxIter: 300 });
  const { r, err } = tried(m);
  const last = r ? r.times.length - 1 : -1;
  check('the central method runs on where two pumps whose fitted curve rises from no flow shut within a step, the tank filled and the pumps shut at the end (it stopped at 901 s)',
    !!r && r.times[last] === 3168 && r.series.tanks[2].h[last] === 35 && r.series.pumps[10].m[last] === 0 && r.series.pumps[11].m[last] === 0
      && [...r.series.pumps[10].m].every((x) => x >= -1e-6),
    err || r.series.tanks[2].h[last] + ' m');
}
{
  // a gas withdrawal that rises past what its line passes at the speed of sound stops the run with a message that names
  // the pipe and the withdrawal (it read "did not converge in 500 iterations"): 62.5 kPa(a), 426 m of 80 mm, 300 to
  // 400 kg/h in 10 s
  const m = base();
  airIn(m, 'isothermal');
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(62.5, 'kPa(a)') });
  junction(m, 'flow', 2, { elevation: q(0, 'm'), Q: q(300, 'kg/h'), dir: 'out', time: timeData('Q', 'time', [], [table([0, 10], [300, 400], 's', 'kg/h')]) });
  const p = pipe(m, 1, 1, 2, 426, 0.08, 0.02);
  p.friction = { model: 'roughness', eps: q(0.046, 'mm') };
  control(m, 10, 1, 's', { method: 'forward' });
  const r = TM.run(M.effective(m, 'base'));
  const msg = r.stopped ? r.stopped.errors.join(' ') : '';
  check('a gas withdrawal past what its choked line passes stops the run with a message naming the pipe and the withdrawal',
    !!r.stopped && r.stopped.t === 6 && /through P1 at the speed of sound, at most [0-9.]+ kg\/s, is less than the [0-9.]+ kg\/s drawn beyond at J2/.test(msg), msg || 'ran');
}

console.log('\nOwn review of 6d47b58: the totals of a step the central or the implicit method takes as the forward one');
{
  // a step the central or the implicit method cannot balance is taken as the forward method takes it, from the flows of the
  // step before: its interval counts with those flows. With the flows of the step itself the totals did not close: the
  // pump moved 23.392 m³ where 23.705 m³ left one tank for the other, and a vessel lost 1.1006 kg of air and delivered 1.0900 kg
  const m = base();
  junction(m, 'reservoir', 1, { elevation: q(0, 'm'), liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 20, 3) });
  junction(m, 'reservoir', 2, { elevation: q(0, 'm'), liquidElev: q(2, 'm'), surfP: q(0, 'kPa(g)'), tank: tank(0, 20, 5) });
  junction(m, 'pump', 3, { elevation: q(0, 'm'), mode: 'curve', speed: 100, nPumps: 1, state: 'on', curve: { x: [0, 40, 80], y: [20, 16, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' } });
  pipe(m, 1, 1, 3, 50, 0.1, 0.02); pipe(m, 2, 3, 2, 50, 0.1, 0.02);
  control(m, 1200, 60, 's', { method: 'central', maxIter: 1 });
  const r = simulate(m), T = r.totals.tanks, moved = T[1].V0 - T[1].Vf;
  check('central method taken forward: the volume pumped is the one that left the tank, and the balances close',
    said(r, /central method found no level/) && Math.abs(r.totals.pumps[3].V - moved) <= 1e-9 * moved && Math.abs(T[1].closure) <= 1e-9 * moved && Math.abs(T[2].closure) <= 1e-9 * moved,
    r.totals.pumps[3].V.toFixed(6) + ' m³ pumped, ' + moved.toFixed(6) + ' m³ moved');
  const g = blowdown('isothermal', 1, 10);
  Object.assign(g.solution.time, { method: 'implicit', maxIter: 1 });
  const rg = simulate(g), o = rg.totals.tanks[1];
  check('implicit method taken forward: the mass delivered is the one the vessel lost',
    said(rg, /implicit method of the gas vessels found no state/) && Math.abs(o.closure) <= 1e-12 * o.M0 && Math.abs(o.Mout - (o.M0 - o.Mf)) <= 1e-12 * o.M0,
    o.Mout.toFixed(6) + ' kg delivered, ' + (o.M0 - o.Mf).toFixed(6) + ' kg lost');
}

console.log(`\n${pass} checks passed, ${fail} failed`);
if (fail) process.exitCode = 1;
