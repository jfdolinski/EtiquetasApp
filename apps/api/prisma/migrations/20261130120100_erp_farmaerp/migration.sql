-- O FarmaERP já cadastrado como ERP por API (em outra migração: o valor novo do enum só vale depois do commit).
-- Um ERP com esse nome que ainda não tem consultas no template passa para API; senão, fica como está.
INSERT INTO "sistemas_erp" ("id", "nome", "fabricante", "tipo_banco", "descricao", "ativo", "criado_em", "atualizado_em")
SELECT gen_random_uuid(), 'FarmaERP', 'FarmaERP', 'API',
       'Manda as vendas com entrega ao Flow pela API. Cada filial configura em Entregas › Integração.', true, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "sistemas_erp" WHERE lower("nome") = 'farmaerp');

UPDATE "sistemas_erp" s SET "tipo_banco" = 'API', "atualizado_em" = now()
WHERE lower(s."nome") = 'farmaerp' AND s."tipo_banco" <> 'API'
  AND NOT EXISTS (SELECT 1 FROM "templates_consulta" t WHERE t."sistema_erp_id" = s."id");
