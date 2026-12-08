import ActionTouchable from "../common/ActionTouchable";
import React, { useEffect, useRef, useState } from "react";
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Image,
  ActivityIndicator,
} from "react-native";
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
} from "react-native-vision-camera";
import { SafeAreaView } from "react-native-safe-area-context";
import { COLORS } from "../../constants/colors";
import { FONT_FAMILY, FONT_SIZE } from "../../constants/fonts";
import { CrossIcon } from "../../constants/icons";
import { DoneModalIcon } from "../../constants/images";
import { CustomAlert } from "../../utils/CustomAlert";
import {
  prefetchCapturedVerificationImage,
  prefetchPlaceVerificationReference,
} from "../../services/aiService";
import { subscribeToAmbientLight } from "../../utils/ambientLight";

const TORCH_ON_BELOW_LUX = 15;
const TORCH_OFF_ABOVE_LUX = 60;
const DARK_CONFIRMATION_MS = 1200;
const BRIGHT_CONFIRMATION_MS = 800;
const CAPTURED_PREVIEW_HEIGHT = 250;

type VerificationResult = boolean | { verified: boolean; reason?: string; retryable?: boolean };
type LocationConfirmation = {
  reason: string;
  continueWithLocation: () => Promise<VerificationResult>;
};

type Props = {
  visible: boolean;
  title?: string;
  successPoints?: number;
  referenceImageUrl?: string;
  onClose: () => void;
  onScanSuccess: (imageUri: string) =>
    | VerificationResult
    | Promise<VerificationResult | ({ verified: false } & LocationConfirmation)>;
};

type StepType = "scan" | "confirm" | "success";

