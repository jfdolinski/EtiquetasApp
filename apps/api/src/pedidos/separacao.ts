import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import {
  conferidoDe,
  formatarCentavos,
  itemDoCodigo,
  MAX_QUANTIDADE_ITEM,
  ROTULO_MODALIDADE,
  rotuloSituacaoPedido,
  textoFaixa,
  totaisDasFases,
  type AuditoriaDoPedido,
  type Conferencia,
  type EventoPedido,
  type EventoAuditoria,
  type FaixaAgendamento,
  type FasePedido,
  type FaseRegistrada,
  type ItemConferido,
  type ModalidadeEntrega,
  type PedidoCompleto,
  type SituacaoPedido,
} from '@etiquetas/shared';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EmpresaAtual, RequerPermissao, UsuarioAtual } from '../auth/decorators';
import type { UsuarioRequisicao } from '../auth/usuario-requisicao';
import { PrismaService } from '../prisma/prisma.service';
import { PainelPedidosService } from './painel';

class IniciarDto {
  /** Tomar de quem está separando. */
  @IsOptional()
  @IsBoolean()
  assumir?: boolean;
}

class ConferirDto {
  /** O código lido (de barras ou do produto). */
  @IsString()
  @MaxLength(100)
  codigo: string;

  /** Sem quantidade, soma um; com ela, é o total conferido do produto. */
  @IsOptional()
  @IsInt({ message: 'Quantidade inválida.' })
  @Min(0, { message: 'Quantidade inválida.' })
  @Max(MAX_QUANTIDADE_ITEM, { message: 'Quantidade inválida.' })
  quantidade?: number;
}

type CamposGravados = Record<string, [unknown, unknown]>;

const ROTULO_CAMPO: Record<string, string> = {
  situacao: 'Situação',
  itens: 'Produtos',
  modalidade: 'Forma de entrega',
  agendamento: 'Horário',
  taxa: 'Taxa de entrega',
  desconto: 'Desconto',
  total: 'Total',
  farmaerp: 'Resultado no FarmaERP',
  orcamento: 'Orçamento no FarmaERP',
};

function valorDoCampo(campo: string, v: unknown, modalidade: ModalidadeEntrega): string {
  if (v === null || v === undefined) return '—';
  // Na separação, EM_SEPARACAO é o pedido já aceito (fase Pronto).
  if (campo === 'situacao') return v === 'EM_SEPARACAO' ? 'Aceito' : rotuloSituacaoPedido(v as SituacaoPedido, modalidade);
  if (campo === 'modalidade') return ROTULO_MODALIDADE[v as ModalidadeEntrega]?.titulo ?? String(v);
  if (campo === 'agendamento') return textoFaixa(v as FaixaAgendamento, '');
  if (campo === 'itens') return (v as ItemConferido[]).map((i) => `${i.quantidade} × ${i.nome} (${formatarCentavos(i.precoCentavos)})`).join('; ') || '—';
  if (typeof v === 'number') return formatarCentavos(v);
  return String(v);
}

