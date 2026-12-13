'use client';

import { Loader2, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import type { AdminTenantDetail } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useUpdateSubscription } from '@/lib/admin';
import { useErrorMessage } from '@/lib/use-error-message';

const MAX_NOTE = 1000;

/** The platform team's private note: never in a tenant answer. */
export function NoteCard({ d }: { d: AdminTenantDetail }) {
  const t = useTranslations('admin');
  const errorMessage = useErrorMessage();
  const update = useUpdateSubscription(d.id);
  const [note, setNote] = useState(d.adminNote ?? '');
  return (
    <Card>
      <CardHeader className="gap-1.5">
        <CardTitle role="heading" aria-level={2}>
          {t('noteTitle')}
        </CardTitle>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Lock className="size-3.5 shrink-0" aria-hidden />
          {t('notePrivate')}
        </p>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate(
              { adminNote: note },
              {
                onSuccess: () => toast.success(t('noteSaved')),
                onError: (err) => toast.error(errorMessage(err)),
              },
            );
          }}
        >
          <Label htmlFor="admin-note" className="sr-only">
            {t('noteTitle')}
          </Label>
          <Textarea
            id="admin-note"
            rows={4}
            maxLength={MAX_NOTE}
            className="text-base md:text-sm"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex items-center justify-between gap-3">
            <span dir="ltr" className="num text-xs text-muted-foreground">
              {note.length}/{MAX_NOTE}
            </span>
            <Button
              type="submit"
              variant="outline"
              className="min-h-11"
              disabled={note.trim() === (d.adminNote ?? '') || update.isPending}
            >
              {update.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('noteSave')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
