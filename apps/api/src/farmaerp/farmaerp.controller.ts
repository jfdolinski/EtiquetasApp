import {
  ArgumentsHost,
  Body,
  CanActivate,
  Catch,
  Controller,
  createParamDecorator,
  ExceptionFilter,
  ExecutionContext,
  Get,
  HttpCode,
  HttpException,
  Injectable,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { empresaBloqueada } from '../auth/acesso-empresa';
import { EmpresaAtual, Publico, RequerPermissao, UsuarioAtual } from '../auth/decorators';
import type { UsuarioRequisicao } from '../auth/usuario-requisicao';
import { CABECALHO_CNPJ_FARMAERP, LIMITE_POR_MINUTO_FARMAERP, PREFIXO_CHAVE_FARMAERP, problemaNoCnpjFarmaerp, type PainelFarmaerp, type PedidoFarmaerp } from '@etiquetas/shared';
import { erroErp, FarmaerpService, type LojaFarmaerp } from './farmaerp.service';

const MAX_FALHAS_POR_MINUTO = 30;
const CHAVE = new RegExp(`^${PREFIXO_CHAVE_FARMAERP}[A-Za-z0-9_-]{16,200}$`);

interface RequisicaoErp extends Request {
  lojaFarmaerp?: LojaFarmaerp;
}

/** Todo erro das rotas /erp/v1 sai como `{ "code": "..." }`, sem dado pessoal nem mensagem. */
@Catch()
export class FiltroErp implements ExceptionFilter {
  private readonly log = new Logger('FarmaERP');

  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    let status = 500;
    let code = 'INTERNAL_ERROR';
    if (e instanceof HttpException) {
      status = e.getStatus();
      const corpo = e.getResponse() as { code?: string } | string;
      if (typeof corpo === 'object' && corpo?.code) code = corpo.code;
      else if (status === 400 || status === 422) [status, code] = [422, 'INVALID_BODY'];
      else if (status === 404) code = 'NOT_FOUND';
      else if (status === 409) code = 'CONFLICT';
      else if (status === 429) code = 'RATE_LIMITED';
      else if (status === 401) code = 'BAD_KEY';
      else if (status === 403) code = 'FORBIDDEN';
      else if (status < 500) code = 'BAD_REQUEST';
      else code = 'INTERNAL_ERROR';
    } else this.log.error(`Erro na rota do FarmaERP: ${(e as Error)?.message}`);
    res.status(status).json({ code });
  }
}

/**
 * `Authorization: Bearer flw_...` da loja (só o hash fica para achar; outra tabela que a das chaves da
 * etapa 14). Registra cada chamada (rota, status, loja, horário) e limita 120 por minuto por chave:
 * todas as filiais saem do mesmo servidor do FarmaERP, então o limite por IP não serve.
 */
@Injectable()
export class ChaveFarmaerpGuard implements CanActivate {
  private readonly janela = new Map<string, number[]>();
  private readonly falhas = new Map<string, number[]>();

  /** Chave errada pelo mesmo IP: até 30 por minuto (as rotas não passam pelo limite geral). */
  private falhou(ip: string): never {
    const agora = Date.now();
    this.falhas.set(ip, [...(this.falhas.get(ip) ?? []).filter((t) => agora - t < 60_000), agora]);
    if (this.falhas.size > 10_000) this.falhas.clear();
    throw erroErp(401, 'BAD_KEY');
  }

  constructor(private readonly servico: FarmaerpService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<RequisicaoErp>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const ip = req.ip ?? '';
    const recentesFalhas = (this.falhas.get(ip) ?? []).filter((t) => Date.now() - t < 60_000);
    if (recentesFalhas.length >= MAX_FALHAS_POR_MINUTO) throw erroErp(429, 'RATE_LIMITED');
    res.on('finish', () => void this.servico.registrar(req.lojaFarmaerp?.empresaId ?? null, req.method, (req.route as { path?: string } | undefined)?.path ?? req.path, res.statusCode));
    const [tipo, chave] = (req.headers.authorization ?? '').split(' ');
    if (tipo !== 'Bearer' || !chave || !CHAVE.test(chave)) this.falhou(ip);
    const loja = await this.servico.lojaDaChave(chave);
    if (!loja) this.falhou(ip);
    req.lojaFarmaerp = { integracaoId: loja.id, empresaId: loja.empresaId, nome: loja.empresa.nomeFantasia || loja.empresa.razaoSocial, cnpj: loja.empresa.cnpj };
    // Chave cadastrada na filial errada: o CNPJ que o FarmaERP manda precisa ser o da empresa da chave.
    const cnpj = req.headers[CABECALHO_CNPJ_FARMAERP];
    const problemaCnpj = problemaNoCnpjFarmaerp(Array.isArray(cnpj) ? cnpj[0] : cnpj, loja.empresa.cnpj);
    if (problemaCnpj) throw erroErp(problemaCnpj === 'INVALID_CNPJ' ? 422 : 403, problemaCnpj);
    if (empresaBloqueada(loja.empresa)) throw erroErp(403, 'STORE_INACTIVE');
    const agora = Date.now();
    const recentes = (this.janela.get(loja.id) ?? []).filter((t) => agora - t < 60_000);
    if (recentes.length >= LIMITE_POR_MINUTO_FARMAERP) throw erroErp(429, 'RATE_LIMITED');
    recentes.push(agora);
    this.janela.set(loja.id, recentes);
    return true;
  }
}

