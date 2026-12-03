/**
 * Separação dos pedidos: fases com tempo, conferência dos produtos pela leitura e auditoria do pedido.
 * A separação acontece com o pedido ainda recebido (NOVO); concluir é aceitar, e é aí que ele segue
 * (cliente, entregador e FarmaERP).
 */
import { normalizarCodigoBarras } from './banidos';
import { rotuloSituacaoPedido, type ItemConferido, type ModalidadeEntrega, type SituacaoPedido } from './pedidos';

export const FASES_PEDIDO = ['A_SEPARAR', 'SEPARANDO', 'AGUARDANDO_CLIENTE', 'PRONTO', 'SAIU'] as const;
export type FasePedido = (typeof FASES_PEDIDO)[number];

export const ROTULO_FASE: Record<FasePedido, { titulo: string; ajuda: string }> = {
  A_SEPARAR: { titulo: 'A separar', ajuda: 'Do pedido recebido até alguém começar.' },
  SEPARANDO: { titulo: 'Em separação', ajuda: 'De começar até concluir a separação.' },
  AGUARDANDO_CLIENTE: { titulo: 'Aguardando o cliente', ajuda: 'Da alteração enviada até o cliente responder.' },
  PRONTO: { titulo: 'Pronto', ajuda: 'Da separação concluída até sair para entrega ou avisar que está pronto para retirar.' },
  SAIU: { titulo: 'A caminho ou para retirar', ajuda: 'De sair (ou ficar pronto para retirar) até concluir.' },
};

/** A fase do pedido. Igual à função `fase_do_pedido` do banco, que abre e fecha os tempos. Nula: terminou. */
export function faseDoPedido(p: { situacao: SituacaoPedido; aguardandoCliente: boolean; separando: boolean }): FasePedido | null {
  if (p.situacao === 'CONCLUIDO' || p.situacao === 'CANCELADO') return null;
  if (p.aguardandoCliente) return 'AGUARDANDO_CLIENTE';
  if (p.situacao === 'NOVO') return p.separando ? 'SEPARANDO' : 'A_SEPARAR';
  return p.situacao === 'EM_SEPARACAO' ? 'PRONTO' : 'SAIU';
}

/** O nome da fase para a loja (painel e aplicativo): o pedido de retirar não "sai". */
export function rotuloAndamento(fase: FasePedido | null | undefined, s: SituacaoPedido, modalidade: ModalidadeEntrega): string {
  return !fase || fase === 'SAIU' ? rotuloSituacaoPedido(s, modalidade) : ROTULO_FASE[fase].titulo;
}

/** Os passos do acompanhamento do cliente. "Separado", e não "Pronto", para ninguém vir buscar antes da hora. */
export const passosDoCliente = (modalidade: ModalidadeEntrega): string[] => ['Recebido', 'Em separação', 'Separado', rotuloSituacaoPedido('PRONTO', modalidade), 'Concluído'];

/** Em que passo o pedido está; -1 no cancelado. */
export function passoDoCliente(s: SituacaoPedido, separando: boolean): number {
  if (s === 'NOVO') return separando ? 1 : 0;
  return { EM_SEPARACAO: 2, PRONTO: 3, CONCLUIDO: 4, CANCELADO: -1 }[s];
}

export interface ConfigSeparacao {
  /** Só conclui a separação com todos os produtos conferidos. */
  exigirConferencia: boolean;
  /** Minutos de cada fase; nulo = só mostra o tempo, sem limite. */
  prazos: Record<FasePedido, number | null>;
}

export const CONFIG_SEPARACAO_PADRAO: ConfigSeparacao = {
  exigirConferencia: false,
  prazos: { A_SEPARAR: null, SEPARANDO: null, AGUARDANDO_CLIENTE: null, PRONTO: null, SAIU: null },
};
export const MAX_PRAZO_FASE = 1440;

/** Só o que é conhecido; configuração antiga, sem o campo, vale o padrão. */
export function separacaoVigente(c: unknown): ConfigSeparacao {
  const s = (c ?? {}) as Partial<ConfigSeparacao>;
  return {
    exigirConferencia: s.exigirConferencia === true,
    prazos: Object.fromEntries(FASES_PEDIDO.map((f) => [f, s.prazos?.[f] ?? null])) as ConfigSeparacao['prazos'],
  };
}

export function problemaNaConfigSeparacao(s: ConfigSeparacao): string | null {
  for (const f of FASES_PEDIDO) {
    const v = s.prazos[f];
    if (v !== null && (!Number.isInteger(v) || v < 1 || v > MAX_PRAZO_FASE)) return `${ROTULO_FASE[f].titulo}: o tempo vai de 1 a ${MAX_PRAZO_FASE} minutos, ou vazio para não ter limite.`;
  }
  return null;
}

