import { useEffect, useState } from 'react';

import { subscribeToDrawerRewards } from '../services/myTourService';

export type DrawerRewards = {
  rewardPoints: number;
  visitedPlacesCount: number;
};

export const useDrawerRewardsRefresh = (
  userId: string | null | undefined,
  initialPoints: number,
): DrawerRewards => {
  const [snapshot, setSnapshot] = useState<(DrawerRewards & { userId: string }) | null>(null);

  useEffect(() => {
    if (!userId) {
      setSnapshot(null);
      return;
    }

    return subscribeToDrawerRewards(userId, (totals) => {
      setSnapshot((current) => {
        if (
          current?.userId === userId &&
          current.rewardPoints === totals.rewardPoints &&
          current.visitedPlacesCount === totals.visitedPlacesCount
        ) {
          return current;
        }
        return { userId, ...totals };
      });
    });
  }, [userId]);

  return snapshot && snapshot.userId === userId
    ? snapshot
    : { rewardPoints: initialPoints, visitedPlacesCount: 0 };
};
