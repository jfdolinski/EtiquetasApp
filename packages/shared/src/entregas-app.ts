// App do entregador (etapa 17): "cheguei" pela localização, empresas no raio e a prévia do mapa.
import { distanciaMetros } from './entregas';
import type { SituacaoChamada } from './entregas-chamadas';
import type { RegrasDirecionamento } from './entregas-direcionamento';

// "Cheguei" pela localização ------------------------------------------------------------------

/**
 * Chegou perto do lugar da vez: o servidor marca o "cheguei" sozinho com a posição que o app já
 * manda a cada 20 s (também com a tela apagada). Coletar e entregar continuam com o entregador,
 * porque pedem foto, código ou assinatura.
 */
export function chegadaPelaLocalizacao(situacao: SituacaoChamada): 'NA_COLETA' | 'NO_DESTINO' | null {
  if (situacao === 'ACEITA') return 'NA_COLETA';
  if (situacao === 'COLETADA') return 'NO_DESTINO';
  return null;
}

/** GPS impreciso não marca a chegada sozinho (o botão continua lá). */
export const PRECISAO_MAXIMA_CHEGADA_AUTOMATICA = 60;

export function precisaoBoaParaChegar(precisaoMetros: number | null | undefined): boolean {
  return precisaoMetros != null && precisaoMetros >= 0 && precisaoMetros <= PRECISAO_MAXIMA_CHEGADA_AUTOMATICA;
}

export const TEXTO_CHEGADA_AUTOMATICA = '(marcado pela localização)';

// Empresas no raio ---------------------------------------------------------------------------

export interface EmpresaNoRaio {
  id: string;
  nome: string;
  /** Da posição atual até o ponto de partida da empresa. */
  metros: number;
  /** Até onde a empresa chama entregador. */
  raioKm: number;
  preferido: boolean;
  /** Distribuição automática ligada: a chamada chega sozinha. */
  automatico: boolean;
}

/**
 * Até onde a empresa chama: o raio de atendimento (oferta manual) ou, com a distribuição automática,
 * o raio limite dela, o que for maior.
 */
export function raioDeChamadas(raioAtendimentoKm: number, regras: Pick<RegrasDirecionamento, 'automatico' | 'raioLimiteKm'>): number {
  return Math.max(raioAtendimentoKm, regras.automatico ? regras.raioLimiteKm : 0);
}

export interface EmpresaCandidata {
  id: string;
  nome: string;
  base: { lat: number; lon: number };
  raioAtendimentoKm: number;
  regras: Pick<RegrasDirecionamento, 'automatico' | 'raioLimiteKm' | 'somentePreferidos'>;
  bloqueado: boolean;
  preferido: boolean;
}

/** As empresas que podem chamar este entregador onde ele está, da mais perto para a mais longe. */
export function empresasNoRaio(posicao: { lat: number; lon: number } | null, empresas: EmpresaCandidata[]): EmpresaNoRaio[] {
  if (!posicao) return [];
  return empresas
    .filter((e) => !e.bloqueado && (!e.regras.somentePreferidos || e.preferido))
    .map((e) => ({ e, metros: Math.round(distanciaMetros(posicao, e.base)), raioKm: raioDeChamadas(e.raioAtendimentoKm, e.regras) }))
    .filter(({ metros, raioKm }) => metros <= raioKm * 1000)
    .sort((a, b) => a.metros - b.metros || a.e.nome.localeCompare(b.e.nome))
    .map(({ e, metros, raioKm }) => ({ id: e.id, nome: e.nome, metros, raioKm, preferido: e.preferido, automatico: e.regras.automatico }));
}

// Prévia do mapa (blocos do OpenStreetMap, sem biblioteca) --------------------------------------

export const TAMANHO_BLOCO = 256;

function mundo(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const escala = TAMANHO_BLOCO * 2 ** zoom;
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * escala, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * escala };
}

export interface BlocoMapa {
  url: string;
  x: number;
  y: number;
}

export interface QuadroMapa {
  zoom: number;
  blocos: BlocoMapa[];
  /** Posição do ponto no quadro, em pixels. */
  projetar: (p: { lat: number; lon: number }) => { x: number; y: number };
}

/** O maior zoom (até 17) em que todos os pontos cabem no quadro, com margem; os blocos que o cobrem. */
export function quadroDoMapa(pontos: { lat: number; lon: number }[], largura: number, altura: number, margem = 36): QuadroMapa | null {
  const validos = pontos.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && !(p.lat === 0 && p.lon === 0));
  if (!validos.length || largura <= 0 || altura <= 0) return null;
  let zoom = 17;
  for (; zoom > 3; zoom--) {
    const m = validos.map((p) => mundo(p.lat, p.lon, zoom));
    const larg = Math.max(...m.map((p) => p.x)) - Math.min(...m.map((p) => p.x));
    const alt = Math.max(...m.map((p) => p.y)) - Math.min(...m.map((p) => p.y));
    if (larg <= largura - 2 * margem && alt <= altura - 2 * margem) break;
  }
  const m = validos.map((p) => mundo(p.lat, p.lon, zoom));
  const centro = { x: (Math.max(...m.map((p) => p.x)) + Math.min(...m.map((p) => p.x))) / 2, y: (Math.max(...m.map((p) => p.y)) + Math.min(...m.map((p) => p.y))) / 2 };
  const canto = { x: centro.x - largura / 2, y: centro.y - altura / 2 };
  const total = 2 ** zoom;
  const blocos: BlocoMapa[] = [];
  for (let bx = Math.floor(canto.x / TAMANHO_BLOCO); bx * TAMANHO_BLOCO < canto.x + largura; bx++) {
    for (let by = Math.floor(canto.y / TAMANHO_BLOCO); by * TAMANHO_BLOCO < canto.y + altura; by++) {
      if (by < 0 || by >= total) continue;
      const x = ((bx % total) + total) % total;
      blocos.push({ url: `https://tile.openstreetmap.org/${zoom}/${x}/${by}.png`, x: bx * TAMANHO_BLOCO - canto.x, y: by * TAMANHO_BLOCO - canto.y });
    }
  }
  return {
    zoom,
    blocos,
    projetar: (p) => {
      const w = mundo(p.lat, p.lon, zoom);
      return { x: w.x - canto.x, y: w.y - canto.y };
    },
  };
}
