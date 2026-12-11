// mas + arq kit — motor de honorarios profesionales: DRO y proyecto arquitectónico.
//
// Reproduce las calculadoras oficiales del Colegio de Arquitectos del Estado de
// Querétaro (CAEQ) y la Ley de Arancel de Arquitectos de Querétaro (2006).
// Todos los números vienen de data/aranceles_caeq_2026.json (ver data/SOURCES.md).
//
// Funciones puras, sin DOM: corren en el navegador y con `node --test`.

const r2 = (n) => Math.round(n * 100) / 100;

/** Interpolación lineal de una tarifa entre dos límites (como el Excel del CAEQ). */
const lerp = (x, x0, x1, y0, y1) => ((y1 - y0) / (x1 - x0)) * (x - x0) + y0;

export const tipoPorId = (aranceles, id) => aranceles.dro.tipos.find((t) => t.id === Number(id));

// ==========================================================================
// DRO
// ==========================================================================

/**
 * Arancel mínimo DRO (formato FA-1 V.04-2026).
 * Arancel_i = CH × α_i × A_i × A_total^(−b)
 * @param {object} aranceles  data/aranceles_caeq_2026.json
 * @param {Array<{tipoId:number, m2:number}>} lineas  Hasta 5 usos en la misma obra
 * @param {{ch?:number}} [opts]  CH (base del arancel); nunca menor a la base oficial
 */
export function arancelDRO(aranceles, lineas, { ch } = {}) {
  const { base_ch, b, horas_supervision: hs, parametrico_factor_ch } = aranceles.dro;
  const CH = Math.max(base_ch, Number(ch) || 0);
  const validas = lineas
    .map((l) => ({ ...l, m2: Number(l.m2) || 0, tipo: tipoPorId(aranceles, l.tipoId) }))
    .filter((l) => l.m2 > 0 && l.tipo);
  const areaTotal = validas.reduce((a, l) => a + l.m2, 0);
  const detalle = validas.map((l) => {
    const importe = areaTotal > 0 ? areaTotal ** -b * CH * l.tipo.alfa * l.m2 : 0;
    return {
      tipoId: l.tipo.id,
      tipo: l.tipo.nombre,
      alfa: l.tipo.alfa,
      m2: l.m2,
      importe: r2(importe),
      horasSupervision: r2(Math.max((importe * hs.factor) / (CH * hs.divisor_ch), hs.minimo)),
      parametrico: r2(l.m2 * l.tipo.alfa * CH * parametrico_factor_ch),
    };
  });
  const total = r2(detalle.reduce((a, l) => a + l.importe, 0));
  const parametrico = r2(detalle.reduce((a, l) => a + l.parametrico, 0));
  return {
    ch: CH,
    b,
    areaTotal,
    detalle,
    total,
    porM2: areaTotal > 0 ? r2(total / areaTotal) : 0,
    horasSupervision: r2(detalle.reduce((a, l) => a + l.horasSupervision, 0)),
    parametrico,
    parametricoM2: areaTotal > 0 ? r2(parametrico / areaTotal) : 0,
  };
}

/**
 * Costo de bitácora CICEQ/CAEQ 2026 (más IVA).
 * @param {object} aranceles
 * @param {'casa'|'comercial'|'industrial'|'desarrollos'|'obra_publica'} tipo
 * @param {{m2?:number, monto?:number, precio?:'publico'|'dro'}} p
 */
