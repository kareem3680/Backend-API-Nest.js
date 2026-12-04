import { NotificationDeliveryConsumer } from './notification-delivery.consumer.js';
import { NotificationsRepository } from '../repository/notifications.repository.js';
import { UsersRepository } from '../../identity/users/repository/users.repository.js';
import { SocketGateway } from '../../../shared/socket/socket.gateway.js';
import { FcmService } from '../../../shared/fcm/fcm.service.js';
import { SOCKET_EVENTS } from '../../../shared/socket/constants/socket.constants.js';
import { AppMetrics } from '../../../shared/observability/app-metrics.service.js';

describe('NotificationDeliveryConsumer', () => {
  const notification = {
    id: 'n1',
    title: 'Title',
    message: 'Body',
    module: 'system',
    importance: 'low',
    toUser: ['u1'],
    toRole: ['user'],
    companyId: 'company-a',
  };
  let notificationsRepository: { findOne: ReturnType<typeof vi.fn> };
  let usersRepository: {
    findUsersByIds: ReturnType<typeof vi.fn>;
    findUsersByRoles: ReturnType<typeof vi.fn>;
    removeFcmTokens: ReturnType<typeof vi.fn>;
  };
  let socketGateway: { emitToUser: ReturnType<typeof vi.fn> };
  let fcmService: {
    isInitialized: ReturnType<typeof vi.fn>;
    sendToUsers: ReturnType<typeof vi.fn>;
  };
  let metrics: {
    notificationDeliveries: ReturnType<typeof vi.fn>;
    pushTokensRemoved: ReturnType<typeof vi.fn>;
  };
  let consumer: NotificationDeliveryConsumer;

  beforeEach(() => {
    notificationsRepository = {
      findOne: vi.fn().mockResolvedValue(notification),
    };
    usersRepository = {
      findUsersByIds: vi
        .fn()
        .mockResolvedValue([{ id: 'u1', fcmTokens: ['t1'] }]),
      findUsersByRoles: vi.fn().mockResolvedValue([
        { id: 'u1', fcmTokens: ['t1'] },
        { id: 'u2', fcmTokens: ['t2', 't3'] },
      ]),
      removeFcmTokens: vi.fn().mockResolvedValue(undefined),
    };
    socketGateway = { emitToUser: vi.fn() };
    fcmService = {
      isInitialized: vi.fn().mockReturnValue(true),
      sendToUsers: vi.fn().mockResolvedValue({
        success: 1,
        failed: 2,
        invalidTokens: new Map([
          ['t2', 'u2'],
          ['t3', 'u2'],
        ]),
      }),
    };
    metrics = { notificationDeliveries: vi.fn(), pushTokensRemoved: vi.fn() };
    consumer = new NotificationDeliveryConsumer(
      notificationsRepository as unknown as NotificationsRepository,
      usersRepository as unknown as UsersRepository,
      socketGateway as unknown as SocketGateway,
      fcmService as unknown as FcmService,
      metrics as unknown as AppMetrics,
    );
  });

  it('emits once per recipient, resolved within the notification company', async () => {
    await consumer.emitToSockets({ notificationId: 'n1' });

    expect(usersRepository.findUsersByIds).toHaveBeenCalledWith(
      ['u1'],
      'company-a',
    );
    expect(usersRepository.findUsersByRoles).toHaveBeenCalledWith(
      ['user'],
      'company-a',
    );
    expect(socketGateway.emitToUser.mock.calls.map(([id]) => id)).toEqual([
      'u1',
      'u2',
    ]);
    expect(socketGateway.emitToUser).toHaveBeenCalledWith(
      'u1',
      SOCKET_EVENTS.NEW_NOTIFICATION,
      expect.objectContaining({ id: 'n1' }),
    );
  });

  it('removes only the tokens FCM reported as invalid', async () => {
    await consumer.sendPush({ notificationId: 'n1' });

    expect(usersRepository.removeFcmTokens).toHaveBeenCalledTimes(1);
    expect(usersRepository.removeFcmTokens).toHaveBeenCalledWith('u2', [
      't2',
      't3',
    ]);
    expect(metrics.pushTokensRemoved).toHaveBeenCalledWith(2);
    expect(metrics.notificationDeliveries).toHaveBeenCalledWith(
      'push',
      'failed',
      2,
    );
  });

  it('does nothing for a notification that no longer exists', async () => {
    notificationsRepository.findOne.mockResolvedValue(null);

    await consumer.emitToSockets({ notificationId: 'gone' });
    await consumer.sendPush({ notificationId: 'gone' });

    expect(socketGateway.emitToUser).not.toHaveBeenCalled();
    expect(fcmService.sendToUsers).not.toHaveBeenCalled();
  });

  it('does not query users for a global notification by role', async () => {
    notificationsRepository.findOne.mockResolvedValue({
      ...notification,
      toUser: [],
      companyId: null,
    });

    await consumer.emitToSockets({ notificationId: 'n1' });

    expect(usersRepository.findUsersByRoles).not.toHaveBeenCalled();
    expect(socketGateway.emitToUser).not.toHaveBeenCalled();
  });
});
