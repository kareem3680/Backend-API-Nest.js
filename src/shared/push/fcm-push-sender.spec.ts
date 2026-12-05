import type { Messaging } from 'firebase-admin/messaging';
import { FcmPushSender } from './fcm-push-sender.js';

const sendEachForMulticast = vi.fn();

const failure = (code: string) => ({ success: false, error: { code } });

describe('FcmPushSender', () => {
  let service: FcmPushSender;

  beforeEach(() => {
    sendEachForMulticast.mockReset();
    service = new FcmPushSender({
      sendEachForMulticast,
    } as unknown as Messaging);
  });

  it('marks only dead tokens as invalid', async () => {
    sendEachForMulticast.mockResolvedValue({
      successCount: 1,
      failureCount: 3,
      responses: [
        { success: true },
        failure('messaging/registration-token-not-registered'),
        failure('messaging/invalid-registration-token'),
        failure('messaging/internal-error'),
      ],
    });

    const result = await service.sendToUsers(
      [
        { id: 'u1', fcmTokens: ['ok', 'gone'] },
        { id: 'u2', fcmTokens: ['bad', 'flaky'] },
      ],
      'Title',
      'Body',
    );

    expect(result.invalidTokens).toEqual(
      new Map([
        ['gone', 'u1'],
        ['bad', 'u2'],
      ]),
    );
    expect(result.failed).toBe(3);
  });

  it('keeps every token when the whole request fails', async () => {
    sendEachForMulticast.mockRejectedValue(new Error('network down'));

    const result = await service.sendToUsers(
      [{ id: 'u1', fcmTokens: ['t1', 't2'] }],
      'Title',
      'Body',
    );

    expect(result.invalidTokens.size).toBe(0);
    expect(result.failed).toBe(2);
  });

  it('sends at most 500 tokens per request', async () => {
    sendEachForMulticast.mockImplementation(
      ({ tokens }: { tokens: string[] }) =>
        Promise.resolve({
          successCount: tokens.length,
          failureCount: 0,
          responses: tokens.map(() => ({ success: true })),
        }),
    );
    const tokens = Array.from({ length: 1001 }, (_, i) => `t${i}`);

    const result = await service.sendToUsers(
      [{ id: 'u1', fcmTokens: tokens }],
      'Title',
      'Body',
    );

    expect(
      sendEachForMulticast.mock.calls.map(
        (call) => (call[0] as { tokens: string[] }).tokens.length,
      ),
    ).toEqual([500, 500, 1]);
    expect(result.success).toBe(1001);
  });

  it('sends nothing without credentials', async () => {
    const disabled = new FcmPushSender(null);

    const result = await disabled.sendToUsers(
      [{ id: 'u1', fcmTokens: ['t1'] }],
      'Title',
      'Body',
    );

    expect(disabled.isEnabled()).toBe(false);
    expect(result).toEqual({ success: 0, failed: 0, invalidTokens: new Map() });
    expect(sendEachForMulticast).not.toHaveBeenCalled();
  });
});
