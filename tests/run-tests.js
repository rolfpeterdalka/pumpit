// Verification suite of the calculation core. Usage: node tests/run-tests.js
// Each case compares the network solver with an independent solution (analytical or by bisection).
const { loadCore } = require('./load-core');

const PumpIt = loadCore('en'); // some checks read texts of the results (valve states, warnings)
const { model: M, solver: S, hyd: H, units: U, fluids: F } = PumpIt;
const q = M.q;

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log('  ok   ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ' + detail : '')); }
}
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);
const bisect = (f, a, b) => { let fa = f(a); for (let i = 0; i < 200; i++) { const m = (a + b) / 2, fm = f(m); if ((fm > 0) === (fa > 0)) { a = m; fa = fm; } else b = m; } return (a + b) / 2; };

function solveOk(m, sid = 'base') {
  const eff = M.effective(m, sid);
  const v = M.validate(eff);
  if (!v.ok) throw new Error('Invalid model: ' + JSON.stringify([...v.undef]));
  const r = S.run(eff);
  if (!r.ok) throw new Error('Failed: ' + r.errors.join('; '));
  return r;
}

console.log('\nProperties and correlations');
{
  check('water ρ at 20 °C (Kell) ≈ 998.21 kg/m³', rel(F.waterDensity(20), 998.21) < 2e-4, F.waterDensity(20).toFixed(3));
  check('water μ at 20 °C (IAPWS 2008) ≈ 1.0016 mPa·s', rel(F.waterViscosity(20), 1.0016e-3) < 5e-4, (F.waterViscosity(20) * 1e3).toFixed(4));
  // the verification values of the IAPWS 2008 release (table 4), and the low temperatures where Vogel was 3 % off
  check('water μ by IAPWS 2008: its verification values', rel(F.viscosityIAPWS(298.15, 998), 889.7351e-6) < 1e-8 && rel(F.viscosityIAPWS(298.15, 1200), 1437.649467e-6) < 1e-8 && rel(F.viscosityIAPWS(373.15, 1000), 307.883622e-6) < 1e-8);
  check('water μ at 0 °C ≈ 1.7914 mPa·s', rel(F.waterViscosity(0), 1.7914e-3) < 1e-3, (F.waterViscosity(0) * 1e3).toFixed(4));
  check('Psat at 100 °C (IF97) = 101.418 kPa', rel(F.waterVaporPressure(100), 101418) < 1e-4, F.waterVaporPressure(100).toFixed(1));
  check('Psat at 20 °C (IF97) ≈ 2.339 kPa', rel(F.waterVaporPressure(20), 2339.2) < 1e-3, F.waterVaporPressure(20).toFixed(1));
  // original form of Colebrook: direct check of the implicit equation
  const f = H.colebrook(1e5, 1e-4);
  const resid = 1 / Math.sqrt(f) - (1.14 - 2 * Math.log10(1e-4 + 9.35 / (1e5 * Math.sqrt(f))));
  check('Colebrook (1.14 / 9.35) satisfies the equation', Math.abs(resid) < 1e-12, 'f = ' + f.toFixed(6));
  check('Crane f_T, 2" sch 40 ≈ 0.019', Math.abs(H.craneFT(0.0525) - 0.019) < 0.0006, H.craneFT(0.0525).toFixed(4));
  check('Continuous transition at Re = 4000', rel(H.frictionFactor(4000, 1e-4), H.frictionFactor(4000.0001, 1e-4)) < 1e-6);
  check('Conversion gpm → m³/s', rel(U.toSI(100, 'gpm', 'volFlow'), 6.30902e-3) < 1e-5);
  check('Conversion bar(g) → absolute Pa', U.toSI(1, 'bar(g)', 'pressure', { patm: 101325 }) === 201325);
  check('Conversion °F → K', rel(U.toSI(212, '°F', 'temperature'), 373.15) < 1e-12);
  // the Convert value command of the inspector: flows within a family need no density, pressures need the ambient
  // pressure only between gauge and absolute units, and what is missing is named
  check('Convert 15 m → 15000 mm', rel(U.convert(15, 'm', 'mm', 'length'), 15000) < 1e-12);
  check('Convert 20 °C → 68 °F', rel(U.convert(20, '°C', '°F', 'temperature'), 68) < 1e-12);
  check('Convert m³/h → L/s without a density', U.convertNeeds('m³/h', 'L/s', 'flow', {}) === null && rel(U.convert(36, 'm³/h', 'L/s', 'flow'), 10) < 1e-12);
  check('Convert m³/h → kg/s needs the density', U.convertNeeds('m³/h', 'kg/s', 'flow', {}) === 'rho' && rel(U.convert(36, 'm³/h', 'kg/s', 'flow', { rho: 1000 }), 10) < 1e-12);
  check('Convert Nm³/h → kg/h needs the normal density', U.convertNeeds('Nm³/h', 'kg/h', 'flow', {}) === 'rhoN' && rel(U.convert(100, 'Nm³/h', 'kg/h', 'flow', { rhoN: 1.293 }), 129.3) < 1e-12);
  check('Convert bar(g) → bar(a) needs the ambient pressure', U.convertNeeds('bar(g)', 'bar(a)', 'pressure', {}) === 'patm' && rel(U.convert(1, 'bar(g)', 'bar(a)', 'pressure', { patm: 101325 }), 2.01325) < 1e-12);
  check('Convert bar(g) → kPa(g) without it', U.convertNeeds('bar(g)', 'kPa(g)', 'pressure', {}) === null && rel(U.convert(1, 'bar(g)', 'kPa(g)', 'pressure', {}), 100) < 1e-12);
  const c = H.polyfit([0, 1, 2, 3], [5, 3, -3, -13], 2);
  check('Exact polynomial fit (5 − 2x²)', Math.abs(c[0] - 5) < 1e-9 && Math.abs(c[1]) < 1e-9 && Math.abs(c[2] + 2) < 1e-9);
  // points far from zero: the fit is made in t = (x − x0) / s, so an order 4 through 5 points still passes through them
  // (fitted in x itself, the powers of 100 left 3.6 m between the curve and the point at 100.4 m³/h)
  const far = [100, 100.2, 100.4, 100.6, 100.8].map((v) => v / 3600), farH = [60, 59, 44, 43, 42];
  const fc = H.makeCurve(far, farH, '4');
  check('Order 4 fit of points far from zero passes through them', far.every((x, i) => Math.abs(H.evalCurve(fc, x) - farH[i]) < 1e-6));
  check('Coefficients in x of a scaled fit', rel(H.polyval(H.polyfit([10, 20, 30], [1, 4, 9], 2), 25), 6.25) < 1e-12);
}

console.log('\nSingle pipe between reservoirs (Darcy + Colebrook)');
{
  const m = M.newModel();
  m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(30, 'm'), elevation: q(0, 'm') }));
  m.junctions.push(Object.assign(M.newJunction('reservoir', 2, 100, 0), { liquidElev: q(10, 'm'), elevation: q(0, 'm') }));
  const p = M.newPipe(1, 1, 2);
  p.length = q(800, 'm'); p.geometry.d = q(150, 'mm'); p.friction.eps = q(0.05, 'mm');
  m.pipes.push(p);
  const r = solveOk(m);
  const fl = F.evaluate(m.system);
  const D = 0.15, L = 800, g = 9.80665, eps = 0.05e-3;
  const V = bisect((V) => { const Re = fl.rho * V * D / fl.mu; return H.frictionFactor(Re, eps / D) * L / D * V * V / 2 - g * 20; }, 0.01, 20);
  check('Velocity equals the analytical solution', rel(r.pipes[1].V, V) < 1e-7, `${r.pipes[1].V.toFixed(6)} × ${V.toFixed(6)} m/s`);
  check('Converged', r.converged, r.iterations + ' iterations');
  // entrance and exit losses are not automatic: P0 at the pipe end = tank P0 + ρg(z_surface − z_end)
  const P0exp = r.patm + fl.rho * g * 30;
  check('P0 at the upstream end = P_surface + ρg·h', rel(r.pipes[1].P0in, P0exp) < 1e-9);
}

console.log('\nReservoir connections by elevation and by depth');
{
  // two tanks and one pipe; r1 and r2 add to the tanks (surfaces at 30 m and 10 m, bottoms at 0 m)
  const build = (r1 = {}, r2 = {}) => {
    const m = M.newModel();
    m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(30, 'm'), elevation: q(0, 'm') }, r1));
    m.junctions.push(Object.assign(M.newJunction('reservoir', 2, 100, 0), { liquidElev: q(10, 'm'), elevation: q(0, 'm') }, r2));
    const p = M.newPipe(1, 1, 2);
    p.length = q(800, 'm'); p.geometry.d = q(150, 'mm'); p.friction.eps = q(0.05, 'mm');
    m.pipes.push(p);
    return m;
  };
  const fl = F.evaluate(M.newModel().system);
  const g = 9.80665, D = 0.15, L = 800, eps = 0.05e-3;
  const P0at = (r, h) => r.patm + fl.rho * g * h; // stagnation pressure h metres under a surface at the atmospheric pressure
  const byElev = (z) => ({ pipeK: { 1: { kOut: 0, kIn: 0, elev: q(z, 'm') } } });
  const byDepth = (d, unit = 'm') => ({ connBy: 'depth', pipeK: { 1: { kOut: 0, kIn: 0, depth: q(d, unit) } } });
  const rE = solveOk(build(byElev(20))), rD = solveOk(build(byDepth(10)));
  check('A depth of 10 m under a surface at 30 m = an elevation of 20 m', rel(rD.pipes[1].m, rE.pipes[1].m) < 1e-12 && rel(rD.pipes[1].P0in, rE.pipes[1].P0in) < 1e-12);
  check('P0 at the connection = P_surface + ρg·depth', rel(rD.pipes[1].P0in, P0at(rD, 10)) < 1e-9);
  check('A depth in feet', rel(solveOk(build(byDepth(10 / 0.3048, 'ft'))).pipes[1].P0in, P0at(rD, 10)) < 1e-9);
  // the level 5 m higher: a depth goes with the surface, an elevation stays where it is
  const up = { liquidElev: q(35, 'm') };
  const rE2 = solveOk(build(Object.assign(byElev(20), up))), rD2 = solveOk(build(Object.assign(byDepth(10), up)));
  check('A higher level: the depth stays 10 m, the elevation 20 m', rel(rD2.pipes[1].P0in, P0at(rD2, 10)) < 1e-9 && rel(rE2.pipes[1].P0in, P0at(rE2, 15)) < 1e-9);
  // a blank cell is the bottom, and only the field of the reference in use counts
  const rB = solveOk(build({ connBy: 'depth', pipeK: { 1: { kOut: 0, kIn: 0, elev: q(20, 'm') } } }));
  check('By depth, a pipe without one connects at the bottom (its elevation is not used)', rel(rB.pipes[1].P0in, P0at(rB, 30)) < 1e-9);
  // a negative depth is above the surface: the pipe discharges in free fall, from 12 m. The jet leaves at the pressure of
  // the gas over the liquid, its static pressure, so its kinetic energy is lost too: the exit K of 0 counts as 1 (review
  // of a952425: the jet left at the stagnation pressure of the tank, with the friction alone)
  const rF = solveOk(build({}, { connBy: 'depth', pipeK: { 1: { kOut: 0, kIn: 0, depth: q(-2, 'm') } } }));
  const V = bisect((V) => { const Re = fl.rho * V * D / fl.mu; return (H.frictionFactor(Re, eps / D) * L / D + 1) * V * V / 2 - g * 18; }, 0.01, 20);
  check('A negative depth discharges in free fall above the surface', rel(rF.pipes[1].V, V) < 1e-7 && rel(rF.pipes[1].Pout, rF.patm) < 1e-9 && rel(rF.pipes[1].P0out, rF.patm + fl.rho * V * V / 2) < 1e-9, `${rF.pipes[1].V.toFixed(6)} × ${V.toFixed(6)} m/s, static ${rF.pipes[1].Pout.toFixed(3)} Pa`);
  check('… as the same elevation does', rel(solveOk(build({}, byElev(12))).pipes[1].m, rF.pipes[1].m) < 1e-12);
}

console.log('\nHazen-Williams');
{
  const m = M.newModel();
  m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(25, 'm') }));
  m.junctions.push(Object.assign(M.newJunction('reservoir', 2, 100, 0), { liquidElev: q(5, 'm') }));
  const p = M.newPipe(1, 1, 2);
  p.length = q(1000, 'm'); p.geometry.d = q(200, 'mm'); p.friction = { model: 'hw', C: 120 };
  m.pipes.push(p);
  const r = solveOk(m);
  // V = k·C·R^0.63·S^0.54 with S = Δz/L (ρ g h = ρ g0 h with standard gravity)
  const V = H.HW_K * 120 * Math.pow(0.05, 0.63) * Math.pow(20 / 1000, 0.54);
  check('Velocity = classic formula', rel(r.pipes[1].V, V) < 1e-7, `${r.pipes[1].V.toFixed(6)} × ${V.toFixed(6)} m/s`);
}

console.log('\nPump × system (intersection by bisection)');
{
  const m = M.newModel();
  m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(2, 'm') }));
  m.junctions.push(Object.assign(M.newJunction('pump', 2, 0, 0), { mode: 'curve',
    curve: { x: [0, 0.01, 0.02, 0.03], y: [40, 39, 36, 31], xUnit: 'm³/s', yUnit: 'm', fit: '2' },
  }));
  m.junctions.push(Object.assign(M.newJunction('reservoir', 3, 0, 0), { liquidElev: q(22, 'm') }));
  const p1 = M.newPipe(1, 1, 2); p1.length = q(10, 'm'); p1.geometry.d = q(100, 'mm');
  const p2 = M.newPipe(2, 2, 3); p2.length = q(400, 'm'); p2.geometry.d = q(100, 'mm');
  m.pipes.push(p1, p2);
  const r = solveOk(m);
  const fl = F.evaluate(m.system);
  const a = H.polyfit([0, 0.01, 0.02, 0.03], [40, 39, 36, 31], 2);
  const loss = (Q, L) => { const V = Q / (Math.PI * 0.01 / 4); const Re = fl.rho * V * 0.1 / fl.mu; return H.frictionFactor(Re, 0.046e-3 / 0.1) * L / 0.1 * V * V / (2 * 9.80665); };
  const Q = bisect((Q) => H.polyval(a, Q) - 20 - loss(Q, 10) - loss(Q, 400), 1e-6, 0.05);
  check('Flow at the operating point', rel(r.pumps[2].Q, Q) < 1e-7, `${(r.pumps[2].Q * 3600).toFixed(4)} × ${(Q * 3600).toFixed(4)} m³/h`);
  check('Pump head = curve at the point', rel(r.pumps[2].dH, H.polyval(a, Q)) < 1e-6);
  // affinity laws: at 80 % speed, H(Q) = s²·H1(Q/s)
  m.junctions[1].speed = 80;
  const r2 = solveOk(m);
  const Q2 = bisect((Q) => 0.64 * H.polyval(a, Q / 0.8) - 20 - loss(Q, 10) - loss(Q, 400), 1e-6, 0.05);
  check('Affinity at 80 % speed', rel(r2.pumps[2].Q, Q2) < 1e-7);
  // system curve
  const sc = S.systemCurve(M.effective(m, 'base'), 2, 8);
  const [Qs, Hs] = sc.sys[4];
  check('System curve = static head + losses', rel(Hs, 20 + loss(Qs, 10) + loss(Qs, 400)) < 1e-6);
}

console.log('\nThree reservoirs (mass and energy balance)');
{
  const r = solveOk(PumpIt.examples.get('threeRes').build());
  const sum = r.pipes[1].m - r.pipes[2].m - r.pipes[3].m;
  check('Continuity at the junction', Math.abs(sum) < 1e-9 * r.pipes[1].m, `ΣQ = ${sum.toExponential(2)} kg/s`);
  check('Flow from A to C', r.pipes[1].m > 0 && r.pipes[3].m > 0);
  const P0j = r.junctions[4].P0in;
  check('Consistent pressures at the pipe ends', rel(r.pipes[1].P0out, P0j) < 1e-12 && rel(r.pipes[2].P0in, P0j) < 1e-12);
}

console.log('\nLooped network (Hazen-Williams)');
{
  const m = PumpIt.examples.get('loop').build();
  const r = solveOk(m);
  const demand = 175 / 3600 * r.fluid.rho;
  check('Reservoir outflow = sum of the demands', rel(r.pipes[1].m, demand) < 1e-8);
  // loop N2-N3-N6-N5: the head losses add up to zero
  const dh = (id) => r.pipes[id].P0in - r.pipes[id].P0out + r.fluid.rho * r.g * (r.pipes[id].zin - r.pipes[id].zout);
  const loop = dh(2) + dh(7) - dh(5) - dh(4);
  check('Energy closes around the loop', Math.abs(loop) < 1e-3, `${loop.toExponential(2)} Pa`);
  check('No mass imbalance warnings', !r.warnings.some((w) => /imbalance/.test(w.text)));
}

console.log('\nPressure-reducing valve and scenarios');
{
  const m = PumpIt.examples.get('prv').build();
  const r = solveOk(m);
  const Ps = r.pipes[2].Pin - r.patm;
  check('PRV keeps 3 kgf/cm²(g) static downstream', Math.abs(Ps - 3 * 98066.5) < 1, `${(Ps / 98066.5).toFixed(6)} kgf/cm²(g)`);
  check('State: controlling', r.valves[2].state === 'controlling');
  const r2 = solveOk(m, 's1');
  check('Peak: the PRV goes fully open', r2.valves[2].state === 'fully open', r2.valves[2].state);
  check('Peak: imposed flow respected', rel(r2.pipes[2].Q * 3600, 300) < 1e-9);
  // inheritance rule: editing with the inherited value relinks the attribute to the parent
  M.setField(m, 's1', 'j:3', 'Q', q(80, 'm³/h'));
  check('A value equal to the inherited one removes the override', !M.isOverridden(m, 's1', 'j:3', 'Q'));
}

console.log('\nExit valve and controlled flow');
{
  // reservoir → pipe → exit valve with a residual pressure
  const m = M.newModel();
  m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(30, 'm') }));
  m.junctions.push(Object.assign(M.newJunction('exitvalve', 2, 0, 0), { elevation: q(5, 'm'), Pout: q(1, 'kgf/cm²(g)') }));
  const p = M.newPipe(1, 1, 2);
  p.material.kind = 'user'; p.length = q(500, 'm'); p.geometry.d = q(100, 'mm'); p.friction.eps = q(0.05, 'mm');
  m.pipes.push(p);
  const fl = F.evaluate(m.system);
  const g = 9.80665, D = 0.1;
  const Vfor = (K) => bisect((V) => { const Re = fl.rho * V * D / fl.mu; return (H.frictionFactor(Re, 0.05e-3 / D) * 500 / D + K) * fl.rho * V * V / 2 - (fl.rho * g * 25 - 98066.5); }, 0.01, 20);
  const r = solveOk(m);
  check('Stagnation pressure at the outlet = residual (K = 0)', rel(r.pipes[1].P0out - r.patm, 98066.5) < 1e-9);
  check('Flow equals the analytical solution (K = 0)', rel(r.pipes[1].V, Vfor(0)) < 1e-7, `${(r.pipes[1].Q * 3600).toFixed(3)} m³/h`);
  m.junctions[1].K = 2;
  const r2 = solveOk(m);
  check('Flow with a loss in the exit valve (K = 2)', rel(r2.pipes[1].V, Vfor(2)) < 1e-7, `${(r2.pipes[1].Q * 3600).toFixed(3)} m³/h`);
  // FCV between two tanks
  const m2 = M.newModel();
  m2.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(15, 'm') }));
  m2.junctions.push(Object.assign(M.newJunction('control', 2, 0, 0), { ctype: 'FCV', setQ: q(30, 'm³/h') }));
  m2.junctions.push(Object.assign(M.newJunction('reservoir', 3, 0, 0), { liquidElev: q(0, 'm') }));
  m2.pipes.push(Object.assign(M.newPipe(1, 1, 2), { length: q(50, 'm') }), Object.assign(M.newPipe(2, 2, 3), { length: q(50, 'm') }));
  const r3 = solveOk(m2);
  check('FCV imposes the flow', rel(r3.pipes[2].Q * 3600, 30) < 1e-12);
  check('FCV dissipates the excess energy', r3.valves[2].dP > 0);
  // fixed-flow pump: reports the required head and does not use a curve
  const m3 = PumpIt.examples.get('pump').build();
  Object.assign(m3.junctions.find((j) => j.id === 2), { mode: 'fixedFlow', fixedFlow: q(90, 'm³/h'), curve: { x: [], y: [], xUnit: 'm³/h', yUnit: 'm', fit: '2' } });
  const r4 = solveOk(m3);
  check('Fixed-flow pump needs no curve', rel(r4.pumps[2].Q * 3600, 90) < 1e-12 && r4.pumps[2].dH > 22, `${r4.pumps[2].dH.toFixed(3)} m`);
}

console.log('\nSprinklers');
{
  const r = solveOk(PumpIt.examples.get('sprinkler').build());
  const k = U.toSI(80, 'L/min/bar½', 'kfactor');
  const j = r.junctions[3];
  // Q = K·√ΔP for water (reference density 1000 kg/m³)
  const Qexp = k * Math.sqrt(j.dP) * Math.sqrt(1000 / r.fluid.rho);
  check('Sprinkler flow = K·√ΔP', rel(j.Q, Qexp) < 1e-9, `${(j.Q * 60000).toFixed(2)} L/min`);
}

console.log('\nLaminar correction of K in older models');
{
  // the names held by models saved until 19 October 2026 open as the current ones, also in a child scenario; an
  // unknown name goes back to the default
  const m = PumpIt.examples.get('pump').build();
  m.system.laminarK = 'improvedAtkf';
  m.scenarios.list.push({ id: 'old', name: 'Old', parent: 'base', overrides: { 'sys|laminarK': 'atkf' }, notes: '' });
  M.normalizeRegime(m);
  check('Old names read as craneFt and pipeFt', m.system.laminarK === 'craneFt' && m.scenarios.list.find((s) => s.id === 'old').overrides['sys|laminarK'] === 'pipeFt');
  m.system.laminarK = 'other';
  M.normalizeRegime(m);
  check('An unknown laminar correction goes back to the default', m.system.laminarK === 'craneFt');
}

