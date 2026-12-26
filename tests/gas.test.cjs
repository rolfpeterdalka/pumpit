// Compressible mode: the gas physics (T1–T11, appendix B of the specification of the compressible mode, with its names and messages in English)
// and the calculation of models in the compressible regime (T12 onwards). Usage:
//   node tests/gas.test.cjs            the module of this repository (src/core/gas/gas.js, loaded with the core)
//   node tests/gas.test.cjs <file.js>  T1–T11 on another implementation of the same functions (a CommonJS module; thermal models 'isothermal' and 'adiabatic')
const path = require('path');
const { loadCore } = require('./load-core');
const PumpIt = process.argv[2] ? null : loadCore();
const G = process.argv[2] ? require(path.resolve(process.argv[2])) : PumpIt.gas;
let fails = 0;
const ok = (name, cond, info = '') => { if (!cond) fails++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${info ? ` — ${info}` : ''}`); };
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-30, Math.abs(b));
const near = (a, b, tol = 1e-3) => rel(a, b) <= tol;

const air = { MW: 28.9647, k: 1.4, Z: 1, mu: 1.8e-5 };     // air
const gn = { MW: 16.9, k: 1.30, Z: 0.9, mu: 1.1e-5 };     // approximate natural gas

// T1 ideal gas: density, speed of sound, Mach
ok('T1 rho of air at 101325 Pa, 300 K', near(G.density(air, 101325, 300), 1.1766, 2e-3), `${G.density(air, 101325, 300).toFixed(4)} kg/m³`);
ok('T1 a of air at 300 K ≈ 347 m/s', near(G.sound(air, 300), 347.2, 3e-3), `${G.sound(air, 300).toFixed(1)} m/s`);
const Gflux = 1.1766 * 50; // rho·V with V=50 m/s
ok('T1 Mach from G, P, T', near(G.mach(air, Gflux, 101325, 300), 50 / 347.2, 3e-3), `${G.mach(air, Gflux, 101325, 300).toFixed(4)}`);
ok('T1 Z enters rho and a', G.density(gn, 5e6, 320) > 0 && near(G.sound(gn, 320), Math.sqrt(0.9 * 1.30 * (8314.462618 / 16.9) * 320), 1e-9));

// T2 isothermal: closed form there and back (G→P2→G) and consistency of P1²−P2²
{
  const P1 = 5e5, L = 200, D = 0.1, f = 0.02, T = 300;
  const Gm = G.isoGfromP(air, P1, 3e5, L, D, f, T);
  const P2 = G.isoP2fromG(air, P1, Gm, L, D, f, T);
  ok('T2 isothermal G↔P2 consistent', near(P2, 3e5, 1e-6), `P2=${P2.toFixed(1)} Pa`);
}
// T3 isothermal: the march equals the closed form
{
  const P1 = 8e5, L = 500, D = 0.15, f = 0.018, T = 310;
  const Gm = G.isoGfromP(air, P1, 6e5, L, D, f, T);
  const r = G.marchPipe(air, { P1, T1: T, G: Gm, L, D, f, mode: 'isothermal' }, 400);
  ok('T3 isothermal march = closed form', near(r.P2, 6e5, 2e-4), `march ${r.P2.toFixed(1)} vs closed 600000`);
  ok('T3 not choked (M<1/√k)', !r.choked && r.M2 < 1 / Math.sqrt(air.k), `M2=${r.M2.toFixed(3)}, limit ${(1 / Math.sqrt(air.k)).toFixed(3)}`);
}
// T4 isothermal choking happens at M→1/√k (asymptotic approach of the uniform-step march)
{
  const P1 = 5e5, L = 50, D = 0.1, f = 0.02, T = 300, Mlim = 1 / Math.sqrt(air.k);
  const Gc = G.chokedG(air, { P1, T1: T, L, D, f, mode: 'isothermal' }, 4000);
  const r = G.marchPipe(air, { P1, T1: T, G: Gc, L, D, f, mode: 'isothermal' }, 8000);
  ok('T4 critical flow: outlet M close to 1/√k, not beyond', r.M2 > Mlim * 0.95 && r.M2 <= Mlim + 1e-6, `outlet M ${r.M2.toFixed(4)} (1/√k=${Mlim.toFixed(4)})`);
  ok('T4 2% above the critical flow → chokes', G.marchPipe(air, { P1, T1: T, G: Gc * 1.02, L, D, f, mode: 'isothermal' }, 8000).choked);
  ok('T4 90% of the critical flow → does not choke', !G.marchPipe(air, { P1, T1: T, G: Gc * 0.9, L, D, f, mode: 'isothermal' }, 8000).choked);
}
// T5 Fanno: consistent sonic relations (M=1 → ratios=1; derivatives with the right sign)
{
  ok('T5 Fanno T/T*, P/P*, P0/P0* = 1 at M=1', near(G.fannoT(air, 1), 1, 1e-12) && near(G.fannoP(air, 1), 1, 1e-12) && near(G.fannoP0(air, 1), 1, 1e-12));
  ok('T5 Fanno fL*/D = 0 at M=1 and > 0 at M<1', Math.abs(G.fannoFLD(air, 1)) < 1e-12 && G.fannoFLD(air, 0.3) > 0 && G.fannoFLD(air, 0.5) > G.fannoFLD(air, 0.8));
  ok('T5 Fanno P0/P0* minimum at M=1 (subsonic, falls to 1)', G.fannoP0(air, 0.4) > G.fannoP0(air, 0.7) && G.fannoP0(air, 0.7) > 1);
}
// T6 Fanno: the march of M equals the length of the Fanno function, and the ratios P2/P1, T2/T1 agree
{
  const M1 = 0.3, D = 0.1, f = 0.02;
  const Lstar = G.fannoFLD(air, M1) * D / f;              // length up to choking
  const Luse = Lstar * 0.6;
  // march of M² by RK4 over Luse
  let M2v = M1 * M1, h = Luse / 4000;
  for (let i = 0; i < 4000; i++) {
    const k1 = G.fannoDm2dx(air, M2v, D, f);
    const k2 = G.fannoDm2dx(air, M2v + h / 2 * k1, D, f);
    const k3 = G.fannoDm2dx(air, M2v + h / 2 * k2, D, f);
    const k4 = G.fannoDm2dx(air, M2v + h * k3, D, f);
    M2v += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
  }
  const M2 = Math.sqrt(M2v);
  const LfromFn = (G.fannoFLD(air, M1) - G.fannoFLD(air, M2)) * D / f;
  ok('T6 Fanno march of M ↔ function fL*/D', near(LfromFn, Luse, 2e-3), `L march ${Luse.toFixed(3)} vs function ${LfromFn.toFixed(3)}`);
  const P2P1 = G.fannoP(air, M2) / G.fannoP(air, M1), T2T1 = G.fannoT(air, M2) / G.fannoT(air, M1);
  ok('T6 subsonic Fanno: P falls, T falls, M rises', P2P1 < 1 && T2T1 < 1 && M2 > M1, `P2/P1=${P2P1.toFixed(3)} T2/T1=${T2T1.toFixed(3)} M2=${M2.toFixed(3)}`);
}
// T7 Fanno by marchPipe (adiabatic): constant T0 and choking at M=1
{
  const gas = air, P1 = 6e5, T1 = 320, D = 0.1, f = 0.02;
  // G for M1≈0.3
  const a1 = G.sound(gas, T1), rho1 = G.density(gas, P1, T1), Gm = rho1 * 0.3 * a1;
  const M1 = G.mach(gas, Gm, P1, T1);
  const T01 = T1 * G.T0ofT(gas, M1);
  const Lstar = G.fannoFLD(gas, M1) * D / f;
  const r = G.marchPipe(gas, { P1, T1, G: Gm, L: Lstar * 0.98, D, f, mode: 'adiabatic' }, 3000);
  const T02 = r.T2 * G.T0ofT(gas, r.M2);
  ok('T7 adiabatic: T0 constant along the pipe', near(T02, T01, 2e-3), `T0 in ${T01.toFixed(2)} K, out ${T02.toFixed(2)} K`);
  // M expected at 0.98·L* by the exact Fanno function: fannoFLD(M2)=0.02·fannoFLD(M1)
  const target = 0.02 * G.fannoFLD(gas, M1);
  let mlo = M1, mhi = 1;
  for (let i = 0; i < 80; i++) { const mm = (mlo + mhi) / 2; if (G.fannoFLD(gas, mm) > target) mlo = mm; else mhi = mm; }
  ok('T7 adiabatic: M of the march = exact Fanno at 0.98·L*', near(r.M2, mlo, 3e-3), `march M2=${r.M2.toFixed(4)} vs Fanno ${mlo.toFixed(4)}`);
  const rc = G.marchPipe(gas, { P1, T1, G: Gm, L: Lstar * 1.2, D, f, mode: 'adiabatic' }, 3000);
  ok('T7 adiabatic chokes beyond L*', rc.choked && near(rc.M2, 1, 2e-2), `choked=${rc.choked}, M=${rc.M2.toFixed(3)}`);
}
// T8 incompressible limit: small ΔP → the same Darcy loss as the incompressible model
{
  const P1 = 1e7, L = 100, D = 0.2, f = 0.015, T = 300; // high pressure, ΔP<<P1
  const Gm = 200; // kg/(m²s) moderate
  const r = G.marchPipe(air, { P1, T1: T, G: Gm, L, D, f, mode: 'isothermal' }, 400);
  const rho = G.density(air, P1, T), V = Gm / rho;
  const dpInc = f * L / D * rho * V * V / 2;           // incompressible Darcy
  ok('T8 compressible ΔP ≈ incompressible Darcy when ΔP<<P1', near(P1 - r.P2, dpInc, 5e-3), `comp ${(P1 - r.P2).toFixed(0)} Pa vs inc ${dpInc.toFixed(0)} Pa (${(100 * (P1 - r.P2) / P1).toFixed(2)}% of P1)`);
}
// T9 two pipes in series (isothermal): the same ṁ in both, a single intermediate P
{
  const P1 = 7e5, P3 = 4e5, T = 300, D = 0.1, f = 0.02, L1 = 150, L2 = 150;
  // P2 such that G(pipe1,P1→P2) == G(pipe2,P2→P3)
  let lo = P3 + 1, hi = P1 - 1, P2 = 0;
  for (let i = 0; i < 100; i++) {
    P2 = (lo + hi) / 2;
    const g1 = G.isoGfromP(air, P1, P2, L1, D, f, T), g2 = G.isoGfromP(air, P2, P3, L2, D, f, T);
    if (g1 > g2) lo = P2; else hi = P2;
  }
  const g1 = G.isoGfromP(air, P1, P2, L1, D, f, T), g2 = G.isoGfromP(air, P2, P3, L2, D, f, T);
  ok('T9 series: the same mass flux in both pipes', near(g1, g2, 1e-4), `G1=${g1.toFixed(3)} G2=${g2.toFixed(3)}, P2=${(P2 / 1e3).toFixed(1)} kPa`);
  // check by march: pipe 1 with G1 arrives at P2
  const r = G.marchPipe(air, { P1, T1: T, G: g1, L: L1, D, f, mode: 'isothermal' }, 300);
  ok('T9 series checked by the march', near(r.P2, P2, 1e-3), `march P2=${r.P2.toFixed(0)} vs ${P2.toFixed(0)}`);
}

// T10 isothermal network: two pipes in series reproduce the intermediate P of T9
{
  const T = 300, D = 0.1, f = 0.02, A = Math.PI * D * D / 4;
  const nodes = [{ id: 'A', P: 7e5 }, { id: 'B', P: null, inflow: 0 }, { id: 'C', P: 4e5 }];
  const pipes = [{ from: 'A', to: 'B', L: 150, D, f, A, K: 0 }, { from: 'B', to: 'C', L: 150, D, f, A, K: 0 }];
  const r = G.solveGasNetworkIso(air, T, nodes, pipes);
  ok('T10 series network converges', r.ok, `${r.iters} iter`);
  ok('T10 intermediate P ≈ 570.8 kPa (as in T9)', near(r.P.get('B'), 570805, 2e-3), `P_B=${(r.P.get('B') / 1e3).toFixed(1)} kPa`);
  ok('T10 the same ṁ in both pipes', near(r.mdot.get(0), r.mdot.get(1), 1e-6), `ṁ1=${r.mdot.get(0).toFixed(4)} ṁ2=${r.mdot.get(1).toFixed(4)} kg/s`);
}
// T11 branched isothermal network: the mass balance closes at every node
{
  const T = 288, D = 0.08, f = 0.02, A = Math.PI * D * D / 4;
  //  S1(high) ─1─ J ─2─ D1 ;  S2(high) ─3─ J ;  J ─4─ D2(low)
  const nodes = [
    { id: 'S1', P: 6e5 }, { id: 'S2', P: 55e4 }, { id: 'J', P: null, inflow: 0 },
    { id: 'D1', P: 3e5 }, { id: 'D2', P: 2.5e5 },
  ];
  const pipes = [
    { from: 'S1', to: 'J', L: 100, D, f, A }, { from: 'J', to: 'D1', L: 120, D, f, A },
    { from: 'S2', to: 'J', L: 80, D, f, A }, { from: 'J', to: 'D2', L: 150, D, f, A },
  ];
  const r = G.solveGasNetworkIso(air, T, nodes, pipes);
  ok('T11 branched network converges', r.ok, `${r.iters} iter, P_J=${(r.P.get('J') / 1e3).toFixed(1)} kPa`);
  const into = (id) => pipes.reduce((s, p, k) => s + (p.to === id ? r.mdot.get(k) : p.from === id ? -r.mdot.get(k) : 0), 0);
  ok('T11 the mass balance closes at node J', Math.abs(into('J')) < 1e-9, `residual ${into('J').toExponential(2)} kg/s`);
  ok('T11 sum of the sources = sum of the consumers', near(-(into('S1') + into('S2')), into('D1') + into('D2'), 1e-6),
    `sources ${(-(into('S1') + into('S2'))).toFixed(4)} = consumers ${(into('D1') + into('D2')).toFixed(4)} kg/s`);
}

// ------------------------------------------------------------------ models of the app (T12 onwards)
if (PumpIt) {
  const { model: M, solver: S, hyd: H } = PumpIt;
  const q = M.q;
  const Ru = 8314.462618;
  const same = (a, b) => JSON.stringify(Object.assign({}, a, { history: 0 })) === JSON.stringify(Object.assign({}, b, { history: 0 }));
  // a compressible model built from junction rows [id, type, props] and pipe rows [id, up, down, L (m), D (mm), set]
  function gasModel(js, ps, sys = {}) {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal' }, sys);
    for (const [id, type, props] of js) m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), props));
    for (const [id, a, b, L, Dmm, set] of ps) {
      const p = M.newPipe(id, a, b);
      Object.assign(p, { material: { kind: 'user', nps: '4', sch: '40' }, length: q(L, 'm') });
      p.geometry.d = q(Dmm, 'mm');
      if (set) set(p);
      m.pipes.push(p);
    }
    return m;
  }
  const solve = (m, sid = 'base') => {
    const eff = M.effective(m, sid);
    const v = M.validate(eff);
    if (!v.ok) return { ok: false, errors: ['incomplete model: ' + JSON.stringify([...v.undef])] };
    return S.run(eff);
  };
  const customAir = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(1.8e-5, 'Pa·s'), T: q(300, 'K') };

  // T12 the calculation follows the regime of the model (appendix C): the incompressible one does not see the gas path
  {
    const m = PumpIt.examples.get('threeRes').build();
    const r1 = S.run(M.effective(m, 'base'));
    m.system.regime = 'compressible';
    const r2 = S.run(M.effective(m, 'base'));
    m.system.regime = 'incompressible';
    const r3 = S.run(M.effective(m, 'base'));
    ok('T12 incompressible regime: the same result as before', r1.ok && same(r1, r3));
    ok('T12 compressible regime: follows the gas path', r2.ok && r2.regime === 'compressible' && !same(r1, r2), r2.ok ? 'solved' : (r2.errors || []).join('; '));
  }

  // T13 appendix D (example "air"): solves, closes the mass balance, and the pressure of the branch equals an
  // independent calculation (bisection on that pressure, closed isothermal form, isentropic entrance from the vessel),
  // in absolute pressures: the gauge ones of the example plus the atmospheric pressure of the model (R-13). The branch
  // holds the stagnation pressure, as pipes meet in both models (G-53): the outlet stagnation pressure of P1 meets it,
  // and P2 and P3 enter from it through an isentropic acceleration, as P1 from the vessel (with the static pressure of
  // R-31 there, the branch read 455.76 kPa and the vessel gave 1.7702 kg/s)
  {
    const m = PumpIt.examples.get('air').build();
    m.system.fluidGas = Object.assign({}, customAir);
    const r = solve(m);
    ok('T13 example D solves in the compressible mode', r.ok && r.converged, r.ok ? `${r.iterations} iterations` : r.errors.join('; '));
    if (r.ok) {
      const bal = r.pipes[1].m - r.pipes[2].m - r.pipes[3].m;
      ok('T13 the mass balance closes at the branch', Math.abs(bal) < 1e-9 * r.pipes[1].m, `${bal.toExponential(2)} kg/s`);
      const ZRT = Ru / 28.9647 * 300, k = 1.4, e = k / (k - 1), mu = 1.8e-5;
      const fOf = (Gf, D) => H.frictionFactor(Gf * D / mu, 0.046e-3 / D, 2300, 4000);
      // the static pressure where the gas enters a pipe from a node at rest P0 with the mass flux Gf, the stagnation
      // pressure of a static one, and the closed isothermal form between the static pressures of the ends
      const isen = (P0, Gf) => { let P1 = P0; for (let j = 0; j < 60; j++) { const M1 = Gf * Math.sqrt(ZRT) / (Math.sqrt(k) * P1); P1 = P0 * Math.pow(1 + (k - 1) / 2 * M1 * M1, -e); } return P1; };
      const p0of = (P, Gf) => { const Mx = Gf * Math.sqrt(ZRT) / (Math.sqrt(k) * P); return P * Math.pow(1 + (k - 1) / 2 * Mx * Mx, e); };
      const rel = (P1, P2, Gf, L, D) => P1 * P1 - P2 * P2 - Gf * Gf * ZRT * (fOf(Gf, D) * L / D + 2 * Math.log(P1 / P2));
      // the flux from a node at rest P0 to a static pressure P2, and to a node at rest Pb that the outlet stagnation
      // pressure meets; a flux that chokes within the pipe (Mach 1/√k of the isothermal model, G-12) is too much
      const fluxVS = (P0, P2, L, D) => {
        let lo = 0, hi = 2000;
        for (let i = 0; i < 100; i++) { const Gf = (lo + hi) / 2, P1 = isen(P0, Gf), Ps = Gf * Math.sqrt(ZRT); if (P1 > Ps && P2 > Ps && rel(P1, P2, Gf, L, D) > 0) lo = Gf; else hi = Gf; }
        return (lo + hi) / 2;
      };
      const fluxVV = (P0, Pb, L, D) => {
        let lo = 0, hi = 2000;
        for (let i = 0; i < 100; i++) {
          const Gf = (lo + hi) / 2, P1 = isen(P0, Gf), Ps = Gf * Math.sqrt(ZRT);
          if (!(P1 > Ps) || rel(P1, Ps, Gf, L, D) < 0) { hi = Gf; continue; }
          let a = Ps, b = P1; // the outlet static pressure, on the subsonic side of the closed form
          for (let j = 0; j < 80; j++) { const P2 = (a + b) / 2; if (rel(P1, P2, Gf, L, D) > 0) a = P2; else b = P2; }
          if (p0of((a + b) / 2, Gf) > Pb) lo = Gf; else hi = Gf;
        }
        return (lo + hi) / 2;
      };
      const A = (D) => Math.PI * D * D / 4;
      const pa = PumpIt.units.toSI(m.system.patm.value, m.system.patm.unit, 'pressure');
      const P0 = 5e5 + pa, PA = 2.5e5 + pa, PB = 2e5 + pa;
      let lo = PA, hi = P0;
      for (let i = 0; i < 100; i++) { const Pb = (lo + hi) / 2; if (fluxVV(P0, Pb, 200, 0.1) * A(0.1) > (fluxVS(Pb, PA, 150, 0.08) + fluxVS(Pb, PB, 180, 0.08)) * A(0.08)) lo = Pb; else hi = Pb; }
      const Pb = (lo + hi) / 2;
      ok('T13 stagnation pressure of the branch = independent calculation', near(r.junctions[2].P0in, Pb, 1e-7) && near(r.junctions[2].P0out, Pb, 1e-7), `${(r.junctions[2].P0in / 1e3).toFixed(4)} × ${(Pb / 1e3).toFixed(4)} kPa`);
      ok('T13 flows = independent calculation', near(r.pipes[1].m, fluxVV(P0, Pb, 200, 0.1) * A(0.1), 1e-6) && near(r.pipes[3].m, fluxVS(Pb, PB, 180, 0.08) * A(0.08), 1e-6), `ṁ1=${r.pipes[1].m.toFixed(5)} kg/s`);
      ok('T13 the results carry Mach and stagnation', r.pipes[3].Mout > r.pipes[3].Min && r.pipes[3].P0out > r.pipes[3].Pout && r.junctions[2].T === 300);
    }
  }

  // T14 choking: a consumer far below the choke pressure; the outlet Mach stops at 1/√k, the flow at the critical one,
  // and a lower pressure downstream does not increase it (R-24)
  {
    const mk = (Pb) => gasModel([[1, 'reservoir', { surfP: q(5, 'bar(a)'), liquidElev: q(0, 'm') }], [2, 'pressure', { P: q(Pb, 'bar(a)'), ptype: 'static' }]], [[1, 1, 2, 30, 40]], { fluidGas: Object.assign({}, customAir) });
    const r1 = solve(mk(0.5)), r2 = solve(mk(0.2));
    ok('T14 choked pipe detected and warned', r1.ok && r1.pipes[1].choked && r1.warnings.some((w) => w.level === 'critical' && w.obj === 'p:1'));
    if (r1.ok) ok('T14 outlet Mach at the isothermal limit 1/√k', near(r1.pipes[1].Mout, 1 / Math.sqrt(1.4), 1e-6), `M=${r1.pipes[1].Mout.toFixed(6)}`);
    if (r1.ok && r2.ok) ok('T14 the flow does not exceed the critical one', near(r1.pipes[1].m, r2.pipes[1].m, 1e-6), `${r1.pipes[1].m.toFixed(5)} = ${r2.pipes[1].m.toFixed(5)} kg/s`);
    // the critical flux of the closed form, independently: the largest G for which h(P*) ≥ 0, with the isentropic
    // entrance from the vessel (inlet Mach found by bisection on the subsonic branch)
    if (r1.ok) {
      const ZRT = Ru / 28.9647 * 300, k = 1.4, e = k / (k - 1), D = 0.04, L = 30, Ml = 1 / Math.sqrt(k);
      const fOf = (Gf) => H.frictionFactor(Gf * D / 1.8e-5, 0.046e-3 / D, 2300, 4000);
      const chi = (Mx) => Mx * Math.pow(1 + (k - 1) / 2 * Mx * Mx, -e);
      const feasible = (Gf) => {
        const tau = Gf * Math.sqrt(ZRT / k) / 5e5;
        if (tau >= chi(Ml)) return false;
        let a = 0, b = Ml;
        for (let i = 0; i < 100; i++) { const c = (a + b) / 2; if (chi(c) < tau) a = c; else b = c; }
        const P1 = 5e5 * Math.pow(1 + (k - 1) / 2 * a * a, -e), Ps = Gf * Math.sqrt(ZRT);
        return P1 > Ps && P1 * P1 - Ps * Ps - Ps * Ps * (fOf(Gf) * L / D + 2 * Math.log(P1 / Ps)) >= 0;
      };
      let lo = 1, hi = 5000;
      for (let i = 0; i < 200; i++) { const Gf = (lo + hi) / 2; if (feasible(Gf)) lo = Gf; else hi = Gf; }
      const mc = (lo + hi) / 2 * Math.PI * D * D / 4;
      ok('T14 critical flow = independent closed form', near(r1.pipes[1].m, mc, 1e-6), `${r1.pipes[1].m.toFixed(6)} × ${mc.toFixed(6)} kg/s`);
    }
  }

  // T15 one pipe between two static pressures, with a given friction factor, equals isoGfromP (R-31)
  {
    const m = gasModel([[1, 'pressure', { P: q(7, 'bar(a)'), ptype: 'static' }], [2, 'pressure', { P: q(4, 'bar(a)'), ptype: 'static' }]],
      [[1, 1, 2, 150, 100, (p) => { p.friction = { model: 'explicitF', f: 0.02, eps: q(0.046, 'mm'), rel: 0, C: 120 }; }]], { fluidGas: Object.assign({}, customAir) });
    const r = solve(m);
    const ar2 = { MW: 28.9647, k: 1.4, Z: 1, mu: 1.8e-5 };
    const Gx = G.isoGfromP(ar2, 7e5, 4e5, 150, 0.1, 0.02, 300) * Math.PI * 0.01 / 4;
    ok('T15 single pipe = isothermal closed form', r.ok && near(r.pipes[1].m, Gx, 1e-9), r.ok ? `${r.pipes[1].m.toFixed(6)} × ${Gx.toFixed(6)} kg/s` : r.errors.join('; '));
  }

  // T16 regime fields: old models open as incompressible, a gas written as the active fluid (§8.1) becomes the gas of
  // the model, unknown values go back to the defaults, and a change of regime loses nothing (R-02, R-03, §8.5)
  {
    const old = M.newModel();
    delete old.system.regime; delete old.system.gasMode; delete old.system.fluidGas;
    M.normalizeRegime(old);
    ok('T16 an old model opens as incompressible', old.system.regime === 'incompressible' && old.system.gasMode === 'isothermal' && old.system.fluidGas.gas === 'air');
    const spec = M.newModel();
    delete spec.system.regime;
    spec.system.fluid = { kind: 'gas', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: 1.8e-5, T: 300 };
    M.normalizeRegime(spec);
    const g = spec.system.fluidGas;
    ok('T16 a gas in the layout of §8.1 becomes the gas of the model', spec.system.regime === 'compressible' && g.gas === 'custom' && g.MW === 28.9647 && g.mu.value === 1.8e-5 && g.mu.unit === 'Pa·s' && g.T.unit === 'K' && spec.system.fluid.kind === 'water');
    const bad = M.newModel();
    Object.assign(bad.system, { regime: 'gaseous', gasMode: 'polytropic' });
    M.normalizeRegime(bad);
    ok('T16 unknown values go back to the defaults', bad.system.regime === 'incompressible' && bad.system.gasMode === 'isothermal');
    // the Portuguese names of the specification, held by models saved before 19 October 2026, read as the English ones
    const legacy = PumpIt.examples.get('air').build();
    Object.assign(legacy.system, { regime: 'compressivel', gasMode: 'isotermico' });
    const child = legacy.scenarios.list.find((s) => 'sys|gasMode' in s.overrides);
    child.overrides['sys|gasMode'] = 'adiabatico';
    M.normalizeRegime(legacy);
    ok('T16 the old names of the values open as the English ones', legacy.system.regime === 'compressible' && legacy.system.gasMode === 'isothermal' && child.overrides['sys|gasMode'] === 'adiabatic');
    const m = PumpIt.examples.get('air').build();
    const before = JSON.stringify(m.system);
    m.system.regime = 'incompressible';
    const ri = S.run(M.effective(m, 'base'));
    m.system.regime = 'compressible';
    ok('T16 switching the regime erases nothing', JSON.stringify(m.system) === before && ri.ok && !ri.regime, ri.ok ? 'liquid solved' : ri.errors.join('; '));
  }

  // T17 gas library and checklist (R-10, R-11)
  {
    const sys = M.newModel().system;
    sys.fluidGas = Object.assign(M.newGasFluid(), { gas: 'air', T: q(300, 'K') });
    const fl = PumpIt.fluids.evaluateGas(sys);
    const muS = 1.716e-5 * Math.pow(300 / 273.15, 1.5) * (273.15 + 110.4) / (300 + 110.4);
    ok('T17 air of the library: MW, k and μ by Sutherland', fl.MW === 28.9647 && fl.k === 1.4 && near(fl.mu, muS, 1e-12), `μ=${fl.mu.toExponential(4)} Pa·s`);
    ok('T17 normal density of air ≈ 1.2923 kg/m³', near(PumpIt.fluids.normalDensity(28.9647), 1.2923, 1e-4));
    const m = PumpIt.examples.get('air').build();
    m.system.fluidGas = Object.assign({}, customAir, { k: 1 });
    const v = M.validate(M.effective(m, 'base'));
    ok('T17 a custom gas with k ≤ 1 stays pending in the checklist', !v.ok && v.items.some((i) => !i.ok && /k/.test(i.detail || '')));
  }

  // T18 low speed and small drop: the compressible flow is the incompressible one with the mean density (P6)
  {
    const mk = (regime) => gasModel([[1, 'reservoir', { surfP: q(10, 'bar(a)'), liquidElev: q(0, 'm') }], [2, 'pressure', { P: q(9.99, 'bar(a)') }]], [[1, 1, 2, 100, 100]],
      { regime, fluidGas: Object.assign({}, customAir) });
    const rg = solve(mk('compressible'));
    const mi = mk('incompressible');
    mi.system.fluid = { kind: 'user', name: 'air', rho: q(9.995e5 * 28.9647 / (Ru * 300), 'kg/m³'), mu: q(1.8e-5, 'Pa·s'), pv: q(null, 'Pa(a)') };
    const ri = solve(mi);
    ok('T18 low speed: compressible ≈ incompressible', rg.ok && ri.ok && near(rg.pipes[1].m, ri.pipes[1].m, 1e-4), rg.ok && ri.ok ? `${rg.pipes[1].m.toPrecision(7)} × ${ri.pipes[1].m.toPrecision(7)} kg/s, M=${rg.pipes[1].Mout.toFixed(4)}` : '');
  }

  // T19 valves, orifices and nozzles: a K valve is the closed form with f·L/D = 0 and F = K; the K of Cv equals the
  // liquid relation; a restriction orifice and a nozzle choke at the critical flow of their holes
  {
    const k = 1.4, ZRT = Ru / 28.9647 * 300, ar3 = { MW: 28.9647, k, Z: 1, mu: 1.8e-5 };
    // 5 bar(a) → pipe (f·L/D = 0,4) → valve K = 20 → pipe (0,4) → 4,5 bar(a), static nodes: in series by the closed
    // form, the valve being a length of f·L/D = K
    const fx = (p) => { p.friction = { model: 'explicitF', f: 0.02, eps: q(0, 'mm'), rel: 0, C: 120 }; };
    const mv = gasModel([[1, 'pressure', { P: q(5, 'bar(a)'), ptype: 'static' }], [2, 'valve', { lossModel: 'K', K: 20 }], [3, 'pressure', { P: q(4.5, 'bar(a)'), ptype: 'static' }]],
      [[1, 1, 2, 1, 50, fx], [2, 2, 3, 1, 50, fx]], { fluidGas: Object.assign({}, customAir) });
    const rv = solve(mv);
    let glo = 1, ghi = 500;
    const chain = (Gf) => G.isoP2fromG(ar3, G.isoP2fromG(ar3, G.isoP2fromG(ar3, 5e5, Gf, 1, 0.05, 0.02, 300), Gf, 20, 1, 1, 300), Gf, 1, 0.05, 0.02, 300);
    for (let i = 0; i < 200; i++) { const Gf = (glo + ghi) / 2; if (chain(Gf) > 4.5e5) glo = Gf; else ghi = Gf; }
    const mk = (glo + ghi) / 2 * Math.PI * 0.05 * 0.05 / 4;
    ok('T19 K valve = closed form with f·L/D = K', rv.ok && near(rv.pipes[1].m, mk, 1e-7), rv.ok ? `${rv.pipes[1].m.toFixed(6)} × ${mk.toFixed(6)} kg/s` : rv.errors.join('; '));
    const A = Math.PI * 0.05 * 0.05 / 4;
    const Kcv = PumpIt.junctionTypes.shared.gasValveK({ lossModel: 'Cv', Cv: 60 }, 0, A);
    const GAL = 3.785411784e-3 / 60, PSI = 6894.757293168, V = 3, rho = 999;
    const dPcv = (rho / 999) * Math.pow(V * A / GAL / 60, 2) * PSI;
    ok('T19 K of the Cv = liquid relation (Cv 60 in 2")', near(Kcv * rho * V * V / 2, dPcv, 1e-12), `K=${Kcv.toFixed(4)}`);
    // nozzle to the atmosphere from 4 bar(a): choked, m = Cd·A·P0·√(k/(ZRT0))·(2/(k+1))^((k+1)/(2(k−1)))
    const mn = gasModel([[1, 'reservoir', { surfP: q(4, 'bar(a)'), liquidElev: q(0, 'm') }], [2, 'spray', { sprayModel: 'CdA', Cd: 0.8, dHole: q(6, 'mm'), nHoles: 1, Pext: q(1, 'bar(a)') }]],
      [[1, 1, 2, 2, 50]], { fluidGas: Object.assign({}, customAir) });
    const rn = solve(mn);
    if (rn.ok) {
      // P0 and T0: the stagnation state of the end of the pipe that feeds it (decision G-45; the static pressure before),
      // whose temperature is T·(1 + (k−1)/2·M²) in the isothermal model, which holds the static temperature (G-71)
      const P0 = rn.junctions[2].P0in, CdA = 0.8 * Math.PI * 0.006 * 0.006 / 4, Mo = rn.pipes[1].Mout;
      const mc = CdA * P0 * Math.sqrt(k / (ZRT * (1 + (k - 1) / 2 * Mo * Mo))) * Math.pow(2 / (k + 1), (k + 1) / (2 * (k - 1)));
      ok('T19 choked nozzle: isentropic critical flow', rn.junctions[2].choked && near(rn.junctions[2].m, mc, 1e-9), `${rn.junctions[2].m.toFixed(6)} × ${mc.toFixed(6)} kg/s`);
    } else ok('T19 choked nozzle: isentropic critical flow', false, rn.errors.join('; '));
    // restriction orifice of 10 mm in a 50 mm line, 6 → 1 bar(a): choked at the hole (Cc 0.61 for a sharp edge)
    const mo = gasModel([[1, 'reservoir', { surfP: q(6, 'bar(a)'), liquidElev: q(0, 'm') }], [2, 'orifice', { orModel: 'sharp', dO: q(10, 'mm') }], [3, 'pressure', { P: q(1, 'bar(a)'), ptype: 'static' }]],
      [[1, 1, 2, 5, 50], [2, 2, 3, 5, 50]], { fluidGas: Object.assign({}, customAir) });
    const ro = solve(mo);
    if (ro.ok) {
      const j = ro.junctions[2];
      const mc = 0.61 * Math.PI * 0.01 * 0.01 / 4 * j.P0in * Math.sqrt(k / (ZRT * (j.T0in / 300))) * Math.pow(2 / (k + 1), (k + 1) / (2 * (k - 1)));
      ok('T19 restriction orifice chokes at the hole', j.choked && near(j.m, mc, 1e-6), `${j.m.toFixed(6)} × ${mc.toFixed(6)} kg/s`);
    } else ok('T19 restriction orifice chokes at the hole', false, ro.errors.join('; '));
  }

  // T20 a pressure-reducing valve keeps its set pressure downstream (static basis), and a flow control valve its flow
  {
    const m = gasModel([
      [1, 'reservoir', { surfP: q(8, 'bar(g)'), liquidElev: q(0, 'm') }], [2, 'control', { ctype: 'PRV', setP: q(3, 'bar(g)'), basis: 'static', kOpen: 1 }],
      [3, 'branch', {}], [4, 'pressure', { P: q(1, 'bar(g)'), ptype: 'static' }], [5, 'control', { ctype: 'FCV', setQ: q(500, 'kg/h'), kOpen: 1 }], [6, 'pressure', { P: q(0, 'bar(g)'), ptype: 'static' }],
    ], [[1, 1, 2, 50, 50], [2, 2, 3, 50, 50], [3, 3, 4, 100, 25], [4, 3, 5, 20, 40], [5, 5, 6, 20, 40]], { fluidGas: Object.assign({}, customAir) });
    const r = solve(m);
    ok('T20 reducing valve keeps the static pressure downstream', r.ok && near(r.pipes[2].Pin - r.patm, 3e5, 1e-9), r.ok ? `${((r.pipes[2].Pin - r.patm) / 1e5).toFixed(6)} bar(g), ${r.valves[2].state}` : r.errors.join('; '));
    ok('T20 flow control valve sets 500 kg/h', r.ok && near(r.valves[5].m * 3600, 500, 1e-12) && near(r.pipes[5].m * 3600, 500, 1e-9), r.ok ? `${(r.pipes[5].m * 3600).toFixed(9)} kg/h, ${r.valves[5].state}` : '');
  }

  // T21 the advice of §5: a gas-light fluid in the incompressible mode that is fast or loses much pressure, and a gas
  // in the compressible mode that is slow with small drops
  {
    const m = PumpIt.examples.get('air').build();
    m.system.regime = 'incompressible';
    m.system.fluid = { kind: 'user', name: 'air', rho: q(4.2, 'kg/m³'), mu: q(0.0185, 'cP'), pv: q(null, 'Pa(a)') };
    const ri = solve(m);
    ok('T21 incompressible with a fast gas: suggests the compressible mode', ri.ok && ri.warnings.some((w) => w.level === 'caution' && /P1/.test(w.text) && /Mach 0[.,]3/.test(w.text)));
    const ms = PumpIt.examples.get('air').build();
    ms.junctions[2].P = q(4.99, 'bar(g)'); ms.junctions[3].P = q(4.995, 'bar(g)');
    const rs = solve(ms);
    ok('T21 slow compressible: says the incompressible mode would give the same', rs.ok && rs.warnings.length === 1 && rs.warnings[0].level === 'info');
    const rf = solve(PumpIt.examples.get('air').build());
    ok('T21 example D does not get that information', rf.ok && !rf.warnings.some((w) => w.level === 'info'));
  }

  // T22 a flow given as a normal volume (Nm³/h at 0 °C and 101.325 kPa) is a mass flow of ρN·Q (§8.4)
  {
    const m = gasModel([[1, 'reservoir', { surfP: q(6, 'bar(g)'), liquidElev: q(0, 'm') }], [2, 'flow', { Q: q(500, 'Nm³/h'), dir: 'out' }]], [[1, 1, 2, 100, 50]],
      { fluidGas: Object.assign({}, customAir) });
    const r = solve(m);
    const rhoN = 101325 * 28.9647 / (Ru * 273.15);
    ok('T22 normal flow converted to mass', r.ok && near(r.pipes[1].m, 500 / 3600 * rhoN, 1e-9) && near(r.pipes[1].QN * 3600, 500, 1e-9), r.ok ? `${(r.pipes[1].m * 3600).toFixed(4)} kg/h` : r.errors.join('; '));
    const U = PumpIt.units;
    ok('T22 normal units: Nm³/h ↔ kg/s with the normal density', near(U.toSI(500, 'Nm³/h', 'flow', { rhoN }), 500 / 3600 * rhoN, 1e-12) && near(U.fromSI(500 / 3600 * rhoN, 'Nm³/h', 'flow', { rhoN }), 500, 1e-12));
  }

  // ---------------------------------------------------------------- adiabatic model (phase 3)
  const adiab = { gasMode: 'adiabatic', fluidGas: Object.assign({}, customAir) };
  const fx = (f) => (p) => { p.friction = { model: 'explicitF', f, eps: q(0, 'mm'), rel: 0, C: 120 }; };
  const k = 1.4, e = k / (k - 1), ZR = Ru / 28.9647;
  const fac = (Mx) => 1 + (k - 1) / 2 * Mx * Mx;
  // T23 one pipe from a vessel (P0, T0) to a static pressure equals exact Fanno flow with an isentropic entrance
  {
    const P0 = 5e5, T0 = 300, L = 30, D = 0.04, f = 0.02, P2set = 3e5;
    const m = gasModel([[1, 'reservoir', { surfP: q(5, 'bar(a)'), liquidElev: q(0, 'm') }], [2, 'pressure', { P: q(3, 'bar(a)'), ptype: 'static' }]], [[1, 1, 2, L, D * 1000, fx(f)]], adiab);
    const r = solve(m);
    const ar4 = { MW: 28.9647, k, Z: 1, mu: 1.8e-5 };
    const P2of = (M1) => {
      const P1 = P0 * Math.pow(fac(M1), -e);
      const target = G.fannoFLD(ar4, M1) - f * L / D;
      let lo = M1, hi = 1;
      for (let i = 0; i < 200; i++) { const mm = (lo + hi) / 2; if (G.fannoFLD(ar4, mm) > target) lo = mm; else hi = mm; }
      return P1 * G.fannoP(ar4, (lo + hi) / 2) / G.fannoP(ar4, M1);
    };
    let lo = 1e-4, hi = 0.99;
    for (let i = 0; i < 200; i++) { const mm = (lo + hi) / 2; if (G.fannoFLD(ar4, mm) - f * L / D < 0) hi = mm; else lo = mm; }
    let a = 1e-4, b = lo;
    for (let i = 0; i < 200; i++) { const mm = (a + b) / 2; if (P2of(mm) > P2set) a = mm; else b = mm; }
    const M1 = (a + b) / 2, Gx = P0 * Math.sqrt(k / (ZR * T0)) * M1 * Math.pow(fac(M1), -(k + 1) / (2 * (k - 1)));
    const mx = Gx * Math.PI * D * D / 4;
    ok('T23 adiabatic, single pipe: flow = exact Fanno with an isentropic entrance', r.ok && near(r.pipes[1].m, mx, 2e-4), r.ok ? `${r.pipes[1].m.toFixed(6)} × ${mx.toFixed(6)} kg/s` : r.errors.join('; '));
    if (r.ok) {
      const p = r.pipes[1];
      ok('T23 T0 kept in the pipe and the outlet static T = T0/(1+(k−1)/2·M²)', near(p.T0out, T0, 1e-6) && near(p.Tout, T0 / fac(p.Mout), 1e-9), `T0 out ${p.T0out.toFixed(4)} K, T out ${p.Tout.toFixed(3)} K, M ${p.Mout.toFixed(4)}`);
    }
  }

  // T24 a series of pipes: the same mass flow in all, T0 of the source at every junction, the static T falling as the
  // gas speeds up
  {
    const m = gasModel([[1, 'reservoir', { surfP: q(6, 'bar(a)'), liquidElev: q(0, 'm') }], [2, 'branch', {}], [3, 'branch', {}], [4, 'pressure', { P: q(2, 'bar(a)'), ptype: 'static' }]],
      [[1, 1, 2, 100, 50], [2, 2, 3, 100, 50], [3, 3, 4, 100, 50]], adiab);
    const r = solve(m);
    ok('T24 adiabatic series converges', r.ok && r.converged, r.ok ? `${r.iterations} iterations` : r.errors.join('; '));
    if (r.ok) {
      ok('T24 the same mass flow in the three pipes (R-40: 1e-8)', near(r.pipes[2].m, r.pipes[1].m, 1e-8) && near(r.pipes[3].m, r.pipes[1].m, 1e-8));
      ok('T24 T0 of the source at every junction', [2, 3].every((id) => near(r.junctions[id].T0, 300, 1e-9)), `T0 = ${r.junctions[2].T0.toFixed(6)}, ${r.junctions[3].T0.toFixed(6)} K`);
      ok('T24 the static T falls along the series', r.pipes[1].Tout > r.pipes[2].Tout && r.pipes[2].Tout > r.pipes[3].Tout && r.pipes[3].Tout < 300, `${r.pipes[1].Tout.toFixed(2)} > ${r.pipes[2].Tout.toFixed(2)} > ${r.pipes[3].Tout.toFixed(2)} K`);
    }
  }

  // T25 two sources at different temperatures meet at a node: its T0 is the mass-weighted mix (§10.3), and the energy
  // that leaves equals the energy that enters
  {
    const m = gasModel([
      [1, 'reservoir', { surfP: q(6, 'bar(a)'), liquidElev: q(0, 'm'), gasT: q(350, 'K') }], [2, 'reservoir', { surfP: q(5.5, 'bar(a)'), liquidElev: q(0, 'm'), gasT: q(280, 'K') }],
      [3, 'branch', {}], [4, 'pressure', { P: q(2, 'bar(a)'), ptype: 'static' }],
    ], [[1, 1, 3, 80, 50], [2, 2, 3, 60, 50], [3, 3, 4, 120, 65]], adiab);
    const r = solve(m);
    ok('T25 mixing converges', r.ok && r.converged, r.ok ? `${r.iterations} iterations` : r.errors.join('; '));
    if (r.ok) {
      const m1 = r.pipes[1].m, m2 = r.pipes[2].m, Tmix = (m1 * 350 + m2 * 280) / (m1 + m2);
      ok('T25 T0 of the node = mass-weighted mix', near(r.junctions[3].T0, Tmix, 1e-6), `${r.junctions[3].T0.toFixed(4)} × ${Tmix.toFixed(4)} K (ṁ ${m1.toFixed(4)} + ${m2.toFixed(4)} kg/s)`);
      ok('T25 the outlet pipe carries that T0 to its end', near(r.pipes[3].T0out, Tmix, 1e-6) && near(r.pipes[3].m, m1 + m2, 1e-9));
      ok('T25 each source delivers its own T0', near(r.pipes[1].T0in, 350, 1e-9) && near(r.pipes[2].T0in, 280, 1e-9));
    }
  }

  // T26 adiabatic choking: the outlet Mach stops at 1, the flow at the critical one
  {
    const mk = (Pb) => gasModel([[1, 'reservoir', { surfP: q(5, 'bar(a)'), liquidElev: q(0, 'm') }], [2, 'pressure', { P: q(Pb, 'bar(a)'), ptype: 'static' }]], [[1, 1, 2, 30, 40, fx(0.02)]], adiab);
    const r1 = solve(mk(0.5)), r2 = solve(mk(0.2));
    ok('T26 adiabatic choking: outlet Mach 1', r1.ok && r1.pipes[1].choked && near(r1.pipes[1].Mout, 1, 1e-4), r1.ok ? `M=${r1.pipes[1].Mout.toFixed(6)}` : r1.errors.join('; '));
    ok('T26 the flow does not exceed the critical one', r1.ok && r2.ok && near(r1.pipes[1].m, r2.pipes[1].m, 1e-6), r1.ok && r2.ok ? `${r1.pipes[1].m.toFixed(5)} = ${r2.pipes[1].m.toFixed(5)} kg/s` : '');
    // the critical flux of exact Fanno with the isentropic entrance: fannoFLD(M1) = f·L/D
    let lo = 1e-4, hi = 1;
    for (let i = 0; i < 200; i++) { const mm = (lo + hi) / 2; if (G.fannoFLD({ MW: 28.9647, k, Z: 1, mu: 1.8e-5 }, mm) > 0.02 * 30 / 0.04) lo = mm; else hi = mm; }
    const M1 = (lo + hi) / 2, mc = 5e5 * Math.sqrt(k / (ZR * 300)) * M1 * Math.pow(fac(M1), -(k + 1) / (2 * (k - 1))) * Math.PI * 0.04 * 0.04 / 4;
    ok('T26 critical flow = exact Fanno', r1.ok && near(r1.pipes[1].m, mc, 1e-4), r1.ok ? `${r1.pipes[1].m.toFixed(6)} × ${mc.toFixed(6)} kg/s` : '');
  }

  // T27 the example in both thermal models: at low Mach the two agree closely, the adiabatic gas is cooler where it is fast
  {
    const mi = PumpIt.examples.get('air').build();
    const ma = PumpIt.examples.get('air').build();
    ma.system.gasMode = 'adiabatic';
    const ri = solve(mi), ra = solve(ma);
    ok('T27 example D in both thermal models', ri.ok && ra.ok && near(ra.pipes[1].m, ri.pipes[1].m, 1e-2) && ra.pipes[3].Tout < 300 && near(ri.pipes[3].Tout, 300, 1e-12),
      ri.ok && ra.ok ? `ṁ1 iso ${ri.pipes[1].m.toFixed(4)} × adiab ${ra.pipes[1].m.toFixed(4)} kg/s; outlet T of P3 adiab ${ra.pipes[3].Tout.toFixed(2)} K` : '');
  }

  // T28 compressor (§10.5): fixed ratio, curve, flow and discharge control; heating of the gas in the adiabatic model
  {
    const curve = { x: [0, 1000, 2000, 3000], y: [20000, 19000, 16000, 11000], xUnit: 'm³/h', yUnit: 'm', fit: '2' };
    const mk = (mode, pump) => gasModel([[1, 'reservoir', { surfP: q(1, 'bar(a)'), liquidElev: q(0, 'm') }], [2, 'pump', pump], [3, 'pressure', { P: q(2.5, 'bar(a)'), ptype: 'static' }]],
      [[1, 1, 2, 20, 150], [2, 2, 3, 200, 100]], { gasMode: mode, fluidGas: Object.assign({}, customAir) });
    const ra = solve(mk('adiabatic', { mode: 'ratio', ratio: 3, etaGas: 75 }));
    ok('T28 fixed-ratio compressor: P0 out = 3·P0 in', ra.ok && near(ra.junctions[2].P0out / ra.junctions[2].P0in, 3, 1e-9), ra.ok ? `r = ${(ra.junctions[2].P0out / ra.junctions[2].P0in).toFixed(9)}` : ra.errors.join('; '));
    if (ra.ok) {
      const T0in = ra.pumps[2].T0in, T0out = T0in * Math.pow(3, (k - 1) / (k * 0.75));
      ok('T28 polytropic heating T0·r^((k−1)/(k·η)) carried by the next pipe', near(ra.pumps[2].T0out, T0out, 1e-9) && near(ra.pipes[2].T0in, T0out, 1e-6), `${ra.pumps[2].T0out.toFixed(3)} K`);
      ok('T28 power to the gas = ṁ·cp·ΔT0', near(ra.pumps[2].Pgas, ra.pumps[2].m * (k * ZR / (k - 1)) * (T0out - T0in), 1e-9), `${(ra.pumps[2].Pgas / 1e3).toFixed(3)} kW`);
    }
    const rc = solve(mk('isothermal', { mode: 'curve', curve }));
    if (rc.ok) {
      const pr = rc.pumps[2];
      const a2 = H.polyfit([0, 1000, 2000, 3000].map((v) => v / 3600), [20000, 19000, 16000, 11000], 2);
      ok('T28 curve: the isentropic head at the point = the curve at the suction flow', near(pr.dHs, H.polyval(a2, pr.Q), 1e-7), `${pr.dHs.toFixed(2)} × ${H.polyval(a2, pr.Q).toFixed(2)} m`);
    } else ok('T28 curve: the isentropic head at the point = the curve at the suction flow', false, rc.errors.join('; '));
    const rf = solve(mk('isothermal', { mode: 'fixedFlow', fixedFlow: q(1500, 'Nm³/h') }));
    ok('T28 fixed flow in Nm³/h', rf.ok && near(rf.pumps[2].m, 1500 / 3600 * 101325 * 28.9647 / (Ru * 273.15), 1e-9));
    const rd = solve(mk('adiabatic', { mode: 'controlDischarge', setP: q(3, 'bar(a)'), curve }));
    ok('T28 discharge control: static P = 3 bar(a) and the speed the curve asks for', rd.ok && near(rd.pipes[2].Pin, 3e5, 1e-9) && rd.pumps[2].speed > 50 && rd.pumps[2].speed < 100,
      rd.ok ? `P = ${(rd.pipes[2].Pin / 1e5).toFixed(6)} bar(a), speed ${rd.pumps[2].speed.toFixed(2)} %` : rd.errors.join('; '));
  }

  // T29 gauge and absolute pressures (R-13): the example is in gauge pressures; a gauge value is the absolute one less
  // the atmospheric pressure of the model, whatever that is; a pressure at or below vacuum, and an atmospheric pressure
  // that is not above zero, stay pending in the checklist of a gas, and a liquid is not affected
  {
    const tr = PumpIt.i18n.t;
    const ex = () => PumpIt.examples.get('air').build();
    const e0 = ex();
    ok('T29 example D in gauge pressures: 5, 2.5 and 2 bar(g)', [e0.junctions[0].surfP, e0.junctions[2].P, e0.junctions[3].P].map((x) => x.value + ' ' + x.unit).join(', ') === '5 bar(g), 2.5 bar(g), 2 bar(g)');
    // the same line typed in gauge and in absolute pressures, at sea level and at about 1400 m
    const typed = (unit, add, patm) => {
      const m = ex();
      m.system.patm = q(patm, 'bar(a)');
      m.junctions[0].surfP = q(5 + add, unit); m.junctions[2].P = q(2.5 + add, unit); m.junctions[3].P = q(2 + add, unit);
      return m;
    };
    for (const patm of [1.01325, 0.85]) {
      const rg = solve(typed('bar(g)', 0, patm)), ra = solve(typed('bar(a)', patm, patm));
      ok(`T29 gauge = absolute − atmospheric (${patm} bar(a))`, rg.ok && ra.ok && near(rg.pipes[1].m, ra.pipes[1].m, 1e-9) && near(rg.junctions[2].Pin, ra.junctions[2].Pin, 1e-9) && near(rg.patm, patm * 1e5, 1e-12),
        rg.ok && ra.ok ? `ṁ1 ${rg.pipes[1].m.toFixed(6)} × ${ra.pipes[1].m.toFixed(6)} kg/s` : '');
    }
    const vac = (key) => tr('core.checklist.junction.vacuum', { what: tr(key) });
    const pending = (v, id, key) => (v.undef.get('j:' + id) || []).includes(vac(key));
    const below = ex();
    below.junctions[0].surfP = q(-1.5, 'bar(g)');            // −0.49 bar(a)
    below.junctions[2].P = q(0, 'bar(a)');                   // vacuum
    below.junctions[3].P = q(-0.5, 'bar(g)');                // 0.51 bar(a): a vacuum line, which a gas allows
    const vb = M.validate(M.effective(below, 'base'));
    ok('T29 a vessel and a consumer at or below vacuum stay pending, with the field named', !vb.ok && pending(vb, 1, 'junctions.reservoir.check.gasP') && pending(vb, 3, 'junctions.pressure.check.P') && !vb.undef.has('j:4'),
      JSON.stringify([...vb.undef]));
    below.system.regime = 'incompressible';
    ok('T29 a liquid is not checked', M.validate(M.effective(below, 'base')).ok);
    const dev = gasModel([
      [1, 'reservoir', { surfP: q(8, 'bar(g)'), liquidElev: q(0, 'm') }], [2, 'control', { ctype: 'PRV', setP: q(-1.2, 'bar(g)'), basis: 'static', kOpen: 1 }],
      [3, 'branch', {}], [4, 'exitvalve', { Pout: q(-1.1, 'bar(g)') }], [5, 'spray', { sprayModel: 'CdA', Cd: 0.8, dHole: q(6, 'mm'), nHoles: 1, Pext: q(0, 'bar(a)') }],
      [6, 'pump', { mode: 'controlDischarge', setP: q(-2, 'bar(g)') }], [7, 'pressure', { P: q(1, 'bar(g)'), ptype: 'static' }],
    ], [[1, 1, 2, 10, 50], [2, 2, 3, 10, 50], [3, 3, 4, 10, 50], [4, 3, 5, 10, 50], [5, 3, 6, 10, 50], [6, 6, 7, 10, 50]], { fluidGas: Object.assign({}, customAir) });
    const vd = M.validate(M.effective(dev, 'base'));
    ok('T29 set and outside pressures at or below vacuum stay pending: reducing valve, exit valve, nozzle, compressor',
      pending(vd, 2, 'junctions.control.check.setP') && pending(vd, 4, 'junctions.exitvalve.check.Pout') && pending(vd, 5, 'junctions.spray.check.Pext') && pending(vd, 6, 'junctions.pump.check.setP')
      && !vd.undef.has('j:1') && !vd.undef.has('j:7'), JSON.stringify([...vd.undef]));
    const thin = ex();
    thin.system.patm = q(0, 'bar(a)');
    const vs = M.validate(M.effective(thin, 'base'));
    ok('T29 an atmospheric pressure of zero stays pending for a gas', !vs.ok && vs.items.find((i) => i.key === 'sys').detail.includes(tr('core.checklist.fluid.patm')));
  }
}

// ------------------------------------------------------------------ review of 6c4f0fa
// Item 2: the volume flows of a pipe follow the ends of its reference direction, as rhoIn, rhoOut, Vin and Vout; a pipe
// turned against the flow keeps Q·ρ = ṁ at each end (Q at the start of the reference direction, Qout at its end).
if (PumpIt) {
  const M = PumpIt.model;
  const solve = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const m = PumpIt.examples.get('air').build();
  const a = solve(m).pipes[1];
  M.swapEnds(m.pipes.find((p) => p.id === 1));
  const b = solve(m).pipes[1];
  const h = (x) => (x * 3600).toFixed(2);
  const ends = (r) => near(r.Q * r.rhoIn, r.m, 1e-12) && near(r.Qout * r.rhoOut, r.m, 1e-12);
  ok('6c4f0fa-2 J1 → J2: Q·ρ = ṁ at each end, 921.13 and 1210.99 m³/h', ends(a) && near(a.Q * 3600, 921.13, 1e-5) && near(a.Qout * 3600, 1210.99, 1e-5), `${h(a.Q)} ${h(a.Qout)}`);
  ok('6c4f0fa-2 reversed: −1210.99 at the start and −921.13 at the end, Q·ρ = ṁ at each end', ends(b) && b.m < 0
    && near(b.Q * 3600, -1210.99, 1e-5) && near(b.Qout * 3600, -921.13, 1e-5) && near(b.rhoIn, 5.278765, 1e-6) && near(b.rhoOut, 6.939835, 1e-6), `${h(b.Q)} ${h(b.Qout)} m ${b.m}`);
}

// Item 3: a compressor under flow control reads its efficiency at the speed the control finds, whatever speed was typed
// before, in the isothermal and the adiabatic models (with the temperature the gas leaves with); a fitted efficiency
// above 100 % gives no power to the gas and a warning
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  const pump = (gasMode, mode, speed, eff) => {
    const m = PumpIt.examples.get('pump').build();
    Object.assign(m.system, { regime: 'compressible', gasMode });
    const j2 = m.junctions.find((j) => j.id === 2);
    Object.assign(j2, { mode, speed, setQ: q(80, 'm³/h') });
    if (eff) j2.eff = eff;
    const r = PumpIt.solver.run(M.effective(m, 'base'));
    return { r, p: r.pumps[2] };
  };
  const a = pump('isothermal', 'controlFlow', 100).p, b = pump('isothermal', 'controlFlow', 70).p;
  // the set volume flow is that of the suction at rest, as on the curve (review of e6b8f15, item 21; 90.8229 % before,
  // when the set flow read the pressure of the node): the compressor shows the 80 m³/h set
  ok('6c4f0fa-3 isothermal, flow control after 100 % and after 70 %: 90.8232 %, 79.121 % and 11.147 W in both, 80 m³/h at the suction',
    [a, b].every((p) => near(p.Q * 3600, 80, 1e-8) && near(p.speed, 90.82324, 1e-6) && near(p.eta * 100, 79.121, 1e-5) && near(p.Pgas, 11.147, 1e-4)), `${a.eta * 100} ${b.eta * 100} ${a.Pgas} ${b.Pgas}`);
  const fx = pump('isothermal', 'curve', a.speed).p;
  ok('6c4f0fa-3 isothermal: the same as the machine at that fixed speed', near(fx.eta, a.eta, 1e-6) && near(fx.Pgas, a.Pgas, 1e-6), `${fx.eta * 100} ${fx.Pgas}`);
  const c = pump('adiabatic', 'controlFlow', 100), d = pump('adiabatic', 'controlFlow', 70);
  const e = pump('adiabatic', 'curve', c.p.speed);
  ok('6c4f0fa-3 adiabatic: the same speed, efficiency, power and discharge temperatures after 100 % and after 70 %',
    near(c.p.speed, d.p.speed, 1e-9) && near(c.p.eta, d.p.eta, 1e-9) && near(c.p.Pgas, d.p.Pgas, 1e-9) && near(c.p.T0out, d.p.T0out, 1e-12) && near(c.r.pipes[2].Tout, d.r.pipes[2].Tout, 1e-12),
    `${c.p.speed} ${d.p.speed}`);
  // T0 out: the reservoir J1 sits 3 m above the suction, so the gas reaches it at 293.15 + g·3/cp = 293.1793 K (G-39);
  // the power with the viscosity of each pipe at the temperature of its gas (G-74: 11.140 W at the one of the model)
  ok('6c4f0fa-3 adiabatic: as at the fixed speed, 79.121 %, 11.142 W, T0 out 293.5936 K and 293.5824 K at the end of P2',
    near(c.p.eta * 100, 79.121, 1e-5) && near(c.p.Pgas, 11.142, 1e-4) && Math.abs(c.p.T0out - 293.5936) < 1e-4 && Math.abs(c.r.pipes[2].Tout - 293.5824) < 1e-4
    && near(e.p.eta, c.p.eta, 1e-6) && near(e.p.Pgas, c.p.Pgas, 1e-6) && Math.abs(e.r.pipes[2].Tout - c.r.pipes[2].Tout) < 1e-6, `${c.p.eta * 100} ${c.p.Pgas} ${c.p.T0out} ${c.r.pipes[2].Tout}`);
  const hi = pump('isothermal', 'curve', 100, { x: [0, 40, 80, 120], y: [0, 85, 98, 99], xUnit: 'm³/h', fit: '2' });
  const wh = hi.r.warnings.filter((w) => w.obj === 'j:2' && w.text.includes('outside 0 to 100%'));
  ok('6c4f0fa-4 a compressor whose fitted efficiency passes 100 %: no power to the gas, a warning', hi.p.eta > 1 && Number.isNaN(hi.p.Pgas) && hi.p.etaInvalid && wh.length === 1, `${hi.p.eta * 100}`);
}

// Review of aca2807, case 9: the Reynolds numbers of the transition are checked in the compressible mode too
console.log('\nReview of aca2807, case 9 in the compressible mode');
{
  const m = PumpIt.examples.get('air').build();
  Object.assign(m.system, { reLam: 300000, reTurb: 3000 });
  const v = PumpIt.model.validate(PumpIt.model.effective(m, 'base'));
  // the effective K of a valve drawn against the flow of a gas (review of aca2807, beside case 10)
  const kOf = (flip) => {
    const g = PumpIt.examples.get('air').build();
    const v = PumpIt.model.newJunction('valve', 9, 200, 200);
    Object.assign(v, { elevation: PumpIt.model.q(0, 'm'), lossModel: 'K', K: 5 });
    g.junctions.push(v);
    const p1 = g.pipes.find((p) => p.id === 1), p9 = PumpIt.model.newPipe(9, 9, 2);
    Object.assign(p9, JSON.parse(JSON.stringify({ material: p1.material, geometry: p1.geometry, friction: p1.friction, length: p1.length })));
    p1.down = 9; g.pipes.push(p9);
    if (flip) for (const p of [p1, p9]) [p.up, p.down] = [p.down, p.up];
    const r = PumpIt.solver.run(PumpIt.model.effective(g, 'base'));
    return r.ok ? r.junctions[9] : { K: NaN, m: NaN, err: r.errors };
  };
  const ka = kOf(false), kb = kOf(true);
  ok('aca2807-10 gas: a valve of K 5 drawn against the flow gives the same effective K as drawn with it', ka.m > 0 && kb.m < 0 && Math.abs(ka.K - kb.K) < 1e-6 * ka.K && ka.K > 0, `${ka.K} ${kb.K}`);
  ok('aca2807-9 a gas with inverted limits: the system is pending', !v.ok && v.items.find((i) => i.key === 'sys').detail.includes(PumpIt.i18n.t('core.checklist.fluid.reynolds')));
}

console.log('\nReview of ab3e0d1, bug 1: a gas pipe of no friction on a slope');
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  // the case of the report: the source of example D, 500 m of pipe and an imposed demand at the elevation z
  const run = (z, friction, Qkg, mode) => {
    const m = PumpIt.examples.get('air').build();
    m.system.gasMode = mode;
    const source = Object.assign(m.junctions[2], { id: 1 });
    const demand = Object.assign(M.newJunction('flow', 2, 0, 0), { elevation: q(z, 'm'), Q: q(Qkg, 'kg/s'), dir: 'out' });
    m.junctions = [source, demand];
    m.pipes = m.pipes.slice(0, 1);
    Object.assign(m.pipes[0], { length: q(500, 'm'), friction });
    const e = M.effective(m, 'base'), s = PumpIt.solver.run(e);
    const conv = s.ok && !s.warnings.some((w) => /converge/i.test(w.text));
    return { e, s, r: s.ok ? s.pipes[1] : null, ok: M.validate(e).ok && conv, zs: PumpIt.units.toSI(source.elevation.value, source.elevation.unit, 'length') };
  };
  const none = { model: 'frictionless' };
  for (const mode of ['isothermal', 'adiabatic']) {
    const h = run(0, none, 0.1, mode), up = run(500, none, 0.1, mode), dn = run(-500, none, 0.1, mode);
    const all = h.ok && up.ok && dn.ok;
    ok(`ab3e0d1-1 ${mode}: the three cases solve and converge`, all, all ? '' : [h, up, dn].map((o) => (o.s.errors || []).join('; ')).join(' | '));
    if (!all) continue;
    ok(`ab3e0d1-1 ${mode}: the imposed flow is honoured`, [h, up, dn].every((o) => Math.abs(o.r.m - 0.1) < 1e-9));
    ok(`ab3e0d1-1 ${mode}: a horizontal pipe keeps its pressure`, near(h.r.Pout, h.r.Pin, 1e-9), `${h.r.Pin.toFixed(3)} → ${h.r.Pout.toFixed(3)} Pa`);
    ok(`ab3e0d1-1 ${mode}: the pressure falls on the rise and grows on the descent`, up.r.Pout < h.r.Pout - 1e4 && dn.r.Pout > h.r.Pout + 1e4,
      `rise ${up.r.Pout.toFixed(2)}, level ${h.r.Pout.toFixed(2)}, descent ${dn.r.Pout.toFixed(2)} Pa`);
    // an independent column of gas at low flow, with the absolute T and the specific R: isothermal, P2/P1 =
    // exp(−g·Δz/(Z·R·T)); adiabatic, the gas cools by g·Δz/cp as it rises (G-39), so the column is isentropic,
    // P2/P1 = (1 − g·Δz/(cp·T))^(cp/(Z·R))
    const fl = PumpIt.fluids.evaluateGas(h.e.system), g = 9.80665 * (h.e.system.gravity || 1), R = 8314.462618 / fl.MW, cp = fl.k * R / (fl.k - 1);
    for (const z of [500, -500]) {
      const lo = run(z, none, 1e-6, mode);
      const dz = z - lo.zs;
      const col = mode === 'isothermal' ? Math.exp(-g * dz / (fl.Z * R * fl.T)) : Math.pow(1 - g * dz / (cp * fl.T), cp / (fl.Z * R));
      ok(`ab3e0d1-1 ${mode}: at low flow P2/P1 = the gas column (z ${z} m)`, lo.ok && near(lo.r.Pout / lo.r.Pin, col, 1e-7), lo.ok ? `${(lo.r.Pout / lo.r.Pin).toFixed(10)} × ${col.toFixed(10)}` : (lo.s.errors || []).join('; '));
    }
    // continuity as the friction tends to zero, on the rise and on the descent
    for (const [z, o0] of [[500, up], [-500, dn]]) {
      const fs = [1e-3, 1e-4, 1e-5, 1e-6, 1e-7, 1e-9].map((f) => run(z, { model: 'explicitF', f }, 0.1, mode));
      const gaps = fs.map((o) => (o.ok ? Math.abs(o.r.Pout - o0.r.Pout) : NaN));
      ok(`ab3e0d1-1 ${mode}: the pressure is continuous as f → 0 (z ${z} m)`, gaps.every((d, i) => Number.isFinite(d) && (i === 0 || d < gaps[i - 1])) && gaps[gaps.length - 1] < 1e-3,
        gaps.map((d) => d.toExponential(1)).join(' '));
    }
  }
  // a compressor at a fixed ratio beside a pipe of no loss on a slope reads the Mach at the end of that pipe
  for (const mode of ['isothermal', 'adiabatic']) {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode });
    m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'air', Z: 1, T: q(300, 'K') });
    const J = (type, id, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(0, 'm') }, props));
    J('reservoir', 1, { surfP: q(1, 'bar(a)'), liquidElev: q(0, 'm') });
    J('pump', 2, { mode: 'ratio', ratio: 2, state: 'on' });
    J('pressure', 3, { P: q(1.5, 'bar(a)'), ptype: 'static', elevation: q(200, 'm') });
    for (const [id, a, b, L, Dmm, friction] of [[1, 1, 2, 30, 100, { model: 'frictionless' }], [2, 2, 3, 300, 50, { model: 'explicitF', f: 0.02 }]]) {
      const p = Object.assign(M.newPipe(id, a, b), { material: { kind: 'user', nps: '4', sch: '40' }, length: q(L, 'm'), friction });
      p.geometry.d = q(Dmm, 'mm');
      m.pipes.push(p);
    }
    m.junctions[0].elevation = q(-100, 'm');
    const e = M.effective(m, 'base'), r = M.validate(e).ok ? PumpIt.solver.run(e) : { ok: false, errors: ['incomplete model'] };
    ok(`ab3e0d1-1 ${mode}: a fixed-ratio compressor after a pipe of no loss keeps P0 out = 2·P0 in`, r.ok && r.pumps[2].m > 0 && near(r.junctions[2].P0out / r.junctions[2].P0in, 2, 1e-9),
      r.ok ? `r = ${(r.junctions[2].P0out / r.junctions[2].P0in).toFixed(10)}, ṁ ${r.pumps[2].m.toFixed(4)} kg/s` : r.errors.join('; '));
  }
}

console.log('\nReview of 6043c80, bug 1: the potential energy in the energy balance of the adiabatic model');
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  const g = 9.80665, cp = 1.4 * (8314.462618 / 28.9647) / 0.4;
  // the case of the report: the source of example D as a stagnation pressure, 1000 m of pipe and a demand of 0.1 kg/s
  // at the elevation z; series: two pipes of 500 m through a branch at z/2; rev: the pipe (or pipe 1 or 2 of the series)
  // drawn against the flow
  const build = (mode, z, o = {}) => {
    const m = PumpIt.examples.get('air').build();
    m.system.gasMode = mode;
    m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'custom', MW: 28.9647, k: 1.4, Z: 1, T: q(300, 'K') });
    const src = Object.assign(m.junctions[2], { id: 1, ptype: 'stagnation', elevation: q(0, 'm') });
    const sink = Object.assign(M.newJunction('flow', 2, 0, 0), { elevation: q(z, 'm'), Q: q(0.1, 'kg/s'), dir: 'out' });
    const fr = () => (o.darcy ? { model: 'roughness', eps: q(0.046, 'mm') } : { model: 'frictionless' });
    if (!o.series) {
      m.junctions = [src, sink];
      m.pipes = m.pipes.slice(0, 1);
      Object.assign(m.pipes[0], o.rev ? { up: 2, down: 1 } : { up: 1, down: 2 }, { length: q(1000, 'm'), friction: fr() });
    } else {
      m.junctions = [src, sink, Object.assign(M.newJunction('branch', 3, 0, 0), { elevation: q(z / 2, 'm') })];
      m.pipes = m.pipes.slice(0, 2);
      Object.assign(m.pipes[0], o.rev === 1 ? { up: 3, down: 1 } : { up: 1, down: 3 }, { length: q(500, 'm'), friction: fr() });
      Object.assign(m.pipes[1], o.rev === 2 ? { up: 2, down: 3 } : { up: 3, down: 2 }, { length: q(500, 'm'), friction: fr() });
    }
    const e = M.effective(m, 'base'), s = M.validate(e).ok ? PumpIt.solver.run(e) : { ok: false, errors: ['incomplete model'] };
    return s.ok && s.converged ? s : Object.assign(s, { ok: false, errors: s.errors || ['not converged'] });
  };
  // the stagnation temperature where the gas leaves pipe id, whatever its reference direction
  const leaves = (s, id) => (s.pipes[id].m >= 0 ? s.pipes[id].T0out : s.pipes[id].T0in);
  const enters = (s, id) => (s.pipes[id].m >= 0 ? s.pipes[id].T0in : s.pipes[id].T0out);
  for (const darcy of [false, true]) {
    const how = darcy ? 'Darcy' : 'no friction';
    for (const z of [0, 1000, -1000]) {
      const want = 300 - g * z / cp, s = build('adiabatic', z, { darcy });
      ok(`6043c80-1 ${how}, z ${z} m: cp·(T0 out − T0 in) + g·Δz = 0 (${want.toFixed(2)} K), also at the demand`,
        s.ok && Math.abs(leaves(s, 1) - want) < 0.02 && Math.abs(s.junctions[2].T0 - want) < 0.02 && Math.abs(enters(s, 1) - 300) < 1e-9,
        s.ok ? `${enters(s, 1)} → ${leaves(s, 1)} K, J2 ${s.junctions[2].T0} K` : s.errors.join('; '));
    }
    for (const z of [1000, -1000]) {
      const want = 300 - g * z / cp, mid = 300 - g * z / 2 / cp;
      for (const rev of [0, 1, 2]) {
        const s = build('adiabatic', z, { darcy, series: true, rev });
        ok(`6043c80-1 ${how}, z ${z} m in two pipes of 500 m${rev ? `, P${rev} reversed` : ''}: T0 continuous at the middle node, the same at the end`,
          s.ok && Math.abs(leaves(s, 1) - mid) < 0.02 && Math.abs(s.junctions[3].T0 - leaves(s, 1)) < 1e-6 && Math.abs(enters(s, 2) - s.junctions[3].T0) < 1e-6
            && Math.abs(leaves(s, 2) - want) < 0.02 && Math.abs(s.junctions[2].T0 - want) < 0.02,
          s.ok ? `P1 ${leaves(s, 1).toFixed(4)}, J3 ${s.junctions[3].T0.toFixed(4)}, P2 ${enters(s, 2).toFixed(4)} → ${leaves(s, 2).toFixed(4)} K` : s.errors.join('; '));
      }
      const r = build('adiabatic', z, { darcy, rev: true });
      ok(`6043c80-1 ${how}, z ${z} m, the pipe drawn against the flow: the same T0 at the demand`,
        r.ok && r.pipes[1].m < 0 && Math.abs(r.pipes[1].T0in - want) < 0.02 && Math.abs(r.pipes[1].T0out - 300) < 1e-9 && Math.abs(r.junctions[2].T0 - want) < 0.02,
        r.ok ? `${r.pipes[1].T0out} → ${r.pipes[1].T0in} K` : r.errors.join('; '));
    }
  }
  // the isothermal model imposes the static temperature: it stays the gas temperature at both ends, at any elevation
  for (const z of [1000, -1000]) {
    const s = build('isothermal', z);
    ok(`6043c80-1 isothermal, z ${z} m: the static temperature stays 300 K at both ends`, s.ok && s.pipes[1].Tin === 300 && s.pipes[1].Tout === 300,
      s.ok ? `${s.pipes[1].Tin} → ${s.pipes[1].Tout} K` : s.errors.join('; '));
  }
  // the next equipment gets the enthalpy that leaves the pipe: a compressor 200 m above its source sucks gas cooled by
  // g·200/cp, and heats it from there
  {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic' });
    m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'custom', MW: 28.9647, k: 1.4, Z: 1, T: q(300, 'K') });
    const J = (type, id, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), props));
    J('pressure', 1, { P: q(2, 'bar(a)'), ptype: 'stagnation', elevation: q(0, 'm') });
    J('pump', 2, { mode: 'ratio', ratio: 1.5, state: 'on', elevation: q(200, 'm') });
    J('pressure', 3, { P: q(2.5, 'bar(a)'), ptype: 'static', elevation: q(200, 'm') });
    for (const [id, a, b, L] of [[1, 1, 2, 400], [2, 2, 3, 300]]) {
      const p = Object.assign(M.newPipe(id, a, b), { material: { kind: 'user', nps: '4', sch: '40' }, length: q(L, 'm'), friction: { model: 'roughness', eps: q(0.046, 'mm') } });
      m.pipes.push(p);
    }
    const e = M.effective(m, 'base'), s = M.validate(e).ok ? PumpIt.solver.run(e) : { ok: false, errors: ['incomplete model'] };
    const want = 300 - g * 200 / cp;
    ok('6043c80-1 a compressor 200 m above its source takes the gas at 300 − g·200/cp', s.ok && s.pumps[2].m > 0 && Math.abs(s.pumps[2].T0in - want) < 0.02 && s.pumps[2].T0out > s.pumps[2].T0in,
      s.ok ? `T0 in ${s.pumps[2].T0in} K (want ${want.toFixed(4)}), out ${s.pumps[2].T0out} K, ṁ ${s.pumps[2].m}` : s.errors.join('; '));
  }
}

console.log('\nReview of 319654f, bug 9: the loss curve of a generic component in the compressible mode');
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  // the air example with a component on a loss curve between pipe P1 and a new pipe to J2
  const run = (fit, x, y) => {
    const m = PumpIt.examples.get('air').build();
    const p = m.pipes[0], nx = M.clone(p);
    m.junctions.push(Object.assign(M.newJunction('generic', 9, 0, 0), { elevation: q(0, 'm'), genModel: 'curve', curve: { x, y, xUnit: 'm³/h', yUnit: 'kPa', fit } }));
    Object.assign(nx, { id: 9, up: 9, down: p.down }); p.down = 9; m.pipes.push(nx);
    const e = M.effective(m, 'base'), v = M.validate(e), s = PumpIt.solver.run(e);
    return { v, s, msgs: [...v.undef.values()].flat(), text: [...v.undef.values()].flat().join(' | ') + ' || ' + (s.ok ? 'solved' : s.errors.join('; ')) };
  };
  const dip = run('2', [0, 100, 110], [0, 10, 50]), fall = run('xy', [0, 100, 110], [0, 10, 9]), rise = run('xy', [0, 100, 200], [0, 10, 40]);
  ok('319654f-9 gas: a fit below zero between the points is refused by the checklist and by the solver', !dip.v.ok && dip.msgs.some((x) => /gain from 0 to 97\.18/.test(x)) && !dip.s.ok && /J9/.test(dip.s.errors[0]), dip.text);
  ok('319654f-9 gas: a loss that falls is refused, the flow being found from the loss', !fall.v.ok && fall.msgs.some((x) => /falls/.test(x)) && !fall.s.ok && /J9.*falls/.test(fall.s.errors[0]), fall.text);
  const r = rise.s.ok && rise.s.junctions[9];
  ok('319654f-9 gas: a rising loss curve calculates, with a loss along the flow', rise.v.ok && rise.s.ok && r.m > 0 && r.dP > 0, rise.text);
}

console.log('\nReview of 319654f, bug 3: laminar flow in an annulus');
{
  const Fw = PumpIt.gas.flow, H = PumpIt.hyd;
  const d = { fm: 'darcy', eD: 0, fx: 0, reLam: 2300, reTurb: 4000 };
  const phi = H.annulusLaminar(0.8);
  ok('G3a the gas friction of an annulus is phi·64/Re in laminar flow', Math.abs(Fw.friction(Object.assign({ phiLam: phi }, d), 1000) - phi * 0.064) < 1e-15);
  ok('G3a ... and of a K element or a circle 64/Re, as before', Fw.friction(d, 1000) === 0.064 && Fw.friction(Object.assign({ phiLam: 1 }, d), 1000) === 0.064);
  ok('G3a ... no step at Re_lam', Math.abs(Fw.friction(Object.assign({ phiLam: phi }, d), 2300 - 1e-9) - Fw.friction(Object.assign({ phiLam: phi }, d), 2300)) < 1e-12);
  // an air model whose pipe is an annulus: its d carries the factor
  const m = PumpIt.examples.get('air').build();
  m.pipes[0].geometry = { kind: 'annulus', dOuter: PumpIt.model.q(100, 'mm'), dInner: PumpIt.model.q(80, 'mm') };
  const prep = PumpIt.gas.prepare(PumpIt.model.effective(m, 'base'));
  const lk = prep && prep.links && prep.links.find((l) => l.kind === 'pipe' && l.pid === m.pipes[0].id);
  ok('G3a the duct of an annulus pipe in a gas model carries its laminar factor', !!lk && Math.abs(lk.d.phiLam - phi) < 1e-12, JSON.stringify(lk && lk.d.phiLam));
}

console.log('\nReview of 319654f, bugs 5 and 6: results of a gas that depend on the direction or the end');
{
  const M = PumpIt.model, q = M.q;
  // a valve of K 5 between pipe P1 (100 mm) and a new pipe of 150 mm in the air example, drawn with or against the flow
  const valve = (flip, type = 'valve') => {
    const m = PumpIt.examples.get('air').build();
    const v = Object.assign(M.newJunction(type, 9, 0, 0), { elevation: q(0, 'm') });
    if (type === 'valve') Object.assign(v, { lossModel: 'K', K: 5 });
    m.junctions.push(v);
    const p = m.pipes[0], next = M.clone(p);
    p.down = 9; Object.assign(next, { id: 9, up: 9, down: 2 });
    p.geometry = { kind: 'circular', d: q(100, 'mm') };
    next.geometry = { kind: 'circular', d: q(150, 'mm') };
    m.pipes.push(next);
    if (flip) for (const l of [p, next]) [l.up, l.down] = [l.down, l.up];
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(60, 's'), step: q(30, 's') });
    v.time = { use: true, what: 'K', basis: 'absolute', start: 'single', when: [{ q: 'cv', obj: 'j:9', op: '>=', value: q(300, '') }], tables: [{ t: [0], v: [20], tUnit: 's', vUnit: '' }], interp: 'step', repeat: false };
    const e = M.effective(m, 'base'), s = PumpIt.solver.run(e);
    return { e, s, r: s.ok && s.valves[9], text: s.ok ? 'solved' : s.errors.join('; ') };
  };
  const fwd = valve(false), rev = valve(true);
  ok('319654f-5 gas Cv: the same valve and flow drawn against the flow give the same Cv (206.84, the K of 5 at the area of the 100 mm pipe it comes from, G-49; 203.68 over the inlet dynamic pressure before, 188.9 before the change of area of G-45)',
    fwd.r && rev.r && rev.r.m < 0 && Math.abs(fwd.r.Cv - 206.8401) < 1e-3 && Math.abs(rev.r.Cv - fwd.r.Cv) < 1e-5, `${fwd.r && fwd.r.Cv} ${rev.r && rev.r.Cv}`);
  const runs = [fwd, rev].map((o) => PumpIt.time.run(o.e));
  ok('319654f-5 gas Cv: an event on the Cv (≥ 300) fires in neither drawing', runs.every((x) => x.ok && !x.events.some((ev) => ev.key === 'core.time.log.table.started')), JSON.stringify(runs.map((x) => x.events.map((ev) => ev.key))));
  // bug 6: the extremes of the flows and velocities of a gas pipe take both ends and tell the end
  const m = PumpIt.examples.get('air').build();
  Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(60, 's'), step: q(30, 's') });
  const run = PumpIt.time.run(M.effective(m, 'base'));
  const all = Object.entries(run.series.pipes).every(([id, row]) => {
    const X = run.extremes.pipes[id], Qs = [...row.Q, ...row.Qout];
    return X.Qmax.v === Math.max(...Qs) && X.Qmin.v === Math.min(...Qs) && ['in', 'out'].includes(X.Qmax.end) && ['in', 'out'].includes(X.Vmax.end);
  });
  const X1 = run.extremes.pipes[1];
  ok('319654f-6 gas extremes: Qmax of pipe 1 is 1210.99 m³/h at its outlet (921 m³/h at its inlet), and every pipe takes both ends', run.ok && all
    && Math.abs(X1.Qmax.v * 3600 - 1210.9859) < 1e-3 && X1.Qmax.end === 'out' && X1.Vmax.end === 'out', JSON.stringify(X1));
}

console.log('\nReview of a952425, items 1, 4 and 5: a rectangular duct, the Cd of a nozzle and the edge radius in the compressible mode');
if (PumpIt) {
  const M = PumpIt.model, q = M.q, H = PumpIt.hyd, Fw = PumpIt.gas.flow;
  // item 1: the gas friction and the duct of a rectangular pipe carry the factor of its sides
  const phi = H.rectLaminar(0.1), d = { fm: 'darcy', eD: 0, fx: 0, reLam: 2300, reTurb: 4000 };
  ok('a952425-1 the gas friction of a rectangle 1:10 is phi·64/Re in laminar flow (f·Re 84.68)', Math.abs(Fw.friction(Object.assign({ phiLam: phi }, d), 1000) - phi * 0.064) < 1e-15 && Math.abs(64 * phi - 84.676) < 1e-3);
  const m = PumpIt.examples.get('air').build();
  m.pipes[0].geometry = { kind: 'rectangular', width: q(100, 'mm'), height: q(10, 'mm') };
  const prep = PumpIt.gas.prepare(M.effective(m, 'base'));
  const lk = prep && prep.links && prep.links.find((l) => l.kind === 'pipe' && l.pid === m.pipes[0].id);
  ok('a952425-1 the duct of a rectangular pipe in a gas model carries its laminar factor', !!lk && Math.abs(lk.d.phiLam - phi) < 1e-12, JSON.stringify(lk && lk.d.phiLam));
  // the air example with an orifice between pipe P1 and a new pipe to J2, or its end J3 as a nozzle
  const look = (m) => {
    const e = M.effective(m, 'base'), v = M.validate(e), s = PumpIt.solver.run(e);
    const msgs = [...v.undef.values()].flat();
    return { v, s, msgs, text: msgs.join(' | ') + ' || ' + (s.ok ? 'solved' : s.errors.join('; ')) };
  };
  const withOrifice = (rmm) => {
    const m = PumpIt.examples.get('air').build();
    const p = m.pipes[0], nx = M.clone(p);
    m.junctions.push(Object.assign(M.newJunction('orifice', 9, 0, 0), { elevation: q(0, 'm'), orModel: 'rounded', dO: q(30, 'mm'), rEdge: q(rmm, 'mm') }));
    Object.assign(nx, { id: 9, up: 9, down: p.down }); p.down = 9; m.pipes.push(nx);
    return look(m);
  };
  const neg = withOrifice(-10), zero = withOrifice(0), pos = withOrifice(3);
  ok('a952425-5 gas: a negative edge radius is refused by the checklist and by the solver (its choking area uses it too)',
    !neg.v.ok && neg.msgs.includes(PumpIt.i18n.t('junctions.orifice.check.rEdge')) && !neg.s.ok && neg.s.errors[0] === PumpIt.i18n.t('junctions.orifice.error.rEdge', { id: 9 }), neg.text);
  ok('a952425-5 gas: radii of 0 and 3 mm calculate', zero.v.ok && zero.s.ok && pos.v.ok && pos.s.ok, zero.text + ' ' + pos.text);
  const nozzle = (Cd) => {
    const m = PumpIt.examples.get('air').build();
    const old = m.junctions.find((j) => j.id === 3);
    m.junctions[m.junctions.indexOf(old)] = Object.assign(M.newJunction('spray', 3, old.x, old.y), { elevation: old.elevation, sprayModel: 'CdA', Cd, nHoles: 1, dHole: q(20, 'mm'), Pext: old.P });
    return look(m);
  };
  const n62 = nozzle(62), n08 = nozzle(0.8);
  ok('a952425-4 gas: a nozzle with Cd 62 is refused by the checklist and by the solver; Cd 0.8 calculates',
    !n62.v.ok && n62.msgs.includes(PumpIt.i18n.t('junctions.spray.check.Cd')) && !n62.s.ok && /J3/.test(n62.s.errors[0]) && n08.v.ok && n08.s.ok, n62.text + ' ' + n08.text);
}

console.log('\nReview of a952425, items 2, 8 and 9 in the compressible mode: an exit valve drawn either way, a PDCV beyond what it passes fully open, a static pressure with an end K');
if (PumpIt) {
  const M = PumpIt.model, q = M.q, t = PumpIt.i18n.t, { KGF, fmtSI } = PumpIt.solver.util;
  // item 2: J3 of the air example as an exit valve of K 5 at its old pressure, the pipe to it drawn towards it or from it,
  // with a table that takes its K to 20 when its Cv reaches `limit`
  const exitAt = (flip, limit, extra = {}) => {
    const m = PumpIt.examples.get('air').build();
    const old = m.junctions.find((j) => j.id === 3);
    const v = Object.assign(M.newJunction('exitvalve', 3, old.x, old.y), { elevation: old.elevation, Pout: old.P, lossModel: 'K', K: 5 }, extra);
    m.junctions[m.junctions.indexOf(old)] = v;
    const p = m.pipes.find((x) => x.down === 3);
    if (flip) [p.up, p.down] = [p.down, p.up];
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(60, 's'), step: q(30, 's') });
    v.time = { use: true, what: 'K', basis: 'absolute', start: 'single', when: [{ q: 'cv', obj: 'j:3', op: '>=', value: q(limit, '') }], tables: [{ t: [0], v: [20], tUnit: 's', vUnit: '' }], interp: 'step', repeat: false };
    return m;
  };
  const steady = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const [a, b] = [false, true].map((flip) => steady(exitAt(flip, 140))).map((s) => s.ok && s.valves[3]);
  ok('a952425-2 gas exit valve: the same K and Cv (132.378, its K of 5, G-49; 129.774 over the dynamic pressure of the end before) whichever way its pipe is drawn (145.25 drawn from the valve before)',
    !!a && !!b && Math.abs(a.Cv - 132.3777) < 1e-3 && Math.abs(b.Cv - a.Cv) < 1e-9 * a.Cv && Math.abs(b.K - a.K) < 1e-9 * a.K && Math.abs(b.m - a.m) < 1e-12, `${a && a.Cv} ${b && b.Cv}`);
  const runs = (limit) => [false, true].map((flip) => PumpIt.time.run(M.effective(exitAt(flip, limit), 'base')));
  const series = (r) => (r.ok ? [...r.series.valves[3].m] : []);
  const started = (r) => (r.ok ? r.events.filter((e) => e.key === 'core.time.log.table.started').length : -1);
  const r140 = runs(140), r120 = runs(120);
  ok('a952425-2 gas exit valve over time: an event at a Cv of 140 fires in neither drawing, the discharge 0.81938 kg/s throughout',
    r140.every((r) => started(r) === 0 && series(r).length === 3 && series(r).every((x) => Math.abs(x - 0.8193765) < 1e-6)), JSON.stringify(r140.map(series)));
  ok('a952425-2 … at a Cv of 120 it fires once in each drawing, with the same discharge (0.81938, then 0.73138 kg/s)',
    r120.every((r) => started(r) === 1) && series(r120[0]).length === 3 && series(r120[0]).every((x, i) => Math.abs(x - series(r120[1])[i]) < 1e-12)
      && Math.abs(series(r120[0])[1] - 0.7313814) < 1e-6, JSON.stringify(r120.map(series)));
  // closed, and at rest (J4 and its pipe removed, the residual pressure that of J1): no K nor Cv, in both drawings
  const none = (s) => s.ok && s.valves[3].m === 0 && Number.isNaN(s.valves[3].K) && Number.isNaN(s.valves[3].Cv);
  const closed = [false, true].map((flip) => steady(exitAt(flip, 140, { closed: true })));
  const still = [false, true].map((flip) => {
    const m = exitAt(flip, 140, { Pout: q(5, 'bar(g)') });
    m.junctions = m.junctions.filter((j) => j.id !== 4); m.pipes = m.pipes.filter((p) => p.id !== 3);
    return steady(m);
  });
  ok('a952425-2 a closed gas exit valve, and one without flow: no K nor Cv, in both drawings', closed.every(none) && still.every(none),
    JSON.stringify(closed.concat(still).map((s) => s.ok && [s.valves[3].m, s.valves[3].K, s.valves[3].Cv])));
  // an inflow (a residual pressure of 6 bar(g), above the network): the same end in both drawings, K about 5 and its Cv
  // by the loss along the flow, as for a liquid (review of e6b8f15, item 22), and the warning
  const inflow = [false, true].map((flip) => steady(exitAt(flip, 140, { Pout: q(6, 'bar(g)') })));
  const [ia, ib] = inflow.map((s) => s.ok && s.valves[3]);
  ok('a952425-2 an inflow through a gas exit valve: the same K (about 5) and Cv in both drawings, and its warning',
    !!ia && !!ib && ia.m < 0 && Math.abs(ia.K - 5) < 0.05 && Math.abs(ib.K - ia.K) < 1e-9 && ia.Cv > 0 && Math.abs(ib.Cv - ia.Cv) < 1e-9 * ia.Cv
      && inflow.every((s) => s.warnings.some((w) => w.text === t('junctions.exitvalve.warn.inflow', { id: 3 }))), `${ia && ia.K} ${ib && ib.K} ${ia && ia.Cv}`);

  // item 8: a PDCV between pipe P1 and a new pipe to J2 in the air example (as the valve of 319654f)
  const pdcv = (setDP, kOpen, special = 'none') => {
    const m = PumpIt.examples.get('air').build();
    m.junctions.push(Object.assign(M.newJunction('control', 9, 0, 0), { elevation: q(0, 'm'), ctype: 'PDCV', setDP: q(setDP, 'kPa'), kOpen, alwaysControl: false, special }));
    const p = m.pipes[0], next = M.clone(p);
    p.down = 9; Object.assign(next, { id: 9, up: 9, down: 2 });
    m.pipes.push(next);
    return steady(m);
  };
  const head = t('junctions.control.warn.beyondOpen', { id: 9, open: '', dp: '' }).split(':')[0];
  const beyond = (s) => s.ok && s.warnings.filter((w) => w.obj === 'j:9' && w.level === 'warning' && w.text.startsWith(head)).map((w) => w.text);
  const p5 = pdcv(5, 5), p100 = pdcv(100, 5), pOpen = pdcv(5, 50, 'open'), pChoke = pdcv(5, 5000), p0 = pdcv(5, 0);
  ok('a952425-8 gas PDCV: holding 5 kPa beyond what its fully open K of 5 passes, it keeps controlling and warns with the loss of the open valve',
    p5.ok && p5.states[9] === 'control' && beyond(p5).length === 1 && /kgf\/cm², /.test(beyond(p5)[0]), (beyond(p5) || []).join(' | '));
  ok('a952425-8 … with a set drop of 100 kPa, within what it passes, and forced fully open, no such warning',
    p100.ok && p100.states[9] === 'control' && !beyond(p100).length && pOpen.ok && pOpen.states[9] === 'open' && !beyond(pOpen).length);
  ok('a952425-8 … a fully open valve that would choke at the flow says so; a fully open K of 0 never warns',
    pChoke.ok && beyond(pChoke).join() === t('junctions.control.warn.beyondChoke', { id: 9, dp: fmtSI(5e3 / KGF) }) && p0.ok && !beyond(p0).length, (beyond(pChoke) || []).join(' | '));

  // item 9: J3 of the air example, a static pressure, with K in 4 at its pipe or none, in both models of the gas: the
  // same flow and the end of the pipe at its pressure, the K left out with a caution; a stagnation pressure keeps its K
  for (const mode of ['isothermal', 'adiabatic']) {
    const at3 = (ptype, kIn) => {
      const m = PumpIt.examples.get('air').build();
      m.system.gasMode = mode;
      Object.assign(m.junctions.find((j) => j.id === 3), { ptype, pipeK: { 2: { kIn, kOut: 0 } } });
      return steady(m);
    };
    const caution = (s) => s.ok && s.warnings.some((w) => w.text === t('core.solver.endKLeftOut', { id: 3, pipe: 2 }));
    const s4 = at3('static', 4), s0 = at3('static', 0), g4 = at3('stagnation', 4), g0 = at3('stagnation', 0);
    // 2.5 bar(g) over the atmospheric pressure of the model
    const P3 = s4.ok ? 2.5e5 + s4.patm : NaN;
    ok(`a952425-9 gas (${mode}): a static pressure with K in 4 gives the flow without it, the end of the pipe at its 351.325 kPa(a), and a caution`,
      s4.ok && s0.ok && Math.abs(s4.pipes[2].m - s0.pipes[2].m) < 1e-12 && Math.abs(s4.pipes[2].Pout - P3) < 1e-9 * P3 && caution(s4) && !caution(s0),
      `${s4.ok && s4.pipes[2].m} ${s0.ok && s0.pipes[2].m}, ${s4.ok && s4.pipes[2].Pout} Pa(a)`);
    ok(`a952425-9 gas (${mode}): a stagnation pressure keeps its K in 4 (a smaller flow), without the caution`,
      g4.ok && g0.ok && g4.pipes[2].m < g0.pipes[2].m - 1e-3 && !caution(g4), `${g4.ok && g4.pipes[2].m} ${g0.ok && g0.pipes[2].m}`);
  }
}

console.log('\nReview of a952425, items 10 and 11 in the compressible mode: an FCV closed by a failure, a PRV and a PSV against a reverse flow');
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  // a control valve J9 between pipe P1 and a new pipe to J2 in the air example (fully open K 5), the surface pressure of
  // J1 following the steps of vals (bar(g)), one every 30 s, the first that of the steady state
  const net = (mode, props, vals) => {
    const m = PumpIt.examples.get('air').build();
    m.system.gasMode = mode;
    m.junctions.push(Object.assign(M.newJunction('control', 9, 0, 0), { elevation: q(0, 'm'), setP: q(4.5, 'bar(g)'), setQ: q(1, 'kg/s'), basis: 'static', kOpen: 5, alwaysControl: false, failAction: 'closed', special: 'none' }, props));
    const p = m.pipes[0], next = M.clone(p);
    p.down = 9; Object.assign(next, { id: 9, up: 9, down: 2 });
    m.pipes.push(next);
    const j1 = m.junctions.find((j) => j.id === 1);
    j1.surfP = q(vals[0], 'bar(g)');
    j1.time = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], interp: 'step', repeat: false, tables: [{ t: vals.map((_, i) => 30 * i), v: vals, tUnit: 's', vUnit: 'bar(g)' }] };
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(30 * (vals.length - 1), 's'), step: q(30, 's') });
    return PumpIt.time.run(M.effective(m, 'base'));
  };
  const series = (r) => (r.ok ? [...r.series.valves[9].m] : []);
  const events = (r) => (r.ok ? r.events.filter((e) => e.obj === 'j:9').map((e) => e.t + ':' + e.key.split('.').pop()).join(' ') : '');
  const show = (r) => (r.ok ? `${series(r).map((x) => x.toFixed(5)).join(', ')} kg/s; ${events(r)}` : r.errors.join('; '));
  for (const mode of ['isothermal', 'adiabatic']) {
    // an FCV of 1 kg/s cannot pass it from 3 bar(g), and can from 5 bar(g)
    const f = net(mode, { ctype: 'FCV' }, [3, 5, 3, 5]), xs = series(f);
    ok(`a952425-10 gas (${mode}): an FCV closed for lack of pressure controls again when the supply recovers, and closes again when it falls (0, 1, 0, 1 kg/s)`,
      xs.length === 4 && xs[0] === 0 && xs[2] === 0 && Math.abs(xs[1] - 1) < 1e-9 && Math.abs(xs[3] - 1) < 1e-9 && events(f) === '30:control 60:closed 90:control', show(f));
    // a PRV of 4.5 bar(g), fully open from 5 bar(g); at 1 bar(g) the flow would turn back from J3 and J4
    const p = net(mode, { ctype: 'PRV' }, [5, 1, 5]), ys = series(p);
    ok(`a952425-11 gas (${mode}): a fully open PRV closes against the reverse flow, and opens again when the supply is back`,
      ys.length === 3 && ys[0] > 1.3 && ys[1] === 0 && Math.abs(ys[2] - ys[0]) < 1e-9 * ys[0] && events(p) === '30:closed 60:open', show(p));
    const o = net(mode, { ctype: 'PRV', special: 'open' }, [5, 1]), zs = series(o);
    ok(`a952425-11 gas (${mode}): forced fully open by its special condition, it lets the reverse flow through`, zs.length === 2 && zs[1] < -0.6, show(o));
    const s = net(mode, { ctype: 'PSV', setP: q(1, 'bar(g)') }, [5, 1, 1]), ws = series(s);
    ok(`a952425-11 gas (${mode}): a fully open PSV closes against a reverse flow too`, ws.length === 3 && ws[0] > 1.3 && ws[1] === 0 && ws[2] === 0 && events(s) === '30:closed', show(s));
  }
}

console.log('\nShort pipes between a static and a stagnation end (a gas issue left open by the review of a952425): pipes of fL/D up to 1');
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  const node = (type, id, props) => Object.assign(M.newJunction(type, id, id * 100, 0), { elevation: q(0, 'm') }, props);
  const tank = (id, bar, pipeK = {}) => node('reservoir', id, { liquidElev: q(0, 'm'), surfP: q(bar, 'bar(a)'), pipeK });
  const stat = (id, bar) => node('pressure', id, { P: q(bar, 'bar(a)'), ptype: 'static' });
  // pipes of 100 mm with f = 0.02, fL/D = F at a length of 5·F m, drawn from `up` to `down` or the other way round
  const tube = (id, up, down, F, flip) => Object.assign(M.newPipe(id, flip ? down : up, flip ? up : down),
    { length: q(5 * F, 'm'), geometry: { kind: 'circular', d: q(100, 'mm') }, friction: { model: 'explicitF', f: 0.02 } });
  const gasModel = (mode, junctions, pipes) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode });
    Object.assign(m, { junctions, pipes });
    return m;
  };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  // the flow of pipe id from `up` to `down` whichever way it is drawn, and whether pipe cid chokes; null when the run fails
  const flowOf = (s, id, flip, cid = id) => (s.ok && s.converged !== false ? { m: (flip ? -1 : 1) * s.pipes[id].m, choked: s.pipes[cid].choked } : null);
  const show = (r) => r.map((x) => (x ? x.m.toFixed(5) + (x.choked ? ' choked' : '') : 'failed')).join(', ');
  // the same in both drawings (a pipe marched from one end or from the other, within 1e-6), decreasing with F, without a
  // jump at F = 1 (the step from 1 to 1.01 below 0.5 %)
  const smooth = (a, b) => a.every((x, i) => x && b[i] && Math.abs(x.m - b[i].m) <= 1e-6 * x.m && (i === 0 || x.m < a[i - 1].m))
    && Math.abs(a.at(-2).m - a.at(-1).m) < 5e-3 * a.at(-1).m;
  const Fs = [0.5, 0.9, 1, 1.01];
  for (const mode of ['isothermal', 'adiabatic']) {
    // a reservoir into a static pressure of 1 bar(a): singular below fL/D 1 before; at 3 bar(a) the pipe chokes
    for (const P1 of [1.05, 3]) {
      const [a, b] = [false, true].map((flip) => Fs.map((F) => flowOf(run(gasModel(mode, [tank(1, P1), stat(2, 1)], [tube(1, 1, 2, F, flip)])), 1, flip)));
      ok(`short pipe (${mode}): from ${P1} bar(a) into a static pressure of 1 bar(a), fL/D 0.5 to 1.01, the same flow drawn either way, continuous across 1` + (P1 > 2 ? ', choked' : ''),
        smooth(a, b) && a.every((x) => x.choked === (P1 > 2)), show(a));
    }
    // at a drop of 50 Pa the flow approaches the incompressible ΔP = (1 + F)·ρV²/2, the velocity head of the static end
    // included (gas at 1 bar(a) and 20 °C)
    const rho = 1e5 * PumpIt.fluids.evaluateGas(M.newModel().system).MW / (8314.462618 * 293.15), A = Math.PI * 0.1 ** 2 / 4;
    const drop = [0.5, 1, 2].flatMap((F) => [false, true].map((flip) => {
      const m = gasModel(mode, [tank(1, 1), stat(2, 1)], [tube(1, 1, 2, F, flip)]);
      m.junctions[0].surfP = q(100050, 'Pa(a)');
      const x = flowOf(run(m), 1, flip);
      return x ? x.m / (rho * A * Math.sqrt(2 * 50 / ((1 + F) * rho))) - 1 : NaN;
    }));
    ok(`short pipe (${mode}): at a drop of 50 Pa the flow is that of ΔP = (1 + F)·ρV²/2 within 1e-4, fL/D 0.5, 1 and 2, drawn either way`,
      drop.every((d) => Math.abs(d) < 1e-4), drop.map((d) => (d * 1e6).toFixed(1) + ' ppm').join(', '));
    // a valve of K 2 between reservoirs at 2 and 1.5 bar(a): the isothermal model diverged with pipes of fL/D 0.8 to 1
    // (the flow of the inlet pipe, whether the outlet pipe chokes)
    const valve = (P1, P3, F, flip) => flowOf(run(gasModel(mode, [tank(1, P1), node('valve', 2, { lossModel: 'K', K: 2 }), tank(3, P3)], [tube(1, 1, 2, F, flip), tube(2, 2, 3, F, flip)])), 1, flip, 2);
    const [va, vb] = [false, true].map((flip) => [0.8, 0.9, 1, 1.01].map((F) => valve(2, 1.5, F, flip)));
    ok(`short pipe (${mode}): a valve between reservoirs at 2 and 1.5 bar(a), pipes of fL/D 0.8 to 1.01, the same flow drawn either way, continuous across 1`,
      smooth(va, vb) && va.every((x) => !x.choked), show(va));
    // from 3 to 1 bar(a) the outlet pipe chokes (failed before in the isothermal model, where its inlet is a free node of
    // static pressure)
    const [ca, cb] = [false, true].map((flip) => Fs.map((F) => valve(3, 1, F, flip)));
    ok(`short pipe (${mode}): the same valve from 3 to 1 bar(a), choked, the same flow drawn either way, continuous across 1`,
      smooth(ca, cb) && ca.every((x) => x.choked), show(ca));
    // a static pressure of 1.05 bar(a) feeding a reservoir at 1 bar(a): with an exit K of 2 below fL/D 1 as above it; without
    // it the losses fall below the velocity head the static end gives, and the gas accelerates until the pipe chokes
    const feed = (F, kIn) => flowOf(run(gasModel(mode, [stat(1, 1.05), tank(2, 1, { 1: { kIn, kOut: 0 } })], [tube(1, 1, 2, F, false)])), 1, false);
    const fk = Fs.map((F) => feed(F, 2)), f0 = feed(0.5, 0);
    ok(`short pipe (${mode}): a static pressure feeding a reservoir with an exit K of 2, fL/D 0.5 to 1.01, continuous across 1; without the exit K, choked at fL/D 0.5`,
      fk.every((x, i) => x && !x.choked && (i === 0 || x.m < fk[i - 1].m)) && Math.abs(fk[2].m - fk[3].m) < 5e-3 * fk[3].m && !!f0 && f0.choked,
      `${show(fk)}; ${show([f0])}`);
    // over time: 1.05, 3, 1.0 and 1.5 bar(a) into a static pressure of 1 bar(a) through a pipe of fL/D 0.5, drawn from it
    const tm = gasModel(mode, [tank(1, 1.05), stat(2, 1)], [tube(1, 1, 2, 0.5, true)]);
    tm.junctions[0].time = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], interp: 'step', repeat: false, tables: [{ t: [0, 30, 60, 90], v: [1.05, 3, 1, 1.5], tUnit: 's', vUnit: 'bar(a)' }] };
    Object.assign(tm.solution.time, { on: true, start: q(0, 's'), stop: q(90, 's'), step: q(30, 's') });
    const tr = PumpIt.time.run(M.effective(tm, 'base'));
    const series = tr.ok ? [...tr.series.pipes[1].m].map((x) => -x) : [];
    const steady = [1.05, 3, 1, 1.5].map((P1) => flowOf(run(gasModel(mode, [tank(1, P1), stat(2, 1)], [tube(1, 1, 2, 0.5, true)])), 1, true));
    ok(`short pipe (${mode}): over time, 1.05, 3, 1 and 1.5 bar(a) into the static pressure, each step as its steady state, no flow at equal pressures`,
      series.length === 4 && steady.every((x) => x) && series.every((x, i) => Math.abs(x - steady[i].m) <= 1e-9 * Math.max(steady[i].m, 1e-9)) && series[2] === 0,
      tr.ok ? series.map((x) => x.toFixed(5)).join(', ') : tr.errors.join('; '));
  }
}

console.log('\nControl valves that cannot control (a gas issue left open by the review of a952425): PRV, PSV and FCV from scratch');
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  const node = (type, id, props) => Object.assign(M.newJunction(type, id, id * 100, 0), { elevation: q(0, 'm') }, props);
  const tank = (id, bar) => node('reservoir', id, { liquidElev: q(0, 'm'), surfP: q(bar, 'bar(a)') });
  // a valve between a supply and a reservoir at 1.5 bar(a), pipes of 20 m and 100 mm with f = 0.02
  const valveModel = (mode, P1, props) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode });
    m.solution.maxIter = 50; // these networks converge in a few iterations; a lower limit shortens the attempts without a solution
    m.junctions = [tank(1, P1), node('control', 2, Object.assign({ basis: 'stagnation', alwaysControl: false, kOpen: 2, special: 'none', failAction: 'open' }, props)), tank(3, 1.5)];
    m.pipes = [1, 2].map((id) => Object.assign(M.newPipe(id, id, id + 1), { length: q(20, 'm'), geometry: { kind: 'circular', d: q(100, 'mm') }, friction: { model: 'explicitF', f: 0.02 } }));
    return m;
  };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const prv = { ctype: 'PRV', setP: q(2.5, 'bar(a)') }, psv = { ctype: 'PSV', setP: q(2.5, 'bar(a)') };
  const fcv = { ctype: 'FCV', setQ: q(3, 'kg/s') }, fcvClosed = Object.assign({}, fcv, { failAction: 'closed' });
  // the state and flow of the valve, and whether they are those of the valve held in that state by its special condition
  const check = (mode, props, P1) => {
    const s = run(valveModel(mode, P1, props));
    if (!s.ok || s.converged === false) return { text: s.ok ? 'not converged' : s.errors.join('; '), good: false };
    const st = s.states[2], m = s.pipes[1].m;
    let good = true;
    if (st !== 'control') {
      const r = run(valveModel(mode, P1, Object.assign({}, props, { special: st })));
      good = r.ok && Math.abs(r.pipes[1].m - m) <= 1e-6 * Math.max(Math.abs(m), 1e-3);
    }
    return { st, m, good, text: `${st} ${m.toFixed(5)}` };
  };
  const cases = [
    ['a PRV of 2.5 bar(a)', prv, [[1, 'closed'], [2, 'open'], [5, 'control']]],
    ['a PSV of 2.5 bar(a)', psv, [[1, 'closed'], [2, 'closed'], [5, 'open']]],
    ['an FCV of 3 kg/s failing open', fcv, [[2, 'open'], [5, 'control']]],
    ['an FCV of 3 kg/s failing closed', fcvClosed, [[2, 'closed'], [5, 'control']]],
  ];
  for (const mode of ['isothermal', 'adiabatic']) {
    // a singular system (PRV, PSV) or a result not converged with absurd flows (FCV) before; the PSV at 5 bar(a) did not
    // converge from the pressures it held controlling
    for (const [name, props, list] of cases) {
      const r = list.map(([P1]) => check(mode, props, P1));
      ok(`valve that cannot control (${mode}): ${name}, supplies of ${list.map((x) => x[0]).join(', ')} bar(a) give ${list.map((x) => x[1]).join(', ')}, each as the valve held in that state`,
        r.every((x, i) => x.good && x.st === list[i][1]), r.map((x) => x.text).join(', '));
    }
    // "always control": the network has no solution with the valve controlling; the message names it and its state
    const a = run(valveModel(mode, 2, Object.assign({}, prv, { alwaysControl: true })));
    ok(`valve that cannot control (${mode}): a PRV with "always control" and a supply of 2 bar(a) stops with a message naming it and its state`,
      !a.ok && a.errors.length === 1 && /J2 \(PRV\)/.test(a.errors[0]) && a.errors[0].includes(PumpIt.i18n.t('junctions.states.fullyOpen')), a.ok ? 'solved' : a.errors[0]);
    // over time ("always control" off, T-15): supplies of 1, 2, 5 and 3 bar(a), each step as its steady state
    for (const [name, props] of [['PRV', prv], ['PSV', psv], ['FCV', fcv]]) {
      const tm = valveModel(mode, 1, props);
      tm.junctions[0].time = { use: true, what: 'surfP', basis: 'absolute', start: 'time', when: [], interp: 'step', repeat: false, tables: [{ t: [0, 30, 60, 90], v: [1, 2, 5, 3], tUnit: 's', vUnit: 'bar(a)' }] };
      Object.assign(tm.solution.time, { on: true, start: q(0, 's'), stop: q(90, 's'), step: q(30, 's') });
      const tr = PumpIt.time.run(M.effective(tm, 'base'));
      const series = tr.ok ? [...tr.series.pipes[1].m] : [];
      const steady = [1, 2, 5, 3].map((P1) => run(valveModel(mode, P1, props))).map((s) => (s.ok && s.converged !== false ? s.pipes[1].m : NaN));
      ok(`valve that cannot control (${mode}): a ${name} over time, supplies of 1, 2, 5 and 3 bar(a), each step as its steady state`,
        series.length === 4 && series.every((x, i) => Math.abs(x - steady[i]) <= 1e-6 * Math.max(Math.abs(steady[i]), 1e-3)),
        tr.ok ? series.map((x) => x.toFixed(5)).join(', ') + ' / ' + steady.map((x) => x.toFixed(5)).join(', ') : tr.errors.join('; '));
    }
  }
}

console.log('\nReview of e6b8f15, item 21: the fixed volume flow of an adiabatic compressor, converted there and back');
if (PumpIt) {
  const M = PumpIt.model, q = M.q, U = PumpIt.units;
  // the compressed air plant cut to J1, the compressor J2 and a reservoir at 1 bar(g) at the end of P2, pipes of 1 m
  const build = (flow) => {
    const m = PumpIt.examples.get('airPlant').build();
    const j1 = m.junctions.find((j) => j.id === 1), j2 = m.junctions.find((j) => j.id === 2), old = m.junctions.find((j) => j.id === 3);
    const j3 = Object.assign(M.clone(j1), { id: 3, x: old.x, y: old.y, pipeK: {}, surfP: q(1, 'bar(g)') });
    j1.pipeK = {};
    m.junctions = [j1, j2, j3];
    m.pipes = m.pipes.filter((p) => p.id === 1 || p.id === 2);
    m.pipes.forEach((p) => { p.length = q(1, 'm'); });
    m.system.gasMode = 'adiabatic';
    Object.assign(j2, { mode: 'fixedFlow', fixedFlow: flow });
    return m;
  };
  const run = (m) => { const e = M.effective(m, 'base'); return { v: M.validate(e), s: PumpIt.solver.run(e) }; };
  // the conversion of the field, with the density its converter reads (the result of the junction)
  const conv = (v, from, to, jr) => U.fromSI(U.toSI(v, from, 'flow', { rho: jr.rho }), to, 'flow', { rho: jr.rho });
  const a = run(build(q(1.5, 'kg/s'))), ja = a.s.junctions[2], pa = a.s.pumps[2];
  const Q = conv(1.5, 'kg/s', 'm³/s', ja);
  const b = run(JSON.parse(JSON.stringify(build(q(Q, 'm³/s'))))), jb = b.s.junctions[2];
  const back = conv(Q, 'm³/s', 'kg/s', jb);
  const c = run(build(q(back, 'kg/s'))), jc = c.s.junctions[2];
  ok('e6b8f15-21 1.5 kg/s: the volume flow of the junction and of the compressor is the mass flow over the density of the suction at rest',
    a.v.ok && a.s.ok && near(ja.m, 1.5, 1e-9) && near(ja.Q * ja.rho, ja.m, 1e-12) && near(pa.Q, ja.Q, 1e-12), `${ja.m} ${ja.rho} ${ja.Q} ${pa.Q}`);
  ok('e6b8f15-21 … converted to m³/s (and saved and opened again) it is still 1.5 kg/s, and converted back 1.5 kg/s again',
    b.v.ok && b.s.ok && near(jb.m, 1.5, 1e-9) && near(back, 1.5, 1e-9) && c.s.ok && near(jc.m, 1.5, 1e-9), `${Q} m³/s → ${jb.m} kg/s → ${back}`);
}

if (PumpIt) {
  console.log('\nReview of b26d626, block 4');
  const M = PumpIt.model, q = M.q;
  const air300 = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const node = (id, Pa, z, T) => Object.assign(M.newJunction('pressure', id, 0, 0), { P: q(Pa, 'Pa(a)'), ptype: 'static', elevation: q(z, 'm'), gasT: q(T, 'K'), pipeK: {} });
  const line = (mode, Ptop, flip, cuts = 1) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign({}, air300) });
    m.junctions.push(node(1, 500000, 0, 300), node(2, Ptop, 1000, mode === 'adiabatic' ? 290.23915355 : 300));
    const ids = [1];
    for (let c = 1; c < cuts; c++) { const id = 10 + c; ids.push(id); m.junctions.push(Object.assign(M.newJunction('branch', id, 0, 0), { elevation: q(1000 * c / cuts, 'm') })); }
    ids.push(2);
    for (let c = 0; c < cuts; c++) {
      const [a, b] = flip ? [ids[c + 1], ids[c]] : [ids[c], ids[c + 1]];
      const p = M.newPipe(c + 1, a, b);
      Object.assign(p, { length: q(1000 / cuts, 'm'), friction: { model: 'explicitF', f: 0.02 } });
      p.geometry.d = q(100, 'mm');
      m.pipes.push(p);
    }
    return m;
  };
  // item 15: the adiabatic column at rest, P2 = P1·(T2/T1)^3.5 = 445339.90 Pa(a); 500 Pa below and above it
  const eq = 500000 * Math.pow(290.23915355 / 300, 3.5);
  for (const dP of [-500, 500]) {
    const [a, b] = [false, true].map((flip) => run(line('adiabatic', eq + dP, flip)));
    const ma = a.pipes[1].m, mb = -b.pipes[1].m;
    const Pt = eq + dP, tight = a.converged && b.converged && Math.abs(a.pipes[1].Pin - 500000) < 1 && Math.abs(a.pipes[1].Pout - Pt) < 1 && Math.abs(b.pipes[1].Pout - 500000) < 1 && Math.abs(b.pipes[1].Pin - Pt) < 1;
    ok(`b26d626-15 adiabatic rise, the top ${dP > 0 ? 'above' : 'below'} the isentropic column by 500 Pa: the same flow drawn either way (none drawn from the top before)`,
      tight && Math.abs(ma) > 1e-3 && Math.abs(ma - mb) <= 1e-6 * Math.abs(ma) && Math.sign(ma) === (dP < 0 ? 1 : -1), `${ma.toExponential(6)} / ${mb.toExponential(6)} kg/s`);
  }
  // item 17: an isothermal rise of 1000 m, the friction the table shows against ∫ f·G²/(2Dρ) dx along the profiles
  const darcy = (r, n) => {
    let s = 0;
    for (let k = 1; k <= n; k++) {
      const pr = r.pipes[k], A = Math.PI * 0.01 / 4, G = Math.abs(pr.Q * pr.rhoIn) / A, pf = pr.profile;
      for (let i = 1; i < pf.length; i++) {
        const rho = (x) => x[1] * 28.9647 / (8314.462618 * x[2]);
        s += 0.02 * G * G / 0.2 * (1 / rho(pf[i - 1]) + 1 / rho(pf[i])) / 2 * (pf[i][0] - pf[i - 1][0]);
      }
    }
    return s;
  };
  for (const [Ptop, up] of [[446159.059569, true], [446209.059569, false]]) {
    const out = [];
    let good = true;
    for (const n of [1, 2, 10]) {
      const r = run(line('isothermal', Ptop, false, n));
      let fr = 0;
      for (let k = 1; k <= n; k++) fr += r.pipes[k].dPfric;
      const ref = darcy(r, n);
      // (the losses of a pipe signed in the direction of its drawing, as those of a liquid: a descent against it negative)
      good = good && r.converged && Math.abs((up ? fr : -fr) - ref) < 1 && (up ? r.pipes[1].m > 0 : r.pipes[1].m < 0);
      out.push(`${n}: ${fr.toFixed(2)} / ${ref.toFixed(2)} Pa`);
    }
    ok(`b26d626-17 isothermal ${up ? 'rise' : 'descent'}: the friction of 1, 2 and 10 pipes within 1 Pa of the Darcy integral (−31.74 and +11.87 Pa for +26.39 before)`, good, out.join(', '));
  }
  // TODO: ten short pipes up the same column do not make the incompressible mode advisable
  const advice = PumpIt.i18n.t('core.gas.adviceIncompressible');
  const adv = (n) => run(line('isothermal', 446159.059569, false, n)).warnings.some((w) => w.text === advice);
  ok('b26d626 TODO the incompressible advice: neither one pipe nor ten pipes up a column of 11 %', !adv(1) && !adv(10));
  // item 28: a compressor sizing 1.4 kg/s, its efficiency curve read whatever speed was typed for the curve mode
  const comp = (mode, speed) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign({}, air300) });
    const pn = (id, kPa) => Object.assign(M.newJunction('pressure', id, 0, 0), { P: q(kPa, 'kPa(a)'), ptype: 'stagnation', pipeK: {} });
    m.junctions.push(pn(1, 200), pn(3, 350), Object.assign(M.newJunction('pump', 2, 0, 0), { mode, speed, nPumps: 1, state: 'on', ratio: 1.9, fixedFlow: q(1.4, 'kg/s'),
      eff: { x: [0, 0.5, 1, 1.5, 2], y: [40, 55, 70, 85, 90], xUnit: 'm³/s', fit: 'xy' }, pipeK: {} }));
    for (const [id, a, b] of [[1, 1, 2], [2, 2, 3]]) { const p = M.newPipe(id, a, b); Object.assign(p, { length: q(50, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p); }
    return m;
  };
  for (const mode of ['fixedFlow', 'ratio']) {
    const [a, b] = [100, 150].map((sp) => run(comp(mode, sp)));
    const pa = a.pumps[2], pb = b.pumps[2];
    ok(`b26d626-28 a compressor in ${mode}: the speed last typed (100 or 150 %) changes nothing (65.656 % against 78.483 % before)`, a.converged && b.converged && pa.eta === pb.eta && a.pipes[2].Tin === b.pipes[2].Tin && pa.Pgas === pb.Pgas && pa.T0out === pb.T0out, `${(100 * pa.eta).toFixed(3)} / ${(100 * pb.eta).toFixed(3)} %, ${(pa.Pgas / 1e3).toFixed(2)} kW, ${pa.T0out.toFixed(2)} K`);
  }
  // items 27 and 30: a static 500 kPa(a) → 5 m → J2 → 5 m → static 250 kPa(a), adiabatic
  const valveLine = (j2) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign({}, air300) });
    const sn = (id, kPa) => Object.assign(M.newJunction('pressure', id, 0, 0), { P: q(kPa, 'kPa(a)'), ptype: 'static', pipeK: {} });
    m.junctions.push(sn(1, 500), sn(3, 250), Object.assign(M.newJunction(j2.type, 2, 0, 0), j2, { pipeK: {} }));
    for (const [id, a, b] of [[1, 1, 2], [2, 2, 3]]) { const p = M.newPipe(id, a, b); Object.assign(p, { length: q(5, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p); }
    return m;
  };
  const fcv = (setQ) => valveLine({ type: 'control', ctype: 'FCV', setQ, kOpen: 0, alwaysControl: true });
  const r5 = run(fcv(q(5, 'kg/s'))), j5 = r5.junctions[2];
  const rv = run(fcv(q(j5.Q, 'm³/s'))), jv = rv.junctions[2];
  const back = jv.Q * jv.rho;
  ok('b26d626-27 an adiabatic FCV: 5 kg/s converted to m³/s by its published density calculates 5 kg/s and the same outlet pressure, and back (5.285108 kg/s before)',
    Math.abs(rv.pipes[1].m - 5) < 1e-5 && Math.abs(jv.Pout - j5.Pout) < 10 && Math.abs(back - 5) < 1e-5, `${j5.Q.toFixed(8)} m³/s → ${rv.pipes[1].m.toFixed(6)} kg/s, ${(jv.Pout / 1e3).toFixed(3)} / ${(j5.Pout / 1e3).toFixed(3)} kPa(a), back ${back.toFixed(6)} kg/s`);
  const rk = run(valveLine({ type: 'generic', genModel: 'K', K: 3 })), jk = rk.junctions[2];
  const curve = { x: [0, jk.Q, 2 * jk.Q], y: [0, jk.dP / 1e3, 2 * jk.dP / 1e3], xUnit: 'm³/s', yUnit: 'kPa', fit: 'xy' };
  const rc = run(valveLine({ type: 'generic', genModel: 'curve', curve })), jc = rc.junctions[2];
  const onCurve = PumpIt.hyd.evalCurve(PumpIt.hyd.makeCurve(curve.x, curve.y, 'xy'), jc.Q) * 1e3;
  ok('b26d626-30 an adiabatic generic component: the curve through its point with K = 3 keeps the flow, and the published pair lies on the curve (4.767214 against 4.691575 kg/s before)',
    Math.abs(rc.pipes[1].m / rk.pipes[1].m - 1) < 1e-4 && Math.abs(onCurve - jc.dP) < 10, `${rk.pipes[1].m.toFixed(6)} / ${rc.pipes[1].m.toFixed(6)} kg/s, ${(jc.dP / 1e3).toFixed(3)} / ${(onCurve / 1e3).toFixed(3)} kPa`);
  // item 34: a static boundary that only receives gas publishes the gas that comes in, whatever its supply temperature
  const recvLine = (P2, T2, flip) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign({}, air300) });
    const sn = (id, kPa, T) => Object.assign(M.newJunction('pressure', id, 0, 0), { P: q(kPa, 'kPa(a)'), ptype: 'static', gasT: q(T, 'K'), pipeK: {} });
    m.junctions.push(sn(1, 500, 300), sn(2, P2, T2));
    const p = M.newPipe(1, flip ? 2 : 1, flip ? 1 : 2); Object.assign(p, { length: q(100, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p);
    return m;
  };
  let good34 = true;
  const info34 = [];
  for (const flip of [false, true]) for (const T2 of [300, 450]) {
    const r = run(recvLine(495, T2, flip)), jr = r.junctions[2], pr = r.pipes[1], Qend = flip ? Math.abs(pr.Q) : Math.abs(pr.Qout), T0end = flip ? pr.T0in : pr.T0out;
    good34 = good34 && Math.abs(jr.Q / Qend - 1) < 1e-4 && Math.abs(jr.T0 - T0end) < 0.01;
    info34.push(`${T2} K: ${jr.Q.toFixed(6)} / ${Qend.toFixed(6)} m³/s`);
  }
  const s300 = run(recvLine(505, 300, false)).pipes[1].m, s450 = run(recvLine(505, 450, false)).pipes[1].m;
  ok('b26d626-34 a static boundary receiving gas publishes the volume flow and T0 of its pipe with either supply temperature (0.110107 m³/s at 450 K before); supplying, its temperature still counts', good34 && Math.abs(s300 - s450) > 0.05, info34.join(', ') + `; supplying ${s300.toFixed(6)} / ${s450.toFixed(6)} kg/s`);
  // item 31: an isothermal generic curve with a flat stretch (10 kPa from 0.02 to 0.04 m³/s) under fixed demands
  const plateau = (y3, demand) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: Object.assign({}, air300) });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(500, 'kPa(a)'), ptype: 'static', pipeK: {} }),
      Object.assign(M.newJunction('generic', 2, 0, 0), { genModel: 'curve', curve: { x: [0, 0.02, 0.04, 0.08], y: [0, 10, y3, 20], xUnit: 'm³/s', yUnit: 'kPa', fit: 'xy' }, pipeK: {} }),
      Object.assign(M.newJunction('flow', 3, 0, 0), { Q: q(demand, 'kg/s'), dir: 'out', pipeK: {} }));
    for (const [id, a, b] of [[1, 1, 2], [2, 2, 3]]) { const p = M.newPipe(id, a, b); Object.assign(p, { length: q(5, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p); }
    return m;
  };
  const rows31 = [];
  let good31 = true;
  for (const d of [0.08, 0.15, 0.2, 0.3]) {
    const r = run(plateau(10, d)), jr = r.junctions[2];
    const inside = jr.Q > 0.02 && jr.Q < 0.04;
    good31 = good31 && r.converged && Math.abs(r.pipes[1].m - d) < 1e-6 && Math.abs(r.pipes[2].m - d) < 1e-6 && (!inside || Math.abs(jr.P0in - jr.P0out - 10e3) < 1);
    // (the loss of the curve is one of stagnation pressure, G-50)
    rows31.push(`${d} kg/s: ${r.converged ? jr.Q.toFixed(5) + ' m³/s, ' + ((jr.P0in - jr.P0out) / 1e3).toFixed(4) + ' kPa' : 'not converged'}`);
  }
  const ref31 = run(plateau(10.1, 0.15));
  ok('b26d626-31 a flat stretch of the curve: every demand converges, the mass balances, 10 kPa within the stretch (500 iterations without convergence before); 10.1 kPa still converges', good31 && ref31.converged && Math.abs(ref31.pipes[2].m - 0.15) < 1e-6, rows31.join('; '));
  // item 26 (G-45): stagnation 500 kPa(a) → P1 → generic K = 1 → P2 → stagnation 499.9 kPa(a), isothermal, 10 m pipes
  const kLine = (D1, D2, Pa, Pb) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: Object.assign({}, air300) });
    const pn = (id, kPa) => Object.assign(M.newJunction('pressure', id, 0, 0), { P: q(kPa, 'kPa(a)'), ptype: 'stagnation', pipeK: {} });
    m.junctions.push(pn(1, Pa), pn(3, Pb), Object.assign(M.newJunction('generic', 2, 0, 0), { genModel: 'K', K: 1, pipeK: {} }));
    for (const [id, a, b, D] of [[1, 1, 2, D1], [2, 2, 3, D2]]) { const p = M.newPipe(id, a, b); Object.assign(p, { length: q(10, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(D, 'mm'); m.pipes.push(p); }
    return m;
  };
  // the incompressible balance at low speed between the two stagnation pressures: 100 Pa = ṁ²/(2ρ)·[(fL_u/D_u + K)/A_u² +
  // (fL_d/D_d)/A_d²], the K at the pipe the gas comes from (u), ρ at 500 kPa(a)
  const rho26 = 500e3 * 28.9647 / (8314.462618 * 300);
  const ref26 = (Du, Dd) => { const A = (D) => Math.PI * (D / 1000) ** 2 / 4; return Math.sqrt(100 * 2 * rho26 / ((0.02 * 10 / (Du / 1000) + 1) / A(Du) ** 2 + (0.02 * 10 / (Dd / 1000)) / A(Dd) ** 2)); };
  const rows26 = [];
  let good26 = true;
  for (const [D1, D2] of [[100, 100], [200, 100], [100, 200]]) for (const rev of [false, true]) {
    const r = run(rev ? kLine(D1, D2, 499.9, 500) : kLine(D1, D2, 500, 499.9)), jr = r.junctions[2], m = Math.abs(r.pipes[1].m), ref = rev ? ref26(D2, D1) : ref26(D1, D2);
    const loss = rev ? -jr.dP : jr.dP;
    good26 = good26 && r.converged && Math.abs(m / ref - 1) < 2e-3 && loss > 0 && (rev ? r.pipes[1].m < 0 : r.pipes[1].m > 0);
    rows26.push(`${D1}/${D2}${rev ? ' rev' : ''}: ${m.toFixed(6)} (${ref.toFixed(6)}) kg/s, ${loss.toFixed(3)} Pa`);
  }
  ok('b26d626-26 a K element between two sections (isothermal): the flow within 0.2 % of the incompressible balance and a positive loss, expansion, contraction and reverse flow (0.245534 kg/s and −73.651 Pa before)', good26, rows26.join('; '));
  // item 32 (G-45): stagnation 500 kPa(a) → 1 m × 100 mm → a spray of one hole, Cd 1 (or 0.8), into 499.9 kPa(a)
  const sprayLine = (mode, dHole, Cd) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign({}, air300) });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(500, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }),
      Object.assign(M.newJunction('spray', 2, 0, 0), { sprayModel: 'CdA', Cd, dHole: q(dHole, 'mm'), nHoles: 1, Pext: q(499.9, 'kPa(a)'), pipeK: {} }));
    const p = M.newPipe(1, 1, 2); Object.assign(p, { length: q(1, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p);
    return m;
  };
  const ref32 = (dHole, Cd) => { const A = Math.PI * 0.01 / 4, Ah = Cd * Math.PI * (dHole / 1000) ** 2 / 4; return Math.sqrt(100 * 2 * rho26 / (0.02 * 1 / 0.1 / A ** 2 + 1 / Ah ** 2)); };
  const rows32 = [];
  let good32 = true;
  for (const [dH, Cd] of [[50, 1], [90, 1], [100, 1], [90, 0.8]]) for (const mode of ['isothermal', 'adiabatic']) {
    const r = run(sprayLine(mode, dH, Cd)), m = r.pipes[1].m, ref = ref32(dH, Cd);
    good32 = good32 && r.converged && Math.abs(m / ref - 1) < 2e-3;
    rows32.push(`${dH} mm Cd ${Cd} ${mode.slice(0, 3)}: ${m.toFixed(6)} (${ref.toFixed(6)})`);
  }
  ok('b26d626-32 a spray fed by one pipe: within 0.2 % of the incompressible balance in both models (isothermal 26 % low at 100 mm before)', good32, rows32.join('; '));
  // item 29 (G-45): static 200 kPa(a) → 1 m → compressor of a level curve of 6000 m → 1 m → a demand, isothermal
  const compLine = (demand) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: Object.assign({}, air300) });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(200, 'kPa(a)'), ptype: 'static', pipeK: {} }),
      Object.assign(M.newJunction('pump', 2, 0, 0), { mode: 'curve', speed: 100, nPumps: 1, state: 'on', etaGas: 75, curve: { x: [0, 4], y: [6000, 6000], xUnit: 'm³/s', yUnit: 'm', fit: 'xy' }, eff: { x: [], y: [], xUnit: 'm³/s', fit: '2' }, pipeK: {} }),
      Object.assign(M.newJunction('flow', 3, 0, 0), { Q: q(demand, 'kg/s'), dir: 'out', pipeK: {} }));
    for (const [id, a, b] of [[1, 1, 2], [2, 2, 3]]) { const p = M.newPipe(id, a, b); Object.assign(p, { length: q(1, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p); }
    return m;
  };
  const rows29 = [];
  let good29 = true;
  for (const d of [0.2, 3.5]) {
    const r = run(compLine(d)), pr = r.pumps[2], T0p = r.pipes[1].T0out;
    const cp = 1.4 / 0.4 * 8314.462618 / 28.9647, want = Math.pow(1 + 9.80665 * 6000 / (cp * T0p), 3.5);
    good29 = good29 && r.converged && Math.abs(pr.T0in - T0p) < 0.01 && Math.abs(pr.ratio - want) < 1e-3;
    rows29.push(`${d} kg/s: T0 ${pr.T0in.toFixed(3)} / ${T0p.toFixed(3)} K, ratio ${pr.ratio.toFixed(5)} / ${want.toFixed(5)}`);
  }
  ok('b26d626-29 an isothermal compressor takes the stagnation temperature of its suction pipe and the ratio of G-27 (1.86665 at Mach 0.6 before)', good29, rows29.join('; '));
}

console.log('\nOwn review of db9f723: an exit valve that takes gas in (G-47)');
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  const air = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  // a stagnation pressure P1 → 50 m of 100 mm (f 0.02) → an exit valve of K at 480 kPa(a), or an imposed stagnation
  // pressure there (end 'pstag')
  const line = (mode, P1, K, end = 'exit') => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign({}, air) });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(P1, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }),
      end === 'exit' ? Object.assign(M.newJunction('exitvalve', 2, 0, 0), { Pout: q(480, 'kPa(a)'), lossModel: 'K', K, pipeK: {} })
        : Object.assign(M.newJunction('pressure', 2, 0, 0), { P: q(480, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }));
    const p = M.newPipe(1, 1, 2); Object.assign(p, { length: q(50, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p);
    return m;
  };
  // (the K read back is that of the drop at the density and velocity of the end of the pipe, which a gas near Mach 0.3
  // makes a few % larger than the K out; both models give the same)
  const rowsIn = [], rowsOut = [], kOut = {};
  let goodIn = true, goodOut = true;
  for (const mode of ['isothermal', 'adiabatic']) {
    const ref = run(line(mode, 420, 0, 'pstag')).pipes[1].m;
    for (const K of [0, 0.5, 5]) {
      const r = run(line(mode, 420, K)), v = r.valves[2];
      const kOk = K ? Math.abs(v.K / K - 1) < 0.03 && v.Cv > 0 : v.K === 0 && Number.isNaN(v.Cv);
      goodIn = goodIn && r.converged && v.m < 0 && kOk && (K ? v.m > ref : Math.abs(v.m / ref - 1) < 1e-9);
      rowsIn.push(`${mode.slice(0, 3)} K ${K}: ${r.converged ? v.m.toFixed(6) : 'not converged'} kg/s, K ${v.K.toFixed(4)}`);
    }
    rowsIn.push(`${mode.slice(0, 3)} stagnation 480 kPa(a): ${ref.toFixed(6)}`);
    for (const K of [0, 5]) {
      const r = run(line(mode, 600, K)), v = r.valves[2];
      goodOut = goodOut && r.converged && v.m > 0 && (K ? Math.abs(v.K / K - 1) < 0.1 : v.K === 0 && Number.isNaN(v.Cv));
      if (K) kOut[mode] = v.K;
      rowsOut.push(`${mode.slice(0, 3)} K ${K}: K ${v.K.toFixed(4)}, Cv ${v.Cv}`);
    }
  }
  ok('G-47 an inflow through an exit valve converges in both models, from the gas at rest outside: K 0 is an imposed stagnation pressure, the K read back (an adiabatic K below 1 did not converge before)', goodIn, rowsIn.join('; '));
  ok('G-47 an outflow: the K read back is the K of the valve, the same in both models, none for K 0 (the adiabatic model read 6.11 for 5 and 1.00 for 0 before)', goodOut && Math.abs(kOut.adiabatic / kOut.isothermal - 1) < 2e-3, rowsOut.join('; '));
  const ch = run(line('isothermal', 20000, 0));
  ok('G-47 an isothermal exit without a loss that chokes is shown choked, its node above the outside pressure (480 kPa(a) before)', ch.converged && ch.junctions[2].choked === true && ch.junctions[2].Pin > 600e3, `${ch.junctions[2].Pin} Pa(a)`);
}

console.log('\nOwn review of fd8e6ab: the stagnation temperature with Z ≠ 1 (G-48)');
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  // a level pipe of the adiabatic model, 5 bar(a) at rest into 3.2 bar(a) static, Mach 0.39 at the end: T₀ is kept for
  // any Z (300.48 K out for Z 0.9 and 301.45 K for Z 0.7 before, the energy balance on k·R/(k−1))
  const rows = [];
  let good = true;
  for (const Z of [1, 0.9, 0.7]) {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: { kind: 'gas', gas: 'custom', name: 'G', MW: 28.9647, k: 1.4, Z, mu: q(1.8e-5, 'Pa·s'), T: q(300, 'K') } });
    m.junctions = [Object.assign(M.newJunction('reservoir', 1, 0, 0), { surfP: q(5, 'bar(a)'), liquidElev: q(0, 'm'), elevation: q(0, 'm') }),
      Object.assign(M.newJunction('pressure', 2, 0, 0), { P: q(3.2, 'bar(a)'), ptype: 'static', elevation: q(0, 'm') })];
    m.pipes = [Object.assign(M.newPipe(1, 1, 2), { length: q(30, 'm') })];
    const r = PumpIt.solver.run(M.effective(m, 'base')), p = r.pipes[1];
    good = good && r.ok && r.converged && Math.abs(p.T0out - 300) < 1e-6 && p.Mout > 0.35;
    rows.push(`Z ${Z}: T0 out ${p.T0out.toFixed(6)} K, Mach ${p.Mout.toFixed(3)}`);
  }
  ok('G-48 the stagnation temperature is kept along a level adiabatic pipe whatever Z', good, rows.join('; '));
  // a vessel of the time simulation compressed isentropically keeps P·V^k with Z ≠ 1: cv = Z·R/(k−1)
  const R = 8314.462618 / 28.9647, Z = 0.8, k = 1.3, cv = Z * R / (k - 1);
  const V1 = 1, T1 = 300, P1 = 2e5, Mg = P1 * V1 / (Z * R * T1);
  let V = V1, T = T1;
  for (let i = 0; i < 20000; i++) { const dV = -0.5 / 20000, Pn = Mg * Z * R * T / V; T += -Pn * dV / (Mg * cv); V += dV; }
  const P2 = Mg * Z * R * T / V;
  ok('G-48 cv = Z·R/(k−1) keeps P·V^k for a closed gas compressed without heat', Math.abs(P2 * V ** k / (P1 * V1 ** k) - 1) < 1e-3, `${(P2 * V ** k / (P1 * V1 ** k)).toFixed(6)}`);
}

console.log('\nOwn review of 2e69b4d: the K of a K element in its own relation (G-49)');
if (PumpIt) {
  const M = PumpIt.model;
  const plant = (mode) => { const e = M.effective(PumpIt.examples.get('airPlant').build(), 'base'); e.system.gasMode = mode; return e; };
  const asValve = (e, extra) => Object.assign(e.junctions.find((j) => j.id === 3), PumpIt.junctionTypes.get('valve').defaults(), { type: 'valve' }, extra);
  // a valve of a given K in place of the reducing valve of the air plant reads back its K at any drop, in both models (658
  // for 612 and 5207 for 3000 before, the drop over the inlet dynamic pressure)
  const rows = [];
  let good = true;
  for (const mode of ['isothermal', 'adiabatic']) {
    for (const K of [0.5, 612, mode === 'isothermal' ? 3000 : 1000]) {
      const e = plant(mode);
      asValve(e, { lossModel: 'K', K });
      const r = PumpIt.solver.run(e), v = r.ok && r.valves[3];
      good = good && !!v && r.converged && Math.abs(v.K / K - 1) < 1e-8;
      rows.push(`${mode} K ${K}: ${v && v.K.toFixed(4)} at ${v && (100 * v.dP / v.P0in).toFixed(1)} %`);
    }
  }
  ok('G-49 a gas valve reads back its own K at any drop', good, rows.join('; '));
  // the Cv of the controlling reducing valve, given to a plain valve, gives the same network (1.1 % less flow before)
  const rows2 = [];
  let good2 = true;
  for (const mode of ['isothermal', 'adiabatic']) {
    const e0 = plant(mode), r0 = PumpIt.solver.run(e0), Cv = r0.ok ? r0.valves[3].Cv : NaN;
    const e1 = M.clone(e0);
    asValve(e1, { lossModel: 'Cv', Cv });
    const r1 = PumpIt.solver.run(e1);
    let worst = r0.ok && r1.ok ? 0 : Infinity;
    if (r0.ok && r1.ok) {
      for (const k in r0.pipes) for (const f of ['m', 'Pin', 'Pout']) {
        const a = r0.pipes[k][f], b = r1.pipes[k][f];
        worst = Math.max(worst, Math.abs(a - b) / Math.max(f === 'm' ? 1e-3 : 1e3, Math.abs(a)));
      }
    }
    good2 = good2 && worst < 1e-8;
    rows2.push(`${mode}: Cv ${Cv.toFixed(4)}, worst ${worst.toExponential(2)}`);
  }
  ok('G-49 a valve of the Cv of a controlling reducing valve gives the same network', good2, rows2.join('; '));
}


console.log('\nReview of f1e1e59: the gas items');
if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  const air = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  // J1 at 500 kPa(a) of stagnation → 1 m of 100 mm (f 0.02) → J2 (a nozzle of one hole, Cd 1, or an exit valve)
  const line = (mode, end, D = 100) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign({}, air) });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(500, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }),
      Object.assign(M.newJunction(end.type, 2, 0, 0), end, { pipeK: {} }));
    const p = M.newPipe(1, 1, 2); Object.assign(p, { length: q(1, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(D, 'mm'); m.pipes.push(p);
    return m;
  };
  const spray = (d, Pext = 499.9, n = 1, unit = 'mm') => ({ type: 'spray', sprayModel: 'CdA', Cd: 1, dHole: q(d, unit), nHoles: n, Pext: q(Pext, 'kPa(a)') });
  // the low-velocity balance ṁ = √(2ρΔP/(0.2/A² + 1/B²)) of the pipe A and the holes B
  const rho = 500e3 * 28.9647 / (8314.46 * 300);
  const bal = (D, d, n = 1, dP = 100) => { const A = Math.PI * (D / 1e3) ** 2 / 4, B = n * Math.PI * (d / 1e3) ** 2 / 4; return Math.sqrt(2 * rho * dP / (0.02 * 1 / (D / 1e3) / A / A + 1 / B / B)); };

  // item 7: the holes of 95 to 100 mm in steps of 0.1 mm, both models: the flow grows and keeps within 0.2 % of the balance
  // (97 mm gave 0.175336 kg/s, 23 % less than 96 mm, isothermal); 28 mm and 2.8 cm on a pipe of 28 mm the same
  let worst = 0, grows = true, rows7 = [];
  for (const mode of ['isothermal', 'adiabatic']) {
    let last = 0;
    for (let i = 950; i <= 1000; i++) {
      const d = i / 10, r = run(line(mode, spray(d))), m = r.junctions[2].m;
      worst = Math.max(worst, Math.abs(m / bal(100, d) - 1)); if (Math.abs(m / bal(100, d) - 1) > 2e-3) rows7.push(`dev ${mode.slice(0, 3)} ${d}: ${m.toFixed(6)} / ${bal(100, d).toFixed(6)}`);
      if (!(r.converged && m > last)) grows = false;
      last = m;
      if (i === 960 || i === 970) rows7.push(`${mode.slice(0, 3)} ${d} mm: ${m.toFixed(6)}`);
    }
  }
  const mm = run(line('isothermal', spray(28), 28)).junctions[2].m, cm = run(line('isothermal', spray(2.8, 499.9, 1, 'cm'), 28)).junctions[2].m;
  ok('f1e1e59-7 a nozzle fed by a pipe takes the root of low velocity: the flow grows with the hole within 0.2 % of the balance, and 2.8 cm is 28 mm',
    grows && worst < 2e-3 && Math.abs(mm / cm - 1) < 1e-9, `largest deviation ${(worst * 100).toFixed(4)} %; ${rows7.join('; ')}; 28 mm ${mm.toFixed(6)}, 2.8 cm ${cm.toFixed(6)}`);

  // item 8: a hole of 90 mm with a second pipe from J3 (500 kPa(a)) closed: the same discharge as without it
  const branch = (closed) => { const m = line('isothermal', spray(90)); m.junctions.push(Object.assign(M.newJunction('pressure', 3, 0, 0), { P: q(500, 'kPa(a)'), ptype: 'stagnation', pipeK: {} })); const p = M.newPipe(2, 3, 2); Object.assign(p, { length: q(1, 'm'), friction: { model: 'explicitF', f: 0.02 }, closed }); p.geometry.d = q(100, 'mm'); m.pipes.push(p); return m; };
  const alone = run(line('isothermal', spray(90))).pipes[1].m, shut = run(branch(true)).pipes[1].m;
  ok('f1e1e59-8 a closed pipe at a nozzle does not take the area of the open one away', Math.abs(shut / alone - 1) < 1e-9 && Math.abs(alone / bal(100, 90) - 1) < 2e-3, `${alone.toFixed(6)} alone, ${shut.toFixed(6)} with the closed pipe (0.162141 before)`);

  // item 9: holes as large as the pipe in both directions and both models, as an exit valve of K 0; four holes of 60 mm
  // (144 % of the pipe) as one of 100 mm
  const exit0 = (Pout) => ({ type: 'exitvalve', Pout: q(Pout, 'kPa(a)'), lossModel: 'K', K: 0 });
  let good9 = true; const rows9 = [];
  for (const mode of ['isothermal', 'adiabatic']) for (const Pe of [499.9, 500.1]) {
    const a = run(line(mode, spray(100, Pe))).pipes[1].m, b = run(line(mode, exit0(Pe))).pipes[1].m;
    good9 = good9 && Math.abs(a / b - 1) < 1e-6;
    rows9.push(`${mode.slice(0, 3)} ${Pe}: ${a.toFixed(6)} / ${b.toFixed(6)}`);
  }
  const four = run(line('adiabatic', spray(60, 499.9, 4))).pipes[1].m, one = run(line('adiabatic', spray(100))).pipes[1].m;
  ok('f1e1e59-9 holes as large as the pipe or larger are an exit without a loss in both models and both directions (the adiabatic inflow was −0.244315 against −0.597973)',
    good9 && Math.abs(four / one - 1) < 1e-6, `${rows9.join('; ')}; four of 60 mm ${four.toFixed(6)} (0.323972 before)`);

  // item 10: an exit valve of K 0 at 450 and 510 kPa(a) in both models: no drop of stagnation pressure across it
  let good10 = true; const rows10 = [];
  for (const mode of ['isothermal', 'adiabatic']) for (const Pe of [450, 510]) {
    const v = run(line(mode, exit0(Pe))).valves[2];
    good10 = good10 && Math.abs(v.dP) < 1 && Number.isFinite(v.P0out);
    rows10.push(`${mode.slice(0, 3)} ${Pe}: ΔP0 ${v.dP.toFixed(4)} Pa`);
  }
  const v5 = run(line('adiabatic', Object.assign(exit0(450), { K: 5 }))).valves[2];
  ok('f1e1e59-10 the stagnation drop of an exit valve of K 0 is none, the stagnation pressures of both sides given; with a K the drop is P0in − P0out',
    good10 && v5.dP > 0 && Math.abs(v5.dP - (v5.P0in - v5.P0out)) < 1e-6, `${rows10.join('; ')}; K 5: ${v5.dP.toFixed(1)} Pa`);

  // item 11: an exit valve of K 0 near Mach 1 (245 to 255 kPa(a)), adiabatic, both drawings: K 0 and no Cv
  let good11 = true; const rows11 = [];
  for (const rev of [false, true]) for (const Pe of [245, 249, 250, 251, 255]) {
    const m = line('adiabatic', exit0(Pe));
    if (rev) { const p = m.pipes[0]; [p.up, p.down] = [p.down, p.up]; }
    const v = run(m).valves[2];
    good11 = good11 && (v.choked || (v.K === 0 && Number.isNaN(v.Cv)));
    if (Pe === 250) rows11.push(`${rev ? 'reversed' : 'drawn'} 250: K ${v.K}, Cv ${v.Cv}, choked ${v.choked}`);
  }
  ok('f1e1e59-11 an exit valve of K 0 has no Cv from the residue of its pressures (2074962 at 250 kPa(a) before)', good11, rows11.join('; '));
  // item 33: a compressor at a fixed flow reads its efficiency curve at the flow of one machine, so its number is needed
  {
    const m = line('adiabatic', { type: 'pump', mode: 'fixedFlow', fixedFlow: q(1, 'kg/s'), nPumps: null, state: 'on' });
    const miss = (mm) => M.validate(M.effective(mm, 'base')).undef;
    const u = JSON.stringify([...miss(m)]);
    m.junctions[1].nPumps = 3;
    const u3 = JSON.stringify([...miss(m)]);
    ok('f1e1e59-33 a compressor at a fixed flow needs its number of machines', /number of pumps/.test(u) && !/number of pumps/.test(u3), u + ' | ' + u3);
  }
}

if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  const air = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  // J1 500 kPa(a) → P1 (10 m, D1) → J2 → P2 (10 m, D2) → J3 499.9 kPa(a), stagnation, f 0.02
  const two = (mode, D1, D2, j2, rev = false, L2 = 10, fr2 = null, P3 = 499.9) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign({}, air) });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(500, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }),
      Object.assign(M.newJunction(j2.type, 2, 0, 0), j2, { pipeK: {} }),
      Object.assign(M.newJunction('pressure', 3, 0, 0), { P: q(P3, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }));
    const p1 = rev ? M.newPipe(1, 2, 1) : M.newPipe(1, 1, 2), p2 = rev ? M.newPipe(2, 3, 2) : M.newPipe(2, 2, 3);
    Object.assign(p1, { length: q(10, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p1.geometry.d = q(D1, 'mm');
    Object.assign(p2, { length: q(L2, 'm'), friction: fr2 || { model: 'explicitF', f: 0.02 } }); p2.geometry.d = q(D2, 'mm');
    m.pipes.push(p1, p2);
    return m;
  };
  const fcv = (Q, kOpen) => ({ type: 'control', ctype: 'FCV', setQ: q(Q, 'kg/s'), kOpen, alwaysControl: false, failAction: 'closed', special: 'none' });
  const st = (r) => r.valves[2] && r.valves[2].state;
  const rho = 500e3 * 28.9647 / (8314.46 * 300), area = (D) => Math.PI * (D / 1e3) ** 2 / 4;

  // item 13: an FCV of 0.16 kg/s from 100 to 200 mm controls with a K open of 0.5, 0.01 and 0; from 200 to 100 mm at
  // 0.21 kg/s a K open of 0 cannot (it closed with K 0 from 100 to 200 mm before)
  const rows13 = []; let good13 = true;
  for (const K of [0.5, 0.01, 0]) {
    const r = run(two('isothermal', 100, 200, fcv(0.16, K)));
    good13 = good13 && r.converged && Math.abs(r.valves[2].m / 0.16 - 1) < 1e-6;
    rows13.push(`K ${K}: ${r.valves[2].m.toFixed(6)} kg/s`);
  }
  const back = run(two('isothermal', 200, 100, fcv(0.21, 0)));
  ok('f1e1e59-13 an FCV whose open valve gives back pressure from 100 to 200 mm controls with any K open; from 200 to 100 mm one too small fails',
    good13 && back.converged && back.valves[2].m < 0.21 * 0.999, `${rows13.join('; ')}; 200 → 100 mm: ${back.valves[2].m.toFixed(6)} kg/s`);

  // item 14: a loss curve (L/s, Pa) (0, 0), (20, 1), (40, 4), (60, 9) between 200 and 100 mm (and 100 and 200 mm): the
  // flow of the balance 100 = ṁ²/(2ρ)(1/A1² + 2/A2²) + (1000ṁ/ρ/20)² within 0.1 %, its loss positive, in both drawings
  const curve = { type: 'generic', genModel: 'curve', curve: { x: [0, 20, 40, 60], y: [0, 1, 4, 9], xUnit: 'L/s', yUnit: 'Pa', fit: '2' } };
  const balance = (D1, D2, extra) => {
    // 100 Pa = the pipes (f·L/D) + the element (no exit head into a stagnation pressure): solved by bisection
    const A1 = area(D1), A2 = area(D2), f = (m) => m * m / (2 * rho) * (0.02 * 10 / (D1 / 1e3) / A1 / A1 + 0.02 * 10 / (D2 / 1e3) / A2 / A2) + extra(m) - 100;
    let lo = 0, hi = 5; for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) hi = mid; else lo = mid; } return lo;
  };
  const rows14 = []; let good14 = true;
  for (const [D1, D2] of [[200, 100], [100, 200]]) for (const rev of [false, true]) {
    const r = run(two('isothermal', D1, D2, curve, rev)), m = Math.abs(r.pipes[1].m);
    const ref = balance(D1, D2, (x) => (1000 * x / rho / 20) ** 2), j = r.junctions[2];
    const lossCurve = (1000 * m / rho / 20) ** 2;
    good14 = good14 && r.converged && Math.abs(m / ref - 1) < 1e-3;
    rows14.push(`${D1}→${D2}${rev ? ' reversed' : ''}: ${m.toFixed(6)} / ${ref.toFixed(6)} kg/s (curve ${lossCurve.toFixed(3)} Pa)`);
  }
  ok('f1e1e59-14 a loss curve is a drop of stagnation pressure in the isothermal model: the flow of the balance across a change of section, both drawings', good14, rows14.join('; '));

  // item 15: a valve of K 1, 0.9, 0.5 and 0.1 from 100 to 200 mm, both drawings: converges, flow grows as it opens, and
  // the K an FCV finds for the flow at K 0.5 gives that flow back
  const valve = (K) => ({ type: 'valve', lossModel: 'K', K });
  let last = 0, good15 = true; const rows15 = [];
  for (const K of [1, 0.9, 0.5, 0.1]) {
    const a = run(two('isothermal', 100, 200, valve(K))), b = run(two('isothermal', 100, 200, valve(K), true));
    const ma = a.pipes[1].m, mb = Math.abs(b.pipes[1].m);
    good15 = good15 && a.converged && b.converged && ma > last && Math.abs(ma / mb - 1) < 1e-9;
    last = ma; rows15.push(`K ${K}: ${a.converged ? ma.toFixed(6) : 'not converged'}`);
  }
  const f15 = run(two('isothermal', 100, 200, fcv(0.16, 0.1))), Kf = f15.valves[2].K;
  const v15 = run(two('isothermal', 100, 200, valve(Kf)));
  ok('f1e1e59-15 a valve of a K below 1 before a larger section has a solution, the flow growing as it opens, both drawings; the K an FCV finds gives its flow back',
    good15 && v15.converged && Math.abs(v15.pipes[1].m / 0.16 - 1) < 1e-3, `${rows15.join('; ')}; FCV K ${Kf.toFixed(6)} → ${v15.converged ? v15.pipes[1].m.toFixed(6) : 'not converged'}`);

  // item 18: a PDCV of 50 Pa (K open 0.01) holds 50 Pa of stagnation pressure in both models, 100 → 100, 200 → 100 and
  // 100 → 200 mm; from 200 to 100 mm the flow of the balance
  const pdcv = { type: 'control', ctype: 'PDCV', setDP: q(50, 'Pa'), kOpen: 0.01, alwaysControl: false, special: 'none' };
  const rows18 = []; let good18 = true;
  for (const mode of ['isothermal', 'adiabatic']) for (const [D1, D2] of [[100, 100], [200, 100], [100, 200]]) {
    const r = run(two(mode, D1, D2, pdcv)), v = r.valves[2];
    good18 = good18 && r.converged && Math.abs(v.dP - 50) < 0.01;
    if (D1 === 200) { const ref = balance(200, 100, () => 50); good18 = good18 && Math.abs(v.m / ref - 1) < 1e-3; rows18.push(`${mode.slice(0, 3)} 200→100: ${v.m.toFixed(6)} / ${ref.toFixed(6)} kg/s`); }
    rows18.push(`${mode.slice(0, 3)} ${D1}→${D2}: ΔP0 ${v.dP.toFixed(4)} Pa`);
  }
  ok('f1e1e59-18 a PDCV holds its drop of stagnation pressure in both models across a change of section', good18, rows18.join('; '));

  // item 20: a valve of K 1 between 10 m (f 0.02) and P2 of 100 mm with the roughness 0.046 mm, of 1 to 4 m: converges with
  // the flow of the friction factor of its own Reynolds number (0.1338 kg/s at rest at 1 m before)
  const rough = { model: 'roughness', eps: q(0.046, 'mm'), f: 0.02, rel: 0, C: 120 };
  const rows20 = []; let good20 = true;
  for (const L2 of [1, 2, 3, 4]) {
    const r = run(two('isothermal', 100, 100, valve(1), false, L2, rough)), p = r.pipes[2];
    // the factor of its Reynolds number, then the flow with that factor given
    const Re = p.Re, f = PumpIt.hyd.frictionFactor(Re, 0.00046);
    const e = run(two('isothermal', 100, 100, valve(1), false, L2, { model: 'explicitF', f }));
    const Vend = p.Vout, Qa = p.m / (p.rhoOut * area(100));
    good20 = good20 && r.converged && Math.abs(p.m / e.pipes[2].m - 1) < 1e-3 && Math.abs(Vend / Qa - 1) < 1e-6 && p.m > 0;
    rows20.push(`${L2} m: ${r.converged ? p.m.toFixed(6) : 'not converged'} / ${e.pipes[2].m.toFixed(6)} kg/s, V ${Vend.toFixed(4)} m/s`);
  }
  ok('f1e1e59-20 a short pipe of roughness between a static node and a stagnation one keeps its flow and velocity', good20, rows20.join('; '));
}

if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  const air = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') };
  // item 19: J1 500 kPa(a) → 10 m of 100 mm → an exit valve of K 1 at 700 kPa(a), the gas coming in: the inlet pressures
  // of J2 are those of the end of the pipe, both drawings and both models (586 against 643 kPa(a) before)
  let good = true; const rows = [];
  for (const mode of ['isothermal', 'adiabatic']) for (const rev of [false, true]) {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign({}, air) });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(500, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }),
      Object.assign(M.newJunction('exitvalve', 2, 0, 0), { Pout: q(700, 'kPa(a)'), lossModel: 'K', K: 1, pipeK: {} }));
    const p = rev ? M.newPipe(1, 2, 1) : M.newPipe(1, 1, 2); Object.assign(p, { length: q(10, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p);
    const r = PumpIt.solver.run(M.effective(m, 'base')), j = r.junctions[2], e = r.pipes[1];
    const Pe = rev ? e.Pin : e.Pout, P0e = rev ? e.P0in : e.P0out;
    good = good && r.converged && Math.abs(j.Pin - Pe) < 1 && Math.abs(j.P0in - P0e) < 1 && Math.abs(r.valves[2].m) > 1;
    rows.push(`${mode.slice(0, 3)}${rev ? ' reversed' : ''}: J2 ${(j.Pin / 1e3).toFixed(3)}/${(j.P0in / 1e3).toFixed(3)}, end ${(Pe / 1e3).toFixed(3)}/${(P0e / 1e3).toFixed(3)} kPa(a)`);
  }
  ok('f1e1e59-19 the inlet pressures of a discharge that takes gas in are those of the end of its pipe', good, rows.join('; '));
}

if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  // item 28: the air plant cut to J1 → P1 → compressor J2 (ratio 8, closed when stopped) → P2 (15 m, 77.93 mm) → nozzle
  // J7, its ratio 8, 0, 8 at 0, 1 and 2 s: no flow at 1 s, the flow of the start at 2 and 3 s, holes of 3 to 10 mm
  const rows28 = []; let good28 = true;
  for (const d of [3, 6, 8, 10]) {
    const m = PumpIt.examples.get('airPlant').build();
    m.junctions = m.junctions.filter((j) => [1, 2, 7].includes(j.id));
    const j2 = m.junctions.find((j) => j.id === 2), j7 = m.junctions.find((j) => j.id === 7);
    j2.stopMode = 'closed'; j7.dHole = q(d, 'mm');
    m.pipes = m.pipes.filter((p) => p.id <= 2); m.pipes[1].down = 7;
    m.junctions.forEach((j) => { j.elevation = q(0, 'm'); });
    j2.time = { use: true, what: 'ratio', basis: 'absolute', start: 'time', when: [], interp: 'step', repeat: false, tables: [{ t: [0, 1, 2], v: [8, 0, 8], tUnit: 's', vUnit: '' }] };
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(3, 's'), step: q(1, 's') });
    const tr = PumpIt.time.run(M.effective(m, 'base'));
    const xs = tr.ok && !tr.stopped ? [...tr.series.pipes[2].m] : [];
    good28 = good28 && xs.length === 4 && Math.abs(xs[1]) < 1e-9 && Math.abs(xs[2] / xs[0] - 1) < 1e-6 && Math.abs(xs[3] / xs[0] - 1) < 1e-6 && xs[0] > 0;
    rows28.push(`${d} mm: ${xs.length ? xs.map((x) => x.toFixed(6)).join(', ') : (tr.stopped ? tr.stopped.errors.join('; ') : tr.errors.join('; '))}`);
  }
  ok('f1e1e59-28 a compressor stopped closed before a nozzle: no flow, and the flow of the start again when it runs', good28, rows28.join(' | '));

  // items 29 to 32: custom air, pipes of 100 mm with f 0.02, no fittings
  const air = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const base = (mode) => { const m = M.newModel(); Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign({}, air) }); return m; };
  const pipe = (m, id, a, b, L) => { const p = M.newPipe(id, a, b); Object.assign(p, { length: q(L, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p); return p; };
  const press = (id, P, z, ptype) => Object.assign(M.newJunction('pressure', id, 0, 0), { P: q(P, 'kPa(a)'), ptype, elevation: q(z, 'm'), pipeK: {} });

  // item 29: adiabatic, J1 static 500 kPa(a) at 0 m, J2 static at 500 m, 500 m of pipe up, both drawings: opposite flows
  // and ṁ = ρAV at both ends (−17.27 and −35.95 kg/s at a velocity of zero before)
  const rows29 = []; let good29 = true;
  for (const P2 of [472.1, 472.2, 472.3, 472.4]) {
    const r = [false, true].map((rev) => { const m = base('adiabatic'); m.junctions.push(press(1, 500, 0, 'static'), press(2, P2, 500, 'static')); pipe(m, 1, rev ? 2 : 1, rev ? 1 : 2, 500); return run(m); });
    const [a, b] = r.map((x) => x.pipes[1]);
    const A = Math.PI * 0.1 ** 2 / 4, rhoAV = (p) => [p.rhoIn * A * p.Vin, p.rhoOut * A * p.Vout];
    const okEnds = (p) => rhoAV(p).every((x) => Math.abs(x - p.m) <= 1e-6 * Math.max(Math.abs(p.m), 1e-6));
    good29 = good29 && r.every((x) => x.converged) && Math.abs(a.m + b.m) <= 1e-6 * Math.max(Math.abs(a.m), 1e-6) && okEnds(a) && okEnds(b);
    rows29.push(`${P2}: ${a.m.toFixed(6)} / ${b.m.toFixed(6)} kg/s, V ${a.Vin.toFixed(4)}`);
  }
  ok('f1e1e59-29 a vertical adiabatic pipe: drawn either way the flows are opposite, the velocity that of the flow', good29, rows29.join('; '));

  // item 30: isothermal, a vessel J1 at 500 kPa(a) (bottom and reference at 0 m) → 100 m → J2 stagnation at 0 m, the
  // connection at 0 or 10 m; J2 at 500 kPa(a): no flow; at 500.1 kPa(a): flow into the vessel; both drawings
  const vessel = (zc, P2, rev) => {
    const m = base('isothermal');
    m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)'), elevation: q(0, 'm'), pipeK: {} }), press(2, P2, 0, 'stagnation'));
    const p = pipe(m, 1, rev ? 2 : 1, rev ? 1 : 2, 100);
    m.junctions[0].pipeK = { [p.id]: { elev: q(zc, 'm') } };
    return m;
  };
  const rows30 = []; let good30 = true;
  for (const zc of [0, 10]) for (const rev of [false, true]) {
    const sg = rev ? -1 : 1, rest = run(vessel(zc, 500, rev)).pipes[1].m * sg, inn = run(vessel(zc, 500.1, rev)).pipes[1].m * sg;
    good30 = good30 && Math.abs(rest) < 1e-7 && inn < 0;
    rows30.push(`${zc} m${rev ? ' reversed' : ''}: ${rest.toExponential(2)}, ${inn.toFixed(6)} kg/s`);
  }
  ok('f1e1e59-30 a vessel holds its pressure at its reference: a connection above it gives no flow at the same pressure', good30, rows30.join('; '));

  // item 31: the vessel with its bottom at −10 m, J2 at 499.9 kPa(a), its connection at 0 or −10 m: the friction of P1 is
  // about 100 Pa in both (−469 Pa with 569 Pa of gravity before)
  const rows31 = []; let good31 = true;
  for (const zc of [0, -10]) {
    const m = vessel(zc, 499.9, false); m.junctions[0].elevation = q(-10, 'm');
    const p = run(m).pipes[1];
    good31 = good31 && Math.abs(p.dPfric + p.dPfit - 100) < 0.1 && p.m > 0;
    rows31.push(`${zc} m: friction ${p.dPfric.toFixed(3)} Pa, gravity ${p.dPgrav.toFixed(3)} Pa`);
  }
  ok('f1e1e59-31 the friction of a pipe from a vessel does not take the column between its reference and its connection', good31, rows31.join('; '));

  // item 32: adiabatic, stagnation 500 kPa(a) to 450, 460, 470 and 480 kPa(a), one pipe of 2 m or two of 1 m with a
  // branch between them: the same flow (a singular system with the branch before)
  const rows32 = []; let good32 = true;
  for (const P2 of [450, 460, 470, 480]) {
    const one = base('adiabatic'); one.junctions.push(press(1, 500, 0, 'stagnation'), press(2, P2, 0, 'stagnation')); pipe(one, 1, 1, 2, 2);
    const two = base('adiabatic'); two.junctions.push(press(1, 500, 0, 'stagnation'), Object.assign(M.newJunction('branch', 3, 0, 0), { elevation: q(0, 'm'), pipeK: {} }), press(2, P2, 0, 'stagnation'));
    pipe(two, 1, 1, 3, 1); pipe(two, 2, 3, 2, 1);
    const a = run(one), b = run(two);
    good32 = good32 && a.converged && b.ok && b.converged && Math.abs(b.pipes[1].m / a.pipes[1].m - 1) < 1e-4;
    rows32.push(`${P2}: ${a.pipes[1].m.toFixed(6)} / ${b.ok ? b.pipes[1].m.toFixed(6) : b.errors[0]}`);
  }
  ok('f1e1e59-32 an adiabatic pipe split by a branch converges with the flow of the whole pipe', good32, rows32.join('; '));
}

if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  // item 12: an FCV of low flow (laminar, Crane correction), linear, its opening against a valve by opening at that
  // opening: the same flow within 0.1 %, gas (0.4 g/s, Cv 10) and liquid (0.05 L/s, Cv 20); 1 m × 50 mm pipes, f 0.02
  const air = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') };
  const line = (gas, j2) => {
    const m = M.newModel();
    if (gas) Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: Object.assign({}, air) });
    m.system.laminarK = 'craneFt';
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(500, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }),
      Object.assign(M.newJunction(j2.type, 2, 0, 0), j2, { pipeK: {} }),
      Object.assign(M.newJunction('pressure', 3, 0, 0), { P: q(gas ? 499.99 : 499.9, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }));
    for (const [id, a, b] of [[1, 1, 2], [2, 2, 3]]) { const p = M.newPipe(id, a, b); Object.assign(p, { length: q(1, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(50, 'mm'); m.pipes.push(p); }
    return m;
  };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const rows = []; let good = true;
  for (const [gas, setQ, CvMax] of [[true, q(0.0004, 'kg/s'), 10], [false, q(0.05, 'L/s'), 20]]) {
    const f = run(line(gas, { type: 'control', ctype: 'FCV', setQ, kOpen: 0, char: 'linear', CvMax, R: 50, alwaysControl: false, failAction: 'closed', special: 'none' }));
    const open = f.valves[2].open, mf = f.pipes[1].m;
    const v = run(line(gas, { type: 'valve', lossModel: 'opening', open, char: 'linear', CvMax, R: 50 }));
    good = good && f.states[2] === 'control' && Math.abs(v.pipes[1].m / mf - 1) < 1e-3;
    rows.push(`${gas ? 'gas' : 'liquid'}: opening ${open.toFixed(4)} %, ${mf.toExponential(6)} against ${v.pipes[1].m.toExponential(6)} kg/s`);
  }
  ok('f1e1e59-12 the opening of a control valve in laminar flow is that of its characteristic: a valve at that opening passes its flow', good, rows.join('; '));
}

if (PumpIt) {
  const M = PumpIt.model, q = M.q, t = PumpIt.i18n.t;
  // item 16: J1 500 kPa(a) → FCV J2 → J3 400 kPa(a) and, in parallel, J1 → FCV J4 → J3 (10 m of 100 mm, f 0.02, K open
  // 1, failing closed): J2 at 1 kg/s and J4 at 6 kg/s: J2 controls 1 kg/s, J4 closes and alone warns; both models, the
  // set points swapped between the branches, and J2 failing open
  const air = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') };
  const net = (mode, q2, q4, fail2 = 'closed') => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign({}, air) });
    const fcv = (id, Q, fail) => Object.assign(M.newJunction('control', id, 0, 0), { ctype: 'FCV', setQ: q(Q, 'kg/s'), kOpen: 1, alwaysControl: false, failAction: fail, special: 'none', pipeK: {} });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(500, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }), fcv(2, q2, fail2),
      Object.assign(M.newJunction('pressure', 3, 0, 0), { P: q(400, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }), fcv(4, q4, 'closed'));
    for (const [id, a, b] of [[1, 1, 2], [2, 2, 3], [3, 1, 4], [4, 4, 3]]) { const p = M.newPipe(id, a, b); Object.assign(p, { length: q(10, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p); }
    return m;
  };
  const rows = []; let good = true;
  for (const mode of ['isothermal', 'adiabatic']) for (const [q2, q4, fail2] of [[1, 6, 'closed'], [6, 1, 'closed'], [1, 6, 'open']]) {
    const r = PumpIt.solver.run(M.effective(net(mode, q2, q4, fail2), 'base'));
    const [good2, bad2] = q2 === 1 ? [2, 4] : [4, 2];
    const warned = (id) => r.warnings.some((w) => w.obj === 'j:' + id && /control/i.test(w.text) && w.level === 'warning');
    const okRun = r.converged && r.states[good2] === 'control' && Math.abs(r.valves[good2].m - 1) < 1e-6 && Math.abs(r.valves[bad2].m) < 1e-9 && !warned(good2) && warned(bad2);
    good = good && okRun;
    rows.push(`${mode.slice(0, 3)} J2 ${q2} (${fail2}), J4 ${q4}: ${r.states[2]} ${r.valves[2].m.toFixed(6)}, ${r.states[4]} ${r.valves[4].m.toFixed(6)}`);
  }
  ok('f1e1e59-16 an FCV that cannot control does not take the FCV of a parallel branch out of control', good, rows.join('; '));
}

if (PumpIt) {
  const M = PumpIt.model, q = M.q;
  // item 17: J1 500 kPa(a) → 1 m → PRV J2 (stagnation basis, K open 0.1) → 3.5 m → J3 300 kPa(a), 100 mm, f 0.02,
  // isothermal: at 350 kPa(a) it controls 4.59509 kg/s (closed before); over time 350, 350, 350 and 340, 350, 340 kPa(a)
  // follow their steady states, and each instant looked up again gives its own flow
  const air = { kind: 'gas', gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') };
  const net = (set) => {
    const m = M.newModel(); Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: Object.assign({}, air) });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { P: q(500, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }),
      Object.assign(M.newJunction('control', 2, 0, 0), { ctype: 'PRV', setP: q(set, 'kPa(a)'), basis: 'stagnation', kOpen: 0.1, alwaysControl: false, failAction: 'open', special: 'none', pipeK: {} }),
      Object.assign(M.newJunction('pressure', 3, 0, 0), { P: q(300, 'kPa(a)'), ptype: 'stagnation', pipeK: {} }));
    for (const [id, a, b, L] of [[1, 1, 2, 1], [2, 2, 3, 3.5]]) { const p = M.newPipe(id, a, b); Object.assign(p, { length: q(L, 'm'), friction: { model: 'explicitF', f: 0.02 } }); p.geometry.d = q(100, 'mm'); m.pipes.push(p); }
    return m;
  };
  const st = PumpIt.solver.run(M.effective(net(350), 'base')), ref = { 340: PumpIt.solver.run(M.effective(net(340), 'base')).pipes[1].m, 350: st.pipes[1].m };
  let good = st.converged && st.states[2] === 'control' && Math.abs(st.pipes[1].m / 4.59509 - 1) < 1e-3;
  const rows = [`steady 350: ${st.states[2]} ${st.pipes[1].m.toFixed(6)} kg/s`];
  for (const seq of [[350, 350, 350], [340, 350, 340]]) {
    const m = net(seq[0]);
    m.junctions[1].time = { use: true, what: 'set', basis: 'absolute', start: 'time', when: [], interp: 'step', repeat: false, tables: [{ t: [0, 1, 2], v: seq, tUnit: 's', vUnit: 'kPa(a)' }] };
    Object.assign(m.solution.time, { on: true, start: q(0, 's'), stop: q(2, 's'), step: q(1, 's') });
    const tr = PumpIt.time.run(M.effective(m, 'base'));
    const xs = tr.ok && !tr.stopped ? [...tr.series.pipes[1].m] : [];
    const snaps = [0, 1, 2].map((t) => { const s = tr.snapshotAt(t); return s && s.pipes ? s.pipes[1].m : NaN; });
    good = good && xs.length === 3 && xs.every((x, i) => Math.abs(x / ref[seq[i]] - 1) < 1e-6 && Math.abs(snaps[i] / x - 1) < 1e-6);
    rows.push(`${seq.join('→')}: ${xs.map((x) => x.toFixed(6)).join(', ')}; looked up ${snaps.map((x) => x.toFixed(6)).join(', ')}`);
  }
  ok('f1e1e59-17 a PRV that can control at 350 kPa(a) controls, in the steady state and over time, and each instant looked up again is the same', good, rows.join('; '));
}
// review of ba4ac5e (continuation), block D: air at 300 K, pipes of Darcy 0.02, all at one elevation
{
  const M = PumpIt.model, q = M.q;
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const net = (mode, js, ps) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: airF() });
    for (const [type, id, props] of js) m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(0, 'm') }, props));
    for (const [id, a, b, L, dmm, n] of ps) { const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(dmm, 'mm'); p.friction = { model: 'explicitF', f: 0.02 }; if (n) p.nParallel = n; m.pipes.push(p); }
    return m;
  };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const stag = (id, kPa) => ['pressure', id, { P: q(kPa, 'kPa(a)'), ptype: 'stagnation' }];

  // item 47: a compressor stopped with a free passage between 200 and 100 mm is a K element of no loss (as a valve of K 0)
  const rows47 = [];
  for (const mode of ['isothermal', 'adiabatic']) {
    const mk = (j2) => run(net(mode, [stag(1, 500), j2, stag(3, 499.9)], [[1, 1, 2, 10, 200], [2, 2, 3, 10, 100]])).pipes[1].m;
    const c = mk(['pump', 2, { mode: 'ratio', ratio: 1, state: 'offOpen', stopMode: 'open', etaGas: 75 }]), v = mk(['valve', 2, { lossModel: 'K', K: 0 }]);
    rows47.push(`${mode} ${c.toFixed(6)} / ${v.toFixed(6)}`);
  }
  ok('ba4ac5e-47 a compressor stopped open passes what a valve of K 0 passes (0.186332 kg/s isothermal)', rows47.every((r) => { const [a, b] = r.split(' ').slice(1).filter((x) => x !== '/').map(Number); return Math.abs(a - b) < 1e-6; }) && rows47[0].startsWith('isothermal 0.186332'), rows47.join('; '));

  // item 48: a nozzle fed by pipes drawn one by one from one junction takes their areas together, as one pipe of that many
  const rows48 = [];
  let good48 = true;
  for (const mode of ['isothermal', 'adiabatic']) for (const hole of [90, 100, 120]) {
    const spray = ['spray', 2, { Pext: q(499.9, 'kPa(a)'), sprayModel: 'CdA', Cd: 1, nHoles: 2, dHole: q(hole, 'mm') }];
    const one = run(net(mode, [stag(1, 500), spray], [[1, 1, 2, 1, 100, 2]])).pipes[1].m;
    const r2 = run(net(mode, [stag(1, 500), spray], [[1, 1, 2, 1, 100], [2, 1, 2, 1, 100]]));
    const two = r2.pipes[1].m + r2.pipes[2].m;
    good48 = good48 && Math.abs(two - one) < 1e-9 * one;
    rows48.push(`${mode} ${hole} mm ${one.toFixed(6)}/${two.toFixed(6)}`);
  }
  ok('ba4ac5e-48 two pipes drawn apart feed a nozzle as one pipe of two in parallel', good48, rows48.join('; '));

  // item 50: two pipes of 0.5 m in series, choked, the back pressure raised within the choke: the flow of one pipe of 1 m
  const rows50 = [];
  let good50 = true;
  for (const Pb of [350, 400, 460, 350]) {
    const r = run(net('isothermal', [stag(1, 500), stag(2, Pb), ['branch', 3, {}]], [[1, 1, 3, 0.5, 100], [2, 3, 2, 0.5, 100]]));
    const r1 = run(net('isothermal', [stag(1, 500), stag(2, Pb)], [[1, 1, 2, 1, 100]]));
    const okR = r.ok && r.converged !== false;
    good50 = good50 && okR && Math.abs(r.pipes[1].m - r.pipes[2].m) < 1e-5 && Math.abs(r.pipes[1].m - r1.pipes[1].m) < 1e-5;
    rows50.push(`${Pb}: ${okR ? r.pipes[1].m.toFixed(6) + '/' + r.pipes[2].m.toFixed(6) : 'failed'} | ${r1.pipes[1].m.toFixed(6)}`);
  }
  ok('ba4ac5e-50 two pipes in series choked converge at 350, 400, 460 and 350 kPa(a), as one pipe of their length', good50, rows50.join('; '));

  // item 52: a valve or an orifice before a wider pipe, whose first guess of flow was more than it passes
  const v52 = (j3, d2) => { const r = run(net('isothermal', [stag(1, 500), j3, stag(2, 100)], [[1, 1, 3, 10, 100], [2, 3, 2, 10, d2]])); return r.ok && r.converged !== false ? r.pipes[1].m : NaN; };
  const a52 = v52(['valve', 3, { lossModel: 'K', K: 0.2 }], 110), b52 = v52(['orifice', 3, { orModel: 'Cd', dO: q(90, 'mm'), Cd: 0.8 }], 102), c52 = v52(['valve', 3, { lossModel: 'K', K: 0.8 }], 102);
  ok('ba4ac5e-52 a valve of K 0.2 before 110 mm, an orifice of 90 mm before 102 mm and a valve of K 0.8 solve: 5.227055, 4.585581 and 4.591451 kg/s',
    Math.abs(a52 - 5.227055) < 1e-6 && Math.abs(b52 - 4.585581) < 1e-6 && Math.abs(c52 - 4.591451) < 1e-6, `${a52.toFixed(6)} ${b52.toFixed(6)} ${c52.toFixed(6)}`);

  // item 46: pipes meet at the stagnation pressure in the isothermal model too (G-53). Two branches of 100 mm after one of
  // 200 mm pass the flow of the incompressible balance, 0.504662 kg/s (0.873275 with one static pressure at the branch,
  // which gave the gas 199.7 Pa), half each, with no stagnation pressure gained at the junction, either way the pipes
  // are drawn; with the area of the inlet (two of 141.42 mm) the flow stays 0.974182 kg/s; adiabatic, 0.504566 kg/s
  const tee = (mode, d, rev) => run(net(mode, [stag(1, 500), ['branch', 2, {}], stag(3, 499.9), stag(4, 499.9)],
    rev ? [[1, 2, 1, 5, 200], [2, 3, 2, 5, d], [3, 4, 2, 5, d]] : [[1, 1, 2, 5, 200], [2, 2, 3, 5, d], [3, 2, 4, 5, d]]));
  const rows46 = [];
  let good46 = true;
  for (const rev of [false, true]) {
    const r = tee('isothermal', 100, rev), wide = tee('isothermal', 141.421356, rev);
    const [m1, m2, m3] = [1, 2, 3].map((id) => Math.abs(r.pipes[id].m));
    // the stagnation pressure of each pipe at the junction: the end of P1 the gas reaches it by, those of P2 and P3 it leaves by
    const p0At = (id, startsThere) => (startsThere ? r.pipes[id].P0in : r.pipes[id].P0out);
    const gain = Math.max(p0At(2, !rev), p0At(3, !rev)) - p0At(1, rev);
    good46 = good46 && r.converged && Math.abs(m1 / 0.504662 - 1) < 2e-3 && Math.abs(m2 - m3) < 1e-9 * m1 && Math.abs(m2 + m3 - m1) < 1e-9 * m1
      && gain <= 0.1 && wide.converged && Math.abs(Math.abs(wide.pipes[1].m) - 0.974182) < 1e-6;
    rows46.push(`${rev ? 'reversed' : 'drawn with the flow'}: ${m1.toFixed(6)} = ${m2.toFixed(6)} + ${m3.toFixed(6)} kg/s, gain ${gain.toFixed(4)} Pa; equal areas ${Math.abs(wide.pipes[1].m).toFixed(6)}`);
  }
  ok('ba4ac5e-46 a branch of the isothermal model gives the gas no stagnation pressure: two branches of 100 mm pass the incompressible flow, half each, either way drawn',
    good46 && Math.abs(tee('adiabatic', 100).pipes[1].m - 0.504566) < 1e-6, rows46.join('; '));

  // item 51: a vertical pipe whose ends both drive a flow (hot gas below, cold above): the direction found is told
  const ch = net('adiabatic', [['pressure', 1, { P: q(500, 'kPa(a)'), ptype: 'stagnation', gasT: q(450, 'K') }], ['pressure', 2, { P: q(495, 'kPa(a)'), ptype: 'stagnation', gasT: q(300, 'K') }]], [[1, 1, 2, 100, 100]]);
  ch.junctions[1].elevation = q(100, 'm');
  ch.system.g = q(9.80665, 'm/s²');
  const r51 = run(ch);
  ok('ba4ac5e-51 a vertical pipe at 500 and 495 kPa(a) with hot gas below and cold above warns that the gas could flow either way', r51.ok && r51.warnings.some((w) => w.obj === 'p:1' && /either way/.test(w.text)));
}
// the TODO items of the compressible mode (15 December 2026)
{
  const M = PumpIt.model, q = M.q;
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const net = (mode, js, ps) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: airF() });
    for (const [type, id, props] of js) m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(0, 'm') }, props));
    for (const [id, a, b, L, dmm] of ps) { const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(dmm, 'mm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p); }
    return m;
  };
  const run = (m) => PumpIt.solver.run(M.effective(m, 'base'));
  const stag = (id, kPa, more = {}) => ['pressure', id, Object.assign({ P: q(kPa, 'kPa(a)'), ptype: 'stagnation' }, more)];

  // a closed pipe holds its difference: no loss of friction or of fittings, with K at its ends and both corrections
  const rowsC = [];
  let goodC = true;
  for (const lam of ['craneFt', 'none']) for (const K of [0, 1, 5]) for (const rev of [false, true]) {
    const m = net('adiabatic', [stag(1, rev ? 400 : 500, { pipeK: { 1: { kIn: K, kOut: K } } }), stag(2, rev ? 500 : 400)], [[1, 1, 2, 10, 100]]);
    m.system.laminarK = lam; m.pipes[0].closed = true;
    const r = run(m), p = r.pipes[1];
    const good = r.ok && p.m === 0 && p.dPfric === 0 && p.dPfit === 0 && Math.abs(p.dP0 - (rev ? -100e3 : 100e3)) < 1e-6;
    goodC = goodC && good;
    if (!good) rowsC.push(`${lam} K${K} ${rev}: ${p.dPfric} ${p.dPfit} ${p.dP0}`);
  }
  ok('TODO a closed gas pipe between 500 and 400 kPa(a) loses nothing in friction or fittings (K 0, 1, 5; both ways; both corrections) and keeps its difference of 100 kPa', goodC, rowsC.join('; '));

  // a check valve is not calculated in the compressible mode: the checklist says so
  const cv = net('adiabatic', [stag(1, 500), ['check', 2, { lossModel: 'K', K: 2 }], stag(3, 400)], [[1, 1, 2, 10, 100], [2, 2, 3, 10, 100]]);
  const vg = M.validate(M.effective(cv, 'base'));
  cv.system.regime = 'incompressible';
  cv.system.fluid = { kind: 'user', name: 'water', rho: q(998.2, 'kg/m³'), mu: q(1, 'mPa·s'), pv: q(2.34, 'kPa(a)') };
  const vl = M.validate(M.effective(cv, 'base'));
  ok('TODO a check valve in a gas network is an item of the checklist; in a liquid it is not', !vg.ok && JSON.stringify([...vg.undef]).includes('compressible mode calculates') && vl.ok, JSON.stringify([...vg.undef]));

  // a compressor at a fixed ratio of 1 is not told it loses pressure
  const r1 = run(net('isothermal', [stag(1, 500), ['pump', 2, { mode: 'ratio', ratio: 1, state: 'on', etaGas: 75, speed: 100, nPumps: 1 }], stag(3, 499)], [[1, 1, 2, 10, 100], [2, 2, 3, 10, 100]]));
  const r09 = run(net('isothermal', [stag(1, 500), ['pump', 2, { mode: 'ratio', ratio: 0.99, state: 'on', etaGas: 75, speed: 100, nPumps: 1 }], stag(3, 480)], [[1, 1, 2, 10, 100], [2, 2, 3, 10, 100]]));
  const below = (r) => r.warnings.some((w) => w.obj === 'j:2' && /below 1/.test(w.text));
  ok('TODO a compressor at a fixed ratio of 1 gives no warning of a ratio below 1; at 0.99 it does', r1.ok && !below(r1) && r09.ok && below(r09), `${r1.pumps[2].ratio} ${r09.pumps[2].ratio}`);

  // a compressor whose flow goes back through it gives the gas no energy and does not heat it
  const comp = (dir) => net('adiabatic', [stag(1, 300), ['pump', 2, { mode: 'ratio', ratio: 1.2, state: 'on', etaGas: 75, speed: 100, nPumps: 1 }], ['flow', 3, { Q: q(0.1, 'kg/s'), dir, gasT: q(300, 'K') }]], [[1, 1, 2, 10, 100], [2, 2, 3, 10, 100]]);
  const fwd = run(comp('out')), back = run(comp('in'));
  const pf = fwd.pumps[2], pb = back.pumps[2];
  ok('TODO a compressor at a ratio of 1.2: forward it heats the gas and takes power; with the withdrawal turned into an injection it gives no energy, the gas leaves as it came, and the reversal is critical',
    pf.Pgas > 0 && pf.T0out > 300.5 && pb.Pgas === 0 && Math.abs(pb.T0out - pb.T0in) < 1e-9 && back.warnings.some((w) => w.obj === 'j:2' && w.level === 'critical'), `${pf.Pgas.toFixed(3)} W ${pf.T0out.toFixed(3)} K | ${pb.Pgas} W ${pb.T0in.toFixed(3)} → ${pb.T0out.toFixed(3)} K`);

  // the choke of the isothermal model names its limit, Mach 1/√k, and not the speed of sound
  const chk = (mode) => run(net(mode, [stag(1, 500), stag(2, 100)], [[1, 1, 2, 10, 100]]));
  const ci = chk('isothermal'), ca = chk('adiabatic');
  const text = (r) => (r.warnings.find((w) => w.obj === 'p:1' && /choked/.test(w.text)) || {}).text || '';
  ok('TODO the isothermal choke names Mach 1/√k = 0.8452 and the pipe says so; the adiabatic one keeps the speed of sound',
    ci.pipes[1].chokeIso === true && /1\/√k = 0\.8452/.test(text(ci)) && !/speed of sound at the outlet/.test(text(ci)) && !ca.pipes[1].chokeIso && /speed of sound/.test(text(ca)), `${text(ci)} | ${text(ca)}`);

  // a PDCV beyond what it passes fully open warns drawn either way (the drop of its open valve in the direction of the flow)
  const pd = (rev, d2) => run(net('adiabatic', [stag(1, 500), ['control', 2, { ctype: 'PDCV', setDP: q(rev ? -1 : 1, 'kPa'), kOpen: 1, alwaysControl: true, special: 'none' }], stag(3, 490)],
    rev ? [[1, 2, 1, 10, 100], [2, 3, 2, 10, d2]] : [[1, 1, 2, 10, 100], [2, 2, 3, 10, d2]]));
  const capW = (r) => r.warnings.filter((w) => w.obj === 'j:2' && /fully open/.test(w.text)).map((w) => w.text).join();
  const g1 = pd(false, 100), g2 = pd(true, 100), g3 = pd(false, 80), g4 = pd(true, 80);
  ok('TODO a gas PDCV beyond what it passes fully open warns drawn either way, with the same text',
    g1.ok && g2.ok && capW(g1) && capW(g1) === capW(g2) && capW(g3) && capW(g3) === capW(g4) && Math.abs(g1.valves[2].m + g2.valves[2].m) < 1e-6 * g1.valves[2].m, `${capW(g1)} | ${capW(g2)} | ${capW(g3)} | ${capW(g4)}`);
}
// Own review of e5b265d (G-55): states that cut a part off are searched as for a liquid
{
  const M = PumpIt.model, q = M.q;
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const net = (mode, js, ps) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: airF() });
    for (const [type, id, props] of js) m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(0, 'm') }, props));
    for (const [id, a, b, L, dmm] of ps) { const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(dmm, 'mm'); p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p); }
    return m;
  };
  const run = (m) => { const e = M.effective(m, 'base'); return { v: M.validate(e), r: PumpIt.solver.run(e) }; };
  const ctl = (id, ctype, set) => ['control', id, Object.assign({ ctype, basis: 'static', alwaysControl: false, kOpen: 2, failAction: 'closed', special: 'none', char: 'none' }, set)];
  const res = (id, kPa) => ['reservoir', id, { surfP: q(kPa, 'kPa(g)') }];
  const rows = ['isothermal', 'adiabatic'].map((mode) => {
    // a flow control valve set to 121 kg/h before a withdrawal of 107 kg/h: fully open, it passes the 107 kg/h
    const f = run(net(mode, [res(1, 287), ctl(2, 'FCV', { setQ: q(121, 'kg/h') }), ['flow', 3, { Q: q(107, 'kg/h'), dir: 'out' }]], [[1, 1, 2, 327, 100], [2, 2, 3, 393, 150]]));
    // a sustaining valve set to 300 kPa(g) fed at 100 kPa(g), toward a dead end without withdrawal: closed
    const s = run(net(mode, [res(1, 100), ctl(2, 'PSV', { setP: q(300, 'kPa(g)') }), ['branch', 3], ['flow', 4, { Q: q(0, 'kg/h'), dir: 'out' }], res(5, 50)],
      [[1, 1, 2, 100, 100], [2, 2, 3, 100, 100], [3, 3, 4, 50, 100], [4, 1, 5, 100, 100]]));
    return { mode, f, s };
  });
  const good = ({ v, r }) => v.ok && r.ok && r.converged;
  ok('own review of e5b265d a gas FCV set above the withdrawal after it is fully open with the 107 kg/h, a PSV below its setting toward a dead end is closed (isothermal, adiabatic)',
    rows.every(({ f, s }) => good(f) && f.r.states[2] === 'open' && near(f.r.valves[2].m * 3600, 107, 1e-7) && good(s) && s.r.states[2] === 'closed' && s.r.valves[2].m === 0),
    rows.map(({ mode, f, s }) => `${mode}: ${f.r.ok ? f.r.states[2] + ' ' + (f.r.valves[2].m * 3600).toFixed(6) : f.r.errors.join()} / ${s.r.ok ? s.r.states[2] : s.r.errors.join()}`).join(' | '));
}
// Own review of e5b265d (G-56): a node nothing flows into holds gas at rest in the column of its neighbour
{
  const M = PumpIt.model, q = M.q;
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const cases = [[280, -1], [280, -10], [320, 1], [320, 10]].map(([Ts, dz]) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: airF() });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(z, 'm') }, props));
    J('reservoir', 1, 20, { liquidElev: q(20, 'm'), surfP: q(500, 'kPa(g)'), gasT: q(Ts, 'K') });
    J('reservoir', 2, 20, { liquidElev: q(20, 'm'), surfP: q(450, 'kPa(g)'), gasT: q(Ts, 'K') });
    J('branch', 3, 20, {});
    J('flow', 4, 20 + dz, { Q: q(0, 'kg/h'), dir: 'out' });
    for (const [id, a, b, L] of [[1, 1, 3, 200], [2, 3, 2, 200], [3, 3, 4, 50]]) { const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(100, 'mm'); p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p); }
    const e = M.effective(m, 'base');
    return { Ts, dz, v: M.validate(e), r: PumpIt.solver.run(e) };
  });
  // the gas of the dead end at rest: cp·T₀ + g·z of the line, and the isentropic column P·(1 − g·Δz/(cp·T₀))^(cp/R)
  const R = 8314.462618 / 28.9647, cp = 1.4 * R / 0.4, g = 9.80665;
  const fit = ({ Ts, dz, v, r }) => {
    // at rest within the rounding of the pressures (a time event reads 10⁻⁹ kg/s as no flow)
    if (!(v.ok && r.ok && r.converged && Math.abs(r.pipes[3].m) <= 1e-9)) return false;
    const j3 = r.junctions[3], j4 = r.junctions[4];
    return rel(j4.T0, j3.T0out - g * dz / cp) < 1e-9 && rel(j4.P0in, j3.P0out * Math.pow(1 - g * dz / (cp * j3.T0out), cp / R)) < 1e-9;
  };
  ok('own review of e5b265d an adiabatic dead end 1 or 10 m below a line fed at 280 K, or above one fed at 320 K, converges at rest in the isentropic column of the line',
    cases.every(fit),
    cases.map(({ Ts, dz, r }) => `${Ts} K ${dz} m: ${r.ok ? (r.converged ? 'T0 ' + r.junctions[4].T0.toFixed(4) + ' P ' + r.junctions[4].P0in.toFixed(1) : 'not converged, m ' + r.pipes[3].m.toExponential(2)) : r.errors.join()}`).join(' | '));
}
// Own review of e5b265d: a line from a vessel to a withdrawal of zero converges at rest in the rounding of its pressures
{
  const M = PumpIt.model, q = M.q;
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const cases = [[0, 5000, 500, 500], [0, 324, 50, 10], [-1, 10, 500, 500]].map(([dz, kPa, dmm, L]) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: airF() });
    m.junctions.push(Object.assign(M.newJunction('reservoir', 1, 0, 0), { elevation: q(10, 'm'), liquidElev: q(5, 'm'), surfP: q(kPa, 'kPa(g)') }));
    m.junctions.push(Object.assign(M.newJunction('flow', 2, 0, 0), { elevation: q(10 + dz, 'm'), Q: q(0, 'kg/h'), dir: 'out' }));
    const p = M.newPipe(1, 1, 2); p.length = q(L, 'm'); p.geometry.d = q(dmm, 'mm'); p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p);
    return { dz, kPa, r: PumpIt.solver.run(M.effective(m, 'base')) };
  });
  ok('own review of e5b265d an isothermal line rising 5 or 4 m from a vessel (5000, 324 or 10 kPa(g)) to a withdrawal of zero converges at rest (9 of 144 such lines did not)',
    cases.every(({ r }) => r.ok && r.converged && Math.abs(r.pipes[1].m) <= 1e-9),
    cases.map(({ dz, kPa, r }) => `${kPa} kPa ${5 + dz} m: ${r.ok ? (r.converged ? '' : 'not ') + 'converged, m ' + r.pipes[1].m.toExponential(2) : r.errors.join()}`).join(' | '));
}
// Own review of 5c9c0b5 (G-57): a small withdrawal at the end of a branch on a slope, off a line that carries flow
{
  const M = PumpIt.model, q = M.q;
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(293.15, 'K') });
  const branch = (mode, dz, Qd) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: airF() });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(z, 'm') }, props));
    J('pressure', 1, 0, { P: q(1000, 'kPa(a)'), ptype: 'stagnation' });
    J('branch', 2, 0, {});
    J('pressure', 3, 0, { P: q(900, 'kPa(a)'), ptype: 'stagnation' });
    J('flow', 4, dz, { Q: q(Qd, 'kg/h') });
    for (const [id, a, b, L, D] of [[1, 1, 2, 500, 0.1], [2, 2, 3, 500, 0.1], [3, 2, 4, Math.max(Math.abs(dz), 10), 0.05]]) {
      const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.friction = { model: 'explicitF', f: 0.02 }; m.pipes.push(p);
    }
    return { mode, dz, Qd, r: PumpIt.solver.run(M.effective(m, 'base')) };
  };
  const show = ({ mode, dz, Qd, r }) => `${mode} ${dz} m ${Qd} kg/h: ${r.ok ? (r.converged ? '' : 'not ') + 'converged, ' + (r.pipes[3].m * 3600).toExponential(4) + ' kg/h' : r.errors.join()}`;
  const takes = ({ Qd, r }) => r.ok && r.converged && rel(r.pipes[3].m * 3600, Qd) < 1e-4;
  // the slope of the drive at the upstream end follows its column (it was taken equal to that of the downstream end),
  // and the column at rest is that of the march (the exact one differs from it by 1.3·10⁻⁸ of the pressure over 1000 m)
  const iso = [[1000, 0.01], [300, 0.1], [-300, 0.01], [-300, 0.1], [-1000, 0.01]].map(([dz, Qd]) => branch('isothermal', dz, Qd));
  ok('own review of 5c9c0b5 an isothermal branch rising 300 or 1000 m, or falling, from a line at 1 MPa to a withdrawal of 0.01 or 0.1 kg/h converges with that flow (none did)',
    iso.every(takes), iso.map(show).join(' | '));
  // the adiabatic nodes start on the columns of the fixed ones: at the temperature of the fluid each end of a pipe on a
  // slope had gas of another column, and the Newton steps stayed in the band without flow between them
  const adi = [[3, 0.1], [-3, 0.1], [10, 1], [300, 0.01], [-1000, 0.01]].map(([dz, Qd]) => branch('adiabatic', dz, Qd));
  ok('own review of 5c9c0b5 an adiabatic branch 3 or 10 m above or below a line, or 300 m above and 1000 m below, takes its withdrawal of 0.01 to 1 kg/h (none converged)',
    adi.every(takes), adi.map(show).join(' | '));
  // the column at rest of a pipe is that of its march, which a vanishing flux reaches
  const Fw = PumpIt.gas.flow;
  let worst = 0;
  for (const mode of ['isothermal', 'adiabatic']) {
    const cx = Fw.context({ k: 1.4, MW: 28.9647, Z: 1, mu: 1.8e-5, T: 293.15 }, mode, 9.80665);
    for (const dz of [1000, 50, -300, -1000]) for (const pk of ['static', 'stagnation']) for (const P of [1.5e5, 2e7]) {
      const A = Math.PI * 0.05 * 0.05 / 4;
      const d = { L: Math.abs(dz) * 2, A: [A, A], D: [0.05, 0.05], K: [0, 0], lam: [null, null], fm: 'explicit', fx: 0.02, eD: 0, dz, reLam: 2300, reTurb: 4000, N: 1, nSeg: 100 };
      const up = { P, pk, T0: 280 };
      worst = Math.max(worst, rel(Fw.ductOut(cx, d, 1, up, 1e-12).P2, Fw.restOf(cx, d, up, dz)));
    }
  }
  ok('own review of 5c9c0b5 the column at rest of a pipe is the one its march reaches at a vanishing flux (isothermal, adiabatic, up and down, static and stagnation inlets)',
    worst < 1e-13, 'worst ' + worst.toExponential(2));
}
// Own review of 5c9c0b5 (G-58): a control valve fully open with its setting far beyond the line, its open loss a K of 0
{
  const M = PumpIt.model, q = M.q;
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const line = (mode, el, P1, P3, D1, D2) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: airF() });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(z, 'm') }, props));
    J('pressure', 1, 0, { P: q(P1, 'kPa(a)'), ptype: 'stagnation' });
    if (el) J('control', 2, 0, Object.assign({ basis: 'static', alwaysControl: false, kOpen: 0, failAction: 'open', special: 'none', char: 'none', CvMax: 100, R: 50 }, el));
    else J('branch', 2, 0, {});
    J('pressure', 3, 2, { P: q(P3, 'kPa(a)'), ptype: 'stagnation' });
    for (const [id, a, b, L, D] of [[1, 1, 2, 40, D1], [2, 2, 3, 60, D2]]) {
      const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'mm'); p.material = { kind: 'user' }; p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p);
    }
    return PumpIt.solver.run(M.effective(m, 'base'));
  };
  // the first pressures took the set pressure the open valve keeps (or its set flow) as the drop across it
  const cases = [];
  for (const mode of ['isothermal', 'adiabatic']) {
    for (const [el, P1, P3, D1, D2] of [
      [{ ctype: 'PRV', setP: q(1000, 'kPa(g)') }, 150, 101.325, 150, 80],
      [{ ctype: 'PRV', setP: q(5000, 'kPa(g)') }, 500, 300, 150, 80],
      [{ ctype: 'PRV', setP: q(5000, 'kPa(g)') }, 500, 300, 150, 100],
      [{ ctype: 'PSV', setP: q(-90, 'kPa(g)') }, 500, 300, 150, 80],
      [{ ctype: 'FCV', setQ: q(1e6, 'm³/h') }, 500, 300, 150, 80],
    ]) {
      const r = line(mode, el, P1, P3, D1, D2), rb = line(mode, null, P1, P3, D1, D2);
      cases.push({ mode, ct: el.ctype, P1, D1, D2, r, rb });
    }
  }
  ok('own review of 5c9c0b5 a PRV, a PSV or an FCV fully open, set far beyond the line (a PRV of 1000 kPa(g) on 150 kPa(a)), passes what the line without it passes (the PRVs stopped with "Singular system")',
    cases.every(({ r, rb }) => r.ok && r.converged && r.states[2] === 'open' && rb.ok && rel(r.pipes[1].m, rb.pipes[1].m) < 1e-7),
    cases.map(({ mode, ct, P1, D1, D2, r, rb }) => `${mode} ${ct} ${P1} kPa(a) ${D1}/${D2} mm: ${r.ok ? r.states[2] + ' ' + r.pipes[1].m.toFixed(6) : r.errors.join()} × ${rb.ok ? rb.pipes[1].m.toFixed(6) : rb.errors.join()}`).join(' | '));
}
// Own review of 5c9c0b5 (G-59): the adiabatic search of the states starts from those of the isothermal solution too
{
  const M = PumpIt.model, q = M.q;
  const m = M.newModel();
  m.system.patm = q(101.325, 'kPa(a)');
  Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
  const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(z, 'm') }, props));
  for (const [id, z, P, T] of [[1, 18, 289, 314], [2, 11, 340, 326], [3, 12, 166, 291]]) J('reservoir', id, z, { liquidElev: q(z + 2, 'm'), surfP: q(P, 'kPa(g)'), gasT: q(T, 'K') });
  for (const [id, z] of [[4, 17], [5, 8], [6, 1], [7, 5]]) J('branch', id, z, {});
  const prv = { ctype: 'PRV', setQ: q(300, 'kg/h'), setDP: q(50, 'kPa'), basis: 'stagnation', alwaysControl: false };
  J('control', 8, 7, Object.assign({}, prv, { setP: q(160, 'kPa(g)'), kOpen: 2 }));
  J('control', 9, 14, Object.assign({}, prv, { setP: q(202, 'kPa(g)'), kOpen: 0 }));
  for (const [id, z, Q] of [[10, 8, 179], [11, 17, 265], [12, 5, 220]]) J('flow', id, z, { Q: q(Q, 'kg/h'), dir: 'out' });
  for (const [id, a, b, L, D] of [[1, 6, 1, 437, 0.2], [2, 6, 8, 403, 0.2], [3, 8, 5, 119, 0.05], [4, 5, 3, 243, 0.15], [5, 1, 4, 426, 0.05], [6, 4, 9, 143, 0.15],
    [7, 9, 2, 191, 0.08], [8, 2, 7, 71, 0.08], [9, 4, 6, 376, 0.05], [10, 5, 10, 265, 0.08], [11, 4, 11, 473, 0.15], [12, 7, 12, 316, 0.08]]) {
    const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.material = { kind: 'user' }; p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p);
  }
  const r = PumpIt.solver.run(M.effective(m, 'base'));
  const iso = PumpIt.solver.run(M.effective(Object.assign(M.clone(m), { system: Object.assign({}, m.system, { gasMode: 'isothermal' }) }), 'base'));
  // the demands of 179, 265 and 220 kg/h are met, and no valve adds pressure
  const met = r.ok && [10, 11, 12].every((id) => rel(r.junctions[id].m * 3600, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 179, 265, 220][id]) < 1e-6);
  ok('own review of 5c9c0b5 two PRVs fed by supplies at 291 to 326 K converge in the adiabatic model, closed as in the isothermal one (it did not converge, both controlling with reverse flows)',
    r.ok && r.converged && met && iso.ok && iso.converged && r.states[8] === 'closed' && r.states[9] === 'closed' && iso.states[8] === 'closed' && iso.states[9] === 'closed' && !r.warnings.some((w) => /adding/.test(w.text)),
    r.ok ? `${r.converged ? '' : 'not '}converged, J8 ${r.states[8]}, J9 ${r.states[9]} (isothermal ${iso.ok ? iso.states[8] + ', ' + iso.states[9] : iso.errors.join()}); ${r.warnings.map((w) => w.text).join(' | ').slice(0, 300)}` : r.errors.join());
}
// Own review of 5c9c0b5 (G-60): several parts cut off at the first states, each by a valve of its own
{
  const M = PumpIt.model, q = M.q;
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const lines = (mode, kinds) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: airF() });
    const J = (type, id, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(0, 'm') }, props));
    const P = (a, b, L, dmm) => { const p = M.newPipe(m.pipes.length + 1, a, b); p.length = q(L, 'm'); p.geometry.d = q(dmm, 'mm'); p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p); };
    J('reservoir', 1, { surfP: q(287, 'kPa(g)') });
    J('reservoir', 2, { surfP: q(50, 'kPa(g)') });
    P(1, 2, 100, 100);
    const valves = [];
    kinds.forEach((kind, i) => {
      // a sustaining valve set at 300 kPa(g) toward a dead end without withdrawal (closed), or a flow control valve set at
      // 121 kg/h before a withdrawal of 107 kg/h (open)
      const v = 10 + 3 * i, d = v + 1, e = v + 2, set = kind === 'PSV' ? { setP: q(300, 'kPa(g)') } : { setQ: q(121, 'kg/h') };
      J('control', v, Object.assign({ ctype: kind, basis: 'static', alwaysControl: false, kOpen: 2, failAction: 'closed', special: 'none', char: 'none' }, set));
      if (kind === 'PSV') { J('branch', d, {}); J('flow', e, { Q: q(0, 'kg/h'), dir: 'out' }); P(1, v, 100, 100); P(v, d, 100, 100); P(d, e, 50, 100); }
      else { J('flow', d, { Q: q(107, 'kg/h'), dir: 'out' }); P(1, v, 327, 100); P(v, d, 393, 150); }
      valves.push([v, kind]);
    });
    return { mode, valves, r: PumpIt.solver.run(M.effective(m, 'base')) };
  };
  const cases = [];
  for (const mode of ['isothermal', 'adiabatic']) for (const kinds of [Array(5).fill('FCV'), Array(5).fill('PSV'), ['FCV', 'PSV', 'FCV', 'PSV', 'FCV', 'PSV']]) cases.push(lines(mode, kinds));
  ok('own review of 5c9c0b5 five flow control valves set above their withdrawals open, five sustaining valves toward dead ends close, and six of both kinds take their states (the calculation stopped from four on)',
    cases.every(({ valves, r }) => r.ok && r.converged && valves.every(([v, kind]) => kind === 'PSV' ? r.states[v] === 'closed' && r.valves[v].m === 0 : r.states[v] === 'open' && rel(r.valves[v].m * 3600, 107) < 1e-7)),
    cases.map(({ mode, valves, r }) => mode + ' ' + (r.ok ? valves.map(([v]) => r.states[v]).join('/') : r.errors.length + ' errors: ' + r.errors[0])).join(' | '));
}
// Own review of 5c9c0b5 (G-61): the parts of a model that no pipe joins, each solved on its own
{
  const M = PumpIt.model, q = M.q;
  // a network of five control valves that solves alone, its first states cutting a part off; beside it, a copy (ids
  // 1000 on), or a second network that no pipe joins to it
  const net = (m, off) => {
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id + off, 0, 0), { elevation: q(z, 'm') }, props));
    J('reservoir', 1, 31, { liquidElev: q(33, 'm'), surfP: q(576, 'kPa(g)') });
    J('reservoir', 2, 5, { liquidElev: q(7, 'm'), surfP: q(638, 'kPa(g)') });
    for (const [id, z] of [[3, 18], [4, 26], [5, 29], [6, 16], [7, 12]]) J('branch', id, z, {});
    const cv = (ctype, setP, setQ, more) => Object.assign({ ctype, setP: q(setP, 'kPa(g)'), setQ: q(setQ, 'kg/h'), setDP: q(50, 'kPa'), alwaysControl: false }, more);
    J('control', 8, 26, cv('PSV', 365, 432, { basis: 'stagnation', failAction: 'closed' }));
    J('control', 9, 20, cv('PRV', 456, 146, { kOpen: 0.5, failAction: 'closed' }));
    J('control', 10, 3, cv('PSV', 344, 425, {}));
    J('control', 11, 3, cv('FCV', 649, 111, { basis: 'stagnation', kOpen: 2, failAction: 'closed' }));
    J('control', 12, 8, cv('PRV', 400, 420, {}));
    for (const [id, z, Q] of [[13, 29, 309], [14, 12, 271], [15, 16, 296]]) J('flow', id, z, { Q: q(Q, 'kg/h') });
    for (const [id, a, b, L, D] of [[1, 5, 8, 271, 0.1], [2, 8, 4, 104, 0.05], [3, 5, 7, 484, 0.2], [4, 3, 9, 207, 0.1], [5, 9, 4, 171, 0.2], [6, 1, 10, 189, 0.1],
      [7, 10, 3, 175, 0.05], [8, 5, 11, 303, 0.15], [9, 11, 2, 435, 0.05], [10, 2, 12, 421, 0.1], [11, 12, 6, 274, 0.1], [12, 5, 13, 166, 0.08], [13, 7, 14, 274, 0.2], [14, 6, 15, 12, 0.08]]) {
      const p = M.newPipe(id + off, a + off, b + off); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.material = { kind: 'user' }; p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p);
    }
    return m;
  };
  const model = () => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    return m;
  };
  const alone = PumpIt.solver.run(M.effective(net(model(), 0), 'base'));
  const both = PumpIt.solver.run(M.effective(net(net(model(), 0), 1000), 'base'));
  const same = (off) => alone.ok && both.ok && Object.keys(alone.states).every((id) => both.states[+id + off] === alone.states[id])
    && Object.keys(alone.pipes).every((id) => Math.abs(both.pipes[+id + off].m - alone.pipes[id].m) <= 1e-9 * Math.max(1e-3, Math.abs(alone.pipes[id].m)));
  ok('own review of 5c9c0b5 a gas network beside a copy of itself solves as it does alone, each copy with its states and flows (it stopped with "Section without a pressure reference")',
    alone.ok && alone.converged && both.ok && both.converged && same(0) && same(1000),
    both.ok ? JSON.stringify(both.states) : both.errors.join(' | ').slice(0, 300));
  // a time step with a part left without supply: the other part solves as it does alone, the parts without supply of
  // both listed, and a warning of the model given once
  const m3 = net(model(), 0);
  m3.junctions.push(Object.assign(M.newJunction('branch', 101, 0, 0), { elevation: q(0, 'm') }), Object.assign(M.newJunction('flow', 102, 0, 0), { elevation: q(0, 'm'), Q: q(20, 'kg/h') }));
  const p3 = M.newPipe(101, 101, 102); p3.length = q(100, 'm'); p3.geometry.d = q(50, 'mm'); m3.pipes.push(p3);
  m3.solution.checkMass = false;
  const r3 = PumpIt.solver.run(M.effective(m3, 'base'), { dropUnsupplied: true });
  const off3 = PumpIt.solver.run(M.effective(Object.assign(net(model(), 0), { solution: m3.solution }), 'base'), { dropUnsupplied: true });
  const once = r3.ok && r3.warnings.filter((w) => w.text === PumpIt.i18n.t('core.solver.massCheckOff')).length === 1;
  ok('own review of 5c9c0b5 a part without supply beside a network: the network as alone, the part listed without supply, a warning of the model once',
    r3.ok && r3.converged && off3.ok && JSON.stringify(Object.keys(off3.states).map((id) => r3.states[id])) === JSON.stringify(Object.values(off3.states))
      && Object.keys(off3.pipes).every((id) => r3.pipes[id].m === off3.pipes[id].m) && (r3.unsupplied || []).some((u) => u.jid === 102) && once,
    r3.ok ? `unsupplied ${JSON.stringify((r3.unsupplied || []).map((u) => u.jid))}, ${r3.warnings.map((w) => w.text).join(' | ').slice(0, 300)}` : r3.errors.join(' | '));
  // two lines that no pipe joins, three pipes of Hazen-Williams between them: one caution lists the three, and the advice
  // of the incompressible mode is given once, for the whole network
  const m4 = model();
  for (const off of [0, 10]) {
    m4.junctions.push(Object.assign(M.newJunction('pressure', 1 + off, 0, 0), { elevation: q(0, 'm'), P: q(200, 'kPa(g)'), ptype: 'stagnation' }),
      Object.assign(M.newJunction('branch', 2 + off, 0, 0), { elevation: q(0, 'm') }), Object.assign(M.newJunction('flow', 3 + off, 0, 0), { elevation: q(0, 'm'), Q: q(50, 'kg/h') }));
    for (const [id, a, b, hw] of [[1, 1, 2, true], [2, 2, 3, off === 0]]) {
      const p = M.newPipe(id + off, a + off, b + off); p.length = q(100, 'm'); p.geometry.d = q(50, 'mm');
      p.friction = hw ? { model: 'hw', C: 130, eps: q(0.046, 'mm') } : { model: 'roughness', eps: q(0.046, 'mm') }; m4.pipes.push(p);
    }
  }
  const r4 = PumpIt.solver.run(M.effective(m4, 'base'));
  const texts = r4.ok ? r4.warnings.map((w) => w.text) : [];
  ok('own review of 5c9c0b5 two gas lines that no pipe joins: one caution lists the pipes of Hazen-Williams of both, one advice of the incompressible mode',
    r4.ok && texts.length === 2 && texts[0] === PumpIt.i18n.t('core.gas.hwAsDarcy', { pipes: 'P1, P2, P11' }) && texts[1] === PumpIt.i18n.t('core.gas.adviceIncompressible'),
    texts.join(' | ') || (r4.errors || []).join(' | '));
}
// Own review of 5c9c0b5 (G-63): the same model with its junctions and pipes listed in another order gives the same solution
{
  const M = PumpIt.model, q = M.q;
  // a supply at 605 kPa(g) behind J7, set at 200 kg/h towards it (it fails closed), and J5 set at 437 kg/h towards a
  // supply at 115 kPa(g) that feeds a withdrawal through a PRV: the first states cut the branch J3 off, and two sets of
  // states are consistent (J7 closed by its failure, or fully open with the flow reversed and J5 controlling)
  const build = (reversed) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    const J = (type, id, z, props) => Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(z, 'm') }, props);
    const cv = (id, z, ctype, setP, setQ, kOpen, basis, failAction) => J('control', id, z, { ctype, setP: q(setP, 'kPa(g)'), setQ: q(setQ, 'kg/h'), setDP: q(50, 'kPa'), kOpen, basis, alwaysControl: false, failAction });
    m.junctions = [J('reservoir', 1, 11, { liquidElev: q(13, 'm'), surfP: q(605, 'kPa(g)') }), J('reservoir', 2, 46, { liquidElev: q(48, 'm'), surfP: q(115, 'kPa(g)') }),
      J('branch', 3, 15, {}), J('branch', 4, 6, {}), cv(5, 0, 'FCV', 334, 437, 2, 'static', 'open'), cv(6, 22, 'PRV', 328, 537, 2, 'stagnation', 'closed'),
      cv(7, 23, 'FCV', 442, 200, 0.5, 'static', 'closed'), J('flow', 8, 6, { Q: q(277, 'kg/h') })];
    for (const [id, a, b, L, D] of [[1, 3, 5, 349, 0.1], [2, 5, 2, 431, 0.15], [3, 2, 6, 318, 0.1], [4, 6, 4, 306, 0.1], [5, 3, 7, 176, 0.05], [6, 7, 1, 475, 0.15], [7, 4, 8, 402, 0.05]]) {
      const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p);
    }
    if (reversed) { m.junctions.reverse(); m.pipes.reverse(); }
    return PumpIt.solver.run(M.effective(m, 'base'));
  };
  const rs = [build(false), build(true)];
  ok('own review of 5c9c0b5 a network with two consistent sets of states gives the same one with its lists in the reverse order (a flow control valve came out closed or fully open with 437 kg/h reversed)',
    rs.every((r) => r.ok && r.converged && r.states[7] === 'closed' && r.states[5] === 'open' && r.valves[7].m === 0 && rel(r.junctions[8].m * 3600, 277) < 1e-9),
    rs.map((r) => (r.ok ? JSON.stringify(r.states) + ' J7 ' + (r.valves[7].m * 3600).toFixed(3) + ' kg/h' : r.errors.join())).join(' | '));
}
// Own review of 5c9c0b5 (G-64): the slopes of a small drive follow the loss law of the flow, laminar too
{
  const M = PumpIt.model, q = M.q;
  // a supply at 516 kPa(g) (static, z 22 m) → 427 m of 100 mm → J2 (z 29 m), which feeds 1042 kg/h and joins, by 45 m of
  // 150 mm dropping 10 m, a reservoir at P kPa(a): near 610 kPa(a) the flow of that pipe is a few grams per second, laminar
  const run = (P, mode) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(z, 'm') }, props));
    J('reservoir', 1, 19, { liquidElev: q(19, 'm'), surfP: q(P, 'kPa(a)') });
    J('branch', 2, 29, {});
    J('pressure', 7, 22, { P: q(516, 'kPa(g)'), ptype: 'static' });
    J('flow', 9, 4, { Q: q(1042, 'kg/h'), dir: 'out' });
    for (const [id, a, b, L, D, eps] of [[1, 1, 2, 45, 0.15, 0.046], [6, 2, 7, 427, 0.1, 0.046], [8, 2, 9, 16, 0.1, 0.26]]) {
      const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.friction = { model: 'roughness', eps: q(eps, 'mm') }; m.pipes.push(p);
    }
    return PumpIt.solver.run(M.effective(m, 'base'));
  };
  const rs = [];
  for (const mode of ['isothermal', 'adiabatic']) for (const P of [609.9, 610, 610.2, 610.3]) rs.push({ P, mode, r: run(P, mode) });
  ok('own review of 5c9c0b5 a laminar pipe of a few grams per second dropping 10 m to a reservoir converges, isothermal and adiabatic (500 iterations without converging before)',
    rs.every(({ r }) => r.ok && r.converged && r.iterations <= 20 && r.pipes[1].regime === 'laminar' && Math.abs(r.pipes[1].m) > 5e-4),
    rs.map(({ P, mode, r }) => `${mode[0]} ${P}: ${r.ok ? (r.converged ? r.iterations + ' it, ' + (r.pipes[1].m * 1e3).toFixed(4) + ' g/s Re ' + r.pipes[1].Re.toFixed(0) : 'not converged') : r.errors[0]}`).join(' | '));
}
// Own review of 5c9c0b5 (G-65): a pipe whose two ends drive a flow (gas hot below, cold above) keeps the direction of
// the Newton method
{
  const M = PumpIt.model, q = M.q;
  // a supply at 516 kPa(g) (static, z 22 m, 300 K) → 427 m of 100 mm → J2 (z 29 m), which feeds a withdrawal and, by 45 m
  // of 150 mm, a reservoir 8 m lower at 603.2 kPa(a) holding gas at T K: what the withdrawal leaves goes into the reservoir
  const run = (W, T) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(z, 'm') }, props));
    J('reservoir', 1, 21, { liquidElev: q(21, 'm'), surfP: q(603.2, 'kPa(a)'), gasT: q(T, 'K') });
    J('branch', 2, 29, {});
    J('pressure', 7, 22, { P: q(516, 'kPa(g)'), ptype: 'static' });
    J('flow', 9, 29, { Q: q(W, 'kg/h'), dir: 'out' });
    for (const [id, a, b, L, D] of [[1, 1, 2, 45, 0.15], [6, 2, 7, 427, 0.1], [8, 2, 9, 16, 0.1]]) {
      const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p);
    }
    return PumpIt.solver.run(M.effective(m, 'base'));
  };
  const rs = [1000, 1200, 1400].map((W) => ({ W, hot: run(W, 325), cold: run(W, 300) }));
  ok('own review of 5c9c0b5 a reservoir of gas at 325 K fed from 8 m above by gas at 300 K converges, with the flow it takes in at 300 K (500 iterations without converging before)',
    rs.every(({ hot, cold }) => hot.ok && hot.converged && cold.ok && cold.converged && hot.pipes[1].m < 0 && Math.abs(hot.pipes[1].m - cold.pipes[1].m) <= 1e-4 * Math.abs(cold.pipes[6].m)),
    rs.map(({ W, hot, cold }) => `${W} kg/h: ${hot.ok && hot.converged ? (hot.pipes[1].m * 3600).toFixed(2) : 'not converged'} / ${cold.ok && cold.converged ? (cold.pipes[1].m * 3600).toFixed(2) : 'not converged'} kg/h`).join(' | '));
}
// Own review of 5c9c0b5 (G-67): a node at rest that gas flowed into at a pass before keeps that gas
{
  const M = PumpIt.model, q = M.q;
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  // a reservoir of gas at 220 K 40 m below one at 300 K, joined by a line of two nodes at rest, at pressures between the
  // column of the warm gas (no flow down below 165.75 kPa(a)) and that of the cold one (no flow up above 166.05)
  const rs = [165800, 165900, 166000].map((P1) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: airF() });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(z, 'm') }, props));
    J('reservoir', 1, 13, { liquidElev: q(13, 'm'), surfP: q(P1, 'Pa(a)'), gasT: q(220, 'K') });
    J('branch', 2, 12, {});
    J('branch', 3, 12, {});
    J('reservoir', 4, 53, { liquidElev: q(53, 'm'), surfP: q(165, 'kPa(a)'), gasT: q(300, 'K') });
    for (const [id, a, b, L] of [[1, 2, 1, 400], [2, 3, 2, 10], [3, 4, 3, 250]]) { const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(100, 'mm'); p.friction = { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p); }
    return { P1, r: PumpIt.solver.run(M.effective(m, 'base')) };
  });
  // at rest, the line holding the column of the cold gas (cp·T₀ + g·z of the reservoir of 220 K)
  const cp = 1.4 * (8314.462618 / 28.9647) / 0.4, g = 9.80665;
  ok('own review of 5c9c0b5 an adiabatic line at rest between cold gas below and warm gas above, at a pressure between their columns, converges at rest in the column of the cold gas (the passes of the temperatures went round two states)',
    rs.every(({ r }) => r.ok && r.converged && [1, 2, 3].every((p) => Math.abs(r.pipes[p].m) <= 1e-9) && [2, 3].every((j) => rel(r.junctions[j].T0, 220 + g / cp) < 1e-9)),
    rs.map(({ P1, r }) => `${P1 / 1000} kPa(a): ${r.ok ? (r.converged ? '' : 'not ') + 'converged, m ' + r.pipes[3].m.toExponential(2) + ' T0 ' + r.junctions[3].T0.toFixed(3) : r.errors.join()}`).join(' | '));
}
// Own review of 5c9c0b5: a reducing valve that holds a dead end at its setting controls without flow
{
  const M = PumpIt.model, q = M.q;
  // a flow at the rounding closed it (the rule of a valve that controls had no margin), and the dead end was left without
  // pressures; 19 of 150 such lines in the isothermal model, 55 in the adiabatic one
  const rs = ['isothermal', 'adiabatic'].map((mode) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: M.newGasFluid() });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(z, 'm') }, props));
    J('pressure', 1, 12, { P: q(694, 'kPa(g)'), basis: 'stagnation', T: q(293.15, 'K') });
    J('pressure', 2, 10, { P: q(55, 'kPa(g)'), basis: 'stagnation', T: q(293.15, 'K') });
    J('branch', 3, 5, {});
    J('control', 4, 16, { ctype: 'PRV', setP: q(212, 'kPa(g)'), basis: 'static', alwaysControl: false, kOpen: 2, failAction: 'open', special: 'none', char: 'none' });
    J('branch', 5, 0, {});
    J('flow', 6, 4, { Q: q(0, 'kg/h'), dir: 'out' });
    [[1, 3, 178, 100], [3, 2, 9, 80], [3, 4, 271, 100], [4, 5, 34, 100], [5, 6, 293, 80]].forEach(([a, b, L, d], i) => m.pipes.push(Object.assign(M.newPipe(i + 1, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction: { model: 'roughness', eps: q(0.046, 'mm') } })));
    return { mode, r: PumpIt.solver.run(M.effective(m, 'base')) };
  });
  ok('own review of 5c9c0b5 a reducing valve toward a dead end controls at its setting without flow, the dead end with its pressures (it closed at a flow at the rounding, the dead end without pressures), both models',
    rs.every(({ r }) => r.ok && r.converged && r.states[4] === 'control' && rel(r.pipes[4].Pin, 212e3 + r.patm) < 1e-9 && Number.isFinite(r.pipes[5].Pout) && !r.warnings.some((w) => w.obj === 'j:4' && w.level === 'critical')),
    rs.map(({ mode, r }) => mode + ': ' + (r.ok ? r.states[4] + ' ' + r.pipes[4].Pin + ' ' + r.pipes[5].Pout : r.errors.join())).join(' | '));
}
// Own review of 5c9c0b5: no states settle, and the first states cut a part off
{
  const M = PumpIt.model, q = M.q;
  // a network whose flow control valve and reducing valve take turns has its result with the warning of states that
  // alternate; a reducing valve beside it whose inlet is a dead end (a withdrawal of zero) left the dead end without a
  // reference in its first state, no trial settled, and the calculation stopped with "Section without a pressure
  // reference" there. The first trial that converged stands, with the warning, as for a liquid
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const rs = [false, true].map((dead) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: airF() });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(z, 'm') }, props));
    const ctl = (ctype, set, basis) => Object.assign({ ctype, basis, alwaysControl: false, kOpen: 2, failAction: 'open', special: 'none', char: 'none' }, set);
    J('reservoir', 1, 14, { liquidElev: q(16, 'm'), surfP: q(470, 'kPa(g)') });
    J('reservoir', 2, 27, { liquidElev: q(29, 'm'), surfP: q(649, 'kPa(g)') });
    J('reservoir', 3, 14, { liquidElev: q(16, 'm'), surfP: q(55, 'kPa(g)') });
    J('branch', 4, 14, {}); J('branch', 5, 28, {}); J('branch', 6, 30, {});
    J('pump', 7, 24, { mode: 'ratio', ratio: 1.14, speed: 100, nPumps: 1, state: 'on', noReverse: false });
    J('control', 8, 29, ctl('FCV', { setQ: q(560, 'kg/h') }, 'stagnation'));
    J('orifice', 9, 30, { orModel: 'sharp', dO: q(24, 'mm') });
    J('control', 10, 24, ctl('PRV', { setP: q(176, 'kPa(g)') }, 'stagnation'));
    J('exitvalve', 11, 5, { Pout: q(118, 'kPa(g)'), lossModel: 'K', K: 1.4 });
    const hw = { model: 'hw', C: 120 }, smooth = { model: 'roughness', eps: q(0.046, 'mm') }, rough = { model: 'roughness', eps: q(0.26, 'mm') };
    const pipes = [[1, 6, 7, 444, 100, hw], [2, 7, 2, 478, 100, smooth], [3, 6, 3, 169, 200, rough], [4, 5, 8, 123, 100, hw], [5, 8, 6, 24, 100, hw],
      [6, 5, 9, 64, 100, smooth], [7, 9, 1, 467, 100, smooth], [8, 5, 10, 155, 100, rough], [9, 10, 4, 325, 100, smooth], [10, 4, 11, 477, 200, hw]];
    if (dead) {
      J('flow', 51, 14, { Q: q(0, 'kg/h'), dir: 'out' });
      J('control', 50, 14, ctl('PRV', { setP: q(50, 'kPa(g)') }, 'static'));
      pipes.push([51, 51, 50, 10, 100, smooth], [52, 50, 4, 10, 100, smooth]);
    }
    pipes.forEach(([id, a, b, L, d, friction]) => m.pipes.push(Object.assign(M.newPipe(id, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction })));
    const r = PumpIt.solver.run(M.effective(m, 'base'));
    return { r, alternating: r.ok && r.warnings.some((w) => w.text === PumpIt.i18n.t('core.solver.cycling')) };
  });
  const [plain, dead] = rs;
  const scale = plain.r.ok ? Math.max(...Object.values(plain.r.pipes).map((p) => Math.abs(p.m))) : NaN;
  ok('own review of 5c9c0b5 a gas network whose valves take turns, beside a reducing valve whose inlet is a dead end: the result with the warning of states that alternate, as without that valve (it stopped with a section without a pressure reference)',
    rs.every(({ r, alternating }) => r.ok && r.converged && alternating) && dead.r.states[50] === 'closed'
      && [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].every((id) => Math.abs(dead.r.pipes[id].m - plain.r.pipes[id].m) <= 1e-9 * scale),
    rs.map(({ r, alternating }) => (r.ok ? JSON.stringify(r.states) + (alternating ? ' alternating' : '') + ' P2 ' + r.pipes[2].m : r.errors[0])).join(' | '));
}
// Own review of 5c9c0b5: a compressor whose gas goes round a loop
{
  const M = PumpIt.model, q = M.q;
  // a sustaining valve after a compressor returns its gas to the suction, cold air supplied beside it and a reservoir
  // taking the rest: the gas heats at each round, to 760 to 970 K. The passes of the temperatures took the flows of the
  // cold gas, whose balance of energy had no positive solution (−25 000 K), and the next solution was singular, or went
  // round between 400 and 15 000 K; the calculation stopped with "Singular system" from a setting of 520 kPa(g) down,
  // and a run in time stopped there (G-70)
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const build = (ratio, setP) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: airF() });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(z, 'm') }, props));
    J('reservoir', 1, 24, { liquidElev: q(26, 'm'), surfP: q(352, 'kPa(g)') });
    J('branch', 2, 21, {}); J('branch', 3, 10, {}); J('branch', 4, 8, {});
    J('pump', 5, 11, { mode: 'ratio', ratio, speed: 100, nPumps: 1, state: 'on', noReverse: false });
    J('generic', 6, 15, { K: 5.8 });
    J('control', 7, 16, { ctype: 'PSV', setP: q(setP, 'kPa(g)'), basis: 'stagnation', alwaysControl: false, kOpen: 2, failAction: 'closed', special: 'none', char: 'none' });
    J('flow', 8, 24, { Q: q(241, 'kg/h'), dir: 'in' });
    const hw = { model: 'hw', C: 120 }, smooth = { model: 'roughness', eps: q(0.046, 'mm') };
    [[1, 3, 5, 433, 100, smooth], [2, 5, 2, 233, 100, hw], [3, 2, 4, 164, 100, smooth], [4, 3, 6, 455, 100, hw], [5, 6, 1, 31, 100, hw],
      [6, 4, 7, 414, 100, smooth], [7, 7, 3, 73, 100, hw], [8, 3, 8, 40, 200, hw]]
      .forEach(([id, a, b, L, d, friction]) => m.pipes.push(Object.assign(M.newPipe(id, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction })));
    return m;
  };
  const rs = [[1.4852, 514], [1.469, 484], [1.442, 434]].map(([ratio, setP]) => ({ setP, r: PumpIt.solver.run(M.effective(build(ratio, setP), 'base')) }));
  // where the supply joins the loop at J3: P7 brings the gas of the loop, P8 (3→8, its flow toward J3) the supply
  const mixed = (r) => {
    const a = r.pipes[7], b = r.pipes[8];
    return rel(r.junctions[3].T0 * (a.m - b.m), a.m * a.T0out - b.m * b.T0in);
  };
  ok('own review of 5c9c0b5 an adiabatic compressor whose gas a sustaining valve returns to its suction, cold air supplied beside it, converges with the gas of the loop at 760 to 970 K, its energy kept where the supply joins (it stopped with "Singular system")',
    rs.every(({ r }) => r.ok && r.converged && r.states[7] === 'control' && r.junctions[3].T0 > 700 && mixed(r) < 1e-6),
    rs.map(({ setP, r }) => setP + ' kPa(g): ' + (r.ok ? (r.converged ? '' : 'not ') + 'converged ' + r.states[7] + ' T0 ' + r.junctions[3].T0.toFixed(1) + ' mixing ' + mixed(r).toExponential(1) : r.errors[0])).join(' | '));
  // in time: the setting from 634 to 434 kPa(g) and the ratio from 1.55 to 1.442 in 40 s
  const m = build(1.55, 634);
  const table = (what, v0, v1, vUnit) => ({ use: true, what, basis: 'absolute', start: 'time', when: [], tables: [{ t: [0, 40], v: [v0, v1], tUnit: 's', vUnit }], repeat: false, interp: 'linear' });
  m.junctions.find((j) => j.id === 5).time = table('ratio', 1.55, 1.442, '');
  m.junctions.find((j) => j.id === 7).time = table('set', 634, 434, 'kPa(g)');
  m.solution.time = Object.assign(M.newTimeControl(), { on: true, start: q(0, 's'), stop: q(40, 's'), step: q(10, 's') });
  const tr = PumpIt.time.run(M.effective(m, 'base'));
  ok('own review of 5c9c0b5 … and in a run in time whose setting falls from 634 to 434 kPa(g) it runs to the end (it stopped at 30 s)',
    tr.ok && !tr.stopped, tr.ok ? 'stopped at ' + (tr.stopped && tr.stopped.t) + ' ' + (tr.stopped && tr.stopped.errors[0]) : tr.errors && tr.errors[0]);
}
// Own review of 5c9c0b5: a move of the temperatures past the solutions of the network
{
  const M = PumpIt.model, q = M.q;
  // an orifice returns the gas of a compressor to its suction, a withdrawal of 713 kg/h through 16 m of 50 mm takes the
  // rest: the loop settles with the gas at 817 K after the compressor, and the passes of the temperatures, from 600 K,
  // moved it to 842 K, where the network had no solution, and stopped with "Singular system". The move is halved (G-70)
  const airF = () => Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') });
  const m = M.newModel();
  Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: airF() });
  const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(z, 'm') }, props));
  J('pressure', 1, 13, { P: q(68, 'kPa(g)'), basis: 'static', T: q(306, 'K') });
  J('branch', 2, 24, {});
  J('pump', 3, 11, { mode: 'ratio', ratio: 2.004, etaGas: 64, speed: 100, nPumps: 1, state: 'on', noReverse: false });
  J('branch', 4, 8, {});
  J('orifice', 5, 2, { orModel: 'sharp', dO: q(60, 'mm') });
  J('flow', 6, 21, { Q: q(713, 'kg/h'), dir: 'out' });
  const hw = { model: 'hw', C: 120 }, smooth = { model: 'roughness', eps: q(0.046, 'mm') };
  [[1, 1, 2, 336, 80, smooth], [2, 2, 3, 98, 100, hw], [3, 3, 4, 158, 200, smooth], [4, 4, 5, 170, 150, hw], [5, 5, 2, 381, 200, hw], [6, 4, 6, 16, 50, smooth]]
    .forEach(([id, a, b, L, d, friction]) => m.pipes.push(Object.assign(M.newPipe(id, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction })));
  const r = PumpIt.solver.run(M.effective(m, 'base'));
  // the gas of the orifice and of the supply mixed at J2, and the compressor heating it by its ratio at 64 % polytropic
  const mix = r.ok ? rel(r.junctions[2].T0 * (r.pipes[1].m + r.pipes[5].m), r.pipes[1].m * r.pipes[1].T0out + r.pipes[5].m * r.pipes[5].T0out) : NaN;
  const heat = r.ok ? rel(r.junctions[3].T0out / r.junctions[3].T0in, Math.pow(r.junctions[3].P0out / r.junctions[3].P0in, 0.4 / (1.4 * 0.64))) : NaN;
  ok('own review of 5c9c0b5 an adiabatic compressor whose gas an orifice returns to its suction, a withdrawal of 713 kg/h beside it, settles with the gas at 817 K after it, its energy kept (the move of the temperatures to 842 K stopped it with "Singular system")',
    r.ok && r.converged && r.junctions[3].T0out > 810 && r.junctions[3].T0out < 825 && mix < 1e-6 && heat < 1e-9,
    r.ok ? (r.converged ? '' : 'not ') + 'converged, T0 ' + r.junctions[3].T0in.toFixed(2) + ' → ' + r.junctions[3].T0out.toFixed(2) + ' mixing ' + mix.toExponential(1) + ' heating ' + heat.toExponential(1) : r.errors[0]);
}
// Own review of 5c9c0b5: an isothermal nozzle whose holes are nearly as large as the pipe that feeds it
{
  const M = PumpIt.model, q = M.q;
  // the nozzle took the stagnation pressure of the end of the pipe at the temperature of rest: it passed √fac(M) more
  // than the pipe brought with no drop at all, so past a drop of 0.06 % its flow had no root and jumped to the sonic end
  // of the pipe. Holes of 95 % to 99.9 % of the area of the pipe did not converge in a band of outside pressures (G-71)
  const build = (dHole, L, Pext) => {
    const m = M.newModel();
    Object.assign(m.system, { regime: 'compressible', gasMode: 'isothermal', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    m.junctions.push(Object.assign(M.newJunction('pressure', 1, 0, 0), { elevation: q(0, 'm'), P: q(873, 'kPa(a)'), basis: 'stagnation', T: q(300, 'K') }));
    m.junctions.push(Object.assign(M.newJunction('spray', 2, 100, 0), { elevation: q(0, 'm'), sprayModel: 'CdA', Cd: 1, dHole: q(dHole, 'mm'), nHoles: 1, Pext: q(Pext, 'kPa(a)') }));
    m.pipes.push(Object.assign(M.newPipe(1, 1, 2), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(100, 'mm') }, friction: { model: 'hw', C: 120 } }));
    return M.effective(m, 'base');
  };
  const rows = [];
  let good = true;
  for (const [dHole, L, list] of [[99.5, 10, [786, 611, 436.5, 306]], [97.5, 500, [157, 105, 70]], [99.95, 500, [611, 436.5, 306, 218, 157]]]) {
    let prev = -Infinity;
    for (const Pext of list) {
      const r = PumpIt.solver.run(build(dHole, L, Pext));
      const fine = r.ok && r.converged && r.pipes[1].m > prev && r.pipes[1].Mout < 0.99 / Math.sqrt(1.4) + 1e-9;
      good = good && fine;
      rows.push(dHole + ' mm, ' + L + ' m, ' + Pext + ' kPa(a): ' + (r.ok ? (r.converged ? '' : 'not converged ') + r.pipes[1].m.toFixed(4) + ' kg/s M ' + r.pipes[1].Mout.toFixed(3) : r.errors[0]));
      if (r.ok) prev = r.pipes[1].m;
    }
  }
  ok('own review of 5c9c0b5 an isothermal nozzle with holes of 95 to 99.9 % of the area of its pipe converges at every outside pressure, its flow rising as that pressure falls (500 iterations without converging before)', good, rows.join(' | '));
  // the end of the pipe at its own stagnation state: a hole of Cd 1 as large as 99.5 % of the pipe, with no drop beyond
  // the one of the contraction, takes the flow of the isentropic area ratio, the pipe end at its static pressure
  const r = PumpIt.solver.run(build(99.5, 10, 611));
  const k = 1.4, ZRT = 8314.462618 / 28.9647 * 300;
  let iso = NaN;
  if (r.ok) {
    // the throat at the outside pressure, from the stagnation state of the end of the pipe (P0in, T·fac(M))
    const P = r.pipes[1].Pout, Mo = r.pipes[1].Mout, fac = 1 + (k - 1) / 2 * Mo * Mo, P0 = P * Math.pow(fac, k / (k - 1)), T0 = 300 * fac;
    const rr = 611e3 / P0, A = Math.PI / 4 * 0.0995 * 0.0995;
    const mt = A * P0 * Math.sqrt(2 * k / ((k - 1) * ZRT / 300 * T0) * (Math.pow(rr, 2 / k) - Math.pow(rr, (k + 1) / k)));
    iso = rel(mt, r.pipes[1].m);
  }
  ok('own review of 5c9c0b5 … the nozzle passes what an isentropic throat passes from the stagnation state of the end of the pipe, its temperature T·(1 + (k−1)/2·M²)',
    iso < 1e-6, r.ok ? r.pipes[1].m.toFixed(5) + ' kg/s, M ' + r.pipes[1].Mout.toFixed(4) + ', difference ' + iso.toExponential(1) : r.errors[0]);
}
// Own review of 5c9c0b5: temperatures whose moves grow on their way to the solution
{
  const M = PumpIt.model, q = M.q;
  // a compressor on its curve whose gas a flow control valve returns to its suction, a reservoir on each side: the valve
  // controls at 1376 kg/h, gas from the reservoir J6 coming in at J4 and the gas at about 600 K after the compressor. The
  // relaxation of G-70 stayed at its least where the moves grew along their direction, the temperatures crept 0.75 K a
  // pass from 470 K and the 50 passes ended short of 630 K: the valve was taken as unable to control and came out fully
  // open, passing 0.4545 kg/s, with the warning of states that alternate (G-72)
  const m = M.newModel();
  Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
  const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(z, 'm') }, props));
  J('reservoir', 1, 9, { liquidElev: q(23, 'm'), surfP: q(406, 'kPa(g)'), gasT: q(304, 'K') });
  J('branch', 2, 4, {});
  J('pump', 3, 18, { mode: 'curve', curve: { x: [0, 744.5, 1489], y: [3202, 2722, 1281], xUnit: 'm³/h', yUnit: 'm', fit: '2' }, etaGas: 88, speed: 100, nPumps: 1, state: 'on' });
  J('branch', 4, 13, {});
  J('control', 5, 11, { ctype: 'FCV', setQ: q(1376, 'kg/h'), basis: 'stagnation', alwaysControl: false, kOpen: 2, failAction: 'open', special: 'none' });
  J('reservoir', 6, 27, { liquidElev: q(6, 'm'), surfP: q(458, 'kPa(g)') });
  const hw = { model: 'hw', C: 120 }, smooth = { model: 'roughness', eps: q(0.046, 'mm') };
  [[1, 1, 2, 91, 50, hw], [2, 2, 3, 99, 150, smooth], [3, 3, 4, 277, 80, smooth], [4, 4, 5, 8, 50, hw], [5, 5, 2, 263, 150, hw], [6, 4, 6, 63, 50, hw]]
    .forEach(([id, a, b, L, d, friction]) => m.pipes.push(Object.assign(M.newPipe(id, a, b), { length: q(L, 'm'), geometry: { kind: 'circular', d: q(d, 'mm') }, friction })));
  const r = PumpIt.solver.run(M.effective(m, 'base'));
  // the gas of the valve alone comes into J2 (J1 takes gas), and the compressor heats it by its ratio at 88 % polytropic
  const mix = r.ok ? rel(r.junctions[2].T0, r.pipes[5].T0out) : NaN;
  const heat = r.ok ? rel(r.junctions[3].T0out / r.junctions[3].T0in, Math.pow(r.junctions[3].P0out / r.junctions[3].P0in, 0.4 / (1.4 * 0.88))) : NaN;
  const alt = r.ok && r.warnings.some((w) => /alternat/i.test(w.text));
  ok('own review of 5c9c0b5 a compressor whose gas a flow control valve returns to its suction: the valve controls at its setting, the gas about 600 K after the compressor, its energy kept (the valve came out fully open above its setting, with states that alternate)',
    r.ok && r.converged && r.states[5] === 'control' && rel(r.pipes[4].m, 1376 / 3600) < 1e-6 && r.pipes[4].P0out >= r.pipes[5].P0in && !alt
      && r.junctions[4].T0 > 580 && r.junctions[4].T0 < 610 && r.pipes[1].m < 0 && mix < 1e-6 && heat < 1e-6,
    r.ok ? (r.converged ? '' : 'not ') + 'converged ' + r.states[5] + ', ' + (r.pipes[4].m * 3600).toFixed(2) + ' kg/h, T0 J4 ' + r.junctions[4].T0.toFixed(2) + ' K, P1 ' + r.pipes[1].m.toFixed(4) + ' kg/s, mixing ' + mix.toExponential(1) + ' heating ' + heat.toExponential(1) + (alt ? ', alternating' : '') : r.errors[0]);
}
// Own reviews of e5b265d and 5c9c0b5 (TODO): a compressor whose flow is pushed back, a reducing valve closed beside a
// dead end, a withdrawal past what its choked line passes, a loop that a compressor heats, the viscosity of the gas at
// its temperature, the losses of a pipe whose flow goes against its drawing
{
  const M = PumpIt.model, q = M.q, S = PumpIt.solver;
  const gasModel = (mode, T = 300) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign(M.newGasFluid(), { gas: 'air', Z: 1, T: q(T, 'K') }) });
    const J = (type, id, props) => { const j = Object.assign(M.newJunction(type, id, 100 * id, 0), { elevation: q(0, 'm') }, props); m.junctions.push(j); return j; };
    const P = (id, a, b, L, d, friction) => { const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(d, 'm'); p.friction = friction || { model: 'roughness', eps: q(0.046, 'mm') }; m.pipes.push(p); return p; };
    return { m, J, P };
  };
  const both = ['isothermal', 'adiabatic'];
  // a compressor on its curve (12000, 10200 and 4800 m at 0, 1000 and 2000 m³/h) between 50 m of 200 mm and 80 m of
  // 150 mm: forward from 200 to 300 kPa(a); with the sink at 600 kPa(a) above what it lifts from 152 kPa(a), the flow
  // goes back through it at the head of its curve at no flow, the ratio that of 12000 m at the temperature of its port
  // (G-73). The parabola carried below zero flow gave a ratio of 10⁻¹¹, the discharge near vacuum, and the adiabatic model
  // stopped as a singular system
  const compressor = (mode, sup, sink) => {
    const { m, J, P } = gasModel(mode);
    J('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(sup, 'kPa(a)') });
    J('pump', 2, { state: 'on', mode: 'curve', speed: 100, nPumps: 1, curve: { x: [0, 1000, 2000], y: [12000, 10200, 4800], xUnit: 'm³/h', yUnit: 'm', fit: '2' } });
    J('reservoir', 3, { liquidElev: q(0, 'm'), surfP: q(sink, 'kPa(a)') });
    P(1, 1, 2, 50, 0.2); P(2, 2, 3, 80, 0.15);
    return S.run(M.effective(m, 'base'));
  };
  const fw = both.map((mode) => compressor(mode, 200, 300)), bk = both.map((mode) => compressor(mode, 152, 600));
  const ratio0 = Math.pow(1 + 9.80665 * 12000 / (1.4 / 0.4 * 8314.462618 / 28.9647 * 300), 3.5); // at 300 K, 3.1698
  ok('own review of e5b265d a compressor pushed back by a sink above what its curve lifts: back at the ratio of its head at no flow, both models (a ratio of 10⁻¹¹, and the adiabatic model singular)',
    fw.every((r) => r.ok && r.converged && r.pipes[1].m > 1.3 && r.pipes[1].m < 1.4) && rel(fw[0].pipes[1].m, fw[1].pipes[1].m) < 0.01
      && bk.every((r) => r.ok && r.converged && r.pipes[1].m < -4 && r.pumps[2].ratio > 3.1 && r.pumps[2].ratio <= ratio0 * (1 + 1e-9) && r.warnings.some((w) => /Reverse flow in pump J2/.test(w.text))),
    fw.concat(bk).map((r) => (r.ok ? (r.converged ? '' : 'not ') + 'converged ' + r.pipes[1].m.toFixed(4) + ' kg/s, ratio ' + r.pumps[2].ratio.toPrecision(5) : r.errors[0])).join(' | '));
  // a reducing valve set at 300 kPa(g) whose outlet is a dead end, started closed (as a step of a time simulation would
  // carry it): tried open, it controls and the dead end holds the set pressure; it stayed closed, the dead end isolated
  const dead = (mode, states) => {
    const { m, J, P } = gasModel(mode);
    J('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(600, 'kPa(a)') });
    J('control', 2, { ctype: 'PRV', setP: q(300, 'kPa(g)'), alwaysControl: false });
    J('branch', 3, {});
    P(1, 1, 2, 20, 0.05); P(2, 2, 3, 20, 0.05);
    return S.run(M.effective(m, 'base'), states ? { states } : {});
  };
  const de = both.flatMap((mode) => [undefined, { 2: 'closed' }, { 2: 'open' }].map((st) => dead(mode, st)));
  const Pend = (r) => r.junctions[3].Pin;
  ok('own review of 5c9c0b5 a gas reducing valve closed beside a dead end that it cuts off is tried open: it controls, the dead end at its set pressure, from any first state (it stayed closed, the dead end isolated)',
    de.every((r) => r.ok && r.converged && r.states[2] === 'control' && !r.junctions[3].isolated && rel(Pend(r), 401325) < 1e-6),
    de.map((r) => (r.ok ? r.states[2] + ' ' + Pend(r) : r.errors[0])).join(' | '));
  // a withdrawal beyond 426 m of 80 mm from 62.5 kPa(a): 340 kg/h solves; 355 kg/h is more than the line passes at the
  // speed of sound, and the message names the pipe and the withdrawal (it read "Singular system: check that every
  // section has a path to a pressure reference")
  const draw = (mode, W) => {
    const { m, J, P } = gasModel(mode);
    J('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(62.5, 'kPa(a)') });
    J('flow', 2, { Q: q(W, 'kg/h'), dir: 'out' });
    P(1, 1, 2, 426, 0.08);
    return S.run(M.effective(m, 'base'));
  };
  const dr = both.map((mode) => [draw(mode, 340), draw(mode, 355)]);
  ok('own review of 5c9c0b5 a gas withdrawal past what its choked line passes has a message naming the pipe and the withdrawal, both models',
    dr.every(([a, b]) => a.ok && a.converged && rel(a.pipes[1].m * 3600, 340) < 1e-6 && !b.ok && /^No steady state: the flow through P1 at the speed of sound, at most [0-9.]+ kg\/s, is less than the 0\.09861[0-9]* kg\/s drawn beyond at J2/.test(b.errors[0])),
    dr.map(([a, b]) => (a.ok ? (a.pipes[1].m * 3600).toFixed(3) : a.errors[0]) + ' · ' + (b.ok ? 'solved' : b.errors[0])).join(' | '));
  // a compressor at a fixed ratio of 2.04 from 200 kPa(a), its discharge to 300 kPa(a) through 20 m of 25 mm and back to
  // its suction through 20 m of 30 or 50 mm: through 30 mm the gas settles at about 1100 K, with the warning of a gas
  // beyond the temperatures its data hold; through 50 mm it heats at every round without bound, and the message says
  // so, naming the compressor (it read "did not converge in 500 iterations"). The viscosity of the hot gas held at
  // that of 500 °C: as it grew with the temperature, the loop of 50 mm settled at rest at 5·10¹² K as a steady state
  const loop = (d) => {
    const { m, J, P } = gasModel('adiabatic');
    J('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(200, 'kPa(a)') });
    J('branch', 2, {});
    J('pump', 3, { state: 'on', mode: 'ratio', ratio: 2.04, nPumps: 1, etaGas: 75 });
    J('branch', 4, {});
    J('reservoir', 5, { liquidElev: q(0, 'm'), surfP: q(300, 'kPa(a)') });
    P(1, 1, 2, 10, 0.1); P(2, 2, 3, 2, 0.1); P(3, 3, 4, 2, 0.1); P(4, 4, 5, 20, 0.025); P(5, 4, 2, 20, d / 1000);
    return S.run(M.effective(m, 'base'));
  };
  const l30 = loop(30), l50 = loop(50);
  ok('own review of 5c9c0b5 a loop that a compressor heats: settled hot with the warning of the data range, or without bound with a message naming the compressor',
    l30.ok && l30.converged && l30.warnings.some((w) => /outside the temperatures its data hold \(-100 to 500 °C\)/.test(w.text)) && l30.junctions[4].T0 > 1000
      && l50.ok && !l50.converged && l50.warnings.some((w) => /^No steady state: the passes of the temperatures heat the gas without bound, .* A loop through the compressors J3 /.test(w.text)),
    (l30.ok ? (l30.converged ? '' : 'not ') + 'converged, ' + l30.junctions[4].T0.toFixed(1) + ' K' : l30.errors[0]) + ' · ' + (l50.ok ? l50.warnings.map((w) => w.text.slice(0, 70)).join(' / ') : l50.errors[0]));
  // the viscosity of the gas in a pipe at its temperature (Sutherland's law of the library gas, G-74): gas at 400 K
  // through 50 m of 5 mm, laminar, from 110 to 100 kPa(a), flows as μ(400 K) gives, whatever the temperature of the model
  // (with the one of a model at 300 K, 24 % more)
  const warm = (T) => {
    const { m, J, P } = gasModel('adiabatic', T);
    J('pressure', 1, { P: q(110, 'kPa(a)'), ptype: 'stagnation', gasT: q(400, 'K') });
    J('pressure', 2, { P: q(100, 'kPa(a)'), ptype: 'stagnation', gasT: q(400, 'K') });
    P(1, 1, 2, 50, 0.005, { model: 'roughness', eps: q(0, 'mm') });
    return S.run(M.effective(m, 'base'));
  };
  const w300 = warm(300), w400 = warm(400);
  const mu400 = 1.716e-5 * Math.pow(400 / 273.15, 1.5) * (273.15 + 110.4) / (400 + 110.4);
  const mLam = Math.PI * Math.pow(0.005, 4) * (110e3 * 110e3 - 100e3 * 100e3) / (256 * mu400 * 50 * (8314.462618 / 28.9647) * 400);
  ok('own review of 5c9c0b5 adiabatic: the viscosity of a laminar pipe is that of its gas, 400 K, in a model at 300 K as at 400 K (the flow of the model at 300 K was 24 % more)',
    w300.ok && w400.ok && w300.converged && w400.converged && rel(w300.pipes[1].m, w400.pipes[1].m) < 1e-6 && rel(w400.pipes[1].m, mLam) < 0.01,
    (w300.ok ? w300.pipes[1].m.toExponential(5) : w300.errors[0]) + ' and ' + (w400.ok ? w400.pipes[1].m.toExponential(5) : w400.errors[0]) + ' kg/s against ' + mLam.toExponential(5));
  // a pipe drawn against its flow, 30 m down to the flow, its losses signed in the direction of its drawing as those of a
  // liquid: the parts add up to the drop of its stagnation pressure (−4750 Pa shown against 1703 Pa of elevation and
  // 6453 Pa of friction)
  const against = (mode) => {
    const { m, J, P } = gasModel(mode);
    J('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(500, 'kPa(a)'), pipeK: { 1: { kIn: 0.5, kOut: 0.5 } } });
    J('reservoir', 2, { elevation: q(30, 'm'), liquidElev: q(30, 'm'), surfP: q(400, 'kPa(a)'), pipeK: { 1: { kIn: 1, kOut: 1 } } });
    P(1, 2, 1, 300, 0.05);
    return S.run(M.effective(m, 'base'));
  };
  const ag = both.map(against);
  const parts = (r) => { const p = r.pipes[1]; return { sum: p.dPgrav + p.dPfric + p.dPfit, dP0: p.dP0, p }; };
  ok('own review of 5c9c0b5 a gas pipe whose flow goes against its drawing: the losses signed in the direction of the drawing, which add up to the drop of its stagnation pressure (both models)',
    ag.every((r) => r.ok && r.converged && r.pipes[1].m < 0 && r.pipes[1].dPfric < 0 && Math.abs(parts(r).sum - parts(r).dP0) < 1e-6 * Math.abs(parts(r).dP0)),
    ag.map((r) => (r.ok ? 'dP0 ' + parts(r).dP0.toFixed(1) + ' = ' + [parts(r).p.dPgrav, parts(r).p.dPfric, parts(r).p.dPfit].map((x) => x.toFixed(1)).join(' + ') : r.errors[0])).join(' | '));
  // a section at rest past a compressor at no flow, cut off by a reducing valve closed against a sink above the
  // discharge: its gas takes the column at rest of the supply, 300 K less g·Δz/c_p, for three gases of one Z·R and c_p
  // (Z 1, 0.8 and 0.9, their molar masses in proportion). It took the temperature of the outlet of the compressor,
  // 350 K, or that column, as the rounding of the zero flow through the compressor was zero or not
  const rest = (Z, ratio, sink, dz) => {
    const { m, J, P } = gasModel('adiabatic');
    m.system.fluidGas = Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Gas', MW: Z * 28.9647, k: 1.4, Z, mu: q(0.018, 'cP'), T: q(300, 'K') });
    J('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(200, 'kPa(a)') });
    J('pump', 2, { state: 'on', mode: 'ratio', ratio, nPumps: 1, etaGas: 75 });
    J('branch', 3, { elevation: q(dz, 'm') });
    J('control', 4, { elevation: q(dz, 'm'), ctype: 'PRV', setP: q(100, 'kPa(g)'), alwaysControl: false });
    J('reservoir', 5, { elevation: q(dz, 'm'), liquidElev: q(dz, 'm'), surfP: q(sink, 'kPa(a)') });
    const f = { model: 'explicitF', f: 0.02 };
    P(1, 1, 2, 10, 0.1, f); P(2, 2, 3, 50, 0.1, f); P(3, 3, 4, 10, 0.1, f); P(4, 4, 5, 10, 0.1, f);
    return S.run(M.effective(m, 'base'));
  };
  const cp = 1.4 / 0.4 * 8314.462618 / 28.9647;
  const rs = [[1.5, 350, 0], [1.5, 350, 20], [1.2, 400, 5]].flatMap(([ratio, sink, dz]) => [1, 0.8, 0.9].map((Z) => ({ dz, r: rest(Z, ratio, sink, dz) })));
  ok('own review of 5c9c0b5 adiabatic gas at rest past a compressor at no flow takes the column of its supply, whatever the rounding of that zero flow (350 K or 300 K for one network)',
    rs.every(({ dz, r }) => r.ok && r.converged && r.states[4] === 'closed' && r.pipes[2].m === 0 && Math.abs(r.junctions[3].T0 - (300 - 9.80665 * dz / cp)) < 1e-6),
    rs.map(({ r }) => (r.ok ? r.junctions[3].T0.toFixed(4) : r.errors[0])).join(' '));
}
// Own review of 6d47b58: the probes of the search of states have a budget of their own
{
  const M = PumpIt.model, q = M.q;
  // a supply of 298 kg/h whose section leaves only by a reducing valve (it fails closed) and a sustaining valve, and a
  // withdrawal of 146 kg/h fed through another sustaining valve: the first states cut both sections off. The probe of the
  // trial that opens the reducing valve converged, its first pass at the limit of the iterations, and spent the budget of
  // the search, which stopped with "Section without a pressure reference" before the trial of the second sustaining valve
  // fully open that solves. maxIter 30: a second where 500 took half a minute
  const run = (mode) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    m.solution.maxIter = 30;
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    const J = (type, id, z, props) => m.junctions.push(Object.assign(M.newJunction(type, id, 0, 0), { elevation: q(z, 'm') }, props));
    const cv = (id, z, ctype, setP, setQ, setDP, props) => J('control', id, z, Object.assign({ ctype, setP: q(setP, 'kPa(g)'), setQ: q(setQ, 'kg/h'), setDP: q(setDP, 'kPa'), alwaysControl: false }, props));
    J('reservoir', 1, 21, { liquidElev: q(23, 'm'), surfP: q(246, 'kPa(g)') });
    J('reservoir', 2, 21, { liquidElev: q(23, 'm'), surfP: q(241, 'kPa(g)') });
    J('branch', 3, 14, {}); J('branch', 4, 11, {}); J('branch', 5, 30, {}); J('branch', 6, 14, {});
    cv(7, 8, 'PRV', 371, 490, 44, { kOpen: 0.5, failAction: 'closed' });
    J('valve', 8, 7, { lossModel: 'Kv', K: 1.84, Cv: 195, Kv: 123, CvMax: 106, open: 45 });
    cv(9, 29, 'PRV', 482, 350, 20, { basis: 'stagnation', failAction: 'closed' });
    cv(10, 12, 'PSV', 326, 649, 41, { basis: 'stagnation', kOpen: 2 });
    cv(11, 25, 'PSV', 202, 632, 67, { basis: 'stagnation', kOpen: 2 });
    cv(12, 4, 'PDCV', 326, 299, 40, { basis: 'stagnation', failAction: 'closed' });
    J('spray', 13, 27, { sprayModel: 'K', dHole: q(13, 'mm'), nHoles: 4, Kf: q(156, 'L/min/bar½'), Pext: q(0, 'kPa(g)') });
    J('flow', 14, 20, { Q: q(298, 'kg/h'), dir: 'in' });
    J('flow', 15, 16, { Q: q(146, 'kg/h') });
    const r = { model: 'roughness', eps: q(0.046, 'mm') }, rr = { model: 'roughness', eps: q(0.26, 'mm') }, hw = { model: 'hw', C: 120 };
    for (const [id, a, b, L, D, f] of [[1, 2, 7, 124, 0.1, r], [2, 7, 1, 127, 0.1, hw], [3, 5, 8, 148, 0.1, rr], [4, 8, 2, 179, 0.1, hw],
      [5, 4, 9, 360, 0.1, r], [6, 9, 1, 177, 0.1, rr], [7, 1, 10, 449, 0.1, r], [8, 10, 3, 47, 0.1, rr], [9, 2, 11, 476, 0.1, rr],
      [10, 11, 6, 146, 0.1, hw], [11, 2, 1, 84, 0.08, r], [12, 4, 12, 289, 0.1, r], [13, 12, 3, 10, 0.1, r], [14, 5, 13, 467, 0.15, rr],
      [15, 3, 14, 18, 0.08, rr], [16, 6, 15, 297, 0.08, hw]]) {
      const p = M.newPipe(id, a, b); p.length = q(L, 'm'); p.geometry.d = q(D, 'm'); p.friction = JSON.parse(JSON.stringify(f)); m.pipes.push(p);
    }
    return PumpIt.solver.run(M.effective(m, 'base'));
  };
  const rs = ['isothermal', 'adiabatic'].map(run);
  ok('own review of 6d47b58 a search of states whose probe spends the iterations of the search still tries its states: the reducing valve open, the second sustaining valve fully open (both models; "Section without a pressure reference" before)',
    rs.every((r) => r.ok && r.converged && r.states[9] === 'open' && r.states[11] === 'open' && rel(r.junctions[14].m * 3600, 298) < 1e-9 && rel(r.junctions[15].m * 3600, 146) < 1e-9),
    rs.map((r) => (r.ok ? JSON.stringify(r.states) : r.errors[0].slice(0, 80))).join(' | '));
}
// Own review of 6d47b58: a discharge at rest past a closed valve does not warn of an inflow
{
  const M = PumpIt.model, q = M.q;
  // a supply at 300 kPa(g) → 100 m → a PRV set at 100 kPa(g) (it fails closed) → 100 m rising z → a nozzle or an exit
  // valve to Pe: the PRV closes, and the discharge is at rest, its flow the rounding of the Newton method (−4·10⁻¹³ kg/s
  // for the nozzle, −1.7·10⁻²¹ kg/s for the exit valve), which warned of gas coming in. Without the PRV the gas comes in
  const run = (mode, type, Pe, z, prv) => {
    const m = M.newModel();
    m.system.patm = q(101.325, 'kPa(a)');
    Object.assign(m.system, { regime: 'compressible', gasMode: mode, fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
    const J = (t, id, zz, props) => m.junctions.push(Object.assign(M.newJunction(t, id, 0, 0), { elevation: q(zz, 'm') }, props));
    J('reservoir', 1, 0, { liquidElev: q(0, 'm'), surfP: q(300, 'kPa(g)') });
    J(prv ? 'control' : 'branch', 2, 0, prv ? { ctype: 'PRV', setP: q(100, 'kPa(g)'), alwaysControl: false, failAction: 'closed' } : {});
    J(type, 3, z, type === 'spray' ? { sprayModel: 'CdA', Pext: q(Pe, 'kPa(g)') } : { Pout: q(Pe, 'kPa(g)') });
    for (const [id, a, b] of [[1, 1, 2], [2, 2, 3]]) { const pp = M.newPipe(id, a, b); pp.length = q(100, 'm'); pp.geometry.d = q(0.1, 'm'); m.pipes.push(pp); }
    return PumpIt.solver.run(M.effective(m, 'base'));
  };
  const texts = [PumpIt.i18n.t('junctions.spray.warn.inflow', { id: 3 }), PumpIt.i18n.t('junctions.exitvalve.warn.inflow', { id: 3 })];
  const warns = (r) => r.warnings.some((w) => texts.includes(w.text));
  const rest = [['isothermal', 'spray', 222.2, 3.1], ['adiabatic', 'spray', 150, 3.1], ['adiabatic', 'spray', 171.1, 7.3], ['adiabatic', 'exitvalve', 188.8, 0], ['adiabatic', 'exitvalve', 201.3, 3.1]]
    .map(([mode, type, Pe, z]) => run(mode, type, Pe, z, true));
  const inflow = [['isothermal', 'spray'], ['adiabatic', 'exitvalve']].map(([mode, type]) => run(mode, type, 400, 0, false));
  ok('own review of 6d47b58 a nozzle or an exit valve at rest past a closed reducing valve does not warn of gas coming in (its flow the rounding of the Newton method); one that takes gas in does',
    rest.every((r) => r.ok && r.converged && r.states[2] === 'closed' && Math.abs(r.junctions[3].m) < 1e-9 && !warns(r)) && inflow.every((r) => r.ok && r.converged && r.junctions[3].m < -1e-3 && warns(r)),
    rest.concat(inflow).map((r) => (r.ok ? r.junctions[3].m.toExponential(2) + (warns(r) ? ' warns' : '') : r.errors[0])).join(' | '));
}
// Own review of 6d47b58: the slopes of an adiabatic element at a small drive
{
  const M = PumpIt.model, q = M.q;
  // a valve of K 1777 (laminar there: Re 206, K 33 773) between two branches, adiabatic, the drive 10⁻⁵ to 10⁻³ of
  // 4.47 bar: the slope of its flow to the downstream pressure against central differences of the flow. The Mach number
  // of its outlet came out of bisections to 10⁻¹⁵, absolute (5·10⁻¹¹ of itself), the loss to 4·10⁻⁶ of itself, and the
  // slope from its differences a fortieth of what it is
  const m = M.newModel();
  m.system.patm = q(101.325, 'kPa(a)');
  Object.assign(m.system, { regime: 'compressible', gasMode: 'adiabatic', fluidGas: Object.assign(M.newGasFluid(), { gas: 'custom', name: 'Air', MW: 28.9647, k: 1.4, Z: 1, mu: q(0.018, 'cP'), T: q(300, 'K') }) });
  const J = (t, id, props) => m.junctions.push(Object.assign(M.newJunction(t, id, 0, 0), { elevation: q(0, 'm') }, props));
  J('reservoir', 1, { liquidElev: q(0, 'm'), surfP: q(350, 'kPa(g)') }); J('branch', 2, {}); J('valve', 3, { lossModel: 'K', K: 1777 }); J('branch', 4, {});
  J('reservoir', 5, { liquidElev: q(0, 'm'), surfP: q(340, 'kPa(g)') });
  for (const [id, a, b] of [[1, 1, 2], [2, 2, 3], [3, 3, 4], [4, 4, 5]]) { const pp = M.newPipe(id, a, b); pp.length = q(10, 'm'); pp.geometry.d = q(0.1, 'm'); m.pipes.push(pp); }
  const prep = PumpIt.gas.prepare(M.effective(m, 'base')), cx = prep.cx;
  const l = prep.links.find((x) => x.kind === 'elem' && x.jid === 3 && x.mode === 'loss');
  const flow = (Pa, Pb, der) => PumpIt.gas.linkFlow(cx, Object.assign({}, l, { cache: {} }), { P: Pa, pk: prep.nodes[l.a].pk, T0: 300 }, { P: Pb, pk: prep.nodes[l.b].pk, T0: 300 }, der);
  // forty drives from 10⁻⁵ to 10⁻³ at two pressures (where the bisections came depends on the drive)
  const ratios = [];
  for (const Pa of [446931.6, 213456.7]) {
    const h = 1e-7 * Pa;
    for (let i = 0; i < 20; i++) { const Pb = Pa * (1 - 1e-5 * Math.pow(100, i / 19)); ratios.push(flow(Pa, Pb, true).dPb / ((flow(Pa, Pb + h, false).m - flow(Pa, Pb - h, false).m) / (2 * h))); }
  }
  const worst = ratios.reduce((a, x) => Math.max(a, Math.abs(x - 1)), 0);
  ok('own review of 6d47b58 the slope of an adiabatic valve almost closed at drives of 10⁻⁵ to 10⁻³ is that of its flow (a fortieth of it before at some drives)',
    !!l && worst < 1e-3, 'worst ' + worst.toExponential(2));
}
console.log(fails ? `\n${fails} failed` : '\nAll tests passed.');
process.exit(fails ? 1 : 0);