@Injectable()
export class SeparacaoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly painel: PainelPedidosService,
  ) {}

  private async nomeDe(usuarioId: string): Promise<string | null> {
    return (await this.prisma.usuario.findUnique({ where: { id: usuarioId }, select: { nome: true } }))?.nome ?? null;
  }

  /** Prende o pedido: duas leituras, ou dois usuários, nunca se atropelam. */
  private async preso(tx: Prisma.TransactionClient, empresaId: string, id: string) {
    await tx.$queryRaw`SELECT 1 FROM pedidos WHERE id = ${id}::uuid AND empresa_id = ${empresaId}::uuid FOR UPDATE`;
    const p = await tx.pedido.findFirst({ where: { id, empresaId }, select: { numero: true, situacao: true, propostaEm: true, itens: true, historico: true, conferencia: true, separadorId: true, separador: { select: { nome: true } } } });
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    if (p.situacao !== 'NOVO') throw new BadRequestException('A separação deste pedido já terminou.');
    return p;
  }

  /** Só quem está separando mexe na conferência, e não enquanto o cliente decide. */
  private exigirMinha(p: { separadorId: string | null; propostaEm: Date | null; separador: { nome: string } | null }, usuarioId: string) {
    if (p.propostaEm) throw new BadRequestException('Há uma alteração esperando o cliente: espere a resposta ou desista dela.');
    if (!p.separadorId) throw new ConflictException('Comece a separação antes de conferir.');
    if (p.separadorId !== usuarioId) throw new ConflictException(`${p.separador?.nome ?? 'Outra pessoa'} está separando este pedido.`);
  }

  private comEvento(historico: Prisma.JsonValue, texto: string, por: string | null) {
    const e: EventoPedido = { em: new Date().toISOString(), texto, por };
    return [...((historico as unknown as EventoPedido[]) ?? []), e] as unknown as Prisma.InputJsonValue;
  }

  async iniciar(empresaId: string, id: string, assumir: boolean, usuario: UsuarioRequisicao): Promise<PedidoCompleto> {
    const nome = await this.nomeDe(usuario.id);
    await this.prisma.$transaction(async (tx) => {
      const p = await this.preso(tx, empresaId, id);
      if (p.separadorId === usuario.id) return;
      if (p.separadorId && !assumir) throw new ConflictException(`${p.separador?.nome ?? 'Outra pessoa'} já está separando este pedido.`);
      const texto = p.separadorId ? `Separação assumida (estava com ${p.separador?.nome ?? 'outra pessoa'})` : 'Separação iniciada';
      await tx.pedido.update({ where: { id }, data: { separadorId: usuario.id, separacaoEm: new Date(), historico: this.comEvento(p.historico, texto, nome) } });
      await this.auditoria.registrar({ empresaId, usuarioId: usuario.id, acao: 'pedido.separar', entidade: 'Pedido', entidadeId: id, detalhes: { numero: p.numero, assumiu: !!p.separadorId } }, tx);
    });
    return this.painel.obter(empresaId, id, usuario.id);
  }

  /** Volta para a lista, sem separador e com a conferência zerada. */
  async devolver(empresaId: string, id: string, usuario: UsuarioRequisicao): Promise<PedidoCompleto> {
    const nome = await this.nomeDe(usuario.id);
    await this.prisma.$transaction(async (tx) => {
      const p = await this.preso(tx, empresaId, id);
      this.exigirMinha(p, usuario.id);
      await tx.pedido.update({ where: { id }, data: { separadorId: null, separacaoEm: null, conferencia: Prisma.DbNull, historico: this.comEvento(p.historico, 'Devolvido para a lista', nome) } });
      await this.auditoria.registrar({ empresaId, usuarioId: usuario.id, acao: 'pedido.devolver', entidade: 'Pedido', entidadeId: id, detalhes: { numero: p.numero } }, tx);
    });
    return this.painel.obter(empresaId, id, usuario.id);
  }

  async conferir(empresaId: string, id: string, dto: ConferirDto, usuario: UsuarioRequisicao): Promise<PedidoCompleto> {
    const nome = await this.nomeDe(usuario.id);
    await this.prisma.$transaction(async (tx) => {
      const p = await this.preso(tx, empresaId, id);
      this.exigirMinha(p, usuario.id);
      const itens = p.itens as unknown as ItemConferido[];
      const atual = (p.conferencia as Conferencia | null) ?? {};
      const item = itemDoCodigo(itens, dto.codigo);
      if (!item) throw new BadRequestException(`O código ${dto.codigo.trim()} não é de nenhum produto deste pedido.`);
      const antes = conferidoDe(item, atual);
      const agora = dto.quantidade ?? antes + 1;
      if (agora > item.quantidade) throw new BadRequestException(`${item.nome}: o pedido tem só ${item.quantidade}${dto.quantidade === undefined ? ', e já está tudo conferido' : ''}.`);
      if (agora === antes) return;
      await tx.pedido.update({ where: { id }, data: { conferencia: { ...atual, [item.codigo]: agora } } });
      await tx.auditoriaPedido.create({ data: { empresaId, pedidoId: id, em: new Date(), tipo: 'CONFERENCIA', texto: `${item.nome}: conferido ${agora} de ${item.quantidade}${dto.quantidade === undefined ? '' : ` (era ${antes})`}`, por: nome } });
    });
    return this.painel.obter(empresaId, id, usuario.id);
  }

  async reiniciar(empresaId: string, id: string, usuario: UsuarioRequisicao): Promise<PedidoCompleto> {
    const nome = await this.nomeDe(usuario.id);
    await this.prisma.$transaction(async (tx) => {
      const p = await this.preso(tx, empresaId, id);
      this.exigirMinha(p, usuario.id);
      await tx.pedido.update({ where: { id }, data: { conferencia: Prisma.DbNull } });
      await tx.auditoriaPedido.create({ data: { empresaId, pedidoId: id, em: new Date(), tipo: 'CONFERENCIA', texto: 'Conferência reiniciada', por: nome } });
    });
    return this.painel.obter(empresaId, id, usuario.id);
  }

  async daAuditoria(empresaId: string, id: string): Promise<AuditoriaDoPedido> {
    const p = await this.prisma.pedido.findFirst({
      where: { id, empresaId },
      select: { numero: true, modalidade: true, fases: { orderBy: { inicio: 'asc' } }, auditoria: { orderBy: { ordem: 'asc' }, take: 3000 } },
    });
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    const agora = Date.now();
    const fases: FaseRegistrada[] = p.fases.map((f) => ({
      fase: f.fase as FasePedido,
      inicio: f.inicio.toISOString(),
      fim: f.fim?.toISOString() ?? null,
      segundos: Math.max(0, Math.floor(((f.fim?.getTime() ?? agora) - f.inicio.getTime()) / 1000)),
      prazoMinutos: f.prazoMinutos,
    }));
    const eventos: EventoAuditoria[] = p.auditoria.map((e) => ({
      id: e.id,
      em: e.em.toISOString(),
      tipo: e.tipo as EventoAuditoria['tipo'],
      texto: e.texto,
      por: e.por,
      campos: Object.entries((e.campos as unknown as CamposGravados | null) ?? {}).map(([campo, [de, para]]) => ({ campo: ROTULO_CAMPO[campo] ?? campo, de: valorDoCampo(campo, de, p.modalidade as ModalidadeEntrega), para: valorDoCampo(campo, para, p.modalidade as ModalidadeEntrega) })),
    }));
    // O primeiro registro de todo pedido novo é o recebimento.
    return { numero: p.numero, fases, totais: totaisDasFases(fases), eventos, incompleta: !p.auditoria[0]?.texto.startsWith('Pedido nº ') };
  }
}