export function costoBitacora(aranceles, tipo, { m2 = 0, monto = 0, precio = 'publico' } = {}) {
  const t = aranceles.bitacora[tipo];
  if (!t) throw new Error(`Tipo de bitácora desconocido: ${tipo}`);
  let base;
  if (tipo === 'obra_publica') {
    const [lo, hi, pLo, pHi] = t.tramo;
    if (monto <= t.hasta_monto) base = t.minimo;
    else if (monto <= hi) base = lerp(monto, lo, hi, pLo, pHi) * monto;
    else base = monto * t.pct_final;
  } else if (m2 <= t.hasta_m2) {
    base = t.minimo;
  } else {
    const tramo = t.tramos.find(([lo, hi]) => m2 > lo && m2 <= hi);
    base = tramo ? lerp(m2, tramo[0], tramo[1], tramo[2], tramo[3]) * m2 : m2 * t.tarifa_final;
    base = Math.max(base, t.minimo);
  }
  const libro = aranceles.bitacora.libro[precio] ?? aranceles.bitacora.libro.publico;
  const adicional = t.sin_cargo_adicional ? 0 : aranceles.bitacora.cargo_adicional;
  return { tipo, label: t.label, base: r2(base), libro, adicional, total: r2(base + libro + adicional) };
}

/**
 * Desglose de cobro DRO: arancel × % por concepto + bitácora + adicionales.
 * @param {object} p
 * @param {Set<string>|string[]} p.conceptos  claves de aranceles.dro.desglose contratadas
 */
export function cobroDRO(aranceles, { arancel, conceptos, bitacora = null, adicionales = 0 }) {
  const activos = new Set(conceptos);
  const lineas = aranceles.dro.desglose
    .filter((d) => activos.has(d.clave))
    .map((d) => ({ clave: d.clave, concepto: d.concepto, pct: d.pct, importe: r2((arancel.total * d.pct) / 100) }));
  if (bitacora) lineas.push({ clave: 'bitacora', concepto: `Bitácora de obra (${bitacora.label})`, pct: null, importe: bitacora.total });
  if (Number(adicionales) > 0) lineas.push({ clave: 'adicionales', concepto: 'Adicionales', pct: null, importe: r2(Number(adicionales)) });
  return { lineas, subtotal: r2(lineas.reduce((a, l) => a + l.importe, 0)) };
}

// ==========================================================================
// Proyecto arquitectónico (Ley de Arancel de Querétaro, art. 17)
// ==========================================================================

/** Tasa de la tabla de la clase según el costo de obra expresado en UMA. */
export function tasaProyecto(aranceles, clase, costoObra, uma) {
  const tabla = aranceles.proyecto.tasas[clase];
  if (!tabla) throw new Error(`Clase de proyecto desconocida: ${clase}`);
  const enUma = costoObra / uma;
  const idx = tabla.findIndex(([lim]) => lim === null || enUma <= lim);
  const fila = tabla[idx];
  const prev = idx > 0 ? tabla[idx - 1][0] : 0;
  return { tasa: fila[1], enUma: r2(enUma), rango: [idx > 0 ? prev + 1 : 1, fila[0]] };
}

/**
 * Honorarios de proyecto.
 * @param {object} p
 * @param {'A'|'B'|'C'|'D'|'E'} p.clase
 * @param {number} p.costoObra       Costo estimado de la obra (MXN, sin IVA)
 * @param {number} p.uma             UMA diaria vigente
 * @param {string[]} p.etapas        Claves de etapas contratadas (todas = proyecto completo)
 * @param {number} [p.unidades=1]    Unidades iguales (prototipo repetido)
 * @param {boolean} [p.conjunto]     Proyecto de conjunto (+10 % de la suma)
 * @param {number} [p.direccionPct]  Dirección de obra, % del costo de obra (6–9); 0 = no
 * @param {number} [p.administracionPct] Administración de obra, % (4–6); 0 = no
 * @param {{despacho?:number, fuera?:number, escrito?:number}} [p.consulta] horas de consulta
 */
