import { Injectable, Logger } from '@nestjs/common';
import { clienteDaRespostaFarmaerp, urlDosClientesFarmaerp, type ClienteFarmaerp } from '@etiquetas/shared';
import { config } from '../config';
import { decifrar } from '../cripto';
import { PrismaService } from '../prisma/prisma.service';
import { assinaturaFarmaerp } from './assinatura';
import { conferirDestinoFarmaerp } from './destino';

/** O cliente está esperando o pedido gravar: a busca não pode segurar mais que isso. */
const ESPERA_MS = 5_000;
const MAX_BYTES = 16 * 1024;

async function corpoCurto(r: Response): Promise<string> {
  if (!r.body) return '';
  const leitor = r.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      await leitor.cancel().catch(() => undefined);
      throw new Error('resposta grande demais');
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString('utf8');
}

/**
 * Busca do cliente da loja no cadastro do FarmaERP pelo CPF (docs/FARMAERP.md, "Cliente do pedido"):
 * `POST {api}/integrations/flow/branches/{filial}/customers/lookup` com `{"document": "<CPF>"}`,
 * assinado como o webhook. Roda no servidor, ao gravar o pedido: nada do cadastro volta para a página
 * pública (quem digitasse CPFs veria nome e endereço de outras pessoas). Nunca impede o pedido:
 * erro, demora ou FarmaERP sem a rota viram FALHOU, e o pedido desce com os dados para o FarmaERP
 * achar ou cadastrar na integração. O CPF não vai para o log nem para o endereço.
 */
@Injectable()
export class ClientesFarmaerpService {
  private readonly log = new Logger('FarmaERP');

  constructor(private readonly prisma: PrismaService) {}

  /** Os pedidos desta empresa descem para o FarmaERP (chave ativa): o CPF passa a ser obrigatório na loja. */
  async pedidosDescem(empresaId: string): Promise<boolean> {
    const i = await this.prisma.integracaoFarmaerp.findUnique({ where: { empresaId }, select: { chaveHash: true } });
    return !!i?.chaveHash;
  }

  async buscar(empresaId: string, cpf: string, agora = new Date()): Promise<ClienteFarmaerp> {
    const em = agora.toISOString();
    const falhou = (motivo: string): ClienteFarmaerp => {
      this.log.warn(`Busca do cliente no FarmaERP não respondeu (${motivo}); o pedido desce com os dados.`);
      return { busca: 'FALHOU', codigo: null, em };
    };
    const i = await this.prisma.integracaoFarmaerp.findUnique({ where: { empresaId }, select: { chaveCifrada: true, filialId: true, apiUrl: true } });
    const apiUrl = i?.apiUrl ?? config().farmaerpApiUrl;
    if (!i?.chaveCifrada || !i.filialId || !apiUrl) return falhou('integração sem filial ou endereço');
    const url = urlDosClientesFarmaerp(apiUrl, i.filialId);
    try {
      await conferirDestinoFarmaerp(url);
      const corpo = JSON.stringify({ document: cpf });
      const momento = Math.floor(Date.now() / 1000);
      const chave = decifrar(i.chaveCifrada, config().chaveCriptografia);
      const r = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(ESPERA_MS),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'Flow-FarmaERP/1',
          'X-Flow-Timestamp': String(momento),
          'X-Flow-Signature': assinaturaFarmaerp(chave, momento, corpo),
        },
        body: corpo,
      });
      const texto = await corpoCurto(r);
      if (r.status !== 200) return falhou(`HTTP ${r.status}`);
      const codigo = clienteDaRespostaFarmaerp(JSON.parse(texto));
      if (codigo === undefined) return falhou('resposta fora do contrato');
      return codigo ? { busca: 'ENCONTRADO', codigo, em } : { busca: 'NAO_ENCONTRADO', codigo: null, em };
    } catch (e) {
      return falhou((e as Error).name === 'TimeoutError' ? 'demorou mais de 5 s' : (e as Error).message.slice(0, 120));
    }
  }
}
