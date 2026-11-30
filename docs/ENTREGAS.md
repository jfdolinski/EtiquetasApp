# Módulo de Entregas

Aplicativo para entregadores no estilo dos aplicativos de corrida: o entregador fica **online**, recebe chamadas, **aceita** sabendo antes o caminho e o valor, cumpre as etapas e comprova o serviço. A empresa acompanha num painel com o mapa dos entregadores online, escolhe o entregador ou deixa o sistema escolher por regras que ela mesma configura.

Serviços: **coleta**, **entrega** e **devolução de máquina de recebimento** (maquininha), além das entregas dos Pedidos do Flow.

## Decisões

| Assunto | Decisão |
|---|---|
| Quem é o entregador | Cadastro **da plataforma** (sem `empresa_id`, como os banners e o índice de campos). Um entregador atende **várias empresas** |
| Quem paga o serviço | **A empresa**, fora do sistema. O Flow calcula, mostra e controla o que é devido e o que foi pago, nunca movimenta dinheiro |
| Mapas | **OpenStreetMap**, atrás de uma interface própria (`ProvedorMapas`) para trocar pelo Google sem mexer nas regras |
| Créditos | Comprados pelo entregador, **confirmados à mão** pelo super-admin (Pix com comprovante). Gateway automático fica para depois |
| Aplicativo | **APK separado** ("Flow Entregas"), mesma API e mesmo monorepo (`apps/entregador`, fora do workspace como o `apps/mobile`). Android apenas |

## Quem usa o quê

- **Entregador (app):** cadastro, documentos, créditos, ficar online, receber e aceitar chamadas, rota, comprovação, histórico e extrato.
- **Empresa (site, tela Entregas):** abrir chamadas, mapa dos entregadores, escolha manual ou automática, acompanhamento, preços, regras, fechamento dos valores.
- **Super-admin (site):** aprovar entregadores, pacotes e preço dos créditos, confirmar pagamentos de créditos, regras e preços padrão da plataforma.

## Cadastro do entregador

- Público no app: nome, CPF, celular, e-mail, senha, tipo de veículo (moto, carro, bicicleta, a pé), placa quando houver, chave Pix para receber das empresas.
- Documentos: selfie, CNH (quando motorizado), CRLV; aceite dos termos (uso de localização, LGPD, custódia de maquininhas).
- Nasce **pendente** e só recebe chamadas depois de aprovado pelo super-admin (mesmo modelo do "cadastro pendente" de usuários). Recusar guarda o motivo; o entregador corrige e reenvia para análise. (Apagar os documentos de recusados na faxina ainda não foi feito.)
- Login próprio (não é `Usuario`): token `ent_...` só em hash, como os celulares e as telas. Rota do entregador precisa de marca própria (`@PermitidoAoEntregador()`), nenhuma rota de empresa aceita esse token.
- Super-admin pode suspender (com motivo); a empresa pode **bloquear para si** um entregador, sem afetar as outras.
- CPF do entregador nunca é mostrado às empresas; elas veem primeiro nome, foto, veículo, placa e avaliação.

## Créditos (diárias)

- O crédito é uma **diária**. Pacotes definidos pelo super-admin (ex.: 1, 7, 30 diárias), cada um com preço e validade em dias.
- **Consumo:** a diária é descontada na **primeira vez que o entregador fica online no dia** (dia do calendário no fuso do sistema). Ficar online e offline várias vezes no mesmo dia não gasta outra. Quem não liga o app não gasta.
- Sem diária disponível, o botão "Ficar online" mostra "Compre créditos para ficar online".
- **Saldo = lotes, nunca um número editado à mão:** cada compra confirmada ou bônus vira um lote (`lotes_credito`: quantidade, restante, validade) e cada dia online é uma linha em `diarias_entregador` ligada ao lote de onde saiu. O extrato junta os dois. Consome primeiro o lote que vence antes; lote vencido só deixa de contar (sem lançamento de vencimento).
- **Compra com confirmação manual:** o entregador escolhe o pacote, o app mostra o Pix da plataforma (copia e cola e QR, configurados pelo super-admin) e ele envia o comprovante (imagem, tipo conferido pelos bytes). O pedido fica **aguardando**; o super-admin confere e **confirma** (gera o lançamento) ou **recusa** com motivo. Confirmação é auditada e só vale uma vez (reivindicação por `updateMany`).
- Opcional: diárias grátis no primeiro cadastro aprovado e bônus manual (com motivo).
- Chamada em andamento à meia-noite não é interrompida: a nova diária só é cobrada ao ficar online de novo.

