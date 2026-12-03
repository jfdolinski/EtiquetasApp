import { Prisma } from '@prisma/client';
import { faseDoPedido, type SeparacaoPedido, type SituacaoPedido, type TempoFase } from '@etiquetas/shared';

/** O que a lista e o detalhe precisam para mostrar a fase e o tempo. */
export const SELECAO_SEPARACAO = {
  separadorId: true,
  separacaoEm: true,
  separador: { select: { nome: true } },
  respostaProposta: true,
  fases: { where: { fim: null }, orderBy: { inicio: 'desc' }, take: 1, select: { inicio: true, prazoMinutos: true } },
} satisfies Prisma.PedidoSelect;

type ComSeparacao = Prisma.PedidoGetPayload<{ select: typeof SELECAO_SEPARACAO & { situacao: true; propostaEm: true } }>;

export function resumoDaSeparacao(p: ComSeparacao, usuarioId: string): { tempo: TempoFase | null; separacao: SeparacaoPedido | null; clienteRecusou: boolean } {
  const situacao = p.situacao as SituacaoPedido;
  const fase = faseDoPedido({ situacao, aguardandoCliente: !!p.propostaEm, separando: !!p.separadorId });
  const aberta = p.fases[0];
  return {
    tempo: fase && { fase, segundos: aberta ? Math.max(0, Math.floor((Date.now() - aberta.inicio.getTime()) / 1000)) : null, prazoMinutos: aberta?.prazoMinutos ?? null },
    separacao: situacao === 'NOVO' && p.separadorId ? { porId: p.separadorId, porNome: p.separador?.nome ?? '', em: (p.separacaoEm ?? new Date()).toISOString(), minha: p.separadorId === usuarioId } : null,
    clienteRecusou: situacao === 'NOVO' && !p.propostaEm && (p.respostaProposta as { aceita: boolean } | null)?.aceita === false,
  };
}
