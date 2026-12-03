import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { formatarCnpj, type CadastrosPendentes, type CodigoPermissao, type EmpresaResumo } from '@etiquetas/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { BannerCobranca } from './BannerCobranca';
import { BannerPublicidade } from './BannerPublicidade';
import { Relogio } from './Relogio';

interface ItemMenu {
  para: string;
  rotulo: string;
  permissao?: CodigoPermissao;
  superAdmin?: boolean;
  /** Grupo do menu: com quase 30 itens, o título do grupo diz onde procurar. */
  grupo: string;
}

const MENU: ItemMenu[] = [
  { para: '/', rotulo: 'Início', grupo: '' },
  { para: '/hoje', rotulo: 'Lista do dia', permissao: 'imprimir', grupo: 'Etiquetas' },
  { para: '/avulsa', rotulo: 'Etiqueta avulsa', permissao: 'imprimir', grupo: 'Etiquetas' },
  { para: '/historico', rotulo: 'Histórico de impressão', permissao: 'imprimir', grupo: 'Etiquetas' },
  { para: '/agendamentos', rotulo: 'Agendamentos', permissao: 'agendamento.ver', grupo: 'Etiquetas' },
  { para: '/banidos', rotulo: 'Produtos banidos', permissao: 'produto_banido.ver', grupo: 'Etiquetas' },
  { para: '/modelos', rotulo: 'Modelos de etiqueta', permissao: 'etiqueta.modelo.ver', grupo: 'Etiquetas' },
  { para: '/impressoras', rotulo: 'Impressoras', permissao: 'impressora.ver', grupo: 'Etiquetas' },
  { para: '/pedidos', rotulo: 'Pedidos', permissao: 'pedido.ver', grupo: 'Vendas' },
  { para: '/entregas', rotulo: 'Entregas', permissao: 'entrega.ver', grupo: 'Vendas' },
  { para: '/posts', rotulo: 'Posts', permissao: 'post.ver', grupo: 'Vendas' },
  { para: '/telas', rotulo: 'Telas', permissao: 'tela.ver', grupo: 'Vendas' },
  { para: '/notas-fiscais', rotulo: 'Notas fiscais', permissao: 'nfse.ver', grupo: 'Vendas' },
  { para: '/agentes', rotulo: 'Agentes', permissao: 'agente.ver', grupo: 'Dados do ERP' },
  { para: '/bancos', rotulo: 'Conexões de dados', permissao: 'agente.ver', grupo: 'Dados do ERP' },
  { para: '/consultas', rotulo: 'Consultas SQL', permissao: 'sql.ver', grupo: 'Dados do ERP' },
  { para: '/referencias', rotulo: 'Índice de campos', permissao: 'sql.ver', grupo: 'Dados do ERP' },
  { para: '/empresas', rotulo: 'Empresas', superAdmin: true, grupo: 'Plataforma' },
  { para: '/erps', rotulo: 'Sistemas ERP', superAdmin: true, grupo: 'Plataforma' },
  { para: '/cobranca', rotulo: 'Cobrança', superAdmin: true, grupo: 'Plataforma' },
  { para: '/plataforma/notas-fiscais', rotulo: 'Notas fiscais', superAdmin: true, grupo: 'Plataforma' },
  { para: '/banners', rotulo: 'Banners', superAdmin: true, grupo: 'Plataforma' },
  { para: '/entregadores', rotulo: 'Entregadores', superAdmin: true, grupo: 'Plataforma' },
  { para: '/saude', rotulo: 'Saúde do sistema', superAdmin: true, grupo: 'Plataforma' },
  { para: '/usuarios', rotulo: 'Usuários', permissao: 'usuario.ver', grupo: 'Equipe e conta' },
  { para: '/perfis', rotulo: 'Perfis e permissões', permissao: 'perfil.ver', grupo: 'Equipe e conta' },
  { para: '/assinatura', rotulo: 'Assinatura', permissao: 'empresa.ver', grupo: 'Equipe e conta' },
  { para: '/notificacoes', rotulo: 'Notificações', permissao: 'notificacao.ver', grupo: 'Equipe e conta' },
  { para: '/auditoria', rotulo: 'Auditoria', permissao: 'auditoria.ver', grupo: 'Equipe e conta' },
  { para: '/suporte', rotulo: 'Suporte', permissao: 'suporte.abrir', grupo: 'Equipe e conta' },
  { para: '/minha-conta', rotulo: 'Minha conta', grupo: 'Equipe e conta' },
];

function SeletorEmpresa() {
  const { empresaId, selecionarEmpresa } = useAuth();
  const { data: empresas = [] } = useQuery({
    queryKey: ['empresas'],
    queryFn: () => api<EmpresaResumo[]>('/empresas'),
  });

  return (
    <select
      value={empresaId ?? ''}
      onChange={(e) => selecionarEmpresa(e.target.value || null)}
      className="max-w-64 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
      aria-label="Empresa em que você está operando"
    >
      <option value="">Selecione uma empresa…</option>
      {empresas.map((e) => (
        <option key={e.id} value={e.id}>
          {e.nomeFantasia || e.razaoSocial} · {formatarCnpj(e.cnpj)}
        </option>
      ))}
    </select>
  );
}

