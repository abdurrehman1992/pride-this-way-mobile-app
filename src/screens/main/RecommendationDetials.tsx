import ActionTouchable from "../../components/common/ActionTouchable";
import React, { useEffect, useState } from "react";
import {
    View,
    Text,
    ImageBackground,
    StyleSheet,
    ScrollView,
    Image,
    ActivityIndicator,
    Share,
    Platform,
    Linking,
} from "react-native";

import { BlurView } from "@react-native-community/blur";
import { useRoute, useNavigation } from "@react-navigation/native";
import { SafeAreaView } from "react-native-safe-area-context";

import { COLORS } from "../../constants/colors";
import { FONT_FAMILY, FONT_SIZE } from "../../constants/fonts";
import { DetailBackground } from "../../constants/images";

import CustomButton from "../../components/common/CustomButton";

import {
    DetailsBackIcon,
    DetailsBackDarkIcon,
    DetailsFavoriteIcon,
    DetailsFavoriteDarkIcon,
    DetailsShareIcon,
    DetailsShareDarkIcon,
    DetailsFavoriteWhite,
    ForkIcon,
    StarIcon,
    TimeIcon,
    MiniMapIcon,
    RoofTopIcon,
} from "../../constants/icons";

import { useFavorites } from "../../context/FavoritesContext";
import { showInfo, showSuccess } from "../../components/common/AppToast";
import { sanitizeImageUrl } from '../../services/aiService';
import { distanceLabelBetween, getPlaceOpenStatus } from '../../services/aiService';
import { getCurrentPosition } from '../../utils/location';

const FALLBACK_IMAGE =
    "https://fastly.picsum.photos/id/1/800/600.jpg?hmac=jH5bDkLr6Tgy3oAg5khKCHeunZMHq0ehBZr6vGifPLY";

const resolveImageSource = (image: any) => {
    if (!image) {
        return DetailBackground;
    }

    if (typeof image === "string") {
        return { uri: image, cache: 'force-cache' };
    }

    return image;
};

