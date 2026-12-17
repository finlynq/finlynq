import React, { useCallback, useEffect, useState } from "react";
import { Image, View, StyleSheet } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { accountLogoSource, loadLogoVersions, type LogoVersions } from "../lib/account-logos";

/**
 * Which accounts have a logo, refreshed whenever the screen comes back into
 * view (a logo set on the website shows up after at most a minute).
 */
export function useAccountLogoVersions(): LogoVersions {
  const isFocused = useIsFocused();
  const [versions, setVersions] = useState<LogoVersions>({});
  const load = useCallback(async () => {
    setVersions(await loadLogoVersions());
  }, []);
  useEffect(() => {
    if (isFocused) void load();
  }, [isFocused, load]);
  return versions;
}

/**
 * An account's logo cropped to fill a circle, or `fallback` (the screen's usual
 * icon) when there is none or it fails to load. The image covers the whole
 * circle: inset on a white tile, a square logo left white around its sides in
 * dark mode (GH #486). White stays behind it only for a logo with transparent
 * parts, so a dark mark is still visible in dark mode.
 */
export function AccountLogo({
  accountId,
  version,
  size,
  fallback,
}: {
  accountId: number;
  version: number | undefined;
  size: number;
  fallback: React.ReactNode;
}) {
  const source = accountLogoSource(accountId, version);
  const key = source?.uri ?? "";
  const [failedFor, setFailedFor] = useState<string | null>(null);
  if (!source || failedFor === key) return <>{fallback}</>;
  return (
    <View
      // i18n-ignore: test id
      testID={`account-logo-${accountId}`}
      style={[
        styles.tile,
        { width: size, height: size, borderRadius: size / 2 },
      ]}
    >
      <Image
        source={source}
        accessibilityIgnoresInvertColors
        resizeMode="cover"
        style={{ width: size, height: size, borderRadius: size / 2 }}
        onError={() => setFailedFor(key)}
      />
      {/* The outline lies over the image: as the tile's own border it would
          inset the image and show a light ring around it. */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.outline, { borderRadius: size / 2 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    backgroundColor: "#ffffff",
    overflow: "hidden",
  },
  outline: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.12)",
  },
});
