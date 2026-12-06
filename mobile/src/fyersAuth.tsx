import * as WebBrowser from "expo-web-browser";
import { Linking } from "react-native";

WebBrowser.maybeCompleteAuthSession();

export type FyersAuthResult = "success" | "dismiss" | "opened";

/**
 * Open Fyers quote OAuth outside the RN WebView.
 * Their login SPA often shows "We couldn't connect" inside WebView; Chrome Custom Tabs /
 * the system browser work. Same idea as Zerodha Broker sign-in.
 */
export async function openFyersLogin(authUrl: string, returnTo: string): Promise<FyersAuthResult> {
  const target = authUrl.trim();
  const back = returnTo.trim();
  if (!target) {
    throw new Error("Fyers sign-in URL is missing.");
  }
  try {
    const result = await WebBrowser.openAuthSessionAsync(target, back || undefined);
    if (result.type === "success") {
      return "success";
    }
    if (result.type === "cancel" || result.type === "dismiss") {
      return "dismiss";
    }
  } catch {
    // Fall through to a plain browser open.
  }
  await Linking.openURL(target);
  return "opened";
}
