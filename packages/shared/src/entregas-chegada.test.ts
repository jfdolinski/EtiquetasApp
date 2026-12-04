import { describe, expect, it } from 'vitest';
import { chegadaPelaLocalizacao, empresasNoRaio, precisaoBoaParaChegar, quadroDoMapa, raioDeChamadas, type EmpresaCandidata } from './entregas-app';

const AQUI = { lat: -23.55, lon: -46.63 };
const km = (norte: number) => ({ lat: AQUI.lat + norte / 111.32, lon: AQUI.lon });
const empresa = (id: string, base: { lat: number; lon: number }, extra: Partial<EmpresaCandidata> = {}): EmpresaCandidata => ({
  id,
  nome: id,
  base,
  raioAtendimentoKm: 10,
  regras: { automatico: false, raioLimiteKm: 15, somentePreferidos: false },
  bloqueado: false,
  preferido: false,
  ...extra,
});

describe('chegada pela localização', () => {
  it('só as chegadas, e só com GPS preciso', () => {
    expect(chegadaPelaLocalizacao('ACEITA')).toBe('NA_COLETA');
    expect(chegadaPelaLocalizacao('COLETADA')).toBe('NO_DESTINO');
    expect(chegadaPelaLocalizacao('NA_COLETA')).toBeNull();
    expect(chegadaPelaLocalizacao('NO_DESTINO')).toBeNull();
    expect(precisaoBoaParaChegar(20)).toBe(true);
    expect(precisaoBoaParaChegar(200)).toBe(false);
    expect(precisaoBoaParaChegar(null)).toBe(false);
  });
});

describe('empresas no raio', () => {
  it('raio de atendimento, ou o limite da distribuição automática se for maior', () => {
    expect(raioDeChamadas(10, { automatico: false, raioLimiteKm: 15 })).toBe(10);
    expect(raioDeChamadas(10, { automatico: true, raioLimiteKm: 15 })).toBe(15);
    expect(raioDeChamadas(20, { automatico: true, raioLimiteKm: 15 })).toBe(20);
  });
  it('tira as longe, as que bloquearam e as só de preferidos; a mais perto primeiro', () => {
    const lista = empresasNoRaio(AQUI, [
      empresa('longe', km(12)),
      empresa('auto', km(12), { regras: { automatico: true, raioLimiteKm: 15, somentePreferidos: false } }),
      empresa('perto', km(1)),
      empresa('bloqueou', km(1), { bloqueado: true }),
      empresa('so-preferidos', km(1), { regras: { automatico: false, raioLimiteKm: 15, somentePreferidos: true } }),
      empresa('preferido', km(2), { preferido: true, regras: { automatico: false, raioLimiteKm: 15, somentePreferidos: true } }),
    ]);
    expect(lista.map((e) => e.id)).toEqual(['perto', 'preferido', 'auto']);
    expect(lista[2]).toMatchObject({ raioKm: 15, automatico: true });
    expect(empresasNoRaio(null, [empresa('perto', km(1))])).toEqual([]);
  });
});

describe('quadro do mapa', () => {
  it('cabe todos os pontos, com margem, e os blocos cobrem o quadro', () => {
    const pontos = [AQUI, km(3), { lat: AQUI.lat, lon: AQUI.lon + 0.02 }];
    const q = quadroDoMapa(pontos, 360, 220)!;
    for (const p of pontos) {
      const x = q.projetar(p);
      expect(x.x).toBeGreaterThanOrEqual(36 - 0.5);
      expect(x.x).toBeLessThanOrEqual(360 - 36 + 0.5);
      expect(x.y).toBeGreaterThanOrEqual(36 - 0.5);
      expect(x.y).toBeLessThanOrEqual(220 - 36 + 0.5);
    }
    expect(Math.min(...q.blocos.map((b) => b.x))).toBeLessThanOrEqual(0);
    expect(Math.max(...q.blocos.map((b) => b.x + 256))).toBeGreaterThanOrEqual(360);
    expect(q.blocos[0].url).toMatch(/^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
    expect(quadroDoMapa([AQUI], 360, 220)!.zoom).toBe(17);
    expect(quadroDoMapa([], 360, 220)).toBeNull();
  });
});
