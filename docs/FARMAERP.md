# Integração com o FarmaERP

O FarmaERP é um ERP de farmácia. Ele define o contrato (versão 1, `docs/flow-api.md` no repositório
do FarmaERP) e o Flow implementa as rotas abaixo.

Cada **filial** do FarmaERP é uma **empresa** no Flow, porque o Flow não tem filiais dentro de uma
empresa. A ligação faz duas coisas:

- **Entregas:** as vendas do balcão marcadas como entrega sobem para o Flow e seguem para o entregador.
- **Pedidos:** os pedidos feitos no Flow descem para o caixa da filial como orçamento.

## ERP por API

Em Sistemas ERP, o **modo de conexão** pode ser um banco de dados (consultas SQL pelo agente) ou **API**. O "FarmaERP" já vem cadastrado como API. Vincular a empresa a ele (Empresas) faz Consultas SQL mostrar o atalho para Entregas › Integração em vez do template; não muda nada na integração, que funciona com ou sem o vínculo.

### Produtos nos outros módulos (conexão "API do FarmaERP")

Etiqueta avulsa, aplicativo, posts, telas e editor de etiquetas leem os produtos por consultas. Para
eles, em **Conexões de dados** cria-se uma conexão do tipo **API do FarmaERP**: não tem agente nem
senha, e usa a chave, o ID da filial e o endereço da integração. Só pode haver uma por empresa.

- **Consultas:** a consulta nessa conexão não tem SQL. O "arquivo" é sempre a lista de produtos da
  filial (`produtos`). As colunas são fixas e gravadas ao salvar, mesmo com o FarmaERP fora do ar:
  `codigo`, `codigo_barras`, `codigo_interno`, `nome`, `preco`, `preco_de`, `unidade`, `categoria`,
  `estoque`, `fabricante` e `principio_ativo`.
- **Código:** `codigo` é o código de barras principal (`barcode`). É ele que a chave da etiqueta, a
  busca, os banidos, os posts, as telas e o catálogo usam. O código interno do FarmaERP fica em
  `codigo_interno` e só vai para `codigo` quando o produto não tem código de barras
  (`COLUNAS_CONEXAO_FARMAERP`). Os Pedidos com fonte FarmaERP seguem com o código interno, que
  volta ao caixa nos itens do pedido.
- **Filtro:** a consulta pode trazer só uma parte da filial (`consultas_sql.filtro_farmaerp`,
  `filtroLimpoFarmaerp`, `aplicarFiltroFarmaerp`):
  - em promoção (`preco_de` maior que `preco`);
  - com estoque;
  - só certas categorias;
  - só uma lista de até 500 códigos ou códigos de barras, que define a ordem nas telas.
- **Busca:** funciona como numa planilha (`{param.busca}`): primeiro o código exato, depois parte
  do texto. Produto com estoque zerado também aparece, porque etiqueta não depende de estoque.
- **Cache:** a lista inteira fica guardada na memória da API por 5 minutos por empresa, e duas buscas
  ao mesmo tempo esperam a mesma leitura (`ProdutosFarmaerpService.lerGuardada`). "Testar" a
  conexão lê na hora. Os Pedidos com fonte FarmaERP continuam lendo no próprio intervalo.
- **Lista do dia e agendamentos:** ficam de fora. A rota de produtos só manda a filial inteira,
  sem os alterados no dia. A API recusa a finalidade "lista do dia" na consulta, o modelo marcado
  para a lista do dia e o agendamento (`MENSAGEM_FARMAERP_SEM_LISTA`), e a lista do dia ignora
  esses modelos. Para ligar, o FarmaERP precisa de `updated_since` na rota de produtos.

## Como ligar uma filial

1. No Flow, entre na empresa da filial e abra **Entregas › Integração › FarmaERP**. É preciso ter a
   permissão de configurar as entregas.
2. Clique em **Gerar a chave**. A chave aparece uma vez só, com o botão de copiar, junto com o
   endereço do Flow. **Gerar outra chave** corta a anterior na hora, e **Desligar** apaga a chave.