export function honorariosProyecto(aranceles, {
  clase, costoObra, uma, etapas, unidades = 1, conjunto = false,
  direccionPct = 0, administracionPct = 0, consulta = {},
}) {
  const P = aranceles.proyecto;
  const avisos = [];
  const { tasa, enUma, rango } = tasaProyecto(aranceles, clase, costoObra, uma);
  const completo = r2(costoObra * tasa);
  const contratadas = new Set(etapas);
  const todas = P.etapas.every((e) => contratadas.has(e.clave));
  const parcial = !todas && contratadas.size > 0;
  if (parcial) avisos.push({ nivel: 'info', texto: 'Servicio parcial: las etapas contratadas por separado llevan el recargo del arancel (art. 17 fr. V y art. 18).' });

  const pcts = P.etapas_pct_por_clase[clase];
  const lineasEtapa = P.etapas.map((e, i) => ({ ...e, pct: pcts[i] })).filter((e) => contratadas.has(e.clave)).map((e) => {
    const baseEt = (completo * e.pct) / 100;
    const importe = parcial ? baseEt * (1 + e.recargo_aislado / 100) : baseEt;
    return { clave: e.clave, concepto: e.concepto, pct: e.pct, recargo: parcial ? e.recargo_aislado : 0, importe: r2(importe) };
  });
  const proyecto = r2(lineasEtapa.reduce((a, l) => a + l.importe, 0));

  // Repetición: 2ª unidad 40 %, 3ª 30 %, 4ª 20 %, 5ª 10 %, 6ª en adelante 5 % (sobre el proyecto).
  const n = Math.max(1, Math.round(Number(unidades) || 1));
  const repeticion = [];
  for (let u = 2; u <= n; u++) {
    const pct = P.repeticion_pct[Math.min(u - 2, P.repeticion_pct.length - 1)];
    repeticion.push({ unidad: u, pct, importe: r2((proyecto * pct) / 100) });
  }
  const repTotal = r2(repeticion.reduce((a, l) => a + l.importe, 0));
  const repResumen = n > 1 ? [{
    clave: 'repeticion',
    concepto: `Repetición del proyecto: ${n - 1} unidad${n > 2 ? 'es' : ''} adicional${n > 2 ? 'es' : ''} (2ª 40 %, 3ª 30 %, 4ª 20 %, 5ª 10 %, 6ª en adelante 5 %)`,
    importe: repTotal,
  }] : [];

  const conjuntoImp = conjunto ? r2(((proyecto + repTotal) * P.conjunto_pct) / 100) : 0;

  const [dMin, dMax] = P.direccion_obra_pct;
  const [aMin, aMax] = P.administracion_obra_pct;
  const dPct = Number(direccionPct) || 0;
  const aPct = Number(administracionPct) || 0;
  if (dPct && (dPct < dMin || dPct > dMax)) avisos.push({ nivel: 'warn', texto: `La dirección de obra del arancel va de ${dMin} a ${dMax} % del costo de la obra.` });
  if (aPct && (aPct < aMin || aPct > aMax)) avisos.push({ nivel: 'warn', texto: `La administración de obra del arancel va de ${aMin} a ${aMax} % del costo de la obra.` });
  const costoTotalObra = costoObra * n;
  const direccion = r2((costoTotalObra * dPct) / 100);
  const administracion = r2((costoTotalObra * aPct) / 100);

  const C = P.consulta_uma_hora;
  const hD = Number(consulta.despacho) || 0;
  const hF = Number(consulta.fuera) || 0;
  const hE = Number(consulta.escrito) || 0;
  const consultaImp = r2(uma * (hD * C.despacho + hF * C.fuera_despacho_25km + hE * C.por_escrito));

  const otros = [
    conjuntoImp && { clave: 'conjunto', concepto: `Proyecto arquitectónico de conjunto (${P.conjunto_pct} % de la suma de las unidades)`, importe: conjuntoImp },
    direccion && { clave: 'direccion', concepto: `Dirección arquitectónica de la obra (${dPct} % del costo de obra)`, importe: direccion },
    administracion && { clave: 'administracion', concepto: `Administración de la obra (${aPct} % del costo de obra)`, importe: administracion },
    consultaImp && { clave: 'consulta', concepto: `Consulta profesional (${hD + hF + hE} h)`, importe: consultaImp },
  ].filter(Boolean);

  const total = r2(proyecto + repTotal + otros.reduce((a, l) => a + l.importe, 0));
  return {
    clase, tasa, enUma, rango, costoObra, completo, parcial,
    etapas: lineasEtapa, proyecto, unidades: n, repeticion, repResumen, repTotal,
    otros, total, avisos,
  };
}

