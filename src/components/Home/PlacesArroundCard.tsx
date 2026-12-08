import ActionTouchable from "../common/ActionTouchable";
import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  Image,
  DimensionValue,
} from "react-native";
import { COLORS } from "../../constants/colors";
import {
  EventIcon,
  HeartIcon,
  LocationIcon,
  MusicTabIcon,
  RedHeartIcon,
  StarIcon,
  TimeIcon,
  RouteIcon,
  ForkIcon,
} from "../../constants/icons";
import { FONT_FAMILY, FONT_SIZE } from "../../constants/fonts";
import { useFavorites } from "../../context/FavoritesContext";
import { showInfo, showSuccess } from "../common/AppToast";
import { sanitizeImageUrl } from '../../services/aiService';

type PlacesAroundCardProps = {
  id: string;
  title?: string;
  description?: string;
  image?: any;
  fallbackImage?: number;
  rating?: string;
  location?: string;
  time?: string;
  width?: DimensionValue;
  variant?: "default" | "compact";
  category?: string;
  hideTime?: boolean;
  hideRating?: boolean;
  hideLocation?: boolean;
  hideDivider?: boolean;
  showFullText?: boolean;
  timeColor?: string;
  onPress?: () => void;
  onPressIn?: () => void;
  onPressOut?: () => void;
  showPressLoader?: boolean;
  showFavorite?: boolean;
};

