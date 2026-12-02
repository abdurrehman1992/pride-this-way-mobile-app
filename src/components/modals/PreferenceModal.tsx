import ActionTouchable from "../common/ActionTouchable";
import React, { useRef, useEffect, useCallback, useState } from "react";
import {
    Modal,
    View,
    Text,
    StyleSheet,
    Animated,
    Easing,
    PanResponder,
    ScrollView,
    Platform,
    Pressable,
    ActivityIndicator,
} from "react-native";

import {
    AddPreferenceIcon,
    PreferenceIcon,
} from "../../constants/icons";

import { CustomAlert } from "../../utils/CustomAlert";
import { COLORS } from "../../constants/colors";
import { FONT_FAMILY, FONT_SIZE } from "../../constants/fonts";

type ModalMode = "forYou" | "myTour";

interface Props {
    visible: boolean;
    selectedPrefs: string[];
    togglePreference: (item: string) => void;
    clearAll: () => void;
    onClose: (selected: string[]) => void;
    onDismiss?: () => void;
    preferences?: string[];
    mode?: ModalMode;
    onPrimary?: (selected: string[]) => void;
    onSecondary?: (selected: string[]) => void;
    primaryLabel?: string;
    secondaryLabel?: string;
    showTwoButtons?: boolean;
    loading?: boolean;
    deferSelection?: boolean;
}

const PreferenceItem = React.memo(({ item, selected, isLast, disabled, onToggle }: {
    item: string;
    selected: boolean;
    isLast: boolean;
    disabled: boolean;
    onToggle: (item: string) => void;
}) => (
    <Pressable
        disabled={disabled}
        onPress={() => onToggle(item)}
        style={[
            styles.prefItem,
            isLast && styles.noBorder,
        ]}
    >
        <View style={styles.prefRow}>
            {selected ? <AddPreferenceIcon /> : <PreferenceIcon />}
            <Text style={styles.prefText}>{item}</Text>
        </View>
    </Pressable>
));

const PreferenceModal: React.FC<Props> = ({
    visible,
    selectedPrefs,
    togglePreference,
    clearAll,
    onClose,
    onDismiss,
    preferences = ["Food", "Adventure", "History", "Shopping"],
    mode = "myTour",
    onPrimary,
    onSecondary,
    primaryLabel,
    secondaryLabel,
    showTwoButtons = true,
    loading = false,
    deferSelection = false,
}) => {

    const panY = useRef(new Animated.Value(1000)).current;
    const [draftPrefs, setDraftPrefs] = useState(selectedPrefs);
    const wasVisibleRef = useRef(false);
    const activePrefs = deferSelection ? draftPrefs : selectedPrefs;
    const closeRef = useRef(() => onClose(activePrefs));
    closeRef.current = () => onClose(activePrefs);

    useEffect(() => {
        if (visible && !wasVisibleRef.current) setDraftPrefs(selectedPrefs);
        wasVisibleRef.current = visible;
    }, [selectedPrefs, visible]);

    const handleToggle = useCallback((item: string) => {
        if (deferSelection) {
            setDraftPrefs((current) =>
                current.includes(item) ? current.filter((name) => name !== item) : [...current, item]
            );
        } else {
            togglePreference(item);
        }
    }, [deferSelection, togglePreference]);

    const handleClearAll = () => {
        if (deferSelection) setDraftPrefs([]);
        else clearAll();
    };

    useEffect(() => {
        if (visible) {
            panY.setValue(1000);
            Animated.timing(panY, {
                toValue: 0,
                duration: 280,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
            }).start();
        }
    }, [panY, visible]);

    const panResponder = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponder: (_, g) => g.dy > 5,
            onPanResponderMove: (_, g) => {
                if (g.dy > 0) panY.setValue(g.dy);
            },
            onPanResponderRelease: (_, g) => {
                if (g.dy > 150) closeRef.current();
                else {
                    Animated.spring(panY, {
                        toValue: 0,
                        useNativeDriver: true,
                    }).start();
                }
            },
        })
    ).current;

    const primaryText =
        primaryLabel || (mode === "forYou" ? "Apply" : "Next");

    const secondaryText =
        secondaryLabel || (mode === "forYou" ? "Cancel" : "Back");
    const hasSelection = activePrefs.length > 0;

    return (
        <Modal visible={visible} transparent animationType="fade" onDismiss={onDismiss}>

            <View style={styles.overlay}>

                <Pressable style={StyleSheet.absoluteFill} onPress={() => onClose(activePrefs)} />
                <Animated.View
                    style={[
                        styles.bottomSheet,
                        { transform: [{ translateY: panY }] },
                    ]}
                >

                    {/* DRAG HANDLE */}
                    <View {...panResponder.panHandlers} style={styles.dragHandle}>
                        <View style={styles.handleBar} />
                    </View>

                    {/* HEADER */}
                    <View style={styles.header}>
                        <Text style={styles.title}>
                            Select Preferences
                        </Text>

                        <ActionTouchable onPress={handleClearAll} disabled={loading}>
                            <Text style={styles.clearText}>
                                Clear All
                            </Text>
                        </ActionTouchable>
                    </View>

                    {/* LIST */}
                    <ScrollView style={styles.scrollArea}>
                        {preferences.map((item, i) => (
                            <PreferenceItem
                                key={item}
                                item={item}
                                selected={activePrefs.includes(item)}
                                isLast={i === preferences.length - 1}
                                disabled={loading}
                                onToggle={handleToggle}
                            />
                        ))}
                    </ScrollView>

                    {/* BUTTONS */}
                    {showTwoButtons && (
                        <View style={styles.rowButtons}>

                            <ActionTouchable
                                style={styles.secondaryBtnSmall}
                                onPress={() => onSecondary?.(activePrefs)}
                            >
                                <Text style={styles.secondaryText}>
                                    {secondaryText}
                                </Text>
                            </ActionTouchable>

                            <ActionTouchable
                                style={[styles.primaryBtnSmall, !hasSelection && styles.primaryBtnSmallDisabled]}
                                disabled={!hasSelection || loading}
                                showLoader={false}
                                onPress={() => {
                                    if (!activePrefs.length) {
                                        const alertMessage =
                                            mode === 'forYou'
                                                ? 'Please select at least one preference to see recommendations.'
                                                : 'Please choose at least one preference before continuing.';

                                        CustomAlert.alert('Select a preference', alertMessage, [{ text: 'OK', style: 'cancel' }]);
                                        return;
                                    }

                                    return onPrimary?.(activePrefs);
                                }}
                            >
                                {loading ? (
                                    <ActivityIndicator color={COLORS.WHITE} />
                                ) : (
                                    <Text style={[styles.primaryText, !hasSelection && styles.primaryTextDisabled]}>
                                        {primaryText}
                                    </Text>
                                )}
                            </ActionTouchable>

                        </View>
                    )}

                </Animated.View>

            </View>
        </Modal>
    );
};

