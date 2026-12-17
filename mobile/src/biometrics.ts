import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const PREF_KEY = "quantivo.biometric.unlock";

export type BiometricKind = "none" | "fingerprint" | "facial" | "iris" | "unknown";

export type BiometricStatus = {
  available: boolean;
  enrolled: boolean;
  kind: BiometricKind;
  label: string;
};

function kindFromTypes(types: LocalAuthentication.AuthenticationType[]): BiometricKind {
  if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
    return "fingerprint";
  }
  if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
    return "facial";
  }
  if (types.includes(LocalAuthentication.AuthenticationType.IRIS)) {
    return "iris";
  }
  return types.length > 0 ? "unknown" : "none";
}

function labelFor(kind: BiometricKind): string {
  switch (kind) {
    case "fingerprint":
      return "Fingerprint";
    case "facial":
      return Platform.OS === "ios" ? "Face ID" : "Face unlock";
    case "iris":
      return "Iris";
    case "unknown":
      return "Biometrics";
    default:
      return "Biometrics";
  }
}

export async function readBiometricPreference(): Promise<boolean> {
  if (Platform.OS === "web") {
    return false;
  }
  try {
    const raw = await SecureStore.getItemAsync(PREF_KEY);
    return raw === "1";
  } catch {
    return false;
  }
}

export async function writeBiometricPreference(enabled: boolean): Promise<void> {
  if (Platform.OS === "web") {
    return;
  }
  if (enabled) {
    await SecureStore.setItemAsync(PREF_KEY, "1");
    return;
  }
  await SecureStore.deleteItemAsync(PREF_KEY);
}

export async function biometricStatus(): Promise<BiometricStatus> {
  if (Platform.OS === "web") {
    return { available: false, enrolled: false, kind: "none", label: "Biometrics" };
  }
  try {
    const compatible = await LocalAuthentication.hasHardwareAsync();
    const enrolled = compatible ? await LocalAuthentication.isEnrolledAsync() : false;
    const types = compatible ? await LocalAuthentication.supportedAuthenticationTypesAsync() : [];
    const kind = kindFromTypes(types);
    return {
      available: compatible && enrolled,
      enrolled,
      kind,
      label: labelFor(kind),
    };
  } catch {
    return { available: false, enrolled: false, kind: "none", label: "Biometrics" };
  }
}

export async function promptBiometric(reason: string): Promise<"ok" | "cancel" | "unavailable"> {
  const status = await biometricStatus();
  if (!status.available) {
    return "unavailable";
  }
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: reason,
      cancelLabel: "Cancel",
      disableDeviceFallback: false,
      fallbackLabel: "Use phone code",
    });
    if (result.success) {
      return "ok";
    }
    return "cancel";
  } catch {
    return "unavailable";
  }
}