const RecommendationDetials = () => {

    const route = useRoute<any>();
    const navigation = useNavigation();

    const item = route?.params?.item;
    const headerImageCandidate = item?.imageUrl || item?.image;
    const [headerImageLoaded, setHeaderImageLoaded] = useState(false);
    const [currentCoordinates, setCurrentCoordinates] = useState<{ latitude: number; longitude: number }>();
    const [now, setNow] = useState(() => new Date());

    useEffect(() => {
        setHeaderImageLoaded(false);
    }, [headerImageCandidate]);

    useEffect(() => {
        let mounted = true;
        getCurrentPosition({ enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 })
            .then((position) => {
                if (mounted && position?.coords) {
                    setCurrentCoordinates({
                        latitude: Number(position.coords.latitude),
                        longitude: Number(position.coords.longitude),
                    });
                }
            })
            .catch(() => {});
        return () => { mounted = false; };
    }, []);

    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), 60 * 1000);
        return () => clearInterval(timer);
    }, []);

    const { addToFavorites, removeFromFavorites, isFavorite } = useFavorites();

    if (!item) {
        return (
            <View style={styles.loading}>
                <ActivityIndicator size="large" color={COLORS.PRIMARY} />
            </View>
        );
    }

        const {
        id,
        title = "No Title",
        description = "No Description",
        rating,
        ratingCount,
        ratingSource,
        image,
        imageUrl,
        category = "Restaurant",
        location,
        address,
        about,
        highlights = [],
        gallery = [],
        reviews = [],
        googleMaps,
    } = item;
    const availability = getPlaceOpenStatus(item, now);
    const actualDistance = currentCoordinates && item.coordinates
        ? `${item.aiSuggested ? "~" : ""}${distanceLabelBetween(currentCoordinates, item.coordinates)}`
        : item.distance || "Distance unavailable";

        const originalPlace = (item as any)?.originalPlace;

        // Prefer original place fields when available.
        const displayAddress = originalPlace?.formatted_address || address || item?.address || location || originalPlace?.vicinity || '';
        const displayLocation = displayAddress;

        // If `originalPlace.photos` already contains usable http(s) URLs, use them; otherwise skip.
        const galleryFromOriginal = Array.isArray(originalPlace?.photos)
            ? originalPlace.photos
                    .filter((p: any) => typeof p === 'string' && (p.startsWith('http://') || p.startsWith('https://')))
                    .map((p: any) => String(p))
            : [];

    const imageKeywordFromItem = (itemData: any) => {
        return itemData?.imageKeyword || itemData?.gallery?.[0] || itemData?.title || 'travel';
    };

    const rawImageSource = headerImageCandidate || (googleMaps || item.aiSuggested ? "" : FALLBACK_IMAGE);
    const imageSource = sanitizeImageUrl(rawImageSource) || rawImageSource;
    const useLightHeaderControls = Boolean(headerImageCandidate && headerImageLoaded);

        const safeGallery: string[] = galleryFromOriginal.length
            ? galleryFromOriginal
            : gallery.length
            ? gallery.filter((entry: unknown) => typeof entry === 'string' && (entry.startsWith('http') || entry.startsWith('data:')))
            : typeof imageSource === 'string' && imageSource
            ? [imageSource]
            : [];
    const favorite = id ? isFavorite(id) : false;

    // Prefetch main image and gallery on mount to improve Android loading
    useEffect(() => {
        try {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const { Image } = require('react-native');
            const tryPrefetch = async (url: string) => {
                try {
                    const ok = await Image.prefetch(url);
                    if (ok) return true;
                } catch (err) {}
                try {
                    const resp = await fetch(url);
                    const finalUrl = resp.url || url;
                    try {
                        const ok2 = await Image.prefetch(finalUrl);
                        if (ok2) return true;
                    } catch (e) {}
                } catch (e) {}
                return false;
            };

            if (imageSource && typeof imageSource === 'string') {
                tryPrefetch(imageSource).catch(() => {});
            }

            safeGallery.forEach((g) => {
                try {
                    const raw = g;
                    const sanitized = sanitizeImageUrl(raw) || raw;
                    tryPrefetch(sanitized).catch(() => {});
                } catch (e) {
                    // ignore
                }
            });
        } catch (e) {
            // ignore
        }
    }, [imageSource, safeGallery]);

    const handleFavorite = async () => {
        if (!id) return;

        if (favorite) {
            await removeFromFavorites(id);
            showInfo("Removed", "Removed from favorites");
        } else {
                await addToFavorites({ id, title, description, rating: rating || '', image, category, originalPlace: item.originalPlace });
            showSuccess("Added", "Added to favorites");
        }
    };

    const openGoogleLink = (url?: string) => {
        const safeUrl = sanitizeImageUrl(url?.startsWith('//') ? `https:${url}` : url);
        if (safeUrl) Linking.openURL(safeUrl).catch(() => {});
    };

    const handleShare = async () => {
        try {
            if (googleMaps) {
                if (googleMaps.uri) await Share.share({ message: googleMaps.uri });
                return;
            }
            await Share.share({
                message: `${title}\n\n${about || description}\n\n${rating ? `Rating: ${rating} ⭐` : ''}`,
                title,
            });
        } catch (e) {
            // console.log("Share error:", e);
        }
    };

    return (
        <ScrollView style={styles.mainContainer} showsVerticalScrollIndicator={false}>

            {/* ================= HEADER ================= */}
            <ImageBackground
                source={resolveImageSource(imageSource)}
                style={styles.background}
                imageStyle={styles.bgImage}
                onLoad={() => setHeaderImageLoaded(true)}
                onError={() => setHeaderImageLoaded(false)}
            >
                <SafeAreaView style={styles.safeArea}>

                    {/* TOP BAR */}
                    <View style={styles.topBar}>
                        <ActionTouchable style={{shadowColor: 'black', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 3.84 }} onPress={() => navigation.goBack()}>
                            {useLightHeaderControls ? (
                                <DetailsBackIcon height={43} width={43} />
                            ) : (
                                <DetailsBackDarkIcon height={43} width={43} />
                            )}
                        </ActionTouchable>

                        <View style={styles.rightIcons}>
                            {!googleMaps && <ActionTouchable onPress={handleFavorite}>
                                {favorite ? (
                                    <DetailsFavoriteIcon height={43} width={43} />
                                ) : useLightHeaderControls ? (
                                    <DetailsFavoriteWhite height={43} width={43} />
                                ) : (
                                    <DetailsFavoriteDarkIcon height={43} width={43} />
                                )}
                            </ActionTouchable>}

                            <ActionTouchable onPress={handleShare}>
                                {useLightHeaderControls ? (
                                    <DetailsShareIcon height={43} width={43} />
                                ) : (
                                    <DetailsShareDarkIcon height={43} width={43} />
                                )}
                            </ActionTouchable>
                        </View>
                    </View>

                    {/* ================= GLASS CARD (FIXED FOR ALL DEVICES) ================= */}
                    <View style={styles.topCardContainer}>

                        {/* BLUR ONLY FOR IOS (SAFE) */}
                        {Platform.OS === "ios" ? (
                            <BlurView
                                style={StyleSheet.absoluteFill}
                                blurType="light"
                                blurAmount={15}
                                reducedTransparencyFallbackColor="transparent"
                            />
                        ) : (
                            <View style={styles.androidFallback} />
                        )}

                        {/* DARK OVERLAY */}
                        <View style={styles.overlayTint} />

                        {/* CONTENT */}
                        <View style={styles.cardContent}>

                            <View style={styles.cardTop}>
                                <View style={styles.pill}>
                                    <ForkIcon width={9.92} height={12.05} />
                                    <Text style={styles.pillText}>{category}</Text>
                                </View>

                                <View style={styles.ratingContainer}>
                                    <StarIcon width={16.87} height={16.11} />
                                    <Text style={styles.ratingText}>{rating ? `${rating}${ratingCount ? ` (${ratingCount})` : ""}` : "Unrated"}</Text>
                                </View>
                            </View>

                            <View style={styles.textContainer}>
                                <Text style={styles.cardTitle}>{title}</Text>
                                <Text style={styles.cardDesc} numberOfLines={2}>
                                    {displayLocation || 'Local destination'}
                                </Text>
                            </View>

                        </View>

                    </View>

                </SafeAreaView>
            </ImageBackground>

            {/* ================= MINI INFO ================= */}
            <View style={styles.miniContainer}>
                <View style={[styles.miniBtn, availability.isOpen === false && styles.miniBtnClosed, availability.isOpen === null && styles.miniBtnUnavailable]}>
                    <TimeIcon
                        width={16}
                        height={16}
                        color={availability.isOpen === true ? COLORS.TEXT_GREEN : availability.isOpen === false ? COLORS.LOGOUT_TEXT : COLORS.TEXT_SECONDARY}
                    />
                    <Text style={[styles.miniText, availability.isOpen === false && styles.miniTextClosed, availability.isOpen === null && styles.miniTextUnavailable]}>
                        {availability.label}
                    </Text>
                </View>

                <View style={styles.miniBtnWhite}>
                    <MiniMapIcon width={16} height={16} />
                    <Text style={styles.miniTextDark}>{actualDistance}</Text>
                </View>
            </View>

            {googleMaps && (
                <View style={styles.section}>
                    <Text
                        accessibilityRole={googleMaps.uri ? "link" : undefined}
                        onPress={() => openGoogleLink(googleMaps.uri)}
                        style={styles.googleAttribution}
                    >Google Maps</Text>
                    {(googleMaps.providers || []).map((provider: any, index: number) => (
                        <Text key={index} onPress={() => openGoogleLink(provider.providerUri)}>
                            {provider.provider}
                        </Text>
                    ))}
                    {headerImageCandidate && (googleMaps.photoAuthors || []).map((author: any, index: number) => (
                        <Text key={index} onPress={() => openGoogleLink(author.uri)}>
                            Photo by {author.displayName}
                        </Text>
                    ))}
                    {headerImageCandidate && googleMaps.photoUri && (
                        <Text accessibilityRole="link" onPress={() => openGoogleLink(googleMaps.photoUri)}>
                            View photo on Google Maps
                        </Text>
                    )}
                </View>
            )}

            {/* ================= ABOUT ================= */}
            <View style={styles.section}>
                <Text style={styles.titleText}>{item.aiSuggested ? "About This Place · AI suggestion" : "About This Place"}</Text>
                <Text style={styles.descText}>
                    {about || description || "No description available."}
                </Text>
            </View>

            {highlights.length > 0 && <View style={styles.section}>
                <Text style={styles.titleText}>What You’ll Love</Text>

                <View style={styles.featuresRow}>
                    {highlights.slice(0, 2).map((highlight: string, index: number) => (
                        <View key={`${highlight}-${index}`} style={styles.featureCard}>
                            <RoofTopIcon width={24} height={24} />
                            <Text style={styles.featureText}>{highlight}</Text>
                        </View>
                    ))}
                </View>
            </View>}
            <View style={styles.section}>
                <Text style={styles.galleryTitle}>Gallery</Text>

                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {safeGallery.map((galleryItem: string, index: number) => {
                        const raw = galleryItem;
                        const sanitized = sanitizeImageUrl(String(raw)) || String(raw);
                        return (
                            <ImageBackground
                                key={`${String(raw)}-${index}`}
                                source={resolveImageSource(sanitized)}
                                style={styles.galleryImage}
                                imageStyle={styles.galleryImageRadius}
                            >
                                <Text style={{ color: COLORS.WHITE, fontFamily: FONT_FAMILY.InterTight_Medium, fontSize: FONT_SIZE.SMALL_TEXT }}>
                                    {index === 0 ? 'Main' : index === 1 ? 'View' : 'Spot'}
                                </Text>
                            </ImageBackground>
                        );
                    })}
                </ScrollView>
            </View>

            <View style={styles.section}>
                <Text style={styles.titleText}>Reviews</Text>

                {ratingSource && (
                    <Text accessibilityRole="link" onPress={() => openGoogleLink(ratingSource.uri)}>
                        Rating source · {ratingSource.title}
                    </Text>
                )}
                {googleMaps?.uri && (
                    <Text accessibilityRole="link" onPress={() => openGoogleLink(googleMaps.uri)}>
                        See reviews on Google Maps
                    </Text>
                )}
                {!googleMaps && reviews.length === 0 ? <Text style={styles.reviewComment}>No reviews available.</Text> : null}
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.reviewScroll}>
                    {reviews.map((review: any, index: number) => (
                        <View key={`${review.author}-${index}`} style={styles.reviewCard}>
                            <View style={styles.starRow}>
                                <StarIcon width={14} height={14} />
                                <Text style={styles.userName}>{review.rating} / 5</Text>
                            </View>

                            <Text style={styles.reviewComment}>
                                {review.comment}
                            </Text>

                            <View style={styles.userRow}>
                                <Image source={{ uri: review.avatar || imageSource || FALLBACK_IMAGE }} style={styles.avatar} />
                                <View>
                                    <Text style={styles.userName}>{review.author || 'Traveler'}</Text>
                                    <Text style={styles.userSub}>– {review.location || location || 'Local area'}</Text>
                                </View>
                            </View>
                        </View>
                    ))}
                </ScrollView>
            </View>
            {/* ================= BUTTON ================= */}
            <View style={styles.footerButton}>
                {/* <CustomButton title="Start Route" /> */}
            </View>

        </ScrollView>
    );
};

