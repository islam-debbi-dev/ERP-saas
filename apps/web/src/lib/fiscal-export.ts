'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type FiscalArchiveListDto, Permission } from '@erp/shared';
import { api, ApiError } from './api-client';
import { usePermission } from './auth';
import { fiscalKeys } from './fiscal';
import { impersonation } from './impersonation';
import { useErrorMessage } from './use-error-message';

/** Phase 45 F4: the export for a tax inspection and the monthly and yearly archives. */

/** The API refuses the support view and users without both rights: hide the cards for them. */
export function useCanExport(): boolean {
  const data = usePermission(Permission.EXPORT_DATA);
  const finance = usePermission(Permission.REPORTS_FINANCE);
  return data && finance && impersonation.get() === null;
}

export function useFiscalArchives() {
  return useQuery({
    queryKey: [...fiscalKeys.all, 'archives'],
    queryFn: ({ signal }) =>
      api.request<FiscalArchiveListDto>('/fiscal/export/archives', { signal }),
  });
}

/** Long enough for a phone that asks where to save before it reads the file. */
const URL_LIFETIME_MS = 60_000;

function save(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), URL_LIFETIME_MS);
}

/**
 * One file download at a time, with its state. The browser holds the whole file before it is
 * saved, so a connection cut midway saves nothing: the body fails to read, which is not an
 * ApiError, and gets its own message (`cut`).
 */
export function useZipDownload(cut: string) {
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);

  const download = async (key: string, path: string, fileName: string) => {
    setBusy(key);
    setFailed(null);
    try {
      save(await api.download(path), fileName);
    } catch (err) {
      setFailed({ key, message: err instanceof ApiError ? errorMessage(err) : cut });
    } finally {
      setBusy(null);
    }
  };
  return { download, busy, failed, reset: () => setFailed(null) };
}
