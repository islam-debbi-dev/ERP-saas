'use client';

import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog';
import { Textarea } from '@/components/ui/textarea';
import { useSupplierPackagingMovement } from '@/lib/supplier-packaging';
import { useErrorMessage } from '@/lib/use-error-message';
import { useIdempotencyKey } from '@/lib/use-idempotency-key';

export type SupplierPackagingAction = 'RETURN' | 'ADJUST' | 'OPENING';

const MAX = 100_000;

/** Packaging given back to the supplier, a correction, or the opening count of one type. */
export function SupplierPackagingDialog({
  supplierId,
  action,
  types,
  onClose,
}: {
  supplierId: string;
  action: SupplierPackagingAction;
  /** The types this action may be done on. */
  types: { id: string; name: string }[];
  onClose: () => void;
}) {
  const t = useTranslations('supplierPackaging');
  const tc = useTranslations('common');
  const errorMessage = useErrorMessage();
  const move = useSupplierPackagingMovement();
  const key = useIdempotencyKey(true);
  const [picked, setPicked] = useState('');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  // One type only: nothing to choose.
  const packagingTypeId = picked || (types.length === 1 ? types[0]!.id : '');
  const n = Number(qty);
  const adjust = action === 'ADJUST';
  const qtyValid = /^-?\d+$/.test(qty) && n !== 0 && Math.abs(n) <= MAX && (adjust || n > 0);
  const valid = packagingTypeId !== '' && qtyValid && (!adjust || note.trim() !== '');

  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      {/* The phone footer is sticky: a focused field scrolls clear of it. */}
      <ResponsiveDialogContent className="max-md:scroll-pb-24">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            move.mutate(
              {
                key,
                body: {
                  supplierId,
                  packagingTypeId,
                  type: action,
                  qty: n,
                  note: note.trim() || null,
                },
              },
              {
                onSuccess: (res) => {
                  toast.success(t('saved', { count: res.balance }));
                  if (res.negative) toast.warning(t('negativeWarning'), { duration: 12_000 });
                  onClose();
                },
                onError: (err) => toast.error(errorMessage(err)),
              },
            );
          }}
        >
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{t(`action${action}`)}</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>{t(`help${action}`)}</ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="sp-type">{t('type')}</Label>
            <NativeSelect
              id="sp-type"
              required
              value={packagingTypeId}
              onChange={(e) => setPicked(e.target.value)}
            >
              <option value="">{t('pickType')}</option>
              {types.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-2">
            <Label htmlFor="sp-qty">{t(`qty${action}`)}</Label>
            <Input
              id="sp-qty"
              dir="ltr"
              // A phone's numeric keyboard has no minus sign.
              inputMode={adjust ? 'text' : 'numeric'}
              className="num h-11"
              required
              aria-invalid={qty !== '' && !qtyValid ? true : undefined}
              value={qty}
              onChange={(e) => setQty(e.target.value.replace(/[^\d-]/g, ''))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sp-note">{adjust ? t('noteRequired') : t('note')}</Label>
            <Textarea
              id="sp-note"
              maxLength={255}
              required={adjust}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <ResponsiveDialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={!valid || move.isPending}>
              {move.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {tc('save')}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
