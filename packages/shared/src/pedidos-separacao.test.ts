import { describe, expect, it } from 'vitest';
import { conferidoDe, CONFIG_SEPARACAO_PADRAO, faseDoPedido, itemDoCodigo, problemaNaConfigSeparacao, progressoConferencia, separacaoVigente, sinalDoTempo, textoTempo, totaisDasFases } from './pedidos-separacao';

const itens = [
  { codigo: '523', nome: 'Chá', quantidade: 2, precoCentavos: 100, codigoBarras: '7891234567895' },
  { codigo: '24A', nome: 'Pão', quantidade: 1, precoCentavos: 200 },
];

describe('separação', () => {
  it('diz a fase do pedido', () => {
    const p = { situacao: 'NOVO' as const, aguardandoCliente: false, separando: false };
    expect(faseDoPedido(p)).toBe('A_SEPARAR');
    expect(faseDoPedido({ ...p, separando: true })).toBe('SEPARANDO');
    expect(faseDoPedido({ ...p, separando: true, aguardandoCliente: true })).toBe('AGUARDANDO_CLIENTE');
    expect(faseDoPedido({ ...p, situacao: 'EM_SEPARACAO' })).toBe('PRONTO');
    expect(faseDoPedido({ ...p, situacao: 'PRONTO' })).toBe('SAIU');
    expect(faseDoPedido({ ...p, situacao: 'CONCLUIDO' })).toBeNull();
    expect(faseDoPedido({ ...p, situacao: 'CANCELADO', aguardandoCliente: true })).toBeNull();
  });
  it('confere os produtos sem passar do pedido', () => {
    expect(itemDoCodigo(itens, '07891234567895')?.codigo).toBe('523');
    expect(itemDoCodigo(itens, '24a')?.codigo).toBe('24A');
    expect(itemDoCodigo(itens, '99')).toBeNull();
    expect(itemDoCodigo(itens, ' ')).toBeNull();
    expect(conferidoDe(itens[0], { '523': 5 })).toBe(2);
    expect(progressoConferencia(itens, { '523': 2 })).toEqual({ conferidas: 2, total: 3, completa: false });
    expect(progressoConferencia(itens, { '523': 2, '24A': 1 }).completa).toBe(true);
  });
  it('mede o tempo contra o limite', () => {
    expect(sinalDoTempo(9999, null)).toBe('SEM_LIMITE');
    expect(sinalDoTempo(479, 10)).toBe('NO_PRAZO');
    expect(sinalDoTempo(480, 10)).toBe('QUASE');
    expect(sinalDoTempo(600, 10)).toBe('QUASE');
    expect(sinalDoTempo(601, 10)).toBe('ESTOURADO');
    expect([textoTempo(247), textoTempo(3750), textoTempo(184200)]).toEqual(['04:07', '1:02:30', '2 d 03:10:00']);
  });
  it('completa e confere a configuração', () => {
    expect(separacaoVigente(undefined)).toEqual(CONFIG_SEPARACAO_PADRAO);
    const c = separacaoVigente({ exigirConferencia: true, prazos: { A_SEPARAR: 10 } });
    expect(c.prazos).toMatchObject({ A_SEPARAR: 10, SAIU: null });
    expect(problemaNaConfigSeparacao(c)).toBeNull();
    expect(problemaNaConfigSeparacao({ ...c, prazos: { ...c.prazos, SAIU: 0 } })).toMatch(/A caminho/);
  });
  it('soma as fases repetidas', () => {
    const f = (fase: 'SEPARANDO' | 'A_SEPARAR', segundos: number) => ({ fase, segundos, inicio: '', fim: '', prazoMinutos: 5 });
    expect(totaisDasFases([f('A_SEPARAR', 5), f('SEPARANDO', 10), f('SEPARANDO', 20)])).toEqual([
      { fase: 'A_SEPARAR', segundos: 5, vezes: 1, prazoMinutos: 5 },
      { fase: 'SEPARANDO', segundos: 30, vezes: 2, prazoMinutos: 5 },
    ]);
  });
});