3. Na retaguarda do FarmaERP, cadastre os dois:
   - a chave, na filial;
   - o endereço do Flow, na variável `FLOW_URL`: a API do Flow sem barra no fim, por exemplo
     `https://flow.exemplo.com.br/api`.

   O FarmaERP confere a chave chamando `GET /erp/v1/ping`, que devolve o nome e o CNPJ da empresa.
   A tela do Flow mostra o CNPJ da empresa junto da chave: cadastre só na filial com esse CNPJ.
4. Para os avisos (webhook), o FarmaERP mostra na filial uma frase como "Aviso do Flow para esta filial:
   /integrations/flow/branches/<id>/webhook". Cole a frase inteira no passo 3 do bloco: o Flow tira o ID da
   filial dela (aceita também só o caminho, o endereço completo ou só o código). O **endereço da API do
   FarmaERP** é o mesmo para todas as filiais: com `FARMAERP_API_URL` no servidor do Flow, ninguém precisa
   digitar; sem ela, cada empresa informa no mesmo passo. Sem os avisos, a filial funciona, mas o FarmaERP
   não fica sabendo do andamento.

   A tela é um passo a passo e cada passo fica verde quando está certo: a chave gerada, o FarmaERP já
   conectado com a chave atual (ou o motivo da recusa: CNPJ, chave antiga), os avisos ligados.
5. **Chamar o entregador sozinho** vem ligado. Com ele, cada venda que chega abre a chamada pelas
   regras do Direcionamento. Desligado, a venda espera em **Pedidos do ERP** para a empresa chamar.

## A chave

- **Formato:** `flw_` seguido de 32 bytes aleatórios em base64url.
- **Como fica guardada:** o Flow guarda o SHA-256 da chave para achar a filial e a mesma chave cifrada com AES-256-GCM (`CHAVE_CRIPTOGRAFIA`). A chave cifrada existe porque ela assina o webhook. É a única chave do Flow guardada de forma reversível: as outras ficam só em hash.
- **Separada das outras:** ela não tem relação com as chaves da API do Flow Entregas (`docs/API-ENTREGAS.md`). Cada uma só funciona nas próprias rotas.
- **Nunca aparece em log:** o registro das chamadas não guarda a chave.

## Rotas (`{FLOW_URL}/erp/v1/...`)

Todas exigem `Authorization: Bearer flw_...` e valem só para a filial da chave.

**CNPJ junto com a chave.** O FarmaERP deve mandar em toda chamada o CNPJ da filial no cabeçalho
`X-Store-Cnpj` (com ou sem máscara). O Flow compara com o CNPJ da empresa da chave, e assim uma chave
cadastrada na filial errada é recusada antes de criar qualquer entrega. Sem o cabeçalho, nada é conferido,
para o FarmaERP que ainda não manda continuar funcionando.

Todo erro sai como `{ "code": "TEXTO_CURTO" }`, sem dado pessoal:

| Situação | Resposta |
| --- | --- |
| Chave ausente, inválida ou trocada | 401 `BAD_KEY` |
| CNPJ em `X-Store-Cnpj` diferente do da empresa da chave | 403 `CNPJ_MISMATCH` |
| CNPJ em `X-Store-Cnpj` inválido | 422 `INVALID_CNPJ` |
| Empresa desativada ou bloqueada | 403 `STORE_INACTIVE` |
| Mais de 120 chamadas por minuto na mesma chave, ou mais de 30 chaves erradas por minuto do mesmo IP | 429 `RATE_LIMITED` |
| Corpo inválido | 422, com o código do campo: `INVALID_ADDRESS`, `INVALID_ID`, `INVALID_RESULT`… |
| Não encontrado, ou de outra filial | 404 `NOT_FOUND` |

Nada redireciona. Cada chamada fica registrada em `chamadas_farmaerp` por 30 dias: método, rota,
status, empresa e horário. O bloco do FarmaERP na tela mostra as últimas.

