import { inflateSync } from 'node:zlib';
import { pagamentoPdf } from './extrato-pdf';

/** Texto desenhado no PDF (pdf-lib grava em hexadecimal, às vezes comprimido). */
function textoDoPdf(bytes: Uint8Array): string {
  const bruto = Buffer.from(bytes).toString('latin1');
  const fluxos = [...bruto.matchAll(/stream\r?\n([\s\S]*?)endstream/g)].map((m) => {
    const b = Buffer.from(m[1], 'latin1');
    try {
      return inflateSync(b).toString('latin1');
    } catch {
      return m[1];
    }
  });
  return fluxos
    .join('\n')
    .replace(/<([0-9A-Fa-f]+)>/g, (_, h: string) => Buffer.from(h, 'hex').toString('latin1'));
}

describe('PDF do pagamento', () => {
  const p = { pagoEm: '2026-11-30', totalCentavos: 1100, observacao: '', criadoEm: '2026-11-30T12:00:00Z', criadoPorNome: 'Ana' };
  const linha = { numero: 7, tipo: 'ENTREGA' as const, concluidaEm: '2026-11-30T11:00:00Z', destino: 'Rua A, 1', valorCentavos: 1100, extraCentavos: 0, cancelada: false };

  it('a empresa vê a taxa e o percentual; o entregador, só o valor dele', async () => {
    const empresa = textoDoPdf(await pagamentoPdf(p, 'Loja', { nome: 'Carlos', chavePix: 'c@x' }, [{ ...linha, taxa: { centavos: 1000, percentual: 90 } }], 'America/Sao_Paulo'));
    expect(empresa).toContain('90 % da taxa de entrega de R$');
    expect(empresa).toContain('10,00');
    const entregador = textoDoPdf(await pagamentoPdf(p, 'Loja', { nome: 'Carlos', chavePix: 'c@x' }, [linha], 'America/Sao_Paulo'));
    expect(entregador).toContain('11,00');
    expect(entregador).not.toContain('taxa de entrega');
  });
});
