# TODO

- [x] 3D workspace.
- [x] English support.
- [x] Spanish support.
- [ ] Transient support.
- [x] Add time simulation support.
- [ ] Add goal seek support.
- [ ] Upgrade the 3D model.
- [ ] Import .xlsx files.
- [x] Import .fth files.
- [x] Import .aro files.
- [x] Add HDPE piping library.
- [ ] Add fluids.
- [ ] Make the interface look cleaner.

## Interface (from the UX review of d5fa5e9)

- [x] Results: a button on each event of the log that shows the network at that instant (time cursor, object and its results).
- [x] Results: sort the object tables by a numeric column (ascending, descending, original order), with the copy and the Excel sheet in the same order.
- [x] Charts: a profile that passes through a chosen junction, to pick one of two parallel branches.
- [x] Network: find a pipe or a junction by its ID or name, in the schematic and in 3D.
- [x] Import report: the whole list of objects of a note (it stops at 12, then "(+n)"), each one shown on the drawing at a click.
- [x] Keyboard: arrows, Home and End on the main, Results and Charts tabs, with their state for screen readers, as on the tabs of the properties panel.

## Calculation (from the review of 6043c80)

- [x] Gas, adiabatic model: with Z ≠ 1 the stagnation temperature is not kept along a level pipe (Z 0.9, Mach 0.31: 300 K in, 300.46 K out). The march balances energy with cp = k·R/(k−1), while T₀ and the Mach number use Z·R. Make the two consistent.
- [x] Units: `units.toSI` turns an empty value (`null`) into zero, or into the standard atmosphere for a gauge pressure, in any field. Audit the fields that reach the calculation and report an empty one instead of taking it as zero.

## Calculation (from the review of 319654f)

- [x] Pump: an efficiency curve that cannot be fitted (for example, its points at one flow) stops the whole calculation. Leave the efficiency and the shaft power unknown with a warning, as the NPSH required curve does now; in the compressible mode the compressor needs a fallback for its discharge temperature.

## Calculation (from the review of d581ce0)

- [x] Pipe roughness larger than the diameter is accepted (relative roughness above 1, where Colebrook has no meaning). In the gas plant example, pipe 4 with a roughness of 460 mm on 52.5 mm runs 500 iterations (about 1.6 s) and does not converge. Refuse a relative roughness of 1 or more in the checklist, or warn above a plausible limit (about 0.05).

## Interface (from the Codex review of d581ce0)

- [x] Time chart: every step of a run is drawn. A day at 1 s puts 86,401 points in each curve, so the SVG gets heavy and slow to redraw. Thin long series for the screen as the water hammer charts do (the largest and the smallest of each stretch, the gaps and the first and last samples kept), leaving the exported values whole.

## Interface (from the review of f309c58)

- [x] Header: show that a number is being edited. While a field shows a number not yet confirmed (typed, the focus still in it), the indicator says "Calculated" and the results are those of the value before (1 kgf/cm²(g) typed in the surface pressure of J1 of the gravity example: still 74.6622 m³/h, 86.7312 m³/h once confirmed). Mark the pending edit while the text differs from the stored value, and go back to "Calculated" with the new result once it is confirmed.
- [x] Results over time: the times of the extremes and of the log tell fractions of a second apart (a run of 0.2 s had both extremes at 00:00:00).

## Calculation (from the own review of ba5b909)

- [x] Water hammer, air valve: no warning when the steady pressure of its node is already below its opening pressure, so it lets air in as the run starts with no event behind it. The relief valve warns in the same case (`surge.warn.reliefSteady`); give the air valve the same warning.
- [x] Water hammer, a node with one pipe and a vapour cavity: the junction side is taken at Pc − hz, without the loss of the end of the pipe (its pipeK), while the liquid step and the gas cavities take it (`nodeBoundary` in `src/core/surge/boundaries.js`). With a K at that end, a nozzle or an exit valve discharges a little too much while the cavity lasts.
- [x] Water hammer, pump inspector: with more than one pump in parallel, say that the moment of inertia, the shaft power and the torque of the motor are those of one pump, as the calculation takes them.

