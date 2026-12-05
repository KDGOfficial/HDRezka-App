export const SEEK_STEP_OPTIONS = [5, 10, 15, 20, 30, 60] as const;

export function normalizeSeekStepSec(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 10;
  return Math.min(60, Math.max(5, Math.round(value)));
}

export function getTapSeekZone(clientX: number, rectLeft: number, rectWidth: number): 'left' | 'center' | 'right' {
  if (!Number.isFinite(rectWidth) || rectWidth <= 0) return 'center';
  const relX = (clientX - rectLeft) / rectWidth;
  if (relX < 0.42) return 'left';
  if (relX > 0.58) return 'right';
  return 'center';
}

export function classifySwipeGesture(
  dx: number,
  dy: number,
  options?: { minHorizontal?: number; minVertical?: number }
): 'none' | 'scrub' | 'swipe-up' | 'swipe-down' {
  const minHorizontal = options?.minHorizontal ?? 24;
  const minVertical = options?.minVertical ?? 64;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (absX >= minHorizontal && absX > absY * 1.35) {
    return 'scrub';
  }
  if (absY >= minVertical && absY > absX * 1.4) {
    return dy < 0 ? 'swipe-up' : 'swipe-down';
  }
  return 'none';
}

export function computeHorizontalScrubTarget(
  startTime: number,
  dx: number,
  containerWidth: number,
  duration: number
): { targetTime: number; deltaSec: number } {
  const safeStart = typeof startTime === 'number' && Number.isFinite(startTime) ? Math.max(0, startTime) : 0;
  if (
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    typeof containerWidth !== 'number' ||
    !Number.isFinite(containerWidth) ||
    containerWidth <= 0
  ) {
    return { targetTime: safeStart, deltaSec: 0 };
  }
  const span = duration < 60 ? duration : Math.min(Math.max(duration * 0.35, 60), 240);
  const raw = safeStart + (dx / containerWidth) * span;
  const targetTime = Math.max(0, Math.min(duration, raw));
  const deltaSec = Math.round(targetTime - safeStart);
  return { targetTime, deltaSec };
}

export function isNearSystemVerticalEdge(
  clientY: number,
  rectTop: number,
  rectHeight: number,
  edgePx = 44
): boolean {
  if (!Number.isFinite(rectHeight) || rectHeight <= edgePx * 2) return false;
  return clientY - rectTop < edgePx || rectTop + rectHeight - clientY < edgePx;
}