const LojaAtual = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<RequisicaoErp>().lojaFarmaerp!);

/** Rotas do contrato com o FarmaERP (docs/FARMAERP.md). O corpo chega cru e é conferido no serviço. */
@Publico()
@SkipThrottle()
@UseGuards(ChaveFarmaerpGuard)
@UseFilters(FiltroErp)
@Controller('erp/v1')
export class ErpV1Controller {
  constructor(private readonly servico: FarmaerpService) {}

  @Get('ping')
  ping(@LojaAtual() loja: LojaFarmaerp): { store: string; cnpj: string } {
    return { store: loja.nome, cnpj: loja.cnpj };
  }

  @Post('deliveries')
  async criar(@LojaAtual() loja: LojaFarmaerp, @Body() corpo: unknown, @Res({ passthrough: true }) res: Response): Promise<{ id: string }> {
    const r = await this.servico.criarEntrega(loja, corpo);
    res.status(r.status);
    return { id: r.id };
  }

  @Post('deliveries/:id/cancel')
  @HttpCode(200)
  cancelar(@LojaAtual() loja: LojaFarmaerp, @Param('id') id: string): Promise<{ id: string }> {
    return this.servico.cancelarEntrega(loja, id);
  }

  @Post('deliveries/:id/address')
  @HttpCode(200)
  corrigirEndereco(@LojaAtual() loja: LojaFarmaerp, @Param('id') id: string, @Body() corpo: unknown): Promise<{ id: string }> {
    return this.servico.corrigirEndereco(loja, id, corpo);
  }

  @Post('deliveries/:id/status')
  @HttpCode(200)
  andamento(@LojaAtual() loja: LojaFarmaerp, @Param('id') id: string, @Body() corpo: unknown): Promise<Record<string, never>> {
    return this.servico.andamento(loja, id, corpo);
  }

  @Post('delivery-fee')
  @HttpCode(200)
  taxa(@LojaAtual() loja: LojaFarmaerp, @Body() corpo: unknown): Promise<{ fee: string }> {
    return this.servico.taxaDeEntrega(loja, corpo);
  }

  @Get('orders')
  pedidos(@LojaAtual() loja: LojaFarmaerp, @Query('status') status: string): Promise<{ orders: PedidoFarmaerp[] }> {
    if (status !== 'pending') throw erroErp(422, 'INVALID_STATUS');
    return this.servico.pedidosPendentes(loja);
  }

  @Post('orders/:id/status')
  @HttpCode(200)
  andamentoDoPedido(@LojaAtual() loja: LojaFarmaerp, @Param('id') id: string, @Body() corpo: unknown): Promise<Record<string, never>> {
    return this.servico.andamentoDoPedido(loja, id, corpo);
  }

  @Post('orders/:id/ack')
  @HttpCode(200)
  ack(@LojaAtual() loja: LojaFarmaerp, @Param('id') id: string, @Body() corpo: unknown): Promise<Record<string, never>> {
    return this.servico.ack(loja, id, corpo);
  }
}

class ConfigFarmaerpDto {
  @IsOptional() @IsString() @MaxLength(60) filialId: string | null;
  @IsOptional() @IsString() @MaxLength(300) apiUrl: string | null;
  @IsBoolean() chamarAutomatico: boolean;
}

/** Tela da empresa: Entregas › Integração › FarmaERP. */
@Controller('entregas/farmaerp')
export class FarmaerpEmpresaController {
  constructor(private readonly servico: FarmaerpService) {}

  @Get()
  @RequerPermissao('entrega.configurar')
  painel(@EmpresaAtual() empresaId: string): Promise<PainelFarmaerp> {
    return this.servico.painel(empresaId);
  }

  @Post('chave')
  @HttpCode(200)
  @RequerPermissao('entrega.configurar')
  chave(@EmpresaAtual() empresaId: string, @UsuarioAtual() u: UsuarioRequisicao): Promise<{ chave: string; painel: PainelFarmaerp }> {
    return this.servico.gerarChave(empresaId, u.id);
  }

  @Post('desligar')
  @HttpCode(200)
  @RequerPermissao('entrega.configurar')
  desligar(@EmpresaAtual() empresaId: string, @UsuarioAtual() u: UsuarioRequisicao): Promise<PainelFarmaerp> {
    return this.servico.desligar(empresaId, u.id);
  }

  @Put()
  @RequerPermissao('entrega.configurar')
  salvar(@EmpresaAtual() empresaId: string, @Body() dto: ConfigFarmaerpDto, @UsuarioAtual() u: UsuarioRequisicao): Promise<PainelFarmaerp> {
    return this.servico.salvarConfig(empresaId, { filialId: dto.filialId ?? null, apiUrl: dto.apiUrl ?? null, chamarAutomatico: dto.chamarAutomatico }, u.id);
  }
}