## Calculation (from the own review of fd8e6ab)

- [x] Water viscosity at low temperatures: the Vogel equation (`waterViscosity` in `src/core/fluids/water.js`) is 3.2 % below the IAPWS 2008 value at 0 °C (1.7339 against 1.7914 mPa·s), 1.9 % at 5 °C and 1.0 % at 10 °C; from 15 to 100 °C it stays within 0.5 %. It moves the friction factor little in turbulent flow but the laminar losses in proportion. Consider the IAPWS 2008 formulation for liquid water at atmospheric pressure, or a fit that holds near 0 °C.

## Calculation (from the own review of 2699dc6)

- [x] Gas, Hazen-Williams pipe: the compressible mode takes it as Darcy with the roughness kept in the pipe (`frictionOf` in `src/core/gas/network.js`), but that roughness is not checked against the diameter, as the checklist and `pipeData` do for the roughness models. A hidden roughness at or above the diameter gives Colebrook no meaning. Check it there, or take the default roughness when it is not below the diameter.

## Calculation (from the own review of 8d6f206)

- [x] Device states, a run that takes its 50 passes: the loop of the device states (`run` in `src/core/solver/solver.js`, the same in `src/core/gas/solver.js`) ends after 50 passes without a cycle as if it had settled. The solution reported is that of the states before the last review, while the states given to `postprocess` (and shown on the devices) are the new ones, and no warning says so. It takes 50 different states in a row, which no example or fuzz reached. Warn there, as for a cycle, and report the states of the solution.

## Calculation (from the own review of 1e610e6)

- [x] The 'pipeFt' reference of the laminar correction of a K, for pipes without a roughness: it is the fully turbulent friction factor of the pipe from its roughness (`fTurb: H.colebrook(1e8, eD)` in `src/core/solver/network.js`, read by `lamOf` in `src/core/gas/network.js` too), but a pipe by Hazen-Williams, by a given f or without friction keeps eD = 0, so its reference is that of a smooth pipe (about 0.0058 at 100 mm), not what the help says ("the fully turbulent friction factor of the pipe itself, from its roughness"). Decide between the given f, the roughness of the material, or a word in the help.
- [x] Water hammer, gas cavities with ψ = 0.5: the system window moves ψ to 0.95 when the DGCM is chosen, but a model may keep 0.5 (typed, or imported). The volume equation is then neutral to a flow that changes sign at every step, and the stations oscillate: a pump stop of the pump example gave 788 kPa(a) and 73 kg/s against 482 kPa(a) and 30.9 kg/s with ψ = 0.6 or 1 (and the DVCM). A caution when the DGCM runs with ψ below about 0.6?

## Calculation (from the own review of e4658aa)

- [x] Time simulation, the energy of a pump that gives the liquid less than nothing: a running pump whose flow goes back through it, or that the system drives beyond its curve (ΔH < 0), has a negative power given to the liquid (`r.Pideal = Q * dP` in `src/core/junctions/pump.js`), and its shaft power P_ideal/η is negative too. `recordTotals` in `src/core/time/record.js` adds it to the energy and to the cost of the pump as a credit, as if the pump gave energy back. Count no energy there (or take the power curve), and say so.
- [x] Time simulation, a gas vessel that empties: a closed reservoir that feeds a gas network (the airPlant example with an adiabatic vessel of 5 m³ on its supply) falls to 20.8 kPa(a) and 196 K in 16 s, and the run then stops with "Singular system: check that every section has a path to a pressure reference", which does not say what happened. Stop with a message on the vessel instead.

## Calculation and interface (from the review of f1e1e59)