## Online e localização

- Online = serviço em primeiro plano no Android com notificação fixa ("Você está online"). Posição a cada 20 s ou 50 m, o que vier primeiro; parado, a cada 60 s.
- A API grava a última posição do entregador (`posicao_em`) e o rastro só durante chamadas. **Sem posição há mais de 2 min**, o entregador não recebe ofertas e aparece como "sem sinal".
- **Offline automático:** sem aviso por 10 min, o sistema o coloca offline.
- **Privacidade:**
  - nada é coletado offline;
  - no mapa da empresa, os entregadores livres aparecem com posição **aproximada** (arredondada em ~200 m) e só os que estão dentro do raio de atendimento dela;
  - ocupado com chamada de outra empresa aparece como "ocupado", sem detalhes;
  - durante uma chamada, a empresa dona dela vê a posição exata;
  - rastros apagados em 30 dias (fica só o resumo: distância e tempos).
- **Anti-fraude:** posição de GPS falso (*mock location* do Android) é recusada e o entregador é avisado; chegada só pode ser marcada perto do ponto (cerca de `raioChegadaMetros`, padrão 150 m).

## Chamadas

Uma chamada tem empresa, tipo, uma ou mais paradas e o valor.

- **Tipos:** `COLETA` (buscar no cliente e levar à empresa), `ENTREGA` (da empresa ao cliente), `DEVOLUCAO_MAQUINA` (buscar a máquina no cliente e levar ao depósito da empresa). Cada tipo pode exigir habilitação do entregador (ex.: maquininha exige o termo de custódia).
- **Paradas:** origem e destino com endereço, ponto (latitude/longitude), contato, telefone e instruções. Endereço vira ponto pelo provedor de mapas, e a empresa pode ajustar o pino no mapa antes de abrir.
- **Origem nos Pedidos:** pedido com entrega que fica "Pronto" pode gerar a chamada com um clique (ou automaticamente, opção da empresa), com o endereço e a localização que o cliente informou.
- **Situações:** `ABERTA` → `OFERTADA` → `ACEITA` → `NA_COLETA` → `COLETADA` → `NO_DESTINO` → `CONCLUIDA`; ou `CANCELADA` (empresa, com motivo) e `OCORRENCIA`. Toda mudança grava sobre a versão lida (`updateMany` em `atualizado_em`) e entra no histórico.
- **Antes de aceitar, o entregador vê:** tipo, empresa, bairro e ponto da coleta e do destino no mapa, distância da rota até a coleta e da coleta ao destino, tempo estimado e o **valor fechado**. Endereço completo e telefone do cliente só aparecem depois do aceite.
- **Ocorrências:** cliente ausente, endereço não encontrado, recusa no recebimento, máquina com defeito ou faltando item. Exigem foto e observação. A empresa decide: nova tentativa, devolução à origem (gera trecho extra pela tabela) ou cancelamento.
- **Cancelamento pela empresa depois do aceite:** paga a taxa de deslocamento da tabela, se o entregador já tinha saído.
- **Desistência do entregador depois do aceite:** a chamada volta para a distribuição; conta na taxa de desistência (não bloqueia).

## Comprovação

