import { AppState, Platform, Vibration } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Speech from 'expo-speech';
import { File, Paths } from 'expo-file-system';
import type { OfertaResumo } from '../../../packages/shared/src/entregas-chamadas';
import { formatarCentavos, ROTULO_TIPO_CHAMADA, textoFaladoDaOferta } from './regras';

/**
 * Aviso de oferta sem Firebase: a tarefa de localização roda a cada 20 s mesmo com a tela
 * apagada e a resposta traz a oferta; daqui sai uma notificação local, com o som de alerta
 * (assets/sons/chamada.wav, gerado pelo Flow) e vibração longa.
 *
 * O Android não deixa mudar som nem vibração de um canal já criado: mudou um dos dois, crie um
 * canal com outro nome e apague o antigo em CANAIS_ANTIGOS.
 */
const CANAL = 'chamadas-alerta';
const CANAIS_ANTIGOS = ['ofertas'];
const SOM = 'chamada.wav';
/** Uns 6 s: espera, vibra, pausa, vibra… (milissegundos). */
export const VIBRACAO_CHAMADA = [0, 1000, 400, 1000, 400, 1000, 400, 1600];
let ultimaAvisada: string | null = null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

let canalPronto: Promise<void> | null = null;

/** Cria o canal uma vez por processo (app atualizado ainda sem o canal novo também avisa). */
function criarCanal(): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve();
  canalPronto ??= (async () => {
    await Notifications.setNotificationChannelAsync(CANAL, {
      name: 'Chamadas para você',
      description: 'Nova chamada oferecida: som de alerta e vibração longa.',
      importance: Notifications.AndroidImportance.MAX,
      sound: SOM,
      enableVibrate: true,
      vibrationPattern: VIBRACAO_CHAMADA,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
    for (const antigo of CANAIS_ANTIGOS) await Notifications.deleteNotificationChannelAsync(antigo).catch(() => undefined);
  })().catch((e) => {
    canalPronto = null;
    throw e;
  });
  return canalPronto;
}

export async function prepararNotificacoes(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  await criarCanal();
  const atual = await Notifications.getPermissionsAsync();
  if (atual.granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** Uma vez por oferta. */
export async function avisarOferta(o: OfertaResumo): Promise<void> {
  if (Platform.OS === 'web' || ultimaAvisada === o.id) return;
  ultimaAvisada = o.id;
  // Com o app na frente, vibra daqui também: alguns aparelhos não vibram a notificação do app aberto.
  if (AppState.currentState === 'active') Vibration.vibrate(VIBRACAO_CHAMADA);
  await criarCanal();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: `Nova chamada: ${formatarCentavos(o.valorCentavos)}`,
      body: `${ROTULO_TIPO_CHAMADA[o.tipo]} · ${o.empresa} · ${o.origemResumo} → ${o.destinoResumo}. Abra para aceitar.`,
      sound: SOM,
      vibrate: VIBRACAO_CHAMADA,
      priority: Notifications.AndroidNotificationPriority.MAX,
      data: { ofertaId: o.id },
    },
    trigger: Platform.OS === 'android' ? { channelId: CANAL } : null,
  });
  // Depois do toque de alerta, a voz: dá para ouvir dirigindo, pelo som do carro se o celular estiver ligado nele.
  if (await vozLigada()) {
    await new Promise((ok) => setTimeout(ok, ESPERA_ANTES_DA_VOZ_MS));
    falar(textoFaladoDaOferta(o));
  }
}

// Voz da chamada nova -------------------------------------------------------------------------
// Ligada por padrão; desligar fica guardado no aparelho (guia Avisos).
const ARQUIVO_VOZ = 'voz-chamadas.txt';
const CHAVE_WEB_VOZ = `flow.entregador.${ARQUIVO_VOZ}`;
/** O toque de alerta dura uns 2 s: a voz vem logo depois, sem falar por cima. */
const ESPERA_ANTES_DA_VOZ_MS = 2500;

export async function vozLigada(): Promise<boolean> {
  try {
    if (Platform.OS === 'web') return localStorage.getItem(CHAVE_WEB_VOZ) !== '0';
    const f = new File(Paths.document, ARQUIVO_VOZ);
    return !f.exists || (await f.text()).trim() !== '0';
  } catch {
    return true;
  }
}

export function ligarVoz(ligada: boolean) {
  try {
    if (Platform.OS === 'web') localStorage.setItem(CHAVE_WEB_VOZ, ligada ? '1' : '0');
    else new File(Paths.document, ARQUIVO_VOZ).write(ligada ? '1' : '0');
  } catch {
    // Sem onde guardar: fica como estava.
  }
}

export function falar(texto: string) {
  try {
    Speech.stop();
    Speech.speak(texto, { language: 'pt-BR', rate: 1 });
  } catch {
    // Celular sem voz instalada: a notificação e a vibração continuam avisando.
  }
}

/** Para a voz ao aceitar ou recusar no meio da frase. */
export function calarVoz() {
  try {
    Speech.stop();
  } catch {
    // nada a fazer
  }
}

/** Notificações liberadas? No navegador não se aplica (nulo). */
export async function notificacoesPermitidas(): Promise<boolean | null> {
  if (Platform.OS === 'web') return null;
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch {
    return null;
  }
}
