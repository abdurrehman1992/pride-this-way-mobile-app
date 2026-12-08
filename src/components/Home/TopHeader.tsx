import React from "react";
import {
  View,
  Text,
  StyleSheet,
  ImageBackground,
  TouchableOpacity
} from "react-native";

import { DetailsBackIcon, MenuIcon, Notification } from "../../constants/icons";
import { COLORS } from "../../constants/colors";
import { FONT_FAMILY, FONT_SIZE } from "../../constants/fonts";
import { BgFrame } from "../../constants/images";

import {
  CommonActions,
  DrawerActions,
  useNavigation,
} from "@react-navigation/native";

interface Props {
  title: string;
  onBack?: () => void;
}

const TopHeader: React.FC<Props> = ({ title, onBack }) => {
  const navigation = useNavigation();

  const openDrawer = () => {
    navigation.dispatch(DrawerActions.openDrawer());
  };

  return (
    <>
      <ImageBackground
        source={BgFrame}
        style={styles.container}
        fadeDuration={0}
      >
        <View style={styles.headerRow}>
          <TouchableOpacity
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={onBack ? "Back" : "Open menu"}
            onPress={onBack || openDrawer}
          >
            {onBack ? <DetailsBackIcon width={33.75} height={33.75} /> : <MenuIcon width={33.75} height={33.75} />}
          </TouchableOpacity>

          <Text style={styles.title}>{title}</Text>

          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Notifications"
            style={styles.notificationBtn}
            onPress={() => navigation.dispatch(CommonActions.navigate("Notifications"))}
          >
            <Notification width={19.5} height={20.58} />
          </TouchableOpacity>
        </View>
      </ImageBackground>
    </>
  );
};

export default React.memo(TopHeader);

const styles = StyleSheet.create({
  container: {
    width: "100%",
    // height: 136,
    height: 115,

    // borderBottomLeftRadius: 20,
    // borderBottomRightRadius: 20,
    overflow: "hidden",
    justifyContent: "flex-end",
  },

  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 32,
    marginBottom: 20,
  },

  title: {
    color: COLORS.WHITE,
    fontSize: FONT_SIZE.LARGE_TEXT,
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
  },

  notificationBtn: {
    width: 43,
    height: 43,
    borderRadius: 43,
    backgroundColor: COLORS.WHITE,
    justifyContent: "center",
    alignItems: "center",
  },
});