| Rota | O que faz |
| --- | --- |
| `GET /ping` | `200 { "store": "<nome da empresa>", "cnpj": "<14 caracteres, sem máscara>" }` |
| `POST /deliveries` | Cria a entrega da venda e responde `201 { "id": "FE-12" }`. O mesmo `id` do FarmaERP devolve `200` com a entrega que já existe. |
| `POST /deliveries/{id do Flow}/cancel` | `200`, inclusive para entrega que já estava cancelada. Entrega já feita: `409 ALREADY_DELIVERED`. |
| `GET /orders?status=pending` | `{ "orders": [...] }`: até 100 pedidos, dos mais antigos para os mais novos. |
| `POST /orders/{id}/ack` | Corpo `{ "quote_code": "F000123", "result": "created" }`. Responde `200 {}`; o ack repetido também. |
| `POST /deliveries/{id do Flow}/address` | Corpo `{ "address": "..." }` (5 a 300 caracteres). Troca o endereço de uma entrega que ainda espera a chamada (depois do aviso `delivery.problem` `ADDRESS_NOT_FOUND`) e o Flow procura no mapa de novo. Responde `200 { "id": "FE-12" }`. Com chamada: `409 ALREADY_ASSIGNED`; cancelada ou ignorada: `409 CANCELLED`. |
| `POST /deliveries/{id do Flow}/status` | Versão 2. Corpo `{ "status": "accepted" \| "finished", "at": "ISO" }`. Responde `200 {}`, também repetido. Entrega desconhecida: `404 NOT_FOUND`. |
| `POST /delivery-fee` | Versão 2. Corpo `{ "total", "payment_type", "mode", "address", "scheduled_for" }`. Responde `200 { "fee": "7.50" }`, ou `422 FEE_UNAVAILABLE` quando não dá para calcular (o caixa digita). |

### Entregas

**Número no Flow.** A venda vira uma linha em **Pedidos do ERP** com o número `FE-n`. A numeração é
por filial: a FE-1 de uma filial não tem nada a ver com a FE-1 de outra.

**Endereço e chamada.**
- O endereço é procurado no mapa em segundo plano, fora da requisição, que tem 15 segundos.
- Se o mapa acha o endereço e a chamada automática está ligada, a chamada abre sozinha.
- Se o mapa não acha, a venda espera a empresa marcar o ponto. Ela não é recusada, porque já foi paga no balcão.
- O FarmaERP é avisado pelo webhook (`delivery.problem`, abaixo) e pode mandar o endereço corrigido por `POST /deliveries/{id}/address`. O que vier primeiro vale: a empresa marcar o ponto ou o endereço corrigido que o mapa ache.
- Daí em diante segue o caminho de qualquer pedido do ERP: Juntar pedidos, Roteirizar, entregador e rastro.

**O que cada um vê.**
- O entregador vê, nas instruções do cliente: "Entrega expressa." (no modo `express`), o pagamento em palavras, a referência e o recado. Exemplo: "O cliente vai pagar R$ 35,30 em dinheiro e R$ 30,00 no cartão de crédito. Leve R$ 14,70 de troco (troco para R$ 50,00)." Paga na loja: "Já pago na loja, nada a cobrar." Venda sem `payment` (versão 1): o valor a cobrar, como antes.
- **Versão 2 na criação:** `reference`, `mode`, `scheduled_for`, `fee` e `payment` são opcionais (o FarmaERP antigo segue funcionando), mas o que vier precisa estar no formato (422 `INVALID_MODE`, `INVALID_SCHEDULED_FOR`, `INVALID_FEE`, `INVALID_PAYMENT`, `INVALID_REFERENCE`). Campos desconhecidos são ignorados. Pedidos do ERP mostra a taxa cobrada, o pagamento, a referência e os selos Expressa e Agendada.
- **Agendada:** a chamada nasce agendada para 30 minutos antes de `scheduled_for`, e a distribuição começa meia hora antes disso, como em qualquer chamada agendada. Se não der os 15 minutos de antecedência que a chamada agendada exige, o entregador é chamado na hora. Chamando à mão, a tela já vem com o agendamento marcado.
- Os itens da venda (nomes de remédios) aparecem só para a empresa, em Pedidos do ERP. Não vão para a chamada, para o entregador nem para o rastreio.

