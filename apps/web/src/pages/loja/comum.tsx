import { type ReactNode } from 'react';
import { linkMapaRetirada, type CatalogoPublico } from '@etiquetas/shared';

export class ErroLoja extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly corpo: unknown,
  ) {
    super(message);
  }
}

export async function pedir<T>(caminho: string, corpo?: unknown): Promise<T> {
  const r = await fetch(`/api/loja/${caminho}`, corpo === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const m = j?.message;
    throw new ErroLoja(Array.isArray(m) ? m.join(' ') : typeof m === 'string' ? m : 'Não deu certo. Confira a internet e tente de novo.', r.status, j);
  }
  return j as T;
}

// O navegador pode recusar o armazenamento (aba anônima, dados bloqueados): a página funciona sem ele.
export function ler<T>(chave: string, padrao: T): T {
  try {
    const v = localStorage.getItem(chave);
    return v ? (JSON.parse(v) as T) : padrao;
  } catch {
    return padrao;
  }
}
export function gravar(chave: string, valor: unknown) {
  try {
    if (valor === null) localStorage.removeItem(chave);
    else localStorage.setItem(chave, JSON.stringify(valor));
  } catch {
    // Só não fica guardado.
  }
}

export function Voltar({ aoClicar, children }: { aoClicar: () => void; children: ReactNode }) {
  return (
    <button type="button" className="text-sm text-blue-700" onClick={aoClicar}>
      ← {children}
    </button>
  );
}

/** Abre o mapa do celular no local de retirada: pelo ponto que a loja marcou, ou pelo endereço. */
export function BotaoMapa({ endereco, ponto }: { endereco: string; ponto: CatalogoPublico['localRetirada'] }) {
  return (
    <a
      href={linkMapaRetirada(endereco, ponto)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 rounded-full border border-blue-600 px-4 py-2 text-sm font-medium text-blue-700"
      data-testid="mapa-retirada"
    >
      📍 Ver no mapa
    </a>
  );
}

export function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg bg-white p-4 shadow-sm">
      <h3 className="text-sm font-semibold text-slate-900">{titulo}</h3>
      {children}
    </section>
  );
}

export function Rotulo({ texto, children }: { texto: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm text-slate-700">{texto}</span>
      {children}
    </label>
  );
}

export function Linha({ rotulo, valor, forte }: { rotulo: string; valor: string; forte?: boolean }) {
  return (
    <div className={`flex justify-between ${forte ? 'border-t border-slate-200 pt-1.5 text-base font-bold' : ''}`}>
      <dt>{rotulo}</dt>
      <dd>{valor}</dd>
    </div>
  );
}

