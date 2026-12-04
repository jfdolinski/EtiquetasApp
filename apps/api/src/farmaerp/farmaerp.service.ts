import { BadRequestException, HttpException, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import {
  DIAS_REGISTRO_FARMAERP,
  esperaDoWebhookFarmaerp,
  observacaoDaEntrega,
  pedidoParaFarmaerp,
  pedidoLiberadoFarmaerp,
  pedidoPendenteFarmaerp,
  SITUACOES_LIBERADAS_FARMAERP,
  PREFIXO_CHAVE_FARMAERP,
  problemaNaConfigFarmaerp,
  problemaNaEntregaFarmaerp,
  problemaNaTaxaFarmaerp,
  problemaNoAndamentoFarmaerp,
  lerAndamentoDoPedidoFarmaerp,
  itensDoCaixa,
  mudancasDoCaixa,
  situacaoMudaPeloCaixa,
  SITUACAO_DO_STATUS_PEDIDO,
  AUTOR_CAIXA_FARMAERP,
  rotuloSituacaoPedido,
  totaisDoPedido,
  type EventoPedido,
  type ModalidadeEntrega,
  type SituacaoPedido,
  MODALIDADE_DO_MODO_FARMAERP,
  CONFIG_PEDIDOS_PADRAO,
  cobraPorDistancia,
  decimalDosCentavos,
  type ConfigPedidos,
  type PedidoTaxaFarmaerp,
  type StatusAndamentoFarmaerp,
  problemaNoWebhook,
  RESULTADOS_ACK,
  statusDoAck,
  STATUS_FINAIS_FARMAERP,
  statusParaFarmaerp,
  problemaAtualFarmaerp,
  problemaNoEnderecoCorrigidoFarmaerp,
  problemaParaFarmaerp,
  estadoDoAviso,
  romaneioParaFarmaerp,
  formatarCnpj,
  urlDoWebhookFarmaerp,
  erroDeRedirecionamentoFarmaerp,
  vendaDaEntrega,
  type ConfigFarmaerp,
  type EntregaFarmaerp,
  type EnderecoPedido,
  type EstadoEntregaFarmaerp,
  type ItemConferido,
  type PainelFarmaerp,
  type PedidoErp,
  type PedidoFarmaerp,
  type ResultadoAck,
  type StatusEntregaFarmaerp,
} from '@etiquetas/shared';
import { hashDoToken } from '../auth/conta.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { config } from '../config';
import { cifrar, decifrar } from '../cripto';
import { ChamadasService } from '../entregas/chamadas';
import { PedidosErpService } from '../entregas/pedidos-erp';
import { PrismaService } from '../prisma/prisma.service';
import { assinaturaFarmaerp } from './assinatura';
import { conferirDestinoFarmaerp } from './destino';

const DIA_MS = 86_400_000;
const INTERVALO_MS = 5_000;
const ESPERA_RESPOSTA_MS = 10_000;
/** Mudanças de entregas de até 7 dias viram aviso; depois disso, nada é conferido. */
const DIAS_ACOMPANHAR = 7;
/** Por volta do relógio, cada loja manda até 3 avisos (uma fora do ar não segura as outras). */
const AVISOS_POR_LOJA = 3;

/** A loja da chave, como as rotas /erp/v1 a recebem. */
export interface LojaFarmaerp {
  integracaoId: string;
  empresaId: string;
  nome: string;
  cnpj: string;
}

/** Erro no formato do contrato: `{ "code": "..." }`. */
export const erroErp = (status: number, code: string) => new HttpException({ code }, status);

/**
 * Integração com o FarmaERP (docs/FARMAERP.md). As vendas com entrega viram linhas em
 * `pedidos_erp_entrega` (origem FARMAERP) e seguem o caminho dos pedidos do ERP; um relógio de 5 s
 * procura o endereço no mapa, chama o entregador (com a chamada automática ligada), percebe as
 * mudanças das entregas e dos pedidos e manda os avisos (webhook) assinados com a chave da loja.
 */
@Injectable()
export class FarmaerpService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('FarmaERP');
  private relogio?: NodeJS.Timeout;
  private rodando = false;
  private enviando = false;
  private ultimaFaxina = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly chamadas: ChamadasService,
    private readonly pedidosErp: PedidosErpService,
  ) {}

  onApplicationBootstrap() {
    this.relogio = setInterval(() => void this.ciclo(), INTERVALO_MS);
    this.relogio.unref();
  }

  onModuleDestroy() {
    clearInterval(this.relogio);
  }

  // Tela da empresa --------------------------------------------------------------------------

  async painel(empresaId: string): Promise<PainelFarmaerp> {
    const i = await this.prisma.integracaoFarmaerp.findUnique({ where: { empresaId } });
    const empresa = await this.prisma.empresa.findUniqueOrThrow({ where: { id: empresaId }, select: { cnpj: true } });
    const [chamadas, envios, falha] = await Promise.all([
      this.prisma.chamadaFarmaerp.findMany({ where: { empresaId }, orderBy: { criadoEm: 'desc' }, take: 30 }),
      i ? this.prisma.envioFarmaerp.groupBy({ by: ['enviadoEm', 'falhouEm'], where: { integracaoId: i.id, criadoEm: { gte: new Date(Date.now() - 7 * DIA_MS) } }, _count: { _all: true } }) : Promise.resolve([]),
      i ? this.prisma.envioFarmaerp.findFirst({ where: { integracaoId: i.id, ultimoErro: { not: null } }, orderBy: { criadoEm: 'desc' }, select: { ultimoErro: true } }) : Promise.resolve(null),
    ]);
    const soma = (f: (e: { enviadoEm: Date | null; falhouEm: Date | null }) => boolean) => envios.filter(f).reduce((s, e) => s + e._count._all, 0);
    return {
      ligada: !!i?.chaveHash,
      apiUrlPadrao: config().farmaerpApiUrl,
      cnpj: formatarCnpj(empresa.cnpj),
      prefixo: i?.prefixo ?? null,
      chaveEm: i?.chaveEm?.toISOString() ?? null,
      config: { filialId: i?.filialId ?? null, apiUrl: i?.apiUrl ?? null, chamarAutomatico: i?.chamarAutomatico ?? true },
      chamadas: chamadas.map((c) => ({ rota: c.rota, metodo: c.metodo, status: c.status, em: c.criadoEm.toISOString() })),
      avisos: { entregues: soma((e) => !!e.enviadoEm), tentando: soma((e) => !e.enviadoEm && !e.falhouEm), desistiu: soma((e) => !!e.falhouEm), ultimoErro: falha?.ultimoErro ?? null },
    };
  }

  /** Gera (ou troca) a chave: a anterior deixa de valer na hora. Ela só aparece agora. */
  async gerarChave(empresaId: string, autorId: string): Promise<{ chave: string; painel: PainelFarmaerp }> {
    const chave = `${PREFIXO_CHAVE_FARMAERP}${randomBytes(32).toString('base64url')}`;
    const dados = { chaveHash: hashDoToken(chave), chaveCifrada: cifrar(chave, config().chaveCriptografia), prefixo: chave.slice(0, PREFIXO_CHAVE_FARMAERP.length + 6), chaveEm: new Date() };
    await this.prisma.integracaoFarmaerp.upsert({ where: { empresaId }, create: { empresaId, ...dados }, update: dados });
    await this.auditoria.registrar({ empresaId, usuarioId: autorId, acao: 'farmaerp.chave.gerar', entidade: 'IntegracaoFarmaerp' });
    return { chave, painel: await this.painel(empresaId) };
  }

  async desligar(empresaId: string, autorId: string): Promise<PainelFarmaerp> {
    await this.prisma.integracaoFarmaerp.updateMany({ where: { empresaId }, data: { chaveHash: null, chaveCifrada: null, prefixo: null, chaveEm: null } });
    await this.auditoria.registrar({ empresaId, usuarioId: autorId, acao: 'farmaerp.chave.desligar', entidade: 'IntegracaoFarmaerp' });
    return this.painel(empresaId);
  }

  async salvarConfig(empresaId: string, c: ConfigFarmaerp, autorId: string): Promise<PainelFarmaerp> {
    const limpo: ConfigFarmaerp = { filialId: c.filialId?.trim().toLowerCase() || null, apiUrl: c.apiUrl?.trim().replace(/\/+$/, '') || null, chamarAutomatico: !!c.chamarAutomatico };
    const problema = problemaNaConfigFarmaerp(limpo, config().farmaerpApiUrl) ?? problemaNoWebhook(limpo.apiUrl);
    if (problema) throw new BadRequestException(problema.replace('do aviso', 'da API do FarmaERP'));
    await this.prisma.integracaoFarmaerp.upsert({ where: { empresaId }, create: { empresaId, ...limpo }, update: limpo });
    await this.auditoria.registrar({ empresaId, usuarioId: autorId, acao: 'farmaerp.configurar', entidade: 'IntegracaoFarmaerp', detalhes: limpo as never });
    return this.painel(empresaId);
  }

  // Chave das rotas /erp/v1 ------------------------------------------------------------------

  async lojaDaChave(chave: string) {
    return this.prisma.integracaoFarmaerp.findUnique({
      where: { chaveHash: hashDoToken(chave) },
      select: { id: true, empresaId: true, empresa: { select: { ativa: true, statusAssinatura: true, nomeFantasia: true, razaoSocial: true, cnpj: true } } },
    });
  }

  async registrar(empresaId: string | null, metodo: string, rota: string, status: number): Promise<void> {
    await this.prisma.chamadaFarmaerp.create({ data: { empresaId, metodo, rota: rota.slice(0, 120), status } }).catch(() => undefined);
  }

  // Entregas (FarmaERP → Flow) ---------------------------------------------------------------

  /** 201 com o número da entrega no Flow; o mesmo `id` do FarmaERP devolve 200 com a que já existe. */
  async criarEntrega(loja: LojaFarmaerp, corpo: unknown): Promise<{ status: 200 | 201; id: string }> {
    const problema = problemaNaEntregaFarmaerp(corpo);
    if (problema) throw erroErp(422, problema);
    const e = corpo as EntregaFarmaerp;
    const externoId = e.id.toLowerCase();
    const ja = await this.prisma.pedidoErpEntrega.findUnique({ where: { empresaId_externoId: { empresaId: loja.empresaId, externoId } }, select: { codigo: true } });
    if (ja) return { status: 200, id: ja.codigo };
    try {
      const codigo = await this.prisma.$transaction(async (tx) => {
        const [n] = await tx.$queryRaw<{ numero: number }[]>`UPDATE integracoes_farmaerp SET proximo_numero = proximo_numero + 1 WHERE id = ${loja.integracaoId}::uuid RETURNING proximo_numero - 1 AS numero`;
        const codigo = `FE-${n.numero}`;
        const dados: PedidoErp = {
          codigo,
          tipo: 'ENTREGA',
          cliente: (e.recipient?.name ?? '').trim().slice(0, 80),
          telefone: (e.recipient?.phone ?? '').replace(/\D/g, '').slice(0, 20),
          endereco: e.address.trim(),
          ponto: null,
          observacao: observacaoDaEntrega(e),
          serie: null,
          farmaerp: vendaDaEntrega(e),
        };
        await tx.pedidoErpEntrega.create({ data: { empresaId: loja.empresaId, codigo, origem: 'FARMAERP', externoId, dados: dados as never, situacao: 'PENDENTE', mensagem: 'Procurando o endereço no mapa…' } });
        return codigo;
      });
      return { status: 201, id: codigo };
    } catch (x) {
      // Duas chegadas do mesmo id ao mesmo tempo: a segunda devolve a primeira.
      if (x instanceof Prisma.PrismaClientKnownRequestError && x.code === 'P2002') {
        const r = await this.prisma.pedidoErpEntrega.findUnique({ where: { empresaId_externoId: { empresaId: loja.empresaId, externoId } }, select: { codigo: true } });
        if (r) return { status: 200, id: r.codigo };
      }
      throw x;
    }
  }

  private async estado(l: { codigo: string; chamadaId: string | null; canceladoEm: Date | null }): Promise<EstadoEntregaFarmaerp> {
    if (l.canceladoEm) return { cancelada: true, chamada: null };
    if (!l.chamadaId) return { cancelada: false, chamada: null };
    const c = await this.prisma.chamadaEntrega.findUnique({ where: { id: l.chamadaId }, select: { id: true, numero: true, situacao: true, entregadorId: true, coletadaEm: true, devolucao: true, pedidoErp: true, paradaAtual: true, entregador: { select: { nome: true } } } });
    if (!c) return { cancelada: false, chamada: null };
    const parada = c.pedidoErp === l.codigo ? null : await this.prisma.paradaExtraChamada.findFirst({ where: { chamadaId: c.id, pedidoErp: l.codigo }, select: { entregueEm: true } });
    return {
      cancelada: false,
      chamada: { numero: c.numero, entregadorNome: c.entregador?.nome ?? null, situacao: c.situacao, comEntregador: !!c.entregadorId, coletada: !!c.coletadaEm, devolvida: !!c.devolucao, // O destino principal (ordem 0) foi entregue quando a chamada passou para a parada seguinte.
      entregue: parada ? !!parada.entregueEm : c.paradaAtual > 0 || (c.situacao === 'CONCLUIDA' && !c.devolucao) },
    };
  }

  /**
   * Cancela a entrega. Sem chamada, só marca; chamada só desta entrega é cancelada como no site (com a
   * taxa, se já tinha entregador); entrega que é uma parada de outra chamada só anota, para a empresa
   * combinar com o entregador.
   */
  async cancelarEntrega(loja: LojaFarmaerp, id: string): Promise<{ id: string }> {
    const l = await this.prisma.pedidoErpEntrega.findFirst({ where: { empresaId: loja.empresaId, codigo: id, origem: 'FARMAERP' } });
    if (!l) throw erroErp(404, 'NOT_FOUND');
    if (l.canceladoEm) return { id: l.codigo };
    const status = statusParaFarmaerp(await this.estado(l));
    if (status === 'delivered') throw erroErp(409, 'ALREADY_DELIVERED');
    const motivo = 'Venda cancelada no FarmaERP';
    if (l.chamadaId) {
      const c = await this.prisma.chamadaEntrega.findFirst({ where: { id: l.chamadaId, empresaId: loja.empresaId }, select: { id: true, situacao: true, pedidoErp: true, _count: { select: { paradas: true } } } });
      if (c && c.situacao !== 'CONCLUIDA' && c.situacao !== 'CANCELADA') {
        const sozinha = c.pedidoErp === l.codigo && c._count.paradas === 0;
        let cancelou = false;
        if (sozinha) cancelou = await this.chamadas.cancelar(loja.empresaId, c.id, motivo, null).then(() => true, () => false);
        if (!cancelou) await this.anotarNaChamada(c.id, `A venda da entrega ${l.codigo} foi cancelada no FarmaERP: combine com o entregador.`);
      }
    }
    await this.prisma.pedidoErpEntrega.update({ where: { id: l.id }, data: { canceladoEm: new Date(), mensagem: `${motivo}.`, ...(l.situacao === 'PENDENTE' ? { situacao: 'IGNORADO' } : {}) } });
    await this.auditoria.registrar({ empresaId: loja.empresaId, usuarioId: null, acao: 'farmaerp.entrega.cancelar', entidade: 'PedidoErpEntrega', entidadeId: l.id, detalhes: { codigo: l.codigo } });
    return { id: l.codigo };
  }

  /**
   * Versão 2: `accepted` (nota autorizada, a entrega pode sair) e `finished` (o caixa baixou a entrega).
   * Idempotente; `accepted` depois de `finished` não muda nada. Fica na linha e no histórico da chamada.
   */
  async andamento(loja: LojaFarmaerp, id: string, corpo: unknown): Promise<Record<string, never>> {
    const problema = problemaNoAndamentoFarmaerp(corpo);
    if (problema) throw erroErp(422, problema);
    const { status, at } = corpo as { status: StatusAndamentoFarmaerp; at: string };
    const l = await this.prisma.pedidoErpEntrega.findFirst({ where: { empresaId: loja.empresaId, codigo: id, origem: 'FARMAERP' }, select: { id: true, codigo: true, chamadaId: true } });
    if (!l) throw erroErp(404, 'NOT_FOUND');
    // A hora que o FarmaERP mandou, mas nunca no futuro (relógio adiantado lá).
    const em = new Date(Math.min(new Date(at).getTime(), Date.now()));
    const { count } =
      status === 'accepted'
        ? await this.prisma.pedidoErpEntrega.updateMany({ where: { id: l.id, notaAutorizadaEm: null, baixadaEm: null }, data: { notaAutorizadaEm: em } })
        : await this.prisma.pedidoErpEntrega.updateMany({ where: { id: l.id, baixadaEm: null }, data: { baixadaEm: em } });
    if (count && l.chamadaId) {
      await this.anotarNaChamada(l.chamadaId, status === 'accepted' ? `Nota da venda da entrega ${l.codigo} autorizada no FarmaERP: pode sair.` : `Entrega ${l.codigo} baixada no caixa do FarmaERP.`);
    }
    return {};
  }

  /**
   * Versão 2: taxa de entrega para o caixa, pelas regras da loja (Pedidos › Configuração). O modo vira a
   * forma de entrega (normal = Entrega, express = Expressa, scheduled = Agendada): ligada, vale o valor
   * dela, e com "cobrar pela distância" a taxa da base até o endereço + esse valor. Forma desligada ou
   * sem configuração da loja: a taxa de uma Entrega da base até o endereço (aba Taxas de entrega).
   * Sem dar para medir, 422 FEE_UNAVAILABLE (o caixa digita a taxa). `total` e `payment_type` ainda não
   * mudam nada: o Flow não tem regra por valor ou forma de pagamento.
   */
  async taxaDeEntrega(loja: LojaFarmaerp, corpo: unknown): Promise<{ fee: string }> {
    const problema = problemaNaTaxaFarmaerp(corpo);
    if (problema) throw erroErp(422, problema);
    const p = corpo as PedidoTaxaFarmaerp;
    const modalidade = MODALIDADE_DO_MODO_FARMAERP[p.mode];
    const c = await this.prisma.configuracaoPedidos.findUnique({ where: { empresaId: loja.empresaId }, select: { config: true } });
    const cfg: ConfigPedidos | null = c ? { ...CONFIG_PEDIDOS_PADRAO, ...(c.config as unknown as ConfigPedidos) } : null;
    const forma = cfg?.modalidades[modalidade];
    if (cfg && forma?.ativa && !cobraPorDistancia(cfg.taxaPorDistancia, modalidade)) return { fee: decimalDosCentavos(forma.precoCentavos) };
    const ponto = await this.pedidosErp.geocodificar(loja.empresaId, p.address.trim());
    const distancia = ponto ? await this.chamadas.taxaAtePonto(loja.empresaId, ponto, p.address.trim()) : null;
    if (cfg && forma?.ativa) return { fee: decimalDosCentavos((distancia?.taxaCentavos ?? cfg.taxaPorDistancia!.semPontoCentavos) + forma.precoCentavos) };
    if (!distancia) throw erroErp(422, 'FEE_UNAVAILABLE');
    return { fee: decimalDosCentavos(distancia.taxaCentavos) };
  }

  private async anotarNaChamada(chamadaId: string, texto: string) {
    const e = [{ em: new Date().toISOString(), texto, por: 'sistema' }];
    await this.prisma.$executeRaw`UPDATE chamadas_entrega SET historico = historico || ${JSON.stringify(e)}::jsonb WHERE id = ${chamadaId}::uuid`;
  }

  // Pedidos (Flow → FarmaERP) ----------------------------------------------------------------

  async pedidosPendentes(loja: LojaFarmaerp): Promise<{ orders: PedidoFarmaerp[] }> {
    // A primeira busca abre a janela: pedido feito antes de o FarmaERP buscar (até concluído) não vira orçamento.
    await this.prisma.integracaoFarmaerp.updateMany({ where: { id: loja.integracaoId, pedidosDesde: null }, data: { pedidosDesde: new Date() } });
    const i = await this.prisma.integracaoFarmaerp.findUnique({ where: { id: loja.integracaoId }, select: { pedidosDesde: true } });
    if (!i?.pedidosDesde) return { orders: [] };
    const lista = await this.prisma.pedido.findMany({
      where: {
        empresaId: loja.empresaId,
        criadoEm: { gte: i.pedidosDesde },
        // Desce só depois de aceito no Flow, sem alteração esperando o cliente (`pedidoLiberadoFarmaerp`).
        OR: [
          { erpAckStatus: null, situacao: { in: [...SITUACOES_LIBERADAS_FARMAERP] }, propostaEm: null },
          { erpAckStatus: null, situacao: 'CANCELADO', OR: [{ aceitoEm: { not: null } }, { erpAvisadoEm: { not: null } }] },
          { situacao: 'CANCELADO', erpAckStatus: 'new', erpResultado: 'created' },
        ],
      },
      orderBy: { criadoEm: 'asc' },
      take: 100,
    });
    const orders: PedidoFarmaerp[] = [];
    for (const p of lista) {
      const status = pedidoPendenteFarmaerp(
        { cancelado: p.situacao === 'CANCELADO', liberado: pedidoLiberadoFarmaerp(p), desceu: !!p.aceitoEm || !!p.erpAvisadoEm },
        { status: p.erpAckStatus as 'new' | 'cancelled' | null, resultado: p.erpResultado as ResultadoAck | null },
      );
      if (status) orders.push(pedidoParaFarmaerp({ ...p, endereco: p.endereco as unknown as EnderecoPedido | null, itens: p.itens as unknown as ItemConferido[] }, status));
    }
    return { orders };
  }

  async ack(loja: LojaFarmaerp, id: string, corpo: unknown): Promise<Record<string, never>> {
    const c = (corpo ?? {}) as { quote_code?: unknown; result?: unknown };
    if (!RESULTADOS_ACK.includes(c.result as ResultadoAck)) throw erroErp(422, 'INVALID_RESULT');
    if (c.quote_code != null && (typeof c.quote_code !== 'string' || c.quote_code.length > 60)) throw erroErp(422, 'INVALID_QUOTE_CODE');
    if (!/^\d{1,9}$/.test(id)) throw erroErp(404, 'NOT_FOUND');
    const i = await this.prisma.integracaoFarmaerp.findUnique({ where: { id: loja.integracaoId }, select: { pedidosDesde: true } });
    const p = i?.pedidosDesde ? await this.prisma.pedido.findFirst({ where: { empresaId: loja.empresaId, numero: Number(id), criadoEm: { gte: i.pedidosDesde } }, select: { id: true, erpOrcamento: true } }) : null;
    if (!p) throw erroErp(404, 'NOT_FOUND');
    const resultado = c.result as ResultadoAck;
    const orcamento = typeof c.quote_code === 'string' && c.quote_code.trim() ? c.quote_code.trim() : p.erpOrcamento;
    await this.prisma.pedido.update({ where: { id: p.id }, data: { erpOrcamento: orcamento, erpResultado: resultado, erpAckStatus: statusDoAck(resultado), erpAckEm: new Date() } });
    return {};
  }

  /**
   * O caixa do FarmaERP manda o andamento do pedido (aceite, pronto, concluído, cancelado) e, se trocou
   * produtos ou valores, os itens e valores de agora. A primeira chamada válida liga o "só acompanhar" da
   * loja para os pedidos criados daí em diante (`pedidosAndamentoDesde`); os de antes também recebem o andamento. Aviso repetido, atrasado ou de pedido já terminado responde 200 sem mexer.
   */
  async andamentoDoPedido(loja: LojaFarmaerp, id: string, corpo: unknown): Promise<Record<string, never>> {
    const a = lerAndamentoDoPedidoFarmaerp(corpo, new Date());
    if ('erro' in a) throw erroErp(422, a.erro);
    await this.prisma.integracaoFarmaerp.updateMany({ where: { id: loja.integracaoId, pedidosAndamentoDesde: null }, data: { pedidosAndamentoDesde: new Date() } });
    if (!/^\d{1,9}$/.test(id)) throw erroErp(404, 'NOT_FOUND');
    const i = await this.prisma.integracaoFarmaerp.findUnique({ where: { id: loja.integracaoId }, select: { pedidosDesde: true } });
    if (!i?.pedidosDesde) throw erroErp(404, 'NOT_FOUND');
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const p = await this.prisma.pedido.findFirst({
        where: { empresaId: loja.empresaId, numero: Number(id), criadoEm: { gte: i.pedidosDesde } },
        select: { id: true, situacao: true, modalidade: true, itens: true, taxaCentavos: true, descontoCentavos: true, trocoParaCentavos: true, historico: true, atualizadoEm: true, propostaEm: true },
      });
      if (!p) throw erroErp(404, 'NOT_FOUND');
      const de = p.situacao as SituacaoPedido;
      const para = SITUACAO_DO_STATUS_PEDIDO[a.status];
      const muda = situacaoMudaPeloCaixa(de, para);
      // Pedido terminado (o cliente cancelou ou confirmou) não muda mais, nem os itens.
      if (!muda && (de === 'CONCLUIDO' || de === 'CANCELADO')) return {};
      const antes = { itens: p.itens as unknown as ItemConferido[], taxaCentavos: p.taxaCentavos, descontoCentavos: p.descontoCentavos };
      const depois =
        a.status === 'cancelled'
          ? antes
          : { itens: a.itens ? itensDoCaixa(a.itens, antes.itens) : antes.itens, taxaCentavos: a.taxaCentavos ?? antes.taxaCentavos, descontoCentavos: a.descontoCentavos ?? antes.descontoCentavos };
      const mudancas = mudancasDoCaixa(antes, depois);
      if (!muda && !mudancas.length) return {};
      const em = a.em.toISOString();
      const eventos: EventoPedido[] = [];
      if (mudancas.length) eventos.push({ em, texto: `Alterado no caixa: ${mudancas.join('; ')}`, por: AUTOR_CAIXA_FARMAERP });
      if (muda) eventos.push({ em, texto: para === 'CANCELADO' ? `Cancelado no caixa${a.motivo ? `: ${a.motivo}` : ''}` : rotuloSituacaoPedido(para, p.modalidade as ModalidadeEntrega), por: AUTOR_CAIXA_FARMAERP });
      const total = totaisDoPedido(depois.itens, depois.taxaCentavos, p.trocoParaCentavos, depois.descontoCentavos).totalCentavos;
      const { count } = await this.prisma.pedido.updateMany({
        where: { id: p.id, atualizadoEm: p.atualizadoEm },
        data: {
          ...(muda ? { situacao: para } : {}),
          ...(muda && para === 'EM_SEPARACAO' ? { aceitoEm: a.em } : {}),
          ...(muda && para === 'CANCELADO' ? { motivoCancelamento: a.motivo } : {}),
          ...(mudancas.length ? { itens: depois.itens as unknown as Prisma.InputJsonValue, taxaCentavos: depois.taxaCentavos, descontoCentavos: depois.descontoCentavos, totalCentavos: total } : {}),
          // A proposta feita no Flow antes de o caixa assumir perde a vez.
          ...(p.propostaEm ? { proposta: Prisma.DbNull, propostaEm: null } : {}),
          historico: [...((p.historico as unknown as EventoPedido[]) ?? []), ...eventos] as unknown as Prisma.InputJsonValue,
        },
      });
      if (!count) continue;
      if (muda && para === 'CANCELADO') await this.chamadas.aoCancelarPedido(loja.empresaId, p.id).catch(() => undefined);
      return {};
    }
    throw erroErp(409, 'CONFLICT');
  }

  // Relógio ----------------------------------------------------------------------------------

  async ciclo(agora = new Date()): Promise<void> {
    if (this.rodando) return;
    this.rodando = true;
    try {
      await this.preparar();
      await this.procurarMudancas(agora);
      // Uma loja que demora a responder não segura o mapa e as chamadas das outras.
      void this.enviarPendentes(agora).catch((e) => this.log.error(`Envio dos avisos: ${(e as Error).message}`));
      if (agora.getTime() - this.ultimaFaxina > 3_600_000) {
        this.ultimaFaxina = agora.getTime();
        const limite = new Date(agora.getTime() - DIAS_REGISTRO_FARMAERP * DIA_MS);
        await this.prisma.chamadaFarmaerp.deleteMany({ where: { criadoEm: { lt: limite } } });
        await this.prisma.envioFarmaerp.deleteMany({ where: { criadoEm: { lt: limite } } });
      }
    } catch (e) {
      this.log.error(`Falha no relógio do FarmaERP: ${(e as Error).message}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Entregas novas: procura o endereço no mapa (fora da requisição, que não pode demorar) e chama o entregador. */
  async preparar(): Promise<number> {
    const novas = await this.prisma.pedidoErpEntrega.findMany({ where: { origem: 'FARMAERP', preparadoEm: null }, orderBy: { criadoEm: 'asc' }, take: 5 });
    for (const l of novas) {
      const { count } = await this.prisma.pedidoErpEntrega.updateMany({ where: { id: l.id, preparadoEm: null }, data: { preparadoEm: new Date() } });
      if (!count || l.canceladoEm) continue;
      try {
        const d = l.dados as unknown as PedidoErp;
        const achado = d.ponto ? null : await this.pedidosErp.geocodificar(l.empresaId, d.endereco);
        const ponto = d.ponto ?? (achado ? { lat: achado.lat, lon: achado.lon } : null);
        if (achado) await this.prisma.pedidoErpEntrega.update({ where: { id: l.id }, data: { dados: { ...d, ponto, pontoAproximado: achado.aproximado } as never } });
        const i = await this.prisma.integracaoFarmaerp.findUnique({ where: { empresaId: l.empresaId }, select: { chamarAutomatico: true } });
        if (i?.chamarAutomatico && ponto) {
          await this.prisma.pedidoErpEntrega.updateMany({ where: { id: l.id, situacao: 'PENDENTE' }, data: { mensagem: null } });
          await this.pedidosErp.chamarLinha(l.empresaId, l.id, l.codigo, null);
        } else {
          await this.prisma.pedidoErpEntrega.updateMany({
            where: { id: l.id, situacao: 'PENDENTE' },
            data: ponto
              ? { mensagem: 'Esperando a empresa chamar o entregador.', problema: null, problemaDetalhe: null }
              : { mensagem: 'Endereço não achado no mapa: o FarmaERP foi avisado para corrigir. Ou chame à mão e marque o ponto.', problema: 'ADDRESS_NOT_FOUND', problemaDetalhe: null },
          });
        }
      } catch (e) {
        this.log.warn(`Entrega ${l.codigo} do FarmaERP: ${(e as Error).message}`);
      }
    }
    return novas.length;
  }

  /** Mudanças das entregas e pedidos novos das lojas com webhook: cada uma vira um aviso na fila, uma vez. */
  async procurarMudancas(agora = new Date()): Promise<number> {
    const lojas = await this.prisma.integracaoFarmaerp.findMany({ where: { chaveHash: { not: null }, filialId: { not: null }, ...(config().farmaerpApiUrl ? {} : { apiUrl: { not: null } }) }, select: { id: true, empresaId: true, pedidosDesde: true } });
    let n = 0;
    for (const loja of lojas) {
      const entregas = await this.prisma.pedidoErpEntrega.findMany({
        // `webhook_estado` é "situação|romaneio|entregador" (ou só a situação, gravado antes da versão 2).
        where: { empresaId: loja.empresaId, origem: 'FARMAERP', criadoEm: { gte: new Date(agora.getTime() - DIAS_ACOMPANHAR * DIA_MS) }, OR: [{ webhookEstado: null }, { AND: STATUS_FINAIS_FARMAERP.map((s) => ({ NOT: { webhookEstado: { startsWith: s } } })) }] },
        take: 300,
      });
      for (const l of entregas) {
        n += await this.avisarProblema(loja.id, l, agora);
        const estado = await this.estado(l);
        const status = statusParaFarmaerp(estado);
        if (!status) continue;
        const romaneio = romaneioParaFarmaerp(estado);
        const novo = estadoDoAviso(status, romaneio);
        if (novo === l.webhookEstado) continue;
        await this.prisma.$transaction(async (tx) => {
          const { count } = await tx.pedidoErpEntrega.updateMany({ where: { id: l.id, webhookEstado: l.webhookEstado }, data: { webhookEstado: novo } });
          if (!count) return;
          const corpo = { event: 'delivery.status', delivery_id: l.externoId, status: status as StatusEntregaFarmaerp, at: new Date().toISOString(), ...(romaneio ? { route: romaneio } : {}) };
          await tx.envioFarmaerp.updateMany({ where: { integracaoId: loja.id, evento: 'delivery.status', enviadoEm: null, falhouEm: null, corpo: { contains: `"delivery_id":"${l.externoId}"` } }, data: { falhouEm: agora, ultimoErro: 'Trocado por uma situação mais nova.' } });
          await tx.envioFarmaerp.create({ data: { integracaoId: loja.id, evento: 'delivery.status', corpo: JSON.stringify(corpo), proximaEm: agora } });
          n++;
        });
      }
      if (!loja.pedidosDesde) continue;
      // Pedido que acabou de descer (aceito no Flow, sem alteração esperando o cliente; ou aceito e já cancelado), mexido no último dia:
      // ligar o webhook depois não manda o passado. O FarmaERP também busca sozinho a cada 2 minutos.
      const ontem = new Date(agora.getTime() - DIA_MS);
      const pedidos = await this.prisma.pedido.findMany({
        where: { empresaId: loja.empresaId, criadoEm: { gte: loja.pedidosDesde }, atualizadoEm: { gte: ontem }, erpAvisadoEm: null, OR: [{ situacao: { in: [...SITUACOES_LIBERADAS_FARMAERP] }, propostaEm: null }, { situacao: 'CANCELADO', aceitoEm: { not: null } }] },
        orderBy: { criadoEm: 'asc' },
        take: 100,
        select: { id: true, numero: true },
      });
      for (const p of pedidos) {
        await this.prisma.$transaction(async (tx) => {
          const { count } = await tx.pedido.updateMany({ where: { id: p.id, erpAvisadoEm: null }, data: { erpAvisadoEm: agora } });
          if (!count) return;
          await tx.envioFarmaerp.create({ data: { integracaoId: loja.id, evento: 'order.created', corpo: JSON.stringify({ event: 'order.created', order_id: String(p.numero) }), proximaEm: agora } });
          n++;
        });
      }
    }
    return n;
  }

  /**
   * `delivery.problem`: a entrega parou antes da chamada (endereço não achado, loja sem ponto de partida,
   * chamada recusada), com quem corrige e como; e `problem: null` quando voltou a andar. Cada problema vai uma
   * vez; o mesmo problema de novo (endereço corrigido que o mapa também não achou) vai de novo.
   */
  private async avisarProblema(integracaoId: string, l: { id: string; externoId: string | null; codigo: string; problema: string | null; problemaDetalhe: string | null; problemaAvisado: string | null; chamadaId: string | null; canceladoEm: Date | null; preparadoEm: Date | null; situacao: string }, agora: Date): Promise<number> {
    // Ainda procurando no mapa (entrega nova ou endereço corrigido): espera o resultado.
    if (!l.preparadoEm && !l.canceladoEm) return 0;
    const atual = problemaAtualFarmaerp(l);
    let novo: string;
    if (atual) {
      if (l.problemaAvisado === atual) return 0;
      novo = atual;
    } else {
      // Cancelada: o delivery.status cancelled já diz tudo.
      if (!l.problemaAvisado || l.problemaAvisado === '-' || l.canceladoEm) return 0;
      novo = '-';
    }
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.pedidoErpEntrega.updateMany({ where: { id: l.id, problemaAvisado: l.problemaAvisado }, data: { problemaAvisado: novo } });
      if (!count) return 0;
      const corpo = { event: 'delivery.problem', delivery_id: l.externoId, flow_id: l.codigo, problem: atual ? problemaParaFarmaerp(atual, l.problemaDetalhe) : null, at: agora.toISOString() };
      await tx.envioFarmaerp.updateMany({ where: { integracaoId, evento: 'delivery.problem', enviadoEm: null, falhouEm: null, corpo: { contains: `"delivery_id":"${l.externoId}"` } }, data: { falhouEm: agora, ultimoErro: 'Trocado por um aviso mais novo.' } });
      await tx.envioFarmaerp.create({ data: { integracaoId, evento: 'delivery.problem', corpo: JSON.stringify(corpo), proximaEm: agora } });
      return 1;
    });
  }

  /**
   * O FarmaERP manda o endereço corrigido (depois do aviso ADDRESS_NOT_FOUND, ou antes da chamada): o Flow
   * procura de novo no mapa e, achando, segue como uma entrega nova. Depois da chamada, 409.
   */
  async corrigirEndereco(loja: LojaFarmaerp, id: string, corpo: unknown): Promise<{ id: string }> {
    const problema = problemaNoEnderecoCorrigidoFarmaerp(corpo);
    if (problema) throw erroErp(422, problema);
    const l = await this.prisma.pedidoErpEntrega.findFirst({ where: { empresaId: loja.empresaId, codigo: id, origem: 'FARMAERP' } });
    if (!l) throw erroErp(404, 'NOT_FOUND');
    if (l.canceladoEm || l.situacao === 'IGNORADO') throw erroErp(409, 'CANCELLED');
    if (l.chamadaId || l.situacao !== 'PENDENTE') throw erroErp(409, 'ALREADY_ASSIGNED');
    const endereco = ((corpo as { address: string }).address).trim();
    const d = l.dados as unknown as PedidoErp;
    const { count } = await this.prisma.pedidoErpEntrega.updateMany({
      where: { id: l.id, atualizadoEm: l.atualizadoEm, situacao: 'PENDENTE', chamadaId: null },
      // Sem `ponto` e sem `preparado_em`: o relógio procura no mapa de novo e chama, como na entrega nova.
      data: {
        dados: { ...d, endereco, ponto: null } as never,
        preparadoEm: null,
        problema: null,
        problemaDetalhe: null,
        // "X*": o último aviso foi X, mas o resultado da correção ainda não foi dito; o mesmo problema vai de novo.
        ...(l.problemaAvisado && l.problemaAvisado !== '-' && !l.problemaAvisado.endsWith('*') ? { problemaAvisado: `${l.problemaAvisado}*` } : {}),
        mensagem: 'Endereço corrigido pelo FarmaERP: procurando no mapa…',
      },
    });
    if (!count) throw erroErp(409, 'CONFLICT');
    await this.auditoria.registrar({ empresaId: loja.empresaId, usuarioId: null, acao: 'farmaerp.entrega.endereco', entidade: 'PedidoErpEntrega', entidadeId: l.id, detalhes: { codigo: l.codigo } });
    return { id: l.codigo };
  }

  async enviarPendentes(agora = new Date()): Promise<number> {
    if (this.enviando) return 0;
    this.enviando = true;
    try {
      const vencido = { enviadoEm: null, falhouEm: null, proximaEm: { lte: agora } };
      const lojas = await this.prisma.envioFarmaerp.groupBy({ by: ['integracaoId'], where: vencido, take: 50, orderBy: { integracaoId: 'asc' } });
      let n = 0;
      // Lojas em paralelo; dentro da loja, os mais antigos primeiro.
      await Promise.all(
        lojas.map(async ({ integracaoId }) => {
          const ids = await this.prisma.envioFarmaerp.findMany({ where: { ...vencido, integracaoId }, orderBy: { criadoEm: 'asc' }, take: AVISOS_POR_LOJA, select: { id: true } });
          for (const { id } of ids) {
            n++;
            await this.enviar(id, agora).catch((e) => this.log.warn(`Aviso ${id}: ${(e as Error).message}`));
          }
        }),
      );
      return n;
    } finally {
      this.enviando = false;
    }
  }

  private async enviar(id: string, agora: Date): Promise<void> {
    const e = await this.prisma.envioFarmaerp.findUnique({ where: { id }, include: { integracao: true } });
    if (!e || e.enviadoEm || e.falhouEm) return;
    const { count } = await this.prisma.envioFarmaerp.updateMany({ where: { id, proximaEm: e.proximaEm, enviadoEm: null, falhouEm: null }, data: { proximaEm: new Date(agora.getTime() + 2 * 60_000) } });
    if (!count) return;
    const { integracao: i } = e;
    let status: number | null = null;
    let erro: string | null = null;
    // O endereço da própria empresa vale mais que o da plataforma.
    const apiUrl = i.apiUrl ?? config().farmaerpApiUrl;
    if (!i.chaveCifrada || !apiUrl || !i.filialId) erro = 'A loja não tem mais chave ou endereço do FarmaERP.';
    else {
      try {
        const url = urlDoWebhookFarmaerp(apiUrl, i.filialId);
        const r = await this.postar(url, e.corpo, decifrar(i.chaveCifrada, config().chaveCriptografia));
        status = r.status;
        if (status >= 300 && status < 400) erro = erroDeRedirecionamentoFarmaerp(status, r.destino, url);
        else if (status < 200 || status >= 300) erro = `O FarmaERP respondeu ${status}.`;
      } catch (x) {
        erro = (x as Error).message.slice(0, 300);
      }
    }
    const tentativas = e.tentativas + 1;
    if (!erro) {
      await this.prisma.envioFarmaerp.update({ where: { id }, data: { tentativas, enviadoEm: new Date(), ultimoStatus: status, ultimoErro: null } });
      return;
    }
    const espera = i.chaveCifrada ? esperaDoWebhookFarmaerp(tentativas, e.criadoEm, new Date()) : null;
    await this.prisma.envioFarmaerp.update({ where: { id }, data: { tentativas, ultimoStatus: status, ultimoErro: erro, ...(espera === null ? { falhouEm: new Date() } : { proximaEm: new Date(Date.now() + espera) }) } });
  }

  /** Só HTTPS público (o DNS não pode cair em rede interna), sem seguir redirecionamento, 10 s. */
  private async postar(url: string, corpo: string, chave: string): Promise<{ status: number; destino: string | null }> {
    await conferirDestinoFarmaerp(url);
    const momento = Math.floor(Date.now() / 1000);
    const r = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(ESPERA_RESPOSTA_MS),
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Flow-FarmaERP/1', 'X-Flow-Timestamp': String(momento), 'X-Flow-Signature': assinaturaFarmaerp(chave, momento, corpo) },
      body: corpo,
    });
    await r.arrayBuffer().catch(() => undefined);
    return { status: r.status, destino: r.headers.get('location') };
  }
}
