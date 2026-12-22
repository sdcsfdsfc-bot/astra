(function () {
  'use strict';

  const sourceTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
  const maxSourceBytes = 8_000_000;
  const maxDraftBytes = 2_000_000;
  const maxEdge = 1900;
  const missingSource = '원본 사진을 불러오지 못했어요. 사진을 다시 열고 시도해 주세요.';
  const unsupportedSource = '사진 구역 전사는 PNG, JPEG, WEBP, GIF 원본에서 사용할 수 있어요.';
  const invalidRegion = '사진에서 전사할 범위를 다시 지정해 주세요.';

  function normalizedRect(rect) {
    if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) throw new Error(invalidRegion);
    const {x, y, w, h} = rect;
    if (x < 0 || y < 0 || x >= 1 || y >= 1 || w <= 0 || h <= 0 || x + w > 1 + 1e-9 || y + h > 1 + 1e-9) {
      throw new Error(invalidRegion);
    }
    return {x, y, right: Math.min(1, x + w), bottom: Math.min(1, y + h)};
  }

  function pixelAt(position, total, round) {
    const scaled = position * total;
    const nearest = Math.round(scaled);
    return Math.abs(scaled - nearest) <= Number.EPSILON * total * 4 ? nearest : round(scaled);
  }

  function cropBounds(width, height, rect) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
      throw new Error('원본 사진의 크기를 확인할 수 없어요.');
    }
    const region = normalizedRect(rect);
    const x = Math.min(width - 1, pixelAt(region.x, width, Math.floor));
    const y = Math.min(height - 1, pixelAt(region.y, height, Math.floor));
    const right = Math.max(x + 1, pixelAt(region.right, width, Math.ceil));
    const bottom = Math.max(y + 1, pixelAt(region.bottom, height, Math.ceil));
    return {x, y, width: right - x, height: bottom - y};
  }

  function ownAttachmentUrl(url) {
    const source = new URL(url, window.location.href);
    if (source.origin !== window.location.origin || source.username || source.password) throw new Error(missingSource);
    if (source.pathname === '/sample/frobenius.png' || /^\/api\/notes\/[a-z0-9-]{1,55}\/file$/i.test(source.pathname)) return source;
    if (source.pathname === '/api/astra' && /^notes\/[a-z0-9-]{1,55}\/file$/i.test(source.searchParams.get('route') || '')) return source;
    throw new Error(missingSource);
  }

  function signedAttachmentResponse(response) {
    if (!response.redirected) return true;
    const finalUrl = new URL(response.url);
    return finalUrl.origin === window.location.origin || (finalUrl.protocol === 'https:'
      && finalUrl.hostname.endsWith('.supabase.co')
      && finalUrl.pathname.startsWith('/storage/v1/object/sign/astra-originals/'));
  }

  async function fetchOriginal(attachment, accepted = sourceTypes) {
    if (!accepted.has(attachment?.type)) throw new Error(unsupportedSource);
    if (typeof attachment.url !== 'string' || !attachment.url) throw new Error(missingSource);
    try {
      const response = await fetch(ownAttachmentUrl(attachment.url), {
        credentials: 'same-origin',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
      if (!response.ok || !signedAttachmentResponse(response) || Number(response.headers.get('content-length')) > maxSourceBytes) {
        throw new Error(missingSource);
      }
      const blob = await response.blob();
      if (!accepted.has(blob.type.split(';')[0].trim().toLowerCase()) || !blob.size || blob.size > maxSourceBytes) {
        throw new Error(missingSource);
      }
      return blob;
    } catch {
      throw new Error(missingSource);
    }
  }

  function loadOriginal(image, url) {
    return new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('원본 사진을 읽을 수 없어요. 다른 이미지로 시도해 주세요.'));
      image.src = url;
    });
  }

  function encode(canvas, type, quality) {
    return new Promise(resolve => canvas.toBlob(resolve, type, quality));
  }

  async function crop(attachment, rect) {
    const selection = {x: rect?.x, y: rect?.y, w: rect?.w, h: rect?.h};
    normalizedRect(selection);
    const original = await fetchOriginal(attachment);
    const url = URL.createObjectURL(original);
    let canvas, clipped;
    try {
      const image = new Image();
      await loadOriginal(image, url);
      const bounds = cropBounds(image.naturalWidth, image.naturalHeight, selection);
      const scale = Math.min(1, maxEdge / Math.max(bounds.width, bounds.height));
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bounds.width * scale));
      canvas.height = Math.max(1, Math.round(bounds.height * scale));
      const context = canvas.getContext('2d');
      if (!context || typeof canvas.toBlob !== 'function') throw new Error('이 브라우저에서 사진 구역을 만들 수 없어요.');
      try {
        if (scale < 1) {
          // Resize the isolated pixels so interpolation cannot sample the surrounding original.
          clipped = document.createElement('canvas');
          clipped.width = bounds.width;
          clipped.height = bounds.height;
          const clip = clipped.getContext('2d');
          if (!clip) throw new Error();
          clip.imageSmoothingEnabled = false;
          clip.drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
          context.imageSmoothingQuality = 'high';
          context.drawImage(clipped, 0, 0, canvas.width, canvas.height);
          clipped.width = clipped.height = 0;
        } else {
          context.imageSmoothingEnabled = false;
          context.drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
        }
      } catch {
        throw new Error('선택한 사진 구역을 잘라내지 못했어요. 범위를 다시 지정해 주세요.');
      }

      const png = await encode(canvas, 'image/png');
      if (png?.type === 'image/png' && png.size > 0 && png.size <= maxDraftBytes) return png;
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      for (const quality of [.9, .75, .6]) {
        const jpeg = await encode(canvas, 'image/jpeg', quality);
        if (jpeg?.type === 'image/jpeg' && jpeg.size > 0 && jpeg.size <= maxDraftBytes) return jpeg;
      }
      throw new Error('선택한 구역을 2 MB 이하로 만들 수 없어요. 범위를 조금 줄여 다시 시도해 주세요.');
    } finally {
      URL.revokeObjectURL(url);
      if (canvas) canvas.width = canvas.height = 0;
      if (clipped) clipped.width = clipped.height = 0;
    }
  }

  window.AstraSourceDraft = {crop, cropBounds, fetchOriginal};
})();