- **Código de confirmação** de 4 dígitos que o destinatário recebe (link de acompanhamento ou WhatsApp pela empresa) e informa ao entregador. Alternativa configurável: assinatura na tela, ou foto.
- **Maquininha:**
  - leitura do **número de série** pela câmera (mesmo leitor de código do app atual), conferido contra o esperado quando a chamada informa;
  - foto da máquina e checklist (carregador, bobina, chip, estado);
  - na devolução, o número tem que bater com o registrado; divergência vira ocorrência.
- **Custódia:** o sistema sabe que máquinas estão com cada entregador agora (coletada e ainda não entregue). O painel mostra, e o entregador não fica offline com máquina em custódia sem aviso à empresa.

## Valores (taxas de entrega da empresa)

Cada empresa cadastra a taxa por tipo de serviço na aba **Taxas de entrega**; o super-admin define a tabela padrão e, opcionalmente, uma taxa mínima por chamada da plataforma.

```
taxa = base do tipo + km da rota × valor por km (a partir de km_incluso)
       ou, com faixas de km: valor da faixa da distância (acima da última: ela + valor por km de cada km a mais)
     + paradas e coletas extras × valor por parada
     + adicionais de horário e de região, em % ou valor fixo
     (nunca abaixo do mínimo da plataforma)
entregador recebe = taxa × parte do entregador (%) ÷ 100, em centavos, meio centavo para cima
                  + espera: a cada 10 min além da tolerância no ponto, valor por bloco (em reais)
                  + volta à origem (em reais)
cancelada depois do aceite = taxa de cancelamento + espera (em reais)
extra, turno, bônus e desconto: em reais, no fechamento
```

Exemplo: taxa de R$ 10,00 com o entregador a 90 % e um bloco de espera de R$ 2,00 → R$ 9,00 + R$ 2,00 = **R$ 11,00**. A 50 %, sem espera: R$ 5,00.

- A parte do entregador é **uma por tipo de serviço** (0 a 100 %, inteiro; tabela sem o campo = 100 %, como antes). A taxa e o percentual ficam gravados na chamada ao abrir (`taxa_centavos`, `percentual_entregador`): mudar a tabela não muda chamada já aberta. As chamadas de antes da mudança ficaram com 100 % e a taxa igual ao valor sem espera e volta.
- `valor_centavos` continua sendo **o que o entregador recebe** (fechamento, extrato, ganhos, PDF, relatório e app usam ele). O entregador vê só esse valor; a empresa vê também a taxa e o percentual na prévia, no detalhe da chamada, no Financeiro, no relatório (taxas das concluídas, e a coluna no CSV) e na API de integração (`taxaCentavos`). No PDF do pagamento, a cópia da empresa traz a taxa e o percentual em cada chamada; a do entregador, só o valor pago.

- **Faixas de km** (opcional, por tipo de serviço, `faixasKm`): "até X km → R$ Y", em ordem crescente, a primeira a partir de 0 km, até 20 faixas. A distância é a da rota da chamada, conferida em metros: 10,00 km fica na faixa "até 10", 10,01 km na seguinte. Acima da última faixa vale o valor dela + o "por km" de cada km a mais. Com faixas, base e km incluso não entram; paradas e coletas extras, adicionais, mínimo e o percentual do entregador continuam por cima. Devolução à origem com faixas: metade do valor da faixa da volta. Sem faixas, base + km como antes.
- **A loja e a venda do app cobram pela distância** (opcional, `config.taxaPorDistancia` dos Pedidos): a taxa é a de uma Entrega da base de Entregas até o cliente (`ChamadasService.taxaAteOCliente`: ponto da localização do celular, senão o endereço no Nominatim), e o valor fixo de cada modalidade vira acréscimo (Expressa + R$ 5,00). Sem base ou sem achar o endereço, vale a taxa "quando não der para medir" + o acréscimo. O cliente vê a taxa ao completar o endereço (`POST /loja/:codigo/entrega`, `POST /pedidos/venda/entrega`); ao enviar, o servidor calcula de novo e, diferente da que ele viu (`taxaVistaCentavos`), responde 409 com a nova; sem esse campo (página aberta antes da mudança, app do vendedor antes do 1.4.0), recusa pedindo para atualizar. A taxa do pedido e a da chamada aberta depois são calculadas cada uma na sua hora e podem diferir (adicionais por horário, virada de faixa).
- Tudo em **centavos**, regras puras no shared (`shared/entregas.ts`), testadas.
- O valor mostrado na oferta é a parte do entregador. Só a espera e a devolução por ocorrência podem somar depois, e cada uma aparece separada no extrato.
- A distância é a **da rota** (provedor de mapas); se a rota falhar, usa a linha reta × 1,4 e marca como estimada.