**Cancelamento.**
- Venda sem chamada: a entrega é só marcada como cancelada.
- Chamada só desta venda: é cancelada como no site. Já com entregador, a empresa paga a taxa de cancelamento da tabela.
- Venda que é uma parada de uma chamada com outros pedidos: a chamada recebe a anotação "combine com o entregador".
- Para a empresa, **Ignorar** a entrega na tela também conta como cancelamento: o FarmaERP é avisado e ela não volta para a lista.

### Pedidos

**O pedido só desce depois de aceito em Pedidos no Flow:**

1. O cliente faz o pedido, que fica no Flow como recebido.
2. A loja confere e, se precisar, propõe a alteração.
3. Com alteração, espera a resposta do cliente (não dá para aceitar antes).
4. A loja aceita: o pedido entra em `GET /orders` e o aviso `order.created` sai.

A venda do vendedor já nasce aceita e desce na hora. Cancelado antes de aceitar não desce (nem como
`cancelled`). Depois de aceito não se propõe mais alteração no Flow (`pedidoDesceuFarmaerp`), a não ser
que o FarmaERP recuse (`rejected`). Regras: `pedidoLiberadoFarmaerp`, `pedidoPendenteFarmaerp`.

Descem os pedidos da loja (link do cliente e vendas do vendedor pelo aplicativo) criados depois da
**primeira busca** do FarmaERP (`GET /orders`). Assim, o que foi vendido antes de ele começar a buscar,
inclusive pedidos já concluídos, não vira orçamento atrasado. O aviso `order.created` também só sai
a partir daí. O `id` é o número do pedido no Flow. Os campos seguem o contrato:

- **Itens:** o código de barras e o código do produto.
- **`prepaid`:** sempre `false`, porque o Flow não recebe pagamento online.
- **Taxa de entrega, desconto, forma de pagamento e a observação do cliente em cada produto:** não têm campo no contrato e vão escritos no `note` ("Obs. Dipirona: sem caixa").

**Pendente** é:
- o pedido aceito, sem alteração esperando o cliente, ainda sem ack;
- o pedido cancelado no Flow sem ack do cancelamento, quando o FarmaERP criou o orçamento ou nunca respondeu.

O ack `cancelled` confirma o cancelamento; os outros resultados confirmam o pedido novo. Se o ack
`created` chega depois de o pedido ser cancelado, ele volta como `cancelled`. O orçamento e o
resultado aparecem no detalhe do pedido. Uma mudança nos itens feita no Flow depois do ack não desce;
com o andamento pelo caixa (abaixo), a loja nem muda mais os itens no Flow.

### Cliente do pedido (CPF)

Com a chave do FarmaERP gerada, a página da loja (`/loja/<codigo>`) **exige o CPF** (só CPF, conferido
pelos dígitos; serve também para a nota fiscal). Sem a chave, o CPF é opcional (ou CNPJ, quando a
loja emite nota). A venda do vendedor pelo aplicativo não pede CPF.

Ao gravar o pedido, o servidor do Flow procura o cliente no FarmaERP:

```
POST {Endereço da API do FarmaERP}/integrations/flow/branches/{ID da filial}/customers/lookup
X-Flow-Timestamp: 1764500000
X-Flow-Signature: sha256=<HMAC-SHA256 de "{timestamp}.{corpo}" com a chave da filial>

{"document": "52998224725"}
```

Resposta `200`: `{"customer": {"code": "123"}}` (achou; `code` é o código do cadastro, texto ou
número, até 40 caracteres de letras, números, `.`, `_` e `-`) ou `{"customer": null}` (não achou).

