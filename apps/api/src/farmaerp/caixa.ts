import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Desde quando os pedidos da empresa são tratados no caixa do FarmaERP (`pedidoNoCaixaFarmaerp`): o
 * primeiro andamento que a filial mandou, com a chave ativa. Pedido de antes (já no meio do caminho)
 * segue com a loja, para nenhum ficar parado. Nulo = a loja trata tudo no Flow.
 */
export async function caixaFarmaerpDesde(prisma: PrismaService | Prisma.TransactionClient, empresaId: string): Promise<Date | null> {
  const i = await prisma.integracaoFarmaerp.findUnique({ where: { empresaId }, select: { chaveHash: true, pedidosDesde: true, pedidosAndamentoDesde: true } });
  return i?.chaveHash && i.pedidosDesde && i.pedidosAndamentoDesde ? i.pedidosAndamentoDesde : null;
}

/** Desde quando os pedidos descem para o FarmaERP (primeira busca, com a chave ativa). Nulo = não descem. */
export async function pedidosDescemDesde(prisma: PrismaService | Prisma.TransactionClient, empresaId: string): Promise<Date | null> {
  const i = await prisma.integracaoFarmaerp.findUnique({ where: { empresaId }, select: { chaveHash: true, pedidosDesde: true } });
  return i?.chaveHash ? i.pedidosDesde : null;
}

/** Filtro dos pedidos que a loja ainda trata (o contrário de `pedidoNoCaixaFarmaerp`). */
export const foraDoCaixa = (desde: Date | null): Prisma.PedidoWhereInput => (desde ? { OR: [{ criadoEm: { lt: desde } }, { erpResultado: 'rejected' }, { aceitoEm: null, erpResultado: null }] } : {});
