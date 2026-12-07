import { randomBytes } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, HttpException, HttpStatus, Injectable, NotFoundException, Param, Post, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { IsArray, IsBoolean, IsDateString, IsInt, IsNumber, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  caminhoLogoDaLoja,
  cpfDoCliente,
  documentoDoTomador,
  MENSAGEM_CPF_OBRIGATORIO,
  categoriasDoCatalogo,
  descontarReservas,
  reservasDosPedidos,
  SITUACOES_QUE_RESERVAM,
  clientePodeCancelar,
  clientePodeConfirmar,
  LIMITE_MOTIVO_CANCELAMENTO,
  diferencasDaPropostaPedido,
  itensDaProposta,
  totaisDaProposta,
  type EventoPedido,
  type PropostaPedido,
  type PropostaPublica,
  CONFIG_PEDIDOS_PADRAO,
  conferirCarrinho,
  agendamentoDoPedido,
  chaveDoEnderecoDoCliente,
  chaveDoLocal,
  enderecosParaEscolher,
  faixasDeAgendamento,
  localConfirmado,
  minutosDoFuso,
  type ConferenciaDoEndereco,
  type EntregaAnterior,
  horarioVazio,
  lojaAberta,
  modalidadesPermitidas,
  normalizarCelular,
  localizacaoLimpa,
  normalizarCep,
  observacaoLimpa,
  telefoneDaLoja,
  problemaNoPedido,
  situacaoDoCatalogo,
  textoProximaAbertura,
  totaisDoPedido,
  type CatalogoPublico,
  type CotacaoEntrega,
  cobraPorDistancia,
  problemaNoEndereco,
  problemaNaLocalizacaoExigida,
  taxaDaModalidade,
  formatarCentavos,
  type ConfigPedidos,
  type EnderecoPedido,
  type FaixaAgendamento,
  type FormaPagamento,
  type HorarioFuncionamento,
  type ItemCarrinho,
  type ItemCatalogo,
  type ItemConferido,
  type ModalidadeEntrega,
  type NovoPedido,
  type PedidoCriado,
  type PedidoPublico,
  type RecusaPorMudanca,
  type SituacaoPedido,
} from '@etiquetas/shared';
import { empresaBloqueada } from '../auth/acesso-empresa';
import { ClientesFarmaerpService } from '../farmaerp/clientes';
import { Publico } from '../auth/decorators';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { config } from '../config';
import { agoraNoFuso } from '../consultas/consultas.service';
import { cifrar, sha256 } from '../cripto';
import { PrismaService } from '../prisma/prisma.service';
import { horaLocal } from '../telas/hora';
import { CepService } from './cep';
import { RastreioService } from '../entregas/rastreio';
import { ChamadasService } from '../entregas/chamadas';
import { estadoDe } from './painel';

/** Um mesmo aparelho, numa mesma loja, por hora: acima disso é brincadeira ou robô. */
export const MAX_PEDIDOS_POR_ORIGEM_HORA = 10;
const CODIGO = /^[A-Za-z0-9_-]{8,64}$/;

/** Taxa de cada modalidade para este endereço: pela distância (com o acréscimo) ou fixa. */
export async function cotarEntrega(chamadas: ChamadasService, empresaId: string, cfg: ConfigPedidos, permitidas: ModalidadeEntrega[], endereco: EnderecoPedido, quandoAgendada: string | null = null): Promise<CotacaoEntrega> {
  const precisa = permitidas.some((m) => cobraPorDistancia(cfg.taxaPorDistancia, m));
  const t = precisa ? await chamadas.taxaAteOCliente(empresaId, endereco) : { medida: 'SEM_PONTO' as const, metros: null, taxaCentavos: null };
  // Agendada: os adicionais por horário valem na hora da entrega, não agora.
  const a = quandoAgendada && permitidas.includes('AGENDADA') && cobraPorDistancia(cfg.taxaPorDistancia, 'AGENDADA') ? await chamadas.taxaAteOCliente(empresaId, endereco, quandoAgendada) : t;
  return { medida: t.medida, metros: t.metros, modalidades: permitidas.map((m) => ({ modalidade: m, precoCentavos: taxaDaModalidade(cfg.modalidades, cfg.taxaPorDistancia, m, (m === 'AGENDADA' ? a : t).taxaCentavos) })) };
}

/**
 * Taxa do pedido calculada no servidor. Pela distância, confere com a que o cliente viu
 * (`taxaVistaCentavos`): diferente, 409 para ele conferir. Sem o campo (página aberta antes da
 * mudança, app antigo), recusa: ninguém viu a taxa, e o total gravado não pode ser surpresa.
 */
export async function taxaDoPedido(chamadas: ChamadasService, empresaId: string, cfg: ConfigPedidos, p: Pick<NovoPedido, 'modalidade' | 'endereco' | 'taxaVistaCentavos'>, semTaxaVista: string, quando: string | null = null): Promise<number> {
  if (!cobraPorDistancia(cfg.taxaPorDistancia, p.modalidade) || !p.endereco || problemaNoEndereco(p.endereco)) return cfg.modalidades[p.modalidade]?.precoCentavos ?? 0;
  if (p.taxaVistaCentavos === undefined || p.taxaVistaCentavos === null) throw new ConflictException(semTaxaVista);
  const { taxaCentavos } = await chamadas.taxaAteOCliente(empresaId, p.endereco, quando);
  const taxa = taxaDaModalidade(cfg.modalidades, cfg.taxaPorDistancia, p.modalidade, taxaCentavos);
  if (p.taxaVistaCentavos !== taxa) {
    throw new ConflictException({ message: `A taxa de entrega para este endereço agora é ${formatarCentavos(taxa)}. Confira e envie de novo.`, taxaCentavos: taxa });
  }
  return taxa;
}

