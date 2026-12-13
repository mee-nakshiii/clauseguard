import type * as DocumentPicker from 'expo-document-picker';
import { File as ExpoFile, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import type { ClauseGuardApiClient, UploadablePdfInput } from '@clauseguard/api-client';

export function toUploadablePdfInput(
  asset: DocumentPicker.DocumentPickerAsset
): UploadablePdfInput {
  if (Platform.OS === 'web' && asset.file) {
    return asset.file;
  }
  return {
    uri: asset.uri,
    name: asset.name || 'document.pdf',
    type: asset.mimeType || 'application/pdf',
  };
}

export async function prepareSampleUploadInput(
  client: ClauseGuardApiClient,
  sampleId: string,
  fileName: string
): Promise<UploadablePdfInput> {
  if (Platform.OS === 'web') {
    return client.fetchClauseLensSamplePdfBlob(sampleId);
  }

  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const dest = new ExpoFile(Paths.cache, `sample-${Date.now()}-${safeName}`);
  const downloaded = await ExpoFile.downloadFileAsync(
    client.buildUrl(`/api/v1/clauselens/samples/${encodeURIComponent(sampleId)}/pdf`),
    dest,
    {
      headers: client.getAuthHeaders(),
      idempotent: true,
    }
  );
  return {
    uri: downloaded.uri,
    name: fileName,
    type: 'application/pdf',
  };
}

export async function openProtectedPdf(
  client: ClauseGuardApiClient,
  apiPath: string,
  fileName: string
): Promise<string> {
  if (Platform.OS === 'web') {
    const res = await fetch(client.buildUrl(apiPath), {
      headers: client.getAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Unable to fetch protected PDF (HTTP ${res.status}).`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (typeof window !== 'undefined') {
      const opened = window.open(url, '_blank', 'noopener');
      if (!opened) {
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    return 'Opened protected PDF in browser.';
  }

  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const dest = new ExpoFile(Paths.cache, `protected-${Date.now()}-${safeName}`);
  const downloaded = await ExpoFile.downloadFileAsync(client.buildUrl(apiPath), dest, {
    headers: client.getAuthHeaders(),
    idempotent: true,
  });

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(downloaded.uri, {
      mimeType: 'application/pdf',
      UTI: 'com.adobe.pdf',
      dialogTitle: fileName,
    });
    return `Downloaded and opened "${fileName}".`;
  }

  return `Saved protected PDF locally (${downloaded.uri}).`;
}