const ScanVerifyModal: React.FC<Props> = ({
  visible,
  title,
  successPoints = 10,
  referenceImageUrl,
  onClose,
  onScanSuccess,
}) => {
  const [step, setStep] = useState<StepType>("scan");
  const [capturedImage, setCapturedImage] = useState<{ uri: string } | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [canRetryVerification, setCanRetryVerification] = useState(false);
  const eligiblePhotosRef = useRef(new Set<string>());
  const [locationConfirmationReason, setLocationConfirmationReason] = useState<string | null>(null);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [cameraPreviewReady, setCameraPreviewReady] = useState(false);
  const device = useCameraDevice("back", {
    physicalDevices: ["ultra-wide-angle-camera", "wide-angle-camera", "telephoto-camera"],
  });
  const { hasPermission, requestPermission } = useCameraPermission();
  const cameraRef = useRef<any>(null);
  const confirmInFlightRef = useRef(false);

  /* eslint-disable no-bitwise */
  const encodeArrayBufferToBase64 = (buffer: ArrayBuffer) => {
    const bytes = new Uint8Array(buffer);
    const enc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let binary = "";
    const chunkSize = 0x8000;

    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }

    let base64 = "";
    let i = 0;

    while (i < binary.length) {
      const [chr1, chr2, chr3] = [
        binary.charCodeAt(i++),
        binary.charCodeAt(i++),
        binary.charCodeAt(i++),
      ];

      const triple = (chr1 << 16) | (chr2 << 8) | chr3;
      base64 += enc[(triple >> 18) & 0x3f];
      base64 += enc[(triple >> 12) & 0x3f];
      base64 += isNaN(chr2) ? "=" : enc[(triple >> 6) & 0x3f];
      base64 += isNaN(chr3) ? "=" : enc[triple & 0x3f];
    }

    return base64;
  };
  /* eslint-enable no-bitwise */

  const imageToDataUri = async (image: any) => {
    if (typeof image.toEncodedImageDataAsync !== "function") {
      throw new Error("Snapshot image cannot be encoded to JPEG");
    }

    const encoded = await image.toEncodedImageDataAsync("jpg", 80);
    const base64 = encodeArrayBufferToBase64(encoded.buffer);
    if (typeof image.dispose === "function") {
      image.dispose();
    }
    return `data:image/jpeg;base64,${base64}`;
  };
  useEffect(() => {
    if (visible) {
      (async () => {
        try {
          setPermissionError(null);
          await requestPermission();
        } catch (err: any) {
          console.warn('Camera permission request failed', err);
          setPermissionError(
            'Camera access is required to verify your visit. Please enable it in Settings.'
          );
        }
      })();
    }
  }, [requestPermission, visible]);

  useEffect(() => {
    console.log('ScanVerifyModal state', { visible, hasPermission, deviceAvailable: !!device, step, permissionError });
  }, [visible, hasPermission, device, step, permissionError]);

  useEffect(() => {
    if (device && hasPermission && visible && step === "scan") {
      const timer = setTimeout(() => {
        // console.log("Camera is ready");
      }, 500);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [device, hasPermission, step, visible]);
  useEffect(() => {
    if (!visible) {
      setTorchEnabled(false);
      setCameraPreviewReady(false);
      setCapturedImage(null);
      setCanRetryVerification(false);
      eligiblePhotosRef.current.clear();
      setLocationConfirmationReason(null);
      setStep("scan");
    }
  }, [visible]);

  useEffect(() => {
    if (visible) {
      prefetchPlaceVerificationReference(referenceImageUrl);
    }
  }, [referenceImageUrl, visible]);

  useEffect(() => {
    if (visible && capturedImage?.uri) {
      prefetchCapturedVerificationImage(capturedImage.uri);
    }
  }, [capturedImage?.uri, visible]);

  useEffect(() => {
    if (step !== "scan") {
      setTorchEnabled(false);
      setCameraPreviewReady(false);
    }
  }, [step]);

  useEffect(() => {
    if (!visible || step !== "scan" || !hasPermission || !device?.hasTorch) {
      setTorchEnabled(false);
      return;
    }

    let darkTimer: ReturnType<typeof setTimeout> | null = null;
    let brightTimer: ReturnType<typeof setTimeout> | null = null;
    const clearDarkTimer = () => {
      if (darkTimer) clearTimeout(darkTimer);
      darkTimer = null;
    };
    const clearBrightTimer = () => {
      if (brightTimer) clearTimeout(brightTimer);
      brightTimer = null;
    };

    const subscription = subscribeToAmbientLight((lux) => {
      if (lux <= TORCH_ON_BELOW_LUX) {
        clearBrightTimer();
        if (!darkTimer) {
          darkTimer = setTimeout(() => {
            darkTimer = null;
            setTorchEnabled((enabled) => {
              if (!enabled) console.log('[ScanVerifyModal] Torch on in low light:', { lux });
              return true;
            });
          }, DARK_CONFIRMATION_MS);
        }
      } else if (lux >= TORCH_OFF_ABOVE_LUX) {
        clearDarkTimer();
        if (!brightTimer) {
          brightTimer = setTimeout(() => {
            brightTimer = null;
            setTorchEnabled((enabled) => {
              if (enabled) console.log('[ScanVerifyModal] Torch off in bright light:', { lux });
              return false;
            });
          }, BRIGHT_CONFIRMATION_MS);
        }
      } else {
        clearDarkTimer();
        clearBrightTimer();
      }
    });

    return () => {
      clearDarkTimer();
      clearBrightTimer();
      subscription.remove();
    };
  }, [device?.hasTorch, hasPermission, step, visible]);

  const handleScanPress = async () => {
    if (!cameraRef.current || !cameraPreviewReady) {
      console.error("Camera ref is not available");
      return;
    }

    try {
      setIsCapturing(true);
      // console.log("Attempting to take photo...");

      const ref: any = cameraRef.current;
      if (!ref) {
        console.error("Camera ref is not available");
        return;
      }

      let photo: any = null;
      if (typeof ref.takePhoto === "function") {
        photo = await ref.takePhoto({
          flash: "off",
        });
      } else if (typeof ref.takeSnapshot === "function") {
        photo = await ref.takeSnapshot();
      } else {
        console.error("No capture method available on camera ref", Object.keys(ref));
        return;
      }

      // console.log("Capture response:", photo);
      const rawPath = photo?.filePath || photo?.path || photo?.uri;
      if (rawPath) {
        const uri = rawPath.startsWith("file://") || rawPath.startsWith("content://")
          ? rawPath
          : `file://${rawPath}`;

        console.log("[ScanVerifyModal] Resolved capture URI:", {
          scheme: uri.split(':')[0],
          pathPreview: uri.slice(0, 120),
        });
        setTorchEnabled(false);
        setCapturedImage({ uri });
        setCanRetryVerification(false);
        setStep("confirm");
        return;
      }

      if (photo && typeof photo.toEncodedImageDataAsync === "function") {
        try {
          const uri = await imageToDataUri(photo);
          // console.log("Resolved snapshot URI:", uri);
          setTorchEnabled(false);
          setCapturedImage({ uri });
          setCanRetryVerification(false);
          setStep("confirm");
          return;
        } catch (encodeError) {
          console.error("Failed to encode snapshot image:", encodeError);
        }
      }

      if (typeof photo === "string") {
        const uri = photo.startsWith("file://") || photo.startsWith("content://") ? photo : `file://${photo}`;
        setTorchEnabled(false);
        setCapturedImage({ uri });
        setCanRetryVerification(false);
        setStep("confirm");
        return;
      }

      console.error("Capture did not return filePath/path/uri", photo);
    } catch (error) {
      console.error("Failed to take photo:", error);
    } finally {
      setIsCapturing(false);
    }
  };
  const handleConfirmYes = async () => {
    if (!capturedImage?.uri || confirmInFlightRef.current) {
      return;
    }

    confirmInFlightRef.current = true;
    const verificationStartedAt = Date.now();
    try {
      setIsCapturing(true);
      const result = await onScanSuccess(capturedImage.uri);
      let verification: VerificationResult = result;
      let fallbackReason: string | null = null;
      if (typeof result === 'object' && 'continueWithLocation' in result) {
        eligiblePhotosRef.current.add(capturedImage.uri);
        if (eligiblePhotosRef.current.size < 2) {
          CustomAlert.alert(
            'Please Retake the Photo',
            result.reason,
            [{ text: 'Retake Photo', onPress: handleConfirmNo }],
          );
          return;
        }
        fallbackReason = result.reason;
        verification = await result.continueWithLocation();
      }

      const isVerified = typeof verification === 'boolean' ? verification : verification.verified;
      if (!isVerified) {
        const retryable = typeof verification === 'object' && verification.retryable;
        if (!retryable && !fallbackReason) eligiblePhotosRef.current.clear();
        setCanRetryVerification(Boolean(retryable));
        CustomAlert.alert(
          retryable ? 'Verification Temporarily Unavailable' : 'Verification Failed',
          typeof verification === 'object' && verification.reason
            ? `${verification.reason}${retryable ? ' Tap Retry Verification to use this photo again.' : ''}`
            : 'This image does not match the location. Please retake the photo from the correct place.',
          retryable
            ? [
              { text: 'Keep Photo', style: 'cancel' },
              { text: 'Retake Photo', onPress: () => {
                setCapturedImage(null);
                setCanRetryVerification(false);
                setStep('scan');
              }},
            ]
            : [{ text: 'Retake Photo', style: 'cancel', onPress: () => {
              setCapturedImage(null);
              setCanRetryVerification(false);
              setStep('scan');
            }}]
        );
        return;
      }
      setCanRetryVerification(false);
      setLocationConfirmationReason(fallbackReason);
      setStep("success");
    } catch (error) {
      // Technical failures (AI service, network, saving progress) are logged,
      // never shown to the user as-is.
      console.error('Photo verification failed:', error);
      CustomAlert.alert(
        'Something Went Wrong',
        'We could not verify your photo right now. Please try again.',
        [{ text: 'Try Again', style: 'cancel', onPress: () => {
          setCapturedImage(null);
          setCanRetryVerification(false);
          setStep('scan');
        }}]
      );
    } finally {
      console.log('[ScanVerifyModal] Verification flow timing:', {
        elapsedMs: Date.now() - verificationStartedAt,
      });
      setIsCapturing(false);
      confirmInFlightRef.current = false;
    }
  };
  const handleConfirmNo = () => {
    setCapturedImage(null);
    setCanRetryVerification(false);
    setStep("scan");
  };

  const handleBackToTour = () => {
    setTorchEnabled(false);
    setStep("scan");
    onClose();
  };

  const handleClose = () => {
    if (confirmInFlightRef.current) return;
    setTorchEnabled(false);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      presentationStyle="overFullScreen"
      statusBarTranslucent={true}
      onRequestClose={handleClose}
    >
      <View style={step === "scan" ? styles.scanScreen : styles.overlay}>
        {step === "scan" && (
          <SafeAreaView style={styles.scanScreen}>
            <View style={styles.scanHeader}>
              <Text style={[styles.title, styles.scanTitle]}>Scan to Verify Your Visit</Text>
              <Text style={styles.scanHint}>
                Keep {title || "the landmark"} in frame.
              </Text>
            </View>
            <View style={styles.scanContainer}>
              {device && hasPermission ? (
                <Camera
                  ref={cameraRef}
                  style={StyleSheet.absoluteFill}
                  device={device}
                  isActive={visible && step === "scan"}
                  // Some Android devices incorrectly advertise low-light
                  // boost. It throws during native camera configuration,
                  // so night capture intentionally uses the flash only.
                  // Do not send a torch command until the preview itself
                  // is active; CameraX cancels commands before that point.
                  torch={cameraPreviewReady ? (torchEnabled ? "on" : "off") : undefined}
                  onPreviewStarted={() => setCameraPreviewReady(true)}
                  onPreviewStopped={() => setCameraPreviewReady(false)}
                  enableZoomGesture
                  zoom={device.minZoom}
                  resizeMode="contain"
                  photo={true}
                  photoQualityBalance="speed"
                />
              ) : (
                <View style={styles.cameraFallback}>
                  <Text style={{ color: COLORS.WHITE, fontSize: FONT_SIZE.CARD_TEXT, textAlign: 'center' }}>
                    {permissionError || 'Camera not available on this device.'}
                  </Text>
                </View>
              )}
            </View>
            <View style={[styles.buttonRow, styles.scanControls]}>
              <ActionTouchable style={styles.cancelBtn} onPress={handleClose}>
                <Text style={styles.scanText}>Cancel</Text>
              </ActionTouchable>
              <ActionTouchable style={styles.scanBtn} onPress={handleScanPress}>
                <Text style={styles.scanText}>Scan</Text>
              </ActionTouchable>
            </View>
          </SafeAreaView>
        )}
        {step === "confirm" && (
          <View style={styles.card}>
            {capturedImage && (
              <View style={styles.capturedImageContainer}>
                <Image
                  source={
                    capturedImage?.uri ? { uri: capturedImage.uri } : capturedImage
                  }
                  style={styles.capturedImage}
                  resizeMode="contain"
                  // onError={(error) => console.log("Image error:", error)}
                  // onLoad={() => console.log("Image loaded successfully")}
                />
              </View>
            )}
            <ActionTouchable
              style={styles.closeBtn}
              disabled={isCapturing}
              onPress={handleConfirmNo}
            >
              <CrossIcon width={12.43} height={12.43} />
            </ActionTouchable>
            <Text style={styles.title}>Confirm Scan</Text>
            <Text style={styles.description}>
              Is this the correct scan? Review the image above and confirm to proceed.
            </Text>
            <View style={styles.buttonRow}>
              <ActionTouchable
                style={styles.cancelBtn}
                onPress={handleConfirmNo}
                disabled={isCapturing}
              >
                <Text style={styles.cancelText}>Retake</Text>
              </ActionTouchable>
              <ActionTouchable
                style={[styles.scanBtn, isCapturing && styles.disabledBtn]}
                onPress={handleConfirmYes}
                disabled={isCapturing}
              >
                {isCapturing ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.scanText}>
                    {canRetryVerification ? 'Retry Verification' : 'Confirm'}
                  </Text>
                )}
              </ActionTouchable>
            </View>
          </View>
        )}
        {step === "success" && (
          <View style={styles.card}>
            <View style={styles.imageWrapper}>
              <Image
                source={DoneModalIcon}
                style={styles.image}
                resizeMode="contain"
              />
            </View>
            <ActionTouchable style={styles.closeBtn} onPress={handleBackToTour}>
              <CrossIcon width={12.43} height={12.43} />
            </ActionTouchable>
            <Text style={styles.title}>Visit Confirmed!</Text>
            <Text style={styles.description}>
              {locationConfirmationReason
                ? `${locationConfirmationReason} We confirmed your visit because you were within 100 meters.`
                : 'Your visit was confirmed.'}
              {successPoints > 0 ? ` You earned +${successPoints} points.` : ''}
              {locationConfirmationReason ? ' You can continue to your next stop.' : ''}
            </Text>
            <ActionTouchable style={styles.fullWidthBtn} onPress={handleBackToTour}>
              <Text style={styles.scanText}>Back to Tour</Text>
            </ActionTouchable>
          </View>
        )}
      </View>
    </Modal>
  );
};

