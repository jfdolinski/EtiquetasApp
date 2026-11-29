import { createHmac } from 'node:crypto';

/**
 * Assinatura do webhook para o FarmaERP: `sha256=` + HMAC-SHA256, em hexadecimal, de
 * `"{timestamp}.{corpo cru}"`, com a chave da loja. O corpo assinado é exatamente o que vai na rede.
 */
export function assinaturaFarmaerp(chave: string, timestamp: number, corpo: string): string {
  return `sha256=${createHmac('sha256', chave).update(`${timestamp}.${corpo}`, 'utf8').digest('hex')}`;
}
