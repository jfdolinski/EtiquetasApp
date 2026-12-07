import { randomBytes } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Post, Put } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import {
  AGENDAMENTO_PADRAO,
  COLUNAS_CATALOGO_FARMAERP,
  COLUNAS_PRODUTO_FARMAERP,
  FONTES_PEDIDOS,
  type FontePedidos,
  type Registro,
  MAX_DESCONTO_VENDEDOR_PERCENTUAL,
  caminhoLogoDaLoja,
  LOGO_LOJA_MAXIMO_BYTES,
  CONFIG_PEDIDOS_PADRAO,
  horarioVazio,
  itensDoCatalogo,
  linhasParaRegistros,
  MODALIDADES_ENTREGA,
  problemaNaConfigPedidos,
  problemaNoHorario,
  problemaNosPrazosPedidos,
  registroBanido,
  situacaoDoCatalogo,
  type CampoDinamico,
  type ColunasCatalogo,
  type ConfigPedidos,
  type ConfiguracaoPedidosResumo,
  type ConsultaParaPedidos,
  type HorarioFuncionamento,
  type ItemCatalogo,
  type ItemConteudoTela,
  type PreviaCatalogo,
  type VinculoCatalogo,
  separacaoVigente,
} from '@etiquetas/shared';
import { empresaBloqueada } from '../auth/acesso-empresa';
import { config } from '../config';
import { EmpresaAtual, RequerPermissao, UsuarioAtual } from '../auth/decorators';
import type { UsuarioRequisicao } from '../auth/usuario-requisicao';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { BanidosService } from '../banidos/banidos.service';
import { ConsultasService } from '../consultas/consultas.service';
import { ProdutosFarmaerpService } from '../farmaerp/produtos';
import { CatalogoService } from '../posts/catalogo.service';
import { pedeParametros } from '../impressao/agendamentos.service';
import { PrismaService } from '../prisma/prisma.service';
import { FotosProdutoTelaService } from '../telas/fotos';
import { codigoParaCatalogo, tipoDaImagem } from '../posts/catalogo.service';

const INTERVALO_VERIFICACAO_MS = 30_000;
const MAX_POR_VERIFICACAO = 20;
/** Empresa bloqueada não consulta o banco dela; volta a tentar de tempos em tempos. */
const ESPERA_BLOQUEADA_MS = 10 * 60_000;
/** A consulta pode trazer mais linhas que produtos: sem estoque, sem preço, repetidos. */
const LIMITE_LINHAS_CATALOGO = 20_000;
const ITENS_NA_PREVIA = 30;

class SalvarConfiguracaoPedidosDto {
  @IsBoolean()
  ativo: boolean;

  @IsOptional()
  @IsIn(FONTES_PEDIDOS, { message: 'Fonte dos produtos inválida.' })
  fonte?: FontePedidos;

  @ValidateIf((o: SalvarConfiguracaoPedidosDto) => o.fonte !== 'FARMAERP')
  @IsUUID('all', { message: 'Escolha a consulta.' })
  consultaId: string;

  @IsObject()
  config: ConfigPedidos;

  @IsInt()
  intervaloMinutos: number;

  @IsInt()
  validadeMinutos: number;

  @IsArray()
  horario: HorarioFuncionamento;
}

class LogoDto {
  /** Data URL; o tamanho de verdade é conferido nos bytes. */
  @IsString()
  @MaxLength(1_500_000, { message: 'A logomarca pode ter até 1 MB.' })
  dados: string;
}

class PreviaCatalogoDto {
  @IsOptional()
  @IsIn(FONTES_PEDIDOS, { message: 'Fonte dos produtos inválida.' })
  fonte?: FontePedidos;

  @ValidateIf((o: PreviaCatalogoDto) => o.fonte !== 'FARMAERP')
  @IsUUID('all', { message: 'Escolha a consulta.' })
  consultaId: string;

  @IsOptional()
  @IsObject()
  colunas?: Partial<ColunasCatalogo> & { dadosDoCatalogo?: boolean };
}

const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const coluna = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null);