// ==========================================================================
// Precio del despacho y calendario de pagos
// ==========================================================================

/**
 * Aplica el ajuste del despacho sobre el arancel mínimo y revisa el art. 22.
 * @param {number} arancel  Subtotal según arancel
 * @param {number} ajustePct  +/− % sobre el arancel
 * @param {boolean} beneficioSocial  Vivienda de escasos recursos, beneficencia o interés social
 */
export function precioDespacho(arancel, ajustePct = 0, beneficioSocial = false) {
  const pct = Number(ajustePct) || 0;
  const precio = r2(arancel * (1 + pct / 100));
  const avisos = [];
  if (pct < 0 && !beneficioSocial) {
    avisos.push({ nivel: 'danger', texto: `Tu precio queda ${Math.abs(pct)} % abajo del arancel mínimo. La ley solo permite cobrar menos en vivienda de escasos recursos, beneficencia o interés social (art. 22).` });
  } else if (pct < 0) {
    avisos.push({ nivel: 'info', texto: 'Precio abajo del arancel, permitido por tratarse de un proyecto de beneficio social (art. 22).' });
  }
  return { arancel: r2(arancel), ajustePct: pct, precio, diferencia: r2(precio - arancel), avisos };
}

/** IVA sobre un subtotal. */
export function conIva(subtotal, ivaPct) {
  const iva = r2((subtotal * ivaPct) / 100);
  return { subtotal: r2(subtotal), ivaPct, iva, total: r2(subtotal + iva) };
}

/**
 * Calendario de pagos sugerido. Reparte cada servicio según su naturaleza y
 * escala los honorarios al precio final del despacho (factor = precio / arancel).
 * La bitácora es un pago a terceros: no se escala.
 */
export function calendarioPagos({ dro = null, proyecto = null, factor = 1, anticipoPct = 30, mesesObra = 6 }) {
  const pagos = [];
  const add = (momento, concepto, importe, escala = true) => {
    if (importe > 0) pagos.push({ momento, concepto, importe: r2(escala ? importe * factor : importe) });
  };
  if (proyecto) {
    const ant = (proyecto.proyecto + proyecto.repTotal) * (anticipoPct / 100);
    add('Firma del contrato', `Anticipo de proyecto (${anticipoPct} %)`, ant);
    const resto = 1 - anticipoPct / 100;
    for (const e of proyecto.etapas) add(`Entrega: ${e.concepto.split(',')[0]}`, 'Proyecto: pago por etapa', e.importe * resto);
    if (proyecto.repTotal) add('Entrega del proyecto ejecutivo', 'Repetición de unidades', proyecto.repTotal * resto);
    for (const o of proyecto.otros) {
      if (o.clave === 'direccion' || o.clave === 'administracion') {
        const m = Math.max(1, Math.round(mesesObra));
        add(`Mensual durante la obra (${m} pagos)`, o.concepto.split(' (')[0], o.importe);
      } else {
        add('Al entregar', o.concepto.split(' (')[0], o.importe);
      }
    }
  }
  if (dro) {
    const by = Object.fromEntries(dro.lineas.map((l) => [l.clave, l.importe]));
    add('Ingreso de licencia', 'DRO: responsiva y gestoría', (by.responsiva || 0) + (by.gestoria || 0));
    add('Ingreso de licencia', 'Bitácora de obra (pago al Colegio)', by.bitacora || 0, false);
    const m = Math.max(1, Math.round(mesesObra));
    add(`Mensual durante la obra (${m} pagos)`, 'DRO: visitas de supervisión', by.visitas || 0);
    add('Aviso de terminación de obra', 'DRO: aviso de terminación', by.terminacion || 0);
    add('Al contratar', 'DRO: adicionales', by.adicionales || 0);
  }
  const total = r2(pagos.reduce((a, p) => a + p.importe, 0));
  return { pagos, total };
}