export type SinalTempo = 'SEM_LIMITE' | 'NO_PRAZO' | 'QUASE' | 'ESTOURADO';

/** QUASE a partir de 80 % do limite. */
export function sinalDoTempo(segundos: number, prazoMinutos: number | null): SinalTempo {
  if (!prazoMinutos) return 'SEM_LIMITE';
  const limite = prazoMinutos * 60;
  if (segundos > limite) return 'ESTOURADO';
  return segundos >= limite * 0.8 ? 'QUASE' : 'NO_PRAZO';
}

/** "04:07", "1:02:30", "2 d 03:10:00". */
export function textoTempo(segundos: number): string {
  const s = Math.max(0, Math.floor(segundos));
  const dois = (n: number) => String(n).padStart(2, '0');
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const resto = `${dois(Math.floor((s % 3600) / 60))}:${dois(s % 60)}`;
  if (d) return `${d} d ${dois(h)}:${resto}`;
  return h ? `${h}:${resto}` : resto;
}

/** O tempo da fase de agora, medido pelo relógio do servidor. */
export interface TempoFase {
  fase: FasePedido;
  /** Nulo: o pedido é de antes do controle de tempo. */
  segundos: number | null;
  prazoMinutos: number | null;
}

export interface SeparacaoPedido {
  porId: string;
  porNome: string;
  em: string;
  /** Com quem está olhando a tela. */
  minha: boolean;
}

/** Unidades conferidas de cada produto (código → quantidade). */
export type Conferencia = Record<string, number>;

/** A conferência nunca passa do que o pedido tem (a alteração aceita pode ter diminuído). */
export function conferidoDe(item: Pick<ItemConferido, 'codigo' | 'quantidade'>, c: Conferencia | null | undefined): number {
  return Math.min(item.quantidade, Math.max(0, c?.[item.codigo] ?? 0));
}

export function progressoConferencia(itens: ItemConferido[], c: Conferencia | null | undefined): { conferidas: number; total: number; completa: boolean } {
  const total = itens.reduce((n, i) => n + i.quantidade, 0);
  const conferidas = itens.reduce((n, i) => n + conferidoDe(i, c), 0);
  return { conferidas, total, completa: conferidas === total };
}

/** O produto do código lido: código de barras ou código do produto, sem ligar para zeros à esquerda. */
export function itemDoCodigo(itens: ItemConferido[], lido: string): ItemConferido | null {
  const bruto = lido.trim();
  if (!bruto) return null;
  const barras = normalizarCodigoBarras(bruto);
  return itens.find((i) => barras && i.codigoBarras && normalizarCodigoBarras(i.codigoBarras) === barras) ?? itens.find((i) => i.codigo.trim().toLowerCase() === bruto.toLowerCase()) ?? null;
}

export interface FaseRegistrada {
  fase: FasePedido;
  inicio: string;
  fim: string | null;
  segundos: number;
  prazoMinutos: number | null;
}

export interface EventoAuditoria {
  id: string;
  em: string;
  /** EVENTO (o que alguém fez), CONFERENCIA (leituras) ou CAMPOS (valor antes e depois). */
  tipo: 'EVENTO' | 'CONFERENCIA' | 'CAMPOS';
  texto: string;
  /** Nulo em EVENTO: foi o cliente ou o sistema. */
  por: string | null;
  campos: { campo: string; de: string; para: string }[];
}

export interface AuditoriaDoPedido {
  numero: number;
  fases: FaseRegistrada[];
  /** Soma de cada fase (o pedido pode passar mais de uma vez pela mesma). */
  totais: { fase: FasePedido; segundos: number; vezes: number; prazoMinutos: number | null }[];
  eventos: EventoAuditoria[];
  /** Pedido de antes do controle: a auditoria só tem o que veio depois. */
  incompleta: boolean;
}

/** Soma por fase, na ordem do caminho do pedido. */
export function totaisDasFases(fases: FaseRegistrada[]): AuditoriaDoPedido['totais'] {
  return FASES_PEDIDO.map((fase) => {
    const dela = fases.filter((f) => f.fase === fase);
    return { fase, segundos: dela.reduce((n, f) => n + f.segundos, 0), vezes: dela.length, prazoMinutos: dela.at(-1)?.prazoMinutos ?? null };
  }).filter((t) => t.vezes > 0);
}