/** Só os campos conhecidos: o JSON do navegador não decide o que fica guardado. */
function configLimpa(c: Partial<ConfigPedidos>): ConfigPedidos {
  const modalidades = Object.fromEntries(
    MODALIDADES_ENTREGA.map((m) => {
      const x = (c.modalidades ?? {})[m] as Partial<ConfigPedidos['modalidades'][typeof m]> | undefined;
      return [m, { ativa: x?.ativa === true, precoCentavos: x?.precoCentavos as number }];
    }),
  ) as ConfigPedidos['modalidades'];
  return {
    colunaCodigo: coluna(c.colunaCodigo) ?? '',
    colunaNome: coluna(c.colunaNome) ?? '',
    colunaPreco: coluna(c.colunaPreco) ?? '',
    colunaPrecoDe: coluna(c.colunaPrecoDe),
    colunaUnidade: coluna(c.colunaUnidade),
    colunaCategoria: coluna(c.colunaCategoria),
    colunaEstoque: coluna(c.colunaEstoque),
    colunaCodigoBarras: coluna(c.colunaCodigoBarras),
    comFotos: c.comFotos === true,
    dadosDoCatalogo: c.dadosDoCatalogo === true,
    pedidoMinimoCentavos: c.pedidoMinimoCentavos === null || c.pedidoMinimoCentavos === undefined ? null : (c.pedidoMinimoCentavos as number),
    modalidades,
    taxaPorDistancia: { ativa: c.taxaPorDistancia?.ativa === true, semPontoCentavos: Number.isInteger(c.taxaPorDistancia?.semPontoCentavos) ? c.taxaPorDistancia!.semPontoCentavos : 0 },
    mensagem: texto(c.mensagem, 1000),
    enderecoRetirada: texto(c.enderecoRetirada, 1000),
    somenteLocalizacao: c.somenteLocalizacao === true,
    localRetirada:
      c.localRetirada && typeof c.localRetirada === 'object'
        ? { latitude: Math.round(Number(c.localRetirada.latitude) * 1e6) / 1e6, longitude: Math.round(Number(c.localRetirada.longitude) * 1e6) / 1e6 }
        : null,
    whatsappLoja: typeof c.whatsappLoja === 'string' ? c.whatsappLoja.replace(/\D/g, '').slice(0, 15) : '',
    agendamento: { dias: c.agendamento?.dias ?? AGENDAMENTO_PADRAO.dias, duracaoMinutos: c.agendamento?.duracaoMinutos ?? AGENDAMENTO_PADRAO.duracaoMinutos },
    impressoraFolhaId: typeof c.impressoraFolhaId === 'string' && c.impressoraFolhaId ? c.impressoraFolhaId : null,
    vendas: {
      ativo: c.vendas?.ativo === true,
      foraDoHorario: c.vendas?.foraDoHorario !== false,
      exigirMinimo: c.vendas?.exigirMinimo === true,
      descontoMaximoPercentual: Number.isInteger(c.vendas?.descontoMaximoPercentual) ? Math.min(Math.max(c.vendas!.descontoMaximoPercentual, 0), MAX_DESCONTO_VENDEDOR_PERCENTUAL) : 0,
    },
    separacao: separacaoVigente(c.separacao),
    camposDetalhe: (Array.isArray(c.camposDetalhe) ? c.camposDetalhe : []).slice(0, 50).map((d) => ({ coluna: coluna(d?.coluna) ?? '', rotulo: texto(d?.rotulo, 100) })),
  };
}

/** Fonte FarmaERP: as colunas são as do contrato e o detalhe só aceita as que ele manda. */
function comColunasFarmaerp(c: ConfigPedidos): ConfigPedidos {
  return { ...c, ...COLUNAS_CATALOGO_FARMAERP, camposDetalhe: c.camposDetalhe.filter((d) => COLUNAS_PRODUTO_FARMAERP.includes(d.coluna)) };
}

const horarioLimpo = (h: HorarioFuncionamento): HorarioFuncionamento => h.map((dia) => dia.map((p) => ({ inicio: p.inicio, fim: p.fim })));

/** Curto o bastante para digitar, longo o bastante para não adivinhar: 72 bits. */
const novoCodigoLink = () => randomBytes(9).toString('base64url');

