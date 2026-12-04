import { Injectable, Logger } from '@nestjs/common';
import {
  comCategoriaGeral,
  erroDeRedirecionamentoFarmaerp,
  erroDosProdutosFarmaerp,
  MAX_PAGINAS_PRODUTOS_FARMAERP,
  paginaDeProdutosFarmaerp,
  PRODUTOS_POR_PAGINA_FARMAERP,
  urlDosProdutosFarmaerp,
  type Registro,
} from '@etiquetas/shared';
import { config } from '../config';
import { decifrar } from '../cripto';
import { PrismaService } from '../prisma/prisma.service';
import { assinaturaFarmaerp } from './assinatura';
import { conferirDestinoFarmaerp } from './destino';

const ESPERA_PAGINA_MS = 30_000;
const ESPERA_TOTAL_MS = 240_000;
/** Uma página de 1.000 produtos cabe com folga em 5 MB. */
const MAX_BYTES_PAGINA = 5 * 1024 * 1024;
const MAX_PRODUTOS = MAX_PAGINAS_PRODUTOS_FARMAERP * PRODUTOS_POR_PAGINA_FARMAERP;
const LISTA_GRANDE_DEMAIS = `A lista de produtos do FarmaERP passou de ${MAX_PRODUTOS.toLocaleString('pt-BR')} produtos, o máximo que o Flow lê. A lista anterior continua valendo.`;
/** Busca da avulsa, posts e telas: a lista inteira vale por 5 minutos, para não baixar todas as páginas a cada busca. */
export const VALIDADE_CACHE_PRODUTOS_MS = 5 * 60_000;

/** Corpo da resposta até o limite: um servidor que manda sem fim não segura a memória. */
async function corpoAte(r: Response, max: number): Promise<string> {
  const declarado = Number(r.headers.get('content-length') ?? 0);
  if (declarado > max) throw new Error('A página de produtos do FarmaERP passou de 5 MB.');
  if (!r.body) return '';
  const leitor = r.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await leitor.cancel().catch(() => undefined);
      throw new Error('A página de produtos do FarmaERP passou de 5 MB.');
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString('utf8');
}

/**
 * Produtos da loja (Pedidos) lidos da API do FarmaERP: `GET {api}/integrations/flow/branches/{filial}/products`,
 * assinado como o webhook (corpo vazio), página por página pelo `next_cursor` (docs/FARMAERP.md).
 */
@Injectable()
export class ProdutosFarmaerpService {
  private readonly log = new Logger('FarmaERP');

  /** Última lista boa por empresa, e a leitura em andamento (duas buscas ao mesmo tempo esperam a mesma). */
  private readonly cache = new Map<string, { em: number; origem: string; registros: Registro[] }>();
  private readonly lendo = new Map<string, Promise<Registro[]>>();

  constructor(private readonly prisma: PrismaService) {}

  private async integracao(empresaId: string) {
    const i = await this.prisma.integracaoFarmaerp.findUnique({ where: { empresaId }, select: { chaveCifrada: true, filialId: true, apiUrl: true } });
    const apiUrl = i?.apiUrl ?? config().farmaerpApiUrl;
    return i?.chaveCifrada && i.filialId && apiUrl ? { chave: i.chaveCifrada, filialId: i.filialId, apiUrl } : null;
  }

  /** Chave, filial e endereço: o mínimo para pedir a lista. */
  async disponivel(empresaId: string): Promise<boolean> {
    return !!(await this.integracao(empresaId));
  }

  /**
   * A lista de até 5 minutos atrás, ou uma leitura nova (que também renova a guardada). Trocar a filial
   * ou o endereço descarta a guardada.
   */
  async lerGuardada(empresaId: string): Promise<Registro[]> {
    const i = await this.integracao(empresaId);
    const origem = i ? `${i.filialId}|${i.apiUrl}` : '';
    const c = this.cache.get(empresaId);
    if (c && c.origem === origem && Date.now() - c.em < VALIDADE_CACHE_PRODUTOS_MS) return c.registros;
    const andamento = this.lendo.get(empresaId);
    if (andamento) return andamento;
    const p = this.ler(empresaId).finally(() => this.lendo.delete(empresaId));
    this.lendo.set(empresaId, p);
    return p;
  }