- **Nunca impede o pedido:** qualquer outra resposta, demora de mais de 5 s ou erro de rede conta como
  "não deu para consultar", e o pedido entra assim mesmo.
- **Endereços na página, e só eles:** quando o cliente digita um CPF válido, a loja chama
  `POST /api/loja/{código}/cliente/enderecos` (`{"cpf": "..."}`, 10 por minuto) e o Flow faz a mesma busca.
  Os endereços de `customer.addresses` (até 10, o principal primeiro; `number` vazio ou "S/N" vira sem
  número, `reference` vai junto do complemento) aparecem para escolher, depois dos endereços dos pedidos
  do mesmo CPF no Flow (sem o ponto no mapa), com "+ Novo endereço" para digitar outro. As etapas estão em
  [PEDIDOS.md](PEDIDOS.md). Nome, telefones, e-mail e código nunca saem do servidor. Não achou, falhou ou CPF inválido: a
  mesma lista vazia. **Decisão do dono do sistema:** quem souber o CPF de alguém vê os endereços cadastrados
  dessa pessoa e os que ela já usou em pedidos da loja.
- **O CPF vai no corpo, assinado**, nunca no endereço, e não aparece no log do Flow.
- **No pedido** (`GET /orders`), `customer` ganhou:
  - `document`: o CPF, só dígitos;
  - `code`: o código achado, ou `null`;
  - `found`: `true` (achou), `false` (não achou: o FarmaERP cadastra com `name`, `document`, `phone` e
    `address`) ou `null` (não deu para consultar: o FarmaERP procura pelo `document` ao receber);
  - `address` (só na entrega): `postal_code` (8 dígitos ou `null`), `street`, `number` (`null` sem
    número), `complement`, `district`, `city` e `state` (UF).