function Sino() {
  const { empresaId, pode } = useAuth();
  const { data } = useQuery({
    queryKey: ['notificacoes-nao-lidas', empresaId],
    queryFn: () => api<{ quantidade: number }>('/notificacoes/nao-lidas'),
    enabled: !!empresaId && pode('notificacao.ver'),
    refetchInterval: 60_000,
  });
  if (!empresaId || !pode('notificacao.ver')) return null;
  const n = data?.quantidade ?? 0;
  return (
    <Link to="/notificacoes" className="relative rounded-lg px-2 py-1 text-sm text-slate-600 hover:bg-slate-100" aria-label={n ? `Notificações: ${n} sem ler` : 'Notificações'} title="Notificações">
      🔔
      {n > 0 && <span className="absolute -top-1 -right-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[11px] font-semibold leading-4 text-white">{n > 99 ? '99+' : n}</span>}
    </Link>
  );
}

/** Quantos pedidos do "Cadastre-se" esperam por quem está logado, em cada item do menu. */
function usePendencias(): Record<string, number> {
  const { usuario, empresaId, pode } = useAuth();
  const podeAprovar = !!empresaId && pode('usuario.editar');
  const { data: usuarios } = useQuery({
    queryKey: ['usuarios-pendentes', empresaId],
    queryFn: () => api<{ quantidade: number }>('/usuarios/pendentes/contagem'),
    enabled: podeAprovar,
    refetchInterval: 60_000,
  });
  const { data: plataforma } = useQuery({
    queryKey: ['cadastros-pendentes'],
    queryFn: () => api<CadastrosPendentes>('/cadastros/pendentes'),
    enabled: !!usuario?.superAdmin,
    refetchInterval: 60_000,
  });
  const veSuporte = !!usuario?.superAdmin || (!!empresaId && pode('suporte.abrir'));
  const { data: suporte } = useQuery({
    queryKey: ['suporte-nao-lidas', empresaId, usuario?.superAdmin],
    queryFn: () => api<{ quantidade: number; abertos?: number }>(usuario?.superAdmin ? '/plataforma/suporte/nao-lidas' : '/suporte/nao-lidas'),
    enabled: veSuporte,
    refetchInterval: 60_000,
  });
  return {
    '/suporte': veSuporte ? (usuario?.superAdmin ? (suporte?.abertos ?? 0) : (suporte?.quantidade ?? 0)) : 0,
    '/usuarios': podeAprovar ? (usuarios?.quantidade ?? 0) : 0,
    '/empresas': (plataforma?.empresas.length ?? 0) + (plataforma?.usuarios.length ?? 0),
  };
}

const CHAVE_TRAVADO = 'flow.menu-travado';

function lerTravado(): boolean {
  try {
    return localStorage.getItem(CHAVE_TRAVADO) === '1';
  } catch {
    return false;
  }
}

/** Menu lateral recolhido numa faixa: abre com o mouse, toque ou teclado, e pode ser travado aberto (guardado no navegador). */
function useMenuLateral() {
  const [travado, setTravado] = useState(lerTravado);
  const [aberto, setAberto] = useState(false);
  const barra = useRef<HTMLElement>(null);
  const espera = useRef<number | undefined>(undefined);
  const agendar = (valor: boolean, ms: number) => {
    window.clearTimeout(espera.current);
    espera.current = window.setTimeout(() => setAberto(valor), ms);
  };
  const definir = (valor: boolean) => {
    window.clearTimeout(espera.current);
    setAberto(valor);
  };
  useEffect(() => () => window.clearTimeout(espera.current), []);
  useEffect(() => {
    if (!aberto || travado) return;
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && setAberto(false);
    const fora = (e: PointerEvent) => !barra.current?.contains(e.target as Node) && setAberto(false);
    window.addEventListener('keydown', tecla);
    window.addEventListener('pointerdown', fora);
    return () => {
      window.removeEventListener('keydown', tecla);
      window.removeEventListener('pointerdown', fora);
    };
  }, [aberto, travado]);
  const alternarTrava = () => {
    const novo = !travado;
    setTravado(novo);
    definir(!novo);
    try {
      localStorage.setItem(CHAVE_TRAVADO, novo ? '1' : '0');
    } catch {
      // Sem armazenamento, vale só até recarregar.
    }
  };
  // Os mapas só se ajustam à largura nova com o evento de resize.
  useEffect(() => {
    window.dispatchEvent(new Event('resize'));
  }, [travado]);
  return { barra, travado, aberto: travado || aberto, agendar, definir, alternarTrava };
}