@Injectable()
export class ConfiguracaoPedidosService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('CatalogoPedidos');
  private relogio?: NodeJS.Timeout;
  private verificando = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly consultas: ConsultasService,
    private readonly banidos: BanidosService,
    private readonly fotos: FotosProdutoTelaService,
    private readonly produtosFarmaerp: ProdutosFarmaerpService,
    private readonly catalogo: CatalogoService,
  ) {}

  /**
   * Linhas de produtos da fonte escolhida. Do FarmaERP, avisa o catálogo dos códigos de barras como
   * a consulta faz (`ConsultasService.executar`): é o que cadastra o código novo lá e traz a foto.
   */
  private async lerProdutos(empresaId: string, fonte: string, consultaId: string | null, usuarioId: string | null): Promise<{ colunas: string[]; registros: Registro[] }> {
    if (fonte === 'FARMAERP') {
      const registros = await this.produtosFarmaerp.ler(empresaId);
      this.catalogo.avisarConsulta(empresaId, { colunas: [{ nome: 'codigo_barras', tipo: 'text' }] as never, linhas: registros.map((x) => [x.codigo_barras ?? null]) });
      return { colunas: COLUNAS_PRODUTO_FARMAERP, registros };
    }
    if (!consultaId) throw new Error('A consulta do catálogo foi excluída. Escolha outra.');
    if (!usuarioId) throw new Error('O usuário responsável foi removido ou desativado: salve a configuração de novo.');
    const r = await this.consultas.executar(empresaId, consultaId, usuarioId, {}, LIMITE_LINHAS_CATALOGO);
    return { colunas: r.colunas.map((x) => x.nome), registros: linhasParaRegistros(r.colunas, r.linhas) };
  }

  onApplicationBootstrap() {
    this.relogio = setInterval(() => void this.verificar(), INTERVALO_VERIFICACAO_MS);
    this.relogio.unref();
  }

  onModuleDestroy() {
    clearInterval(this.relogio);
  }

  // Configuração ---------------------------------------------------------------------------

  async obter(empresaId: string, agora = new Date()): Promise<ConfiguracaoPedidosResumo> {
    const [c, empresa, marca] = await Promise.all([
      this.prisma.configuracaoPedidos.findUnique({
        where: { empresaId },
        select: { codigoLink: true, logoEm: true, ativo: true, fonte: true, consultaId: true, config: true, intervaloMinutos: true, validadeMinutos: true, quantidadeItens: true, dadosEm: true, erro: true, consulta: { select: { nome: true } }, responsavel: { select: { nome: true } } },
      }),
      this.prisma.empresa.findUnique({ where: { id: empresaId }, select: { horarioFuncionamento: true } }),
      this.prisma.marcaPost.findUnique({ where: { empresaId }, select: { chaveCatalogoCifrada: true } }),
    ]);
    const farmaerpDisponivel = await this.produtosFarmaerp.disponivel(empresaId);
    const catalogoSemChave = !!config().catalogoUrl && !marca?.chaveCatalogoCifrada;
    const horario = (empresa?.horarioFuncionamento as HorarioFuncionamento | null) ?? horarioVazio();
    if (!c) {
      return { fonte: 'CONSULTA', farmaerpDisponivel, codigoLink: null, logo: null, ativo: false, consultaId: null, consultaNome: null, config: CONFIG_PEDIDOS_PADRAO, intervaloMinutos: 15, validadeMinutos: 120, horario, situacao: 'DESLIGADO', quantidadeItens: 0, dadosEm: null, erro: null, responsavelNome: null, catalogoSemChave };
    }
    return {
      fonte: c.fonte === 'FARMAERP' ? 'FARMAERP' : 'CONSULTA',
      farmaerpDisponivel,
      codigoLink: c.codigoLink,
      logo: c.logoEm ? caminhoLogoDaLoja(c.codigoLink, c.logoEm.getTime()) : null,
      ativo: c.ativo,
      consultaId: c.consultaId,
      consultaNome: c.consulta?.nome ?? null,
      config: { ...CONFIG_PEDIDOS_PADRAO, ...(c.config as unknown as ConfigPedidos) },
      intervaloMinutos: c.intervaloMinutos,
      validadeMinutos: c.validadeMinutos,
      horario,
      situacao: situacaoDoCatalogo(c, agora),
      quantidadeItens: c.quantidadeItens,
      dadosEm: c.dadosEm?.toISOString() ?? null,
      erro: c.erro,
      responsavelNome: c.responsavel?.nome ?? null,
      catalogoSemChave,
    };
  }

  async consultasDisponiveis(empresaId: string): Promise<ConsultaParaPedidos[]> {
    const lista = await this.prisma.consultaSql.findMany({
      where: { empresaId, ativo: true },
      orderBy: { nome: 'asc' },
      select: { id: true, nome: true, sql: true, campos: true, conexao: { select: { tipo: true } } },
    });
    return lista.map((c) => ({ id: c.id, nome: c.nome, colunas: ((c.campos ?? []) as unknown as CampoDinamico[]).map((x) => x.nome), pedeParametro: pedeParametros(c as never) }));
  }

  /** Só as térmicas de cupom: a folha é ESC/POS. */
  impressorasDaFolha(empresaId: string) {
    return this.prisma.impressora.findMany({ where: { empresaId, ativo: true, linguagem: 'ESCPOS' }, orderBy: { nome: 'asc' }, select: { id: true, nome: true } });
  }

  private async consultaUtil(empresaId: string, consultaId: string) {
    const consulta = await this.prisma.consultaSql.findFirst({ where: { id: consultaId, empresaId, ativo: true }, select: { id: true, sql: true, campos: true, conexao: { select: { tipo: true } } } });
    if (!consulta) throw new BadRequestException('Consulta não encontrada ou desativada.');
    if (pedeParametros(consulta as never)) throw new BadRequestException('Esta consulta pede valores digitados ({param.*}), como uma busca: ela não roda sozinha. Use uma consulta que traga a lista de produtos.');
    return consulta;
  }

  /**
   * As colunas escolhidas existem na consulta? Primeiro pelas colunas guardadas ao salvar o SQL; se
   * alguma faltar, lê a consulta de novo (1 linha), porque as guardadas podem estar velhas (SQL mudou,
   * agente desligado quando a consulta foi salva). Sem conseguir ler, vale o que estava guardado.
   */
  private async conferirColunas(empresaId: string, consulta: { id: string; campos: unknown }, config: ConfigPedidos, usuarioId: string) {
    const usadas: { coluna: string; onde: string }[] = [
      ...(
        [
          [config.colunaCodigo, 'Código'],
          [config.colunaNome, 'Nome'],
          [config.colunaPreco, 'Preço'],
          [config.colunaPrecoDe, 'Preço anterior'],
          [config.colunaUnidade, 'Unidade'],
          [config.colunaCategoria, 'Categoria'],
          [config.colunaEstoque, 'Estoque'],
          [config.colunaCodigoBarras, 'Código de barras'],
        ] as [string | null, string][]
      ).flatMap(([coluna, onde]) => (coluna ? [{ coluna, onde }] : [])),
      ...config.camposDetalhe.map((d) => ({ coluna: d.coluna, onde: 'Detalhe do produto' })),
    ];
    let colunas = ((consulta.campos ?? []) as unknown as CampoDinamico[]).map((c) => c.nome.toLowerCase());
    const falta = () => (colunas.length ? usadas.find((u) => !colunas.includes(u.coluna.toLowerCase())) : undefined);
    if (!falta()) return;
    try {
      const r = await this.consultas.executar(empresaId, consulta.id, usuarioId, {}, 1);
      colunas = r.colunas.map((c) => c.nome.toLowerCase());
    } catch {
      // Agente desligado: fica com as guardadas.
    }
    const f = falta();
    if (f) throw new BadRequestException(`A consulta não traz mais a coluna “${f.coluna}”, escolhida em ${f.onde}. Desmarque ou escolha outra coluna e salve de novo.`);
  }

  async salvar(empresaId: string, dto: SalvarConfiguracaoPedidosDto, usuarioId: string): Promise<ConfiguracaoPedidosResumo> {
    const fonte: FontePedidos = dto.fonte === 'FARMAERP' ? 'FARMAERP' : 'CONSULTA';
    const config = fonte === 'FARMAERP' ? comColunasFarmaerp(configLimpa(dto.config ?? {})) : configLimpa(dto.config ?? {});
    const problema = problemaNaConfigPedidos(config) ?? problemaNosPrazosPedidos(dto.intervaloMinutos, dto.validadeMinutos) ?? problemaNoHorario(dto.horario);
    if (problema) throw new BadRequestException(problema);
    if (fonte === 'FARMAERP') {
      if (!(await this.produtosFarmaerp.disponivel(empresaId))) throw new BadRequestException('Para usar os produtos do FarmaERP, complete a integração em Entregas › Integração (chave, filial e endereço).');
    } else {
      const consulta = await this.consultaUtil(empresaId, dto.consultaId);
      await this.conferirColunas(empresaId, consulta, config, usuarioId);
    }
    // A impressora é da empresa e fala ESC/POS: a folha é um cupom de térmica.
    if (config.impressoraFolhaId) {
      const ok = await this.prisma.impressora.count({ where: { id: config.impressoraFolhaId, empresaId, ativo: true, linguagem: 'ESCPOS' } });
      if (!ok) throw new BadRequestException('A impressora da folha precisa ser uma térmica ESC/POS ativa desta empresa.');
    }
    const horario = horarioLimpo(dto.horario);
    const dados = {
      ativo: dto.ativo,
      fonte,
      consultaId: fonte === 'FARMAERP' ? null : dto.consultaId,
      config: config as unknown as Prisma.InputJsonValue,
      intervaloMinutos: dto.intervaloMinutos,
      validadeMinutos: dto.validadeMinutos,
      responsavelId: usuarioId,
      // Ligado, atualiza já: mudou a consulta ou as colunas, a cópia antiga não vale mais.
      proximaAtualizacaoEm: dto.ativo ? new Date(Date.now() + dto.intervaloMinutos * 60_000) : null,
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.configuracaoPedidos.upsert({ where: { empresaId }, create: { empresaId, codigoLink: novoCodigoLink(), ...dados }, update: dados });
      await tx.empresa.update({ where: { id: empresaId }, data: { horarioFuncionamento: horario as unknown as Prisma.InputJsonValue } });
      await this.auditoria.registrar({ empresaId, usuarioId, acao: 'pedido.configurar', entidade: 'ConfiguracaoPedidos', entidadeId: empresaId, detalhes: { ativo: dto.ativo, fonte, consultaId: fonte === 'FARMAERP' ? null : dto.consultaId } }, tx);
    });
    if (dto.ativo) await this.atualizarDados(empresaId);
    return this.obter(empresaId);
  }

  /** Pelos bytes, não pelo que o navegador declarou: SVG pode carregar script. */
  async enviarLogo(empresaId: string, dados: string, usuarioId: string): Promise<ConfiguracaoPedidosResumo> {
    const bytes = Buffer.from(dados.slice(dados.indexOf(',') + 1), 'base64');
    if (bytes.length > LOGO_LOJA_MAXIMO_BYTES) throw new BadRequestException('A logomarca pode ter até 1 MB.');
    const mime = tipoDaImagem(bytes);
    if (!mime) throw new BadRequestException('A logomarca precisa ser PNG, JPEG, WebP ou GIF.');
    const { count } = await this.prisma.configuracaoPedidos.updateMany({ where: { empresaId }, data: { logo: bytes, logoMime: mime, logoEm: new Date() } });
    if (count === 0) throw new BadRequestException('Salve a configuração antes de enviar a logomarca.');
    await this.auditoria.registrar({ empresaId, usuarioId, acao: 'pedido.logo', entidade: 'ConfiguracaoPedidos', entidadeId: empresaId, detalhes: { bytes: bytes.length } });
    return this.obter(empresaId);
  }

  async apagarLogo(empresaId: string, usuarioId: string): Promise<ConfiguracaoPedidosResumo> {
    await this.prisma.configuracaoPedidos.updateMany({ where: { empresaId }, data: { logo: null, logoMime: null, logoEm: null } });
    await this.auditoria.registrar({ empresaId, usuarioId, acao: 'pedido.logo_apagar', entidade: 'ConfiguracaoPedidos', entidadeId: empresaId });
    return this.obter(empresaId);
  }

  /** O link antigo deixa de abrir na hora: serve para quando ele foi parar onde não devia. */
  async novoLink(empresaId: string, usuarioId: string): Promise<ConfiguracaoPedidosResumo> {
    const { count } = await this.prisma.configuracaoPedidos.updateMany({ where: { empresaId }, data: { codigoLink: novoCodigoLink() } });
    if (count === 0) throw new BadRequestException('Salve a configuração antes de gerar o link.');
    await this.auditoria.registrar({ empresaId, usuarioId, acao: 'pedido.novo_link', entidade: 'ConfiguracaoPedidos', entidadeId: empresaId });
    return this.obter(empresaId);
  }

  async atualizarAgora(empresaId: string): Promise<ConfiguracaoPedidosResumo> {
    const c = await this.prisma.configuracaoPedidos.findUnique({ where: { empresaId }, select: { ativo: true } });
    if (!c?.ativo) throw new BadRequestException('Ligue o catálogo para atualizar os produtos.');
    // Quem pede na hora quer ver a foto que acabou de entrar no catálogo: os sem foto são procurados já.
    await this.atualizarDados(empresaId, true);
    return this.obter(empresaId);
  }

  async previa(empresaId: string, dto: PreviaCatalogoDto, usuarioId: string): Promise<PreviaCatalogo> {
    const farmaerp = dto.fonte === 'FARMAERP';
    if (!farmaerp) await this.consultaUtil(empresaId, dto.consultaId);
    let lidos: { colunas: string[]; registros: Registro[] };
    try {
      lidos = await this.lerProdutos(empresaId, farmaerp ? 'FARMAERP' : 'CONSULTA', farmaerp ? null : dto.consultaId, usuarioId);
    } catch (e) {
      if (farmaerp) throw new BadRequestException((e as Error).message);
      throw e;
    }
    const banidos = await this.banidos.conjunto(empresaId);
    const todos = lidos.registros;
    const registros = todos.filter((x) => !registroBanido(x, banidos));
    const colunas = lidos.colunas;
    const lida = configLimpa((dto.colunas ?? {}) as Partial<ConfigPedidos>);
    const col = farmaerp ? comColunasFarmaerp(lida) : lida;
    const pronto = col.colunaCodigo && col.colunaNome && col.colunaPreco;
    const resultado = pronto ? itensDoCatalogo(registros, col) : { itens: [], descartados: 0, semEstoque: 0, repetidos: 0, cortados: 0 };
    // Com os dados do catálogo, mostra como fica com o que já foi conferido (a prévia não gasta buscas).
    const cfgPrevia = { ...CONFIG_PEDIDOS_PADRAO, ...col, comFotos: false };
    const { itens, semCatalogo } = pronto && col.dadosDoCatalogo ? await this.comCatalogo(empresaId, resultado.itens, cfgPrevia) : { itens: resultado.itens, semCatalogo: undefined };
    const vinculoDe = await this.vinculos(empresaId, resultado.itens);
    const vinculos: PreviaCatalogo['vinculos'] = { VINCULADO: 0, NAO_ACHADO: 0, NAO_PROCURADO: 0, SEM_CODIGO: 0 };
    for (const i of resultado.itens) vinculos[vinculoDe(i)]++;
    return { ...resultado, itens: itens.slice(0, ITENS_NA_PREVIA).map((i) => ({ ...i, vinculo: vinculoDe(i) })), vinculos, total: itens.length, colunas, banidos: todos.length - registros.length, ...(semCatalogo !== undefined ? { semCatalogo } : {}) };
  }

  /** Situação de cada produto no catálogo, só pelo que já está guardado (nenhuma busca sai daqui). */
  private async vinculos(empresaId: string, itens: ItemCatalogo[]): Promise<(i: ItemCatalogo) => VinculoCatalogo> {
    const comCodigo = itens.flatMap((i): ItemConteudoTela[] => (codigoParaCatalogo(i.codigoBarras) ? [{ nome: '', preco: '', codigo: i.codigoBarras }] : []));
    const { guardadas } = await this.fotos.aplicar(empresaId, comCodigo);
    return (i) => {
      const codigo = codigoParaCatalogo(i.codigoBarras);
      if (!codigo) return 'SEM_CODIGO';
      const g = guardadas.get(codigo);
      if (!g) return 'NAO_PROCURADO';
      return g.mime || g.nome || g.categoria ? 'VINCULADO' : 'NAO_ACHADO';
    };
  }

  // Cópia dos produtos ---------------------------------------------------------------------

  /** Reivindica com `updateMany` no horário antigo: uma atualização por vez de cada catálogo. */
  async verificar(agora = new Date()) {
    if (this.verificando) return;
    this.verificando = true;
    try {
      const vencidos = await this.prisma.configuracaoPedidos.findMany({
        where: { ativo: true, proximaAtualizacaoEm: { lte: agora } },
        orderBy: { proximaAtualizacaoEm: 'asc' },
        take: MAX_POR_VERIFICACAO,
        select: { empresaId: true, proximaAtualizacaoEm: true, intervaloMinutos: true, empresa: { select: { ativa: true, statusAssinatura: true } } },
      });
      for (const c of vencidos) {
        const vale = !empresaBloqueada(c.empresa);
        const proxima = new Date(agora.getTime() + (vale ? c.intervaloMinutos * 60_000 : ESPERA_BLOQUEADA_MS));
        const { count } = await this.prisma.configuracaoPedidos.updateMany({ where: { empresaId: c.empresaId, proximaAtualizacaoEm: c.proximaAtualizacaoEm }, data: { proximaAtualizacaoEm: proxima } });
        if (count === 1 && vale) void this.atualizarDados(c.empresaId);
      }
    } catch (e) {
      this.log.error(`Verificação: ${(e as Error).message}`);
    } finally {
      this.verificando = false;
    }
  }

  /** Falhou: guarda o motivo e mantém a cópia anterior, que sai do ar ao vencer. */
  async atualizarDados(empresaId: string, reverSemFoto = false): Promise<void> {
    const c = await this.prisma.configuracaoPedidos.findUnique({ where: { empresaId }, select: { fonte: true, consultaId: true, config: true, responsavelId: true, responsavel: { select: { ativo: true } } } });
    if (!c) return;
    try {
      const farmaerp = c.fonte === 'FARMAERP';
      const lidos = await this.lerProdutos(empresaId, c.fonte, c.consultaId, c.responsavelId && c.responsavel?.ativo ? c.responsavelId : null);
      const banidos = await this.banidos.conjunto(empresaId);
      const registros = lidos.registros.filter((x) => !registroBanido(x, banidos));
      const salvo = { ...CONFIG_PEDIDOS_PADRAO, ...(c.config as unknown as ConfigPedidos) };
      const cfg = farmaerp ? comColunasFarmaerp(salvo) : salvo;
      const { itens } = itensDoCatalogo(registros, cfg);
      // Sem nada aproveitável não é "produtos novos": apagar o catálogo por um erro de coluna seria pior que esperar a validade.
      if (itens.length === 0) throw new Error(farmaerp ? 'O FarmaERP não mandou nenhum produto com código, nome, preço e estoque.' : 'A consulta não trouxe nenhum produto com código, nome, preço e estoque.');
      // O preço nunca espera o catálogo: entra com o que já está guardado, e o resto chega depois.
      const { itens: publicados, faltam } = await this.comCatalogo(empresaId, itens, cfg, reverSemFoto);
      const dadosEm = new Date();
      await this.prisma.configuracaoPedidos.update({ where: { empresaId }, data: { itens: publicados as unknown as Prisma.InputJsonValue, quantidadeItens: publicados.length, dadosEm, erro: null } });
      if (faltam.length) void this.completarFotos(empresaId, itens, cfg, faltam, dadosEm);
    } catch (e) {
      await this.prisma.configuracaoPedidos.updateMany({ where: { empresaId }, data: { erro: (e as Error).message.slice(0, 500) } }).catch(() => undefined);
    }
  }

  /**
   * Fotos, nome e categoria do catálogo, pela mesma guarda das telas (código de barras): uma busca vale
   * para tudo. Com `dadosDoCatalogo`, o nome e a categoria do catálogo substituem os do ERP e quem não
   * tem os dois fica fora da loja até o catálogo ter.
   */
  private async comCatalogo(empresaId: string, itens: ItemCatalogo[], cfg: ConfigPedidos, reverSemFoto = false) {
    if (!cfg.comFotos && !cfg.dadosDoCatalogo) return { itens, faltam: [] as string[], semCatalogo: 0 };
    const comoTela = itens.map((i): ItemConteudoTela => ({ nome: '', preco: '', ...(i.codigoBarras ? { codigo: i.codigoBarras } : {}) }));
    const { itens: achadas, faltam, guardadas } = await this.fotos.aplicar(empresaId, comoTela, new Date(), reverSemFoto, cfg.dadosDoCatalogo, true);
    let semCatalogo = 0;
    const novos = itens.flatMap(({ foto: _antiga, ...i }, n): ItemCatalogo[] => {
      const comFoto = cfg.comFotos && achadas[n].foto ? { ...i, foto: achadas[n].foto } : i;
      if (!cfg.dadosDoCatalogo) return [comFoto];
      const codigo = codigoParaCatalogo(i.codigoBarras);
      const g = codigo ? guardadas.get(codigo) : undefined;
      if (!g?.nome || !g.categoria) {
        semCatalogo++;
        return [];
      }
      return [{ ...comFoto, nome: g.nome, categoria: g.categoria }];
    });
    return { itens: novos, faltam, semCatalogo };
  }

  /** Em segundo plano. Só grava se a cópia ainda é a mesma, e sem renovar `dadosEm`: o catálogo não torna o preço mais novo. */
  async completarFotos(empresaId: string, todos: ItemCatalogo[], cfg: ConfigPedidos, codigos: string[], dadosEm: Date): Promise<void> {
    try {
      await this.fotos.buscar(empresaId, codigos);
      const atual = await this.prisma.configuracaoPedidos.findUnique({ where: { empresaId }, select: { itens: true, dadosEm: true } });
      if (!atual || atual.dadosEm?.getTime() !== dadosEm.getTime()) return;
      // Parte da lista inteira do ERP: quem ficou de fora por falta de nome ou categoria pode entrar agora.
      const { itens } = await this.comCatalogo(empresaId, todos, cfg);
      if (JSON.stringify(itens) === JSON.stringify(atual.itens)) return;
      await this.prisma.configuracaoPedidos.updateMany({ where: { empresaId, dadosEm }, data: { itens: itens as unknown as Prisma.InputJsonValue, quantidadeItens: itens.length } });
    } catch (e) {
      this.log.warn(`Catálogo dos pedidos ${empresaId}: ${(e as Error).message}`);
    }
  }
}

