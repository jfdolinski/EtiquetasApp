# Deploy no Easypanel (VPS Hostinger)

O sistema sobe como **três serviços** num projeto do Easypanel. Redis não é necessário.

| Serviço | O que é |
|---|---|
| `postgres` | banco da plataforma |
| `api` | NestJS, uma réplica |
| `web` | nginx com o frontend, o proxy de `/api` e os downloads do agente |

Os exemplos usam o projeto `etiquetas` e o domínio `app.seudominio.com.br`. O Easypanel expõe os serviços na rede interna como `<projeto>_<serviço>`, por exemplo `etiquetas_api`.

## 0. O que você precisa ter

- **VPS Hostinger com Easypanel instalado.** Pode ser o template "Easypanel" da Hostinger. 2 GB de RAM bastam para começar.
- **Domínio.** Crie um registro DNS **A** apontando `app.seudominio.com.br` para o IP da VPS.
- **Conta no GitHub** com um repositório **privado** vazio, por exemplo `etiquetas`. Não marque a opção de criar README, para o primeiro push entrar limpo.

## 1. Enviar o código para o GitHub

Na pasta do projeto:

```bash
git remote add origin https://github.com/SEU_USUARIO/etiquetas.git
git push -u origin main
```

O Git para Windows abre o navegador para você autorizar o acesso ao GitHub.

O workflow [CI](../.github/workflows/ci.yml) roda a cada push:

- testes da API, do web, do pacote compartilhado e do agente;
- build das duas imagens Docker;
- um teste que sobe Postgres, API e web juntos e faz login pelo nginx.

**Espere o CI ficar verde antes do primeiro deploy.** É a primeira vez que as imagens são construídas.

No Easypanel, conecte o GitHub em **Settings → GitHub** e dê acesso ao repositório.

## 2. Gerar os segredos

Gere os valores no seu computador e guarde-os num gerenciador de senhas:

```bash
node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(48).toString('base64url'))"
node -e "console.log('CHAVE_CRIPTOGRAFIA=' + require('crypto').randomBytes(32).toString('base64'))"
```

- **`CHAVE_CRIPTOGRAFIA`** cifra as senhas dos bancos dos clientes. Se ela se perder, todas as conexões precisam ter a senha digitada de novo. Guarde uma cópia fora do Easypanel.
- **`JWT_SECRET`**: trocar o valor apenas desconecta todos os usuários.

## 3. Postgres

**+ Service → Postgres**, nome `postgres`. Anote a *Internal Connection URL*.

Em **Backups**, configure backup diário. O banco guarda tudo: empresas, consultas, modelos, histórico e auditoria.

## 4. API

**+ Service → App**, nome `api`.

- **Source:** GitHub, o repositório, branch `main`.
- **Build:** Dockerfile, caminho `apps/api/Dockerfile`.
- **Environment:**

  ```env
  DATABASE_URL=<Internal Connection URL do Postgres>
  JWT_SECRET=<gerado no passo 2>
  CHAVE_CRIPTOGRAFIA=<gerado no passo 2>
  JWT_EXPIRACAO=12h
  PORTA=3000
  FUSO_HORARIO=America/Sao_Paulo
  PROXIES_CONFIAVEIS=2
  SUPERADMIN_EMAIL=voce@seudominio.com.br
  SUPERADMIN_SENHA=<senha forte, troque depois do primeiro login>
  SUPERADMIN_NOME=Administrador da Plataforma
  ```

- **`PROXIES_CONFIAVEIS=2`:** a requisição passa pelo Traefik do Easypanel e pelo nginx do web. Com o valor errado, o limite de tentativas de login enxerga o IP do proxy em vez do IP de cada usuário.
- **Réplicas: 1.** As conexões dos agentes ficam na memória da API, e a avaliação diária de cobrança roda dentro dela.
- **Domains:** nenhum. A API só é acessada pelo web, na rede interna, na porta `3000`.

Ao subir, o container:

1. aplica as migrações (`prisma migrate deploy`);
2. sincroniza o catálogo de permissões e concede as permissões novas aos perfis "Administrador";
3. cria o super-admin, se o e-mail ainda não existir.

Mudar `SUPERADMIN_SENHA` depois não altera um usuário que já existe. Troque a senha em **Minha conta**.

## 5. Web

**+ Service → App**, nome `web`.

- **Build:** Dockerfile, caminho `apps/web/Dockerfile`.
- **Build Args:**
  - `SERVIDOR_PUBLICO=https://app.seudominio.com.br`: fica gravado no agente, para o técnico não precisar digitar o endereço.
  - `VERSAO=1.0.0`: opcional, aparece no painel em Agentes e no agente. Sem ela, vale data e hora do build (horário de Brasília, ex.: `2026.10.30.1512`).