class NovoPedidoDto implements NovoPedido {
  @IsArray()
  itens: ItemCarrinho[];

  @IsString()
  @MaxLength(200)
  nome: string;

  @IsString()
  @MaxLength(40)
  telefone: string;

  @IsString()
  modalidade: ModalidadeEntrega;

  @IsOptional()
  @IsObject()
  endereco: EnderecoPedido | null;

  @IsOptional()
  @IsObject()
  agendamento: FaixaAgendamento | null;

  @IsString()
  pagamento: FormaPagamento;

  @IsOptional()
  @IsInt({ message: 'Valor do troco inválido.' })
  trocoParaCentavos: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observacao: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  documento?: string | null;

  @IsOptional()
  @IsInt()
  taxaVistaCentavos?: number;
}

class EnderecosDoClienteDto {
  @IsString()
  @MaxLength(20)
  cpf: string;
}

class CotacaoDto {
  @IsObject()
  endereco: EnderecoPedido;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  documento?: string | null;

  @IsOptional()
  @IsObject()
  agendamento?: FaixaAgendamento | null;
}

class EnderecoEscolhidoDto {
  @IsObject()
  endereco: EnderecoPedido;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  documento?: string | null;
}

class PontoDto {
  @IsNumber()
  latitude: number;

  @IsNumber()
  longitude: number;
}

class CancelarPeloClienteDto {
  @IsOptional()
  @IsString()
  @MaxLength(LIMITE_MOTIVO_CANCELAMENTO)
  motivo?: string;
}

class RespostaPropostaDto {
  @IsDateString({}, { message: 'Abra o pedido de novo.' })
  versao: string;

  @IsBoolean()
  aceita: boolean;
}

const escaparHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Endereço público do site: o configurado, senão o que o nginx repassou (Host e protocolo originais). */
function origemDaRequisicao(req: Request): string {
  const publica = config().urlPublica;
  if (publica) return publica;
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
  return `${req.protocol}://${host}`;
}

const t = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Só os campos conhecidos, aparados: o que o navegador mandar a mais não vai para o banco. */
export function enderecoLimpo(e: EnderecoPedido): EnderecoPedido {
  return { cep: normalizarCep(e.cep) ?? '', rua: t(e.rua, 120), numero: e.semNumero ? '' : t(e.numero, 10), semNumero: e.semNumero === true, complemento: t(e.complemento, 80), bairro: t(e.bairro, 80), cidade: t(e.cidade, 80), uf: t(e.uf, 2).toUpperCase(), localizacao: localizacaoLimpa(e.localizacao) };
}

/** O ponto pode ser o guardado de outro pedido do mesmo CPF: não vai para a página pública. */
function semPonto(e: EnderecoPedido | null): EnderecoPedido | null {
  if (!e) return null;
  const { localizacao: _ponto, ...resto } = e;
  return resto;
}

export function momento(agora: Date) {
  const fuso = config().fusoHorario;
  const hoje = agoraNoFuso(agora, fuso).data;
  return { hoje, hora: horaLocal(agora, fuso), diaSemana: new Date(`${hoje}T12:00:00Z`).getUTCDay() };
}

const SELECAO_LOJA = {
  empresaId: true,
  ativo: true,
  config: true,
  itens: true,
  dadosEm: true,
  validadeMinutos: true,
  quantidadeItens: true,
  codigoLink: true,
  logoEm: true,
  empresa: { select: { razaoSocial: true, nomeFantasia: true, ativa: true, statusAssinatura: true, horarioFuncionamento: true } },
} satisfies Prisma.ConfiguracaoPedidosSelect;

const logoDe = (c: { codigoLink: string; logoEm: Date | null } | null | undefined) => (c?.logoEm ? caminhoLogoDaLoja(c.codigoLink, c.logoEm.getTime()) : null);

/** O estoque da cópia menos o que está em pedidos ainda não lançados no ERP. */
export async function catalogoComReservas(db: Pick<PrismaService, 'pedido'>, empresaId: string, itens: ItemCatalogo[]): Promise<ItemCatalogo[]> {
  if (!itens.some((i) => i.estoque !== undefined)) return itens;
  const abertos = await db.pedido.findMany({ where: { empresaId, situacao: { in: [...SITUACOES_QUE_RESERVAM] } }, select: { itens: true } });
  return descontarReservas(itens, reservasDosPedidos(abertos.map((p) => ({ itens: p.itens as unknown as ItemConferido[] }))));
}

export function recusaPorMudanca(mudancas: RecusaPorMudanca['mudancas'], itens: ItemConferido[]): never {
  const corpo: RecusaPorMudanca & { message: string; statusCode: number } = { statusCode: 409, message: 'Alguns produtos mudaram desde que você os escolheu. Confira e envie de novo.', mudancas, itens };
  throw new ConflictException(corpo);
}

type Loja = Prisma.ConfiguracaoPedidosGetPayload<{ select: typeof SELECAO_LOJA }>;

