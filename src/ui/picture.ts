import type { SyntheticEvent } from 'react';

/**
 * Lets a picture cover its frame without `object-fit: cover`. Chromium samples a picture it has to crop pixel by pixel,
 * so a small cover comes out jagged; one that is laid out whole and merely clipped by its frame stays smooth.
 * The frame is a size container; the `fitted` rules in ui.css do the rest.
 */
export function fitPicture({ currentTarget: picture }: SyntheticEvent<HTMLImageElement>) {
  if (!picture.naturalWidth || !picture.naturalHeight) return;
  picture.style.setProperty('--ratio', String(picture.naturalWidth / picture.naturalHeight));
  picture.dataset.fitted = '';
}