## Direcionamento (regras parametrizáveis)

Configuração por empresa, partindo do padrão da plataforma (como `parametros_telas`: empresa nula = padrão; JSON parcial). Três etapas, nesta ordem.

### 1. Quem pode receber (filtros)

Fica fora quem não cumprir **todos**:

- aprovado, online, com diária do dia;
- posição com menos de 2 min;
- dentro do **raio máximo** até a coleta (padrão 8 km, pela linha reta, para não gastar rota com todos);
- habilitado para o tipo do serviço e com veículo aceito pela empresa para aquele tipo;
- abaixo do limite de chamadas simultâneas (padrão 1);
- não bloqueado pela empresa e sem recusa desta chamada;
- se a empresa usa **"só meus preferidos"**, estar na lista de preferidos dela.

### 2. Ordem de preferência (pontuação)

Cada critério vira uma nota de 0 a 1, multiplicada pelo peso (os pesos somam 100):

| Critério | Nota | Peso padrão |
|---|---|---|
| Proximidade | 1 − distância / raio máximo | 50 |
| Tempo sem chamada | min(minutos livre / 60, 1) | 25 |
| Taxa de aceite (30 dias) | aceitas / ofertadas (sem histórico = 0,8) | 10 |
| Avaliação | (média − 1) / 4 (sem avaliação = 0,8) | 10 |
| Preferido da empresa | 1 se preferido, senão 0 | 5 |

Empate: quem está livre há mais tempo. A empresa pode marcar "preferidos sempre primeiro" (preferidos ordenados entre si pelos mesmos pesos, depois os demais).

### 3. Como oferecer

- **Em sequência** (padrão): o primeiro tem `segundosParaAceitar` (padrão 30) para aceitar; recusou ou não respondeu, vai ao próximo. Até `maxTentativas` (padrão 5).
- **Em grupo:** vai para os `tamanhoGrupo` melhores ao mesmo tempo; fica com quem aceitar primeiro (reivindicação por `updateMany`, os outros veem "já foi aceita").
- Esgotadas as tentativas ou sem ninguém elegível: a chamada fica `ABERTA` com aviso, a empresa recebe o evento `entrega_sem_entregador` das Notificações e o sistema tenta de novo a cada `minutosNovaTentativa` (padrão 2), com o raio aumentado em `ampliarRaioKm` até o `raioLimiteKm`.

### Escolha manual

No painel, a empresa escolhe um entregador no mapa ou na lista dos elegíveis e a oferta vai só para ele, com o mesmo prazo. **O entregador sempre precisa aceitar.** Recusou ou expirou: a empresa escolhe outro ou manda para a distribuição automática.

### Regras claras

- Cada oferta guarda **por que** aquele entregador foi escolhido: posição na lista, distância, notas e pesos ("João: 1,2 km, 40 min livre, nota 4,8 → 1º de 5"). A empresa vê na chamada; o entregador vê o resumo das suas ofertas.
- **Simulador** na configuração: com os pesos que a empresa está editando, mostra quem seria escolhido agora para um ponto do mapa, antes de salvar.
- Recusa e ofertas expiradas **só reduzem a taxa de aceite** (e com ela a prioridade); nada bloqueia o entregador automaticamente. Decisão para não caracterizar subordinação.

