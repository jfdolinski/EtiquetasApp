import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { PerfilEntregador, RespostaPosicao } from '../../../packages/shared/src/entregas';
import type { Api } from './api';
import type { ChamadaEntregador } from '../../../packages/shared/src/entregas-chamadas';
import type { EmpresaNoRaio } from '../../../packages/shared/src/entregas-app';
import { formatarKm } from './regras';
import { PegarNoBalcao } from './Balcao';
import { prepararNotificacoes } from './avisos';
import { aoReceberResposta, enviarPosicao, iniciarRastreio, pararRastreio, pedirPermissoes, posicaoAtual, rastreando, type ProblemaPermissao } from './localizacao';
import { Alerta, Botao, Cartao, cores, fontes, Numero } from './ui';

const AVISO: Record<NonNullable<RespostaPosicao['aviso']>, string> = {
  SEM_CREDITO: 'Você ficou sem diárias. Compre créditos na guia Créditos para ficar online.',
  GPS_FALSO: 'Detectamos um aplicativo de localização falsa. Desligue-o para continuar online.',
  NAO_APROVADO: 'Seu cadastro não está liberado para ficar online.',
};

const PERMISSAO: Record<NonNullable<ProblemaPermissao>, string> = {
  GPS_DESLIGADO: 'A localização do celular está desligada. Ligue o GPS e tente de novo.',
  NEGADA: 'Sem permissão de localização não dá para ficar online. Permita nas configurações do aplicativo.',
  SEM_SEGUNDO_PLANO: 'Para continuar online com a tela apagada, permita a localização "o tempo todo" nas configurações do aplicativo.',
};

