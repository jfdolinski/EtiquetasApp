-- Separação dos pedidos: quem está separando e o que já foi conferido.
ALTER TABLE "pedidos" ADD COLUMN "separador_id" UUID,
ADD COLUMN "separacao_em" TIMESTAMP(3),
ADD COLUMN "conferencia" JSONB;

ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_separador_id_fkey" FOREIGN KEY ("separador_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- O tempo de cada fase: aberta enquanto `fim` é nulo.
CREATE TABLE "fases_pedido" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "empresa_id" UUID NOT NULL,
    "pedido_id" UUID NOT NULL,
    "fase" TEXT NOT NULL,
    "inicio" TIMESTAMP(3) NOT NULL,
    "fim" TIMESTAMP(3),
    "prazo_minutos" INTEGER,
    CONSTRAINT "fases_pedido_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "fases_pedido_pedido_id_inicio_idx" ON "fases_pedido"("pedido_id", "inicio");
CREATE INDEX "fases_pedido_empresa_id_idx" ON "fases_pedido"("empresa_id");
ALTER TABLE "fases_pedido" ADD CONSTRAINT "fases_pedido_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A auditoria do pedido: só cresce.
CREATE TABLE "auditoria_pedido" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "empresa_id" UUID NOT NULL,
    "pedido_id" UUID NOT NULL,
    "ordem" BIGSERIAL NOT NULL,
    "em" TIMESTAMP(3) NOT NULL,
    "tipo" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "por" TEXT,
    "campos" JSONB,
    CONSTRAINT "auditoria_pedido_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "auditoria_pedido_pedido_id_ordem_idx" ON "auditoria_pedido"("pedido_id", "ordem");
CREATE INDEX "auditoria_pedido_empresa_id_idx" ON "auditoria_pedido"("empresa_id");
ALTER TABLE "auditoria_pedido" ADD CONSTRAINT "auditoria_pedido_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Igual a `faseDoPedido` de packages/shared/src/pedidos-separacao.ts.
CREATE FUNCTION fase_do_pedido(situacao TEXT, proposta_em TIMESTAMP, separador UUID) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN situacao IN ('CONCLUIDO', 'CANCELADO') THEN NULL
    WHEN proposta_em IS NOT NULL THEN 'AGUARDANDO_CLIENTE'
    WHEN situacao = 'NOVO' THEN CASE WHEN separador IS NULL THEN 'A_SEPARAR' ELSE 'SEPARANDO' END
    WHEN situacao = 'EM_SEPARACAO' THEN 'PRONTO'
    ELSE 'SAIU'
  END
$$;

-- Os produtos do pedido na auditoria: sem a observação do cliente (dado pessoal possível).
CREATE FUNCTION itens_para_auditoria(itens JSONB) RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('codigo', i->'codigo', 'nome', i->'nome', 'quantidade', i->'quantidade', 'precoCentavos', i->'precoCentavos') ORDER BY n), '[]'::jsonb)
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(itens) = 'array' THEN itens ELSE '[]'::jsonb END) WITH ORDINALITY t(i, n)
$$;

-- No banco, e não na API, porque o pedido muda em muitos lugares (painel, app, link do cliente,
-- entregador, FarmaERP, e alguns em SQL): assim nenhuma mudança fica sem tempo nem auditoria.
CREATE FUNCTION registrar_pedido() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  agora TIMESTAMP(3) := clock_timestamp() AT TIME ZONE 'utc';
  antes TEXT;
  depois TEXT;
  quantos INT := 0;
  e JSONB;
  campos JSONB := '{}'::jsonb;
  prazo TEXT;
