import type { NotificationCache } from './cache/notification.cache.js';
import { NotificationsService } from './notifications.service.js';
import type { NotificationsRepository } from './repository/notifications.repository.js';

describe('NotificationsService cache', () => {
  const recipient = { userId: 'u1', role: 'user', companyId: 'c1' };
  let version: number;
  let cache: { set: ReturnType<typeof vi.fn> };
  let service: NotificationsService;

  beforeEach(() => {
    version = 1;
    cache = { set: vi.fn() };
    // An invalidation lands while the database is being read.
    const read = <T>(value: T) => {
      version += 1;
      return Promise.resolve(value);
    };
    service = new NotificationsService(
      {
        countUnread: () => read(3),
        findUserNotifications: () => read({ results: 0 }),
      } as unknown as NotificationsRepository,
      {} as never,
      {
        ...cache,
        get: () => Promise.resolve(null),
        unreadCountKey: () => Promise.resolve(`unread:v${version}`),
        userNotificationsKey: () => Promise.resolve(`list:v${version}`),
      } as unknown as NotificationCache,
      {} as never,
    );
  });

  it('stores what it read under the version from before the read', async () => {
    await service.getUnreadCount(recipient);
    await service.getUserNotifications(recipient, { page: 1, limit: 10 }, {});

    expect(cache.set).toHaveBeenCalledWith('unread:v1', 3, 60);
    expect(cache.set).toHaveBeenCalledWith('list:v2', { results: 0 }, 300);
  });
});