@Controller('pedidos')
export class SeparacaoController {
  constructor(private readonly separacao: SeparacaoService) {}

  @Get(':id/auditoria')
  @RequerPermissao('pedido.ver')
  auditoria(@EmpresaAtual() empresaId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.separacao.daAuditoria(empresaId, id);
  }

  @Post(':id/separacao/iniciar')
  @RequerPermissao('pedido.gerenciar')
  iniciar(@EmpresaAtual() empresaId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IniciarDto, @UsuarioAtual() u: UsuarioRequisicao) {
    return this.separacao.iniciar(empresaId, id, dto.assumir === true, u);
  }

  @Post(':id/separacao/devolver')
  @RequerPermissao('pedido.gerenciar')
  devolver(@EmpresaAtual() empresaId: string, @Param('id', ParseUUIDPipe) id: string, @UsuarioAtual() u: UsuarioRequisicao) {
    return this.separacao.devolver(empresaId, id, u);
  }

  @Post(':id/separacao/conferir')
  @RequerPermissao('pedido.gerenciar')
  conferir(@EmpresaAtual() empresaId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConferirDto, @UsuarioAtual() u: UsuarioRequisicao) {
    return this.separacao.conferir(empresaId, id, dto, u);
  }

  @Post(':id/separacao/reiniciar')
  @RequerPermissao('pedido.gerenciar')
  reiniciar(@EmpresaAtual() empresaId: string, @Param('id', ParseUUIDPipe) id: string, @UsuarioAtual() u: UsuarioRequisicao) {
    return this.separacao.reiniciar(empresaId, id, u);
  }
}