console.log('\nPipe catalogues (docs/pipe-library.md)');
{
  const D = PumpIt.data;
  const dims = (kind, nps, sch) => D.pipeDims({ kind, nps: String(nps), sch });
  // the bore of carbon steel, (OD − 2·wall)·25.4 to 0.0001 mm
  const steelOk = D.B3610.every((r) => D.SCHEDULES.every((s, k) => Math.abs(dims('steel', r[0], s).id - (r[1] - 2 * r[2 + k]) * 25.4) < 5e-5));
  check('Carbon steel: bores of ASME B36.10M (4" Sch 40 102.26 mm as before, 8" Sch 80 193.68 mm)', steelOk && dims('steel', '4', '40').id === 102.2604
    && +dims('steel', '8', '80').id.toFixed(2) === 193.68);
  // inside diameters (in) of table 4.B.1 of the Hydraulic Institute, ASME B36.19M-2018
  const ss = [['1/8', '10S', 0.307], ['1/2', '5S', 0.71], ['2', '40S', 2.067], ['3 1/2', '80S', 3.364], ['4', '10S', 4.26], ['8', '10S', 8.329], ['12', '5S', 12.438], ['24', '80S', 23], ['30', '10S', 29.376]];
  check('Stainless steel: inside diameters of ASME B36.19M', ss.every(([n, s, id]) => Math.abs(dims('stainless', n, s).id - id * 25.4) < 1e-9));
  check('Stainless steel: schedules the standard does not have', dims('stainless', '1/4', '5S') === null && dims('stainless', '30', '80S') === null && D.pipeSeries('stainless', '22').join() === '5S,10S');
  // published walls: ISO 4437 and EN 12201-2 tables, SINAPI items of NBR 15561, PE 100 datasheets
  const pe = [[20, '11', 2], [32, '11', 3], [32, '17', 2], [75, '11', 6.8], [90, '17', 5.4], [110, '17', 6.6], [110, '11', 10], [125, '17', 7.4], [200, '17', 11.9], [250, '17', 14.8], [250, '11', 22.7], [280, '11', 25.4], [450, '11', 40.9], [560, '11', 50.8], [710, '11', 64.5]];
  check('HDPE: published walls', pe.every(([d, s, w]) => dims('hdpe', d, s).wall === w));
  // the universal wall table of ISO 4065: exact S of the R10 series, e rounded to 0.01 mm and then up to 0.1 mm, 2.0 mm
  // at least, 3.0 mm for 32 mm SDR 11; a series starts at 1.8 mm
  const R10 = { 41: 13, 33: 12, 26: 11, 21: 10, 17: 9, 13.6: 8, 11: 7, 9: 6, 7.4: 5 };
  const iso4065 = (d, sdr) => {
    const raw = d / (2 * 10 ** (R10[sdr] / 10) + 1);
    return raw < 1.8 ? null : d === 32 && sdr === '11' ? 3 : Math.max(Math.ceil(Math.round(raw * 100) / 10) / 10, 2);
  };
  const cells = D.HDPE.flatMap((row) => D.HDPE_SDRS.map((s, i) => [row[0], s, row[1 + i]]));
  const off = cells.filter(([d, s, w]) => w !== iso4065(d, s));
  check('HDPE: every wall follows ISO 4065', off.length === 0, `${cells.length} cells` + (off.length ? `, differ: ${off.map((c) => c.join(' ')).join('; ')}` : ''));
  check('HDPE: bore OD − 2e, nominal pressures of PE 100 and PE 80', dims('hdpe', 110, '11').id === 90 && dims('hdpe', 20, '17') === null
    && D.pipePN({ kind: 'hdpe', sch: '11', grade: 'PE100' }) === 16 && D.pipePN({ kind: 'hdpe', sch: '11', grade: 'PE80' }) === 12.5);
  // ductile iron: e = K(0.5 + 0.001 DN) with 5 mm (K7) and 6 mm (K9) at least, lining of NBR 7675:2022
  const di = (dn, cls) => dims('ductile', dn, cls);
  check('Ductile iron K9: 6.0, 6.3, 6.8, 7.2 and 15.3 mm', [[80, 6], [200, 6.3], [250, 6.8], [300, 7.2], [1200, 15.3]].every(([dn, e]) => di(dn, 'K9').wall === e));
  check('Ductile iron K7: 5.0 mm at least, 5.6 at DN 300, 6.0 at DN 350', di(150, 'K7').wall === 5 && di(300, 'K7').wall === 5.6 && di(350, 'K7').wall === 6);
  check('Ductile iron: bore DE − 2e − 2·lining (DN 100: 100.0, DN 400: 402.8, DN 1200: 1212.4 mm)', di(100, 'K9').id === 100 && di(400, 'K9').id === 402.8 && di(1200, 'K9').id === 1212.4);
  // every definition is complete, with a default pipe the catalogue has; larger sizes have larger outside diameters;
  // heavier series (in the order of each catalogue but carbon steel's) have smaller bores
  let ok = true;
  for (const kind of D.PIPE_KINDS) {
    const c = D.pipeCatalog(kind), dft = c.defaults;
    if (!(c.eps > 0) || !c.system || !c.seriesKind || !c.digits || !dims(kind, dft.nps, dft.sch) || (c.grades && !c.grades[dft.grade])) ok = false;
    let od = 0;
    for (const n of D.pipeSizes(kind)) {
      const ds = D.pipeSeries(kind, n).map((s) => dims(kind, n, s));
      if (!ds.length || !(ds[0].od > od) || ds.some((d) => !(d.id > 0 && d.wall > 0))) ok = false;
      if (kind !== 'steel' && ds.some((d, i) => i && !(d.id < ds[i - 1].id))) ok = false;
      od = ds[0].od;
    }
  }
  check('Every catalogue: a complete definition, sizes in order, positive walls and bores', ok);
  // a new material: the size whose bore is nearest, or the same NPS; a series the size lacks becomes the nearest one
  const fit = (m, o) => JSON.stringify(D.fitMaterial(m, o));
  check('Changing the material keeps a similar bore', fit({ kind: 'hdpe', nps: '4', sch: '40' }, { refId: 102.26, resize: true }) === '{"kind":"hdpe","nps":"125","sch":"11","grade":"PE100"}'
    && fit({ kind: 'ductile', nps: '4', sch: '40' }, { refId: 102.26, resize: true }) === '{"kind":"ductile","nps":"100","sch":"K9"}'
    && fit({ kind: 'stainless', nps: '4', sch: '40' }, { refId: 102.26 }) === '{"kind":"stainless","nps":"4","sch":"10S"}');
  check('A series the size lacks becomes the nearest one', fit({ kind: 'stainless', nps: '1/4', sch: '5S' }) === '{"kind":"stainless","nps":"1/4","sch":"10S"}'
    && fit({ kind: 'hdpe', nps: '20', sch: '17', grade: 'PE80' }) === '{"kind":"hdpe","nps":"20","sch":"11","grade":"PE80"}');
}

console.log('\nEvery example');
for (const ex of PumpIt.examples.EXAMPLES) {
  const m = ex.build();
  for (const s of m.scenarios.list) {
    const r = solveOk(m, s.id);
    check(`${ex.name} [${s.name}] converges`, r.converged, `${r.iterations} it., ${r.warnings.length} warnings`);
  }
}

// Review of 6c4f0fa, item 4: an efficiency curve fitted above 100 % between valid points gives no shaft power and a
// warning; linear interpolation follows the points; points outside 0 to 100 % stay pending in the checklist, and a
// control without a speed leaves the efficiency unknown
console.log('\nThe efficiency of a pump stays within 0 to 100 %');
{
  const ex = () => PumpIt.examples.get('pump').build();
  const withEff = (y, fit) => { const m = ex(); m.junctions.find((j) => j.id === 2).eff = { x: [0, 40, 80, 120], y, xUnit: 'm³/h', fit }; return m; };
  const r2 = solveOk(withEff([0, 85, 98, 99], '2'));
  const p2 = r2.pumps[2], w2 = r2.warnings.filter((w) => w.obj === 'j:2');
  check('order 2: 101.93 % at 111.36 m³/h, no shaft power, one warning that names the fit', Math.abs(p2.eta * 100 - 101.930) < 1e-3 && Math.abs(p2.Q * 3600 - 111.36) < 5e-3
    && Number.isNaN(p2.Pshaft) && p2.etaInvalid && w2.length === 1 && w2[0].level === 'warning' && w2[0].text.includes('101.93%') && w2[0].text.includes('fit'), JSON.stringify(w2.map((w) => w.text)));
  const rx = solveOk(withEff([0, 85, 98, 99], 'xy'));
  check('linear interpolation: 98.784 % and 11.150 kW, no warning', Math.abs(rx.pumps[2].eta * 100 - 98.784) < 1e-3 && Math.abs(rx.pumps[2].Pshaft / 1000 - 11.150) < 5e-4
    && !rx.pumps[2].etaInvalid && !rx.warnings.some((w) => w.obj === 'j:2'));
  const pending = (m) => { const v = M.validate(M.effective(m, 'base')); return !v.ok && (v.undef.get('j:2') || []).includes(PumpIt.i18n.t('junctions.pump.check.effRange')); };
  check('points of 120 % stay pending in the checklist', pending(withEff([120, 120, 120, 120], '2')));
  check('0 % only at zero flow; a negative point or 0 % at a flow stay pending', !pending(withEff([0, 85, 98, 99], '2')) && pending(withEff([5, 0, 98, 99], '2')) && pending(withEff([-1, 85, 98, 99], '2')));
  const fixed = withEff([120, 120, 120, 120], '2'); fixed.junctions.find((j) => j.id === 2).mode = 'fixedFlow';
  check('a liquid pump at a fixed flow does not read the curve: not pending', !pending(fixed));
  // a flow control that cannot reach its flow, even at 300 %: no speed, so no efficiency and no shaft power
  const far = ex(); Object.assign(far.junctions.find((j) => j.id === 2), { mode: 'controlFlow', setQ: q(2000, 'm³/h') });
  const rf = S.run(M.effective(far, 'base'));
  const pf = rf.pumps && rf.pumps[2];
  check('a control without a speed: efficiency and shaft power not available, with a warning', !!pf && Number.isNaN(pf.speed) && Number.isNaN(pf.eta) && Number.isNaN(pf.Pshaft) && pf.etaInvalid
    && rf.warnings.some((w) => w.obj === 'j:2' && w.text.includes('without the speed')), pf ? `${pf.speed} ${pf.eta}` : JSON.stringify(rf.errors));
}

// Review of aca2807, case 3: a vapour pressure in a gauge unit is the same absolute pressure, with the ambient pressure of
// the scenario
console.log('\nReview of aca2807, case 3: a gauge vapour pressure');
{
  const npsh = (pv, patm2) => {
    const m = PumpIt.examples.get('pump').build();
    m.system.fluid = { kind: 'user', name: 'u', rho: q(1000, 'kg/m³'), mu: q(1, 'cP'), pv };
    m.system.patm = q(80, 'kPa(a)');
    let sid = 'base';
    if (patm2) { const s = M.addScenario(m, 'base', 'child'); s.overrides['sys|patm'] = q(patm2, 'kPa(a)'); sid = s.id; }
    const r = solveOk(m, sid);
    return { pv: r.fluid.pv, N: r.pumps[2].NPSHA };
  };
  const a = npsh(q(5, 'kPa(a)')), g = npsh(q(-75, 'kPa(g)'));
  check('5 kPa(a) and −75 kPa(g) with 80 kPa(a): 5000 Pa, the same NPSHA (10.1997 m)', a.pv === 5000 && Math.abs(g.pv - 5000) < 1e-9 && Math.abs(a.N - g.N) < 1e-3 && Math.abs(a.N - 10.1997) < 1e-4, a.N + ' ' + g.N);
  const ca = npsh(q(5, 'kPa(a)'), 90), cg = npsh(q(-85, 'kPa(g)'), 90);
  check('a child at 90 kPa(a): −85 kPa(g) is 5000 Pa, the same NPSHA', Math.abs(cg.pv - 5000) < 1e-9 && Math.abs(ca.N - cg.N) < 1e-3, ca.N + ' ' + cg.N);
}

// Review of aca2807, case 8: a loss at the pipe of a single-node junction is zero or more
console.log('\nReview of aca2807, case 8: a negative loss at a reservoir');
{
  const with_ = (k, type) => {
    const m = PumpIt.examples.get('pump').build();
    if (type) { const j = m.junctions[0]; j.type = type; }
    m.junctions[0].pipeK[1].kOut = k;
    return M.validate(M.effective(m, 'base'));
  };
  const v = with_(-10);
  check('K leaving −10: J1 is pending, the item names P1, the direction and −10', !v.ok && (v.undef.get('j:1') || []).some((x) => x.includes('P1') && x.includes('leaving') && x.includes('-10')), JSON.stringify(v.undef.get('j:1')));
  check('K = 0 and K = 0.5 are accepted', with_(0).ok && with_(0.5).ok);
  const left = PumpIt.examples.get('pump').build(); left.junctions[0].pipeK[9] = { kOut: -10, kIn: 0 };
  check('an entry left by a pipe no longer connected (P9) does not count', M.validate(M.effective(left, 'base')).ok);
  const m = PumpIt.examples.get('pump').build(); m.junctions[0].pipeK[1].kIn = -1;
  check('K arriving below zero too', (M.validate(M.effective(m, 'base')).undef.get('j:1') || []).some((x) => x.includes('arriving')));
  const t = PumpIt.examples.get('pump').build();
  t.junctions.find((j) => j.id === 3).time = { use: true, what: 'K', basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 1], v: [0.14, -1], tUnit: 'h', vUnit: '' }], repeat: false, interp: 'step' };
  t.solution.time.on = true;
  check('a negative K in a table over time still closes a valve', M.validate(M.effective(t, 'base')).ok);
}

// Review of aca2807, case 9: the Reynolds numbers of the transition are above zero and in order
console.log('\nReview of aca2807, case 9: the Reynolds numbers of the transition');
{
  const v = (a, b) => { const m = PumpIt.examples.get('pump').build(); Object.assign(m.system, { reLam: a, reTurb: b }); return M.validate(M.effective(m, 'base')); };
  const item = PumpIt.i18n.t('core.checklist.fluid.reynolds');
  for (const [a, b] of [[300000, 3000], [3000, 3000], [0, 4000], [2300, null]]) {
    const r = v(a, b);
    check(a + ' and ' + b + ': the system is pending', !r.ok && r.items.find((i) => i.key === 'sys').detail.includes(item));
  }
  const saved = PumpIt.examples.get('pump').build(); Object.assign(saved.system, { reLam: 300000, reTurb: 3000 });
  check('the same in a model saved and read again', !M.validate(M.effective(JSON.parse(JSON.stringify(saved)), 'base')).ok);
  const r = solveOk(PumpIt.examples.get('pump').build());
  check('2300 and 4000: P1 turbulent, f = 0.0172402', v(2300, 4000).ok && /turbulent/i.test(r.pipes[1].regime) && Math.abs(r.pipes[1].f - 0.0172402) < 1e-7, r.pipes[1].f);
}

// Review of aca2807, case 10: the Cv of a valve drawn against the flow is that of the loss along the flow
console.log('\nReview of aca2807, case 10: the Cv of a valve drawn against the flow');
{
  const run = (flip, measure) => {
    const m = PumpIt.examples.get('gravity').build();
    Object.assign(m.junctions.find((j) => j.id === 2), { lossModel: 'Cv', Cv: 100 });
    if (flip) for (const p of m.pipes.filter((p) => p.id === 1 || p.id === 2)) [p.up, p.down] = [p.down, p.up];
    return solveOk(m).valves[2];
  };
  const a = run(false), b = run(true);
  check('as drawn and reversed: |Q| 66.471 m³/h and Cv 100, the signs of Q and ΔP kept', Math.abs(a.Q * 3600 - 66.471) < 1e-3 && Math.abs(b.Q * 3600 + 66.471) < 1e-3 && b.dP < 0
    && Math.abs(a.Cv - 100) < 1e-6 && Math.abs(b.Cv - 100) < 1e-6, a.Cv + ' ' + b.Cv);
  check('the effective K too: the same positive K in both orientations', a.K > 0 && Math.abs(a.K - b.K) < 1e-9 * a.K, a.K + ' ' + b.K);
  const JS = PumpIt.junctionTypes.shared;
  check('no flow and no pressure drop: no coefficient', Number.isNaN(JS.flowCv(0, 0, 998)) && Number.isNaN(JS.flowCv(-1, 1000, 998)));
}

console.log('\nReview of 6043c80, bugs 2 to 4: inputs the calculation must refuse');
{
  // the checklist (its messages of the pipe or of the system) and the solver called directly
  const look = (m, sid = 'base') => {
    const e = M.effective(m, sid), v = M.validate(e), r = S.run(e);
    const msgs = [...v.undef.values()].flat().concat(v.items.filter((i) => !i.ok && i.key === 'sys').map((i) => i.detail));
    return { v, r, msgs, text: msgs.join(' | ') + ' || ' + (r.ok ? 'solved' : r.errors.join('; ')) };
  };
  const refused = (o, re) => !o.v.ok && !o.r.ok && o.msgs.some((x) => re.test(x)) && o.r.errors.some((x) => re.test(x) || /P\d+/.test(x));
  // bug 2: one fitting on the suction pipe of the pump example; K 0 and K 10 are the controls of the report
  const fit = (model, value, qty = 1) => { const m = PumpIt.examples.get('pump').build(); m.pipes[0].fittings = [{ model, qty, value }]; return m; };
  const k0 = look(fit('K', 0)), k10 = look(fit('K', 10));
  check('fittings: K 0 and K 10 calculate as in the report (0 and 13.10 kPa, 111.68 and 108.70 m³/h, NPSHA 12.80 and 11.48 m)',
    k0.v.ok && k10.v.ok && k0.r.ok && k10.r.ok && Math.abs(k0.r.pipes[1].dPfit) < 1e-9 && Math.abs(k10.r.pipes[1].dPfit / 1e3 - 13.10) < 0.005
      && Math.abs(k0.r.pipes[1].Q * 3600 - 111.68) < 0.005 && Math.abs(k10.r.pipes[1].Q * 3600 - 108.70) < 0.005
      && Math.abs(k0.r.pumps[2].NPSHA - 12.80) < 0.005 && Math.abs(k10.r.pumps[2].NPSHA - 11.48) < 0.005,
    `${k0.r.pumps[2].NPSHA} ${k10.r.pumps[2].NPSHA}`);
  for (const [model, value] of [['K', -10], ['KfT', -10], ['K', null], ['K', 'abc'], ['K', '5']]) {
    const m = fit(model, value), o = look(m);
    check(`fittings: ${model} = ${JSON.stringify(value)} is refused by the checklist and by the solver, and stays in the model`,
      refused(o, /fitting 1/) && m.pipes[0].fittings[0].value === value, o.text);
  }
  {
    const m = PumpIt.examples.get('pump').build();
    m.pipes[0].fittings = [{ model: 'K', qty: 1, value: 0.5 }, Object.assign({ qty: 1 }, PumpIt.data.FITTINGS.find((x) => x.model === 'KfT'), { value: -10 })];
    const o = look(m);
    check('fittings: the message names the pipe, the row and the fitting', o.v.undef.has('p:1') && o.msgs.some((x) => x.includes('fitting 2 (' + PumpIt.data.fittingName(m.pipes[0].fittings[1]) + '): K/fT is -10')), o.text);
  }
  {
    // the calibrated tee of the .fth importer (F-23): a negative K within the K of the other fittings of the pipe
    const tee = (K) => { const m = PumpIt.examples.get('pump').build(); m.pipes[0].fittings = [{ model: 'K', qty: 1, value: 2, id: 'imported' }, { model: 'K', qty: 1, value: K, id: 'imported-tee' }]; return look(m); };
    const a = tee(-1.5), b = tee(-3);
    check('fittings: a calibrated tee of -1.5 beside K 2 calculates; one of -3 is refused (the sum would be -1)', a.v.ok && a.r.ok && refused(b, /add up to -1/), b.text);
  }
  {
    // a scenario that overrides the fittings: the base calculates, the child is refused
    const m = PumpIt.examples.get('pump').build();
    m.scenarios.list[1].overrides['p:1|fittings'] = [{ model: 'K', qty: 1, value: -10 }];
    const base = look(m, 'base'), child = look(m, 's1');
    check('fittings: a scenario with K -10 is refused while its base calculates', base.v.ok && base.r.ok && refused(child, /fitting 1/), child.text);
  }
  // bug 3: the atmospheric pressure, in both regimes
  const atm = (value, unit, ex = 'pump') => { const m = PumpIt.examples.get(ex).build(); m.system.patm = q(value, unit); return look(m); };
  const okAtm = atm(101.325, 'kPa(a)');
  check('atmosphere: the example of the report (128.63 kPa(a) at the inlet of P1, NPSHA 12.66 m)', okAtm.v.ok && okAtm.r.ok && Math.abs(okAtm.r.pipes[1].Pin / 1e3 - 128.63) < 0.005 && Math.abs(okAtm.r.pumps[2].NPSHA - 12.66) < 0.005,
    `${okAtm.r.pipes[1].Pin} ${okAtm.r.pumps[2].NPSHA}`);
  for (const [v, u, ex] of [[null, 'kPa(a)', 'pump'], [-100, 'kPa(a)', 'pump'], [null, 'bar(g)', 'pump'], [0, 'kPa(a)', 'pump'], ['abc', 'kPa(a)', 'pump'], [null, 'kPa(a)', 'air'], [-100, 'kPa(a)', 'air']]) {
    const o = atm(v, u, ex);
    check(`atmosphere: ${JSON.stringify(v)} ${u} (${ex}) is refused by the checklist and by the solver, no NPSH`, refused(o, /atmospheric pressure/) && !(o.r.pumps && o.r.pumps[2]), o.text);
  }
  {
    // another valid atmosphere, absolute and gauge (a gauge value is relative to the standard atmosphere)
    const a = atm(90, 'kPa(a)'), g = atm(90 - 101.325, 'kPa(g)');
    check('atmosphere: 90 kPa(a) and -11.325 kPa(g) give the same results', a.r.ok && g.r.ok && a.r.patm === 90000 && Math.abs(g.r.patm - 90000) < 1e-9
      && Math.abs(a.r.pumps[2].NPSHA - g.r.pumps[2].NPSHA) < 1e-9 && a.r.pumps[2].NPSHA < okAtm.r.pumps[2].NPSHA, `${a.r.pumps[2].NPSHA} ${g.r.pumps[2].NPSHA}`);
  }
  // bug 4: the friction model
  const fric = (set) => { const m = PumpIt.examples.get('pump').build(); set(m); return look(m); };
  const rough = fric(() => {}), none = fric((m) => { for (const p of m.pipes) p.friction.model = 'frictionless'; });
  check('friction: the controls of the report (111.36 m³/h and 2.31 kPa with roughness; 154.15 m³/h and no loss without friction)',
    rough.r.ok && none.r.ok && Math.abs(rough.r.pipes[1].Q * 3600 - 111.36) < 0.005 && Math.abs(rough.r.pipes[1].dPfric / 1e3 - 2.31) < 0.005
      && Math.abs(none.r.pipes[1].Q * 3600 - 154.15) < 0.005 && none.r.pipes[1].dPfric === 0, `${rough.r.pipes[1].Q * 3600} ${none.r.pipes[1].Q * 3600}`);
  const all = fric((m) => { for (const p of m.pipes) p.friction.model = 'typo'; });
  check('friction: "typo" on every pipe is refused, each pipe named', refused(all, /"typo"/) && all.v.undef.size === 3 && ['P1', 'P2', 'P3'].every((id) => all.r.errors.some((x) => x.includes(id))), all.text);
  const one = fric((m) => { m.pipes[1].friction.model = 'typo'; });
  check('friction: one unknown model among valid pipes names that pipe only', refused(one, /"typo"/) && one.v.undef.size === 1 && one.v.undef.has('p:2') && one.r.errors.length === 1 && one.r.errors[0].includes('P2'), one.text);
  for (const [what, set] of [['no model', (m) => { delete m.pipes[0].friction.model; }], ['a null model', (m) => { m.pipes[0].friction.model = null; }], ['no friction at all', (m) => { delete m.pipes[0].friction; }]]) {
    const o = fric(set);
    check(`friction: ${what} is refused (not a pipe without friction), and the checklist does not fail`, refused(o, /friction model/) && o.v.undef.has('p:1'), o.text);
  }
}

