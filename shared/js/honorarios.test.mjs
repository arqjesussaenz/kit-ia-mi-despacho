// Run: node --test shared/js/
// Los valores esperados vienen de las calculadoras oficiales del CAEQ
// (ARANCELES-DRO-CICQ-CAEQ-BITACORA-29012026.xlsx, TABULADOR-COSTO-BITACORAS.xlsx
// y CALCULO-ARANCEL-PROYECTO.xls). Si una prueba falla, el kit ya no calcula
// igual que el Colegio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  arancelDRO, costoBitacora, cobroDRO, tasaProyecto, honorariosProyecto, precioDespacho, calendarioPagos, conIva,
} from './honorarios.js';

const A = JSON.parse(readFileSync(new URL('../../data/aranceles_caeq_2026.json', import.meta.url), 'utf8'));
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const TODAS = ['preliminares', 'diseno', 'memoria', 'coordinacion'];

test('datos: 99 tipos DRO, 5 clases de proyecto, acentos en UTF-8', () => {
  assert.equal(A.dro.tipos.length, 99);
  assert.deepEqual(Object.keys(A.proyecto.tasas).sort(), ['A', 'B', 'C', 'D', 'E']);
  assert.equal(A.dro.tipos.find((t) => t.id === 4).alfa, 1.08);
  assert.match(A.proyecto.etapas[1].concepto, /Diseño arquitectónico/);
});

test('DRO: arancel = CH × α × A^0.7 (un solo uso)', () => {
  const r = arancelDRO(A, [{ tipoId: 4, m2: 180 }]); // Hab. unif. residencial
  near(r.total, 40527.49);
  assert.equal(r.ch, 990);
  near(r.porM2, 225.15);
  near(r.parametricoM2, 10692); // 1.08 × 990 × 10
});

test('DRO: varios usos comparten el área total en el exponente', () => {
  const r = arancelDRO(A, [{ tipoId: 4, m2: 150 }, { tipoId: 22, m2: 100 }]); // residencial + tienda de especialidades (α 1)
  near(r.total, 49494.22);
});

test('DRO: CH nunca baja de la base oficial 990', () => {
  assert.equal(arancelDRO(A, [{ tipoId: 4, m2: 100 }], { ch: 500 }).ch, 990);
  assert.equal(arancelDRO(A, [{ tipoId: 4, m2: 100 }], { ch: 1100 }).ch, 1100);
});

test('DRO: horas de supervisión mínimo 3', () => {
  const r = arancelDRO(A, [{ tipoId: 2, m2: 20 }]);
  assert.equal(r.detalle[0].horasSupervision, 3);
});

test('bitácora: mínimos del tabulador 2026 (público en general)', () => {
  assert.equal(costoBitacora(A, 'casa', { m2: 80 }).total, 548);
  assert.equal(costoBitacora(A, 'comercial', { m2: 300 }).total, 1198);
  assert.equal(costoBitacora(A, 'industrial', { m2: 400 }).total, 1648);
  assert.equal(costoBitacora(A, 'desarrollos', { m2: 900 }).total, 2398);
  assert.equal(costoBitacora(A, 'obra_publica', { monto: 6000000 }).total, 1248);
  assert.equal(costoBitacora(A, 'casa', { m2: 80, precio: 'dro' }).total, 500);
});

test('bitácora: tramos del tabulador CAEQ', () => {
  near(costoBitacora(A, 'casa', { m2: 1750.12 }).base, 5250.36);
  near(costoBitacora(A, 'casa', { m2: 180 }).base, 356.4);
  assert.equal(costoBitacora(A, 'comercial', { m2: 4580 }).base, 9160);
  near(costoBitacora(A, 'industrial', { m2: 6345.91 }).base, 15864.78);
  near(costoBitacora(A, 'desarrollos', { m2: 1750.12 }).base, 3467.42);
  near(costoBitacora(A, 'obra_publica', { monto: 6000000 }).base, 900);
});

test('DRO: desglose 60 / 10 / 20 / 10 más bitácora', () => {
  const arancel = arancelDRO(A, [{ tipoId: 4, m2: 180 }]);
  const bit = costoBitacora(A, 'casa', { m2: 180 });
  const c = cobroDRO(A, { arancel, conceptos: ['responsiva', 'gestoria', 'visitas', 'terminacion'], bitacora: bit });
  near(c.lineas[0].importe, 24316.49);
  near(c.subtotal, arancel.total + bit.total, 0.03);
  const solo = cobroDRO(A, { arancel, conceptos: ['responsiva'] });
  assert.equal(solo.lineas.length, 1);
});