## Painel da empresa

- **Mapa** (Leaflet + OpenStreetMap): entregadores online no raio de atendimento, chamadas abertas e em andamento com a rota, depósito/endereços da empresa.
- Lista de chamadas por situação, com busca; abrir chamada (formulário ou a partir de um pedido).
- Detalhe: linha do tempo, rastro, fotos, código conferido, ocorrências, motivo da escolha.
- **Preferidos e bloqueados** da empresa.
- **Fechamento:** por entregador e período, total de serviços, esperas e extras; a empresa marca como **pago** (data, observação, comprovante opcional). O entregador vê e pode **contestar** uma linha com mensagem; a empresa responde.
- **Avaliação** do entregador ao concluir (1 a 5, comentário opcional, só a empresa vê o comentário).
- Eventos das Notificações: `entrega_sem_entregador`, `entrega_ocorrencia`, `entrega_atrasada` (passou do tempo estimado + tolerância).

## Aplicativo do entregador

- Início: botão grande **Ficar online / offline**, saldo de diárias, ganhos de hoje e da semana.
- **Oferta:** tela cheia com toque alto, mesmo com o celular bloqueado (push FCM de alta prioridade + notificação de tela cheia), contagem regressiva, mapa, valor, Aceitar/Recusar.
- Chamada em andamento: etapas com botões grandes, navegação abrindo o app de mapas do celular (Google Maps, Waze) pelo ponto, ligar/WhatsApp para o contato, leitor de série, fotos, código, ocorrência, botão de **emergência** (avisa a empresa com a posição).
- **Histórico e extrato:** por dia/semana/mês e por empresa, a receber, pago, contestado; comprovante em PDF.
- Créditos: pacotes, compra com comprovante, situação do pedido, extrato de diárias.
- Perfil: documentos, veículo, chave Pix, avaliação média, taxa de aceite.
- Guia de bateria: orienta a liberar o app da economia de energia (Xiaomi, Samsung, Motorola matam serviços em segundo plano).
- Sem internet: guarda os eventos da chamada (etapas, fotos, posições) e envia ao voltar; não recebe ofertas offline.

## Link de acompanhamento (destinatário)

Página pública com código aleatório (como `/loja/pedido/<codigo>`): situação, entregador (primeiro nome, foto, veículo, placa), posição durante o trecho até o destino, previsão e o código de confirmação. Some depois de concluída. Nos Pedidos, aparece dentro do acompanhamento do pedido.

## Mapas (`ProvedorMapas`)

Interface única na API com três funções: `geocodificar(endereco)`, `rota(pontos)` (distância e tempo, linha da rota) e a configuração do mapa do navegador (URL dos blocos e atribuição). Começa com OpenStreetMap; trocar pelo Google é uma implementação nova e uma variável de ambiente.

- **Endereço → ponto:** Nominatim. O servidor público tem limite de 1 requisição/s e proíbe uso pesado: usar com cache permanente por endereço normalizado e, crescendo, subir um Nominatim próprio. O cliente pode ajustar o pino.
- **Rotas:** OSRM **próprio** (o servidor de demonstração não pode ser usado em produção), com o recorte do mapa da região atendida para caber na VPS. Alternativa: OpenRouteService com chave.
- **Mapa na tela:** Leaflet com blocos do OpenStreetMap e atribuição visível; se o volume crescer, provedor de blocos (MapTiler, Stadia) ou servidor próprio. Liberar os domínios na CSP.
- Navegação turn-by-turn não é feita pelo Flow: o app abre o aplicativo de mapas do celular.

## Dados (rascunho)

Plataforma (sem `empresa_id`): `entregadores`, `documentos_entregador`, `sessoes_entregador`, `pacotes_credito`, `pedidos_credito`, `lotes_credito`, `diarias_entregador` (uma por entregador e dia, chave única), `parametros_entregas` (Pix da plataforma e diárias grátis), `cache_geocodificacao`.

