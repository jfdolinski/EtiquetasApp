import { lookup } from 'node:dns/promises';
import { ipPrivado, problemaNoWebhook } from '@etiquetas/shared';

/**
 * O Flow só chama o FarmaERP em HTTPS público: o nome não pode resolver para uma rede interna.
 * `WEBHOOK_PERMITE_REDE_INTERNA` só nos testes de ponta a ponta.
 */
export async function conferirDestinoFarmaerp(url: string): Promise<void> {
  if (process.env.WEBHOOK_PERMITE_REDE_INTERNA) return;
  const problema = problemaNoWebhook(url);
  if (problema) throw new Error(problema);
  const ips = await lookup(new URL(url).hostname, { all: true }).catch(() => [] as { address: string }[]);
  if (!ips.length) throw new Error('O endereço do FarmaERP não foi encontrado (DNS).');
  if (ips.some((x) => ipPrivado(x.address))) throw new Error('O endereço do FarmaERP aponta para uma rede interna.');
}