console.log('\nReview of 319654f, bugs 1 and 9: fitted curves that go below zero');
{
  const look = (m, sid = 'base') => {
    const e = M.effective(m, sid), v = M.validate(e), r = S.run(e);
    const msgs = [...v.undef.values()].flat();
    return { v, r, msgs, text: msgs.join(' | ') + ' || ' + (r.ok ? 'solved' : r.errors.join('; ')) };
  };
  // bug 1: the NPSH required of the pump example, three rising points of a catalogue
  const npsh = (curve, set) => {
    const m = PumpIt.examples.get('pump').build(), j = m.junctions.find((x) => x.id === 2);
    j.npshr = Object.assign({ xUnit: 'm³/h', yUnit: 'm' }, curve);
    if (set) set(j);
    return look(m);
  };
  const warns = (o) => (o.r.warnings || []).filter((w) => /NPSH/.test(w.text)).map((w) => w.text);
  const lin = npsh({ x: [0, 200, 210], y: [15, 16, 23], fit: 'xy' }), par = npsh({ x: [0, 200, 210], y: [15, 16, 23], fit: '2' });
  check('NPSHR: linear, 15.56 m required against 12.66 m available, with the warning',
    lin.v.ok && lin.r.ok && Math.abs(lin.r.pumps[2].NPSHR - 15.5568) < 1e-4 && Math.abs(lin.r.pumps[2].NPSHA - 12.6637) < 1e-4 && warns(lin).some((x) => /lower than required \(15\.56 m\)/.test(x)), warns(lin).join(' | '));
  const pp = par.r.pumps[2];
  check('NPSHR: quadratic, the fit gives −17.11 m: no NPSHR (not zero), invalid, the pump and the flow named, no comparison',
    par.v.ok && par.r.ok && Number.isNaN(pp.NPSHR) && pp.npshrInvalid === true && Math.abs(pp.NPSHRfit + 17.111) < 1e-3
      && warns(par).length === 1 && /J2.*-17\.11 m at 111\.36 m³\/h.*not compared/.test(warns(par)[0]), warns(par).join(' | '));
  check('NPSHR: the hydraulics do not depend on the NPSHR curve (same flow and NPSHA as the linear fit)',
    par.r.pumps[2].Q === lin.r.pumps[2].Q && par.r.pumps[2].NPSHA === lin.r.pumps[2].NPSHA && par.r.pipes[1].dP0 === lin.r.pipes[1].dP0);
  const good = npsh({ x: [0, 100, 200], y: [2, 3, 6], fit: '2' }), none = npsh({ x: [], y: [], fit: '2' });
  check('NPSHR: a valid quadratic fit is compared (3.24 m, no warning)', good.r.ok && Math.abs(good.r.pumps[2].NPSHR - 3.2402) < 1e-4 && !good.r.pumps[2].npshrInvalid && warns(good).length === 0, String(good.r.pumps[2].NPSHR));
  check('NPSHR: without the optional curve, no NPSHR and no warning', none.v.ok && none.r.ok && none.r.pumps[2].NPSHR === undefined && !none.r.pumps[2].npshrInvalid && warns(none).length === 0);
  const slow = npsh({ x: [0, 200, 210], y: [15, 16, 23], fit: '2' }, (j) => { j.speed = 80; j.nPumps = 2; });
  check('NPSHR: at 80 % speed with two pumps the curve is read at Q/(N·s) and scaled by s² (−5.88 m at 78.15 m³/h, invalid)',
    slow.r.ok && slow.r.pumps[2].npshrInvalid && Math.abs(slow.r.pumps[2].NPSHRfit - 0.64 * H.evalCurve(H.makeCurve([0, 200, 210].map((x) => x / 3600), [15, 16, 23], '2'), slow.r.pumps[2].Q / 1.6)) < 1e-9 && /-5\.88 m at 78\.15/.test(warns(slow)[0] || ''), warns(slow).join(' | '));
  const stuck = npsh({ x: [50, 50, 50], y: [3, 4, 5], fit: '2' });
  // the checklist refuses a flow given twice (review of e6b8f15); the solver, given it anyway, still calculates
  check('NPSHR: a curve that cannot be fitted is named by the checklist; solved anyway, a warning and no NPSHR, and the pump still calculates (111.36 m³/h)',
    !stuck.v.ok && stuck.msgs.includes('NPSH required curve: the flow 50 m³/h is given twice') && stuck.r.ok && Number.isNaN(stuck.r.pumps[2].NPSHR ?? NaN) && stuck.r.pumps[2].npshrInvalid && Math.abs(stuck.r.pumps[2].Q * 3600 - 111.364) < 1e-3 && warns(stuck).some((x) => /cannot be fitted/.test(x)), stuck.text);
  for (const [what, c] of [['a negative head', { x: [0, 100], y: [-1, 3], fit: 'xy' }], ['a negative flow', { x: [-10, 100], y: [1, 3], fit: 'xy' }], ['a head that is not a number', { x: [0, 100], y: [1, null], fit: 'xy' }], ['fewer heads than flows', { x: [0, 100], y: [1], fit: 'xy' }]]) {
    const o = npsh(c);
    check(`NPSHR points: ${what} is refused by the checklist`, !o.v.ok && o.msgs.some((x) => /NPSH required points/.test(x)), o.text);
  }
  // bug 9: a generic component on a loss curve, between the reservoir of the gravity example and a demand of 50 m³/h
  const generic = (fit, x, y, Q = 50, dir = 'out') => {
    const m = PumpIt.examples.get('gravity').build();
    const c = Object.assign(M.newJunction('generic', 2, 0, 0), { elevation: q(25, 'm'), genModel: 'curve', curve: { x, y, xUnit: 'm³/h', yUnit: 'kPa', fit } });
    const d = Object.assign(M.newJunction('flow', 3, 0, 0), { elevation: q(18, 'm'), Q: q(Q, 'm³/h'), dir });
    m.junctions = [m.junctions[0], c, d];
    return look(m);
  };
  const gl = generic('xy', [0, 100, 110], [0, 10, 50]), gq = generic('2', [0, 100, 110], [0, 10, 50]);
  check('loss curve: linear, 5.00 kPa lost at 50 m³/h', gl.v.ok && gl.r.ok && Math.abs(gl.r.junctions[2].dP - 5000) < 1e-6, String(gl.r.junctions[2].dP));
  check('loss curve: the quadratic fit, a gain from 0 to 97.18 m³/h, is refused by the checklist and by the solver, the component named',
    !gq.v.ok && gq.msgs.some((x) => /gain from 0 to 97\.18 m³\/h/.test(x)) && !gq.r.ok && /J2.*gain from 0 to 97\.18 m³\/h/.test(gq.r.errors[0]), gq.text);
  const gd = generic('2', [0, 50, 100], [0, 2.5, 10]);
  check('loss curve: a dissipative quadratic fit is kept (2.5 kPa at 50 m³/h)', gd.v.ok && gd.r.ok && Math.abs(gd.r.junctions[2].dP - 2500) < 1e-6, String(gd.r.junctions[2].dP));
  const rev = generic('2', [0, 50, 100], [0, 2.5, 10], 50, 'in'), rj = rev.r.junctions[2];
  check('loss curve: reverse flow loses the same 2.5 kPa, Q·(P0in − P0out) ≥ 0 in both directions',
    rev.r.ok && rj.m < 0 && Math.abs(rj.P0in - rj.P0out + 2500) < 1e-6 && rj.m * (rj.P0in - rj.P0out) > 0 && gd.r.junctions[2].m * gd.r.junctions[2].dP > 0, `${rj.m} ${rj.P0in - rj.P0out}`);
  const beyondOk = generic('xy', [0, 50, 100], [0, 5, 4], 150), beyondGain = generic('xy', [0, 50, 100], [0, 5, 4], 400);
  check('loss curve: beyond the last point, still a loss (3 kPa at 150 m³/h), the result stands', beyondOk.v.ok && beyondOk.r.ok && Math.abs(beyondOk.r.junctions[2].dP - 3000) < 1e-6, beyondOk.text);
  check('loss curve: beyond the last point, a gain (−2 kPa at 400 m³/h): no result, the component and the flow named',
    beyondGain.v.ok && !beyondGain.r.ok && /J2: at 400 m³\/h, beyond the last point.*-2\.000 kPa/.test(beyondGain.r.errors[0]), beyondGain.text);
  check('curves: the lowest point of a parabola between its points, and where it is below zero',
    Math.abs(H.curveMin(H.makeCurve([0, 100, 110], [0, 10, 50], '2'), 0, 110).x - 48.59) < 0.01 && Math.abs(H.belowZero(H.makeCurve([0, 100, 110], [0, 10, 50], '2'), 0, 110).to - 97.179) < 1e-3
      && H.belowZero(H.makeCurve([0, 50, 100], [0, 2.5, 10], '2'), 0, 100, 1e-8) === null);
}

console.log('\nReview of 319654f, bugs 2 and 4: vapor pressure below vacuum, repeated ids');
{
  // bug 2: a user liquid in the pump example; the vapor pressure absolute, or gauge with the atmospheric pressure of the scenario
  const liquid = (pv, patm = 100, childPatm) => {
    const m = PumpIt.examples.get('pump').build();
    m.system.patm = q(patm, 'kPa(a)');
    m.system.fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv };
    let sid = 'base';
    if (childPatm) { const c = M.addScenario(m, 'base', 'child'); c.overrides['sys|patm'] = q(childPatm, 'kPa(a)'); sid = c.id; }
    const e = M.effective(m, sid), v = M.validate(e), r = S.run(e);
    const sys = v.items.find((i) => i.key === 'sys');
    return { v, r, sys, text: (sys.detail || '') + ' || ' + (r.ok ? 'solved' : r.errors.join('; ')) };
  };
  const ok80 = liquid(q(80, 'kPa(a)')), neg = liquid(q(-80, 'kPa(a)')), none = liquid(q(null, 'kPa(a)'));
  check('vapor pressure: 80 kPa(a) is accepted (NPSHA 4.59 m at 100 kPa(a))', ok80.v.ok && ok80.r.ok && ok80.r.fluid.pv === 80000 && Math.abs(ok80.r.pumps[2].NPSHA - 4.5913) < 1e-4, ok80.text);
  check('vapor pressure: −80 kPa(a) is refused by the checklist, the field and the absolute value named',
    !neg.v.ok && !neg.sys.ok && /vapor pressure: -80 kPa\(a\) is -80 kPa\(a\), below vacuum/.test(neg.sys.detail), neg.text);
  check('vapor pressure: −80 kPa(a) is refused by the solver', !neg.r.ok && /vapor pressure of -80 kPa\(a\) is -80 kPa\(a\), below vacuum/.test(neg.r.errors[0]), neg.text);
  check('vapor pressure: empty stays unknown (no NPSHA, no refusal)', none.v.ok && none.r.ok && Number.isNaN(none.r.fluid.pv), none.text);
  const g20 = liquid(q(-20, 'kPa(g)')), g20child = liquid(q(-20, 'kPa(g)'), 100, 90);
  check('vapor pressure: −20 kPa(g) at 100 kPa(a) is +80 kPa(a), the same as the absolute value', g20.v.ok && g20.r.ok && Math.abs(g20.r.fluid.pv - 80000) < 1e-9 && Math.abs(g20.r.pumps[2].NPSHA - 4.5913) < 1e-4, g20.text);
  check('vapor pressure: −20 kPa(g) in a child scenario at 90 kPa(a) is +70 kPa(a), accepted', g20child.v.ok && g20child.r.ok && Math.abs(g20child.r.fluid.pv - 70000) < 1e-9, g20child.text);
  const g95 = liquid(q(-95, 'kPa(g)')), g95child = liquid(q(-95, 'kPa(g)'), 100, 90);
  check('vapor pressure: −95 kPa(g) is +5 kPa(a) in the base, accepted', g95.v.ok && g95.r.ok && Math.abs(g95.r.fluid.pv - 5000) < 1e-9, g95.text);
  check('vapor pressure: −95 kPa(g) in the child scenario at 90 kPa(a) is −5 kPa(a), refused by the checklist and the solver',
    !g95child.v.ok && /-95 kPa\(g\) is -5 kPa\(a\)/.test(g95child.sys.detail) && !g95child.r.ok && /-5 kPa\(a\)/.test(g95child.r.errors[0]), g95child.text);
  const mca = liquid(q(-20, 'mca(g)'));
  check('vapor pressure: a gauge unit without an absolute one is told in kPa(a) (−20 mca(g) is −96.13 kPa(a))', !mca.v.ok && /-20 mH₂O\(g\) is -96\.13 kPa\(a\)/.test(mca.sys.detail), mca.text);
  const wrong = liquid(q(5, 'm'));
  check('vapor pressure: a unit that is not a pressure is refused by the checklist', !wrong.v.ok && /vapor pressure: a number in a unit of pressure/.test(wrong.sys.detail), wrong.text);
  const issue = (pv, patm = 100) => M.vaporIssue({ patm: q(patm, 'kPa(a)'), fluid: { kind: 'user', pv } });
  check('vapor pressure: the issue the system window marks its field by (none, vapor, vaporVacuum; none for a library fluid)',
    issue(q(80, 'kPa(a)')) === null && issue(q(null, 'kPa(a)')) === null && issue(q(5, 'm')).key === 'vapor' && issue(q(-95, 'kPa(g)'), 90).key === 'vaporVacuum'
      && M.vaporIssue({ patm: q(100, 'kPa(a)'), fluid: { kind: 'water', T: q(20, '°C'), pv: q(-80, 'kPa(a)') } }) === null);

  // bug 4: the gravity example reduced to its two reservoirs, joined by P1 (100 m) and a copy of it (1000 m)
  const twin = (id, set) => {
    const m = PumpIt.examples.get('gravity').build();
    m.junctions = m.junctions.filter((j) => j.type === 'reservoir');
    for (const j of m.junctions) j.pipeK = {};
    const first = m.pipes[0]; first.down = 3; first.length = q(100, 'm');
    const second = M.clone(first); second.id = id; second.length = q(1000, 'm');
    m.pipes = [first, second];
    if (set) set(m);
    const e = M.effective(m, 'base'), v = M.validate(e), r = S.run(e);
    return { m, v, r, text: v.items.map((i) => i.label + ': ' + (i.ok ? 'ok' : i.detail)).join(' | ') + ' || ' + (r.ok ? 'solved' : r.errors.join('; ')) };
  };
  const two = twin(2);
  check('ids: two pipes with their own ids give 170.03 and 52.86 m³/h, 61.80 kg/s from J1',
    two.v.ok && two.r.ok && Math.abs(two.r.pipes[1].Q * 3600 - 170.0324) < 1e-3 && Math.abs(two.r.pipes[2].Q * 3600 - 52.8556) < 1e-3 && Math.abs(two.r.junctions[1].net - 61.8021) < 1e-3, two.text);
  const dupP = twin(1);
  check('ids: two pipes P1 are refused by the checklist (the pipes item names P1) and by the solver',
    !dupP.v.ok && /Pipe P1 appears more than once/.test(dupP.v.items.find((i) => i.net === 'pipes').detail) && !dupP.r.ok && /Pipe P1 appears more than once/.test(dupP.r.errors[0]), dupP.text);
  const swapped = twin(1, (m) => m.pipes.reverse());
  check('ids: the same with the copy first is refused too', !swapped.v.ok && !swapped.r.ok, swapped.text);
  const dupJ = twin(2, (m) => { m.junctions[1].id = 1; });
  check('ids: two junctions J1 are refused by the checklist (the junctions item names J1) and by the solver',
    !dupJ.v.ok && /Junction J1 appears more than once/.test(dupJ.v.items.find((i) => i.net === 'junctions').detail) && !dupJ.r.ok && dupJ.r.errors.some((x) => /Junction J1 appears more than once/.test(x)), dupJ.text);
  const dupS = M.newModel(); M.addScenario(dupS, 'base', 'a'); dupS.scenarios.list.push(M.clone(dupS.scenarios.list[1]));
  const ds = M.duplicateIds(dupS);
  check('ids: two scenarios with one id are found, each repeated id once', ds.length === 1 && ds[0].what === 'scenario' && /Scenario "[\w-]+" appears more than once/.test(M.duplicateText(ds[0])), JSON.stringify(ds));
  // scenarios that come from themselves, or from one that is not there: found once each (a scenario that only leads into
  // the loop is not named)
  const loop = M.newModel();
  loop.scenarios.list.push({ id: 'x1', parent: 'x2', overrides: {} }, { id: 'x2', parent: 'x1', overrides: {} }, { id: 'x3', parent: 'x1', overrides: {} }, { id: 'x4', parent: 'no', overrides: {} });
  const ti = M.scenarioTreeIssues(loop);
  check('ids: scenarios in a loop and a missing parent are found', ti.map((x) => x.what + ':' + x.id).join(',') === 'cycle:x1,cycle:x2,parent:x4' && M.scenarioTreeIssues(M.newModel()).length === 0
    && /Scenario "x4" comes from scenario "no", which is not in the file/.test(M.scenarioTreeText(ti[2])), JSON.stringify(ti));
  // the gas regime and the time simulation refuse them too
  const air = PumpIt.examples.get('air').build(); air.pipes.push(M.clone(air.pipes[0]));
  const ra = S.run(M.effective(air, 'base'));
  check('ids: the compressible mode refuses a repeated pipe id', !ra.ok && /Pipe P\d+ appears more than once/.test(ra.errors[0]), ra.ok ? 'solved' : ra.errors.join('; '));
  const tm = PumpIt.time.run(M.effective(dupP.m, 'base'));
  check('ids: the time simulation refuses a repeated pipe id at its start', !tm.ok && /Pipe P1 appears more than once/.test(tm.errors[0]), JSON.stringify(tm.errors));
}

