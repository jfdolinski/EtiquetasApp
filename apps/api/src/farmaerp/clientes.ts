import { Injectable, Logger } from '@nestjs/common';
import { clienteDaRespostaFarmaerp, enderecosDaRespostaFarmaerp, urlDosClientesFarmaerp, type ClienteFarmaerp, type EnderecoPedido } from '@etiquetas/shared';
import { config } from '../config';
import { decifrar } from '../cripto';
import { PrismaService } from '../prisma/prisma.service';
import { assinaturaFarmaerp } from './assinatura';
import { conferirDestinoFarmaerp } from './destino';

/** O cliente está esperando o pedido gravar: a busca não pode segurar mais que isso. */
const ESPERA_MS = 5_000;
const MAX_BYTES = 64 * 1024;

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
 * assinado como o webhook. Roda no servidor ao gravar o pedido (`buscar`) e quando o cliente digita o
 * CPF na loja (`enderecos`): aí só os endereços voltam para a página, por decisão do dono do sistema
 * (quem souber o CPF vê os endereços cadastrados); nome, telefone e e-mail nunca saem do servidor.
 * Nunca impede o pedido: erro, demora ou FarmaERP sem a rota viram FALHOU (ou lista vazia), e o pedido
 * desce com os dados para o FarmaERP achar ou cadastrar na integração. O CPF não vai para o log nem
 * para o endereço.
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

  /** Pergunta ao FarmaERP pelo CPF. Devolve o JSON da resposta 200, ou o motivo da falha. */
  private async consultar(empresaId: string, cpf: string): Promise<{ json: unknown } | { falha: string }> {
    const i = await this.prisma.integracaoFarmaerp.findUnique({ where: { empresaId }, select: { chaveCifrada: true, filialId: true, apiUrl: true } });
    const apiUrl = i?.apiUrl ?? config().farmaerpApiUrl;
    if (!i?.chaveCifrada || !i.filialId || !apiUrl) return { falha: 'integração sem filial ou endereço' };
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
      if (r.status !== 200) return { falha: `HTTP ${r.status}` };
      return { json: JSON.parse(texto) };
    } catch (e) {
      return { falha: (e as Error).name === 'TimeoutError' ? 'demorou mais de 5 s' : (e as Error).message.slice(0, 120) };
    }
  }

  async buscar(empresaId: string, cpf: string, agora = new Date()): Promise<ClienteFarmaerp> {
    const em = agora.toISOString();
    const falhou = (motivo: string): ClienteFarmaerp => {
      this.log.warn(`Busca do cliente no FarmaERP não respondeu (${motivo}); o pedido desce com os dados.`);
      return { busca: 'FALHOU', codigo: null, em };
    };
    const r = await this.consultar(empresaId, cpf);
    if ('falha' in r) return falhou(r.falha);
    const codigo = clienteDaRespostaFarmaerp(r.json);
    if (codigo === undefined) return falhou('resposta fora do contrato');
    return codigo ? { busca: 'ENCONTRADO', codigo, em } : { busca: 'NAO_ENCONTRADO', codigo: null, em };
  }

  /** Endereços do cadastro para o cliente escolher na loja. Não achou ou falhou: lista vazia. */
  async enderecos(empresaId: string, cpf: string): Promise<EnderecoPedido[]> {
    const r = await this.consultar(empresaId, cpf);
    if ('falha' in r) {
      this.log.warn(`Endereços do cliente no FarmaERP não vieram (${r.falha}); a loja segue sem a lista.`);
      return [];
    }
    return enderecosDaRespostaFarmaerp(r.json);
  }
}
