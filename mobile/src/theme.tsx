import * as SecureStore from "expo-secure-store";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Appearance, Platform, useColorScheme } from "react-native";

import { applyColorScheme, colors, subscribeUi, ui, type ColorTokens, type UiStyles } from "@/ui";

const KEY = "quantivo.theme";

export type ThemePreference = "light" | "dark" | "system";
export type ColorScheme = "light" | "dark";

type ThemeValue = {
  preference: ThemePreference;
  resolved: ColorScheme;
  colors: ColorTokens;
  ui: UiStyles;
  setPreference: (next: ThemePreference) => void;
};

const ThemeContext = createContext<ThemeValue | null>(null);

let memory: ThemePreference = "system";
const prefListeners = new Set<() => void>();

function parsePreference(raw: string | null): ThemePreference | null {
  if (raw === "light" || raw === "dark" || raw === "system") {
    return raw;
  }
  return null;
}

function writePreference(next: ThemePreference) {
  memory = next;
  if (Platform.OS === "web") {
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // Browser blocked storage; choice lasts for this page.
    }
  } else {
    void SecureStore.setItemAsync(KEY, next).catch(() => undefined);
  }
  for (const listener of prefListeners) {
    listener();
  }
}

export function readThemePreference(): ThemePreference {
  if (Platform.OS === "web") {
    try {
      const stored = parsePreference(localStorage.getItem(KEY));
      if (stored) {
        memory = stored;
      }
    } catch {
      // ignore
    }
  }
  return memory;
}

export function loadStoredTheme(): void {
  if (Platform.OS === "web") {
    const pref = readThemePreference();
    applyColorScheme(resolveScheme(pref, Appearance.getColorScheme()));
    return;
  }
  void SecureStore.getItemAsync(KEY)
    .then((raw) => {
      const stored = parsePreference(raw);
      if (stored) {
        memory = stored;
        for (const listener of prefListeners) {
          listener();
        }
      }
      applyColorScheme(resolveScheme(memory, Appearance.getColorScheme()));
    })
    .catch(() => undefined);
}

export function resolveScheme(
  preference: ThemePreference,
  system: string | null | undefined,
): ColorScheme {
  if (preference === "light" || preference === "dark") {
    return preference;
  }
  return system === "dark" ? "dark" : "light";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>(() => readThemePreference());
  const [tick, setTick] = useState(0);

  useEffect(() => {
    return subscribe(() => setPreferenceState(readThemePreference()));
  }, []);

  useEffect(() => {
    return subscribeUi(() => setTick((value) => value + 1));
  }, []);

  const resolved = useMemo(
    () => resolveScheme(preference, system),
    [preference, system],
  );

  useEffect(() => {
    applyColorScheme(resolved);
  }, [resolved]);

  const setPreference = useCallback((next: ThemePreference) => {
    writePreference(next);
    setPreferenceState(next);
  }, []);

  const value = useMemo<ThemeValue>(
    () => ({
      preference,
      resolved,
      colors,
      ui,
      setPreference,
    }),
    [preference, resolved, setPreference, tick],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

function subscribe(listener: () => void): () => void {
  prefListeners.add(listener);
  return () => {
    prefListeners.delete(listener);
  };
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return value;
}

/** Re-render when the active palette changes (for screens that still import colors/ui). */
export function useThemeRevision(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeUi(() => setTick((value) => value + 1)), []);
  return tick;
}