console.log('\nReview of 319654f, bug 3: laminar flow in an annulus');
{
  // an oil (0.1 Pa·s) at 1 m³/h through 100 m of an annulus 100 × 80 mm, from a reservoir at 2 bar(a) to a demand
  const oil = (geometry, Q = 1, mu = 0.1) => {
    const m = M.newModel();
    m.system.fluid = { kind: 'user', name: 'oil', rho: q(1000, 'kg/m³'), mu: q(mu, 'Pa·s') };
    m.junctions = [
      Object.assign(M.newJunction('reservoir', 1, 0, 0), { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(2, 'bar(a)') }),
      Object.assign(M.newJunction('flow', 2, 0, 0), { elevation: q(0, 'm'), Q: q(Q, 'm³/h'), dir: 'out' }),
    ];
    const p = M.newPipe(1, 1, 2);
    Object.assign(p, { length: q(100, 'm'), geometry, friction: { model: 'smooth' } });
    m.pipes = [p];
    const e = M.effective(m, 'base'), r = S.run(e);
    return { ok: M.validate(e).ok && r.ok, r, p: r.pipes && r.pipes[1], text: r.ok ? 'solved' : r.errors.join('; ') };
  };
  // the exact laminar drop of a concentric annulus: ΔP = 8μLQ / (π[ro⁴ − ri⁴ − (ro² − ri²)²/ln(ro/ri)])
  const exact = (ro, ri, Q, mu = 0.1, L = 100) => 8 * mu * L * Q / (Math.PI * (ro ** 4 - ri ** 4 - (ro ** 2 - ri ** 2) ** 2 / Math.log(ro / ri)));
  const an = oil({ kind: 'annulus', dOuter: q(100, 'mm'), dInner: q(80, 'mm') });
  check('annulus: the laminar drop is the exact one of the annulus (117.79 kPa), 1.4988 times that of 64/Re',
    an.ok && rel(an.p.dPfric, exact(0.05, 0.04, 1 / 3600)) < 1e-12 && Math.abs(an.p.dPfric - 117794.968) < 1e-2, an.text + ' ' + (an.p && an.p.dPfric));
  check('annulus: the reported f is phi·64/Re', an.ok && rel(an.p.f, H.annulusLaminar(0.8) * 64 / an.p.Re) < 1e-12, an.p && String(an.p.f * an.p.Re));
  const thin = oil({ kind: 'annulus', dOuter: q(100, 'mm'), dInner: q(99, 'mm') }, 0.01);
  check('annulus: a narrow gap (100 × 99 mm) is the exact one too, close to two plates (f·Re → 96)',
    thin.ok && rel(thin.p.dPfric, exact(0.05, 0.0495, 0.01 / 3600)) < 1e-9 && Math.abs(thin.p.f * thin.p.Re - 96) < 0.01, thin.text + ' ' + (thin.p && thin.p.f * thin.p.Re));
  const circ = oil({ kind: 'circular', d: q(100, 'mm') }), core0 = oil({ kind: 'annulus', dOuter: q(100, 'mm'), dInner: q(0, 'mm') });
  check('annulus: without an inner pipe it is the circle (Hagen-Poiseuille, 64/Re), to the last digit',
    circ.ok && core0.ok && core0.p.dPfric === circ.p.dPfric && core0.p.f === circ.p.f && rel(circ.p.dPfric, 128 * 0.1 * 100 * (1 / 3600) / (Math.PI * 0.1 ** 4)) < 1e-12, core0.text);
  check('annulus: phi is 1 at k = 0, 1.4988 at 0.8 and 1.5 at k = 1; its series and its formula agree at the switch (k = 0.95)',
    H.annulusLaminar(0) === 1 && Math.abs(H.annulusLaminar(0.8) - 1.4987584) < 1e-7 && H.annulusLaminar(1) === 1.5
      && Math.abs(H.annulusLaminar(0.95 + 1e-12) - H.annulusLaminar(0.95 - 1e-12)) < 1e-10 && Math.abs(H.annulusLaminar(1 - 1e-9) - 1.5) < 1e-15);
  // the transition starts from phi·64/Re_lam: no step in f at Re_lam
  const fAt = (Re) => H.frictionFactor(Re, 0, 2300, 4000, H.annulusLaminar(0.8));
  check('annulus: f has no step at Re_lam (the transition starts from phi·64/Re_lam) and reaches Colebrook at Re_turb',
    rel(fAt(2300 - 1e-9), fAt(2300)) < 1e-9 && rel(fAt(4000), H.colebrook(4000, 0)) < 1e-12 && H.frictionFactor(3000, 0, 2300, 4000) === H.frictionFactor(3000, 0, 2300, 4000, 1));
  // the turbulent drop does not change (Colebrook on the hydraulic diameter)
  const turb = oil({ kind: 'annulus', dOuter: q(100, 'mm'), dInner: q(80, 'mm') }, 30, 0.001);
  check('annulus: in turbulent flow the drop is that of Colebrook on Dh, as before', turb.ok && turb.p.Re > 4000 && rel(turb.p.f, H.colebrook(turb.p.Re, 0)) < 1e-12, turb.text);
  // the water hammer reads the same laminar factor in its friction that varies with the flow
  const P = { fm: 'darcy', L: 100, Dh: 0.02, eD: 0, phiLam: H.annulusLaminar(0.8) }, A = Math.PI * (0.05 ** 2 - 0.04 ** 2);
  const env = { rho: 1000, mu: 0.1, reLam: 2300, reTurb: 4000 };
  const Rf = PumpIt.surge.network.frictionOf(P, A, 1, env), R1 = PumpIt.surge.network.frictionOf(Object.assign({}, P, { phiLam: 1 }), A, 1, env);
  const mLam = 1000 * A * 0.1;
  check('annulus: the variable friction of the water hammer is phi times that of a circle in laminar flow', rel(Rf(mLam) / R1(mLam), H.annulusLaminar(0.8)) < 1e-12);
}

console.log('\nReview of a952425, item 1: laminar flow in a rectangular duct');
{
  // an oil (0.1 Pa·s) at 1 m³/h through 100 m of a smooth duct, from a reservoir at 5 bar(a) to a demand
  const oil = (geometry, Q = 1, mu = 0.1) => {
    const m = M.newModel();
    m.system.fluid = { kind: 'user', name: 'oil', rho: q(1000, 'kg/m³'), mu: q(mu, 'Pa·s') };
    m.junctions = [
      Object.assign(M.newJunction('reservoir', 1, 0, 0), { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(5, 'bar(a)') }),
      Object.assign(M.newJunction('flow', 2, 0, 0), { elevation: q(0, 'm'), dir: 'out', Q: q(Q, 'm³/h') }),
    ];
    const p = M.newPipe(1, 1, 2);
    Object.assign(p, { length: q(100, 'm'), geometry, friction: { model: 'smooth' } });
    m.pipes = [p];
    const e = M.effective(m, 'base'), r = S.run(e);
    return { ok: M.validate(e).ok && r.ok, p: r.pipes && r.pipes[1], text: r.ok ? 'solved' : r.errors.join('; ') };
  };
  // the series of fully developed laminar flow between four fixed walls, summed term by term with tanh (another form):
  // ΔP = 12μLQ / (W·H³·(1 − (192H/(π⁵W))·Σ tanh(nπW/(2H))/n⁵)), n odd, W the longer side
  const series = (w, h, Q = 1 / 3600, mu = 0.1, L = 100) => {
    const W = Math.max(w, h), Hs = Math.min(w, h);
    let s = 0;
    for (let n = 1; n <= 2001; n += 2) s += Math.tanh(n * Math.PI * W / (2 * Hs)) / n ** 5;
    return 12 * mu * L * Q / (W * Hs ** 3 * (1 - 192 * Hs * s / (Math.PI ** 5 * W)));
  };
  const rect = (w, h, wu = 'mm', hu = 'mm', Q, mu) => oil({ kind: 'rectangular', width: q(w, wu), height: q(h, hu) }, Q, mu);
  const flat = rect(100, 10), tall = rect(10, 100), sq = rect(40, 40);
  check('rectangle 100 × 10 mm: the laminar drop is the exact one (355.75 kPa, 1.323 times that of 64/Re)',
    flat.ok && rel(flat.p.dPfric, series(0.1, 0.01)) < 1e-9 && Math.abs(flat.p.dPfric / 1000 - 355.7547) < 1e-4, flat.text + ' ' + (flat.p && flat.p.dPfric));
  check('rectangle 10 × 100 mm: width and height swapped give the same drop and f, to the last digit', tall.ok && tall.p.dPfric === flat.p.dPfric && tall.p.f === flat.p.f);
  check('square 40 × 40 mm: the exact drop (30.87 kPa), below that of 64/Re (34.72 kPa)',
    sq.ok && rel(sq.p.dPfric, series(0.04, 0.04)) < 1e-9 && Math.abs(sq.p.dPfric / 1000 - 30.8747) < 1e-4, sq.text + ' ' + (sq.p && sq.p.dPfric));
  check('rectangle: the reported f is phi·64/Re', flat.ok && rel(flat.p.f * flat.p.Re, 64 * H.rectLaminar(0.1)) < 1e-12, flat.p && String(flat.p.f * flat.p.Re));
  const units = rect(0.1, 1, 'm', 'cm');
  check('rectangle: 0.1 m × 1 cm is the section of 100 × 10 mm', units.ok && rel(units.p.dPfric, flat.p.dPfric) < 1e-12, units.text);
  // f·Re of Shah and London: 56.91 (a square), 62.19 (1:2), 72.93 (1:4), 84.68 (1:10), 96 (two plates)
  const fRe = (a) => 64 * H.rectLaminar(a);
  check('rectangle: f·Re is 56.91, 62.19, 72.93 and 84.68 for sides 1:1, 1:2, 1:4 and 1:10, tends to 96, and 10:1 is 1:10',
    Math.abs(fRe(1) - 56.908) < 1e-3 && Math.abs(fRe(0.5) - 62.192) < 1e-3 && Math.abs(fRe(0.25) - 72.931) < 1e-3 && Math.abs(fRe(0.1) - 84.676) < 1e-3
      && Math.abs(fRe(1e-6) - 96) < 1e-3 && fRe(10) === fRe(0.1), [1, 0.5, 0.25, 0.1].map((a) => fRe(a).toFixed(3)).join(' '));
  const fAt = (Re) => H.frictionFactor(Re, 0, 2300, 4000, H.rectLaminar(0.1));
  check('rectangle: f has no step at Re_lam (the transition starts from phi·64/Re_lam) and reaches Colebrook at Re_turb',
    rel(fAt(2300 - 1e-9), fAt(2300)) < 1e-9 && rel(fAt(4000), H.colebrook(4000, 0)) < 1e-12);
  const turb = rect(100, 10, 'mm', 'mm', 30, 0.001);
  check('rectangle: in turbulent flow the drop is that of Colebrook on Dh, as before', turb.ok && turb.p.Re > 4000 && rel(turb.p.f, H.colebrook(turb.p.Re, 0)) < 1e-12, turb.text);
  // controls: a circle and an annulus keep their exact drops
  const circ = oil({ kind: 'circular', d: q(100, 'mm') }), an = oil({ kind: 'annulus', dOuter: q(100, 'mm'), dInner: q(80, 'mm') });
  check('rectangle, controls: a circle is still Hagen-Poiseuille and an annulus 100 × 80 mm its exact drop (117.79 kPa)',
    circ.ok && rel(circ.p.dPfric, 128 * 0.1 * 100 * (1 / 3600) / (Math.PI * 0.1 ** 4)) < 1e-12 && an.ok && Math.abs(an.p.dPfric - 117794.968) < 1e-2, circ.text + ' ' + an.text);
}

console.log('\nReview of a952425, item 3: the rounded orifice');
{
  // a reservoir at 5 bar(a), an orifice between two smooth pipes of 1 m and a demand of 200 m³/h (or a supply, reversed)
  const run = (dIn, dOut, dO, r, Q = 200, orModel = 'rounded') => {
    const m = M.newModel();
    m.system.fluid = { kind: 'user', name: 'water', rho: q(1000, 'kg/m³'), mu: q(0.001, 'Pa·s') };
    const node = (type, id, props) => Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(0, 'm') }, props);
    m.junctions = [node('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(5, 'bar(a)') }), node('orifice', 2, { orModel, dO: q(dO, 'mm'), rEdge: q(r, 'mm') }),
      node('flow', 3, { dir: Q > 0 ? 'out' : 'in', Q: q(Math.abs(Q), 'm³/h') })];
    const pipe = (id, up, down, d) => Object.assign(M.newPipe(id, up, down), { geometry: { kind: 'circular', d: q(d, 'mm') }, length: q(1, 'm'), friction: { model: 'smooth' } });
    m.pipes = [pipe(1, 1, 2, dIn), pipe(2, 2, 3, dOut)];
    const e = M.effective(m, 'base'), s = S.run(e);
    return { ok: M.validate(e).ok && s.ok, K: s.ok ? s.junctions[2].K : NaN, s, text: s.ok ? 'solved' : s.errors.join('; ') };
  };
  const A = (mm) => Math.PI * (mm / 1000) ** 2 / 4;
  // the expression of the K, written out (Idelchik): (Aup/Ao)²·(√ζ'·(1 − Ao/Aup)^0.375 + 1 − Ao/Adown)²
  const idel = (Aup, Adown, Ao, edge) => (Aup / Ao) ** 2 * (edge * (1 - Ao / Aup) ** 0.375 + 1 - Ao / Adown) ** 2;
  const zeta = (r, Do) => 0.03 + 0.47 * 10 ** (-7.7 * r / Do);
  const lo = run(100, 99.999, 95, 1), eq = run(100, 100, 95, 1), hi = run(100, 100.001, 95, 1);
  check('rounded orifice: 0.001 mm on either side of equal pipes changes K by less than 0.1 % (0.16643, 0.16645, 0.16646)',
    lo.ok && eq.ok && hi.ok && rel(lo.K, eq.K) < 1e-3 && rel(hi.K, eq.K) < 1e-3 && Math.abs(eq.K - 0.16645) < 1e-5, [lo.K, eq.K, hi.K].join(' '));
  check('rounded orifice: the K of the solution is that of the expression of Idelchik with the edge of r/Do',
    rel(eq.K, idel(A(100), A(100), A(95), Math.sqrt(zeta(1, 95)))) < 1e-9, String(eq.K));
  // limits that do not depend on the expression: no radius is the sharp edge (ζ' = 0.5, √0.5 = 0.707), a hole as large as
  // the upstream pipe is the sudden expansion of Borda-Carnot, one as large as the downstream pipe the contraction
  const sharp = H.orificeK(A(100), A(100), A(95), 'sharp', 0, 0.095), r0 = H.orificeK(A(100), A(100), A(95), 'rounded', 0, 0.095);
  check('rounded orifice: a zero radius gives the sharp-edged K (2.3e-4 apart: the sharp edge writes √0.5 as 0.707)',
    rel(r0, idel(A(100), A(100), A(95), Math.SQRT1_2)) < 1e-12 && rel(r0, sharp) < 3e-4, `${r0} × ${sharp}`);
  const Ain = A(100), Aout = A(150), big = Ain;
  check('rounded orifice: a hole as large as the upstream pipe in an expansion 100 → 150 mm is Borda-Carnot, (1 − A1/A2)², at any radius',
    rel(H.orificeK(Ain, Aout, big, 'rounded', 0.002, 0.1), (1 - Ain / Aout) ** 2) < 1e-6 && rel(H.orificeK(Ain, Aout, big, 'rounded', 0.02, 0.1), (1 - Ain / Aout) ** 2) < 1e-6);
  const small = A(100), Kc = H.orificeK(Aout, A(100), small, 'rounded', 0.002, 0.1);
  check('rounded orifice: a hole as large as the downstream pipe in a contraction 150 → 100 mm is ζ\'·(1 − A2/A1)^0.75 on the narrow area',
    rel(Kc * (small / Aout) ** 2, zeta(0.002, 0.1) * (1 - A(100) / Aout) ** 0.75) < 1e-6, String(Kc));
  // a change of section, both ways: forward the K of the 100 mm pipe, reversed that of the 150 mm one
  const fw = run(100, 150, 80, 4), rv = run(100, 150, 80, 4, -200);
  check('rounded orifice 80 mm between 100 and 150 mm: forward and reversed flows take the K of the pipe the flow comes from',
    fw.ok && rv.ok && rel(fw.K, idel(A(100), A(150), A(80), Math.sqrt(zeta(4, 80)))) < 1e-9 && rel(rv.K, idel(A(150), A(100), A(80), Math.sqrt(zeta(4, 80)))) < 1e-9
      && rv.s.pipes[1].Q < 0, `${fw.K} ${rv.K}`);
  // the sharp edge is the expression it always was
  const sh = run(100, 150, 80, 0, 200, 'sharp');
  check('sharp-edged orifice: the expression of before, to the last digit, and the K of the solution',
    H.orificeK(A(100), A(150), A(80), 'sharp', 0, 0.08) === (A(100) / A(80)) ** 2 * (0.707 * (1 - A(80) / A(100)) ** 0.375 + 1 - A(80) / A(150)) ** 2
      && sh.ok && rel(sh.K, H.orificeK(A(100), A(150), A(80), 'sharp', 0, 0.08)) < 1e-9, sh.text);
}

