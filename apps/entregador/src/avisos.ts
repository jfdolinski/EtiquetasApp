import { AppState, Platform, Vibration } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { OfertaResumo } from '../../../packages/shared/src/entregas-chamadas';
import { formatarCentavos, ROTULO_TIPO_CHAMADA } from './regras';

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
