# Flow Entregas (app do entregador)

React Native com Expo, Android. Fica fora do workspace do pnpm (usa `npm`), como o `apps/mobile`. Desenho do módulo: [docs/ENTREGAS.md](../../docs/ENTREGAS.md).

O entregador não é usuário de empresa: tem cadastro próprio (CPF, documentos), entra com e-mail ou CPF e senha e recebe um token `ent_...` que só serve nas rotas `/entregador/*`.

## Comandos

```bash
npm ci
npm test              # regras em src/regras.ts
npm run typecheck
npm run web           # telas no navegador; localização só com a aba aberta, sem câmera
npx expo export -p web   # build usado pelos testes de tela em apps/e2e (E2E_ENTREGADOR_URL)
```

## Voz da chamada nova

Depois do toque de alerta, o app fala a chamada (`textoFaladoDaOferta` em `regras.ts`, `expo-speech`, pt-BR): empresa, tipo, valor, distância até a coleta e percurso. Com o celular ligado no carro (Bluetooth ou Android Auto), sai pelo som do carro. Ligada por padrão; desliga na guia Avisos (arquivo `voz-chamadas.txt`). Aceitar ou recusar cala a voz.

## Chamada no app

O Início é o botão online (verde ligado, grafite desligado; tocar troca) e a lista das empresas que podem chamar o entregador onde ele está (`GET /entregador/empresas-perto`). Aceita a chamada, a tela mostra os quatro passos (ir à coleta, coletar, ir à entrega, entregar), a prévia do mapa (`MapaPrevia`: blocos do OpenStreetMap com o cabeçalho do app, linhas retas; tocar abre a navegação) e um quadro "Agora" com o lugar da vez e o que pedir. O "cheguei" é marcado pelo servidor com a posição de 20 s (GPS com precisão até 60 m, perto do lugar); o botão continua como reserva. Com o app aberto a tela não apaga (`expo-keep-awake`).

## Como o APK nasce

O workflow **Aplicativo do entregador** (`.github/workflows/entregador.yml`) compila, instala num emulador, confere que abre e chega ao cadastro e publica uma Release `entregador-<versão>-<número>`.

Colocar no ar: grave a versão da Release (ex.: `1.0.0-3`) em `release-publicada.txt`, faça commit e o deploy do serviço web. O nginx passa a servir `/downloads/flow-entregas.apk` e `/downloads/entregador-versao.txt`; o app avisa quando há versão nova.

## Segredos do GitHub

| Segredo | O que é | Sem ele |
|---|---|---|
| `ENTREGADOR_SERVIDOR` | Endereço do site (https://…), gravado no APK | A tela de entrada pede o endereço ao entregador |
| `APP_KEYSTORE_BASE64`, `APP_KEYSTORE_SENHA` | A mesma chave do outro aplicativo | APK de teste, assinado com a chave de depuração |

Ainda sem Firebase (ver "Ofertas sem Firebase"). Para ligar, o `google-services.json` terá que incluir o pacote `br.com.etiquetas.entregador`.

## Localização

Online = `expo-location` com serviço em primeiro plano (notificação fixa "Você está online"), uma posição a cada 20 s, inclusive parado (`distanceInterval: 0`). A tarefa é registrada em `src/localizacao.ts`, importado primeiro no `index.ts`, porque o Android a acorda com o app fechado. O servidor recusa posição de GPS falso (`mocked`), desconta a diária do dia e desliga quem fica 10 min sem aviso. Offline, nada é enviado.

## Ofertas sem Firebase

A resposta de cada posição enviada traz a oferta pendente, e `src/avisos.ts` toca uma notificação local (canal "Chamadas para você", `chamadas-alerta`, importância máxima) uma vez por oferta, com o som de alerta `assets/sons/chamada.wav` (gerado pelo próprio Flow, uns 3 s) e vibração longa (`VIBRACAO_CHAMADA`, uns 6 s; com o app na frente vibra também pelo `Vibration`). O Android não muda som nem vibração de canal já criado: mudou, troque o nome do canal e ponha o antigo em `CANAIS_ANTIGOS`. Com o app aberto, ele também consulta a oferta e a chamada a cada 5 s, e a oferta achada assim também avisa. O atraso máximo é o intervalo da posição (20 s), por isso o prazo padrão para aceitar é de 45 s. Oferta da distribuição automática traz `motivo` ("Você foi o 1º de 3: …"), mostrado no cartão. Com o Firebase, o aviso passa a ser imediato.

## Estrutura

- `src/regras.ts`: cópias de regras do shared; `packages/shared/src/entregas-app.test.ts` confere que continuam iguais.
- `src/api.ts`: sessão no cofre do aparelho e chamadas à API.
- `src/fila.ts`: etapas feitas sem internet, guardadas num arquivo (`expo-file-system`) e mandadas na ordem quando a internet volta.
- `src/localizacao.ts`: permissões, tarefa em segundo plano e envio da posição.
- `src/TelaEntrar.tsx` (entrar e cadastro, com `EsqueciSenha.tsx`, que só aparece se o servidor envia e-mail; o link leva para `/entregador/redefinir-senha` no site), `TelaDocumentos.tsx` (análise), `TelaInicio.tsx` (online), `TelaChamada.tsx` (oferta e chamada em andamento, com `LeitorCodigo` para a série e `Emergencia.tsx`: dois toques, posição se der em 8 s, "Ligar 190"), `TelaGanhos.tsx` (guia Extrato: período, empresa, pago/a receber, contestação e o PDF, aberto no navegador por um link de uso único), `TelaCreditos.tsx` (diárias e Pix), `TelaPerfil.tsx`, `App.tsx`.