test('proyecto clase A (ejemplo del CAEQ): 24 M, SM 44.05 → $900,000', () => {
  const r = honorariosProyecto(A, { clase: 'A', costoObra: 24000000, uma: 44.05, etapas: TODAS, unidades: 6, conjunto: true, direccionPct: 6, administracionPct: 4 });
  assert.equal(r.tasa, 0.0375);
  assert.equal(r.completo, 900000);
  assert.deepEqual(r.etapas.map((e) => e.importe), [450000, 297000, 108000, 45000]);
  assert.deepEqual(r.repeticion.map((x) => x.importe), [360000, 270000, 180000, 90000, 45000]);
  const otros = Object.fromEntries(r.otros.map((o) => [o.clave, o.importe]));
  assert.equal(otros.direccion, 6 * 24000000 * 0.06);
  assert.equal(otros.administracion, 6 * 24000000 * 0.04);
});

test('proyecto clase A: conjunto = 10 % de un proyecto sin repetición', () => {
  const r = honorariosProyecto(A, { clase: 'A', costoObra: 24000000, uma: 44.05, etapas: TODAS, conjunto: true });
  assert.equal(r.otros[0].importe, 90000);
});

test('proyecto clase B (ejemplo del CAEQ): 1.5 M, SM 48 → tasa 2.5 %', () => {
  assert.equal(tasaProyecto(A, 'B', 1500000, 48).tasa, 0.025);
  assert.equal(honorariosProyecto(A, { clase: 'B', costoObra: 1500000, uma: 48, etapas: TODAS }).completo, 37500);
});

test('proyecto clase B: etapas 45 / 33 / 12 / 10 sobre $45,900', () => {
  const r = honorariosProyecto(A, { clase: 'B', costoObra: 1500000, uma: 1500000 / 9000, etapas: TODAS });
  assert.equal(r.completo, 45900);
  assert.deepEqual(r.etapas.map((e) => e.importe), [20655, 15147, 5508, 4590]);
});

test('proyecto: una sola etapa lleva el recargo del arancel', () => {
  const r = honorariosProyecto(A, { clase: 'A', costoObra: 24000000, uma: 44.05, etapas: ['preliminares'] });
  assert.equal(r.parcial, true);
  near(r.proyecto, 599625);
  const d = honorariosProyecto(A, { clase: 'B', costoObra: 1500000, uma: 1500000 / 9000, etapas: ['diseno'] });
  near(d.proyecto, 19176.1);
});

test('proyecto: clases C, D, E con 20 rangos y última tasa', () => {
  assert.equal(tasaProyecto(A, 'C', 11000000, 44.05).tasa, 0.0166);
  assert.equal(tasaProyecto(A, 'D', 3200000, 44.05).tasa, 0.0169);
  assert.equal(tasaProyecto(A, 'E', 1e12, 117.31).tasa, 0.0106);
});

test('proyecto con UMA 2026: casa 180 m² a $12,000', () => {
  const r = honorariosProyecto(A, { clase: 'B', costoObra: 2160000, uma: 117.31, etapas: TODAS });
  assert.equal(r.tasa, 0.0277);
  assert.equal(r.completo, 59832);
});

test('consulta por hora en UMA', () => {
  const r = honorariosProyecto(A, { clase: 'B', costoObra: 1000000, uma: 117.31, etapas: [], consulta: { despacho: 2, fuera: 1 } });
  near(r.otros[0].importe, 117.31 * (24 + 15));
});

test('precio del despacho: aviso si baja del arancel (art. 22)', () => {
  assert.equal(precioDespacho(10000, 15).precio, 11500);
  assert.equal(precioDespacho(10000, -10).avisos[0].nivel, 'danger');
  assert.equal(precioDespacho(10000, -10, true).avisos[0].nivel, 'info');
});

test('calendario: suma igual al precio; bitácora no se escala', () => {
  const p = honorariosProyecto(A, { clase: 'B', costoObra: 2160000, uma: 117.31, etapas: TODAS, direccionPct: 6 });
  const arancel = arancelDRO(A, [{ tipoId: 4, m2: 180 }]);
  const bit = costoBitacora(A, 'casa', { m2: 180 });
  const dro = cobroDRO(A, { arancel, conceptos: ['responsiva', 'gestoria', 'visitas', 'terminacion'], bitacora: bit });
  const cal = calendarioPagos({ dro, proyecto: p, factor: 1.1 });
  const honor = p.total + dro.subtotal - bit.total;
  near(cal.total, honor * 1.1 + bit.total, 0.1);
  assert.equal(conIva(1000, 16).total, 1160);
});
