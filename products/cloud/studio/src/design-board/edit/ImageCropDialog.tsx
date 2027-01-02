import { useRef, useState, type PointerEvent } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Button } from 'open-design-ui/button';
import { useT } from '../host/i18n';
import { cropPixels, cropRegion, type CropPoint, type CropRegion } from './image-crop';
import styles from './ImageCropDialog.module.css';

/** Choose the part of a picture to keep. The cut is made in its own pixels. */
export function ImageCropDialog({ src, fileName, onCrop, onClose }: {
  src: string;
  fileName: string;
  /** Resolves once the cut picture is in the page, or rejects. */
  onCrop: (file: File) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const imageRef = useRef<HTMLImageElement | null>(null);
  const startRef = useRef<CropPoint | null>(null);
  const [region, setRegion] = useState<CropRegion | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { at: { x: event.clientX - box.left, y: event.clientY - box.top }, size: { w: box.width, h: box.height } };
  };

  const cut = async () => {
    const image = imageRef.current;
    if (!image || !region) return;
    setBusy(true);
    setFailed(false);
    try {
      const part = cropPixels(region, { w: image.naturalWidth, h: image.naturalHeight });
      const canvas = document.createElement('canvas');
      canvas.width = part.w;
      canvas.height = part.h;
      canvas.getContext('2d')!.drawImage(image, part.x, part.y, part.w, part.h, 0, 0, part.w, part.h);
      const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/png'); });
      if (!blob) throw new Error('the picture could not be cut');
      await onCrop(new File([blob], fileName, { type: 'image/png' }));
      onClose();
    } catch {
      // A picture of another site can be shown but not read.
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.dialog} data-testid="image-crop">
        <Dialog.Title className={styles.title}>{t('Crop picture')}</Dialog.Title>
        <p className={styles.hint}>{t('Drag across the part to keep.')}</p>
        <div
          className={styles.picture}
          onPointerDown={(event) => {
            if (event.button !== 0 || busy) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            startRef.current = point(event).at;
            setRegion(null);
          }}
          onPointerMove={(event) => {
            if (!startRef.current) return;
            const { at, size } = point(event);
            setRegion(cropRegion(startRef.current, at, size));
          }}
          onPointerUp={() => { startRef.current = null; }}
          onPointerCancel={() => { startRef.current = null; }}
        >
          <img
            ref={imageRef}
            src={src}
            alt=""
            draggable={false}
            {...(/^https?:/i.test(src) ? { crossOrigin: 'anonymous' as const } : {})}
            onError={() => setFailed(true)}
          />
          {region ? (
            <div
              className={styles.region}
              data-testid="image-crop-region"
              style={{
                left: `${region.x * 100}%`,
                top: `${region.y * 100}%`,
                width: `${region.w * 100}%`,
                height: `${region.h * 100}%`,
              }}
            />
          ) : null}
        </div>
        {failed ? <p className={styles.error} role="alert">{t('The picture could not be cropped.')}</p> : null}
      <div className={styles.actions}>
        <Button variant="ghost" disabled={busy} onClick={onClose}>{t('Cancel')}</Button>
        <Button variant="primary" disabled={busy || !region} onClick={() => void cut()}>{t('Crop')}</Button>
      </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