export function Layout() {
  const { usuario, sair, pode } = useAuth();
  const pendencias = usePendencias();
  const menu = useMenuLateral();
  const { pathname } = useLocation();
  if (!usuario) return null;

  const itens = MENU.filter((i) => (i.superAdmin ? usuario.superAdmin : !i.permissao || pode(i.permissao)));

  const grupos = itens.reduce<{ titulo: string; itens: ItemMenu[] }[]>((lista, i) => {
    const ultimo = lista[lista.length - 1];
    if (ultimo && ultimo.titulo === i.grupo) ultimo.itens.push(i);
    else lista.push({ titulo: i.grupo, itens: [i] });
    return lista;
  }, []);

  const atual = itens.find((i) => i.para === pathname) ?? itens.find((i) => i.para !== '/' && pathname.startsWith(`${i.para}/`));
  const totalPendencias = itens.reduce((n, i) => n + (pendencias[i.para] ?? 0), 0);

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <div className={`md:shrink-0 ${menu.travado ? 'md:w-64' : 'md:w-14'}`}>
      <aside
        ref={menu.barra}
        data-testid="barra-lateral"
        onPointerEnter={(e) => e.pointerType === 'mouse' && menu.agendar(true, 120)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && menu.agendar(false, 300)}
        onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && menu.definir(false)}
        className={`bg-grafite text-slate-300 md:fixed md:inset-y-0 md:left-0 md:z-40 md:overflow-x-hidden md:transition-[width] md:duration-150 ${menu.aberto ? 'md:w-64 md:overflow-y-auto' : 'md:w-14 md:overflow-y-hidden'} ${menu.aberto && !menu.travado ? 'md:shadow-2xl' : ''}`}
      >
        {!menu.aberto && (
          <button
            type="button"
            aria-label="Abrir menu"
            aria-expanded={false}
            onClick={(e) => {
              menu.definir(true);
              // Pelo teclado, o foco segue para o menu que abriu.
              if (e.detail === 0) requestAnimationFrame(() => menu.barra.current?.querySelector<HTMLElement>('nav a')?.focus());
            }}
            className="absolute inset-0 hidden w-14 flex-col items-center gap-5 pt-5 hover:bg-grafite-claro md:flex"
          >
            <img src="/favicon.svg" alt="" className="h-8 w-8" />
            <span className="relative">
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
              {totalPendencias > 0 && <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-blue-600" title="Há itens aguardando no menu" />}
            </span>
            {atual && <span className="font-display text-sm font-semibold text-white [writing-mode:vertical-rl]">{atual.rotulo}</span>}
          </button>
        )}
        <div className={`md:w-64 ${menu.aberto ? '' : 'md:invisible'}`}>
        <div className="relative px-5 pt-5 pb-4">
          <button
            type="button"
            onClick={menu.alternarTrava}
            aria-pressed={menu.travado}
            aria-label="Travar menu aberto"
            title={menu.travado ? 'Destravar: o menu volta a recolher' : 'Travar o menu aberto'}
            className={`absolute top-5 right-3 hidden rounded-md p-1.5 hover:bg-grafite-claro hover:text-white md:block ${menu.travado ? 'text-white' : 'text-slate-400'}`}
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="5" y="11" width="14" height="9" rx="2" fill={menu.travado ? 'currentColor' : 'none'} />
              <path d={menu.travado ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V8a4 4 0 0 1 7.5-2'} />
            </svg>
          </button>
          <div className="flex items-center gap-2.5 font-display text-xl font-extrabold tracking-tight text-white">
            <img src="/favicon.svg" alt="" className="h-8 w-8" />
            Flow
          </div>
          <div className="mt-1 truncate text-xs text-slate-400">
            {usuario.superAdmin ? 'Administração da plataforma' : usuario.empresa?.nomeFantasia || usuario.empresa?.razaoSocial}
          </div>
        </div>
        <nav aria-label="Menu" className="flex gap-1 overflow-x-auto px-3 pb-4 md:flex-col md:gap-0 md:overflow-visible">
          {grupos.map((g) => (
            <div key={g.titulo || 'inicio'} className="contents md:mb-3 md:block">
              {g.titulo && <div className="hidden px-3 pt-2 pb-1 font-display text-xs font-semibold text-slate-500 md:block">{g.titulo}</div>}
              {g.itens.map((i) => (
                <NavLink
                  key={i.para}
                  to={i.para}
                  end={i.para === '/'}
                  onClick={() => menu.definir(false)}
                  className={({ isActive }) =>
                    `flex items-center whitespace-nowrap px-3 py-1.5 font-display text-[0.9rem] font-medium md:my-px ${isActive ? 'etiqueta-ativa' : 'rounded-md text-slate-300 hover:bg-grafite-claro hover:text-white'}`
                  }
                >
                  {i.rotulo}
                  {pendencias[i.para] > 0 && (
                    <span className="ml-auto rounded-full bg-white px-1.5 text-[11px] font-semibold leading-4 text-blue-700" title="Aguardando aprovação">{pendencias[i.para]}</span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        </div>
      </aside>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-end gap-3 border-b border-slate-200 bg-white px-4 py-2.5 sm:px-8">
          <Relogio />
          {usuario.superAdmin && <SeletorEmpresa />}
          <Sino />
          <span className="text-sm font-medium text-slate-700">{usuario.nome}</span>
          <button type="button" onClick={sair} className="rounded-lg px-2 py-1 text-sm text-slate-600 hover:bg-slate-100">
            Sair
          </button>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-7 sm:px-8">
          <BannerCobranca />
          <BannerPublicidade />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
