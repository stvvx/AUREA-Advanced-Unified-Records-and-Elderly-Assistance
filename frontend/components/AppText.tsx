import React, { createContext, forwardRef, useContext } from 'react';
import { StyleSheet, Text as NativeText, TextInput as NativeTextInput, type TextProps, type TextInputProps } from 'react-native';
import { useAppFontScale, useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';

const NestedText = createContext(false);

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

export const Text = forwardRef<React.ComponentRef<typeof NativeText>, TextProps>(function Text(
  { style, children, ...props }, ref,
) {
  const scale = useAppFontScale();
  const { colorScheme } = useSettings();
  const nested = useContext(NestedText);
  const themedStyle = colorScheme === 'dark' ? [{ color: DARK_SURFACES.ink }, style] : style;
  return (
    <NativeText ref={ref} {...props} style={scaledStyle(themedStyle, scale, nested ? undefined : 14)}>
      <NestedText.Provider value>{children}</NestedText.Provider>
    </NativeText>
  );
});

export const TextInput = forwardRef<React.ComponentRef<typeof NativeTextInput>, TextInputProps>(function TextInput(
  { style, placeholderTextColor, ...props }, ref,
) {
  const scale = useAppFontScale();
  const { colorScheme } = useSettings();
  const themedStyle = colorScheme === 'dark'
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
      placeholderTextColor={colorScheme === 'dark' ? DARK_SURFACES.inkFaint : placeholderTextColor}
      style={scaledStyle(themedStyle, scale, 14)}
    />
  );
});
