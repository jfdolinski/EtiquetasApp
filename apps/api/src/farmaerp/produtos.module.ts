import { Module } from '@nestjs/common';
import { ClientesFarmaerpService } from './clientes';
import { ProdutosFarmaerpService } from './produtos';

/**
 * Leitura dos produtos da filial e busca do cliente pelo CPF no FarmaERP, à parte do FarmaerpModule (que importa as Entregas):
 * as conexões (Bancos de dados) e os Pedidos usam sem criar ciclo entre os módulos.
 */
@Module({
  providers: [ProdutosFarmaerpService, ClientesFarmaerpService],
  exports: [ProdutosFarmaerpService, ClientesFarmaerpService],
})
export class ProdutosFarmaerpModule {}