- **No painel** o pedido mostra o CPF e o resultado ("Cadastro no FarmaERP: código 123", "Sem cadastro
  no FarmaERP…" ou "Não deu para consultar…"). Fica em `pedidos.cliente_farmaerp`.
- **LGPD:** a faxina de 180 dias apaga o CPF e o resultado junto com nome, telefone e endereço.

### Andamento do pedido pelo caixa

`POST /erp/v1/orders/{id}/status`, com o `id` de `GET /orders`:

```json
{
  "status": "accepted",
  "at": "2026-11-30T14:05:00.000Z",
  "reason": null,
  "items": [{ "product_code": "10", "barcode": "7890000000001", "name": "DIPIRONA 500MG", "quantity": "2", "unit_price": "11.90", "unit": "CX" }],
  "delivery_fee": "7.00",
  "discount": "0.00"
}
```

- **`status`:** `accepted` → Em separação, `ready` → Pronto para retirar ou Saiu para entrega, `completed` → Concluído, `cancelled` → Cancelado (com `reason`, até 300 caracteres, que o cliente vê). O caixa pode pular etapas.
- **Troca:** `items`, `delivery_fee` e `discount` são opcionais. O que vier substitui o do pedido (lista inteira de itens, `name` obrigatório, `product_code` ou `barcode`, quantidade inteira) e o Flow refaz o total. A observação do cliente fica no produto que continua. Com `cancelled`, são ignorados.
- **Idempotente:** situação igual ou anterior à do pedido, ou pedido já concluído ou cancelado (o cliente pode cancelar ou confirmar o recebimento pelo link), responde `200 {}` e não muda nada. O histórico mostra "Alterado no caixa: …" e a etapa, com o autor **Caixa do FarmaERP**.
- **Erros:** 404 `NOT_FOUND` (pedido que não desceu), 422 `INVALID_STATUS`, `INVALID_AT`, `INVALID_REASON`, `INVALID_ITEMS`, `INVALID_FEE`, `INVALID_DISCOUNT`, 409 `CONFLICT` (mudou três vezes no meio; tente de novo).
- **A loja só acompanha:** a primeira chamada válida desta rota grava `integracoes_farmaerp.pedidos_andamento_desde`. Os pedidos criados daí em diante **e já aceitos no Flow** (`pedidoNoCaixaFarmaerp`, com a chave ativa, sem ack `rejected`) aparecem no painel e no app só para ver, com o aviso "Este pedido já foi aceito e desceu para o caixa do FarmaERP". A API recusa avançar, cancelar, propor, responder sobre o produto e a folha de lançamento (o app antigo recebe essa mensagem). Pedido recusado pelo FarmaERP e pedido criado antes do primeiro andamento (já no meio do caminho) seguem com a loja, mas também recebem o andamento que o caixa mandar. Só revogar a chave devolve tudo à loja. Antes da primeira chamada, nada muda: um FarmaERP que ainda não manda o andamento não deixa pedido parado.
- **Entrega:** o FarmaERP não manda `POST /deliveries` de pedido que veio do Flow (a entrega fica só no controle de entregas de lá), então o entregador continua sendo chamado pelo Flow: a chamada ao aceitar, "Chamar entregador" no pedido, Juntar pedidos e Roteirizar valem para esses pedidos como para os outros. Cancelado no caixa, a chamada ainda aberta ligada ao pedido é cancelada.
- **Avisos:** o evento `pedido_novo` das Notificações avisa dos pedidos recebidos, que a loja aceita no Flow; os que já desceram ficam de fora.

### Andamento da venda (versão 2)

- **`accepted`:** a nota da venda foi autorizada e a entrega pode sair. Grava `nota_autorizada_em`.
- **`finished`:** o caixa recebeu o retorno do entregador e baixou a entrega. Grava `baixada_em`.
- **Ordem:** `finished` pode chegar sem `accepted`. Depois dele, um `accepted` não muda nada.
- **Onde aparece:** em Pedidos do ERP ("Nota autorizada", "Baixada no caixa") e no histórico da chamada, se já houver uma. Nenhum dos dois mexe na chamada nem no entregador.
- **Hora:** vale a hora mandada pelo FarmaERP, mas nunca no futuro.

### Taxa de entrega para o caixa (versão 2)

O `mode` vira a forma de entrega da loja (Pedidos › Configuração):

| `mode` | Forma de entrega |
| --- | --- |
| `normal` | Entrega |
| `express` | Expressa |
| `scheduled` | Agendada |

- **Forma ligada:** vale o valor dela. Com "Cobrar a entrega pela distância", a taxa é a da base até o endereço mais esse valor. Sem achar o endereço no mapa, vale o valor de "quando não der para medir".
- **Forma desligada, ou sem configuração da loja:** vale a taxa de uma Entrega da base até o endereço (aba Taxas de entrega).
- **Sem base ou sem achar o endereço:** `422 FEE_UNAVAILABLE`, e o caixa digita a taxa.
- **Ainda sem efeito:** `total` e `payment_type` são conferidos, mas o Flow ainda não tem regra por valor da venda nem por forma de pagamento.

### Produtos da loja

No ar na homologação do FarmaERP (seção 6 do contrato deles).

A loja dos Pedidos (link do cliente e venda pelo aplicativo) pode tirar os produtos do FarmaERP em
vez de uma consulta SQL: em Pedidos › Configuração, **Fonte dos produtos = FarmaERP (API)**. A opção
aparece quando a integração tem chave, ID da filial e endereço da API. A cada atualização do catálogo
(o intervalo escolhido na tela, 15 minutos por padrão), o Flow pede ao FarmaERP:

```
GET {Endereço da API do FarmaERP}/integrations/flow/branches/{ID da filial}/products?limit=1000[&cursor=...]
X-Flow-Timestamp: 1764500000
X-Flow-Signature: sha256=<HMAC-SHA256 de "{timestamp}." com a chave da filial>
```

A assinatura é a mesma do webhook, com o corpo vazio: o texto assinado é o timestamp seguido de um
ponto. A resposta, `200` com JSON:

```json
{
  "products": [
    { "code": "10", "barcode": "7890000000001", "name": "Dipirona 500 mg", "price": "12.90",
      "list_price": "15.00", "unit": "CX", "category": "Analgésicos", "stock": "50",
      "manufacturer": "EMS", "active_ingredient": "Dipirona monoidratada" }
  ],
  "next_cursor": "texto opaco para a próxima página, ou null na última"
}
```

| Campo | Obrigatório | O que é |
| --- | --- | --- |
| `code` | sim | Código do produto no FarmaERP. Volta nos itens dos pedidos (`GET /orders`). |
| `name` | sim | Nome para o cliente. |
| `price` | sim | Preço de venda, decimal com ponto (`"12.90"` ou `12.9`). Zero ou vazio fica de fora. |
| `stock` | sim | Quantidade disponível, decimal com ponto. Zero, negativo ou vazio fica de fora da loja. |
| `barcode` | não | EAN. Serve para as fotos e o nome do catálogo, para os banidos e para a folha de lançamento. |
| `list_price` | não | Preço "de", riscado quando é maior que `price`. |
| `unit`, `category` | não | Unidade (CX, FR, UN) e categoria (vira as abas da loja). |
| `manufacturer`, `active_ingredient` | não | Podem aparecer no cartão do produto (Detalhe do produto na Configuração). |

Campos a mais são ignorados. Mande só o que pode ir para o cliente: custo, margem e fornecedor não
têm campo de propósito.

**Limites do lado do Flow:**
- até 100 páginas e 100.000 produtos; passando disso, a leitura falha com aviso e a lista anterior
  continua valendo (nada é cortado em silêncio);
- 5 MB por página;
- 30 s por página e 4 minutos no total.

O mesmo `next_cursor` duas vezes é tratado como erro. O Flow não segue redirecionamento, e o endereço
precisa ser HTTPS público, como no webhook.

**A lista é a fotografia da loja:** a cópia só é trocada depois que todas as páginas chegaram sem
erro, e o produto que deixa de vir sai da loja. Os campos opcionais podem faltar. Sem `category`,
quando outros têm, o produto vai para a aba "Outros".

**Quando falha:** a loja continua com a última lista boa até a validade da cópia, e a tela mostra o
motivo pelo código do erro:

| Resposta | Frase na tela |
| --- | --- |
| `401 FA674` | Assinatura recusada: conferir a chave e o relógio do servidor. |
| `404 FA006` | O FarmaERP não conhece a filial: conferir o ID. |
| `404` sem código | O FarmaERP ainda não tem a rota de produtos. |
| `422 FA005` | Erro do Flow. Também vai para o log. |
| `429`, `5xx`, demora | O Flow tenta de novo na próxima atualização. |

## Webhook

O endereço é `POST {Endereço da API do FarmaERP}/integrations/flow/branches/{ID da filial}/webhook`.
A assinatura vai em dois cabeçalhos:

- `X-Flow-Timestamp`: segundos Unix;
- `X-Flow-Signature: sha256=<hex>`: o HMAC-SHA256 de `"{timestamp}.{corpo cru}"` com a chave da filial.

Os dois são calculados na hora de cada tentativa, sobre o corpo exato que vai na rede.

**Eventos:**

- **`delivery.status`:** o `delivery_id` é o `id` que o FarmaERP mandou, e o `at` vem em ISO 8601. O `status` segue a entrega:

  | Status | Quando |
  | --- | --- |
  | `assigned` | Versão 2: a entrega entrou numa chamada, ainda sem entregador. |
  | `accepted` | Um entregador aceitou. |
  | `out_for_delivery` | O entregador coletou. |
  | `delivered` | Esta entrega foi feita, inclusive como parada de uma chamada com vários pedidos. |
  | `failed` | Houve devolução à loja. |
  | `cancelled` | O FarmaERP cancelou, ou a empresa ignorou a entrega. |

  **Romaneio (versão 2):** cada aviso leva `route`, com `code` = a chamada (`C-12`) e `driver` = o nome do entregador, quando há. A mesma situação vai de novo quando a chamada ou o entregador mudam (`webhook_estado` guarda `situação|chamada|entregador`). Sem chamada (cancelada), o aviso vai sem `route`.

  Se o entregador desiste, ou a empresa cancela a chamada e a venda volta a esperar outro entregador, a situação não volta atrás. Cada status vai uma vez para a mesma chamada e o mesmo entregador. Uma situação que passa mais rápido que o relógio (5 s) pode não ser avisada: o FarmaERP recebe a seguinte, por exemplo `delivered` sem o `out_for_delivery` antes. Status novo aposenta o anterior que ainda não tinha saído, para não chegar fora de ordem.

- **`delivery.problem`:** a entrega parou antes de virar chamada. Vai uma vez para cada problema e outra, com
  `problem: null`, quando ela volta a andar (a chamada abriu). Entrega cancelada não recebe o `null`: o
  `cancelled` já diz tudo.

  ```json
  { "event": "delivery.problem", "delivery_id": "<id do FarmaERP>", "flow_id": "FE-12", "at": "ISO",
    "problem": { "code": "ADDRESS_NOT_FOUND", "fixed_in": "farmaerp", "message": "...", "fix": "..." } }
  ```

  | `code` | `fixed_in` | O que fazer |
  | --- | --- | --- |
  | `ADDRESS_NOT_FOUND` | `farmaerp` | Corrigir o endereço no cadastro do cliente e mandar por `POST /deliveries/{flow_id}/address`. Endereço corrigido que o mapa também não acha gera o aviso de novo. |
  | `STORE_ORIGIN_MISSING` | `flow` | A loja marca o ponto de partida em Entregas › Configuração e chama pela tela Pedidos do ERP. |
  | `CALL_FAILED` | `flow` | A loja confere na tela Pedidos do ERP; `detail` traz o motivo dado pelo Flow. |

  `message` e `fix` vêm em português, prontos para mostrar ao operador. Código novo pode aparecer: trate
  o desconhecido pelo `fixed_in`. Gravado em `pedidos_erp_entrega.problema` (o que vale) e
  `problema_avisado` (o último avisado; `-` = avisado que acabou; `X*` = endereço corrigido depois do aviso X, ainda sem resultado).

- **`order.created`:** um aviso para cada pedido aceito no Flow. O FarmaERP busca o pedido pela rota de pedidos.

**Como os avisos saem:**
- **Fila:** um relógio de 5 s percebe as mudanças e põe os avisos na fila `envios_farmaerp`.
- **Novas tentativas:** sem 2xx, o aviso é mandado de novo depois de 30 s, 1, 2, 5, 15 e 30 minutos, e depois de hora em hora, por até 24 h. Assim, o 404 de quando a rota do FarmaERP ainda não existe não trava nada.
- **Ordem:** cada filial manda até 3 avisos por volta do relógio, e as filiais em paralelo. Uma filial fora do ar não segura as outras.
- **Segurança:** o endereço do FarmaERP precisa ser HTTPS público, e o nome não pode resolver para um IP de rede interna. O Flow não segue redirecionamento e espera até 10 s por resposta.
- **Faxina:** a fila e o registro das chamadas são apagados em 30 dias.

## Testes

- **Regras:** `packages/shared/src/farmaerp.test.ts`.
- **Assinatura:** `apps/api/src/farmaerp/assinatura.spec.ts` confere com um vetor fixo, calculado com `openssl dgst -sha256 -hmac`.
- **De ponta a ponta:** `apps/e2e/testes/farmaerp.spec.ts`. Cobre chave errada, CNPJ diferente ou inválido, loja inativa, outra filial, entrega repetida, cancelamento de entrega já feita, limite por minuto, ack repetido, pedido cancelado depois do ack e o webhook recebido por um servidor local que primeiro responde 404.
- Nenhum teste chama o FarmaERP de verdade, e os endereços vêm do cache de endereços, sem o Nominatim.