console.log('\nReview of a952425, items 4 and 5: the Cd of a nozzle and the edge radius of an orifice');
{
  const look = (m) => {
    const e = M.effective(m, 'base'), v = M.validate(e), r = S.run(e);
    const msgs = [...v.undef.values()].flat();
    return { v, r, msgs, text: msgs.join(' | ') + ' || ' + (r.ok ? 'solved' : r.errors.join('; ')) };
  };
  const water = (m) => { m.system.fluid = { kind: 'user', name: 'water', rho: q(1000, 'kg/m³'), mu: q(0.001, 'Pa·s') }; return m; };
  const node = (type, id, props) => Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(0, 'm') }, props);
  const pipe = (id, up, down) => Object.assign(M.newPipe(id, up, down), { geometry: { kind: 'circular', d: q(100, 'mm') }, length: q(1, 'm'), friction: { model: 'smooth' } });
  // item 4: a reservoir at 2 bar(a) and a nozzle of one hole of 5 mm to 1 bar(a)
  const nozzle = (Cd, sprayModel = 'CdA') => {
    const m = water(M.newModel());
    m.junctions = [node('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(2, 'bar(a)') }), node('spray', 2, { sprayModel, Cd, nHoles: 1, dHole: q(5, 'mm'), Pext: q(1, 'bar(a)'), Kf: q(80, 'L/min/bar½') })];
    m.pipes = [pipe(1, 1, 2)];
    return look(m);
  };
  const c62 = nozzle(0.62), c1 = nozzle(1), pct = nozzle(62), c0 = nozzle(0), byK = nozzle(62, 'K');
  check('nozzle: Cd 0.62 discharges 0.620 m³/h, as before', c62.v.ok && c62.r.ok && Math.abs(c62.r.pipes[1].Q * 3600 - 0.6197819525) < 1e-8, c62.text);
  check('nozzle: Cd 1 is accepted', c1.v.ok && c1.r.ok, c1.text);
  check('nozzle: Cd 62 (a percentage) is refused by the checklist, its field named, and by the solver, its junction named',
    !pct.v.ok && pct.msgs.includes(PumpIt.i18n.t('junctions.spray.check.Cd')) && !pct.r.ok && /J2/.test(pct.r.errors[0]) && /62/.test(pct.r.errors[0]), pct.text);
  check('nozzle: Cd 0 is refused too', !c0.v.ok && !c0.r.ok, c0.text);
  check('nozzle: a K factor model leaves its old Cd alone', byK.v.ok && byK.r.ok, byK.text);
  // item 5: the orifice of item 3 between two pipes of 100 mm, 95 mm with an edge radius
  const orifice = (props) => {
    const m = water(M.newModel());
    m.junctions = [node('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(5, 'bar(a)') }), node('orifice', 2, Object.assign({ orModel: 'rounded', dO: q(95, 'mm') }, props)),
      node('flow', 3, { dir: 'out', Q: q(200, 'm³/h') })];
    m.pipes = [pipe(1, 1, 2), pipe(2, 2, 3)];
    return look(m);
  };
  const r10 = orifice({ rEdge: q(10, 'mm') }), rNeg = orifice({ rEdge: q(-10, 'mm') }), rZero = orifice({ rEdge: q(0, 'mm') }), rNone = orifice({ rEdge: q(null, 'mm') });
  check('orifice: a radius of 10 mm calculates (K 0.06572, 1.644 kPa with the expression of item 3)',
    r10.v.ok && r10.r.ok && Math.abs(r10.r.junctions[2].K - 0.06572) < 1e-5 && Math.abs(r10.r.junctions[2].dP - 1644) < 1, r10.text);
  check('orifice: a radius of −10 mm is refused by the checklist and by the solver, with a message of its own',
    !rNeg.v.ok && rNeg.msgs.includes(PumpIt.i18n.t('junctions.orifice.check.rEdge')) && !rNeg.r.ok && rNeg.r.errors[0] === PumpIt.i18n.t('junctions.orifice.error.rEdge', { id: 2 }), rNeg.text);
  check('orifice: a radius of zero is the geometric limit, the sharp edge', rZero.v.ok && rZero.r.ok && rel(rZero.r.junctions[2].K, H.orificeK(Math.PI * 0.1 ** 2 / 4, Math.PI * 0.1 ** 2 / 4, Math.PI * 0.095 ** 2 / 4, 'sharp', 0, 0.095)) < 3e-4, rZero.text);
  check('orifice: a blank radius is refused', !rNone.v.ok && !rNone.r.ok, rNone.text);
  const sharpOld = orifice({ orModel: 'sharp', rEdge: q(-10, 'mm') }), cdOld = orifice({ orModel: 'Cd', Cd: 0.61, rEdge: q(-10, 'mm') });
  check('orifice: the sharp-edged and Cd models leave an old radius alone', sharpOld.v.ok && sharpOld.r.ok && cdOld.v.ok && cdOld.r.ok, sharpOld.text + ' ' + cdOld.text);
  const cdBad = orifice({ orModel: 'Cd', Cd: 61 });
  check('orifice: a Cd of 61 has its own message in the checklist and is refused by the solver',
    !cdBad.v.ok && cdBad.msgs.includes(PumpIt.i18n.t('junctions.orifice.check.Cd')) && !cdBad.r.ok && /J2/.test(cdBad.r.errors[0]), cdBad.text);
}

console.log('\nReview of a952425, items 6 and 7: connections above the liquid level of a reservoir');
{
  const t = PumpIt.i18n.t;
  const g = 9.80665, A = Math.PI * 0.1 ** 2 / 4, rho = 1000;
  const water = (m, mu = 0.001) => { m.system.fluid = { kind: 'user', name: 'water', rho: q(rho, 'kg/m³'), mu: q(mu, 'Pa·s') }; return m; };
  const tube = (id, up, down, friction = { model: 'explicitF', f: 0.02 }) => Object.assign(M.newPipe(id, up, down), { length: q(20, 'm'), geometry: { kind: 'circular', d: q(100, 'mm') }, friction });
  // the model of the report: J1 with its bottom and its nozzle at −1 m and its surface at `level`, J2 with its bottom at
  // 0 m, its surface at 1 m and its nozzle at 2 m, 1 bar(a) on both; one pipe of 20 m, 100 mm, f = 0.02 (fL/D = 4) and
  // no end K. k2 goes into the row of the pipe at J2, j2 into J2
  const tanks = (level, flip, k2 = {}, j2 = {}, friction) => {
    const m = water(M.newModel());
    m.junctions = [[level, -1, -1], [1, 0, 2]].map(([h, z, zc], i) => Object.assign(M.newJunction('reservoir', i + 1, i * 100, 0),
      { elevation: q(z, 'm'), liquidElev: q(h, 'm'), surfP: q(1, 'bar(a)'), pipeK: { 1: Object.assign({ elev: q(zc, 'm'), kIn: 0, kOut: 0 }, i ? k2 : {}) } }, i ? j2 : {}));
    m.pipes = [tube(1, flip ? 2 : 1, flip ? 1 : 2, friction)];
    return m;
  };
  const solve = (m) => { const e = M.effective(m, 'base'); return { v: M.validate(e), r: S.run(e) }; };
  const texts = (r) => (r.ok ? r.warnings.map((w) => w.text) : r.errors).join(' | ');
  const closedText = t('core.solver.dryClosed', { id: 1, res: 2 }), drawText = t('core.solver.aboveLevel', { id: 1, res: 2 });
  const side = (flip) => (flip ? ' (the pipe drawn from J2)' : ' (the pipe drawn from J1)');

  // item 7: the 8 m between the surface of J1 and the nozzle of J2 feed the kinetic energy of the jet and the friction,
  // Δz = (1 + fL/D)·V²/2g, 158.390 m³/h, the jet at the 100 kPa(a) of the gas over the liquid
  const Vjet = Math.sqrt(2 * g * 8 / (1 + 4)), Qjet = A * Vjet;
  const jet = [false, true].map((flip) => solve(tanks(10, flip)));
  jet.forEach(({ v, r }, i) => {
    const flip = i === 1, p = r.pipes[1], Q = (flip ? -1 : 1) * p.Q, Pjet = flip ? p.Pin : p.Pout;
    check('item 7: the free jet into J2 gives 158.390 m³/h, its static pressure 100 kPa(a), and no warning' + side(flip),
      v.ok && r.ok && rel(Q, Qjet) < 1e-9 && Math.abs(Pjet - 1e5) < 1e-6 && !r.warnings.length, `${(Q * 3600).toFixed(5)} m³/h, ${(Pjet / 1e3).toFixed(6)} kPa(a) ${texts(r)}`);
  });
  // item 6: with the surface of J1 at 0 m the network would draw from J2 through its dry nozzle (88.54 m³/h before)
  [false, true].forEach((flip) => {
    const { v, r } = solve(tanks(0, flip));
    check('item 6: J2 gives no liquid through its dry nozzle: the pipe closes, with a warning that names it' + side(flip),
      v.ok && r.ok && Math.abs(r.pipes[1].m) < 1e-12 && r.dry && r.dry.join() === '1' && r.states.P1 === 'dry' && r.warnings.some((w) => w.text === closedText) && !r.warnings.some((w) => w.text === drawText),
      `${(r.pipes[1].Q * 3600).toFixed(6)} m³/h ${texts(r)}`);
  });
  // a submerged nozzle supplies: the nozzle of J2 at 0.5 m, under its surface at 1 m, 1 m of head over the friction alone
  [false, true].forEach((flip) => {
    const { v, r } = solve(tanks(0, flip, { elev: q(0.5, 'm') }));
    const Q = (flip ? 1 : -1) * r.pipes[1].Q, Qsub = A * Math.sqrt(2 * g * 1 / 4);
    check('a submerged nozzle of J2 supplies J1, 62.609 m³/h, without a warning' + side(flip),
      v.ok && r.ok && rel(Q, Qsub) < 1e-9 && !r.warnings.length && !r.dry, `${(Q * 3600).toFixed(5)} m³/h ${texts(r)}`);
  });
  // the connection by depth (1 m above the surface, a depth of −1 m) is the same one as by elevation
  for (const level of [10, 0]) {
    const byElev = solve(tanks(level, false)).r, byDepth = solve(tanks(level, false, { depth: q(-1, 'm') }, { connBy: 'depth' })).r;
    check(`a nozzle at a depth of −1 m is the one at an elevation of 2 m (surface of J1 at ${level} m)`,
      byElev.ok && byDepth.ok && byElev.pipes[1].m === byDepth.pipes[1].m && byElev.pipes[1].Pout === byDepth.pipes[1].Pout && texts(byElev) === texts(byDepth), `${byDepth.pipes[1].m} × ${byElev.pipes[1].m} kg/s`);
  }
  // the exit K of the jet: below 1 it counts as 1 (0.5 as 0), above it stays (1.5: the jet 0.5·ρV²/2 above the gas)
  const k05 = solve(tanks(10, false, { kIn: 0.5 })).r, k15 = solve(tanks(10, false, { kIn: 1.5 })).r;
  const V15 = Math.sqrt(2 * g * 8 / (1.5 + 4));
  check('item 7: an exit K of 0.5 counts as 1; one of 1.5 stays, the jet 0.5·ρV²/2 above the gas',
    k05.ok && k15.ok && rel(k05.pipes[1].m, jet[0].r.pipes[1].m) < 1e-12 && rel(k15.pipes[1].V, V15) < 1e-9 && rel(k15.pipes[1].Pout - 1e5, 0.5 * rho * V15 * V15 / 2) < 1e-6,
    `${k15.pipes[1].V.toFixed(6)} × ${V15.toFixed(6)} m/s, ${(k15.pipes[1].Pout - 1e5).toFixed(3)} Pa over the gas`);
  // laminar, with the laminar correction of the K values by default (Crane): the jet still leaves at the pressure of the
  // gas, 32μLV/D² + ρV²/2 = ρg·8 (the correction would have multiplied its exit loss)
  {
    const m = water(tanks(10, false, {}, {}, { model: 'smooth' }), 1);
    const r = solve(m).r, p = r.pipes[1];
    const a = rho / 2, b = 32 * 1 * 20 / 0.01, c = -rho * g * 8, Vl = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
    check('item 7: a laminar jet (Re 120, the Crane correction of K on) leaves at the 100 kPa(a) of the gas, its velocity from 32μLV/D² + ρV²/2 = ρg·8',
      r.ok && p.Re < 2000 && rel(p.V, Vl) < 1e-9 && Math.abs(p.Pout - 1e5) < 1e-6, `Re ${p.Re.toFixed(1)}, ${p.V.toFixed(6)} × ${Vl.toFixed(6)} m/s, ${(p.Pout / 1e3).toFixed(6)} kPa(a)`);
  }
  // another supply path: an outflow of 50 m³/h at J5, from J4, which J3 (surface 1.5 m, its pipe at the bottom) and J2
  // (its dry nozzle at 2 m) feed. J2 gives nothing and J3 everything, the grade line at J4 below the nozzle of J2; with the
  // surface of J3 at 10 m the network pushes liquid into J2 in free fall instead
  const fed = (flip, h3) => {
    const m = water(M.newModel());
    m.junctions = [
      Object.assign(M.newJunction('reservoir', 2, 0, 0), { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(1, 'bar(a)'), pipeK: { 1: { elev: q(2, 'm'), kIn: 0, kOut: 0 } } }),
      Object.assign(M.newJunction('reservoir', 3, 0, 100), { elevation: q(0, 'm'), liquidElev: q(h3, 'm'), surfP: q(1, 'bar(a)') }),
      Object.assign(M.newJunction('branch', 4, 100, 50), { elevation: q(0, 'm') }),
      Object.assign(M.newJunction('flow', 5, 200, 50), { elevation: q(0, 'm'), dir: 'out', Q: q(50, 'm³/h') }),
    ];
    m.pipes = [flip ? tube(1, 4, 2) : tube(1, 2, 4), tube(2, 3, 4), tube(3, 4, 5)];
    return m;
  };
  const Qout = 50 / 3600, Vout = Qout / A, h4 = 1.5 - 4 * Vout * Vout / (2 * g);
  [false, true].forEach((flip) => {
    const { v, r } = solve(fed(flip, 1.5));
    check('a network with another supply: J3 feeds the whole outflow, J2 nothing, and the grade line at J4 is that of J3 alone' + side(flip),
      v.ok && r.ok && Math.abs(r.pipes[1].m) < 1e-12 && rel(r.pipes[2].Q, Qout) < 1e-9 && rel(r.pipes[3].Q, Qout) < 1e-9 && rel(r.junctions[4].P0in, 1e5 + rho * g * h4) < 1e-9
        && r.warnings.some((w) => w.text === closedText),
      `P2 ${(r.pipes[2].Q * 3600).toFixed(5)} m³/h, J4 at ${((r.junctions[4].P0in - 1e5) / (rho * g)).toFixed(6)} × ${h4.toFixed(6)} m ${texts(r)}`);
  });
  // with J3 at 10 m: 10 − h4 = 4·V2²/2g, h4 − 2 = (4 + 1)·V1²/2g (the jet into J2), V2·A = V1·A + 50 m³/h
  const head4 = bisect((h) => A * Math.sqrt(2 * g * (10 - h) / 4) - A * Math.sqrt(2 * g * (h - 2) / 5) - Qout, 2, 10);
  const Qin2 = A * Math.sqrt(2 * g * (head4 - 2) / 5);
  [false, true].forEach((flip) => {
    const { v, r } = solve(fed(flip, 10));
    const p = r.pipes[1], Q1 = (flip ? 1 : -1) * p.Q, Pjet = flip ? p.Pout : p.Pin;
    check('… with J3 at 10 m the pipe takes liquid from J4 into J2 in free fall, its jet at the pressure of the gas' + side(flip),
      v.ok && r.ok && rel(Q1, Qin2) < 1e-9 && Math.abs(Pjet - 1e5) < 1e-6 && r.states.P1 === 'open' && !r.dry && !r.warnings.length,
      `${(Q1 * 3600).toFixed(5)} × ${(Qin2 * 3600).toFixed(5)} m³/h ${texts(r)}`);
  });
  // nothing else feeds an outflow: the solution asked for is impossible, and the error says why
  {
    const m = water(M.newModel());
    m.junctions = [Object.assign(M.newJunction('reservoir', 1, 0, 0), { elevation: q(0, 'm'), liquidElev: q(1, 'm'), surfP: q(1, 'bar(a)'), pipeK: { 1: { elev: q(2, 'm'), kIn: 0, kOut: 0 } } }),
      Object.assign(M.newJunction('flow', 2, 100, 0), { elevation: q(0, 'm'), dir: 'out', Q: q(10, 'm³/h') })];
    m.pipes = [tube(1, 1, 2)];
    const { v, r } = solve(m);
    check('an outflow fed only through a dry nozzle stops the calculation, saying which pipe cannot draw from which reservoir',
      v.ok && !r.ok && r.errors.includes(t('core.solver.dryClosed', { id: 1, res: 1 })), texts(r));
  }
  // the time simulation: the level of J2, an infinite reservoir, falls below its nozzle at 2 m and rises again; the pipe
  // closes and opens again, both in the log, with no warning of the steps
  {
    const m = tanks(0, false, {}, { liquidElev: q(3, 'm') });
    m.junctions[1].time = { use: true, what: 'level', basis: 'absolute', start: 'time', when: [], interp: 'step', repeat: false, tables: [{ t: [0, 30, 60], v: [3, 1, 3], tUnit: 's', vUnit: 'm' }] };
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(60, 's'), step: q(30, 's') });
    const tr = PumpIt.time.run(M.effective(m, 'base'));
    const ms = tr.ok ? [...tr.series.pipes[1].m] : [], m0 = -rho * A * Math.sqrt(2 * g * 3 / 4);
    const ev = (key) => tr.events.filter((e) => e.obj === 'p:1' && e.key === key).map((e) => e.t).join();
    check('time: the uncovered nozzle of an infinite reservoir closes its pipe and the covered one opens it again, in the log, without warnings',
      tr.ok && ms.length === 3 && rel(ms[0], m0) < 1e-9 && Math.abs(ms[1]) < 1e-12 && rel(ms[2], m0) < 1e-9
        && ev('core.time.log.pipe.closed') === '30' && ev('core.time.log.pipe.reopened') === '60' && !tr.warnings.some((w) => /P1/.test(w.text)),
      `${ms.map((x) => (x * 3.6).toFixed(4)).join(', ')} m³/h; ${tr.events.map((e) => e.t + ' ' + e.key).join(', ')}; ${tr.warnings.map((w) => w.text).join(' | ')}`);
  }
}

console.log('\nReview of a952425, items 8 and 9: a PDCV beyond what it passes fully open, and a static pressure with an end K');
{
  const t = PumpIt.i18n.t, { KGF, fmtSI } = PumpIt.solver.util;
  const A = Math.PI * 0.1 ** 2 / 4, rho = 1000;
  const Qof = (V) => A * V * 3600; // m³/h at the velocity V (m/s) in the pipes of 100 mm
  const water = (m) => { m.system.fluid = { kind: 'user', name: 'water', rho: q(rho, 'kg/m³'), mu: q(0.001, 'Pa·s') }; return m; };
  const node = (type, id, props) => Object.assign(M.newJunction(type, id, id * 100, 0), { elevation: q(0, 'm') }, props);
  const res = (id, bar, pipeK = {}) => node('reservoir', id, { liquidElev: q(0, 'm'), surfP: q(bar, 'bar(a)'), pipeK });
  // pipes of 5 m, 100 mm, f = 0.02: fL/D = 1
  const tube = (id, up, down) => Object.assign(M.newPipe(id, up, down), { length: q(5, 'm'), geometry: { kind: 'circular', d: q(100, 'mm') }, friction: { model: 'explicitF', f: 0.02 } });
  const solve = (m) => { const e = M.effective(m, 'base'); return { v: M.validate(e), r: S.run(e) }; };
  const texts = (r) => (r.ok ? r.warnings.map((w) => w.text) : r.errors).join(' | ');
  const drawn = (flip) => (flip ? ' (drawn from J2)' : ' (drawn from J1)');

  // item 9: J1 a reservoir at 2 bar(a), J2 a static pressure of 1 bar(a) with K in 4 or 0 (163.242 m³/h and 166.67 kPa(a)
  // at the end of the pipe with K before): the 100 kPa between them go half to friction, half to the velocity head,
  // V = 10 m/s, 282.743 m³/h, the end of the pipe at 100 kPa(a)
  const caution2 = t('core.solver.endKLeftOut', { id: 2, pipe: 1 });
  for (const kIn of [4, 0]) {
    const m = water(M.newModel());
    m.junctions = [res(1, 2), node('pressure', 2, { P: q(1, 'bar(a)'), ptype: 'static', pipeK: { 1: { kIn, kOut: 0 } } })];
    m.pipes = [tube(1, 1, 2)];
    const { v, r } = solve(m), p = r.ok && r.pipes[1];
    check(`item 9: a static pressure of 100 kPa(a) holds at the end of the pipe with K in ${kIn}, 282.743 m³/h` + (kIn ? ', its K left out with a caution' : ''),
      v.ok && r.ok && rel(p.Q * 3600, Qof(10)) < 1e-9 && Math.abs(p.Pout - 1e5) < 1e-6 && r.warnings.some((w) => w.text === caution2) === (kIn > 0),
      p ? `${(p.Q * 3600).toFixed(5)} m³/h, ${(p.Pout / 1e3).toFixed(6)} kPa(a) ${texts(r)}` : texts(r));
  }
  // the inlet end with K out: J1 a static pressure of 2 bar(a) with K out 4 or 0, J2 a reservoir at 1 bar(a) with the K in
  // 2 of an exit: 200 + ρV²/2·(1 − 1 − 2) = 100, V = 10 m/s again, 200 kPa(a) at the inlet of the pipe
  const caution1 = t('core.solver.endKLeftOut', { id: 1, pipe: 1 });
  for (const kOut of [4, 0]) {
    for (const flip of [false, true]) {
      const m = water(M.newModel());
      m.junctions = [node('pressure', 1, { P: q(2, 'bar(a)'), ptype: 'static', pipeK: { 1: { kIn: 0, kOut } } }), res(2, 1, { 1: { kIn: 2, kOut: 0 } })];
      m.pipes = [flip ? tube(1, 2, 1) : tube(1, 1, 2)];
      const { v, r } = solve(m), p = r.ok && r.pipes[1];
      const Q = p ? (flip ? -1 : 1) * p.Q : NaN, Pin = p ? (flip ? p.Pout : p.Pin) : NaN;
      check(`… at the inlet end with K out ${kOut}: 282.743 m³/h, 200 kPa(a) at the inlet of the pipe` + drawn(flip),
        v.ok && r.ok && rel(Q * 3600, Qof(10)) < 1e-9 && Math.abs(Pin - 2e5) < 1e-6 && r.warnings.some((w) => w.text === caution1) === (kOut > 0),
        `${(Q * 3600).toFixed(5)} m³/h, ${(Pin / 1e3).toFixed(6)} kPa(a) ${texts(r)}`);
    }
  }
  // a stagnation pressure keeps its K: 200 − 100 = (1 + 4)·ρV²/2, V = √40 m/s (178.823 m³/h), the stagnation pressure at
  // the end of the pipe 100 + 4·20 = 180 kPa(a), beyond which the node holds its 100 kPa(a)
  {
    const m = water(M.newModel());
    m.junctions = [res(1, 2), node('pressure', 2, { P: q(1, 'bar(a)'), ptype: 'stagnation', pipeK: { 1: { kIn: 4, kOut: 0 } } })];
    m.pipes = [tube(1, 1, 2)];
    const { v, r } = solve(m), p = r.ok && r.pipes[1];
    check('… a stagnation pressure keeps its K in 4: 178.823 m³/h, 180 kPa(a) of stagnation at the end of the pipe and 100 kPa(a) at the node, no caution',
      v.ok && r.ok && rel(p.Q * 3600, Qof(Math.sqrt(40))) < 1e-9 && Math.abs(p.P0out - 1.8e5) < 1e-6 && Math.abs(r.junctions[2].P0in - 1e5) < 1e-6 && !r.warnings.length,
      p ? `${(p.Q * 3600).toFixed(5)} m³/h, P0out ${(p.P0out / 1e3).toFixed(6)} kPa(a) ${texts(r)}` : texts(r));
  }

  // item 8: J1 at 2 bar(a), J3 at 1 bar(a), a PDCV between the two pipes, its fully open K 8, not always controlling
  const pdcv = (props) => {
    const m = water(M.newModel());
    m.junctions = [res(1, 2), node('control', 2, Object.assign({ ctype: 'PDCV', setDP: q(10, 'kPa'), alwaysControl: false, kOpen: 8, special: 'none' }, props)), res(3, 1)];
    m.pipes = [tube(1, 1, 2), tube(2, 2, 3)];
    return m;
  };
  const beyond = (open, held) => t('junctions.control.warn.beyondOpen', { id: 2, open: fmtSI(open / KGF), dp: fmtSI(held / KGF) });
  const pdcvWarn = (r) => r.warnings.some((w) => w.obj === 'j:2' && w.level === 'warning');
  // the ideal valve holds its 10 kPa: the pipes take the other 90 kPa, V = √90 m/s (268.234 m³/h), a velocity head of
  // 45 kPa, at which the fully open valve would lose 8 × 45 = 360 kPa
  {
    const { v, r } = solve(pdcv({}));
    check('item 8: the ideal PDCV holds its 10 kPa at 268.234 m³/h, warning that the fully open valve would lose 360 kPa at that flow',
      v.ok && r.ok && r.states[2] === 'control' && rel(r.pipes[1].Q * 3600, Qof(Math.sqrt(90))) < 1e-9 && Math.abs(r.valves[2].dP - 1e4) < 1e-6 && r.warnings.some((w) => w.text === beyond(3.6e5, 1e4)),
      `${(r.pipes[1].Q * 3600).toFixed(5)} m³/h ${texts(r)}`);
  }
  // forced fully open: K 1 + 8 + 1 = 10 over 100 kPa, V = √20 m/s (126.447 m³/h), 80 kPa across the valve
  {
    const { v, r } = solve(pdcv({ special: 'open' }));
    check('… forced fully open it passes 126.447 m³/h with 80 kPa across it, without that warning',
      v.ok && r.ok && r.states[2] === 'open' && rel(r.pipes[1].Q * 3600, Qof(Math.sqrt(20))) < 1e-9 && Math.abs(r.valves[2].dP - 8e4) < 1e-6 && !pdcvWarn(r),
      `${(r.pipes[1].Q * 3600).toFixed(5)} m³/h ${texts(r)}`);
  }
  // a set drop of 90 kPa: the pipes take 10 kPa, V = √10 m/s (89.411 m³/h), where the fully open valve loses 40 kPa
  {
    const { v, r } = solve(pdcv({ setDP: q(90, 'kPa') }));
    check('… with a set drop of 90 kPa it controls at 89.411 m³/h, within what it passes fully open (40 kPa), without the warning',
      v.ok && r.ok && r.states[2] === 'control' && rel(r.pipes[1].Q * 3600, Qof(Math.sqrt(10))) < 1e-9 && Math.abs(r.valves[2].dP - 9e4) < 1e-6 && !pdcvWarn(r),
      `${(r.pipes[1].Q * 3600).toFixed(5)} m³/h ${texts(r)}`);
  }
  // a fully open K of 0 (the default): an ideal valve without loss never passes more than it can
  {
    const { v, r } = solve(pdcv({ kOpen: 0 }));
    check('… with a fully open K of 0 it never warns', v.ok && r.ok && r.states[2] === 'control' && !pdcvWarn(r), texts(r));
  }
  // time: the set drop falls from 90 to 10 kPa at 30 s; the valve keeps controlling, and the warning covers the steps
  // beyond what it passes fully open
  {
    const m = pdcv({ setDP: q(90, 'kPa') });
    m.junctions[1].time = { use: true, what: 'set', basis: 'absolute', start: 'time', when: [], interp: 'step', repeat: false, tables: [{ t: [0, 30, 60], v: [90, 10, 10], tUnit: 's', vUnit: 'kPa' }] };
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(60, 's'), step: q(30, 's') });
    const tr = PumpIt.time.run(M.effective(m, 'base'));
    const Qs = tr.ok ? [...tr.series.pipes[1].Q].map((x) => x * 3600) : [];
    const w = tr.ok ? tr.warnings.find((x) => x.obj === 'j:2' && x.level === 'warning') : null;
    check('time: from 90 to 10 kPa at 30 s the PDCV keeps controlling (89.411, 268.234, 268.234 m³/h), its warning from 30 to 60 s',
      tr.ok && Qs.length === 3 && rel(Qs[0], Qof(Math.sqrt(10))) < 1e-9 && rel(Qs[1], Qof(Math.sqrt(90))) < 1e-9 && rel(Qs[2], Qof(Math.sqrt(90))) < 1e-9
        && !!w && w.t1 === 30 && w.t2 === 60 && w.n === 2,
      `${Qs.map((x) => x.toFixed(4)).join(', ')} m³/h; ${tr.ok ? tr.warnings.map((x) => `${x.t1}–${x.t2} ${x.text}`).join(' | ') : tr.errors.join('; ')}`);
  }
}

