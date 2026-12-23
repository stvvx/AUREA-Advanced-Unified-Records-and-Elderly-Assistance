import React, { createContext, forwardRef, useContext } from 'react';
import { StyleSheet, Text as NativeText, TextInput as NativeTextInput, type TextProps, type TextInputProps } from 'react-native';
import { useAppFontScale, useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';
import { translateChildren, translateText } from '../lib/localization';

const NestedText = createContext(false);
const ForceLightText = createContext(false);

export function ForceLightTextProvider({ children }: { children: React.ReactNode }) {
  return <ForceLightText.Provider value={true}>{children}</ForceLightText.Provider>;
}

function scaledStyle(style: TextProps['style'], scale: number, defaultFontSize?: number): TextProps['style'] {
  if (scale === 1) return style;
  const flattened = StyleSheet.flatten(style);
  const size = flattened?.fontSize ?? defaultFontSize;
  const lineHeight = flattened?.lineHeight;
  return [style, {
    ...(typeof size === 'number' ? { fontSize: Math.round(size * scale) } : {}),
    ...(typeof lineHeight === 'number' ? { lineHeight: Math.round(lineHeight * scale) } : {}),
  }];
}

function readableDarkTextColor(color: unknown): string {
  if (typeof color !== 'string') return DARK_SURFACES.ink;
  const value = color.trim().toLowerCase();
  if (value === 'white' || value === '#fff' || value === '#ffffff' || value.startsWith('rgba(255, 255, 255')) {
    return color;
  }

  const match = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!match) return DARK_SURFACES.ink;
  const hex = match[1].length === 3
    ? match[1].split('').map((part) => part + part).join('')
    : match[1];
  const red = parseInt(hex.slice(0, 2), 16);
  const green = parseInt(hex.slice(2, 4), 16);
  const blue = parseInt(hex.slice(4, 6), 16);
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  if (luminance >= 0.58) return color;
  // Keep the app's primary green dark when existing light surfaces are used
  // inside dark mode screens (for example, admin record cards).
  if (green > red * 1.12 && green > blue * 1.08) return '#1F5C3E';
  if (red > green * 1.25 && red > blue * 1.15) return '#FFAB9C';
  if (red > 150 && green > 90 && blue < 100) return DARK_SURFACES.goldDark;
  return luminance < 0.12 ? DARK_SURFACES.ink : DARK_SURFACES.inkSoft;
}

export const Text = forwardRef<React.ComponentRef<typeof NativeText>, TextProps>(function Text(
  { style, children, ...props }, ref,
) {
  const scale = useAppFontScale();
  const { colorScheme, language } = useSettings();
  const nested = useContext(NestedText);
  const forceLight = useContext(ForceLightText);
  const flattened = StyleSheet.flatten(style);
  const themedStyle = colorScheme === 'dark' && !forceLight
    ? [style, { color: readableDarkTextColor(flattened?.color) }]
    : style;
  return (
    <NativeText
      ref={ref}
      {...props}
      accessibilityLabel={props.accessibilityLabel ? translateText(props.accessibilityLabel, language) : undefined}
      accessibilityHint={props.accessibilityHint ? translateText(props.accessibilityHint, language) : undefined}
      style={scaledStyle(themedStyle, scale, nested ? undefined : 14)}
    >
      <NestedText.Provider value>{translateChildren(children, language)}</NestedText.Provider>
    </NativeText>
  );
});

type AppTextInputProps = TextInputProps & { forceLight?: boolean };

export const TextInput = forwardRef<React.ComponentRef<typeof NativeTextInput>, AppTextInputProps>(function TextInput(
  { style, placeholderTextColor, forceLight = false, ...props }, ref,
) {
  const scale = useAppFontScale();
  const { colorScheme, language } = useSettings();
  const themedStyle = colorScheme === 'dark' && !forceLight
    ? [style, {
        color: DARK_SURFACES.ink,
        backgroundColor: DARK_SURFACES.card,
        borderColor: DARK_SURFACES.line,
      }]
    : style;
  return (
    <NativeTextInput
      ref={ref}
      {...props}
      placeholder={props.placeholder ? translateText(props.placeholder, language) : props.placeholder}
      accessibilityLabel={props.accessibilityLabel ? translateText(props.accessibilityLabel, language) : undefined}
      accessibilityHint={props.accessibilityHint ? translateText(props.accessibilityHint, language) : undefined}
      placeholderTextColor={colorScheme === 'dark' && !forceLight ? DARK_SURFACES.inkFaint : placeholderTextColor}
      style={scaledStyle(themedStyle, scale, 14)}
    />
  );
});