  async ler(empresaId: string): Promise<Registro[]> {
    const i = await this.integracao(empresaId);
    if (!i) throw new Error('A integração do FarmaERP não está completa (chave, filial e endereço) em Entregas › Integração.');
    const registros = await this.lerTodas(i);
    this.cache.set(empresaId, { em: Date.now(), origem: `${i.filialId}|${i.apiUrl}`, registros });
    return registros;
  }

  private async lerTodas(i: { chave: string; filialId: string; apiUrl: string }): Promise<Registro[]> {
    const chave = decifrar(i.chave, config().chaveCriptografia);
    const fim = Date.now() + ESPERA_TOTAL_MS;
    const vistos = new Set<string>();
    const registros: Registro[] = [];
    let cursor: string | null = null;
    for (let pagina = 0; pagina < MAX_PAGINAS_PRODUTOS_FARMAERP; pagina++) {
      const url = urlDosProdutosFarmaerp(i.apiUrl, i.filialId, cursor);
      await conferirDestinoFarmaerp(url);
      const momento = Math.floor(Date.now() / 1000);
      let r: Response;
      try {
        r = await fetch(url, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(Math.max(1_000, Math.min(ESPERA_PAGINA_MS, fim - Date.now()))),
          headers: { Accept: 'application/json', 'User-Agent': 'Flow-FarmaERP/1', 'X-Flow-Timestamp': String(momento), 'X-Flow-Signature': assinaturaFarmaerp(chave, momento, '') },
        });
      } catch (e) {
        throw new Error((e as Error).name === 'TimeoutError' ? 'O FarmaERP demorou demais para mandar a lista de produtos.' : `Não consegui falar com o FarmaERP: ${(e as Error).message}`.slice(0, 300));
      }
      if (r.status >= 300 && r.status < 400) {
        await r.arrayBuffer().catch(() => undefined);
        throw new Error(erroDeRedirecionamentoFarmaerp(r.status, r.headers.get('location'), url));
      }
      if (r.status !== 200) {
        // O corpo do erro só traz `{ "code": "FA..." }`.
        const code = await corpoAte(r, 4096)
          .then((t) => (JSON.parse(t) as { code?: unknown }).code)
          .catch(() => null);
        const codigo = typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : null;
        if (r.status === 422) this.log.error(`Lista de produtos recusada pelo FarmaERP (${codigo ?? '422'}) em ${url.replace(/cursor=[^&]*/, 'cursor=…')}`);
        throw new Error(erroDosProdutosFarmaerp(r.status, codigo));
      }
      let json: unknown;
      try {
        json = JSON.parse(await corpoAte(r, MAX_BYTES_PAGINA));
      } catch (e) {
        throw new Error(e instanceof SyntaxError ? 'A lista de produtos do FarmaERP não é um JSON válido.' : (e as Error).message);
      }
      const { registros: daPagina, proximo } = paginaDeProdutosFarmaerp(json);
      registros.push(...daPagina);
      if (registros.length > MAX_PRODUTOS) throw new Error(LISTA_GRANDE_DEMAIS);
      if (!proximo) return comCategoriaGeral(registros);
      if (vistos.has(proximo)) throw new Error('O FarmaERP repetiu o mesmo "next_cursor": a lista não termina.');
      vistos.add(proximo);
      cursor = proximo;
      if (Date.now() > fim) throw new Error('O FarmaERP demorou demais para mandar a lista de produtos.');
    }
    throw new Error(LISTA_GRANDE_DEMAIS);
  }
}
