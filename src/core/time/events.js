// Triggers of the time data (docs/time-simulation.md, §5 of its specification). A junction's tables apply by the clock
// ('time') or after events: one event ('single'), two events that alternate ('dualCyclic'), two in sequence
// ('dualSequential') or one combined event of the model ('combined'). An event is a condition: a quantity of an object
// (or its difference to the same quantity of another object) compared with a value. A combined event joins named events
// of the model with and, or and not. Only the next event of the sequence is watched; it is tested on the state of a
// step, and its table applies from the next step on.
//
//   condition = { q, obj ('p:ID' | 'j:ID'), end ('in' | 'out'), obj2, end2 (a difference), op, value ({ value, unit }
//                 or a state) }
//   model.events = [{ name, cond: condition } | { name, op: 'and' | 'or' | 'not', of: [names] }]
(function (root) {
  const PumpIt = root.PumpIt;
  const M = PumpIt.model, U = PumpIt.units;
  const types = PumpIt.junctionTypes;

  // the quantities of a condition: the unit category of the value, and where it is read (at)
  //   tank: a finite tank   reservoir: any reservoir   end: the end of a pipe or the side of a junction
  //   pipeEnd: the end of a pipe   flow: a pipe or a two-port junction   pump, valve: the results of one
  //   opening: a valve that gives its opening   state: a junction whose type has states (pumps, valves, control valves)
  //   liquid: a quantity of a liquid only (a gas has no grade lines and no free surface), refused in the compressible mode
  const QUANTITIES = {
    time: { cat: 'time' },
    elapsed: { cat: 'time' },
    tankLevel: { cat: 'length', at: 'tank', liquid: true },
    surfaceElev: { cat: 'length', at: 'reservoir', liquid: true },
    tankVolume: { cat: 'volume', at: 'tank', liquid: true },
    surfP: { cat: 'pressure', at: 'reservoir' },
    pStatic: { cat: 'pressure', at: 'end' },
    pStag: { cat: 'pressure', at: 'end' },
    hgl: { cat: 'length', at: 'pipeEnd', liquid: true },
    egl: { cat: 'length', at: 'pipeEnd', liquid: true },
    flowVol: { cat: 'volFlow', at: 'flow' },
    flowMass: { cat: 'massFlow', at: 'flow' },
    velocity: { cat: 'velocity', at: 'flow' },
    pumpSpeed: { cat: 'percent', at: 'pump' },
    pumpFlow: { cat: 'volFlow', at: 'pump' },
    pumpHead: { cat: 'head', at: 'pump' },
    cv: { cat: 'none', at: 'valve' },
    opening: { cat: 'percent', at: 'opening' },
    state: { at: 'state' },
  };
  // the junctions that discharge to an external pressure, and its field: the outlet a condition reads is that pressure
  const DISCHARGES = { exitvalve: 'Pout', spray: 'Pext' };
  const OPS = ['>', '>=', '<', '<=', '=', '!='];
  const NUMERIC_OPS = ['>', '>=', '<', '<='];
  const STATE_OPS = ['=', '!='];
  const STARTS = ['time', 'single', 'dualCyclic', 'dualSequential', 'combined'];
  // number of conditions and of tables of each kind of trigger (a combined event is named, not a condition of its own)
  const EVENTS = { time: 0, single: 1, dualCyclic: 2, dualSequential: 2, combined: 0 };
  const TABLES = { time: 1, single: 1, dualCyclic: 2, dualSequential: 2, combined: 1 };
  const JOINS = ['and', 'or', 'not'];
  // does the quantity exist in the regime of the model?
  const inRegime = (q, eff) => !(QUANTITIES[q] && QUANTITIES[q].liquid && M.isCompressible(eff));
  // a difference of two objects: the quantities read on an object, except a state
  const canDiffer = (q) => !!(QUANTITIES[q] && QUANTITIES[q].at && QUANTITIES[q].at !== 'state');

  // the object of a condition in a model: { kind: 'p' | 'j', o, def }
  function objectOf(eff, key) {
    if (typeof key !== 'string' || !/^[pj]:\d+$/.test(key)) return null;
    const o = M.getObj(eff, key);
    if (!o) return null;
    return { kind: key[0], o, def: key[0] === 'j' ? types.get(o.type) : null };
  }

  // where a quantity can be read: does the object fit?
  function fits(at, ob) {
    const tm = ob.def && ob.def.time;
    switch (at) {
      case 'tank': return !!(tm && tm.tank && PumpIt.time.tanks.isFinite(ob.o));
      case 'reservoir': return !!(tm && tm.tank);
      case 'end': return ob.kind === 'p' || ob.kind === 'j';
      case 'pipeEnd': return ob.kind === 'p';
      case 'flow': return ob.kind === 'p' || (ob.def && !ob.def.multi);
      case 'pump': return !!(tm && tm.results === 'pumps');
      case 'valve': return !!(tm && tm.results === 'valves');
      case 'opening': return !!(tm && tm.opening && tm.opening(ob.o));
      case 'state': return !!(tm && tm.states);
      default: return false;
    }
  }
  const needsEnd = (at) => at === 'end' || at === 'pipeEnd';

  // what is wrong with a condition, as keys under core.checklist.time.condition (an empty list: complete)
  function check(c, eff) {
    if (!c || typeof c !== 'object') return ['quantity'];
    const Q = QUANTITIES[c.q];
    if (!Q) return ['quantity'];
    if (!inRegime(c.q, eff)) return ['regime'];
    const out = [];
    let ob = null;
    if (Q.at) {
      ob = objectOf(eff, c.obj);
      if (!ob || !fits(Q.at, ob)) out.push('object');
      if (needsEnd(Q.at) && c.end !== 'in' && c.end !== 'out') out.push('end');
    }
    // the difference to a second object (§5.2): the same quantity, read on an object that has it; across a junction (the
    // same junction, its two sides), a junction with two pipes or more (rule 12 of D.3). An empty second object is one
    // still to choose (a paste into another model, review of b96997b, item 1), not the end of the difference
    if (hasSecond(c)) {
      const ob2 = canDiffer(c.q) ? objectOf(eff, c.obj2) : null;
      if (!ob2 || !fits(Q.at, ob2)) out.push('object2');
      if (needsEnd(Q.at) && c.end2 !== 'in' && c.end2 !== 'out') out.push('end');
      else if (ob2 && ob && c.obj2 === c.obj && ob.kind === 'j' && M.pipesAt(eff, ob.o.id).length < 2) out.push('sides');
    }
    if (!(Q.at === 'state' ? STATE_OPS : NUMERIC_OPS).includes(c.op)) out.push('operator');
    if (Q.at === 'state') {
      const states = ob && ob.def && ob.def.time && ob.def.time.states;
      if (!states || !states.includes(c.value)) out.push('value');
    } else {
      const v = c.value;
      if (!(v && typeof v === 'object' && Number.isFinite(v.value) && U.has(valueCat(c), v.unit))) out.push('value');
      // A machine at a fixed flow or at a fixed ratio has no speed while it runs, only its stop, 0 % (T-14): a condition
      // on its speed that 0 % does not meet can never be met ("> 0 %" on the compressor of the air plant passed and never
      // fired; review of f1e1e59, TODO). One that 0 % meets tells its stop.
      else if (c.q === 'pumpSpeed' && !hasSecond(c) && ob && ob.kind === 'j' && (ob.o.mode === 'fixedFlow' || ob.o.mode === 'ratio')
        && NUMERIC_OPS.includes(c.op) && !compare(c.op, 0, U.toSI(v.value, v.unit, 'percent'))) out.push('speed');
    }
    return out;
  }
  // the unit category of the value of a condition: a difference of two pressures is a pressure difference
  const hasSecond = (c) => typeof c.obj2 === 'string';
  const valueCat = (c) => (hasSecond(c) && QUANTITIES[c.q].cat === 'pressure' ? 'dp' : QUANTITIES[c.q].cat);

  // a checked condition ready for the steps: its value in SI (a gauge pressure with the ambient pressure of ctx; the
  // difference of two pressures is a difference, whatever the kind of the unit)
  function prepare(c, eff, ctx) {
    const Q = QUANTITIES[c.q];
    const pc = { q: c.q, at: Q.at, op: c.op };
    const target = (key, end) => {
      const ob = objectOf(eff, key);
      const x = { kind: ob.kind, id: ob.o.id, def: ob.def, end };
      if (Q.at === 'flow' && ob.kind === 'j') {
        // the velocity of a two-port junction: that of the pipe at its inlet port, positive from the inlet to the outlet
        // whichever way that pipe is drawn (-1 when it starts at the junction: review of e81e282, item 4), read at the
        // end of that pipe that touches the junction (a gas pipe has its own velocity at each end: review of c3b3ec4,
        // item C)
        const pr = M.ports(eff, ob.o);
        x.inPipe = pr ? pr.in.id : null;
        x.inSign = pr && pr.in.down !== ob.o.id ? -1 : 1;
        x.inEnd = x.inSign < 0 ? 'in' : 'out';
      }
      return x;
    };
    if (Q.at) Object.assign(pc, target(c.obj, c.end));
    if (hasSecond(c) && canDiffer(c.q)) pc.second = target(c.obj2, c.end2);
    if (Q.at === 'state') pc.s = c.value;
    else pc.v = U.toSI(c.value.value, c.value.unit, valueCat(c), ctx);
    return pc;
  }

  // the value of a quantity on one object in a step. S = { t, ta, sol (the results of the step), model (the model of
  // the step), si, tank(jid) → { h, zs, V } (the level shown at t) }
  function read(q, x, S) {
    const sol = S.sol;
    const pick = (r, a, b) => (r ? (x.end === 'out' ? r[b] : r[a]) : NaN);
    switch (q) {
      case 'tankLevel': { const y = S.tank(x.id); return y ? y.h : NaN; }
      case 'tankVolume': { const y = S.tank(x.id); return y ? y.V : NaN; }
      case 'surfaceElev': {
        const y = S.tank(x.id);
        if (y) return y.zs;
        const j = S.model.junctions.find((o) => o.id === x.id);
        return j && j.liquidElev ? S.si(j.liquidElev, 'length') : NaN;
      }
      case 'surfP': {
        const y = S.tank(x.id);
        if (y && Number.isFinite(y.Ps)) return y.Ps;
        const j = S.model.junctions.find((o) => o.id === x.id);
        return j && j.surfP ? S.si(j.surfP, 'pressure') : NaN;
      }
      case 'pStatic': case 'pStag': {
        // the outlet of a discharge (an exit valve, a spray) is its external pressure, at rest, as its results give it;
        // the row held the pressure of the node, before the loss of the discharge (review of b26d626, item 25)
        if (x.kind !== 'p' && x.end === 'out') {
          const j = S.model.junctions.find((o) => o.id === x.id);
          const pe = j && DISCHARGES[j.type] ? j[DISCHARGES[j.type]] : null;
          if (pe && Number.isFinite(pe.value)) return S.si(pe, 'pressure');
        }
        return q === 'pStatic' ? pick(x.kind === 'p' ? sol.pipes[x.id] : sol.junctions[x.id], 'Pin', 'Pout') : pick(x.kind === 'p' ? sol.pipes[x.id] : sol.junctions[x.id], 'P0in', 'P0out');
      }
      case 'hgl': return pick(sol.pipes[x.id], 'HGLin', 'HGLout');
      case 'egl': return pick(sol.pipes[x.id], 'EGLin', 'EGLout');
      case 'flowVol': {
        const r = x.kind === 'p' ? sol.pipes[x.id] : sol.junctions[x.id];
        // a result without a volume flow of its own takes it from its mass flow; one whose volume flow is not known (a
        // gas pipe isolated, NaN) has none: its mass flow of zero read as 0 L/s, and an event cut the supply of a line that
        // was shut (item 83 of the review of ba4ac5e)
        return r ? (r.Q === undefined ? r.m / sol.fluid.rho : r.Q) : NaN;
      }
      case 'flowMass': { const r = x.kind === 'p' ? sol.pipes[x.id] : sol.junctions[x.id]; return r ? r.m : NaN; }
      case 'velocity': {
        if (x.kind === 'p') return sol.pipes[x.id] ? sol.pipes[x.id].V : NaN;
        const r = x.inPipe !== null && x.inPipe !== undefined ? sol.pipes[x.inPipe] : null;
        if (!r) return NaN;
        const atEnd = x.inEnd === 'in' ? r.Vin : x.inEnd === 'out' ? r.Vout : undefined;
        return (Number.isFinite(atEnd) ? atEnd : r.V) * (x.inSign || 1);
      }
      case 'pumpSpeed': return sol.pumps[x.id] ? sol.pumps[x.id].speed : NaN;
      case 'pumpFlow': return sol.pumps[x.id] ? sol.pumps[x.id].Q : NaN;
      // the head of the regime of the machine: a pump, its head; a compressor, its isentropic head
      case 'pumpHead': { const r = sol.pumps[x.id]; return r ? (r.dHs !== undefined || r.Pgas !== undefined ? r.dHs : r.Hrotor !== undefined ? r.Hrotor : r.dH) : NaN; }
      case 'cv': return sol.valves[x.id] ? sol.valves[x.id].Cv : NaN;
      case 'opening': return sol.valves[x.id] && Number.isFinite(sol.valves[x.id].open) ? sol.valves[x.id].open : NaN;
      case 'state': {
        const j = S.model.junctions.find((o) => o.id === x.id);
        return j ? x.def.time.stateOf(j, sol) : undefined;
      }
      default: return NaN;
    }
  }
  // the value of a condition's quantity in a step: on its object, or its difference to the second one
  function valueOf(pc, S) {
    // a time equal to the value of the condition but for the rounding of the numbers is that value (decision T-01)
    if (pc.q === 'time' || pc.q === 'elapsed') {
      const x = pc.q === 'time' ? S.t : S.t - S.ta;
      return Number.isFinite(pc.v) && PumpIt.time.tables.sameTime(x, pc.v) ? pc.v : x;
    }
    // a value equal to that of the condition but for the rounding of a conversion of units is that value: 2.18 bar(a)
    // is 218000.00000000003 Pa, and a pressure of 218 kPa(a) did not reach it (item 9 of the review of ba4ac5e)
    // A difference carries the rounding of both readings: 2.18 bar(a) less 218 kPa(a) is 2.9·10⁻¹¹ Pa, not zero, and a
    // difference > 0 cut a flow between two equal reservoirs (item 36 of the review of ba4ac5e); its scale is that of
    // the readings
    // A flow whose mass flow is within the floor of the balance of a node (10⁻⁹ kg/s, the mass balance of the results)
    // is at rest, and reads zero in mass, in volume and in velocity alike: a line between two equal pressures read
    // 1.1·10⁻²⁴ kg/s, above a limit of zero, and its own table pressurized it to 17 L/s (item 21 of the review of 3ceb0df)
    const rest = (y, ob) => (FLOWS.has(pc.q) && Number.isFinite(y) && Math.abs(massOf(pc.q, ob, S)) <= 1e-9 ? 0 : y);
    const a = rest(read(pc.q, pc, S), pc), b = pc.second ? rest(read(pc.q, pc.second, S), pc.second) : 0, x = pc.second ? a - b : a;
    // A flow is found by the solver, its continuity closed to its tolerance, not to the rounding: the pipe before a valve
    // read 0.3999999974 kg/s where the one after it read 0.4, and a condition of at least 0.4 kg/s on the first never
    // fired (item 65 of the review of ba4ac5e); a flow within 10⁻⁶ of the value is that value, its velocity and the flow
    // of a machine too (a compressor at a fixed 20 L/s read 19.999999994 L/s, which its volume flow met and its pump
    // flow did not; item 19). The pressures and the grade lines of the network carry the closure of its balances, 10⁻⁸
    // in the compressible mode (R-40): two equal pipes at a junction read 1.5·10⁻⁴ Pa apart, a difference above zero, and
    // a compressor held at a suction of 499 kPa(a) read 5·10⁻⁷ Pa below it (items 3 and 18); within 10⁻⁸ of the scale
    // they are the value, and 1 Pa at 1 MPa still counts
    const scale = Math.max(Math.abs(x), Math.abs(pc.v), pc.second ? Math.max(Math.abs(a), Math.abs(b)) : 0);
    const tol = FLOWS.has(pc.q) ? 1e-6 : SOLVED.has(pc.q) ? 1e-8 : 1e-12;
    return Number.isFinite(x) && Number.isFinite(pc.v) && Math.abs(x - pc.v) <= tol * scale ? pc.v : x;
  }
  const FLOWS = new Set(['flowVol', 'flowMass', 'velocity', 'pumpFlow']);
  const SOLVED = new Set(['pStatic', 'pStag', 'hgl', 'egl']);
  // the mass flow behind a reading of a flow: that of the object, of the end of its inlet pipe for the velocity of a
  // junction, of the machine for its flow
  function massOf(q, x, S) {
    const sol = S.sol;
    if (q === 'velocity' && x.kind !== 'p') {
      const r = x.inPipe !== null && x.inPipe !== undefined ? sol.pipes[x.inPipe] : null;
      return r ? (x.inEnd === 'out' && r.mout !== undefined ? r.mout : r.m) : NaN;
    }
    const r = q === 'pumpFlow' ? sol.pumps[x.id] : x.kind === 'p' ? sol.pipes[x.id] : sol.junctions[x.id];
    return r ? r.m : NaN;
  }
  // a number of a condition equal to its value but for the rounding is that value (valueOf, and the crossings of a level
  // between two steps: src/core/time/simulate.js)
  const snap = (x, v) => (Number.isFinite(x) && Number.isFinite(v) && Math.abs(x - v) <= 1e-12 * Math.max(Math.abs(x), Math.abs(v)) ? v : x);

  // the truth of a condition in the step: true, false, or null when its quantity has no value (an isolated pipe). A
  // combined event follows its operator in three values: and is false when one of its events is, true when all are;
  // or is true when one is, false when all are; not inverts true and false and keeps null; otherwise null. Only true
  // holds, so negating a quantity without a value never fires
  function truth(pc, S) {
    if (pc.node) return truthNode(pc.node, S);
    const x = valueOf(pc, S);
    if (pc.at === 'state') return x === undefined ? null : pc.op === '=' ? x === pc.s : x !== pc.s;
    return Number.isFinite(x) ? compare(pc.op, x, pc.v) : null;
  }
  const holds = (pc, S) => truth(pc, S) === true;
  // a number against the value of a condition
  function compare(op, x, v) {
    switch (op) {
      case '>': return x > v;
      case '>=': return x >= v;
      case '<': return x < v;
      case '<=': return x <= v;
      default: return false;
    }
  }
  function truthNode(n, S) {
    return n.cond ? truth(n.cond, S) : join(n.op, n.of.map((x) => truthNode(x, S)));
  }
  // the truths of the parts of a combined event joined by its operator, in three values (truth)
  function join(op, v) {
    const any = v.includes(true), unknown = v.includes(null), all = v.every((x) => x === true);
    if (op === 'and') return v.includes(false) ? false : all ? true : null;
    const or = any ? true : unknown ? null : false;
    return op === 'or' ? or : or === null ? null : !or;
  }

  // ---------- the named events of the model (§5.4): the same in every scenario
  const namedList = (eff) => (Array.isArray(eff.events) ? eff.events : []);
  const findNamed = (eff, name) => namedList(eff).find((e) => e && e.name === name) || null;
  // what is wrong with one named event on its own (its references aside)
  function namedOwn(e, eff) {
    if (!e || typeof e !== 'object' || typeof e.name !== 'string' || !e.name.trim()) return ['events.name'];
    if (e.op === undefined) { const k = check(e.cond, eff); return k.includes('regime') ? ['events.regime'] : k.length ? ['events.condition'] : []; }
    if (!JOINS.includes(e.op)) return ['events.operator'];
    if (!Array.isArray(e.of) || !e.of.length || (e.op !== 'not' && e.of.length < 2)) return ['events.parts'];
    return e.of.every((n) => findNamed(eff, n)) ? [] : ['events.ref'];
  }
  // the events an event leads to, once each, or null when it leads back to itself (a cycle is refused)
  function reach(eff, name, path = new Set()) {
    if (path.has(name)) return null;
    const e = findNamed(eff, name);
    if (!e || e.op === undefined) return [name];
    path.add(name);
    let out = [name];
    for (const n of e.of || []) {
      const r = reach(eff, n, path);
      if (!r) return null;
      out = out.concat(r);
    }
    path.delete(name);
    return out;
  }
  // the checklist of the named events of a model, as keys under core.checklist.time (an empty list: complete)
  function checkNamed(eff) {
    const out = new Set(), names = new Set();
    for (const e of namedList(eff)) {
      for (const k of namedOwn(e, eff)) out.add(k);
      if (e && typeof e.name === 'string') {
        if (names.has(e.name)) out.add('events.duplicate');
        names.add(e.name);
        if (e.op !== undefined && !reach(eff, e.name)) out.add('events.cycle');
      }
    }
    return [...out];
  }
  // a named event that a junction can use: there, complete, with every event it leads to complete and without a cycle
  function namedOk(eff, name) {
    if (!findNamed(eff, name)) return false;
    const r = reach(eff, name);
    return !!r && r.every((n) => !namedOwn(findNamed(eff, n), eff).length);
  }
  // a named event ready for the steps: its tree of operators with its conditions prepared
  function prepareNamed(eff, name, ctx) {
    const build = (n) => {
      const e = findNamed(eff, n);
      return e.op === undefined ? { cond: prepare(e.cond, eff, ctx) } : { op: e.op, of: e.of.map(build) };
    };
    return { q: 'combined', name, node: build(name) };
  }

  // ---------- the phases of a junction (§5.1): 0 waiting for the first event (the model as it is), 1 its first table,
  // 2 its second one. te: the time zero of the table in use (the step where its event fired), ta: when it began to apply
  // (the start of the simulation before any event)
  const initial = (jt, t0) => (jt.start === 'time' ? { phase: 1, te: 0, ta: t0 } : { phase: 0, te: t0, ta: t0 });

  // the index of the condition watched now (0: the first event, 1: the second), or −1
  function armed(jt, s) {
    switch (jt.start) {
      case 'single': case 'combined': return s.phase === 0 ? 0 : -1;
      case 'dualCyclic': return s.phase === 1 ? 1 : 0;
      case 'dualSequential': return s.phase === 0 ? 0 : s.phase === 1 ? 1 : -1;
      default: return -1;
    }
  }

  // the phase after event e fired at the time t. tau0: the time of the table where it starts (0, its first point; item 5
  // of D.10 may start it further on, from the value in use), so its time zero is t − tau0; the elapsed time still counts
  // from t
  const after = (e, t, tau0 = 0) => ({ phase: e + 1, te: t - tau0, ta: t });

  PumpIt.time = Object.assign(PumpIt.time || {}, {
    events: {
      QUANTITIES, OPS, NUMERIC_OPS, STATE_OPS, STARTS, EVENTS, TABLES, JOINS, canDiffer, hasSecond, inRegime, valueCat, needsEnd, fits, objectOf, check,
      prepare, valueOf, snap, truth, join, holds, compare, checkNamed, namedOk, findNamed, reach, prepareNamed, initial, armed, after,
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
