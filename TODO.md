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

- [ ] Results: a button on each event of the log that shows the network at that instant (time cursor, object and its results).
- [ ] Results: sort the object tables by a numeric column (ascending, descending, original order), with the copy and the Excel sheet in the same order.
- [ ] Charts: a profile that passes through a chosen junction, to pick one of two parallel branches.
- [ ] Network: find a pipe or a junction by its ID or name, in the schematic and in 3D.
- [ ] Import report: the whole list of objects of a note (it stops at 12, then "(+n)"), each one shown on the drawing at a click.
- [ ] Keyboard: arrows, Home and End on the main, Results and Charts tabs, with their state for screen readers, as on the tabs of the properties panel.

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

- [ ] Gas, Hazen-Williams pipe: the compressible mode takes it as Darcy with the roughness kept in the pipe (`frictionOf` in `src/core/gas/network.js`), but that roughness is not checked against the diameter, as the checklist and `pipeData` do for the roughness models. A hidden roughness at or above the diameter gives Colebrook no meaning. Check it there, or take the default roughness when it is not below the diameter.

## Calculation (from the own review of 8d6f206)

- [ ] Device states, a run that takes its 50 passes: the loop of the device states (`run` in `src/core/solver/solver.js`, the same in `src/core/gas/solver.js`) ends after 50 passes without a cycle as if it had settled. The solution reported is that of the states before the last review, while the states given to `postprocess` (and shown on the devices) are the new ones, and no warning says so. It takes 50 different states in a row, which no example or fuzz reached. Warn there, as for a cycle, and report the states of the solution.

## Calculation (from the own review of 1e610e6)

- [ ] The 'pipeFt' reference of the laminar correction of a K, for pipes without a roughness: it is the fully turbulent friction factor of the pipe from its roughness (`fTurb: H.colebrook(1e8, eD)` in `src/core/solver/network.js`, read by `lamOf` in `src/core/gas/network.js` too), but a pipe by Hazen-Williams, by a given f or without friction keeps eD = 0, so its reference is that of a smooth pipe (about 0.0058 at 100 mm), not what the help says ("the fully turbulent friction factor of the pipe itself, from its roughness"). Decide between the given f, the roughness of the material, or a word in the help.
- [ ] Water hammer, gas cavities with ψ = 0.5: the system window moves ψ to 0.95 when the DGCM is chosen, but a model may keep 0.5 (typed, or imported). The volume equation is then neutral to a flow that changes sign at every step, and the stations oscillate: a pump stop of the pump example gave 788 kPa(a) and 73 kg/s against 482 kPa(a) and 30.9 kg/s with ψ = 0.6 or 1 (and the DVCM). A caution when the DGCM runs with ψ below about 0.6?

## Calculation (from the own review of e4658aa)

- [ ] Time simulation, the energy of a pump that gives the liquid less than nothing: a running pump whose flow goes back through it, or that the system drives beyond its curve (ΔH < 0), has a negative power given to the liquid (`r.Pideal = Q * dP` in `src/core/junctions/pump.js`), and its shaft power P_ideal/η is negative too. `recordTotals` in `src/core/time/record.js` adds it to the energy and to the cost of the pump as a credit, as if the pump gave energy back. Count no energy there (or take the power curve), and say so.
- [ ] Time simulation, a gas vessel that empties: a closed reservoir that feeds a gas network (the airPlant example with an adiabatic vessel of 5 m³ on its supply) falls to 20.8 kPa(a) and 196 K in 16 s, and the run then stops with "Singular system: check that every section has a path to a pressure reference", which does not say what happened. Stop with a message on the vessel instead.