console.log('\nReview of a952425, items 10 and 11 and the static pressure: control valves over time, and the root of a static imposed pressure');
{
  const A = Math.PI * 0.1 ** 2 / 4;
  const Qof = (V) => A * V * 3600; // m³/h at the velocity V (m/s) in the pipes of 100 mm
  const node = (type, id, props) => Object.assign(M.newJunction(type, id, id * 100, 0), { elevation: q(0, 'm') }, props);
  const res = (id, bar) => node('reservoir', id, { liquidElev: q(0, 'm'), surfP: q(bar, 'bar(a)') });
  const tube = (id, up, down, L = 5) => Object.assign(M.newPipe(id, up, down), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(100, 'mm') }, friction: { model: 'explicitF', f: 0.02 } });
  const water = (m) => { m.system.fluid = { kind: 'user', name: 'water', rho: q(1000, 'kg/m³'), mu: q(0.001, 'Pa·s') }; return m; };
  // J1 → control valve J2 → J3 at 1.5 bar(a), pipes of 5 m (fL/D = 1), the fully open K 2 (K = 4 in all): the surface
  // pressure of J1 follows the steps of vals (bar(a)), one every 30 s, the first that of the steady state
  const net = (props, vals) => {
    const m = water(M.newModel());
    m.junctions = [res(1, vals[0]), node('control', 2, Object.assign({ setQ: q(100, 'm³/h'), setP: q(2.5, 'bar(a)'), basis: 'stagnation', alwaysControl: false, kOpen: 2, failAction: 'closed', special: 'none' }, props)), res(3, 1.5)];
    m.pipes = [tube(1, 1, 2), tube(2, 2, 3)];
    m.junctions[0].time = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], interp: 'step', repeat: false, tables: [{ t: vals.map((_, i) => 30 * i), v: vals, tUnit: 's', vUnit: 'bar(a)' }] };
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(30 * (vals.length - 1), 's'), step: q(30, 's') });
    return m;
  };
  const series = (r) => (r.ok ? [...r.series.valves[2].m].map((x) => x * 3.6) : []);
  const events = (r) => (r.ok ? r.events.filter((e) => e.obj === 'j:2').map((e) => e.t + ':' + e.key.split('.').pop()).join(' ') : '');
  const same = (xs, ys) => xs.length === ys.length && xs.every((x, i) => Math.abs(x - ys[i]) < 1e-6 * Math.max(1, Math.abs(ys[i])));
  const finalSteady = (m, bar) => { m.junctions[0].surfP = q(bar, 'bar(a)'); delete m.junctions[0].time; return S.run(M.effective(m, 'base')); };
  const show = (r) => (r.ok ? `${series(r).map((x) => x.toFixed(3)).join(', ')} m³/h; ${events(r)}` : r.errors.join('; '));
  const Q5 = Qof(5); // 50 kPa over K = 4: 5 m/s, 141.372 m³/h

  // item 10: an FCV of 100 m³/h closed for lack of pressure (1 kPa) controls once J1 rises to 3 bar(a) (25 kPa needed)
  {
    const m = net({ ctype: 'FCV' }, [1.51, 3, 3]), r = PumpIt.time.run(M.effective(m, 'base')), s = finalSteady(m, 3);
    check('item 10: an FCV closed for lack of pressure controls again once the supply recovers (0, 100, 100 m³/h), as the steady state at 3 bar(a)',
      same(series(r), [0, 100, 100]) && events(r) === '30:control' && s.ok && s.states[2] === 'control' && rel(s.pipes[1].Q * 3600, 100) < 1e-9, show(r));
  }
  {
    const r = PumpIt.time.run(M.effective(net({ ctype: 'FCV' }, [1.51, 1.51, 1.51]), 'base'));
    check('… with the supply kept low it stays closed, without events', same(series(r), [0, 0, 0]) && events(r) === '', show(r));
  }
  {
    const r = PumpIt.time.run(M.effective(net({ ctype: 'FCV' }, [1.51, 3, 1.51, 1.51, 3]), 'base'));
    check('… a second fall closes it again and a second rise reopens it, without alternating between (0, 100, 0, 0, 100 m³/h)',
      same(series(r), [0, 100, 0, 0, 100]) && events(r) === '30:control 60:closed 120:control', show(r));
  }
  {
    const r = PumpIt.time.run(M.effective(net({ ctype: 'FCV', special: 'closed' }, [3, 3]), 'base'));
    check('… closed by its special condition, it stays closed', same(series(r), [0, 0]), show(r));
  }

  // item 11: a PRV of 2.5 bar(a), fully open at 2 bar(a) (+141.372 m³/h), closes against the reverse flow when J1 falls
  // to 1 bar(a), over time and in the steady state, and opens again when J1 is back at 2 bar(a)
  {
    const m = net({ ctype: 'PRV' }, [2, 1, 1]), r = PumpIt.time.run(M.effective(m, 'base')), s = finalSteady(m, 1);
    check('item 11: a fully open PRV closes against the reverse flow (141.372, 0, 0 m³/h), as the steady state at 1 bar(a)',
      same(series(r), [Q5, 0, 0]) && events(r) === '30:closed' && s.ok && s.states[2] === 'closed' && s.pipes[1].Q === 0, show(r));
  }
  {
    const r = PumpIt.time.run(M.effective(net({ ctype: 'PRV' }, [2, 1, 2]), 'base'));
    check('… and opens fully again when the supply is back (141.372, 0, 141.372 m³/h)', same(series(r), [Q5, 0, Q5]) && events(r) === '30:closed 60:open', show(r));
  }
  {
    const m = net({ ctype: 'PRV', special: 'open' }, [2, 1, 1]), r = PumpIt.time.run(M.effective(m, 'base')), s = finalSteady(m, 1);
    check('… forced fully open by its special condition, it lets the reverse flow through (−141.372 m³/h)',
      same(series(r), [Q5, -Q5, -Q5]) && s.ok && s.states[2] === 'open' && rel(s.pipes[1].Q * 3600, -Q5) < 1e-9, show(r));
  }
  {
    // a PSV of 1.2 bar(a) fully open with 2 bar(a) upstream; at 1 bar(a) the flow would turn back
    const r = PumpIt.time.run(M.effective(net({ ctype: 'PSV', setP: q(1.2, 'bar(a)') }, [2, 1, 1]), 'base'));
    check('… a fully open PSV closes against a reverse flow too (141.372, 0, 0 m³/h)', same(series(r), [Q5, 0, 0]) && events(r) === '30:closed', show(r));
  }

  // a static pressure of 1 bar(a) at the end a of a pipe whose flow comes from a reservoir at 2 bar(a): 100 kPa =
  // (1 + fL/D)·ρV²/2. Drawn from the static pressure, the guess of 1 m/s took the root of the other direction where
  // fL/D < 1 (565.487 m³/h at 2.5 m, against 326.484), and none at fL/D = 1 (a singular system at 5 m)
  for (const [L, V] of [[2.5, Math.sqrt(2e5 / (1000 * 1.5))], [5, 10], [20, Math.sqrt(2e5 / (1000 * 5))]]) {
    for (const flip of [false, true]) {
      const m = water(M.newModel());
      m.junctions = [res(1, 2), node('pressure', 2, { P: q(1, 'bar(a)'), ptype: 'static' })];
      m.pipes = [flip ? tube(1, 1, 2, L) : tube(1, 2, 1, L)];
      const r = S.run(M.effective(m, 'base')), Q = r.ok ? (flip ? 1 : -1) * r.pipes[1].Q * 3600 : NaN;
      check(`a static pressure fed by a pipe of ${L} m: ${Qof(V).toFixed(3)} m³/h towards it` + (flip ? ' (drawn towards it)' : ' (drawn from it)'),
        r.ok && rel(Q, Qof(V)) < 1e-9, r.ok ? `${Q.toFixed(4)} m³/h` : r.errors.join('; '));
    }
  }
}

console.log('\nReview of e6b8f15: a flow given twice in a curve');
{
  // the pump example with its head curve joined by linear interpolation (30.7724 L/s), and a fifth row equal to the first
  const m = PumpIt.examples.get('pump').build();
  const j = m.junctions.find((x) => x.type === 'pump');
  j.curve.fit = 'xy';
  const flow = (mm) => { const r = S.run(M.effective(mm, 'base')); return r.ok ? r.pipes[3].Q * 1000 : NaN; };
  const Q0 = flow(m);
  check('the interpolated curve: 30.7724 L/s in P3', Math.abs(Q0 - 30.7724) < 1e-4, Q0);
  j.curve.x.push(j.curve.x[0]); j.curve.y.push(j.curve.y[0]);
  const e = M.effective(m, 'base'), miss = M.checkJunction(e, M.getObj(e, 'j:' + j.id));
  check('a fifth row equal to the first: the checklist names the flow given twice, before the solution',
    !M.validate(e).ok && miss.includes('head × flow curve: the flow 0 m³/h is given twice'), JSON.stringify(miss));
  j.curve.x.pop(); j.curve.y.pop();
  check('… removing it gives 30.7724 L/s again', M.validate(M.effective(m, 'base')).ok && Math.abs(flow(m) - Q0) < 1e-12);
  j.eff = { x: [0, 20, 20, 40], y: [0, 60, 65, 70], xUnit: 'm³/h', fit: '2' };
  j.npshr = { x: [10, 10], y: [2, 3], xUnit: 'm³/h', yUnit: 'm', fit: '1' };
  const e2 = M.effective(m, 'base'), miss2 = M.checkJunction(e2, M.getObj(e2, 'j:' + j.id));
  check('the efficiency and NPSH required curves too',
    miss2.includes('efficiency curve: the flow 20 m³/h is given twice') && miss2.includes('NPSH required curve: the flow 10 m³/h is given twice'), JSON.stringify(miss2));
  const g = Object.assign(M.newJunction('generic', 9, 0, 0),
    { genModel: 'curve', curve: { x: [0, 10, 10, 30], y: [0, 0.05, 0.2, 0.45], xUnit: 'm³/h', yUnit: 'kgf/cm²', fit: '2' } });
  const e3 = M.effective(m, 'base');
  e3.junctions.push(g);
  const missG = M.checkJunction(e3, g);
  check('… and the loss curve of a generic component', missG.includes('loss curve: the flow 10 m³/h is given twice'), JSON.stringify(missG));
  const c = H.makeCurve([0, 1, 1, 2], [5, 4, 3, 2], 'xy');
  check('an interpolation over a flow given twice stays finite', [0.5, 1, 1.5, 3].every((x) => Number.isFinite(H.evalCurve(c, x))));
}

console.log('\nReview of e6b8f15, items 19 and 22 and the closed discharge: a controlled speed, an exit valve against the flow, a flow of zero');
{
  // 19: a flow control at the pump's own operating point (curve 0/40/80/120 m³/h, 200/120/56/8 m, quadratic fit)
  const m = PumpIt.examples.get('pump').build();
  const j = m.junctions.find((x) => x.type === 'pump');
  j.curve = Object.assign({}, j.curve, { x: [0, 40, 80, 120], y: [200, 120, 56, 8], xUnit: 'm³/h', yUnit: 'm', fit: '2' });
  const free = S.run(M.effective(m, 'base')), pf = free.pumps[j.id];
  Object.assign(j, { mode: 'controlFlow', setQ: q(pf.Q * 3600, 'm³/h') });
  const ctl = S.run(M.effective(m, 'base')), pc = ctl.pumps[j.id];
  check('19 on its curve: 97.4305 m³/h, 33.116 m at 100 %, NPSHR 3.8982 m, 11.2015 kW', free.ok && Math.abs(pf.Q * 3600 - 97.4305) < 1e-3 && Math.abs(pf.NPSHR - 3.8982) < 1e-4 && Math.abs(pf.Pshaft - 11201.5) < 0.1);
  check('19 the flow control at that flow finds 100 % (not 1 %), the same NPSHR and shaft power, no warning of speed nor of the curve',
    ctl.ok && pc.control === 'ok' && Math.abs(pc.speed - 100) < 0.01 && Math.abs(pc.NPSHR - pf.NPSHR) < 1e-6 && rel(pc.Pshaft, pf.Pshaft) < 1e-6
      && !ctl.warnings.some((w) => /speed|curve/i.test(w.text)), `${pc.speed} % ${pc.NPSHR} m ${pc.Pshaft} W ${ctl.warnings.map((w) => w.text).join(' | ')}`);
  Object.assign(j, { setQ: q(60, 'm³/h') });
  const c60 = S.run(M.effective(m, 'base')).pumps[j.id];
  const H60 = (c60.speed / 100) ** 2 * H.evalCurve(H.makeCurve([0, 40, 80, 120].map((x) => x / 3600), [200, 120, 56, 8], '2'), c60.Q / (c60.speed / 100));
  check('19 … and at 60 m³/h a speed whose curve gives the head of the network', c60.control === 'ok' && c60.speed < 100 && Math.abs(H60 - c60.dH) < 1e-6 * c60.dH, `${c60.speed} % ${H60} ${c60.dH}`);

  // 22: an exit valve with K 15 at the end of P2 from a reservoir, the outside at −0.5 and then +0.5 bar(g)
  const TE = PumpIt.time.events;
  const exit = (pout) => {
    const mm = PumpIt.examples.get('exit').build();
    const res = mm.junctions.find((x) => x.type === 'reservoir'), ev = mm.junctions.find((x) => x.type === 'exitvalve');
    const p2 = mm.pipes.find((p) => p.down === ev.id);
    p2.up = res.id; mm.pipes = [p2]; mm.junctions = [res, ev];
    Object.assign(res, { elevation: q(0, 'm'), liquidElev: q(0, 'm'), surfP: q(0, 'bar(g)'), pipeK: {} });
    Object.assign(ev, { elevation: q(0, 'm'), lossModel: 'K', K: 15, Pout: q(pout, 'bar(g)'), pipeK: {} });
    const e = M.effective(mm, 'base'), r = S.run(e), v = r.valves[ev.id];
    const pcv = TE.prepare({ q: 'cv', obj: 'j:' + ev.id, op: '>', value: q(70, '') }, e, { patm: 101325, rho: 1000 });
    const cond = TE.truth(pcv, { t: 0, ta: 0, sol: r, model: e, si: () => NaN, tank: () => null });
    return { r, v, cond, inflow: r.warnings.some((w) => w.text === PumpIt.i18n.t('junctions.exitvalve.warn.inflow', { id: ev.id })) };
  };
  const out = exit(-0.5), inn = exit(0.5);
  check('22 out at −0.5 bar(g): 5.60110 L/s, 10.3235 kPa, K 15, Cv 72.5243, "Cv > 70" true, no inflow warning',
    out.r.ok && Math.abs(out.v.Q * 1000 - 5.60110) < 1e-5 && Math.abs(out.v.dP / 1000 - 10.3235) < 1e-4 && Math.abs(out.v.K - 15) < 1e-9 && Math.abs(out.v.Cv - 72.5243) < 1e-4 && out.cond === true && !out.inflow,
    `${out.v.Q * 1000} ${out.v.K} ${out.v.Cv} ${out.cond}`);
  check('22 in at +0.5 bar(g): the flow and the drop keep their signs, the same K and Cv, "Cv > 70" true, with the inflow warning',
    inn.r.ok && Math.abs(inn.v.Q * 1000 + 5.60110) < 1e-5 && Math.abs(inn.v.dP / 1000 + 10.3235) < 1e-4 && Math.abs(inn.v.K - 15) < 1e-9 && Math.abs(inn.v.Cv - out.v.Cv) < 1e-9 && inn.cond === true && inn.inflow,
    `${inn.v.Q * 1000} ${inn.v.K} ${inn.v.Cv} ${inn.cond}`);

  // a closed discharge: the pump runs without flow, a residue of either sign; a real reverse flow still warns
  const closed = (L) => {
    const mm = PumpIt.examples.get('pump').build();
    mm.pipes.find((p) => p.id === 3).closed = true;
    mm.pipes.find((p) => p.id === 1).length = q(L, 'm');
    return S.run(M.effective(mm, 'base'));
  };
  const reverse = (r) => r.warnings.filter((w) => /[Rr]everse flow/.test(w.text)).map((w) => w.text);
  const c15 = closed(15), c30 = closed(30);
  check('closed P3, P1 of 15 m and of 30 m: 48 m and no warning of a reverse flow (a residue of −2·10⁻²⁸ kg/s before)',
    c15.ok && c30.ok && Math.abs(c15.pumps[2].dH - 48) < 1e-9 && Math.abs(c30.pumps[2].dH - 48) < 1e-9 && !reverse(c15).length && !reverse(c30).length,
    `${c15.pumps[2].m} ${c30.pumps[2].m} ${reverse(c30).join(' | ')}`);
  const back = PumpIt.examples.get('pump').build();
  const pb = back.junctions.find((x) => x.type === 'pump');
  pb.speed = 30; // too slow to lift to the upper tank: the flow goes back through the pump
  const rb = S.run(M.effective(back, 'base'));
  check('… a pump at 30 % that the flow goes back through still warns of it (critical), and the valve after it of its K',
    rb.ok && rb.pumps[pb.id].m < -1 && rb.warnings.some((w) => w.level === 'critical' && w.text === 'Reverse flow in pump J2: the head cannot be predicted by the curve.')
      && rb.warnings.some((w) => w.level === 'caution' && /junction J3/.test(w.text)), reverse(rb).join(' | '));
}

console.log('\nScenarios that change a reservoir connection');
{
  // pump example, J4 bottom 22 m, level 25 m, P3 at 23 m in the base. c1 sets 40 m (free discharge), g1 below c1
  // inherits it, c2 inherits everything, c3 has a level of its own (30 m). The base switches to depths, as the button
  // of the inspector does: every scenario keeps its connection, flow and end pressure
  const m = PumpIt.examples.get('pump').build();
  M.setField(m, 'base', 'j:4', 'pipeK.3.elev', q(23, 'm'));
  const c1 = M.addScenario(m, 'base', 'c1'), g1 = M.addScenario(m, c1.id, 'g1'), c2 = M.addScenario(m, 'base', 'c2'), c3 = M.addScenario(m, 'base', 'c3');
  M.setField(m, c1.id, 'j:4', 'pipeK.3.elev', q(40, 'm'));
  M.setField(m, c3.id, 'j:4', 'liquidElev', q(30, 'm'));
  const toM = (x) => U.toSI(x.value, x.unit, 'length'), def = PumpIt.junctionTypes.get('reservoir');
  const zAt = (jj) => { const z = def.pipeEndElevation(jj, jj.pipeK && jj.pipeK[3], toM); return z !== undefined ? z : toM(jj.elevation); };
  const keep = (jj, i, z) => (jj.connBy !== 'depth' ? [['pipeK.3.elev', q(z, 'm')]] : [['pipeK.3.depth', q(toM(jj.liquidElev) - z, 'm')]]);
  const look = (mm) => mm.scenarios.list.map((s) => { const e = M.effective(mm, s.id), r = S.run(e); return { z: zAt(M.getObj(e, 'j:4')), Q: r.pipes[3].Q, P: r.pipes[3].Pout, by: M.getObj(e, 'j:4').connBy }; });
  const before = look(m);
  M.setKeeping(m, 'base', 'j:4', [['connBy', 'depth'], ['pipeK.3.depth', q(2, 'm')]], (jj) => [zAt(jj)], keep);
  const after = look(JSON.parse(JSON.stringify(m)));
  const sameAll = before.every((b, i) => Math.abs(b.z - after[i].z) < 1e-12 && rel(after[i].Q, b.Q) < 1e-12 && rel(after[i].P, b.P) < 1e-12);
  const i1 = m.scenarios.list.findIndex((s) => s.id === c1.id);
  check('switching the base to depths keeps every scenario where it was (connection, flow, end pressure)', sameAll && after.every((a) => a.by === 'depth'),
    after.map((a) => `${a.z}:${(a.Q * 1000).toFixed(4)}`).join(' '));
  check('… the child with the free discharge keeps 40 m, 19.9124 L/s and the atmosphere at the end (101.325 kPa)',
    after[i1].z === 40 && Math.abs(after[i1].Q * 1000 - 19.9124) < 1e-4 && rel(after[i1].P, 101325) < 1e-5, `${(after[i1].Q * 1000).toFixed(4)} L/s ${after[i1].P} Pa`);
  const ov = (sid) => Object.keys(m.scenarios.list.find((s) => s.id === sid).overrides);
  check('… only the scenarios whose connection would move get a value of their own (c1 and c3, not g1 nor c2)',
    ov(c1.id).includes('j:4|pipeK.3.depth') && ov(c3.id).includes('j:4|pipeK.3.depth') && !ov(g1.id).length && !ov(c2.id).length);
  // the inherited child follows the base afterwards
  M.setField(m, 'base', 'j:4', 'pipeK.3.depth', q(1, 'm'));
  check('… a child that inherits everything still follows the base (24 m)', zAt(M.getObj(M.effective(m, c2.id), 'j:4')) === 24);
}

console.log('\nTODO: an empty value is no zero');
{
  const U = PumpIt.units, M = PumpIt.model, q = M.q;
  check('units: an empty value has no SI value (NaN), not 0 nor the standard atmosphere for a gauge pressure',
    [null, undefined, ''].every((v) => Number.isNaN(U.toSI(v, 'm', 'length')) && Number.isNaN(U.toSI(v, 'bar(g)', 'pressure')) && Number.isNaN(U.toSI(v, '°C', 'temperature')) && Number.isNaN(U.fromSI(v, 'kPa(g)', 'pressure'))));
  check('units: 0 stays 0', U.toSI(0, 'm', 'length') === 0 && U.toSI(0, 'bar(g)', 'pressure', { patm: 1e5 }) === 1e5);
  // a water hammer run with an empty duration: refused by the checklist and by the run (a direct run looped before)
  const m = PumpIt.examples.get('pump').build();
  m.solution.surge = Object.assign(PumpIt.surge.inputs.newControl(), { on: true, duration: q(null, 's') });
  const eff = M.effective(m, 'base'), r = PumpIt.surge.run(eff);
  check('water hammer: an empty duration is refused by the checklist and by the run', PumpIt.surge.inputs.checkControl(eff).includes('control.duration') && !r.ok && r.errors.length === 1, (r.errors || []).join('; '));
  m.solution.surge.duration = q(1, 's'); m.solution.surge.artificial.minFlow = q(null, 'kg/s');
  check('water hammer: an empty least flow of the artificial transient is refused (null >= 0 passed before)', PumpIt.surge.inputs.checkControl(M.effective(m, 'base')).includes('control.minFlow'));
}