- **Environment:** `API_UPSTREAM=http://etiquetas_api:3000`. Ajuste ao nome real do projeto e do serviço.
- **Domains:** `app.seudominio.com.br`, porta `80`, **HTTPS ligado**. O Easypanel emite o certificado Let's Encrypt.

O nginx serve o frontend e repassa `/api/*` para a API, incluindo o WebSocket dos agentes em `wss://app.seudominio.com.br/api/agente/conectar`.

O build também compila o agente para Windows e Linux. Os arquivos ficam em:

- `https://app.seudominio.com.br/downloads/etiquetas-agente.exe`
- `https://app.seudominio.com.br/downloads/etiquetas-agente-linux-amd64`
- `SHA256SUMS.txt`, com o hash de cada um.

## 6. Conferência

1. `https://app.seudominio.com.br/api/health` deve responder `{"status":"ok","banco":"ok"}`.
2. Entre com o super-admin e troque a senha em **Minha conta**.
3. Em **Cobrança**, revise os parâmetros: prazos, mensagens e hora da avaliação diária.
4. Se for usar, cadastre o **Sistema ERP** e o template de consultas.
5. Cadastre a primeira **Empresa**, com o administrador dela. Numa janela anônima, entre com esse administrador.
6. Em **Agentes**, crie o agente e gere o código de ativação. Na máquina da loja:
   1. baixe o executável pelo link da tela e abra com dois cliques;
   2. na janela do agente, informe o CNPJ e o código e confirme a permissão de administrador;
   3. confira o ícone verde ao lado do relógio e se o agente aparece como **Online**.
7. Cadastre a conexão de banco, use **Testar** e siga com consultas, modelos e impressoras.

## 7. Atualizações

- Cada push na `main` com o CI verde pode ser publicado com **Deploy** em cada serviço. Faça primeiro a `api`, por causa das migrações, depois o `web`.
- Migrações novas em `apps/api/prisma/migrations` são aplicadas na subida da API. Faça backup do Postgres antes de atualizações grandes.
- No Windows, os agentes instalados **se atualizam sozinhos** em até 6 horas depois de publicar o web (ou na hora, em **Procurar agora**, no painel do agente), a partir da versão que trouxe essa função. Para trocar à mão, baixe o executável novo e abra com dois cliques: ele fecha o painel aberto e mostra **Atualizar o agente**, que troca a versão instalada e reinicia o serviço (pede permissão de administrador). **Reiniciar** não atualiza. No Linux, rode `etiquetas-agente instalar` com o arquivo novo. O token continua valendo.
- **Agentes da versão sem painel** (ativados pelo prompt ou abertos pela pasta Inicializar): o executável novo mostra **Falta instalar o agente**. Instale pela janela e, se ela avisar de uma cópia antiga na inicialização, clique em **Remover cópia antiga**.

## 8. Antes do primeiro cliente

- **Bancos e impressoras reais:** ainda não foram testados contra MySQL e SQL Server reais nem com impressoras físicas. Faça um piloto e confira a primeira etiqueta de cada linguagem: ZPL, PPLA, PPLB e ESC/POS.
- **Usuário de banco do cliente:** crie-o **somente leitura**. O agente também recusa escrita, mas a permissão do banco é a proteção principal.
- **Login:** a sessão expira em `JWT_EXPIRACAO`, por padrão 12 h, sem renovação automática.

## Conexão com o Google Drive

Cada conexão usa uma conta de serviço do Google, com acesso somente de leitura. Dá para usar a mesma conta em várias empresas, mas quem tiver a chave lê as pastas de todas elas: para isolar de vez, crie uma conta por empresa.

