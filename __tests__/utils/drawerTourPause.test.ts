import {
  finishDrawerTourPause,
  requestDrawerTourPause,
} from '../../src/utils/drawerTourPause';

describe('drawer tour pause handoff', () => {
  it('waits for the tour screen to finish pausing before leaving', async () => {
    const request = requestDrawerTourPause();
    expect(request.requestId).toBeLessThan(0);

    finishDrawerTourPause(request.requestId, true);
    await expect(request.completed).resolves.toBe(true);
  });

  it('stops waiting if the pause screen never responds', async () => {
    jest.useFakeTimers();
    try {
      const request = requestDrawerTourPause();
      await jest.advanceTimersByTimeAsync(15000);
      await expect(request.completed).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});
