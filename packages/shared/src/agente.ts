/**
 * Agente local e conexões de banco do ERP.
 *
 * O protocolo WebSocket entre a API e o agente está descrito em `apps/agent/PROTOCOLO.md`;
 * os tipos das mensagens ficam em `apps/api/src/agentes/protocolo.ts` (lado servidor) e
 * `apps/agent/internal/protocolo` (lado agente).
 */

export type TipoBanco = 'POSTGRES' | 'MYSQL' | 'SQLSERVER';

export const TIPOS_BANCO: readonly TipoBanco[] = ['POSTGRES', 'MYSQL', 'SQLSERVER'];

export const ROTULO_TIPO_BANCO: Record<TipoBanco, string> = {
  POSTGRES: 'PostgreSQL',
  MYSQL: 'MySQL / MariaDB',
  SQLSERVER: 'SQL Server',
};

/**
 * Modo de conexão de um Sistema ERP: banco de dados (o agente lê com SQL, templates de consultas)
 * ou API (o ERP manda os dados ao Flow, como o FarmaERP em Entregas › Integração; sem consultas).
 */
export type TipoErp = TipoBanco | 'API';

export const TIPOS_ERP: readonly TipoErp[] = [...TIPOS_BANCO, 'API'];

export const ROTULO_TIPO_ERP: Record<TipoErp, string> = { ...ROTULO_TIPO_BANCO, API: 'API (FarmaERP)' };

/** ERP lido por SQL num banco; o de API não tem template de consultas. */
export function erpUsaBanco(tipo: TipoErp): tipo is TipoBanco {
  return tipo !== 'API';
}

/**
 * Conexão: banco com SQL, pasta de planilhas (no computador do agente ou no Google Drive) ou a API do
 * FarmaERP (produtos da filial pela integração de Entregas › Integração; sem agente nem senha).
 */
export type TipoConexao = TipoBanco | 'PASTA' | 'GOOGLE_DRIVE' | 'FARMAERP';

export const TIPOS_CONEXAO: readonly TipoConexao[] = [...TIPOS_BANCO, 'PASTA', 'GOOGLE_DRIVE', 'FARMAERP'];

export const ROTULO_TIPO_CONEXAO: Record<TipoConexao, string> = {
  POSTGRES: 'PostgreSQL',
  MYSQL: 'MySQL',
  SQLSERVER: 'SQL Server',
  PASTA: 'Excel/CSV em pasta do computador',
  GOOGLE_DRIVE: 'Google Drive',
  FARMAERP: 'API do FarmaERP (produtos da filial)',
};

/** Banco com SQL. O resto funciona como planilha: a consulta aponta para arquivo e aba, e `{param.busca}` filtra. */
export function ehConexaoSql(tipo: TipoConexao): tipo is TipoBanco {
  return (TIPOS_BANCO as readonly string[]).includes(tipo);
}

/** Na conexão do FarmaERP há um só "arquivo": a lista de produtos da filial. */
export const ARQUIVO_PRODUTOS_FARMAERP = 'produtos';
export const NOME_ARQUIVO_PRODUTOS_FARMAERP = 'Produtos da filial (FarmaERP)';

/**
 * A API do FarmaERP só manda a lista inteira de produtos (sem "alterados desde"): serve para buscar
 * (avulsa, posts, editor) e para as telas, mas não para a lista do dia nem para agendamentos.
 */
export const MENSAGEM_FARMAERP_SEM_LISTA =
  'A API do FarmaERP manda só a lista inteira de produtos, sem os alterados do dia: use a conexão do FarmaERP para buscar produtos (etiqueta avulsa, posts, telas), não para a lista do dia nem para agendamentos.';

export const PORTA_PADRAO_BANCO: Record<TipoBanco, number> = {
  POSTGRES: 5432,
  MYSQL: 3306,
  SQLSERVER: 1433,
};

export interface AgenteResumo {
  id: string;
  nome: string;
  ativo: boolean;
  online: boolean;
  /** Já trocou o código de ativação por um token. */
  ativado: boolean;
  versao: string | null;
  hostname: string | null;
  sistemaOperacional: string | null;
  ultimoContatoEm: string | null;
  ativadoEm: string | null;
  /** Há um código de ativação pendente e ainda válido. */
  codigoAtivacaoExpiraEm: string | null;
  totalConexoes: number;
  criadoEm: string;
}

/** Devolvido uma única vez, ao criar o agente ou gerar novo código. */
export interface CodigoAtivacaoResposta {
  agente: AgenteResumo;
  codigo: string;
  expiraEm: string;
  /** CNPJ que o técnico digita junto com o código. */
  cnpj: string;
}

export interface AtivacaoAgenteResposta {
  token: string;
  agenteId: string;
  agenteNome: string;
  empresaNome: string;
}

export interface ConexaoBancoResumo {
  id: string;
  /** Nulo no Google Drive: quem lê é a API. */
  agenteId: string | null;
  nome: string;
  tipo: TipoConexao;
  host: string;
  porta: number;
  banco: string;
  usuario: string;
  /** A senha nunca volta para o navegador; só se sabe se há uma gravada. */
  temSenha: boolean;
  opcoes: OpcoesConexao;
  ativo: boolean;
  criadoEm: string;
}

export interface OpcoesConexao {
  /** PostgreSQL: disable | require | verify-full. MySQL: false | true | skip-verify. SQL Server: disable | true | false. */
  ssl?: string;
  /** SQL Server: instância nomeada (ex.: SQLEXPRESS). */
  instancia?: string;
  /** Tempo máximo de cada consulta, em segundos. */
  tempoLimiteSegundos?: number;
}

export interface ResultadoConsulta {
  colunas: { nome: string; tipo: string }[];
  linhas: unknown[][];
  /** Havia mais linhas que o limite pedido. */
  truncado: boolean;
  duracaoMs: number;
}

export interface ResultadoTesteConexao {
  ok: boolean;
  versaoServidor: string | null;
  duracaoMs: number;
}
