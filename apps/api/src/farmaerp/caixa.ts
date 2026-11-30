import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Desde quando os pedidos da empresa são tratados no caixa do FarmaERP (`pedidoNoCaixaFarmaerp`):
 * a janela dos pedidos que descem, mas só depois de a filial mandar o primeiro andamento, e só com a
 * chave ativa. Nulo = a loja trata tudo no Flow.
 */
export async function caixaFarmaerpDesde(prisma: PrismaService | Prisma.TransactionClient, empresaId: string): Promise<Date | null> {
  const i = await prisma.integracaoFarmaerp.findUnique({ where: { empresaId }, select: { chaveHash: true, pedidosDesde: true, pedidosAndamentoDesde: true } });
  return i?.chaveHash && i.pedidosDesde && i.pedidosAndamentoDesde ? i.pedidosDesde : null;
}

/** Filtro dos pedidos que a loja ainda trata (o contrário de `pedidoNoCaixaFarmaerp`). */
export const foraDoCaixa = (desde: Date | null): Prisma.PedidoWhereInput => (desde ? { OR: [{ criadoEm: { lt: desde } }, { erpResultado: 'rejected' }] } : {});