Por empresa: `configuracoes_entregas` (tabela de preços, regras de direcionamento, raio de atendimento, endereços da empresa), `chamadas_entrega` (com `pedido_id` opcional), `paradas_chamada`, `ofertas_chamada` (entregador, ordem, notas, motivo, resultado, prazo), `eventos_chamada` (histórico, fotos, código, série), `rastros_chamada`, `entregadores_empresa` (preferido/bloqueado), `avaliacoes_entregador`, `fechamentos_entregas` e `contestacoes`.

Relógio em processo a cada 5 s (como os agendamentos): ofertas vencidas, próxima tentativa, offline automático, atraso. Uma réplica da API, como hoje.

## Permissões

`entrega.ver` (painel e mapa), `entrega.gerenciar` (abrir, escolher entregador, cancelar, ocorrências, avaliar), `entrega.configurar` (preços, regras, preferidos e bloqueados), `entrega.financeiro` (fechamento e pagamentos). Aprovação de entregadores e créditos: só super-admin.

## Riscos e cuidados

- **Push real (Firebase) é obrigatório** e nunca foi testado em produção: testar em celular físico antes de tudo, inclusive com tela bloqueada e economia de bateria.
- **Vínculo trabalhista:** nada de punição automática por recusa, escala obrigatória ou ordens fora da chamada; os termos dizem que o entregador é autônomo. Validar com advogado o modelo de créditos.
- **Custos e limites do OpenStreetMap:** servidores públicos não aguentam produção; OSRM próprio precisa de memória na VPS (recorte regional).
- **LGPD:** localização é dado pessoal; coletar só online, mostrar aproximada, apagar rastros, termo no cadastro.
- **Celulares baratos** matam o serviço em segundo plano: guia de configuração e aviso quando o sistema detectar o entregador sem sinal.
- **iPhone** fica fora, como no app atual.

## Etapas

