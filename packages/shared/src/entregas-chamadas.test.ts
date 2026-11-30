import { describe, expect, it } from 'vitest';
import {
  chegouPerto,
  gerarCodigoConfirmacao,
  normalizarSerie,
  parteDoEntregador,
  percentualDoEntregador,
  problemaNaChamada,
  problemaNaTabelaPrecos,
  resumoDoEndereco,
  rotaEstimada,
  TABELA_PRECOS_PADRAO,
  valorDaChamada,
  type NovaChamada,
} from './entregas-chamadas';
import { minutosNoPonto, valorDaDevolucao, valorDaEspera } from './entregas-servico';

const SE = { lat: -23.5505, lon: -46.6333 };
const PAULISTA = { lat: -23.5614, lon: -46.6559 };
const parada = (p: { lat: number; lon: number }, endereco = 'Praça da Sé, 10, São Paulo') => ({ ...p, endereco, contato: 'Ana', telefone: '11987654321', instrucoes: '' });

describe('preço da chamada', () => {
  it('base cobre os km inclusos; o resto é proporcional', () => {
    const p = { baseCentavos: 800, porKmCentavos: 150, kmIncluso: 3 };
    expect(valorDaChamada(p, 2000)).toBe(800);
    expect(valorDaChamada(p, 3000)).toBe(800);
    expect(valorDaChamada(p, 5500)).toBe(800 + 375);
    expect(valorDaChamada(p, -10)).toBe(800);
  });

  it('o entregador recebe um percentual da taxa; espera e o resto em reais', () => {
    expect(parteDoEntregador(1000, 50)).toBe(500);
    // Taxa R$ 10,00 a 90 % e um bloco de espera de R$ 2,00 = R$ 11,00.
    const espera = valorDaEspera(minutosNoPonto('2026-11-30T10:00:00Z', new Date('2026-11-30T10:20:00Z')), { toleranciaMinutos: 10, porBlocoCentavos: 200 });
    expect(espera.centavos).toBe(200);
    expect(parteDoEntregador(1000, 90) + espera.centavos).toBe(1100);
    // Meio centavo arredonda para cima; nada de número quebrado.
    expect(parteDoEntregador(995, 50)).toBe(498);
    expect(parteDoEntregador(333, 33)).toBe(110);
    expect(parteDoEntregador(1000, 100)).toBe(1000);
    expect(parteDoEntregador(1000, 0)).toBe(0);
    expect(parteDoEntregador(-5, 50)).toBe(0);
    // Tabela antiga, sem o campo: 100 %, como antes.
    expect(percentualDoEntregador({})).toBe(100);
    expect(percentualDoEntregador(undefined)).toBe(100);
    expect(percentualDoEntregador({ percentualEntregador: 70 })).toBe(70);
    expect(percentualDoEntregador({ percentualEntregador: 70.5 })).toBe(100);
  });

  it('confere a tabela', () => {
    expect(problemaNaTabelaPrecos(TABELA_PRECOS_PADRAO)).toBeNull();
    expect(problemaNaTabelaPrecos({ ...TABELA_PRECOS_PADRAO, ENTREGA: { ...TABELA_PRECOS_PADRAO.ENTREGA, percentualEntregador: 101 } })).toMatch(/0 a 100 %/);
    expect(problemaNaTabelaPrecos({ ...TABELA_PRECOS_PADRAO, ENTREGA: { ...TABELA_PRECOS_PADRAO.ENTREGA, percentualEntregador: 12.5 } })).toMatch(/0 a 100 %/);
    expect(problemaNaTabelaPrecos({ ...TABELA_PRECOS_PADRAO, ENTREGA: { ...TABELA_PRECOS_PADRAO.ENTREGA, percentualEntregador: 0 } })).toBeNull();
    expect(problemaNaTabelaPrecos({ ...TABELA_PRECOS_PADRAO, COLETA: { baseCentavos: -1, porKmCentavos: 0, kmIncluso: 0 } })).toMatch(/Coleta/);
  });

  it('sem servidor de rotas, estima pela linha reta', () => {
    const r = rotaEstimada(SE, PAULISTA);
    expect(r.metros).toBeGreaterThan(3500);
    expect(r.metros).toBeLessThan(4000);
    expect(r.segundos).toBeGreaterThan(400);
  });
});

