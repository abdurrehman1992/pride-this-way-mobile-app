import type { RecommendedRoute, SavedTour } from '../services/myTourService';

export type AuthStackParamList = {
  Login: undefined;
  Signup: undefined;
  ForgetPassword: undefined;
  EnterCode: undefined;
  CreateNewPassword: undefined;
};

export type MyTourStackParamList = {
  CreateTour: undefined;
  TourSuggestion: {
    tourName: string;
    cityLabel: string;
    recommendations: any[];
    selectedTagIds?: string[];
    discardToTab?: Exclude<keyof TabParamList, 'MyTours' | 'Profile'>;
    addedPlaceId?: string;
    addedPlaceIds?: string[];
    timestamp?: number;
  };
  AddLocations: {
    routeId?: string;
    cityLabel?: string;
    fromScreen?: 'MyTour' | 'MyTourStart' | 'TourSuggestion';
    existingPlaceIds?: string[];
  };
  MyTour: {
    addedPlaceId?: string;
    routeId?: string;
    timestamp?: number;
    pendingCreate?: {
      tourId: string;
      status: 'active' | 'saved';
      scheduledDate: string | null;
      createdAt: string;
      tourName: string;
      recommendations: any[];
    };
  } | undefined,
  MyTourStart: {
    routeId?: string;
    routeName?: string;
    tourName?: string;
    cityLabel?: string;
    selectedTagIds?: string[];
    addedPlaceId?: string;
    extraPlaceIds?: string[];
    removedPlaceIds?: string[];
    tourId?: string;
    initialSavedTour?: SavedTour;
    initialLocation?: {
      latitude: number;
      longitude: number;
      accuracy: number;
      timestamp: number;
    };
    initialRouteDetails?: RecommendedRoute;
    isEdited?: boolean;
    autoStart?: boolean;
    tourActive?: boolean;
    pauseAndLeave?: number;
  } | undefined,
  RecommendationDetials: undefined
};

export type ProfileStackParamList = {
  Profile: undefined,
  EditProfile: undefined,
  ChangePassword: undefined
};

export type FavoritesStackParamList = {
  Favorites: undefined,
  RecommendationDetials: {
    item: {
      id: string;
      title: string;
      description: string;
      rating: string;
      image: string;
      category: string;
    };
  },
};
export type MapStackParamList = {
  Map: undefined,
};
export type ForYouStackParamList = {
  ForYou: undefined,
  Home: undefined,
  RecommendationDetials: undefined,
  // PlacesArroundDetails:undefined
};

export type RewardsStackParamList = {
  Rewards: undefined,
};
export type AppStackParamList = {
  Tabs: undefined;
  Main: undefined,
  Notifications: undefined;
};
export type TabParamList = {
  Favorites: undefined;
  MyTours: undefined;
  ForYou: undefined;
  Map: undefined;
  Profile: undefined;
};
