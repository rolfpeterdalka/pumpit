// Liquid water from public correlations.
(function (root) {
  const PumpIt = root.PumpIt;

  // Density of liquid water at 1 atm — Kell, G. S. (1975), J. Chem. Eng. Data 20(1). Valid from 0 to 150 °C.
  function waterDensity(Tc) {
    const t = Tc;
    const num = 999.83952 + 16.945176 * t - 7.9870401e-3 * t * t - 46.170461e-6 * t ** 3
      + 105.56302e-9 * t ** 4 - 280.54253e-12 * t ** 5;
    return num / (1 + 16.879850e-3 * t);
  }

  // Dynamic viscosity of liquid water — IAPWS 2008 (Huber et al., J. Phys. Chem. Ref. Data 38(2), 2009), without the
  // critical enhancement (1 far from the critical point), at the density of Kell at 1 atm: μ = μ*·μ0(T̄)·μ1(T̄, ρ̄), with
  // T̄ = T/647.096 K, ρ̄ = ρ/322 kg/m³ and μ* = 1 µPa·s. The Vogel equation used before was 3.2 % low at 0 °C
  const H0 = [1.67752, 2.20462, 0.6366564, -0.241605];
  const HIJ = [ // [i, j, H_ij]
    [0, 0, 5.20094e-1], [1, 0, 8.50895e-2], [2, 0, -1.08374], [3, 0, -2.89555e-1],
    [0, 1, 2.22531e-1], [1, 1, 9.99115e-1], [2, 1, 1.88797], [3, 1, 1.26613], [5, 1, 1.20573e-1],
    [0, 2, -2.81378e-1], [1, 2, -9.06851e-1], [2, 2, -7.72479e-1], [3, 2, -4.89837e-1], [4, 2, -2.57040e-1],
    [0, 3, 1.61913e-1], [1, 3, 2.57399e-1], [0, 4, -3.25372e-2], [3, 4, 6.98452e-2], [4, 5, 8.72102e-3],
    [3, 6, -4.35673e-3], [5, 6, -5.93264e-4],
  ];
  function viscosityIAPWS(T, rho) {
    const Tb = T / 647.096, rb = rho / 322;
    const mu0 = 100 * Math.sqrt(Tb) / H0.reduce((a, h, i) => a + h / Tb ** i, 0);
    const x = 1 / Tb - 1, y = rb - 1;
    const mu1 = Math.exp(rb * HIJ.reduce((a, [i, j, h]) => a + h * x ** i * y ** j, 0));
    return mu0 * mu1 * 1e-6; // Pa·s
  }
  function waterViscosity(Tc) {
    return viscosityIAPWS(Tc + 273.15, waterDensity(Tc));
  }

  // Saturation pressure of water — IAPWS-IF97, region 4 (saturation equation). T in K, result in Pa.
  const N4 = [0.11670521452767e4, -0.72421316703206e6, -0.17073846940092e2, 0.12020824702470e5,
    -0.32325550322333e7, 0.14915108613530e2, -0.48232657361591e4, 0.40511340542057e6,
    -0.23855557567849, 0.65017534844798e3];
  function waterVaporPressure(Tc) {
    const T = Tc + 273.15;
    if (T < 273.15 || T > 647.096) return NaN;
    const th = T + N4[8] / (T - N4[9]);
    const A = th * th + N4[0] * th + N4[1];
    const B = N4[2] * th * th + N4[3] * th + N4[4];
    const C = N4[5] * th * th + N4[6] * th + N4[7];
    return (2 * C / (-B + Math.sqrt(B * B - 4 * A * C))) ** 4 * 1e6;
  }

  // Speed of sound in pure water at 1 atm — Marczak, W. (1997), J. Acoust. Soc. Am. 102(5). Valid from 0 to 95 °C; m/s.
  // The bulk modulus of the water hammer (docs/water-hammer.md) is K = ρ·c².
  function waterSoundSpeed(Tc) {
    const t = Tc;
    return 1402.385 + 5.038813 * t - 5.799136e-2 * t * t + 3.287156e-4 * t ** 3 - 1.398845e-6 * t ** 4 + 2.787860e-9 * t ** 5;
  }
  const waterBulkModulus = (Tc) => waterDensity(Tc) * waterSoundSpeed(Tc) ** 2;

  PumpIt.fluids.register('water', {
    get label() { return PumpIt.i18n.t('core.fluids.water.label'); },
    range: [0, 150], // °C
    get sources() { return PumpIt.i18n.t('core.fluids.water.sources'); },
    rho: waterDensity, mu: waterViscosity, pv: waterVaporPressure,
    // the bulk modulus (Pa) and the range of its correlation (°C), for the wave speed of the water hammer
    K: waterBulkModulus, rangeK: [0, 95],
  });
  Object.assign(PumpIt.fluids, { waterDensity, waterViscosity, waterVaporPressure, waterSoundSpeed, waterBulkModulus, viscosityIAPWS });
})(typeof window !== 'undefined' ? window : globalThis);
