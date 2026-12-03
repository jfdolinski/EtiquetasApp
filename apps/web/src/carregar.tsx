import { Component, lazy, type ComponentType, type ReactNode } from 'react';

const CHAVE = 'flow.recarregou-em';
const INTERVALO_MS = 30_000;

/** Recarrega a página uma vez; sem sessionStorage ou logo depois de outra tentativa, não (evita repetir sem fim). */
function recarregarUmaVez(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(CHAVE) ?? 0) < INTERVALO_MS) return false;
    sessionStorage.setItem(CHAVE, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

/**
 * `lazy` que sobrevive a uma publicação: a aba aberta antes dela pede arquivos que não existem mais,
 * e recarregar traz a versão nova. Sem internet não recarrega, para não perder a tela aberta.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function carregarTela<T extends ComponentType<any>>(importar: () => Promise<{ default: T }>) {
  return lazy(() =>
    importar().catch((erro: unknown) => {
      if (navigator.onLine && recarregarUmaVez()) return new Promise<{ default: T }>(() => undefined);
      throw erro;
    }),
  );
}

/** Um erro numa tela mostra este aviso, em vez de deixar a página inteira em branco. */
export class LimiteDeErro extends Component<{ children: ReactNode }, { falhou: boolean }> {
  override state = { falhou: false };

  static getDerivedStateFromError() {
    return { falhou: true };
  }

  override render() {
    if (!this.state.falhou) return this.props.children;
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-center">
        <h1 className="font-display text-xl font-bold text-slate-900">Não foi possível abrir esta tela</h1>
        <p className="max-w-md text-slate-600">Confira a internet e tente de novo. Se continuar, fale com o suporte.</p>
        <button type="button" className="rounded-lg bg-blue-600 px-5 py-2.5 font-semibold text-white" onClick={() => window.location.reload()}>
          Recarregar a página
        </button>
      </div>
    );
  }
}