BEGIN
  depois := fase_do_pedido(NEW.situacao, NEW.proposta_em, NEW.separador_id);
  IF TG_OP = 'UPDATE' THEN
    antes := fase_do_pedido(OLD.situacao, OLD.proposta_em, OLD.separador_id);
    quantos := CASE WHEN jsonb_typeof(OLD.historico) = 'array' THEN jsonb_array_length(OLD.historico) ELSE 0 END;
  ELSE
    INSERT INTO auditoria_pedido (empresa_id, pedido_id, em, tipo, texto, por)
    VALUES (NEW.empresa_id, NEW.id, agora, 'EVENTO', 'Pedido nº ' || NEW.numero || CASE WHEN NEW.origem = 'VENDEDOR' THEN ' lançado pelo vendedor' ELSE ' recebido pelo link da loja' END, NULL);
  END IF;

  IF jsonb_typeof(NEW.historico) = 'array' THEN
    FOR e IN SELECT x FROM jsonb_array_elements(NEW.historico) WITH ORDINALITY t(x, n) WHERE n > quantos ORDER BY n LOOP
      INSERT INTO auditoria_pedido (empresa_id, pedido_id, em, tipo, texto, por)
      VALUES (NEW.empresa_id, NEW.id, agora, 'EVENTO', COALESCE(e->>'texto', ''), e->>'por');
    END LOOP;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.situacao IS DISTINCT FROM NEW.situacao THEN campos := campos || jsonb_build_object('situacao', jsonb_build_array(OLD.situacao, NEW.situacao)); END IF;
    IF itens_para_auditoria(OLD.itens) IS DISTINCT FROM itens_para_auditoria(NEW.itens) THEN campos := campos || jsonb_build_object('itens', jsonb_build_array(itens_para_auditoria(OLD.itens), itens_para_auditoria(NEW.itens))); END IF;
    IF OLD.modalidade IS DISTINCT FROM NEW.modalidade THEN campos := campos || jsonb_build_object('modalidade', jsonb_build_array(OLD.modalidade, NEW.modalidade)); END IF;
    IF OLD.agendamento IS DISTINCT FROM NEW.agendamento THEN campos := campos || jsonb_build_object('agendamento', jsonb_build_array(OLD.agendamento, NEW.agendamento)); END IF;
    IF OLD.taxa_centavos IS DISTINCT FROM NEW.taxa_centavos THEN campos := campos || jsonb_build_object('taxa', jsonb_build_array(OLD.taxa_centavos, NEW.taxa_centavos)); END IF;
    IF OLD.desconto_centavos IS DISTINCT FROM NEW.desconto_centavos THEN campos := campos || jsonb_build_object('desconto', jsonb_build_array(OLD.desconto_centavos, NEW.desconto_centavos)); END IF;
    IF OLD.total_centavos IS DISTINCT FROM NEW.total_centavos THEN campos := campos || jsonb_build_object('total', jsonb_build_array(OLD.total_centavos, NEW.total_centavos)); END IF;
    IF OLD.erp_resultado IS DISTINCT FROM NEW.erp_resultado THEN campos := campos || jsonb_build_object('farmaerp', jsonb_build_array(OLD.erp_resultado, NEW.erp_resultado)); END IF;
    IF OLD.erp_orcamento IS DISTINCT FROM NEW.erp_orcamento THEN campos := campos || jsonb_build_object('orcamento', jsonb_build_array(OLD.erp_orcamento, NEW.erp_orcamento)); END IF;
    IF campos <> '{}'::jsonb THEN
      INSERT INTO auditoria_pedido (empresa_id, pedido_id, em, tipo, texto, campos) VALUES (NEW.empresa_id, NEW.id, agora, 'CAMPOS', 'Alterado', campos);
    END IF;
    -- O aviso order.created só chama o FarmaERP para buscar o pedido.
    IF OLD.erp_avisado_em IS NULL AND NEW.erp_avisado_em IS NOT NULL THEN
      INSERT INTO auditoria_pedido (empresa_id, pedido_id, em, tipo, texto) VALUES (NEW.empresa_id, NEW.id, agora, 'EVENTO', 'Liberado para o FarmaERP');
    END IF;
  END IF;

  IF antes IS DISTINCT FROM depois THEN
    UPDATE fases_pedido SET fim = agora WHERE pedido_id = NEW.id AND fim IS NULL;
    IF depois IS NOT NULL THEN
      -- O limite que valia quando a fase começou: mudar a configuração não reescreve o passado.
      SELECT c.config #>> ARRAY['separacao', 'prazos', depois] INTO prazo FROM configuracoes_pedidos c WHERE c.empresa_id = NEW.empresa_id;
      INSERT INTO fases_pedido (empresa_id, pedido_id, fase, inicio, prazo_minutos)
      VALUES (NEW.empresa_id, NEW.id, depois, agora, CASE WHEN prazo ~ '^[0-9]{1,5}$' THEN prazo::int END);
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER pedidos_registrar AFTER INSERT OR UPDATE ON "pedidos" FOR EACH ROW EXECUTE FUNCTION registrar_pedido();