1. **Base do entregador (feita):** cadastro, documentos, aprovação, login `ent_`, pacotes e compra de créditos com confirmação manual, consumo da diária, online/offline com localização, mapa no painel da empresa, `ProvedorMapas` com OpenStreetMap. Ficou para depois: senha esquecida no app, faxina dos documentos de recusados, Firebase no app do entregador. Nunca testado em celular físico nem com o Nominatim público de verdade (os testes trocam os blocos do mapa e não buscam endereço).
2. **Chamadas (feita em parte):** tabela de preços por tipo (base, por km, km inclusos) e prazo para aceitar (padrão 45 s), abertura de chamada (uma coleta e um destino, ponto pelo endereço ou clique no mapa), rota e valor (OSRM se `OSRM_URL` existir, senão linha reta × 1,4 marcada como estimada), oferta **manual** com aceite, etapas (chegada conferida pela cerca de 150 m, série da máquina, código de 4 dígitos com 5 tentativas, a empresa pode confirmar sem o código), ocorrência com foto (a empresa segue, libera ou cancela), ganhos no app. **Sem Firebase:** a resposta de cada posição (20 s, também com a tela apagada) traz a oferta e o app toca uma notificação local; com o app aberto, consulta a cada 5 s. Ficou para depois: link de acompanhamento do destinatário, tela de custódia das máquinas, foto obrigatória na coleta/entrega, várias paradas, cancelamento com taxa de deslocamento, desistência do entregador.
3. **Direcionamento automático (feita):** regras por empresa (aba Direcionamento: raio inicial, limite e quanto cresce por rodada, veículos aceitos por tipo, pesos, preferidos primeiro, só preferidos, sequência ou grupo, ofertas por rodada, intervalo), simulador com as regras da tela, distribuição ao abrir (regra ou caixa na chamada) ou pelo botão, rodadas com raio maior, motivo de cada oferta para a empresa e resumo para o entregador, preferidos e bloqueados (aba Entregadores), aviso `entrega_sem_entregador`. Diferenças do desenho: o padrão das regras é do código (sem padrão da plataforma editável pelo super-admin), o limite de chamadas simultâneas segue fixo em 1, a avaliação vale 0,8 para todos até a etapa 4 e quem recusou ou deixou expirar não recebe de novo a mesma chamada, nem em rodada nova.
4. **Fechamento e integração (feita):** aba Financeiro (a pagar por entregador com a chave Pix, registro do pagamento com data, observação e comprovante, desfazer, contestações com resposta), extra por chamada antes do pagamento, avaliação de 1 a 5 (média de 90 dias na distribuição, na aba Entregadores e no perfil do app), extrato no app (hoje, 7 dias, 30 dias, tudo; por empresa; contestar uma linha), "Chamar entregador" no pedido com o destino do cliente e o pedido avançando com a coleta e a entrega, notificações `entrega_ocorrencia`, `entrega_atrasada` e `entrega_contestacao`. Ficou para depois: comprovante em PDF do extrato, link de acompanhamento do destinatário (e dentro do acompanhamento do pedido), chamada automática quando o pedido fica pronto, emergência, rastro da chamada.
5. **Acompanhamento e segurança (feita):** link do destinatário (`/rastreio/<codigo>`, também a partir do acompanhamento do pedido) com situação, entregador, foto, posição no trecho até ele, previsão e código; chamada aberta sozinha ao aceitar o pedido (opção da Configuração, já na distribuição automática), cancelada junto com o pedido enquanto procura entregador; botão de emergência no app (com a posição; a empresa marca "Ciente"; evento `entrega_emergencia`) e "Ligar 190"; comprovante do extrato em PDF por link de uso único. Ficou de fora: rastro da chamada (o histórico de posições), funcionamento sem internet no app.
6. **Paradas, adicionais e demanda (feita, sem o gateway Pix):** até 9 paradas além do destino na Entrega, cada uma com código e link próprios, preço por parada, o entregador cumpre uma por vez; adicionais por horário (inclusive passando da meia-noite) e por região, em percentual e/ou valor fixo, com o detalhe na prévia e na chamada; aba Demanda (áreas de ~500 m, por hora e por dia da semana, 7/30/90 dias). Ficou de fora: reordenar as paradas pelo melhor caminho, juntar vários pedidos numa chamada, paradas na coleta e na devolução.
7. **Gateway Pix e Google Maps:** adiado por decisão do usuário (créditos seguem com confirmação manual; mapas seguem no OpenStreetMap).
8. **Pendências das etapas anteriores (feita):** desistência do entregador antes da coleta, taxa de deslocamento no cancelamento depois do aceite (entra no fechamento), fotos obrigatórias na coleta e em cada entrega, aba Máquinas com o que cada entregador tem e o aviso `entrega_custodia`, rastro da chamada (30 dias) no mapa, ordenar as paradas pelo menor caminho, senha esquecida no app (link por e-mail para uma página do site) e faxina dos documentos de recusados. Ficou de fora: Firebase.
9. **Comprovante e app sem internet (feita):** PDF de cada pagamento (a empresa no Financeiro, o entregador no Extrato); sem internet, o app guarda as etapas da chamada (chegada, coleta, entrega, com as fotos) e envia sozinho na ordem quando a internet volta, com a hora real no histórico. Ofertas, ocorrência e emergência seguem exigindo internet. Continuam de fora: Firebase (precisa cadastrar o app no projeto do Firebase) e a etapa 7.
10. **Pedidos do ERP, espera, devolução, maquininha e padrões (feita):** aba Pedidos do ERP (uma consulta SQL traz os pedidos a entregar; cada número novo vira uma chamada na distribuição automática, uma só por pedido; sem o ponto ou sem a base, espera a empresa chamar), tempo de espera pago (tolerância e valor por bloco de 10 min na tabela, somado ao valor e mostrado à parte), devolução à origem na ocorrência (metade da base mais o km da volta, código da empresa), checklist e foto da maquininha na coleta e na entrega (série diferente vira ocorrência e a empresa pode aceitar a máquina lida), tabela padrão e valor mínimo por chamada definidos pelo super-admin. Nada disso foi testado com um ERP real nem em celular físico.
11. **Pedidos juntos, assinatura, várias chamadas e bateria (feita):** "Juntar pedidos" na aba Chamadas (pedidos do Flow e do ERP numa chamada só, um por parada, pelo menor caminho; cada pedido anda na sua parada), assinatura de quem recebe na tela do celular (junto ao código ou no lugar dele, escolha da empresa; a empresa vê a imagem na chamada), até 3 chamadas da mesma empresa ao mesmo tempo (a empresa escolhe; empresas diferentes não se misturam) e guia de bateria no app (Xiaomi, Samsung, Motorola). O entregador já não fica offline com chamada em andamento (máquina em custódia inclusive) e o aviso `entrega_custodia` cobre a falta de sinal. Nada disso foi testado em celular físico.
14. **Metas, roteirização, API e suporte (feita):** a empresa cria metas (N chamadas concluídas no período, e se quiser só no horário de pico, rendem um bônus); quando a meta acaba, o Flow conta e o bônus de quem chegou lá entra no Financeiro, e o entregador acompanha o progresso no app. "Roteirizar pedidos" pega muitos pedidos de uma vez, divide em chamadas pela direção a partir da loja (até N em cada) e abre todas depois da revisão. A API (manual em docs/API-ENTREGAS.md) deixa o sistema da empresa abrir, consultar e cancelar chamadas com uma chave, e avisa um endereço da empresa a cada mudança (webhook assinado, com novas tentativas). O suporte da plataforma recebe chamados das empresas (site) e dos entregadores (app), com conversa, imagem e situação. Diferenças: a roteirização divide por direção em linha reta (não pelas ruas) e deixa de fora os pedidos sem ponto no mapa; o webhook avisa todas as chamadas da empresa, não só as abertas pela API.
12. **Balcão, volumes, termo, agendada, relatório e conversa (feita):** etiqueta de coleta em PDF (código de barras) para cada chamada; o entregador pega a chamada no balcão lendo a etiqueta (sem esperar oferta) ou, pela oferta, lê a etiqueta na coleta para conferir o pacote; informa os volumes na coleta e confirma todos na entrega; termo de custódia aceito no app antes de levar máquina; chamada agendada (a distribuição começa 30 min antes); relatório por período com planilha (CSV); conversa de texto entre empresa e entregador dentro da chamada. Nada disso foi testado com leitor de código ou impressora térmica de verdade.
13. **Várias coletas, turnos, avaliação da empresa e avaria (feita):** até 4 lugares para pegar antes de entregar (um de cada vez, volumes somados, cada coleta a mais paga como parada); escala de turnos (a empresa abre horário, vagas e valor; o entregador se inscreve pelo app e, no turno, recebe as chamadas da empresa antes dos outros; depois a empresa marca presença e o valor entra no Financeiro); o entregador avalia a empresa depois de cada chamada (a média aparece na oferta a partir de 3 avaliações, e o super-admin vê as empresas mal avaliadas); valor declarado do pacote e registro de avaria ou extravio com fotos, responsável e desconto que o entregador aceita (sai do próximo pagamento) ou contesta. Diferenças: com coletas extras, a devolução à origem volta só para a primeira coleta, e a presença no turno é marcada à mão pela empresa (o Flow não guarda o histórico de online). Nada disso foi testado em celular físico.
15. **Taxas de entrega e parte do entregador (feita):** aba Taxas de entrega (a tabela saiu da Configuração, `PUT /entregas/taxas` salva só ela), percentual do entregador por tipo de serviço sobre a taxa, gravado na chamada; espera, volta, cancelamento, extra, turno, bônus e desconto seguem em reais. Ficou de fora: taxa por bairro ou faixa de distância e usar a taxa cobrada do cliente no pedido.
