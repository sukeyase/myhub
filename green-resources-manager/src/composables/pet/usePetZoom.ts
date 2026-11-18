import { onMounted, onUnmounted, ref } from 'vue';

interface PetWindowZoomResult {
  success: boolean;
  zoomLevel?: number;
}

interface PetWindowZoomBridge {
  getPetWindowZoom?: () => Promise<PetWindowZoomResult>;
  setPetWindowZoom?: (level: number) => Promise<PetWindowZoomResult>;
}

const ZOOM_STORAGE_KEY = 'petZoomLevel';
const WHEEL_ZOOM_STEP = 0.1;

function clampZoom(level: number): number {
  return Math.max(-3, Math.min(3, level));
}

function getZoomBridge(): PetWindowZoomBridge | undefined {
  const host = window as unknown as { electronAPI?: PetWindowZoomBridge };
  return host.electronAPI;
}

function readStoredZoom(): number | undefined {
  try {
    const stored = window.localStorage.getItem(ZOOM_STORAGE_KEY);
    if (stored === null || stored.trim() === '') return undefined;

    const level = Number(stored);
    return Number.isFinite(level) ? clampZoom(level) : undefined;
  } catch {
    return undefined;
  }
}

export function usePetZoom() {
  const zoomLevel = ref(0);
  let active = true;
  let pending = Promise.resolve();

  function enqueue(operation: () => Promise<void>): Promise<void> {
    pending = pending.then(async () => {
      if (active) await operation();
    });
    return pending;
  }

  async function applyZoomLevel(level: number): Promise<boolean> {
    let confirmedLevel = clampZoom(level);

    try {
      const bridge = getZoomBridge();
      if (bridge?.setPetWindowZoom) {
        const result = await bridge.setPetWindowZoom(confirmedLevel);
        if (!result.success) return false;

        if (typeof result.zoomLevel === 'number' && Number.isFinite(result.zoomLevel)) {
          confirmedLevel = clampZoom(result.zoomLevel);
        }
      }
    } catch {
      return false;
    }

    if (!active) return false;
    zoomLevel.value = confirmedLevel;

    try {
      if (active) window.localStorage.setItem(ZOOM_STORAGE_KEY, String(confirmedLevel));
    } catch {
      // The confirmed zoom remains available for this session.
    }

    return true;
  }

  async function restoreZoomLevel(): Promise<void> {
    const storedLevel = readStoredZoom();
    if (storedLevel !== undefined && await applyZoomLevel(storedLevel)) return;
    if (!active) return;

    try {
      const bridge = getZoomBridge();
      if (!bridge?.getPetWindowZoom) return;

      const result = await bridge.getPetWindowZoom();
      const level = result.zoomLevel;
      if (active && result.success && typeof level === 'number' && Number.isFinite(level)) {
        zoomLevel.value = clampZoom(level);
      }
    } catch {
      // Keep the last confirmed zoom if the native read fails.
    }
  }

  async function setZoomLevel(level: number): Promise<void> {
    if (!Number.isFinite(level)) return;

    await enqueue(async () => {
      await applyZoomLevel(level);
    });
  }

  async function adjustZoom(delta: number): Promise<void> {
    if (!Number.isFinite(delta)) return;

    await enqueue(async () => {
      const requestedLevel = (zoomLevel.value * 10 + delta * 10) / 10;
      await applyZoomLevel(requestedLevel);
    });
  }

  function resetZoom(): Promise<void> {
    return setZoomLevel(0);
  }

  function handleWheel(event: WheelEvent): void {
    if (!active || event.deltaY === 0) return;

    event.preventDefault();
    event.stopPropagation();
    void adjustZoom(event.deltaY < 0 ? WHEEL_ZOOM_STEP : -WHEEL_ZOOM_STEP);
  }

  onMounted(() => {
    void enqueue(restoreZoomLevel);
  });

  onUnmounted(() => {
    active = false;
  });

  return { zoomLevel, setZoomLevel, adjustZoom, resetZoom, handleWheel };
}