- [x] The help of the Kv omits the laminar correction: for a valve of Kv 1 at 0.05 L/s (Re 635) the formula shown gives 3.234 kPa, the engine 19.917 kPa with the Crane correction (3.234 kPa without it). The help (`src/i18n/*/junctions.js`, tied to the field in `lossModelFields` of `src/ui/junctions/shared.js`) should say when the formula is the basic relation and how the active correction changes the result, in both modes, keeping the formula for the devices that use it directly.
- [x] A PDCV loses its capacity warning in reverse flow: 500 and 490 kPa(a) of stagnation, a PDCV of open K 1 set to +1 kPa passes 9.322 L/s and warns that full opening would need 11.25 kPa; with both arrows reversed and −1 kPa it passes the same flow with only the generic caution on the direction. `stateAndWarnings` in `src/core/junctions/control-valve.js` needs `rc.m > 0`: compare the losses in the real direction with the upstream area of that direction, keep the ideal PDCV, warn in both orientations and never report pumping.
- [x] A closed gas pipe shows a fitting loss with no flow: two stagnation pressures of 500 and 400 kPa(a) joined by a closed pipe with K 1 at the entry and exit of the 500 kPa(a) end read 100 kPa of fitting loss and 10 kPa/m (−100 kPa reversed) at 0 kg/s, and with the Crane correction the fitting part is undefined (`kFactor` divides by Re 0). `postprocess` in `src/core/gas/results.js` splits the differential before it checks `P.closed`: keep the pressures and the signed difference, zero the flow losses of a closed pipe before the division. Test K 0, 1 and 5, both directions and both correction options. The calculated flow is not affected.
- [x] The editor accepts a speed trigger that a fixed-ratio compressor cannot evaluate: in the airPlant example an event on the speed of J2 > 0 % passes the checklist, the speed is NaN in every step and the event never fires, with no warning. `fits` and `check` in `src/core/time/events.js` accept the machine by its type, but `gasResults` in `src/core/junctions/pump.js` leaves the speed undefined at a fixed ratio. Filter the sensor out and point the condition out in the checklist when the mode changes; keep it for a curve with a speed that can be calculated. Never invent a speed.
- [x] A tariff change at 17.1 h is applied one step late when it is given in hours: `prepare` in `src/core/time/cost.js` converts it to 61 560.00000000001 s and `priceAt` compares exactly after the daily modulo, so 0.1 h in each tariff costs 1.745951 instead of 2.618927 (right in min and s). Apply a time tolerance to the change of band, the same charge in the three units and on the next day, without moving a change that really comes later.

## Calculation and interface (from the review of ba4ac5e)

- [x] Removing a named event drops a term of a group silently: with Corte = Partida (≥ 1 s) and Permissão (≥ 0 s) and Espera (≥ 10 s), removing Espera leaves Corte valid with two terms, firing at 1 s (7.145 L/s at 2 s instead of 11.736). `section` in `src/ui/time/events-section.js` renames to an empty name and filters the list; `namedOwn` in `src/core/time/events.js` accepts the two terms. Show the groups affected before the removal; cancelling keeps the three terms and the flow.
- [x] The checklist passes a check valve in a gas network that the gas solver refuses: a valve changed to the check valve type (`#jtype-2`) leaves `app.validation().ok` true, while `solver.run` refuses J2 for the regime (`src/core/junctions/check-valve.js` gives no support for `prepare` in `src/core/gas/network.js`). Align the type selector and `validate` in `src/core/model/validation.js` with it, for a change of type and for a file opened with one; keep it for liquids.
- [x] An extrapolated gas temperature sends the user after a disconnection that does not exist: a source at 300 kPa(a) with 300 and 180 K at 0 and 1 s, extrapolated, reaches 60 K and the run stops at 3 s with "Singular system" and a missing path to a pressure reference. `gasTemperature` in `src/core/junctions/shared.js` admits 0 K as its lower limit, `column` in `src/core/time/tables.js` limits the second column to 0 K and `stepModel` applies it. Stop before the solution naming J1, the time and the temperature out of range; test the first invalid step and the hold of the last value.
- [x] The water hammer takes a dispensation of the level from the time simulation: an open tank of 10 m whose known initial level is unticked keeps 15 m in its hidden field; the time run finds 5.108 m, but the water hammer passes the checklist and stops at its test step with 10.95 % of deviation in P1 (with the level known, 15 m is refused). `surge.validate` in `src/core/junctions/reservoir.js` uses `check` of `src/core/time/tanks.js` with the dispensation of `known.level`, and `finiteReservoir` in `src/core/surge/devices.js` limits the volume to 10 m. Require a valid level given in the water hammer whatever the time option.
- [x] The summary of a connection with a reversible flow calls the sum of both directions the volume delivered: a source of +10 then −10 L/s for 1 s each shows 20 L delivered for a net of zero (`recordTotals` in `src/core/time/record.js` sums `|r.net|`, `src/ui/time/results.js` labels it "Volume delivered"; the direction is defined in `src/core/junctions/branch.js`). Name the gross volume and split it into what entered and what left.
- [x] The pump chart calls an attempt that did not converge the operating point: with 3 iterations the header warns of the failure but the chart marks 39.77 m³/h and 39.00 m (28.45 m³/h converged; the curve gives 38.05 m there). `pumpChart` in `src/ui/charts/pump-chart.js` accepts `res.ok` without `res.converged`, and two samples of `systemCurve` in `src/core/solver/system-curve.js` are enough to show it. Require convergence for the marker and for the speed found by a control; test 500 → 3 → 500.
- [x] Clearing the manual speed before changing the mode blocks the flow control: in the curve mode, the speed cleared and then the flow control chosen, the field goes and the checklist blocks J2, though the set flow is enough (with 50, 100 and 200 % in the hidden field the result is always 10 L/s at 57.5611 %). `validate` in `src/core/junctions/pump.js` needs a positive speed out of the fixed flow, while `form` in `src/ui/junctions/pump.js` shows it in the curve mode only. Require the manual percentage only where it is used, and keep the check back in the curve mode.

