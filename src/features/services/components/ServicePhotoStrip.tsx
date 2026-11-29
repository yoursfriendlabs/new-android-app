import { useState } from 'react';
import { Image, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { env } from '@/src/shared/lib/env';
import { absoluteMediaUrl, isImageAttachment } from '@/src/shared/lib/upload-files';
import { usePalette } from '@/src/stores/theme-store';

/** Up to three thumbnails, then a count. Tap an image to step through the rest. */
export function ServicePhotoStrip({ uris }: { uris: string[] }) {
  const colors = usePalette();
  const photos = uris.map((uri) => absoluteMediaUrl(uri, env.apiBaseUrl)).filter(Boolean);
  const images = photos.filter((uri) => isImageAttachment(uri));
  const files = photos.filter((uri) => !isImageAttachment(uri));
  const [open, setOpen] = useState<number | null>(null);
  if (!photos.length) return null;
  const shown = images.slice(0, 3);
  const extra = images.length - shown.length;

  return (
    <View style={styles.row}>
      {shown.map((uri, index) => (
        <Pressable key={uri} onPress={() => setOpen(index)} style={styles.tile}>
          <Image source={{ uri }} style={styles.image} />
        </Pressable>
      ))}
      {extra > 0 ? (
        <View style={[styles.more, { backgroundColor: colors.backgroundAlt }]}>
          <Text style={{ color: colors.text, fontWeight: '700' }}>+{extra}</Text>
        </View>
      ) : null}
      {files.map((uri) => (
        <Pressable key={uri} onPress={() => void Linking.openURL(uri)} style={[styles.file, { backgroundColor: colors.backgroundAlt }]}>
          <Text style={{ color: colors.text, fontWeight: '700' }}>PDF</Text>
        </Pressable>
      ))}
      <Modal visible={open !== null} animationType="fade" onRequestClose={() => setOpen(null)}>
        <View style={[styles.viewer, { backgroundColor: colors.background }]}>
          {open !== null && images[open] ? <Image source={{ uri: images[open] }} style={styles.full} resizeMode="contain" /> : null}
          <View style={styles.viewerBar}>
            <Pressable disabled={!open} onPress={() => setOpen((index) => (index ? index - 1 : 0))} style={styles.viewerBtn}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Previous</Text>
            </Pressable>
            <Pressable onPress={() => setOpen(null)} style={styles.viewerBtn}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Close</Text>
            </Pressable>
            <Pressable
              disabled={open === null || open >= images.length - 1}
              onPress={() => setOpen((index) => (index === null ? 0 : Math.min(index + 1, images.length - 1)))}
              style={styles.viewerBtn}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Next</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, marginTop: 8 },
  tile: { width: 56, height: 56, borderRadius: 9, overflow: 'hidden' },
  image: { width: 56, height: 56 },
  more: { width: 56, height: 56, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  file: { height: 56, paddingHorizontal: 12, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  viewer: { flex: 1, justifyContent: 'center' },
  full: { width: '100%', height: '80%' },
  viewerBar: { flexDirection: 'row', justifyContent: 'space-between', padding: 16 },
  viewerBtn: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
});