1. No [Google Cloud](https://console.cloud.google.com/), crie um projeto e ative a **Google Drive API**.
2. Em **IAM e administrador > Contas de serviço**, crie uma conta (não precisa de papéis).
3. Na conta, abra **Chaves > Adicionar chave > JSON** e baixe o arquivo.
4. No sistema, em **Conexões de dados > Nova conexão > Google Drive**, informe o link da pasta e envie o arquivo JSON. A chave fica criptografada.
5. No Drive, compartilhe a pasta com o e-mail da conta de serviço (`...@....iam.gserviceaccount.com`) como **Leitor**.

## Variáveis opcionais da API

| Variável | Para quê |
|---|---|
| `SMTP_HOST`, `SMTP_PORTA`, `SMTP_USUARIO`, `SMTP_SENHA`, `SMTP_REMETENTE` | Envio de e-mail: senha esquecida, avisos de cobrança e notificações |
| `URL_PUBLICA` | Endereço do site nos links dos e-mails. Sem ele não há "Esqueci minha senha" |
| `FARMAERP_API_URL` | Endereço da API do FarmaERP (`https://...`, sem barra no fim), o mesmo para todas as filiais. Com ele, a empresa só cola o texto do aviso da filial em Entregas › Integração; sem ele, cada empresa informa o endereço |
| `CATALOGO_URL` | Endereço do sistema de catálogo, fonte das imagens dos posts e das fotos dos produtos nas telas. Sem ele, os posts usam só imagem própria e as telas mostram os produtos sem foto |
| `NFSE_LEIAUTE_PRODUCAO` | Opcional. `NT_009` quando a NT 009 da NFS-e entrar em produção (ver [NFSE.md](NFSE.md)). O certificado A1 não vai em variável: é enviado na tela Notas fiscais |
| `FCM_CONTA_SERVICO` | Avisos no celular com o app fechado: JSON da conta de serviço do Firebase, em base64 |
| `RETENCAO_CONTEUDO_DIAS`, `RETENCAO_AUDITORIA_DIAS` | Faxina diária; padrão 90 e 730 dias |
| `NOMINATIM_URL`, `MAPAS_AGENTE_USUARIO` | Busca de endereço das Entregas (OpenStreetMap). Padrão: o Nominatim público, que aceita uso leve (uma busca por segundo, guardadas em cache); com volume, aponte para um Nominatim próprio |
| `OSRM_URL` | Servidor de rotas próprio (OSRM, só o recorte da região atendida). Sem ele, a distância das chamadas é a linha reta × 1,4, marcada como estimada |
| `MAPA_BLOCOS_URL`, `MAPA_ATRIBUICAO` | Blocos do mapa no navegador. Trocar o domínio exige liberá-lo no `img-src` da CSP (`apps/web/nginx.conf.template`) |

A tela **Saúde do sistema** (super-admin) mostra o que está configurado.

## Backup: conferir de verdade

Backup que nunca foi restaurado é só uma esperança. Pelo menos uma vez, e a cada mudança grande:

1. Confira em **Postgres > Backups** se há backup diário e a data do último.
2. Restaure o último num banco separado: crie um serviço Postgres de teste e rode `pg_restore --no-owner -d <url-do-banco-de-teste> <arquivo>`.
3. Confira: `SELECT count(*) FROM empresas;` e `SELECT max(criado_em) FROM trabalhos_impressao;`.
4. Apague o serviço de teste.

Guarde `CHAVE_CRIPTOGRAFIA` fora do servidor: o backup sem ela não decifra as senhas das conexões.

## Monitor de servidor fora do ar

O workflow **Monitor** confere o site a cada 15 minutos e, se falhar, o GitHub manda e-mail para o dono do repositório. Para outro endereço, crie a variável `URL_MONITOR` no repositório. Confira em GitHub > Settings > Notifications se "Actions" está ligado. O GitHub desliga agendamentos após 60 dias sem commits; reative em Actions > Monitor.

## Assinar as atualizações do agente

Hoje quem invadir o servidor consegue distribuir um agente falso, que roda como SYSTEM nos clientes. Com a assinatura, a chave fica fora do servidor.

1. Gere as chaves, guardando o arquivo fora do repositório:
   ```bash
   cd apps/agent && go run ./cmd/assinar-versao gerar-chaves <caminho-fora-do-repositorio>/agente-chave.txt
   ```
2. No GitHub, em Settings > Secrets and variables > Actions, crie o segredo `AGENTE_CHAVE_PRIVADA` (conteúdo do arquivo) e as variáveis `AGENTE_CHAVE_PUBLICA` (mostrada pelo comando) e `SERVIDOR_PUBLICO` (endereço do site).
3. Rode Actions > **Agente assinado** > Run workflow. Anote a versão criada.
4. No Easypanel, no serviço web, em Build Args, adicione `AGENTE_RELEASE=<versão>` e faça o deploy.

Depois disso, cada versão nova do agente repete os passos 3 e 4. **Sem `AGENTE_RELEASE`, o build volta a compilar sem assinatura, e os agentes já assinados recusam a atualização** com aviso na Atividade recente (seguem funcionando na versão atual). Perder a chave privada obriga a reinstalar os agentes.

## Aplicativo de celular

Ver [apps/mobile/README.md](../apps/mobile/README.md). O instalador é baixado no build do serviço web, a partir da versão em `apps/mobile/release-publicada.txt`.

## App do entregador

Ver [apps/entregador/README.md](../apps/entregador/README.md). Mesmo esquema: o instalador é baixado no build do serviço web, a partir da versão em `apps/entregador/release-publicada.txt`, e servido em `/downloads/flow-entregas.apk`. Antes da primeira versão, crie o segredo `ENTREGADOR_SERVIDOR` no GitHub com o endereço do site (https://…): é o servidor gravado no APK.