@Injectable()
export class LojaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly ceps: CepService,
    private readonly rastreio: RastreioService,
    private readonly chamadas: ChamadasService,
    private readonly clientesFarmaerp: ClientesFarmaerpService,
  ) {}

  /** O link que não existe e o catálogo fora do ar respondem diferente: o primeiro pode ser um link digitado errado. */
  private async loja(codigo: string, agora: Date) {
    const l = CODIGO.test(codigo) ? await this.prisma.configuracaoPedidos.findUnique({ where: { codigoLink: codigo }, select: SELECAO_LOJA }) : null;
    if (!l) throw new NotFoundException('Este link de pedidos não existe. Peça o link certo para a loja.');
    if (empresaBloqueada(l.empresa) || situacaoDoCatalogo(l, agora) !== 'NO_AR') throw new ServiceUnavailableException('O catálogo desta loja está indisponível no momento. Tente mais tarde.');
    return l;
  }

  private contexto(l: Loja, agora: Date) {
    const cfg: ConfigPedidos = { ...CONFIG_PEDIDOS_PADRAO, ...(l.config as unknown as ConfigPedidos) };
    const horario = (l.empresa.horarioFuncionamento as HorarioFuncionamento | null) ?? horarioVazio();
    const { hoje, hora, diaSemana } = momento(agora);
    const aberta = lojaAberta(horario, diaSemana, hora);
    const faixas = cfg.modalidades.AGENDADA.ativa ? faixasDeAgendamento(horario, hoje, hora, cfg.agendamento) : [];
    return { cfg, horario, hoje, hora, diaSemana, aberta, faixas };
  }

  /** A empresa emite NFS-e dos pedidos sozinha: aí vale pedir o CPF/CNPJ na loja. */
  private async emiteNota(empresaId: string): Promise<boolean> {
    const e = await this.prisma.emissorNfse.findUnique({ where: { empresaId }, select: { automatico: true } });
    return !!(e?.automatico as { pedidos?: boolean } | null)?.pedidos;
  }

  async catalogo(codigo: string, agora = new Date()): Promise<CatalogoPublico> {
    const l = await this.loja(codigo, agora);
    const { cfg, horario, hoje, hora, diaSemana, aberta, faixas } = this.contexto(l, agora);
    // O código de barras só serve para a foto e para a folha da loja.
    const itens = (await catalogoComReservas(this.prisma, l.empresaId, l.itens as unknown as ItemCatalogo[])).map(({ codigoBarras: _cb, ...i }) => i);
    // Agendada sem nenhuma faixa livre seria uma opção que não dá para escolher.
    const permitidas = modalidadesPermitidas(cfg.modalidades, aberta).filter((m) => m !== 'AGENDADA' || faixas.length > 0);
    return {
      empresa: l.empresa.nomeFantasia || l.empresa.razaoSocial,
      logo: logoDe(l),
      mensagem: cfg.mensagem,
      aberta,
      abreEm: aberta ? null : textoProximaAbertura(horario, diaSemana, hora),
      hoje,
      modalidades: permitidas.map((m) => ({ modalidade: m, precoCentavos: cfg.modalidades[m].precoCentavos })),
      ...(permitidas.some((m) => cobraPorDistancia(cfg.taxaPorDistancia, m)) ? { taxaPorDistancia: true } : {}),
      enderecoRetirada: permitidas.includes('RETIRADA') ? cfg.enderecoRetirada : null,
      localRetirada: permitidas.includes('RETIRADA') ? (cfg.localRetirada ?? null) : null,
      ...(cfg.somenteLocalizacao ? { somenteLocalizacao: true } : {}),
      whatsappLoja: telefoneDaLoja(cfg.whatsappLoja ?? ''),
      pedeDocumento: await this.emiteNota(l.empresaId),
      ...((await this.clientesFarmaerp.pedidosDescem(l.empresaId)) ? { pedeCpf: true } : {}),
      mapa: this.chamadas.mapa(),
      faixas: permitidas.includes('AGENDADA') ? faixas : [],
      pedidoMinimoCentavos: cfg.pedidoMinimoCentavos,
      itens,
      categorias: categoriasDoCatalogo(itens),
      dadosEm: l.dadosEm!.toISOString(),
    };
  }

  /** Pública como as imagens das telas: o `<img>` não manda token, e o endereço muda a cada envio. */
  /**
   * A página que o WhatsApp (e outros) lê para montar a prévia do link: o site é montado no navegador,
   * e esses robôs não rodam JavaScript. Só o que já é público no link: nome, mensagem e logomarca.
   */
  async previa(tipo: 'loja' | 'pedido', codigo: string, origem: string): Promise<{ status: number; html: string }> {
    let titulo = 'Pedidos';
    let descricao = 'Faça seu pedido pelo celular.';
    let logo: string | null = null;
    let status = 200;
    if (tipo === 'loja') {
      const l = CODIGO.test(codigo) ? await this.prisma.configuracaoPedidos.findUnique({ where: { codigoLink: codigo }, select: { config: true, codigoLink: true, logoEm: true, empresa: { select: { razaoSocial: true, nomeFantasia: true } } } }) : null;
      if (l) {
        titulo = l.empresa.nomeFantasia || l.empresa.razaoSocial;
        descricao = (l.config as unknown as ConfigPedidos | null)?.mensagem?.trim() || `Faça seu pedido na ${titulo} pelo celular.`;
        logo = logoDe(l);
      } else status = 404;
    } else {
      const ped = CODIGO.test(codigo)
        ? await this.prisma.pedido.findUnique({ where: { codigoHash: sha256(codigo) }, select: { numero: true, empresa: { select: { razaoSocial: true, nomeFantasia: true, configuracaoPedidos: { select: { codigoLink: true, logoEm: true } } } } } })
        : null;
      if (ped) {
        const empresa = ped.empresa.nomeFantasia || ped.empresa.razaoSocial;
        // Nada do cliente na prévia: o link pode ser encaminhado.
        titulo = `Pedido nº ${ped.numero} – ${empresa}`;
        descricao = `Acompanhe o seu pedido na ${empresa}.`;
        logo = logoDe(ped.empresa.configuracaoPedidos);
      } else status = 404;
    }
    const e = escaparHtml;
    const url = `${origem}/loja/${tipo === 'pedido' ? 'pedido/' : ''}${encodeURIComponent(codigo)}`;
    const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>${e(titulo)}</title>
<meta name="description" content="${e(descricao)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${e(titulo)}">
<meta property="og:title" content="${e(titulo)}">
<meta property="og:description" content="${e(descricao)}">
<meta property="og:url" content="${e(url)}">
${logo ? `<meta property="og:image" content="${e(origem + logo)}">\n` : ''}<meta name="twitter:card" content="summary">
</head><body><h1>${e(titulo)}</h1><p>${e(descricao)}</p><p><a href="${e(url)}">Abrir</a></p></body></html>`;
    return { status, html };
  }

  async logo(codigo: string) {
    const l = CODIGO.test(codigo) ? await this.prisma.configuracaoPedidos.findUnique({ where: { codigoLink: codigo }, select: { logo: true, logoMime: true } }) : null;
    if (!l?.logo || !l.logoMime) throw new NotFoundException('Sem logomarca.');
    return { mime: l.logoMime, bytes: Buffer.from(l.logo) };
  }

  async cep(codigo: string, cep: string) {
    await this.loja(codigo, new Date());
    const normalizado = normalizarCep(cep);
    if (!normalizado) throw new BadRequestException('CEP inválido.');
    return this.ceps.consultar(normalizado);
  }

  /** A taxa de cada forma de entrega para o endereço que o cliente digitou. */
  async cotacao(codigo: string, endereco: EnderecoPedido, agora = new Date(), documento: string | null = null, agendamento: FaixaAgendamento | null = null): Promise<CotacaoEntrega> {
    const l = await this.loja(codigo, agora);
    const { cfg, aberta, faixas } = this.contexto(l, agora);
    const limpo = enderecoLimpo(endereco);
    const problema = problemaNoEndereco(limpo) ?? problemaNaLocalizacaoExigida(cfg.somenteLocalizacao, 'ENTREGA', limpo);
    if (problema) throw new BadRequestException(problema);
    const permitidas = modalidadesPermitidas(cfg.modalidades, aberta).filter((m) => m !== 'AGENDADA' || faixas.length > 0);
    const faixa = faixas.find((f) => f.data === agendamento?.data && f.inicio === agendamento?.inicio) ?? null;
    return cotarEntrega(this.chamadas, l.empresaId, cfg, permitidas, await this.comPontoConhecido(l.empresaId, documento, limpo), this.quandoAgendada('AGENDADA', faixa, agora));
  }

  /** A hora da coleta do pedido agendado, para os adicionais por horário. */
  private quandoAgendada(modalidade: ModalidadeEntrega, agendamento: FaixaAgendamento | null, agora: Date): string | null {
    return agendamentoDoPedido({ modalidade, agendamento }, agora, minutosDoFuso(agora, config().fusoHorario));
  }

  /** O local já recebeu um pedido deste documento, concluído e sem ocorrência (o mais novo decide). */
  private async localConhecido(empresaId: string, documento: string | null, e: EnderecoPedido): Promise<EntregaAnterior | null> {
    const doc = documento ? documentoDoTomador(documento) : null;
    if (!doc) return null;
    const chave = chaveDoLocal(e);
    const pedidos = await this.prisma.pedido.findMany({
      where: { empresaId, clienteDocumento: doc, situacao: { in: ['CONCLUIDO', 'CANCELADO'] }, endereco: { not: Prisma.DbNull } },
      orderBy: { criadoEm: 'desc' },
      take: 30,
      select: { id: true, situacao: true, endereco: true, clienteTelefone: true, criadoEm: true, atualizadoEm: true },
    });
    const anteriores: EntregaAnterior[] = [];
    for (const p of pedidos) {
      const x = p.endereco as unknown as EnderecoPedido;
      if (chaveDoLocal(x) !== chave || (e.semNumero && e.bairro && x.bairro && chaveDoEnderecoDoCliente({ ...x, complemento: '' }) !== chaveDoEnderecoDoCliente({ ...e, complemento: '' }))) continue;
      // Pela chamada do pedido ou, quando a entrega veio do caixa do FarmaERP (sem ligação com o pedido), pelo telefone no mesmo período.
      const fim = new Date(p.atualizadoEm.getTime() + 86_400_000);
      const [oc] = await this.prisma.$queryRaw<{ um: number }[]>`
        SELECT 1 AS um FROM chamadas_entrega c LEFT JOIN paradas_chamada s ON s.chamada_id = c.id
        WHERE c.empresa_id = ${empresaId}::uuid AND (c.ocorrencia IS NOT NULL OR c.devolucao IS NOT NULL)
          AND (c.pedido_id = ${p.id}::uuid OR s.pedido_id = ${p.id}::uuid
            OR (c.pedido_id IS NULL AND (c.destino->>'telefone' = ${p.clienteTelefone} OR s.parada->>'telefone' = ${p.clienteTelefone}) AND c.criado_em BETWEEN ${p.criadoEm} AND ${fim}))
        LIMIT 1`;
      anteriores.push({ concluido: p.situacao === 'CONCLUIDO', ocorrencia: !!oc, localizacao: x.localizacao ?? null });
      if (oc || p.situacao === 'CONCLUIDO') break;
    }
    return localConfirmado(anteriores);
  }

  /** Sem o ponto do cliente, usa o da última entrega que deu certo no local. Ele nunca vai para a página. */
  private async comPontoConhecido(empresaId: string, documento: string | null, e: EnderecoPedido): Promise<EnderecoPedido> {
    if (e.localizacao) return e;
    const conhecido = await this.localConhecido(empresaId, documento, e);
    return conhecido?.localizacao ? { ...e, localizacao: conhecido.localizacao } : e;
  }

  /** Depois de escolher o endereço: segue, ou o cliente confirma o pino (e onde o mapa abre). */
  async conferirEndereco(codigo: string, endereco: EnderecoPedido, documento: string | null, agora = new Date()): Promise<ConferenciaDoEndereco> {
    const l = await this.loja(codigo, agora);
    const limpo = enderecoLimpo(endereco);
    const problema = problemaNoEndereco(limpo);
    if (problema) throw new BadRequestException(problema);
    const conhecido = await this.localConhecido(l.empresaId, documento, limpo);
    if (conhecido?.localizacao) return { confirmado: true, ponto: null, origem: null };
    // Sem um ponto confirmado antes, o cliente sempre confere o pino: a busca do mapa pode errar de rua ou de cidade.
    const achado = await this.chamadas.pontoDoEndereco(l.empresaId, limpo);
    const ponto = achado ? { lat: achado.lat, lon: achado.lon } : null;
    const loja = ponto ? null : await this.chamadas.pontoDaLoja(l.empresaId);
    return { confirmado: false, ponto: ponto ?? loja, origem: ponto ? 'ENDERECO' : loja ? 'LOJA' : null };
  }

  /** O endereço do ponto do celular, para o cliente só conferir. */
  async enderecoDoPonto(codigo: string, latitude: number, longitude: number) {
    await this.loja(codigo, new Date());
    const p = localizacaoLimpa({ latitude, longitude, precisaoMetros: 0 });
    if (!p) throw new BadRequestException('Localização inválida.');
    return { endereco: await this.chamadas.enderecoDoPonto({ lat: p.latitude, lon: p.longitude }) };
  }

  /**
   * Endereços do cliente pelo CPF: os dos pedidos dele nesta loja e os cadastrados no
   * FarmaERP (com a integração ligada). Não achou, falhou ou CPF inválido: lista vazia, igual em todos os casos.
   * Só os endereços saem: nome, telefone, e-mail e o ponto no mapa ficam no servidor.
   */
  async enderecosDoCliente(codigo: string, cpf: string, agora = new Date()): Promise<{ enderecos: EnderecoPedido[] }> {
    const l = await this.loja(codigo, agora);
    const documento = documentoDoTomador(cpf);
    if (!documento) return { enderecos: [] };
    const [pedidos, doErp] = await Promise.all([
      this.prisma.pedido.findMany({ where: { empresaId: l.empresaId, clienteDocumento: documento, situacao: { not: 'CANCELADO' }, endereco: { not: Prisma.DbNull } }, orderBy: { criadoEm: 'desc' }, take: 30, select: { endereco: true } }),
      cpfDoCliente(cpf) ? this.clientesFarmaerp.pedidosDescem(l.empresaId).then((sim) => (sim ? this.clientesFarmaerp.enderecos(l.empresaId, documento) : [])) : [],
    ]);
    return { enderecos: enderecosParaEscolher([...pedidos.map((p) => p.endereco as unknown as EnderecoPedido), ...doErp]) };
  }

  async criar(codigo: string, dto: NovoPedidoDto, ip: string, agora = new Date()): Promise<PedidoCriado> {
    const l = await this.loja(codigo, agora);
    const { cfg, aberta, faixas } = this.contexto(l, agora);
    // Antes de qualquer conta: quem dispara pedidos seguidos não chega a consultar estoque.
    const origemHash = sha256(`${l.empresaId}:${ip}`);
    const recentes = await this.prisma.pedido.count({ where: { empresaId: l.empresaId, origemHash, criadoEm: { gte: new Date(agora.getTime() - 3600_000) } } });
    if (recentes >= MAX_PEDIDOS_POR_ORIGEM_HORA) throw new HttpException('Muitos pedidos seguidos deste aparelho. Fale com a loja ou tente mais tarde.', HttpStatus.TOO_MANY_REQUESTS);
    const carrinho: ItemCarrinho[] = (Array.isArray(dto.itens) ? dto.itens : []).map((i) => {
      const observacao = observacaoLimpa((i as { observacao?: unknown })?.observacao);
      return { codigo: String(i?.codigo ?? ''), quantidade: Number(i?.quantidade), precoCentavos: Number(i?.precoCentavos), ...(observacao ? { observacao } : {}) };
    });
    const { itens, mudancas } = conferirCarrinho(carrinho, await catalogoComReservas(this.prisma, l.empresaId, l.itens as unknown as ItemCatalogo[]));
    if (mudancas.length) recusaPorMudanca(mudancas, itens);
    // Antes do ponto conhecido: com a entrega só pela localização, vale o ponto que veio do celular.
    const semLocalizacao = problemaNaLocalizacaoExigida(cfg.somenteLocalizacao, dto.modalidade, dto.endereco ? enderecoLimpo(dto.endereco) : null);
    if (semLocalizacao) throw new BadRequestException(semLocalizacao);
    const pedido: NovoPedido ={ ...dto, itens: carrinho, endereco: dto.endereco && dto.modalidade !== 'RETIRADA' ? await this.comPontoConhecido(l.empresaId, dto.documento ?? null, enderecoLimpo(dto.endereco)) : null, agendamento: dto.agendamento ?? null, trocoParaCentavos: dto.trocoParaCentavos ?? null, observacao: dto.observacao ?? '' };
    const taxa = await taxaDoPedido(this.chamadas, l.empresaId, cfg, pedido, 'A taxa de entrega agora depende do endereço. Atualize a página e confira o total.', this.quandoAgendada(pedido.modalidade, pedido.agendamento, agora));
    const problema = problemaNoPedido(pedido, itens, { modalidades: cfg.modalidades, aberta, faixas, pedidoMinimoCentavos: cfg.pedidoMinimoCentavos, taxaCentavos: taxa });
    if (problema) throw new BadRequestException(problema);
    // Com o FarmaERP, CPF obrigatório (página aberta antes da mudança manda sem): o caixa acha ou cadastra o cliente por ele.
    const pedeCpf = await this.clientesFarmaerp.pedidosDescem(l.empresaId);
    let documento: string | null;
    if (pedeCpf) {
      if (!(dto.documento ?? '').trim()) throw new BadRequestException(MENSAGEM_CPF_OBRIGATORIO);
      documento = cpfDoCliente(dto.documento);
      if (!documento) throw new BadRequestException('CPF inválido. Confira os números.');
    } else {
      documento = (dto.documento ?? '').trim() ? documentoDoTomador(dto.documento) : null;
      if ((dto.documento ?? '').trim() && !documento) throw new BadRequestException('CPF ou CNPJ para a nota fiscal inválido.');
    }
    // Fora da transação: a busca leva até 5 s e não pode prender a linha do número.
    const clienteFarmaerp = pedeCpf && documento ? await this.clientesFarmaerp.buscar(l.empresaId, documento, agora) : null;

    const troco = pedido.pagamento === 'DINHEIRO' ? pedido.trocoParaCentavos : null;
    const totais = totaisDoPedido(itens, taxa, troco);
    const codigoAcompanhamento = randomBytes(16).toString('base64url');
    const numero = await this.prisma.$transaction(async (tx) => {
      // A linha da configuração fica presa até o fim: dois pedidos ao mesmo tempo não pegam o mesmo número.
      const { proximoNumero } = await tx.configuracaoPedidos.update({ where: { empresaId: l.empresaId }, data: { proximoNumero: { increment: 1 } }, select: { proximoNumero: true } });
      const n = proximoNumero - 1;
      // De novo, já com a linha presa: outro pedido que acabou de entrar pode ter levado a última unidade.
      const conferido = conferirCarrinho(carrinho, await catalogoComReservas(tx, l.empresaId, l.itens as unknown as ItemCatalogo[]));
      if (conferido.mudancas.length) recusaPorMudanca(conferido.mudancas, conferido.itens);
      const criado = await tx.pedido.create({
        data: {
          empresaId: l.empresaId,
          numero: n,
          codigoHash: sha256(codigoAcompanhamento),
          codigoCifrado: cifrar(codigoAcompanhamento, config().chaveCriptografia),
          clienteNome: pedido.nome.trim(),
          clienteTelefone: normalizarCelular(pedido.telefone)!,
          clienteDocumento: documento,
          ...(clienteFarmaerp ? { clienteFarmaerp: clienteFarmaerp as unknown as Prisma.InputJsonValue } : {}),
          endereco: pedido.modalidade === 'RETIRADA' ? Prisma.DbNull : (pedido.endereco as unknown as Prisma.InputJsonValue),
          modalidade: pedido.modalidade,
          agendamento: pedido.modalidade === 'AGENDADA' ? (pedido.agendamento as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          pagamento: pedido.pagamento,
          trocoParaCentavos: troco,
          observacao: pedido.observacao.trim(),
          itens: itens as unknown as Prisma.InputJsonValue,
          subtotalCentavos: totais.subtotalCentavos,
          taxaCentavos: totais.taxaCentavos,
          totalCentavos: totais.totalCentavos,
          origemHash,
        },
        select: { id: true },
      });
      await this.auditoria.registrar({ empresaId: l.empresaId, usuarioId: null, acao: 'pedido.criar', entidade: 'Pedido', entidadeId: criado.id, detalhes: { numero: n, totalCentavos: totais.totalCentavos, modalidade: pedido.modalidade } }, tx);
      return n;
    });
    return { numero, codigo: codigoAcompanhamento };
  }

  async acompanhar(codigo: string): Promise<PedidoPublico> {
    const p = CODIGO.test(codigo)
      ? await this.prisma.pedido.findUnique({
          where: { codigoHash: sha256(codigo) },
          include: { empresa: { select: { razaoSocial: true, nomeFantasia: true, configuracaoPedidos: { select: { config: true, ativo: true, codigoLink: true, logoEm: true } } } } },
        })
      : null;
    if (!p) throw new NotFoundException('Pedido não encontrado. Confira o link.');
    const itens = p.itens as unknown as ItemConferido[];
    const cfg = p.empresa.configuracaoPedidos?.config as unknown as ConfigPedidos | undefined;
    const loja = p.empresa.configuracaoPedidos;
    return {
      empresa: p.empresa.nomeFantasia || p.empresa.razaoSocial,
      logo: logoDe(loja),
      codigoLoja: loja?.ativo ? loja.codigoLink : null,
      numero: p.numero,
      situacao: p.situacao as SituacaoPedido,
      separando: p.situacao === 'NOVO' && !!p.separadorId,
      criadoEm: p.criadoEm.toISOString(),
      nome: p.clienteNome,
      telefone: p.clienteTelefone,
      modalidade: p.modalidade as ModalidadeEntrega,
      endereco: p.modalidade === 'RETIRADA' ? null : semPonto(p.endereco as unknown as EnderecoPedido | null),
      enderecoRetirada: p.modalidade === 'RETIRADA' ? (cfg?.enderecoRetirada ?? null) : null,
      localRetirada: p.modalidade === 'RETIRADA' ? (cfg?.localRetirada ?? null) : null,
      whatsappLoja: telefoneDaLoja(cfg?.whatsappLoja ?? ''),
      agendamento: (p.agendamento as unknown as FaixaAgendamento | null) ?? null,
      pagamento: p.pagamento as FormaPagamento,
      trocoParaCentavos: p.trocoParaCentavos,
      observacao: p.observacao,
      itens,
      totais: totaisDoPedido(itens, p.taxaCentavos, p.trocoParaCentavos, p.descontoCentavos),
      proposta: this.propostaPublica(p),
      motivoCancelamento: p.motivoCancelamento,
      entrega: p.modalidade === 'RETIRADA' ? null : await this.rastreio.doPedido(p.id),
    };
  }

  private propostaPublica(p: { proposta: Prisma.JsonValue; propostaEm: Date | null; itens: Prisma.JsonValue; modalidade: string; taxaCentavos: number; descontoCentavos: number; agendamento: Prisma.JsonValue; endereco: Prisma.JsonValue; trocoParaCentavos: number | null }): PropostaPublica | null {
    if (!p.proposta || !p.propostaEm) return null;
    const proposta = p.proposta as unknown as PropostaPedido;
    const estado = estadoDe(p as never);
    return {
      versao: p.propostaEm.toISOString(),
      mensagem: proposta.mensagem,
      diferencas: diferencasDaPropostaPedido(estado, proposta),
      itens: itensDaProposta(estado.itens, proposta),
      modalidade: proposta.modalidade,
      agendamento: proposta.agendamento,
      totais: totaisDaProposta(estado, proposta),
    };
  }

  /**
   * O cliente responde à alteração que a loja propôs. A versão é a data da proposta: se a loja mandou
   * outra no meio do caminho, a resposta não vale para ela.
   */
  async responder(codigo: string, versao: string, aceita: boolean): Promise<PedidoPublico> {
    const p = CODIGO.test(codigo) ? await this.prisma.pedido.findUnique({ where: { codigoHash: sha256(codigo) } }) : null;
    if (!p) throw new NotFoundException('Pedido não encontrado. Confira o link.');
    if (!p.proposta || !p.propostaEm) throw new BadRequestException('Não há alteração esperando a sua resposta.');
    if (p.propostaEm.toISOString() !== versao) throw new ConflictException('A loja mudou a alteração enquanto você decidia. Confira de novo.');
    const proposta = p.proposta as unknown as PropostaPedido;
    const estado = estadoDe(p as never);
    const historico = [...((p.historico as unknown as EventoPedido[]) ?? []), { em: new Date().toISOString(), texto: aceita ? 'O cliente aceitou a alteração' : 'O cliente recusou a alteração', por: null }];
    const resposta = { aceita, em: new Date().toISOString() };
    const mudar = aceita
      ? (() => {
          const itens = itensDaProposta(estado.itens, proposta);
          const totais = totaisDaProposta(estado, proposta);
          return {
            itens: itens as unknown as Prisma.InputJsonValue,
            modalidade: proposta.modalidade,
            agendamento: proposta.modalidade === 'AGENDADA' ? (proposta.agendamento as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
            subtotalCentavos: totais.subtotalCentavos,
            taxaCentavos: totais.taxaCentavos,
            descontoCentavos: totais.descontoCentavos,
            totalCentavos: totais.totalCentavos,
          };
        })()
      : {};
    const { count } = await this.prisma.pedido.updateMany({
      where: { id: p.id, propostaEm: p.propostaEm },
      data: { ...mudar, proposta: Prisma.DbNull, propostaEm: null, respostaProposta: resposta, historico: historico as unknown as Prisma.InputJsonValue },
    });
    if (count === 0) throw new ConflictException('A loja mudou a alteração enquanto você decidia. Confira de novo.');
    await this.auditoria.registrar({ empresaId: p.empresaId, usuarioId: null, acao: aceita ? 'pedido.proposta_aceita' : 'pedido.proposta_recusada', entidade: 'Pedido', entidadeId: p.id, detalhes: { numero: p.numero } });
    // Entregas: nunca atrapalham a resposta.
    if (aceita && (proposta.modalidade !== estado.modalidade || JSON.stringify(proposta.agendamento) !== JSON.stringify(estado.agendamento))) await this.chamadas.aoMudarEntregaDoPedido(p.empresaId, p.id).catch(() => undefined);
    return this.acompanhar(codigo);
  }

  /**
   * O cliente desiste (recebido ou em separação) ou confirma que recebeu (depois de sair para entrega).
   * Só grava se a situação ainda é a que ele viu permitir: se a loja avançou no meio do caminho, recusa.
   */
  async decisaoDoCliente(codigo: string, acao: 'cancelar' | 'confirmar', motivo?: string): Promise<PedidoPublico> {
    const p = CODIGO.test(codigo) ? await this.prisma.pedido.findUnique({ where: { codigoHash: sha256(codigo) }, select: { id: true, empresaId: true, numero: true, situacao: true, historico: true } }) : null;
    if (!p) throw new NotFoundException('Pedido não encontrado. Confira o link.');
    const situacao = p.situacao as SituacaoPedido;
    const cancelar = acao === 'cancelar';
    if (cancelar ? !clientePodeCancelar(situacao) : !clientePodeConfirmar(situacao)) {
      throw new ConflictException(cancelar ? 'O pedido já saiu para entrega ou terminou: para cancelar, fale com a loja.' : 'O pedido ainda não saiu para entrega.');
    }
    const texto = motivo?.trim().slice(0, LIMITE_MOTIVO_CANCELAMENTO) || null;
    const historico = [...((p.historico as unknown as EventoPedido[]) ?? []), { em: new Date().toISOString(), texto: cancelar ? `Cancelado pelo cliente${texto ? `: ${texto}` : ''}` : 'O cliente confirmou o recebimento', por: null }];
    const { count } = await this.prisma.pedido.updateMany({
      where: { id: p.id, situacao },
      data: cancelar
        ? { situacao: 'CANCELADO', motivoCancelamento: texto ? `Cancelado pelo cliente: ${texto}` : 'Cancelado pelo cliente', proposta: Prisma.DbNull, propostaEm: null, historico: historico as unknown as Prisma.InputJsonValue }
        : { situacao: 'CONCLUIDO', historico: historico as unknown as Prisma.InputJsonValue },
    });
    if (count === 0) throw new ConflictException('A loja mudou o pedido enquanto você decidia. Confira de novo.');
    await this.auditoria.registrar({ empresaId: p.empresaId, usuarioId: null, acao: cancelar ? 'pedido.cancelado_cliente' : 'pedido.recebido_cliente', entidade: 'Pedido', entidadeId: p.id, detalhes: { numero: p.numero, de: situacao, ...(texto ? { motivo: texto } : {}) } });
    return this.acompanhar(codigo);
  }
}

/** Tudo público: o cliente da loja não tem login. O que protege é o código aleatório de cada link. */
@Controller('loja')
export class LojaController {
  constructor(private readonly loja: LojaService) {}

  @Get(':codigo/previa')
  @Publico()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async previaLoja(@Param('codigo') codigo: string, @Req() req: Request, @Res() res: Response) {
    const r = await this.loja.previa('loja', codigo, origemDaRequisicao(req));
    res.status(r.status).type('html').setHeader('Cache-Control', 'public, max-age=300').send(r.html);
  }

  @Get('pedido/:codigo/previa')
  @Publico()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async previaPedido(@Param('codigo') codigo: string, @Req() req: Request, @Res() res: Response) {
    const r = await this.loja.previa('pedido', codigo, origemDaRequisicao(req));
    // Sem cache público: a página é do pedido de alguém.
    res.status(r.status).type('html').setHeader('Cache-Control', 'no-store').send(r.html);
  }

  @Get('pedido/:codigo')
  @Publico()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  acompanhar(@Param('codigo') codigo: string) {
    return this.loja.acompanhar(codigo);
  }

  @Post('pedido/:codigo/resposta')
  @Publico()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  responder(@Param('codigo') codigo: string, @Body() dto: RespostaPropostaDto) {
    return this.loja.responder(codigo, dto.versao, dto.aceita);
  }

  @Post('pedido/:codigo/cancelar')
  @Publico()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  cancelar(@Param('codigo') codigo: string, @Body() dto: CancelarPeloClienteDto) {
    return this.loja.decisaoDoCliente(codigo, 'cancelar', dto.motivo);
  }

  @Post('pedido/:codigo/recebido')
  @Publico()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  recebido(@Param('codigo') codigo: string) {
    return this.loja.decisaoDoCliente(codigo, 'confirmar');
  }

  @Get(':codigo')
  @Publico()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  catalogo(@Param('codigo') codigo: string) {
    return this.loja.catalogo(codigo);
  }

  @Get(':codigo/logo')
  @Publico()
  @SkipThrottle()
  async logo(@Param('codigo') codigo: string, @Res() res: Response) {
    const l = await this.loja.logo(codigo);
    res.setHeader('Content-Type', l.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(l.bytes);
  }

  @Get(':codigo/cep/:cep')
  @Publico()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  cep(@Param('codigo') codigo: string, @Param('cep') cep: string) {
    return this.loja.cep(codigo, cep);
  }

  @Post(':codigo/entrega')
  @Publico()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  cotacao(@Param('codigo') codigo: string, @Body() dto: CotacaoDto) {
    return this.loja.cotacao(codigo, dto.endereco, new Date(), dto.documento ?? null, dto.agendamento ?? null);
  }

  @Post(':codigo/cliente/endereco')
  @Publico()
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  conferirEndereco(@Param('codigo') codigo: string, @Body() dto: EnderecoEscolhidoDto) {
    return this.loja.conferirEndereco(codigo, dto.endereco, dto.documento ?? null);
  }

  @Post(':codigo/local')
  @Publico()
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  enderecoDoPonto(@Param('codigo') codigo: string, @Body() dto: PontoDto) {
    return this.loja.enderecoDoPonto(codigo, dto.latitude, dto.longitude);
  }

  @Post(':codigo/cliente/enderecos')
  @Publico()
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  enderecosDoCliente(@Param('codigo') codigo: string, @Body() dto: EnderecosDoClienteDto) {
    return this.loja.enderecosDoCliente(codigo, dto.cpf);
  }

  @Post(':codigo/pedidos')
  @Publico()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  criar(@Param('codigo') codigo: string, @Body() dto: NovoPedidoDto, @Req() req: Request) {
    return this.loja.criar(codigo, dto, req.ip ?? '');
  }
}
