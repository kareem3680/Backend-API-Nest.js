import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LocksModule } from '@nestjs/locks';
import { Lock } from './entities/lock.entity.js';
import { TypeOrmLockStore } from './typeorm-lock.store.js';

@Module({
  imports: [TypeOrmModule.forFeature([Lock]), LocksModule.forRoot()],
  providers: [TypeOrmLockStore],
})
export class LockStoreModule {}
