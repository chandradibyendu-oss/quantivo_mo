import { router } from "expo-router";

export function backToAccount() {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace("/account");
  }
}