export default PreferenceModal;
const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        backgroundColor: "rgba(0,0,0,0.5)",
        justifyContent: "flex-end",
    },

    bottomSheet: {
        backgroundColor: "#fff",
        paddingHorizontal: 24,
        borderTopLeftRadius: 20,
        borderTopRightRadius: 20,
        paddingBottom: Platform.OS === "ios" ? 40 : 20,
    },

    dragHandle: {
        alignItems: "center",
        paddingTop: 12,
    },

    handleBar: {
        width: 52,
        height: 6,
        borderRadius: 999,
        backgroundColor: "#D0D0D0",
    },

    header: {
        flexDirection: "row",
        justifyContent: "space-between",
        marginTop: 20,
        marginBottom: 10,
    },

    title: {
        fontSize: FONT_SIZE.LARGE_TEXT,
        fontFamily: FONT_FAMILY.Poppins_SemiBold,
    },

    clearText: {
        color: COLORS.CLEAR_ALL,
        fontSize:FONT_SIZE.TEXT,
        fontFamily:FONT_FAMILY.InterTight_Medium,
        textDecorationLine: "underline",
    },

    prefItem: {
        borderBottomWidth: 1,
        borderColor: "#eee",
    },

    noBorder: {
        borderBottomWidth: 0,
    },

    prefRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 15,
    },

    prefText: {
        fontSize: FONT_SIZE.TEXT,
        fontFamily: FONT_FAMILY.InterTight_Medium,
    },

    rowButtons: {
        flexDirection: "row",
        gap: 12,
        marginTop: 16

    },
    scrollArea: {
        maxHeight: 300,
    },

    secondaryBtnSmall: {
        flex: 1,
        height: 50,
        borderWidth: 1,
        borderColor: COLORS.BORDER,
        borderRadius: 40,
        alignItems: "center",
        justifyContent: "center",
    },

    primaryBtnSmall: {
        flex: 1,
        height: 50,
        backgroundColor: COLORS.BUTTON_COLOR,
        borderRadius: 40,
        alignItems: "center",
        justifyContent: "center",
    },
    primaryBtnSmallDisabled: {
        backgroundColor: '#D9D9D9',
    },

    secondaryText: {
        color: COLORS.TEXT_PRIMARY,
        fontFamily: FONT_FAMILY.InterTight_SemiBold,
        fontSize: FONT_SIZE.TEXT
    },

    primaryText: {
        color: COLORS.WHITE,
        fontFamily: FONT_FAMILY.InterTight_SemiBold,
        fontSize: FONT_SIZE.TEXT,
    },
    primaryTextDisabled: {
        color: '#A8A8A8',
    },
});
