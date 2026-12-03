import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { CatalogoPublico } from '@etiquetas/shared';

type Ponto = { lat: number; lon: number };
const ZOOM_MINIMO = 16;

/** O pino fica parado no meio e o mapa anda por baixo: no celular é mais fácil que arrastar um alvo pequeno. */
export default function MapaPino({ mapa: cfg, ponto, origem, aoConfirmar }: { mapa: NonNullable<CatalogoPublico['mapa']>; ponto: Ponto | null; origem: 'ENDERECO' | 'LOJA' | 'CELULAR' | null; aoConfirmar: (p: Ponto) => void }) {
  const elemento = useRef<HTMLDivElement>(null);
  const mapa = useRef<L.Map | null>(null);
  const [zoom, setZoom] = useState(ponto ? 17 : 4);
  const [mexeu, setMexeu] = useState(false);

  useEffect(() => {
    if (!elemento.current) return;
    const m = L.map(elemento.current, { zoomControl: true, scrollWheelZoom: 'center', doubleClickZoom: 'center', touchZoom: 'center', zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false });
    L.tileLayer(cfg.blocos, { maxZoom: cfg.zoomMaximo, attribution: cfg.atribuicao }).addTo(m);
    m.setView(ponto ? [ponto.lat, ponto.lon] : [-15.78, -47.93], ponto ? 17 : 4);
    m.on('zoomend', () => setZoom(m.getZoom()));
    m.on('dragend', () => setMexeu(true));
    // Tocar no mapa leva o pino para lá.
    m.on('click', (e: L.LeafletMouseEvent) => {
      m.panTo(e.latlng, { animate: false });
      setMexeu(true);
    });
    mapa.current = m;
    return () => {
      m.stop();
      m.off();
      m.remove();
      mapa.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const achou = origem === 'ENDERECO' || origem === 'CELULAR';
  const falta = !achou && !mexeu ? 'Arraste o mapa até o pino ficar no seu endereço.' : zoom < ZOOM_MINIMO ? 'Aproxime o mapa para marcar o lugar certo.' : null;
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-700">{achou ? 'O pino está no lugar certo? Se não estiver, arraste o mapa até ele ficar na sua porta.' : 'Não achamos este endereço no mapa. Arraste o mapa até o pino ficar na sua porta.'}</p>
      <div className="relative">
        <div ref={elemento} className="z-0 h-[55vh] min-h-72 w-full rounded-lg border border-slate-200" data-testid="mapa-pino" />
        <svg aria-hidden="true" viewBox="0 0 24 32" className="pointer-events-none absolute top-1/2 left-1/2 z-10 h-10 w-8 -translate-x-1/2 -translate-y-full drop-shadow">
          <path d="M12 0C5.4 0 0 5.4 0 12c0 8.6 12 20 12 20s12-11.4 12-20C24 5.4 18.6 0 12 0z" className="fill-blue-600" />
          <circle cx="12" cy="12" r="5" fill="#fff" />
        </svg>
      </div>
      {falta && <p className="text-sm text-amber-700">{falta}</p>}
      <button
        type="button"
        disabled={!!falta}
        className="w-full rounded-full bg-blue-600 py-3 text-base font-semibold text-white disabled:bg-slate-300"
        onClick={() => {
          const c = mapa.current?.getCenter();
          if (c) aoConfirmar({ lat: Number(c.lat.toFixed(6)), lon: Number(c.lng.toFixed(6)) });
        }}
      >
        Confirmar este local
      </button>
    </div>
  );
}