console.log('\nTODO: an efficiency curve that cannot be fitted');
{
  // points at one flow (the checklist refuses them; a direct run stopped with an error before)
  const run = (id) => {
    const b = PumpIt.examples.get(id).build(), j = b.junctions.find((x) => x.type === 'pump');
    const ref = S.run(M.effective(b, 'base'));
    j.eff = { x: [10, 10], y: [60, 70], xUnit: 'm³/h', fit: '2' };
    const r = S.run(M.effective(b, 'base'));
    return { r, ref, pr: r.ok ? r.pumps[j.id] : null, id: j.id, warned: r.ok && r.warnings.some((w) => w.obj === 'j:' + j.id && /efficiency curve cannot be fitted/.test(w.text)) };
  };
  const a = run('pump');
  check('pump: an efficiency curve that cannot be fitted leaves the efficiency and the shaft power unknown, with a warning, the flow as before',
    a.r.ok && a.warned && Number.isNaN(a.pr.eta) && Number.isNaN(a.pr.Pshaft) && !a.pr.etaAssumed && rel(a.r.pipes[1].m, a.ref.pipes[1].m) < 1e-12, a.r.ok ? '' : a.r.errors.join('; '));
  const g = run('airPlant');
  check('compressor: it takes the polytropic efficiency of its field, with a warning', g.r.ok && g.warned && g.pr.eta === 0.78 && g.pr.T0out > 0, g.r.ok ? `${g.pr.eta}` : g.r.errors.join('; '));
}

console.log('\nTODO: a roughness as large as the pipe');
{
  // pipe 4 of the air plant, 52.5 mm: 460 mm ran 500 iterations and did not converge before
  const at = (eps, unit = 'mm', model = 'roughness') => {
    const m = PumpIt.examples.get('airPlant').build(), p = m.pipes.find((x) => x.id === 4);
    p.friction = model === 'roughness' ? { model, eps: q(eps, unit), rel: 0, f: 0.02, C: 120 } : { model, eps: q(0, 'mm'), rel: eps, f: 0.02, C: 120 };
    const e = M.effective(m, 'base');
    return { miss: M.checkPipe(e, e.pipes.find((x) => x.id === 4)), r: S.run(e) };
  };
  const big = at(460), rel1 = at(1, '', 'relRoughness'), high = at(30), ok = at(1);
  check('roughness of 460 mm on 52.5 mm: refused by the checklist (ε/D 8.762) and by the solver', big.miss.some((x) => /8\.762.*below 1/.test(x)) && !big.r.ok && /8\.762/.test(big.r.errors.join(' ')), big.miss.join(' | '));
  check('a relative roughness of 1: refused', rel1.miss.some((x) => /below 1/.test(x)) && !rel1.r.ok);
  check('30 mm (ε/D 0.5714): solved with a caution above 0.05; 1 mm (0.019) without it', high.r.ok && !high.miss.length && high.r.warnings.some((w) => w.obj === 'p:4' && /0\.5714/.test(w.text)) && ok.r.ok && !ok.r.warnings.some((w) => w.obj === 'p:4' && /relative roughness/.test(w.text)));
  const e0 = M.effective(PumpIt.examples.get('airPlant').build(), 'base');
  check('hydraulic diameter of a pipe, its reduction applied', rel(M.hydraulicDiameter(Object.assign(M.clone(e0.pipes[0]), { geometry: Object.assign({}, e0.pipes[0].geometry, { kind: 'circular', d: q(100, 'mm') }), idReduction: 10 })), 0.09) < 1e-12);
}


console.log('\nOwn review of 350da79: a valve by Cv, Kv or opening takes the laminar correction of a K');
{
  // a valve of K 3 halfway along pipe 2 of the looped example with an oil of 300 cP, and the same valve by its Cv, its Kv
  // and an opening: one network (24 % apart before, the Cv relation taken without the correction)
  const GAL_MIN = 3.785411784e-3 / 60, oil = { kind: 'user', name: 'oil', rho: q(900, 'kg/m³'), mu: q(300, 'cP') };
  const build = (extra) => {
    const m = PumpIt.examples.get('loop').build();
    m.system.fluid = oil;
    const p = m.pipes.find((x) => x.id === 2), p2 = M.clone(p), L = U.toSI(p.length.value, p.length.unit, 'length');
    const id = Math.max(...m.junctions.map((j) => j.id)) + 1, pid = Math.max(...m.pipes.map((x) => x.id)) + 1;
    const zs = [p.up, p.down].map((k) => { const j = m.junctions.find((x) => x.id === k); return U.toSI(j.elevation.value, j.elevation.unit, 'length'); });
    m.junctions.push(Object.assign(M.newJunction('valve', id, 0, 0), { elevation: q((zs[0] + zs[1]) / 2, 'm') }, extra));
    Object.assign(p2, { id: pid, up: id, down: p.down, length: q(L / 2, 'm') });
    Object.assign(p, { down: id, length: q(L / 2, 'm') });
    m.pipes.push(p2);
    return S.run(M.effective(m, 'base'));
  };
  const A = Math.PI / 4 * M.hydraulicDiameter(M.effective(PumpIt.examples.get('loop').build(), 'base').pipes.find((x) => x.id === 2)) ** 2;
  const Cv = A / GAL_MIN * Math.sqrt(2 * U.PSI / (999 * 3)), Kv = 3600 * A * Math.sqrt(2e5 / (1000 * 3));
  const ref = build({ lossModel: 'K', K: 3 });
  const rows = [['Cv', { lossModel: 'Cv', Cv }], ['Kv', { lossModel: 'Kv', Kv }], ['opening', { lossModel: 'opening', char: 'linear', CvMax: 2 * Cv, open: 50 }]].map(([n, x]) => {
    const r = build(x);
    let w = r.ok ? 0 : Infinity;
    if (r.ok) for (const k in ref.pipes) w = Math.max(w, rel(r.pipes[k].m, ref.pipes[k].m));
    return [n, w];
  });
  check('a valve by Cv, Kv or opening gives the network of its K in laminar flow (24 % apart before)', ref.ok && rows.every(([, w]) => w < 1e-9), rows.map(([n, w]) => `${n} ${w.toExponential(2)}`).join('; '));
}
console.log('\nThe TODO items: a PDCV drawn the other way, and the manual speed of a pump its control drives');
{
  const t = PumpIt.i18n.t;
  const water = (m) => { m.system.fluid = { kind: 'user', name: 'water', rho: q(1000, 'kg/m³'), mu: q(0.001, 'Pa·s') }; return m; };
  const node = (type, id, props) => Object.assign(M.newJunction(type, id, id * 100, 0), { elevation: q(0, 'm') }, props);
  const tube = (id, up, down, dmm = 100) => Object.assign(M.newPipe(id, up, down), { length: q(10, 'm'), geometry: { kind: 'circular', d: q(dmm, 'mm') }, friction: { model: 'explicitF', f: 0.02 } });
  const solve = (m) => { const e = M.effective(m, 'base'); return { v: M.validate(e), r: S.run(e) }; };
  // 500 and 490 kPa(a) of stagnation, a PDCV of open K 1 set to +1 kPa, then drawn the other way and set to −1 kPa, and
  // with an outlet pipe of 80 mm (the K of a reverse flow is referred to the pipe it comes from)
  const pdcv = (rev, set, d2 = 100) => {
    const m = water(M.newModel());
    m.junctions = [node('pressure', 1, { P: q(500, 'kPa(a)'), ptype: 'stagnation' }), node('control', 2, { ctype: 'PDCV', setDP: q(set, 'kPa'), kOpen: 1, alwaysControl: true, special: 'none' }), node('pressure', 3, { P: q(490, 'kPa(a)'), ptype: 'stagnation' })];
    m.pipes = rev ? [tube(1, 2, 1), tube(2, 3, 2, d2)] : [tube(1, 1, 2), tube(2, 2, 3, d2)];
    return solve(m).r;
  };
  const beyond = (r) => r.warnings.filter((w) => w.obj === 'j:2' && w.text.startsWith(t('junctions.control.warn.beyondOpen', { id: 2, open: '', dp: '' }).split(':')[0])).map((w) => w.text);
  const pumping = (r) => r.warnings.some((w) => w.obj === 'j:2' && w.level === 'critical');
  const f1 = pdcv(false, 1), r1 = pdcv(true, -1), f2 = pdcv(false, 1, 80), r2 = pdcv(true, -1, 80);
  check('TODO a PDCV beyond what it passes fully open warns drawn either way, with the same flow and text, and never as pumping',
    f1.ok && r1.ok && Math.abs(f1.valves[2].m + r1.valves[2].m) < 1e-9 * Math.abs(f1.valves[2].m) && beyond(f1).length === 1 && beyond(f1).join() === beyond(r1).join()
    && beyond(f2).length === 1 && beyond(f2).join() === beyond(r2).join() && !pumping(f1) && !pumping(r1) && !pumping(f2) && !pumping(r2), `${beyond(f1)} | ${beyond(r1)} | ${beyond(f2)} | ${beyond(r2)}`);
  // drawn the other way and set to +1 kPa the valve adds pressure along the flow: that warning, not the one of capacity
  const pump1 = pdcv(true, 1);
  check('TODO … a PDCV that adds pressure along a reverse flow is told so, without the warning of capacity', pump1.ok && pumping(pump1) && !beyond(pump1).length, pump1.warnings.map((w) => w.text).join(' | '));

  // a pump of the example, its speed cleared, then put on a flow control: the checklist passes, and the hidden speed
  // changes nothing; on its curve the speed is asked for again
  const pumpRun = (fields) => {
    const m = PumpIt.examples.get('pump').build();
    Object.assign(m.junctions.find((j) => j.type === 'pump'), fields);
    return solve(m);
  };
  const flowCtl = [null, 50, 100, 200].map((sp) => pumpRun({ speed: sp, mode: 'controlFlow', setQ: q(80, 'm³/h') }));
  const pid = PumpIt.examples.get('pump').build().junctions.find((j) => j.type === 'pump').id;
  const speeds = flowCtl.map(({ v, r }) => (v.ok && r.ok ? r.pumps[pid].speed : NaN));
  const curveEmpty = pumpRun({ speed: null, mode: 'curve' });
  check('TODO a pump on a flow control needs no manual speed (cleared, 50, 100 or 200 % give the same speed), and on its curve it does',
    speeds.every((x) => Number.isFinite(x) && Math.abs(x - speeds[2]) < 1e-9) && !curveEmpty.v.ok && JSON.stringify([...curveEmpty.v.undef]).includes(t('junctions.pump.check.speed')), speeds.map((x) => x.toFixed(6)).join(' '));
}
console.log('\nOwn review of e5b265d');
{
  // a line at rest between two equal pressures closes its flow at zero: with a given f or Hazen-Williams (no laminar
  // part, no slope at zero flow) it was left at 6·10⁻⁹ kg/s, 3.9·10⁻⁶ kg/s in pipes of 1 m diameter, and without
  // friction at the first guess, 7.854 kg/s
  const fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  const node = (type, id, props) => Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(0, 'm') }, props);
  const line = (friction, d) => {
    const m = M.newModel();
    m.system.fluid = fluid;
    m.junctions = [node('pressure', 1, { P: q(500, 'kPa(a)'), ptype: 'stagnation' }), node('branch', 2), node('pressure', 3, { P: q(500, 'kPa(a)'), ptype: 'stagnation' })];
    m.pipes = [[1, 1, 2], [2, 2, 3]].map(([id, a, b]) => Object.assign(M.newPipe(id, a, b), { length: q(100, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction }));
    return S.run(M.effective(m, 'base'));
  };
  const rest = [[{ model: 'explicitF', f: 0.02 }, 100], [{ model: 'explicitF', f: 0.02 }, 1000], [{ model: 'hw', C: 120 }, 100], [{ model: 'hw', C: 120 }, 1000], [{ model: 'frictionless' }, 100]].map(([fr, d]) => line(fr, d));
  check('a line at rest between equal pressures has no flow (given f and Hazen-Williams, 100 and 1000 mm; no friction)',
    rest.every((r) => r.ok && r.converged && r.pipes[1].m === 0 && r.pipes[2].m === 0), rest.map((r) => (r.ok ? r.pipes[1].m : r.errors.join())).join(' '));
  // a stopped pump open between two reservoirs at one level: Newton's method halves the flows at each step, and at the
  // rounding of the residual its line search cut every step to 1/1024 (500 iterations, not converged)
  const stopped = () => {
    const m = M.newModel();
    m.system.fluid = Object.assign({}, fluid, { rho: q(998.2, 'kg/m³') });
    m.junctions = [node('reservoir', 1, { liquidElev: q(20, 'm'), surfP: q(0, 'kPa(g)') }),
      node('pump', 2, { mode: 'curve', state: 'offOpen', speed: 100, nPumps: 1, curve: { x: [0, 30, 60], y: [20, 17, 8], xUnit: 'm³/h', yUnit: 'm', fit: '2' } }),
      node('branch', 4, { elevation: q(5, 'm') }), node('reservoir', 3, { liquidElev: q(20, 'm'), surfP: q(0, 'kPa(g)') })];
    m.pipes = [[1, 1, 2, 100], [2, 2, 4, 150], [3, 4, 3, 50]].map(([id, a, b, d]) => Object.assign(M.newPipe(id, a, b), { length: q(100, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction: { model: 'explicitF', f: 0.02 } }));
    return S.run(M.effective(m, 'base'));
  };
  const so = stopped();
  check('a stopped pump open between two reservoirs at one level converges, at rest', so.ok && so.converged && [1, 2, 3].every((id) => so.pipes[id].m === 0), so.ok ? so.converged + ' ' + so.iterations + ' ' + so.pipes[1].m : so.errors.join());

  // Device states that cut a part off when they change together: the devices beside the part are tried one at a time in
  // their other states. Each network failed with "Section without a pressure reference"
  const run = (js, ps) => {
    const m = M.newModel();
    m.system.fluid = fluid;
    m.junctions = js.map(([type, id, props]) => node(type, id, props));
    m.pipes = ps.map(([id, a, b, L, d]) => Object.assign(M.newPipe(id, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction: { model: 'roughness', eps: q(0.046, 'mm') } }));
    const eff = M.effective(m, 'base');
    return { v: M.validate(eff), r: S.run(eff) };
  };
  const res = (id, z) => ['reservoir', id, { elevation: q(z - 2, 'm'), liquidElev: q(z, 'm'), surfP: q(0, 'kPa(g)') }];
  const cv = (id) => ['check', id, { lossModel: 'K', K: 2, vClose: q(0, 'm/s'), dPopen: q(0, 'kPa') }];
  const ctl = (id, ctype, set, more = {}) => ['control', id, Object.assign({ ctype, basis: 'static', alwaysControl: false, kOpen: 2, failAction: 'open', special: 'none', char: 'none' }, set, more)];
  const demand = (id, Q) => ['flow', id, { Q: q(Q, 'm³/h'), dir: 'out' }];
  const fine = ({ v, r }) => v.ok && r.ok && r.converged && !r.warnings.some((w) => w.level === 'critical');
  // two check valves in series around a demand, between a reservoir at 30 m and one at 10 m: the first solution flows
  // back through both, and both closed at once with the demand between them; the one toward 30 m closes, the other feeds
  const a = run([res(1, 30), res(2, 10), ['branch', 3], cv(4), cv(5), demand(6, 5)], [[1, 3, 4, 100, 100], [2, 4, 1, 100, 100], [3, 2, 5, 100, 100], [4, 5, 3, 100, 100], [5, 3, 6, 50, 100]]);
  check('two check valves in series around a demand: the one toward the higher reservoir closes, the other passes the 5 m³/h',
    fine(a) && a.r.states[4] === 'closed' && a.r.states[5] === 'open' && rel(a.r.junctions[5].m, 5 / 3.6) < 1e-9, a.r.ok ? JSON.stringify(a.r.states) + ' ' + a.r.junctions[5].m : a.r.errors.join());
  // a sustaining valve at 23 m fed from a reservoir at 9 m, toward a dead end without demand: closed, at no flow
  const c = run([res(1, 9), ctl(2, 'PSV', { setP: q(55, 'kPa(g)') }, { elevation: q(23, 'm'), failAction: 'closed' }), ['branch', 3], demand(4, 0), res(5, 2)], [[1, 1, 2, 100, 100], [2, 2, 3, 100, 100], [3, 3, 4, 50, 100], [4, 1, 5, 100, 100]]);
  check('a sustaining valve below its setting toward a dead end without demand is closed',
    fine(c) && c.r.states[2] === 'closed' && c.r.valves[2].m === 0, c.r.ok ? JSON.stringify(c.r.states) : c.r.errors.join());
  // a pump with a check valve before a reducing valve whose downstream reservoir stands above its setting: the reducing
  // valve closes and the pump stands against it; the first solution ran the pump against the valve controlling
  const pumpJ = ['pump', 3, { elevation: q(23, 'm'), mode: 'curve', state: 'on', speed: 100, nPumps: 1, noReverse: true, curve: { x: [0, 27, 54], y: [13, 11.05, 5.2], xUnit: 'm³/h', yUnit: 'm', fit: '2' } }];
  const b = run([res(1, 53), ['branch', 2, { elevation: q(30, 'm') }], pumpJ, ['branch', 4, { elevation: q(7, 'm') }], ctl(5, 'PRV', { setP: q(173, 'kPa(g)') }, { elevation: q(6, 'm'), basis: 'stagnation', failAction: 'closed' }), res(6, 57), res(7, 2)],
    [[1, 1, 2, 310, 150], [2, 2, 3, 319, 200], [3, 3, 4, 41, 200], [4, 4, 5, 119, 100], [5, 5, 6, 33, 150], [6, 2, 7, 311, 100]]);
  check('a pump before a reducing valve whose downstream stands above its setting: the valve closes, the pump stands',
    fine(b) && b.r.states[5] === 'closed' && b.r.states[3] === 'shut' && b.r.pumps[3].m === 0 && b.r.pipes[6].m > 0, b.r.ok ? JSON.stringify(b.r.states) : b.r.errors.join());
  // a flow control valve set to 33 m³/h before demands of 22 m³/h, with a sustaining and a reducing valve in series in a
  // loop beside them: fully open, it passes the 22 m³/h
  const d = run([res(1, 40), ctl(2, 'FCV', { setQ: q(33, 'm³/h') }), ['branch', 3], demand(4, 22), ctl(5, 'PSV', { setP: q(150, 'kPa(g)') }), ['branch', 6], ctl(7, 'PRV', { setP: q(580, 'kPa(g)') }), ['branch', 8]],
    [[1, 1, 2, 300, 100], [2, 2, 3, 100, 150], [3, 3, 4, 30, 100], [4, 3, 5, 100, 100], [5, 5, 6, 300, 200], [6, 6, 7, 400, 80], [7, 7, 8, 200, 80], [8, 3, 8, 300, 150]]);
  check('a flow control valve set above what the demands take, beside a sustaining and a reducing valve, is fully open with 22 m³/h',
    fine(d) && d.r.states[2] === 'open' && rel(d.r.valves[2].m, 22 / 3.6) < 1e-9, d.r.ok ? JSON.stringify(d.r.states) + ' ' + d.r.valves[2].m : d.r.errors.join());
  // reservoirs at 9 and 23 m under 400 kPa(g) with five control valves and a check valve: the states that settled
  // alternated, two sustaining valves each changed with the other where one of them alone was the solution, and the 40
  // trials ran out five changes from the states that hold. Reservoir 1 feeds the 33 m³/h of the demands through the
  // check valve, both sustaining valves toward J5 fully open, the reducing and the third sustaining valve closed
  const tank4 = (id, z) => ['reservoir', id, { elevation: q(z - 2, 'm'), liquidElev: q(z, 'm'), surfP: q(400, 'kPa(g)') }];
  const at = (type, id, z, more = {}) => [type, id, Object.assign({ elevation: q(z, 'm') }, more)];
  const e = run([tank4(1, 9), tank4(2, 23), at('branch', 3, 26), at('branch', 4, 28), at('branch', 5, 7),
    ctl(6, 'PRV', { setP: q(530, 'kPa(g)') }, { elevation: q(4, 'm'), kOpen: 0.5, failAction: 'closed' }),
    ctl(7, 'PSV', { setP: q(237, 'kPa(g)') }, { elevation: q(24, 'm'), basis: 'stagnation' }),
    ctl(8, 'PSV', { setP: q(130, 'kPa(g)') }, { elevation: q(17, 'm'), kOpen: 0, failAction: 'closed' }),
    ctl(9, 'FCV', { setQ: q(28, 'm³/h') }, { elevation: q(16, 'm'), basis: 'stagnation', failAction: 'closed' }),
    at('check', 10, 23, { dPopen: q(0, 'kPa') }),
    ctl(11, 'PSV', { setP: q(342, 'kPa(g)') }, { elevation: q(1, 'm'), basis: 'stagnation', kOpen: 0 }),
    at('flow', 12, 28, { Q: q(16, 'm³/h'), dir: 'out' }), at('flow', 13, 7, { Q: q(9, 'm³/h'), dir: 'out' }), at('flow', 14, 26, { Q: q(8, 'm³/h'), dir: 'out' })],
  [[1, 4, 6, 352, 50], [2, 6, 2, 348, 150], [3, 1, 7, 84, 50], [4, 7, 2, 473, 150], [5, 4, 8, 298, 80], [6, 8, 5, 114, 80], [7, 4, 9, 377, 200], [8, 9, 3, 379, 100],
    [9, 1, 10, 451, 150], [10, 10, 4, 38, 200], [11, 4, 11, 411, 80], [12, 11, 5, 424, 150], [13, 4, 12, 478, 80], [14, 5, 13, 394, 80], [15, 3, 14, 425, 150]]);
  const want = { 6: 'closed', 7: 'closed', 8: 'open', 9: 'open', 10: 'open', 11: 'open' };
  check('two sustaining valves that took turns: the states that hold are found, the 33 m³/h of the demands through the check valve',
    fine(e) && Object.keys(want).every((k) => e.r.states[k] === want[k]) && rel(e.r.pipes[9].m, 33 / 3.6) < 1e-9
      && rel(e.r.valves[8].m + e.r.valves[11].m, 9 / 3.6) < 1e-9,
    e.r.ok ? JSON.stringify(e.r.states) + ' ' + e.r.pipes[9].m : e.r.errors.join());
}
{
  // A trial of other states, rejected, left the links numbered as in its own solution: the solution kept read its flows
  // by those numbers. J1 at 22 m drains into J3 at 8 m through P3; the pump beside the closed sustaining valve shut with
  // its check valve, and P2 showed the 93.43 kg/s of P3, P3 none (own review of e5b265d)
  const fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  const node = (type, id, props) => Object.assign(M.newJunction(type, id, 100 * id, 0), props);
  const m = M.newModel();
  m.system.fluid = fluid;
  m.junctions = [
    node('reservoir', 1, { elevation: q(20, 'm'), liquidElev: q(22, 'm'), surfP: q(0, 'kPa(g)') }),
    node('reservoir', 3, { elevation: q(6, 'm'), liquidElev: q(8, 'm'), surfP: q(0, 'kPa(g)') }),
    node('branch', 4, { elevation: q(13, 'm') }),
    node('pump', 5, { elevation: q(14, 'm'), mode: 'curve', speed: 100, nPumps: 1, state: 'on', noReverse: true, curve: { x: [0, 70, 140], y: [33, 28.05, 13.2], xUnit: 'm³/h', yUnit: 'm', fit: '2' } }),
    node('control', 7, { elevation: q(13, 'm'), ctype: 'PSV', setP: q(193, 'kPa(g)'), basis: 'stagnation', alwaysControl: false, kOpen: 0, failAction: 'open', special: 'none', char: 'none' }),
  ];
  m.pipes = [[1, 4, 5, 418, 80], [2, 5, 3, 346, 100], [3, 3, 1, 401, 200], [6, 1, 7, 334, 200], [7, 7, 4, 84, 100]]
    .map(([id, a, b, L, d]) => Object.assign(M.newPipe(id, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction: { model: 'roughness', eps: q(0.046, 'mm') } }));
  const r = solveOk(m);
  // P3 alone between the two surfaces: 14 m = f·(L/D)·V²/2g, f of Colebrook (the reservoirs are stagnation pressures)
  const A3 = Math.PI * 0.2 * 0.2 / 4, g0 = r.g;
  const V3 = bisect((V) => H.frictionFactor(1000 * V * 0.2 / 1e-3, 0.046e-3 / 0.2) * 401 / 0.2 * V * V / (2 * g0) - 14, 1e-3, 20);
  check('a solution kept after a rejected trial of other states reads the flows of its own pipes (P3 carries the 93.43 kg/s, P2 none)',
    r.converged && rel(-r.pipes[3].m, 1000 * A3 * V3) < 1e-6 && [1, 2, 6, 7].every((id) => r.pipes[id].m === 0) && r.states[5] === 'shut' && r.states[7] === 'closed',
    [1, 2, 3, 6, 7].map((id) => 'P' + id + ' ' + r.pipes[id].m.toFixed(4)).join(' ') + ' | independent ' + (1000 * A3 * V3).toFixed(4));
}
{
  // Several parts cut off at the first states, each by a valve of its own: a sustaining valve set at 500 kPa(g) on a
  // line from a reservoir 40 m high, toward a dead end without withdrawal (closed), or a flow control valve set at
  // 12 m³/h before a withdrawal of 10 m³/h (open). Each part took a change of its own, and the trials of one change at a
  // time ran out from four parts on: the calculation stopped with the parts cut off (own review of 5c9c0b5)
  const fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  const lines = (kinds) => {
    const m = M.newModel();
    m.system.fluid = fluid;
    const J = (type, id, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(0, 'm') }, props));
    const P = (a, b, L, d) => m.pipes.push(Object.assign(M.newPipe(m.pipes.length + 1, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction: { model: 'roughness', eps: q(0.046, 'mm') } }));
    J('reservoir', 1, { liquidElev: q(40, 'm'), surfP: q(0, 'kPa(g)') });
    J('reservoir', 2, { liquidElev: q(30, 'm'), surfP: q(0, 'kPa(g)') });
    P(1, 2, 100, 100);
    const valves = [];
    kinds.forEach((kind, i) => {
      const v = 10 + 3 * i, d = v + 1, e = v + 2, set = kind === 'PSV' ? { setP: q(500, 'kPa(g)') } : { setQ: q(12, 'm³/h') };
      J('control', v, Object.assign({ ctype: kind, basis: 'static', alwaysControl: false, kOpen: 2, failAction: 'closed', special: 'none', char: 'none' }, set));
      if (kind === 'PSV') { J('branch', d, {}); J('flow', e, { Q: q(0, 'm³/h'), dir: 'out' }); P(1, v, 100, 100); P(v, d, 100, 100); P(d, e, 50, 100); }
      else { J('flow', d, { Q: q(10, 'm³/h'), dir: 'out' }); P(1, v, 327, 100); P(v, d, 393, 150); }
      valves.push([v, kind]);
    });
    return { valves, r: S.run(M.effective(m, 'base')) };
  };
  const cases = [Array(6).fill('PSV'), Array(6).fill('FCV'), ['PSV', 'FCV', 'PSV', 'FCV', 'PSV', 'FCV', 'PSV', 'FCV']].map(lines);
  check('six sustaining valves toward dead ends close, and eight valves of both kinds take their states, each part cut off at the first states (the calculation stopped from four on)',
    cases.every(({ valves, r }) => r.ok && r.converged && valves.every(([v, kind]) => kind === 'PSV' ? r.states[v] === 'closed' && r.valves[v].m === 0 : r.states[v] === 'open' && rel(r.valves[v].Q * 3600, 10) < 1e-9)),
    cases.map(({ valves, r }) => r.ok ? valves.map(([v]) => r.states[v]).join('/') : r.errors.length + ' errors: ' + r.errors[0]).join(' | '));
}
{
  // Pumps with their check valves against more than the head they give at no flow, two or three in parallel or two in
  // series, or each followed by a check valve of its own, between a reservoir 2 m high and one higher: all shut. Where no
  // reverse flow balances the head (wide pipes),
  // one running did not converge, and the review of the others against those pressures reopened them, so that they took
  // turns; where one runs backwards with a solution, its review shut it and reopened the others at once; in series both
  // running gave a singular system. The solution ended without converging, or alternating, with a pump running backwards
  // at up to 227 kg/s (with check valves of their own, 10⁹ kg/s), or failed (own review of 5c9c0b5). Below the head at no
  // flow, all run forward
  const fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  const curves = { 22: [[0, 62, 124], [22, 17.6, 0]], 30: [[0, 50, 100], [30, 27, 18]], 40: [[0, 100, 200], [40, 38, 25]] };
  const pumps = ([y0, K, series, H2, d, own = true]) => {
    const m = M.newModel();
    m.system.fluid = fluid;
    const J = (type, id, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(0, 'm') }, props));
    const P = (a, b, L) => m.pipes.push(Object.assign(M.newPipe(m.pipes.length + 1, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction: { model: 'roughness', eps: q(0.046, 'mm') } }));
    J('reservoir', 1, { liquidElev: q(2, 'm'), surfP: q(0, 'kPa(g)') });
    J('reservoir', 2, { liquidElev: q(H2, 'm'), surfP: q(0, 'kPa(g)') });
    const pump = () => ({ mode: 'curve', speed: 100, nPumps: 1, state: 'on', noReverse: own, curve: { x: curves[y0][0], y: curves[y0][1], xUnit: 'm³/h', yUnit: 'm', fit: '2' } });
    const ids = [], checks = [];
    if (series) { J('pump', 10, pump()); J('pump', 11, pump()); J('branch', 3, {}); P(1, 10, 100); P(10, 3, 5); P(3, 11, 5); P(11, 2, 100); ids.push(10, 11); }
    else {
      J('branch', 3, {}); J('branch', 4, {}); P(1, 3, 100); P(4, 2, 100);
      for (let k = 0; k < K; k++) {
        J('pump', 10 + k, pump()); P(3, 10 + k, 2); ids.push(10 + k);
        if (own) P(10 + k, 4, 2);
        else { J('check', 20 + k, { lossModel: 'K', K: 2 }); J('branch', 30 + k, {}); P(10 + k, 30 + k, 2); P(30 + k, 20 + k, 2); P(20 + k, 4, 2); checks.push(20 + k); }
      }
    }
    const r = S.run(M.effective(m, 'base'));
    return { r, ids, checks, alternating: r.ok && r.warnings.some((w) => w.text === PumpIt.i18n.t('core.solver.cycling')) };
  };
  const shut = [[22, 2, false, 30, 150], [22, 2, false, 60, 100], [30, 3, false, 45, 150], [40, 3, false, 45, 100], [22, 3, false, 80, 100], [22, 2, true, 80, 250], [22, 2, false, 25, 150, false], [22, 2, false, 45, 250, false], [40, 3, false, 80, 250, false]].map(pumps);
  const run = [[22, 2, false, 12, 150], [40, 3, false, 25, 100]].map(pumps);
  check('pumps with their check valves in parallel or in series, against more than the head they give at no flow, all shut (the solution alternated or did not converge with one running backwards, or failed in series); below it, all run',
    shut.every(({ r, ids, checks, alternating }) => r.ok && r.converged && !alternating && (checks.length ? checks.every((id) => r.states[id] === 'closed') : ids.every((id) => r.states[id] === 'shut' || (r.pumps[id].m === 0 && ids.length === 2))) && ids.every((id) => r.pumps[id].m === 0))
      && run.every(({ r, ids, alternating }) => r.ok && r.converged && !alternating && ids.every((id) => r.states[id] === 'run' && r.pumps[id].m > 0)),
    shut.concat(run).map(({ r, ids, checks, alternating }) => r.ok ? (r.converged ? '' : 'not converged ') + (alternating ? 'alternating ' : '') + ids.map((id, i) => r.states[checks.length ? checks[i] : id] + ' ' + r.pumps[id].m.toFixed(3)).join('/') : r.errors[0]).join(' | '));
}
{
  // A reducing valve that holds a dead end at its setting controls without flow: a flow of −1.3·10⁻²⁶ kg/s closed it (the
  // rule of a valve that controls had no margin for the rounding), the dead end was left isolated, without pressures, as
  // the ids of the model were numbered; kept in control, it warned that it added the 1.53 kgf/cm² it took off (own review
  // of 5c9c0b5)
  const fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  const m = M.newModel();
  m.system.fluid = fluid;
  const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(z, 'm') }, props));
  J('reservoir', 1, 9, { liquidElev: q(40, 'm'), surfP: q(0, 'kPa(g)') });
  J('reservoir', 2, 9, { liquidElev: q(9, 'm'), surfP: q(0, 'kPa(g)') });
  J('branch', 3, 14, {});
  J('control', 4, 1, { ctype: 'PRV', setP: q(175, 'kPa(g)'), basis: 'static', alwaysControl: false, kOpen: 2, failAction: 'open', special: 'none', char: 'none' });
  J('branch', 5, 9, {});
  J('flow', 6, 9, { Q: q(0, 'm³/h'), dir: 'out' });
  [[1, 3, 296, 80], [3, 2, 120, 50], [3, 4, 36, 80], [4, 5, 234, 80], [5, 6, 300, 50]].forEach(([a, b, L, d], i) => m.pipes.push(Object.assign(M.newPipe(i + 1, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction: { model: 'roughness', eps: q(0.046, 'mm') } })));
  const r = S.run(M.effective(m, 'base'));
  const Pset = 175e3 + r.patm, rg = 1000 * r.g;
  check('a reducing valve toward a dead end controls at its setting without flow, the dead end at its pressure, without the warning of a valve that adds pressure (it closed, the dead end without pressures)',
    r.ok && r.converged && r.states[4] === 'control' && rel(r.pipes[4].Pin, Pset) < 1e-9 && rel(r.pipes[5].Pout, Pset + rg * (1 - 9)) < 1e-9 && !r.warnings.some((w) => w.obj === 'j:4' && w.level === 'critical'),
    r.ok ? r.states[4] + ' ' + r.pipes[4].Pin + ' ' + r.pipes[5].Pout + ' ' + r.warnings.filter((w) => w.obj === 'j:4' && w.level === 'critical').map((w) => w.text).join(' ') : r.errors.join());
}

