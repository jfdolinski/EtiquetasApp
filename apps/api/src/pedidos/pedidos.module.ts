import { ProdutosFarmaerpModule } from '../farmaerp/produtos.module';
import { Module } from '@nestjs/common';
import { BanidosModule } from '../banidos/banidos.module';
import { ConsultasModule } from '../consultas/consultas.module';
import { TelasModule } from '../telas/telas.module';
import { CepService } from './cep';
import { ConfiguracaoPedidosController, ConfiguracaoPedidosService } from './configuracao';
import { LojaController, LojaService } from './loja';
import { PainelPedidosController, PainelPedidosService } from './painel';
import { SeparacaoController, SeparacaoService } from './separacao';
import { VendasController, VendasService } from './vendas';
import { ImpressaoModule } from '../impressao/impressao.module';
import { EntregasModule } from '../entregas/entregas.module';

@Module({ imports: [ConsultasModule, BanidosModule, TelasModule, ImpressaoModule, EntregasModule, ProdutosFarmaerpModule], controllers: [ConfiguracaoPedidosController, VendasController, LojaController, PainelPedidosController, SeparacaoController], providers: [ConfiguracaoPedidosService, LojaService, CepService, PainelPedidosService, VendasService, SeparacaoService] })
export class PedidosModule {}