export function TelaInicio({ api, perfil, aoMudar, irParaCreditos, oferta, irParaAvisos, aoPegar, abrirTurnos, abrirMetas }: { api: Api; perfil: PerfilEntregador; aoMudar: (p: PerfilEntregador) => void; irParaCreditos: () => void; oferta?: ReactNode; irParaAvisos?: () => void; aoPegar?: (c: ChamadaEntregador) => void; abrirTurnos?: () => void; abrirMetas?: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [permissao, setPermissao] = useState<ProblemaPermissao>(null);
  const [ultimoEnvio, setUltimoEnvio] = useState<Date | null>(null);

  // O servidor diz que está online mas o rastreio parou (app reiniciado, celular religado): retoma.
  useEffect(() => {
    if (!perfil.online) return;
    void rastreando().then(async (ativo) => {
      if (!ativo) {
        const p = await pedirPermissoes();
        if (p === 'NEGADA' || p === 'GPS_DESLIGADO') return setPermissao(p);
        await iniciarRastreio().catch((e: Error) => setAviso(e.message));
      }
    });
  }, [perfil.online]);

  useEffect(
    () =>
      aoReceberResposta((r) => {
        if ('erro' in r) return;
        setUltimoEnvio(new Date());
        if (r.aviso) setAviso(AVISO[r.aviso]);
        if (r.online !== perfil.online || r.saldoDiarias !== perfil.saldoDiarias) aoMudar({ ...perfil, online: r.online, saldoDiarias: r.saldoDiarias });
      }),
    [perfil, aoMudar],
  );

  async function ficarOnline() {
    setAviso(null);
    setPermissao(null);
    setOcupado(true);
    try {
      const p = await pedirPermissoes();
      setPermissao(p);
      // Sem a permissão de notificação, a oferta só aparece com o app aberto.
      await prepararNotificacoes().catch(() => false);
      if (p === 'NEGADA' || p === 'GPS_DESLIGADO') return;
      const r = await enviarPosicao(await posicaoAtual(), true);
      if (r.aviso) setAviso(AVISO[r.aviso]);
      if (r.online) {
        setUltimoEnvio(new Date());
        await iniciarRastreio();
      }
      aoMudar(await api<PerfilEntregador>('/entregador/eu'));
    } catch (e) {
      setAviso((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function ficarOffline() {
    setOcupado(true);
    try {
      await pararRastreio();
      await api('/entregador/offline', { metodo: 'POST' });
      aoMudar({ ...perfil, online: false });
    } catch (e) {
      setAviso((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  const semDiaria = !perfil.diariaHoje && perfil.saldoDiarias === 0;

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <BotaoOnline online={perfil.online} ocupado={ocupado} semDiaria={semDiaria} ultimoEnvio={ultimoEnvio} onPress={() => (perfil.online ? void ficarOffline() : semDiaria ? irParaCreditos() : void ficarOnline())} />
      {!perfil.online && semDiaria && <Alerta tipo="aviso">Compre créditos para ficar online. Cada dia em que você fica online usa uma diária.</Alerta>}

      {oferta}
      {perfil.online && aoPegar && <PegarNoBalcao api={api} aoPegar={aoPegar} />}
      {aviso && <Alerta tipo="aviso">{aviso}</Alerta>}
      {/* Só o recado curto: o ajuste em si fica na guia Avisos. */}
      {permissao && <Alerta tipo="aviso">{PERMISSAO[permissao]}</Alerta>}
      {permissao && irParaAvisos && (
        <View style={{ marginBottom: 12 }}>
          <Botao titulo="Ver em Avisos" variante="secundario" onPress={irParaAvisos} />
        </View>
      )}

      <View style={estilos.numeros}>
        <Numero rotulo="Diárias disponíveis" valor={perfil.saldoDiarias} alerta={perfil.saldoDiarias === 0} />
        <Numero rotulo="Diária de hoje" valor={perfil.diariaHoje ? 'Paga' : 'Não usada'} detalhe={perfil.diariaHoje ? 'Fique online à vontade hoje.' : 'É descontada ao ficar online.'} />
      </View>
      <EmpresasPerto api={api} online={perfil.online} atualizadoEm={ultimoEnvio} />
      {abrirTurnos && <Botao titulo="Turnos das empresas" variante="secundario" onPress={abrirTurnos} />}
      {abrirMetas && (
        <View style={{ marginTop: 8 }}>
          <Botao titulo="Metas e bônus" variante="secundario" onPress={abrirMetas} />
        </View>
      )}

    </ScrollView>
  );
}

/** O botão é a própria situação: verde online, grafite offline; tocar troca. */
function BotaoOnline({ online, ocupado, semDiaria, ultimoEnvio, onPress }: { online: boolean; ocupado: boolean; semDiaria: boolean; ultimoEnvio: Date | null; onPress: () => void }) {
  const titulo = online ? 'Você está online' : 'Você está offline';
  const acao = online ? 'Toque para ficar offline' : semDiaria ? 'Toque para comprar diárias' : 'Toque para ficar online';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${titulo}. ${acao}`}
      accessibilityState={{ busy: ocupado, checked: online }}
      disabled={ocupado}
      onPress={onPress}
      style={({ pressed }) => [estilos.online, { backgroundColor: online ? cores.ok : cores.grafite, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={[estilos.chave, online && estilos.chaveLigada]}>
        <View style={[estilos.bolinha, { alignSelf: online ? 'flex-end' : 'flex-start' }]} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={estilos.onlineTitulo}>{titulo}</Text>
        <Text style={estilos.onlineTexto}>{online ? 'As empresas por perto podem te chamar.' : 'Você não recebe chamadas agora.'}</Text>
        <Text style={estilos.onlineAcao}>{ocupado ? (online ? 'Saindo…' : 'Entrando…') : acao}</Text>
        {online && ultimoEnvio ? <Text style={estilos.onlineTexto}>Localização enviada às {ultimoEnvio.toLocaleTimeString('pt-BR')}</Text> : null}
      </View>
      {ocupado ? <ActivityIndicator color={cores.branco} /> : null}
    </Pressable>
  );
}

/** As empresas que podem chamar o entregador onde ele está (pela última localização enviada). */
function EmpresasPerto({ api, online, atualizadoEm }: { api: Api; online: boolean; atualizadoEm: Date | null }) {
  const [lista, setLista] = useState<EmpresaNoRaio[] | null>(null);
  const [erro, setErro] = useState(false);
  const minuto = atualizadoEm ? Math.floor(atualizadoEm.getTime() / 60_000) : 0;
  useEffect(() => {
    let vivo = true;
    api<EmpresaNoRaio[]>('/entregador/empresas-perto')
      .then((l) => vivo && (setLista(l), setErro(false)))
      .catch(() => vivo && setErro(true));
    return () => {
      vivo = false;
    };
    // Uma vez por minuto enquanto a posição anda (e ao ficar online ou offline).
  }, [api, online, minuto]);
  if (erro && !lista) return null;
  return (
    <Cartao>
      <Text style={estilos.empresasTitulo}>{lista && lista.length ? `Empresas que podem te chamar aqui (${lista.length})` : 'Empresas que podem te chamar aqui'}</Text>
      {!lista ? (
        <ActivityIndicator color={cores.azul} />
      ) : !lista.length ? (
        <Text style={estilos.empresaDetalhe}>{online ? 'Nenhuma empresa do Flow chama entregadores onde você está agora.' : 'Fique online para ver as empresas perto de você.'}</Text>
      ) : (
        lista.map((e) => (
          <View key={e.id} style={estilos.empresa}>
            <View style={{ flex: 1 }}>
              <Text style={estilos.empresaNome}>{e.nome}{e.preferido ? '  ★' : ''}</Text>
              <Text style={estilos.empresaDetalhe}>Chama até {e.raioKm} km{e.automatico ? ' · chamadas automáticas' : ''}{e.preferido ? ' · você é preferido' : ''}</Text>
            </View>
            <Text style={estilos.empresaDistancia}>{formatarKm(e.metros)}</Text>
          </View>
        ))
      )}
      {lista && lista.length > 0 && !online ? <Text style={estilos.empresaDetalhe}>Pela última localização enviada.</Text> : null}
    </Cartao>
  );
}

const estilos = StyleSheet.create({
  online: { flexDirection: 'row', alignItems: 'center', gap: 16, borderRadius: 16, paddingVertical: 20, paddingHorizontal: 18, marginBottom: 16 },
  chave: { width: 58, height: 32, borderRadius: 16, padding: 3, backgroundColor: 'rgba(255,255,255,0.25)', justifyContent: 'center' },
  chaveLigada: { backgroundColor: 'rgba(255,255,255,0.4)' },
  bolinha: { width: 26, height: 26, borderRadius: 13, backgroundColor: cores.branco },
  onlineTitulo: { fontSize: 22, fontFamily: fontes.forte, fontWeight: '800', color: cores.branco },
  onlineTexto: { fontSize: 13, color: 'rgba(255,255,255,0.85)' },
  onlineAcao: { fontSize: 14, fontWeight: '700', color: cores.branco, marginTop: 4 },
  empresasTitulo: { fontSize: 15, fontFamily: fontes.forte, fontWeight: '700', color: cores.texto, marginBottom: 8 },
  empresa: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: cores.borda },
  empresaNome: { fontSize: 15, fontWeight: '700', color: cores.texto },
  empresaDetalhe: { fontSize: 13, color: cores.suave },
  empresaDistancia: { fontSize: 15, fontFamily: fontes.forte, fontWeight: '700', color: cores.texto },
  numeros: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginVertical: 16 },
});