## Calculation and interface (from the review of ba4ac5e, continuation)

- [x] The isothermal branch keeps one static pressure (G-07), so a gas that leaves faster than it came in gains stagnation pressure: two branches of 100 mm after a pipe of 200 mm take 0.873 kg/s from 100 Pa where the adiabatic model gives 0.505 kg/s (item 46 of the review; only the warning `core.gas.branchGain` came in, G-51). Balance the stagnation pressure of a junction without a source in the isothermal model, or apply the losses of the adiabatic junction; keep the case of equal areas, both orientations. Tried on 15 December 2026: a stagnation node at isothermal branches removes the gain but moves spec test T13 (454.58 against 455.76 kPa) and contradicts R-31, so it needs a decision of the specification (G-52). Done on 15 December 2026: a branch carries the stagnation pressure in both models (G-53), and T13 compares it with an independent calculation of that model.
- [x] An empty tank filled through its bottom takes the steady flow of T3 at its first step (T-09 keeps a connection at the surface submerged): the review asked for the free jet there (35.124 L/s instead of 49.673 L/s, item 39), which spec test T3 contradicts (Q₀ = 0.0350976 m³/s without a jet). Settle it with the specification team before changing either. Settled on 15 December 2026: T3 stands (T-09), and the losses per pipe of a tank whose pipe has no K in say that it gives its kinetic energy back below the surface (K in = 1 loses it, as the free jet does).
- [x] An air valve accepts an inflow threshold below vacuum: −110 kPa(g) gives −8.675 kPa(a), the valve can never admit air and the line falls to the vapour pressure with only a cavitation warning (−10 kPa(g) gives 89.412 kPa(a) and 0.001584 kg/s). `validateAirValve` in `src/core/surge/devices.js` checks the unit of `Popen`, not the absolute pressure `airValve.solve` uses: validate it with the atmosphere of the model, in absolute and gauge units, keeping the atmospheric default of an empty field.
- [x] The first repetition of a table with a step at its first instant: points (1, 0), (1, 10), (2, 0), (5, 0) s, L/s repeated give 10, 0, 10, 10 L/s at 1, 5, 9 and 13 s and 20 L instead of the 30 L of the pulses written out (25 L and 29 L with steps of 0.5 and 0.1 s). `valueAt` in `src/core/time/tables.js` repeats only after the last instant, while `inside` takes the second value of the step at later turns. A decision of the specification (T-04, and test f1e1e59-26 assumes a special first turn): say it in the editor or make the first turn periodic and test it against the expansion by hand.
- [x] Refining the step swaps the end of an exit force: an exit force from 52 m on a pipe of 100 m is the piece 50 → 100 m with Δt 0.01 s (4989.41 N) and 52 → 0 m with Δt 0.002 s (−3.18 N). `prepare` and `exitEnd` in `src/core/surge/forces.js` choose the far end after rounding the station; let the user fix the real discharge end (shown in `src/ui/surge/system.js`) and keep it at both steps.
- [x] A gas temperature extrapolated to 0 K reports a missing pressure reference: 400 → 200 K from 0 to 10 s extrapolated to 20 s with steps of 5 s gives 100 K and then "Singular system" at 20 s, the source still connected. `column` in `src/core/time/tables.js` admits the inclusive minimum 0 of `gasTemperature` (`src/core/junctions/shared.js`), and `stepModel` applies it. Refuse T ≤ 0 K before the solver, naming J1, the second column and the time.
- [x] A false loss warning on a compressor at a ratio of 1: the ratio found is 0.9999999999991108 and the message says 1.000 is below 1. `gasResults` in `src/core/junctions/pump.js` tests `r.ratio < 1` strictly before rounding: use a tolerance of the solution, keeping the warning for a real drop.
- [x] A gas withdrawal reversed gives a credit of energy: a compressor at a fixed ratio of 1.2 whose withdrawal becomes an injection of 0.1 kg/s at 300 K shows 321.577 K, −2167.87 W and −R$ 2.17 over an hour, though both pipes read 300 K (with the critical reversal warning). `gasElement` uses a unit temperature ratio for reverse flow while `gasResults` applies the heating and multiplies by the negative flow, and `recordTotals` in `src/core/time/record.js` keeps Pgas out of the guard on negative power. Align the result with the heat balance or mark the power unavailable; no credit without a recovery model.
- [x] The isothermal choke warning does not say why the outlet reads subsonic: 293.456 m/s and Mach 0.845154 at the outlet with "the gas reaches the speed of sound" (the adiabatic case shows Mach 0.999992 with the same warning; G-12 tells 1/√k from 1). `postprocess` in `src/core/gas/results.js` uses the key `chokedPipe` in both models: name the isothermal limit in the message and in the pipe description (`src/i18n/*/core.js`, `network.js`).
- [x] A stopped pump drops out of the minimum power, and the back pressure shows as its minimum head: stopped from 2 s with no flow through it, the run still reports 4.398786 kW and 30 m as minima. The early return of `pumpResult` in `src/core/junctions/pump.js` omits the power, `recordExtremes` in `src/core/time/record.js` skips the missing value and uses dH across the ports, and `extremesTab` in `src/ui/time/results.js` does not tell them from the rotor head the events read. Record zero hydraulic power for a confirmed stop and keep the rotor head apart (0 W and 0 m at 2 s, the static 30 m and the total energy kept); an unknown efficiency while running is not zero power.
- [x] A force segment reduced to one station reads positive both ways: 1190 → 1200 m and 1200 → 1190 m on the same pipe both round to station 10 and show +230.948 N at 6.3 s (zero at 2000 kPa(a)). `check` in `src/core/surge/forces.js` accepts the pair, `prepare` gives a positive sense when the indices tie, and `piece` subtracts the terms of two faces of the same cavity. Warn when the stations coincide and do not show that difference as the force of the segment.
- [x] Writing 66 min as 1.1 h in the tariff halves the cost: R$ 8.94266 with the times in minutes, R$ 4.47133 in hours (4.47133 kWh, half at each price by T-27). `prepare` in `src/core/time/cost.js` converts 1.1 h to 3960.0000000000005 s and `priceAt` compares exactly with 3960 s: apply the time tolerance of T-01 to the change of band, keeping the old price at 3959 s.
- [x] A tariff of the base rewritten in minutes cuts the cost of a child from R$ 306.80 to R$ 98.97: the child inherits only the unit, and its own times 0, 2 and 9 h become 0, 2 and 9 min. The section of `src/ui/time/system.js` writes `time.tariff.t` and `tUnit` separately, and `prepare` and `priceAt` of `src/core/time/cost.js` take valid times on the wrong scale. Tie the unit to the vector of times it belongs to (seven expensive hours and R$ 306.80 in the child after the same edit of the base).