export default ScanVerifyModal;
const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
  },
  card: {
    width: "100%",
    backgroundColor: COLORS.WHITE,
    borderRadius: 32,
    paddingTop: 60,
    paddingBottom: 25,
    paddingHorizontal: 20,
    alignItems: "center",
    position: 'relative',
  },
  imageWrapper: {
    position: "absolute",
    top: -45,
    zIndex: 100,
  },
  image: { width: 90, height: 90 },
  capturedImage: {
    width: "100%",
    height: CAPTURED_PREVIEW_HEIGHT,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: COLORS.SCAN_BORDER,
  },
  capturedImageContainer: {
    width: "100%",
    marginTop: 20,
    marginBottom: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  closeBtn: { position: "absolute", top: 25, right: 25 },
  title: {
    fontSize: 22,
    color: "#101828",
    fontFamily: FONT_FAMILY.Poppins_SemiBold,
    textAlign: "center",
  },
  description: {
    marginTop: 12,
    textAlign: "center",
    lineHeight: 24,
    color: "#667085",
    fontSize: 15,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    width: 300,
  },
  scanScreen: {
    flex: 1,
    backgroundColor: "#000",
  },
  scanHeader: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: "center",
  },
  scanTitle: {
    color: COLORS.WHITE,
  },
  scanHint: {
    color: COLORS.WHITE,
    fontFamily: FONT_FAMILY.InterTight_Regular,
    marginTop: 4,
    textAlign: "center",
  },
  scanContainer: {
    flex: 1,
    width: "100%",
  },
  scanControls: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginTop: 0,
  },
  cameraFallback: {
    flex: 1,
    backgroundColor: "#000",
    justifyContent: "center",
    alignItems: "center",
  },
  buttonRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    width: "100%",
    marginTop: 35,
  },
  cancelBtn: {
    width: "48%",
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: "#D0D5DD",
    justifyContent: "center",
    alignItems: "center",
  },
  cancelText: {
    fontSize: 16,
    color: "#101828",
    fontFamily: FONT_FAMILY.InterTight_Medium,
  },
  scanBtn: {
    width: "48%",
    height: 52,
    borderRadius: 26,
    backgroundColor: COLORS.BUTTON_COLOR,
    justifyContent: "center",
    alignItems: "center",
  },
  scanText: {
    fontSize: 16,
    color: "#FFFFFF",
    fontFamily: FONT_FAMILY.InterTight_SemiBold,
  },
  fullWidthBtn: {
    width: "100%",
    height: 52,
    borderRadius: 26,
    backgroundColor: COLORS.BUTTON_COLOR,
    justifyContent: "center",
    alignItems: "center",
    marginTop: 16,
  },
  disabledBtn: {
    opacity: 0.6,
  },
});