@Controller('pedidos/configuracao')
export class ConfiguracaoPedidosController {
  constructor(private readonly servico: ConfiguracaoPedidosService) {}

  @Get()
  @RequerPermissao('pedido.configurar')
  obter(@EmpresaAtual() empresaId: string) {
    return this.servico.obter(empresaId);
  }

  /** Sem exigir `sql.ver`: quem configura o catálogo escolhe a consulta sem ver o SQL. */
  @Get('consultas')
  @RequerPermissao('pedido.configurar')
  consultas(@EmpresaAtual() empresaId: string) {
    return this.servico.consultasDisponiveis(empresaId);
  }

  @Get('impressoras')
  @RequerPermissao('pedido.configurar')
  impressoras(@EmpresaAtual() empresaId: string) {
    return this.servico.impressorasDaFolha(empresaId);
  }

  @Put()
  @RequerPermissao('pedido.configurar')
  salvar(@EmpresaAtual() empresaId: string, @Body() dto: SalvarConfiguracaoPedidosDto, @UsuarioAtual() u: UsuarioRequisicao) {
    return this.servico.salvar(empresaId, dto, u.id);
  }

  @Post('previa')
  @RequerPermissao('pedido.configurar')
  previa(@EmpresaAtual() empresaId: string, @Body() dto: PreviaCatalogoDto, @UsuarioAtual() u: UsuarioRequisicao) {
    return this.servico.previa(empresaId, dto, u.id);
  }

  @Put('logo')
  @RequerPermissao('pedido.configurar')
  enviarLogo(@EmpresaAtual() empresaId: string, @Body() dto: LogoDto, @UsuarioAtual() u: UsuarioRequisicao) {
    return this.servico.enviarLogo(empresaId, dto.dados, u.id);
  }

  @Delete('logo')
  @RequerPermissao('pedido.configurar')
  apagarLogo(@EmpresaAtual() empresaId: string, @UsuarioAtual() u: UsuarioRequisicao) {
    return this.servico.apagarLogo(empresaId, u.id);
  }

  @Post('novo-link')
  @RequerPermissao('pedido.configurar')
  novoLink(@EmpresaAtual() empresaId: string, @UsuarioAtual() u: UsuarioRequisicao) {
    return this.servico.novoLink(empresaId, u.id);
  }

  @Post('atualizar')
  @RequerPermissao('pedido.configurar')
  atualizar(@EmpresaAtual() empresaId: string) {
    return this.servico.atualizarAgora(empresaId);
  }
}
