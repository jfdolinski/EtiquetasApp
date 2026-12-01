-- Conexão "API do FarmaERP": a coluna codigo passa a ser o código de barras principal e o código
-- interno vai para codigo_interno. Os campos das consultas já salvas são as colunas fixas da conexão.
UPDATE "consultas_sql"
SET "campos" = '[{"nome":"codigo","tipoBanco":"TEXT","categoria":"texto"},{"nome":"codigo_barras","tipoBanco":"TEXT","categoria":"texto"},{"nome":"codigo_interno","tipoBanco":"TEXT","categoria":"texto"},{"nome":"nome","tipoBanco":"TEXT","categoria":"texto"},{"nome":"preco","tipoBanco":"NUMERIC","categoria":"numero"},{"nome":"preco_de","tipoBanco":"NUMERIC","categoria":"numero"},{"nome":"unidade","tipoBanco":"TEXT","categoria":"texto"},{"nome":"categoria","tipoBanco":"TEXT","categoria":"texto"},{"nome":"estoque","tipoBanco":"NUMERIC","categoria":"numero"},{"nome":"fabricante","tipoBanco":"TEXT","categoria":"texto"},{"nome":"principio_ativo","tipoBanco":"TEXT","categoria":"texto"}]'::jsonb,
    "campos_atualizados_em" = CURRENT_TIMESTAMP
WHERE "conexao_id" IN (SELECT "id" FROM "conexoes_banco" WHERE "tipo" = 'FARMAERP');