{
  // A check valve whose forward velocity stays below its closing velocity has no state that holds: the result comes with
  // the warning of states that alternate. Beside a reducing valve whose inlet is a dead end (a withdrawal of zero), the
  // first state of that valve left the dead end without a reference, no trial settled, and the calculation stopped with
  // "Section without a pressure reference" there (own review of 5c9c0b5)
  const fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  const res = [false, true].map((prv) => {
    const m = M.newModel();
    m.system.fluid = fluid;
    const J = (type, id, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(0, 'm') }, props));
    const links = [[1, 3, 100], [3, 2, 100]];
    J('reservoir', 1, { liquidElev: q(10.0005, 'm'), surfP: q(0, 'kPa(g)') });
    J('reservoir', 2, { liquidElev: q(10, 'm'), surfP: q(0, 'kPa(g)') });
    J('check', 3, { lossModel: 'K', K: 2, vClose: q(0.5, 'm/s'), dPopen: q(0, 'kPa') });
    if (prv) {
      J('branch', 4, {}); J('branch', 6, {}); J('flow', 7, { Q: q(0, 'm³/h'), dir: 'out' });
      J('control', 5, { ctype: 'PRV', setP: q(50, 'kPa(g)'), basis: 'static', alwaysControl: false, kOpen: 2, failAction: 'open', special: 'none', char: 'none' });
      links.push([4, 5, 10], [5, 6, 10], [6, 2, 10], [4, 7, 5]);
    }
    links.forEach(([a, b, L], i) => m.pipes.push(Object.assign(M.newPipe(i + 1, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(100, 'mm') }, friction: { model: 'roughness', eps: q(0.046, 'mm') } })));
    const r = S.run(M.effective(m, 'base'));
    return { r, alternating: r.ok && r.warnings.some((w) => w.text === PumpIt.i18n.t('core.solver.cycling')) };
  });
  check('a check valve below its closing velocity beside a reducing valve whose inlet is a dead end: the result with the warning of states that alternate, as without that valve (it stopped with a section without a pressure reference)',
    res.every(({ r, alternating }) => r.ok && r.converged && alternating && Math.abs(r.valves[3].m) < 4),
    res.map(({ r, alternating }) => (r.ok ? JSON.stringify(r.states) + (alternating ? ' alternating' : '') + ' ' + r.valves[3].m.toFixed(4) + ' kg/s' : r.errors[0])).join(' | '));
}

{
  // A pass that starts from the solution of other states and does not converge is solved once more from the first guess:
  // a sustaining valve in control, in mains of 0.5 to 2 m, passed 13 t/s backwards; its review closed it, and the
  // solution from those flows crept on steps of 1/1024 and did not converge in 500 iterations, where the first guess
  // converged in 12 (own review of 5c9c0b5)
  const fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  const m = M.newModel();
  m.system.fluid = fluid;
  const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(z, 'm') }, props));
  J('reservoir', 1, 21, { liquidElev: q(23, 'm'), surfP: q(100, 'kPa(g)') });
  J('reservoir', 3, 16, { liquidElev: q(18, 'm'), surfP: q(100, 'kPa(g)') });
  J('branch', 4, 14, {}); J('branch', 5, 15, {}); J('branch', 6, 8, {});
  J('control', 7, 23, { ctype: 'PSV', setP: q(316, 'kPa(g)'), basis: 'stagnation', alwaysControl: false, kOpen: 2, failAction: 'closed', special: 'none', char: 'none' });
  J('pump', 8, 22, { mode: 'curve', speed: 80, nPumps: 1, state: 'on', noReverse: true, curve: { x: [0, 39, 78], y: [11, 8.8, 0], xUnit: 'm³/h', yUnit: 'm', fit: '2' } });
  J('valve', 9, 8, { lossModel: 'Cv', Cv: 166 });
  J('flow', 11, 17, { Q: q(12, 'm³/h'), dir: 'out' });
  const hw = { model: 'hw', C: 120 }, smooth = { model: 'roughness', eps: q(0.046, 'mm') }, rough = { model: 'roughness', eps: q(0.26, 'mm') };
  [[1, 6, 7, 133, 1, hw], [2, 7, 4, 190, 1, smooth], [3, 6, 3, 460, 2, rough], [4, 1, 8, 166, 1, hw], [5, 8, 4, 463, 1, smooth], [7, 3, 5, 438, 0.5, smooth], [8, 1, 9, 431, 1, rough], [9, 9, 6, 351, 1, rough], [11, 5, 11, 305, 1, smooth]]
    .forEach(([id, a, b, L, d, friction]) => m.pipes.push(Object.assign(M.newPipe(id, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'm') }, friction })));
  const eff = M.effective(m, 'base');
  const r = S.run(eff), ref = S.run(eff, { states: { 7: 'closed', 8: 'run' }, exactStates: true });
  check('a sustaining valve closed by its review after a solution of 13 t/s through it, in mains of 0.5 to 2 m: the solution converges, as from the valve closed (it did not converge in 500 iterations)',
    r.ok && r.converged && ref.ok && ref.converged && r.states[7] === 'closed' && r.states[8] === 'run' && Object.keys(ref.pipes).every((id) => Math.abs(r.pipes[id].m - ref.pipes[id].m) < 1e-3 * Math.abs(ref.pipes[9].m)),
    r.ok ? (r.converged ? '' : 'not converged ') + JSON.stringify(r.states) + ' P9 ' + r.pipes[9].m.toFixed(3) + ' / ' + (ref.ok ? ref.pipes[9].m.toFixed(3) : ref.errors[0]) + ' kg/s' : r.errors[0]);
}

{
  // The trials of the search solve once more from the first guess too, with a budget of iterations of their own: a
  // reducing valve whose inlet is a dead end, in mains of 0.5 to 2 m, took its first states in control, the dead end
  // without a reference, and each trial crept on from the solution before it, so that the calculation stopped with
  // "Section without a pressure reference" there. The states found are then those found from them: that valve open
  // beside the dead end, not closed with it isolated (own review of 5c9c0b5)
  const fluid = { kind: 'user', name: 'test liquid', rho: q(1000, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.339, 'kPa(a)') };
  const m = M.newModel();
  m.system.fluid = fluid;
  const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(z, 'm') }, props));
  const ctl = (ctype, set, basis, failAction) => Object.assign({ ctype, basis, alwaysControl: false, kOpen: 0.5, failAction, special: 'none', char: 'none' }, set);
  J('reservoir', 1, 42, { liquidElev: q(44, 'm'), surfP: q(300, 'kPa(g)') });
  for (const [id, z] of [[2, 1], [3, 28], [4, 13], [5, 30], [6, 8]]) J('branch', id, z, {});
  J('control', 7, 18, ctl('PRV', { setP: q(407, 'kPa(g)') }, 'static', 'open'));
  J('generic', 8, 3, { genModel: 'curve', curve: { x: [0, 10, 20, 30], y: [0, 0.05, 0.2, 0.45], xUnit: 'm³/h', yUnit: 'kgf/cm²', fit: '2' } });
  J('control', 9, 12, ctl('PRV', { setP: q(588, 'kPa(g)') }, 'stagnation', 'closed'));
  J('control', 10, 23, ctl('FCV', { setQ: q(28, 'm³/h') }, 'stagnation', 'open'));
  J('flow', 11, 11, { Q: q(28, 'm³/h'), dir: 'out' });
  J('exitvalve', 12, 11, { Pout: q(50, 'kPa(g)'), lossModel: 'Cv', Cv: 47, char: 'linear', open: 100 });
  J('flow', 13, 21, { Q: q(0, 'm³/h'), dir: 'out' });
  const hw = { model: 'hw', C: 120 }, smooth = { model: 'roughness', eps: q(0.046, 'mm') }, rough = { model: 'roughness', eps: q(0.26, 'mm') };
  [[1, 4, 7, 187, 1, hw], [2, 7, 2, 143, 1, smooth], [3, 5, 8, 174, 1, smooth], [4, 8, 4, 434, 1, rough], [5, 2, 1, 259, 0.5, hw], [6, 3, 9, 275, 1, smooth], [7, 9, 4, 404, 1, smooth],
    [8, 3, 6, 25, 2, hw], [9, 2, 10, 58, 1, rough], [10, 10, 1, 366, 1, smooth], [11, 2, 11, 199, 2, hw], [12, 5, 12, 123, 2, smooth], [13, 6, 13, 11, 2, hw]]
    .forEach(([id, a, b, L, d, friction]) => m.pipes.push(Object.assign(M.newPipe(id, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'm') }, friction })));
  const eff = M.effective(m, 'base');
  const r = S.run(eff), from = r.ok ? S.run(eff, { states: r.states, exactStates: true }) : null;
  check('a reducing valve whose inlet is a dead end, in mains of 0.5 to 2 m: a solution, the valve open beside the dead end, as from its own states (it stopped with a section without a pressure reference)',
    r.ok && r.converged && r.states[9] === 'open' && rel(r.pipes[11].m, 28 / 3.6) < 1e-9 && from.ok && from.converged && JSON.stringify(from.states) === JSON.stringify(r.states)
      && Number.isFinite(r.pipes[13].Pout) && Object.keys(r.pipes).every((id) => Math.abs(r.pipes[id].m - from.pipes[id].m) < 1e-6),
    r.ok ? (r.converged ? '' : 'not converged ') + JSON.stringify(r.states) + ' from them ' + (from.ok ? JSON.stringify(from.states) : from.errors[0]) + ' P13 ' + r.pipes[13].Pout : r.errors[0]);
}

// Own review of e5b265d: a pump state or mode that the form does not offer (a file edited by hand, "off") passed the
// checklist, and the calculation stopped with "lk.Hof is not a function"; the checklist names it
{
  const m = PumpIt.examples.get('pump').build();
  const pj = m.junctions.find((j) => j.type === 'pump');
  const missing = (state, mode) => {
    const x = JSON.parse(JSON.stringify(m)), j = x.junctions.find((y) => y.id === pj.id);
    Object.assign(j, { state, mode });
    const v = M.validate(M.effective(x, 'base'));
    return { ok: v.ok, msgs: v.undef.get('j:' + pj.id) || [] };
  };
  const off = missing('off', pj.mode), bad = missing('on', 'speed'), fine = missing('on', pj.mode);
  check('a pump state or mode the form does not offer is named by the checklist ("off", "speed")',
    !off.ok && off.msgs.some((x) => /"off"/.test(x)) && !bad.ok && bad.msgs.some((x) => /"speed"/.test(x)) && fine.ok,
    JSON.stringify([off.msgs, bad.msgs]));
}

console.log(`\n${pass} checks passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