export default RecommendationDetials;
const styles = StyleSheet.create({
    googleAttribution: {
        color: COLORS.TEXT_PRIMARY,
        fontWeight: "600",
    },
    androidFallback: {
        ...StyleSheet.absoluteFill,
        backgroundColor: "rgba(0,0,0,0.35)", // safe blur replacement
    },
    overlayTint: {
        ...StyleSheet.absoluteFill,
        backgroundColor: "rgba(0,0,0,0.25)",
        zIndex: 1,
    },

    cardContent: {
        paddingVertical: 12,
        zIndex: 2,
    },

    topCardContainer: {
        position: "absolute",
        bottom: 15,
        left: 11,
        right: 11,
        borderRadius: 20,
        overflow: "hidden",
        backgroundColor: "rgba(255,255,255,0.08)",
    },
    mainContainer: {
        flex: 1,
        backgroundColor: COLORS.BACKGROUND,
    },

    loading: {
        flex: 1,
        justifyContent: "center",
        alignItems: "center",
    },

    background: {
        height: 440,
        width: "100%",
    },

    bgImage: {
        borderBottomLeftRadius: 20,
        borderBottomRightRadius: 20,
    },

    safeArea: {
        flex: 1,
        justifyContent: "space-between",
    },

    topBar: {
        flexDirection: "row",
        justifyContent: "space-between",
        paddingHorizontal: 24,
        marginTop: 10,
    },

    rightIcons: {
        flexDirection: "row",
        gap: 10,
    },

    cardTop: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        paddingHorizontal: 16,
    },

    pill: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: COLORS.PILL_COLOR,
        paddingHorizontal: 11,
        paddingVertical: 4,
        borderRadius: 76,
    },

    pillText: {
        marginLeft: 7,
        color: COLORS.TEXT_PRIMARY,
        fontSize: 10.72,
        fontFamily: FONT_FAMILY.InterTight_Regular,
    },

    ratingContainer: {
        flexDirection: "row",
        alignItems: "center",
    },

    ratingText: {
        marginLeft: 6,
        color: COLORS.WHITE,
        fontSize: FONT_SIZE.CARD_TEXT,
        fontFamily: FONT_FAMILY.InterTight_Medium,
    },

    textContainer: {
        marginTop: 10,
        paddingHorizontal: 16,
    },

    cardTitle: {
        color: COLORS.WHITE,
        fontSize: FONT_SIZE.TITLE,
        fontFamily: FONT_FAMILY.InterTight_SemiBold,
    },

    cardDesc: {
        marginTop: 4,
        color: COLORS.WHITE,
        fontSize: FONT_SIZE.TEXT,
        fontFamily: FONT_FAMILY.InterTight_Regular,
        lineHeight: 20,
    },

    miniContainer: {
        flexDirection: "row",
        paddingHorizontal: 24,
        marginTop: 20,
        gap: 10,
    },

    miniBtn: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: COLORS.MINI_BUTTON,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 20,
        gap: 6,
    },

    miniBtnClosed: {
        backgroundColor: '#FEE2E2',
    },

    miniBtnUnavailable: {
        backgroundColor: '#E5E7EB',
    },

    miniBtnWhite: {
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: COLORS.WHITE,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 20,
        gap: 6,
        // elevation: 1,
    },

    miniText: {
        color: COLORS.TEXT_GREEN,
        fontSize: FONT_SIZE.CARD_TEXT,
        fontFamily: FONT_FAMILY.InterTight_Medium,
    },

    miniTextClosed: {
        color: COLORS.LOGOUT_TEXT,
    },

    miniTextUnavailable: {
        color: COLORS.TEXT_SECONDARY,
    },

    miniTextDark: {
        color: COLORS.TEXT_PRIMARY,
        fontSize: FONT_SIZE.CARD_TEXT,
        fontFamily: FONT_FAMILY.InterTight_Regular,
    },

    section: {
        marginHorizontal: 24,
        marginTop: 32,
    },

    titleText: {
        fontSize: FONT_SIZE.LARGE_TEXT,
        color: COLORS.TEXT_PRIMARY,
        fontFamily: FONT_FAMILY.Poppins_SemiBold,
    },
    galleryTitle: {
        marginBottom: 16,
        fontSize: FONT_SIZE.LARGE_TEXT,
        color: COLORS.TEXT_PRIMARY,
        fontFamily: FONT_FAMILY.Poppins_SemiBold,
    },

    descText: {
        marginTop: 12,
        fontSize: FONT_SIZE.SMALL_TEXT,
        color: COLORS.TEXT_SECONDARY,
        fontFamily: FONT_FAMILY.InterTight_Regular,
        lineHeight: 18,
    },

    featuresRow: {
        flexDirection: "row",
        gap: 12,
        marginTop: 18,
    },

    featureCard: {
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        padding: 12,
        borderRadius: 12,
        backgroundColor: COLORS.WHITE,
    },

    featureText: {
        flex: 1,
        fontSize: 12,
        color: COLORS.TEXT_PRIMARY,
        fontFamily: FONT_FAMILY.InterTight_Medium,
    },

    galleryScroll: {
        marginTop: 12,
    },

    galleryImage: {
        width: 155,
        height: 183,
        borderRadius: 16,
        marginRight: 12,
        overflow: 'hidden',
        justifyContent: 'flex-end',
        alignItems: 'center',
        paddingBottom: 17
    },
    galleryImageRadius: {
        borderRadius: 16,
    },

    locationContainer: {
        marginHorizontal: 24,
        marginTop: 32,
    },

    locationBox: {
        height: 240,
        marginTop: 18,
        padding: 10,
        borderRadius: 20,
        backgroundColor: COLORS.WHITE,
        // elevation: 2,
    },

    map: {
        flex: 1,
        borderRadius: 18,
        backgroundColor: "#EEE",
    },

    locationFooter: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        marginTop: 10,
    },

    distanceText: {
        fontSize: 11,
        color: COLORS.TEXT_SECONDARY,
        paddingLeft:2
    },

    getDirection: {
        height: 32,
        paddingHorizontal: 12,
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 20,
        backgroundColor: COLORS.GET_DIRECTION_BUTTON,
        gap: 6,
    },

    getDirectionText: {
        color: COLORS.WHITE,
        fontSize: 10,
        fontFamily: FONT_FAMILY.InterTight_Medium,
    },

    reviewScroll: {
        marginTop: 12,
    },

    reviewCard: {
        width: 280,
        padding: 16,
        borderRadius: 16,
        backgroundColor: COLORS.WHITE,
        marginRight: 12,
    },

    starRow: {
        flexDirection: "row",
        gap: 4,
        marginBottom: 8,
    },

    reviewComment: {
        fontSize: 13,
        color: COLORS.TEXT_PRIMARY,
        fontFamily: FONT_FAMILY.InterTight_Regular,
    },

    userRow: {
        flexDirection: "row",
        alignItems: "center",
        marginTop: 16,
        gap: 10,
    },

    avatar: {
        width: 32,
        height: 32,
        borderRadius: 16,
    },

    userName: {
        fontSize: 12,
        fontFamily: FONT_FAMILY.InterTight_SemiBold,
    },

    userSub: {
        fontSize: 10,
        color: COLORS.TEXT_SECONDARY,
    },

    footerButton: {
        marginHorizontal: 24,
        marginVertical: 30,
    },

});
