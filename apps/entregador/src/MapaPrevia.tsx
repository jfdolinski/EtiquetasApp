import { useEffect, useMemo, useState } from 'react';
import { Image, Linking, Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import type { ChamadaEntregador, ParadaChamada } from '../../../packages/shared/src/entregas-chamadas';
import { versaoDoApp } from './api';
import { posicaoAtual } from './localizacao';
import { linkNavegacao, quadroDoMapa } from './regras';
import { cores, fontes } from './ui';

/**
 * Prévia da chamada aceita: coletas, entregas e onde o entregador está, sobre os blocos do
 * OpenStreetMap (os mesmos do painel da empresa), sem biblioteca de mapa. As linhas são retas, na
 * ordem do percurso: o caminho de verdade é o do "Navegar". Tocar abre a navegação até o lugar da vez.
 */
type Marca = { lat: number; lon: number; rotulo: string; tipo: 'coleta' | 'entrega' | 'voce'; feita: boolean; daVez: boolean };

const ALTURA = 210;
// A política dos blocos do OpenStreetMap pede que o aplicativo se identifique.
const CABECALHO = { 'User-Agent': `FlowEntregas/${versaoDoApp()} (app do entregador)` };

function marcasDa(c: ChamadaEntregador): { marcas: Marca[]; daVez: ParadaChamada } {
  const indoColetar = c.situacao === 'ACEITA' || c.situacao === 'NA_COLETA';
  const coletas = c.coletas?.length ? c.coletas.map((x) => ({ p: x.parada, feita: x.coletada, ordem: x.ordem })) : [{ p: c.origem, feita: !indoColetar, ordem: 0 }];
  const destinos = c.devolvendo ? [{ p: c.destino, feita: false, ordem: 0 }] : c.destinos?.length ? c.destinos.map((d) => ({ p: d.parada, feita: d.entregue, ordem: d.ordem })) : [{ p: c.destino, feita: false, ordem: 0 }];
  const coletaVez = c.coletaAtual ?? 0;
  const entregaVez = c.paradaAtual ?? 0;
  const marcas: Marca[] = [
    ...coletas.map((x) => ({ lat: x.p.lat, lon: x.p.lon, rotulo: coletas.length > 1 ? `C${x.ordem + 1}` : 'C', tipo: 'coleta' as const, feita: x.feita, daVez: indoColetar && x.ordem === coletaVez })),
    // Devolvendo, o destino é a própria coleta: uma marca só basta.
    ...(c.devolvendo ? [] : destinos.map((d) => ({ lat: d.p.lat, lon: d.p.lon, rotulo: String(d.ordem + 1), tipo: 'entrega' as const, feita: d.feita, daVez: !indoColetar && d.ordem === entregaVez }))),
  ];
  if (c.devolvendo) marcas.forEach((m) => (m.daVez = !indoColetar && m.tipo === 'coleta'));
  return { marcas, daVez: indoColetar || c.devolvendo ? c.origem : c.destino };
}

export function MapaPrevia({ chamada }: { chamada: ChamadaEntregador }) {
  const [largura, setLargura] = useState(0);
  const [voce, setVoce] = useState<{ lat: number; lon: number } | null>(null);
  useEffect(() => {
    let vivo = true;
    const ler = () =>
      void posicaoAtual()
        .then((p) => vivo && setVoce({ lat: p.coords.latitude, lon: p.coords.longitude }))
        .catch(() => undefined);
    ler();
    const t = setInterval(ler, 30_000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, []);
  const { marcas, daVez } = useMemo(() => marcasDa(chamada), [chamada]);
  const todas = voce ? [...marcas, { ...voce, rotulo: 'Você', tipo: 'voce' as const, feita: false, daVez: false }] : marcas;
  const quadro = useMemo(() => (largura ? quadroDoMapa(todas, largura, ALTURA) : null), [largura, JSON.stringify(todas)]);
  const percurso = marcas.map((m) => quadro?.projetar(m)).filter((p): p is { x: number; y: number } => !!p);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Mapa da chamada. Toque para navegar até o lugar da vez"
      onPress={() => void Linking.openURL(linkNavegacao(daVez))}
      onLayout={(e: LayoutChangeEvent) => setLargura(Math.round(e.nativeEvent.layout.width))}
      style={estilos.quadro}
    >
      {quadro?.blocos.map((b) => (
        <Image key={b.url + b.x} source={Platform.OS === 'web' ? { uri: b.url } : { uri: b.url, headers: CABECALHO }} style={{ position: 'absolute', left: b.x, top: b.y, width: 256, height: 256 }} />
      ))}
      {percurso.slice(1).map((p, i) => {
        const a = percurso[i];
        const dx = p.x - a.x;
        const dy = p.y - a.y;
        const tamanho = Math.hypot(dx, dy);
        return <View key={i} style={[estilos.linha, { left: (a.x + p.x) / 2 - tamanho / 2, top: (a.y + p.y) / 2 - 2, width: tamanho, transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }] }]} />;
      })}
      {quadro &&
        todas.map((m, i) => {
          const p = quadro.projetar(m);
          if (m.tipo === 'voce') return <View key={i} accessibilityLabel="Você" style={[estilos.voce, { left: p.x - 9, top: p.y - 9 }]} />;
          const fundo = m.feita ? cores.ok : m.tipo === 'coleta' ? cores.laranja : cores.grafite;
          const tam = m.daVez ? 34 : 26;
          return (
            <View key={i} style={[estilos.marca, { left: p.x - tam / 2, top: p.y - tam / 2, width: tam, height: tam, borderRadius: tam / 2, backgroundColor: fundo }, m.daVez && estilos.marcaVez]}>
              <Text style={[estilos.marcaTexto, m.daVez && { fontSize: 14 }]}>{m.feita ? '✓' : m.rotulo}</Text>
            </View>
          );
        })}
      <View style={estilos.legenda} pointerEvents="none">
        <Text style={estilos.legendaTexto}>C coleta · 1, 2… entregas · ● você</Text>
      </View>
      <Text style={estilos.creditos} pointerEvents="none">
        © OpenStreetMap
      </Text>
    </Pressable>
  );
}

const estilos = StyleSheet.create({
  quadro: { height: ALTURA, borderRadius: 14, overflow: 'hidden', backgroundColor: '#e8ecef', marginVertical: 12, borderWidth: 1, borderColor: cores.borda },
  linha: { position: 'absolute', height: 4, borderRadius: 2, backgroundColor: cores.grafite, opacity: 0.55 },
  marca: { position: 'absolute', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: cores.branco },
  marcaVez: { borderWidth: 3, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 4, elevation: 4 },
  marcaTexto: { color: cores.branco, fontFamily: fontes.forte, fontWeight: '700', fontSize: 12 },
  voce: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: '#2563eb', borderWidth: 3, borderColor: cores.branco },
  legenda: { position: 'absolute', left: 8, top: 8, backgroundColor: 'rgba(255,255,255,0.9)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  legendaTexto: { fontSize: 11, color: cores.texto },
  creditos: { position: 'absolute', right: 4, bottom: 2, fontSize: 10, color: cores.suave, backgroundColor: 'rgba(255,255,255,0.8)', paddingHorizontal: 4 },
});
