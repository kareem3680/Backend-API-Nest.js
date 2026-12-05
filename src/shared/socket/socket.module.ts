import { Module, Global, OnModuleDestroy } from '@nestjs/common';
import { SocketGateway } from './socket.gateway.js';

@Global()
@Module({
  providers: [SocketGateway],
  exports: [SocketGateway],
})
export class SocketModule implements OnModuleDestroy {
  constructor(private socketGateway: SocketGateway) {}

  onModuleDestroy(): void {
    this.socketGateway.destroy();
  }
}