describe('faixas de km', () => {
  const p = { baseCentavos: 999, porKmCentavos: 100, kmIncluso: 50, porParadaCentavos: 300, faixasKm: [{ ateKm: 5, valorCentavos: 800 }, { ateKm: 10, valorCentavos: 1000 }, { ateKm: 20, valorCentavos: 1500 }] };
  it('cada distância cai na sua faixa; a virada é em metros', () => {
    expect(valorDaChamada(p, 0)).toBe(800);
    expect(valorDaChamada(p, 5000)).toBe(800);
    expect(valorDaChamada(p, 5001)).toBe(1000);
    expect(valorDaChamada(p, 10_000)).toBe(1000);
    expect(valorDaChamada(p, 10_010)).toBe(1500);
    expect(valorDaChamada(p, 20_000)).toBe(1500);
  });
  it('acima da última: valor dela + por km de cada km a mais; paradas somam', () => {
    expect(valorDaChamada(p, 27_000)).toBe(1500 + 700);
    expect(valorDaChamada(p, 20_500)).toBe(1550);
    expect(valorDaChamada(p, 7000, 2)).toBe(1000 + 600);
  });
  it('sem faixas (ou vazio) vale base + km', () => {
    expect(valorDaChamada({ ...p, faixasKm: [] }, 52_000)).toBe(999 + 200);
    expect(valorDaChamada({ baseCentavos: 800, porKmCentavos: 150, kmIncluso: 3 }, 5000)).toBe(1100);
  });
  it('devolução com faixas: metade da faixa da volta', () => {
    expect(valorDaDevolucao(p, 8000)).toBe(500);
    expect(valorDaDevolucao({ baseCentavos: 800, porKmCentavos: 150, kmIncluso: 3 }, 4000)).toBe(1000);
  });
  it('validação das faixas', () => {
    const t = (faixasKm: unknown) => problemaNaTabelaPrecos({ ...TABELA_PRECOS_PADRAO, ENTREGA: { ...TABELA_PRECOS_PADRAO.ENTREGA, faixasKm: faixasKm as never } });
    expect(t(p.faixasKm)).toBeNull();
    expect(t([{ ateKm: 1.1, valorCentavos: 500 }, { ateKm: 4.35, valorCentavos: 700 }, { ateKm: 8.7, valorCentavos: 900 }])).toBeNull();
    expect(t([])).toBeNull();
    expect(t([{ ateKm: 10, valorCentavos: 1000 }, { ateKm: 10, valorCentavos: 1500 }])).toMatch(/ordem crescente/);
    expect(t([{ ateKm: 10, valorCentavos: 1000 }, { ateKm: 5, valorCentavos: 1500 }])).toMatch(/ordem crescente/);
    expect(t([{ ateKm: 0, valorCentavos: 1000 }])).toMatch(/km final/);
    expect(t([{ ateKm: 10.001, valorCentavos: 1000 }])).toMatch(/km final/);
    expect(t([{ ateKm: 10, valorCentavos: 10.5 }])).toMatch(/Valor da faixa até 10 km/);
    expect(t(Array.from({ length: 21 }, (_, i) => ({ ateKm: i + 1, valorCentavos: 100 })))).toMatch(/Até 20 faixas/);
  });
});

describe('chamada', () => {
  const ok: NovaChamada = { tipo: 'ENTREGA', origem: parada(SE), destino: parada(PAULISTA, 'Av. Paulista, 1578, São Paulo'), serieEsperada: null, observacao: '' };

  it('aponta o problema', () => {
    expect(problemaNaChamada(ok)).toBeNull();
    expect(problemaNaChamada({ ...ok, destino: parada(SE) })).toMatch(/mesmo lugar/);
    expect(problemaNaChamada({ ...ok, origem: { ...ok.origem, endereco: '' } })).toMatch(/coleta/);
    expect(problemaNaChamada({ ...ok, destino: { ...ok.destino, lat: 0, lon: 0 } })).toMatch(/destino/);
    expect(problemaNaChamada({ ...ok, serieEsperada: 'a1' })).toMatch(/série/);
  });

  it('chegada só perto do ponto', () => {
    expect(chegouPerto({ lat: -23.5506, lon: -46.6334 }, SE, 10)).toBe(true);
    expect(chegouPerto(PAULISTA, SE, 10)).toBe(false);
    // GPS impreciso ganha até 100 m a mais, não mais que isso.
    const a240m = { lat: SE.lat + 0.00216, lon: SE.lon };
    expect(chegouPerto(a240m, SE, 30)).toBe(false);
    expect(chegouPerto(a240m, SE, 5000)).toBe(true);
  });

  it('código de 4 dígitos e série sem pontuação', () => {
    expect(gerarCodigoConfirmacao(() => 0.0042)).toBe('0042');
    expect(gerarCodigoConfirmacao()).toMatch(/^\d{4}$/);
    expect(normalizarSerie(' ab-12.34 ')).toBe('AB1234');
  });

  it('resumo do endereço esconde rua e número', () => {
    expect(resumoDoEndereco('10, Praça da Sé, Sé, São Paulo, Região Imediata de São Paulo, Região Metropolitana de São Paulo, São Paulo, Região Sudeste, 01001-000, Brasil')).toBe('Sé, São Paulo');
    expect(resumoDoEndereco('Rua das Flores, 100 - Centro, Campinas')).toBe('Campinas');
  });
});