const PlacesArroundCard: React.FC<PlacesAroundCardProps> = ({
  id,
  title = "Live Music Night - Jazz Cafe",
  description = "Experience soulful live music tonight",
  image,
  fallbackImage,
  rating = undefined,
  location = "California, USA",
  time = "Today 7PM",
  width,
  variant = "default",
  category = "Event",
  hideTime = false,
  hideRating = false,
  hideLocation = false,
  hideDivider = false,
  showFullText = false,
  timeColor = COLORS.TEXT_GREEN,
  onPress,
  onPressIn,
  onPressOut,
  showPressLoader = true,
  showFavorite = true,
}) => {
  const [imageFailed, setImageFailed] = useState(false);
  const { addToFavorites, removeFromFavorites, isFavorite } = useFavorites();
  const favorite = isFavorite(id);

  const resolvedImage =
    imageFailed || !image
      ? fallbackImage
      : typeof image === 'string'
      ? { uri: sanitizeImageUrl(image) || image, cache: 'force-cache' }
      : image;

  useEffect(() => {
    let mounted = true;
    if (typeof image === 'string' && !imageFailed) {
      // Prefetch to warm Android cache and follow redirects
      const tryPrefetch = async (url: string) => {
        try {
          const sanitized = sanitizeImageUrl(url) || url;
          const ok = await Image.prefetch(sanitized);
          if (ok) return true;
        } catch {}
        try {
          const resp = await fetch(url);
          const finalUrl = resp.url || url;
          const sanitized2 = sanitizeImageUrl(finalUrl) || finalUrl;
          try {
            const ok2 = await Image.prefetch(sanitized2);
            if (ok2) return true;
          } catch {}
        } catch {}
        return false;
      };

      tryPrefetch(image)
        .then((succeeded) => {
          if (mounted) {
            if (!succeeded) setImageFailed(true);
          }
        })
        .catch(() => {
          if (mounted) {
            setImageFailed(true);
          }
        });
    }
    return () => {
      mounted = false;
    };
  }, [image, imageFailed]);

  const badgeCategory = (category || "Place").toString();
  const normalizedCategory = badgeCategory === "Music" ? "Music" : badgeCategory === "Food" || badgeCategory === "Restaurant" ? "Restaurant" : badgeCategory === "Adventure" || badgeCategory === "Landmark" ? "Place" : badgeCategory;

  const renderBadgeIcon = () => {
    if (normalizedCategory === "Route") {
      return <RouteIcon width={12} height={12} />;
    }
    if (normalizedCategory === "Restaurant") {
      return <ForkIcon width={12} height={12} />;
    }
    if (normalizedCategory === "Music") {
      return <MusicTabIcon width={12} height={12} />;
    }
    if (normalizedCategory === "Place" || normalizedCategory === "Landmark" || normalizedCategory === "Adventure") {
      return <LocationIcon width={10} height={12} />;
    }
    return <EventIcon width={12} height={14} />;
  };

  const handleFavorite = async () => {
    if (favorite) {
      await removeFromFavorites(id);
      showInfo('Favorites Removed', "Successfully removed from favorites");
    } else {
      await addToFavorites({
        id,
        title,
        description,
        rating,
        image,
        category: category as any,
        routeName: category === "Route" ? "MyTourStart" : "PlacesArroundDetails",
        routeParams: { itemId: id }
      });
      showSuccess("Added to favorites", "Successfully added to favorites");
    }
  };

  const handleHeartPress = (event: any) => {
    event?.stopPropagation?.();
    return handleFavorite();
  };

  const showRating = Boolean(rating) && !hideRating;
  const showTime = Boolean(time) && !hideTime;
  const showLocation = Boolean(location) && !hideLocation;
  const visibleCount = (showLocation ? 1 : 0) + (showTime ? 1 : 0);
  const hasBottom = visibleCount > 0;
  const containerHeight = hasBottom ? 126 : 96;
  const displayTime = time;

  return (
    <ActionTouchable
      activeOpacity={0.9}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      showLoader={showPressLoader}
      style={[{ ...styles.container, height: containerHeight }, { width: width ?? "100%" }, variant === "compact" && styles.containerCompact, showFullText && styles.fullTextContainer]}
    >
      <View style={styles.topSection}>
        <Image
          source={resolvedImage}
          onError={() => setImageFailed(true)}
          style={styles.image}
          resizeMode="cover"
        />

        <View style={[styles.textContainer, showFullText && styles.fullTextContent]}>
          <View style={styles.badge}>
            {renderBadgeIcon()}
            <Text style={styles.badgeText}>
              {normalizedCategory === "Route"
                ? "Route"
                : normalizedCategory === "Restaurant"
                ? "Restaurant"
                : normalizedCategory === "Music"
                ? "Music"
                : normalizedCategory === "Place" || normalizedCategory === "Landmark" || normalizedCategory === "Adventure"
                ? "Place"
                : normalizedCategory}
            </Text>
          </View>

          <View style={styles.titleRow}>
            <Text style={styles.title} numberOfLines={showFullText ? undefined : 1}>{title}</Text>
            {showRating ? (
              <View style={styles.titleRating}>
                <StarIcon width={12} height={12} />
                <Text style={styles.titleRatingText}>{rating}</Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.description} numberOfLines={showFullText ? undefined : 1}>{description}</Text>
        </View>

        {showFavorite ? (
          <ActionTouchable style={styles.heartIcon} onPress={handleHeartPress}>
            {favorite ? <RedHeartIcon width={15} height={13} /> : <HeartIcon width={15} height={13} />}
          </ActionTouchable>
        ) : null}
      </View>

      {!hideDivider && <View style={styles.divider} />}

      {hasBottom ? (
        (() => {
          const justify = visibleCount === 1 ? 'flex-start' : 'space-between';
          return (
            <View style={[styles.bottomSection, showFullText && styles.fullTextBottomSection, variant === "compact" && styles.bottomSectionCompact, { justifyContent: justify as any }]}>
                {showLocation ? (
                <View style={[styles.infoItem, styles.locationInfoItem]}>
                  <LocationIcon width={10} height={12} />
                  <Text style={styles.infoText} numberOfLines={showFullText ? undefined : 1} ellipsizeMode="tail">{location}</Text>
                </View>
              ) : null}

              {showTime ? (
                <View style={[styles.infoItem, styles.timeInfoItem]}>
                  <TimeIcon width={13} height={13} color={timeColor} />
                  <Text style={[styles.infoText, styles.timeInfoText, { color: timeColor }]}>{displayTime}</Text>
                </View>
              ) : null}
            </View>
          );
        })()
      ) : null}
    </ActionTouchable>
  );
};

export default PlacesArroundCard;

const styles = StyleSheet.create({
  container: {
    height: 126,
    backgroundColor: COLORS.WHITE,
    borderRadius: 14,
    paddingTop: 9,
  },
  fullTextContainer: {
    height: 'auto',
    minHeight: 96,
    paddingBottom: 12,
  },
  fullTextContent: {
    paddingRight: 12,
  },
  fullTextBottomSection: {
    height: 'auto',
    paddingTop: 12,
  },
  containerCompact: {
    paddingHorizontal: 0,
  },

  topSection: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingLeft: 9,
  },

  image: {
    width: 64,
    height: 62,
    borderRadius: 6.71,
    backgroundColor: COLORS.TEXT_SECONDARY,
  },

  textContainer: {
    flex: 1,
    marginLeft: 12,
  },

  badge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.PILL_COLOR,
    paddingHorizontal: 11,
    height: 20,
    borderRadius: 76.6,
    alignSelf: "flex-start",
  },

  badgeText: {
    fontSize: FONT_SIZE.PILL_TEXT,
    marginLeft: 7,
    fontFamily: FONT_FAMILY.InterTight_Regular,
  },

  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 6,
    gap: 8,
  },

  title: {
    flex: 1,
    fontSize: FONT_SIZE.SMALL_TEXT,
    color: COLORS.TEXT_PRIMARY,
    fontFamily: FONT_FAMILY.InterTight_Medium,
  },

  titleRating: {
    flexDirection: "row",
    alignItems: "center",
    marginRight: 24,
    paddingLeft: 4,
  },

  titleRatingText: {
    fontSize: FONT_SIZE.CARD_TEXT,
    color: COLORS.TEXT_PRIMARY,
    marginLeft: 4,
    fontFamily: FONT_FAMILY.InterTight_Regular,
  },


  description: {
    fontSize: FONT_SIZE.CARD_TEXT,
    color: COLORS.TEXT_SECONDARY,
    marginTop: 3,
    fontFamily: FONT_FAMILY.InterTight_Regular,
  },

  heartIcon: {
    position: "absolute",
    right: 0,
    top: 0,
    paddingRight: 9,
  },

  divider: {
    height: 1,
    width: "100%",
    backgroundColor: COLORS.DIVIDER,
    marginTop: 11,
  },

  bottomSection: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    height: 43,
    gap: 8,
  },

  bottomSectionCompact: {
    paddingRight: 60
  },

  infoItem: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    minWidth: 0,
  },

  locationInfoItem: {
    flex: 1,
  },

  timeInfoItem: {
    flexShrink: 0,
  },

  infoText: {
    fontSize: FONT_SIZE.CARD_TEXT,
    marginLeft: 10,
    color: COLORS.TEXT_PRIMARY,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    flexShrink: 1,
  },

  timeInfoText: {
    flexShrink: 0,
  },
});
